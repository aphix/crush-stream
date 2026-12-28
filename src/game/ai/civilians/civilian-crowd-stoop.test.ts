import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../../kernel/constants.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { DOOR, type Frontage, hasStoop, homeFrontages, STOOP, stoopStepRange } from "../../world/openworld/openworld-facade-solids.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { Stoops } from "../../world/openworld/openworld-stoops.ts";
import { type Place, PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { ACTIVITY, ACTIVITY_SECONDS, isSittingOrRising } from "./civilian-activity.ts";
import { chestMet, LookRay, residentMet } from "./civilian-look.ts";
import { BODY_GAP, CHEST_HEIGHT } from "./civilian-crowd-constants.ts";
import { lookOf } from "./civilian-look-word.ts";
import { PoseSmoothing } from "../../present/civilian-anim-smoothing.ts";
import { poseCivilian } from "../../present/civilian-pose.ts";
import { surfaceContact } from "../../present/dummy-posed-census.test-util.ts";
import type { DriverLook } from "../../present/driver-look.ts";
import { VIP_LOOK } from "../../present/dummy-dress.ts";
import { posedOf } from "../../present/dummy-posed.test-util.ts";
import { BONES_ATTRIBUTE } from "../../present/dummy-rig.ts";
import { DummyMesh } from "../../present/ragdoll-mesh.ts";
import { pooledCar } from "../../contact/crash-scenarios.test-util.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, EVENT_KIND, FLAG, GENDER, LATERAL_MAX, NEVER_TICK, NO_BEARING, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { PACE, people, sendAlong, streetEdge } from "./civilian-crowd-contact.test-util.ts";
import { carAtWalker, FRAME_SECONDS, newCrowd } from "./civilian-crowd.test-util.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { buildFixtureMap } from "./civilian-graph.test-util.ts";
import { readActivity } from "./society-activity.ts";

const map = buildFixtureMap();
const EDGE = streetEdge(map, 20);
const START = { x: map.graph.nodeX[EDGE.from]!, z: map.graph.nodeZ[EDGE.from]! };
/** The house whose door is the edge's first node and whose front looks along it, so a resident sent along the edge walks out of the door and down the stoop. */
const HOUSE_YAW = detAtan2(-EDGE.dirZ, EDGE.dirX);
const HOUSE: Frontage = { x: START.x - detSin(HOUSE_YAW) * DOOR.across, z: START.z - detCos(HOUSE_YAW) * DOOR.across, yaw: HOUSE_YAW, depth: 10, style: "federal", storeys: 3, variant: 0 };
const STEP_3 = stoopStepRange(3);

/** Who walks for these rows: a grown woman of this name and birthday. How somebody's feet swing follows from who she is (`lookOf`), so whoever a city happened to hold would float higher or lower over a tread than her neighbour. */
const WALKER = { firstName: 34, bornName: 24, birthDay: -58, gender: GENDER.female } as const;

/** A crowd whose resident `person` walks along the edge at `PACE` from the first second, the stoops in place or not: out of her door at its first node, or (`coming`) home from the far end to it. */
function leaving(stoops: Stoops | null, coming = false): { crowd: CivilianCrowd; person: number } {
  const crowd = newCrowd(map);
  const [person] = people(crowd, 1, true) as [number];
  for (const field of ["firstName", "bornName", "birthDay", "gender"] as const) crowd.state.ints[person * RESIDENT_INT_STRIDE + RESIDENT_INT[field]] = WALKER[field];
  crowd.stoops = stoops;
  if (coming) sendAlong(crowd, person, EDGE, EDGE.to, EDGE.from);
  else sendAlong(crowd, person, EDGE, EDGE.from, EDGE.to);
  return { crowd, person };
}

/** The trouble resident `person` last saw is at (x, z), noticed at once. */
function seesTrouble(crowd: CivilianCrowd, person: number, x: number, z: number): void {
  const row = person * RESIDENT_INT_STRIDE;
  const { ints } = crowd.state;
  ints[row + RESIDENT_INT.alarmDelay] = 0;
  ints[row + RESIDENT_INT.alarmVictim] = NO_PLACE;
  ints[row + RESIDENT_INT.alarmX] = Math.round(x * CENTIMETRES_PER_METRE);
  ints[row + RESIDENT_INT.alarmZ] = Math.round(z * CENTIMETRES_PER_METRE);
}

/** Her height `metres` out from her door: the crowd stepped to the second she is there. */
function heightAfter(crowd: CivilianCrowd, person: number, metres: number): number {
  crowd.step(metres / PACE, [], true);
  expect(crowd.poses.shown[person], `shown ${metres} m out`).toBe(1);
  return crowd.poses.feetY[person]!;
}

describe("given a resident who walks out of a rowhome's door along the way its stoop runs", () => {
  it("when she leaves, then she is at the sill's height at the door, on a tread's height on each step, and at the street's height past the bottom one", () => {
    const { crowd, person } = leaving(new Stoops([HOUSE], [EDGE.from]));
    expect(heightAfter(crowd, person, 0.1), "at the door").toBeCloseTo(STOOP.sill, 3);
    expect(heightAfter(crowd, person, (STEP_3.near + STEP_3.far) / 2), "on the third step").toBeCloseTo(STEP_3.top, 3);
    expect(heightAfter(crowd, person, STOOP.run - STOOP.tread / 2), "on the bottom step").toBeCloseTo(STOOP.rise, 3);
    expect(heightAfter(crowd, person, STOOP.run + STOOP.tread), "past it").toBe(0);
  });

  it("when she walks a stoop door's spur the drawing is told (onSpur is 1), and on a walk that is not its spur it is 0", () => {
    const spur = leaving(new Stoops([HOUSE], [EDGE.from]));
    heightAfter(spur.crowd, spur.person, (STEP_3.near + STEP_3.far) / 2);
    expect(spur.crowd.poses.onSpur[spur.person], "on the door's spur").toBe(1);
    const lane = leaving(new Stoops([HOUSE]));
    heightAfter(lane.crowd, lane.person, (STEP_3.near + STEP_3.far) / 2);
    expect(lane.crowd.poses.onSpur[lane.person], "on the sidewalk lane").toBe(0);
  });

  it("when there are no stoops, then she is at the street's height all the way", () => {
    const { crowd, person } = leaving(null);
    expect(heightAfter(crowd, person, 0.1)).toBe(0);
    expect(heightAfter(crowd, person, (STEP_3.near + STEP_3.far) / 2)).toBe(0);
  });

  it("when she walks over a stoop's steps on a walk that is not its door's spur (the sidewalk's lane in front of it), then she stays at the street's height", () => {
    const { crowd, person } = leaving(new Stoops([HOUSE]));
    expect(heightAfter(crowd, person, 0.1), "at the door's spot").toBe(0);
    expect(heightAfter(crowd, person, (STEP_3.near + STEP_3.far) / 2), "over the third step").toBe(0);
  });

  it("when the society stands her at a seat on the steps, then her feet are on that tread and her seat is its top: the tread's height is not added to her seat's", () => {
    const { crowd, person } = leaving(new Stoops([HOUSE], [EDGE.from]));
    const onStep = (STEP_3.near + STEP_3.far) / 2;
    crowd.activityReader = (state, resident, seconds, out) => {
      readActivity(state, resident, seconds, out);
      if (resident !== person) return;
      out.code = ACTIVITY.sitSteps;
      out.placed = true;
      out.fixed = true;
      out.x = START.x + EDGE.dirX * onStep;
      out.z = START.z + EDGE.dirZ * onStep;
      out.yaw = HOUSE_YAW;
      out.surfaceY = STEP_3.top;
    };
    crowd.step(1, [], true);
    expect(crowd.poses.shown[person]).toBe(1);
    expect(crowd.poses.feetY[person], "feet on the tread under the seat").toBeCloseTo(STEP_3.top, 5);
    expect(crowd.poses.surfaceY[person], "her seat is the step's top").toBeCloseTo(STEP_3.top, 5);
  });

  it("when she comes home, then she is at the street's height at the foot, on a tread's height on each step going up, and at the sill's height at the door", () => {
    const { crowd, person } = leaving(new Stoops([HOUSE], [EDGE.from]), true);
    const fromDoor = (metres: number): number => EDGE.length - metres;
    expect(heightAfter(crowd, person, fromDoor(STOOP.run + STOOP.tread)), "at the street").toBe(0);
    expect(heightAfter(crowd, person, fromDoor(STOOP.run - STOOP.tread / 2)), "on the bottom step").toBeCloseTo(STOOP.rise, 3);
    expect(heightAfter(crowd, person, fromDoor((STEP_3.near + STEP_3.far) / 2)), "on the third step").toBeCloseTo(STEP_3.top, 3);
    expect(heightAfter(crowd, person, fromDoor(0.1)), "at the door").toBeCloseTo(STOOP.sill, 3);
  });
});

describe("given a resident who sees trouble in the street as she walks down her stoop", () => {
  const ALARM_TICK = 1;
  const HAZARD_AHEAD = 10;

  /** Her feet's height, and the tread's under her, `metres` of her walk out from the door, flinching from what she saw at `ALARM_TICK`. */
  function flinchingAt(doorNodes: readonly number[], metres: number): { feet: number; tread: number } {
    const stoops = new Stoops([HOUSE], doorNodes);
    const { crowd, person } = leaving(stoops);
    seesTrouble(crowd, person, START.x + EDGE.dirX * HAZARD_AHEAD, START.z + EDGE.dirZ * HAZARD_AHEAD);
    crowd.state.ints[person * RESIDENT_INT_STRIDE + RESIDENT_INT.alarmTick] = ALARM_TICK;
    // Come from outside, she has no door clip at the start of her walk to hide the flinch.
    crowd.state.ints[person * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! |= FLAG.fromOutside;
    crowd.step(metres / PACE, [], true);
    expect(crowd.poses.activity[person], "control: she is flinching").toBe(ACTIVITY.recoil);
    const tread = new Float32Array(1);
    stoops.liftFeet(Float32Array.of(crowd.poses.x[person]!), Float32Array.of(crowd.poses.z[person]!), tread, 0);
    return { feet: crowd.poses.feetY[person]!, tread: tread[0]! };
  }

  it("when she flinches on the steps of her door's spur, then her feet are on the tread under her", () => {
    const { feet, tread } = flinchingAt([EDGE.from], (STEP_3.near + STEP_3.far) / 2);
    expect(tread, "control: she is over the steps (m)").toBeGreaterThan(STOOP.rise);
    expect(feet, "her feet (m)").toBeCloseTo(tread, 5);
  });

  it("when she flinches on a walk that is not the door's spur, then she stays at the street's height", () => {
    expect(flinchingAt([], (STEP_3.near + STEP_3.far) / 2).feet).toBe(0);
  });
});

describe("given a rowhome whose stoop runs out across the sidewalk a resident walks", () => {
  const TROUBLE_AHEAD = 10;
  /** A house that faces the lane: the lane's centre runs 1.5 m out from its facade, and its door line meets the leg's middle. */
  function facingLane(): Frontage {
    const mx = START.x + (EDGE.dirX * EDGE.length) / 2;
    const mz = START.z + (EDGE.dirZ * EDGE.length) / 2;
    return { ...HOUSE, yaw: HOUSE_YAW + Math.PI / 2, x: mx - 1.5 * EDGE.dirZ - DOOR.across * EDGE.dirX, z: mz + 1.5 * EDGE.dirX - DOOR.across * EDGE.dirZ };
  }
  /** Each step, 0.1 s apart, at which she is drawn level with the stoop as she walks past on the side of the lane nearest the houses: how far out from the facade, and what she is doing. `alarmed`: she sees trouble ahead just before she is level with its middle. */
  function walkPast(alarmed: boolean): { out: number; activity: number }[] {
    const mid = EDGE.length / 2;
    const mx = START.x + EDGE.dirX * mid;
    const mz = START.z + EDGE.dirZ * mid;
    const house = facingLane();
    const { crowd, person } = leaving(new Stoops([house]));
    crowd.state.floats[person * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral] = -LATERAL_MAX;
    if (alarmed) {
      seesTrouble(crowd, person, mx + EDGE.dirX * TROUBLE_AHEAD, mz + EDGE.dirZ * TROUBLE_AHEAD);
      crowd.state.ints[person * RESIDENT_INT_STRIDE + RESIDENT_INT.alarmTick] = Math.floor((mid / PACE) * DECISION_HZ);
    }
    const level: { out: number; activity: number }[] = [];
    for (let t = (mid - 1.5) / PACE; t <= (mid + 1.5) / PACE; t += 0.1) {
      crowd.step(t, [], true);
      const dx = crowd.poses.x[person]! - house.x;
      const dz = crowd.poses.z[person]! - house.z;
      const out = dx * EDGE.dirZ - dz * EDGE.dirX;
      const across = dx * EDGE.dirX + dz * EDGE.dirZ - DOOR.across;
      if (Math.abs(across) > STOOP.width / 2) continue;
      level.push({ out, activity: crowd.poses.activity[person]! });
    }
    return level;
  }

  it("when she walks past it on the side of the lane nearest the houses, then she is drawn at least the stoop's run and 0.6 m out from the facade while level with it", () => {
    const level = walkPast(false);
    expect(level.length, "steps at which she was level with the stoop").toBeGreaterThan(3);
    for (const { out } of level) expect(out, "out from the facade (m)").toBeGreaterThanOrEqual(STOOP.run + 0.6 - 1e-4);
  });

  it("when she flinches from trouble ahead while level with it, then she is still drawn at least the stoop's run and 0.6 m out from the facade", () => {
    const flinching = walkPast(true).filter(({ activity }) => activity === ACTIVITY.recoil);
    expect(flinching.length, "steps at which she was level with the stoop and flinching").toBeGreaterThan(3);
    for (const { out } of flinching) expect(out, "out from the facade (m)").toBeGreaterThanOrEqual(STOOP.run + 0.6 - 1e-4);
  });

  // mutation: sed -i 's/keepOut(x, z, resident, wayX, wayZ)/keepOut(x, z, resident, this.poses.yaw.map(Math.sin), this.poses.yaw.map(Math.cos))/' src/game/ai/civilians/civilian-crowd.ts
  it("when trouble across the street turns her to face it just past the stoop's side, then she is held off the front as before: not let go toward the house for as long as she looks", () => {
    const at = EDGE.length / 2 + STOOP.width / 2 + 0.2;
    const house = facingLane();
    const { crowd, person } = leaving(new Stoops([house]));
    crowd.state.floats[person * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral] = -LATERAL_MAX;
    seesTrouble(crowd, person, START.x + EDGE.dirX * at + EDGE.dirZ * TROUBLE_AHEAD, START.z + EDGE.dirZ * at - EDGE.dirX * TROUBLE_AHEAD);
    crowd.state.ints[person * RESIDENT_INT_STRIDE + RESIDENT_INT.alarmTick] = Math.floor((at / PACE) * DECISION_HZ);
    let looking = 0;
    for (let t = at / PACE - 0.5; t <= at / PACE + 1.5; t += 1 / FRAME_HZ) {
      crowd.step(t, [], true);
      const dx = crowd.poses.x[person]! - house.x;
      const dz = crowd.poses.z[person]! - house.z;
      const beside = Math.abs(dx * EDGE.dirX + dz * EDGE.dirZ - DOOR.across) - STOOP.width / 2;
      if (crowd.poses.activity[person] !== ACTIVITY.recoil || beside <= 0 || beside > 0.6) continue;
      looking++;
      expect(dx * EDGE.dirZ - dz * EDGE.dirX, `out from the facade, ${beside.toFixed(2)} m past the stoop's side (m)`).toBeGreaterThanOrEqual(STOOP.run + 0.6 - beside - 1e-3);
    }
    expect(looking, "frames she looks at it beside the stoop").toBeGreaterThan(10);
  });

  it("when a point on a stoop's middle is kept out, then it lands the stoop's run and 0.6 m out from the facade on the same line across; a point 3 m to the side is not moved", () => {
    const stoops = new Stoops([HOUSE]);
    const cos = detCos(HOUSE.yaw);
    const sin = detSin(HOUSE.yaw);
    const place = (out: number, across: number): [Float32Array, Float32Array] => [Float32Array.of(HOUSE.x + cos * out + sin * across), Float32Array.of(HOUSE.z - sin * out + cos * across)];
    const read = (xs: Float32Array, zs: Float32Array) => ({ out: (xs[0]! - HOUSE.x) * cos - (zs[0]! - HOUSE.z) * sin, across: (xs[0]! - HOUSE.x) * sin + (zs[0]! - HOUSE.z) * cos });
    const [x, z] = place(STOOP.run / 2, DOOR.across);
    stoops.keepOut(x, z, 0, null, null);
    expect(read(x, z).out, "out from the facade").toBeCloseTo(STOOP.run + 0.6, 3);
    expect(read(x, z).across, "the same line across").toBeCloseTo(DOOR.across, 3);
    const [sx, sz] = place(STOOP.run / 2, DOOR.across + 3);
    stoops.keepOut(sx, sz, 0, null, null);
    expect(read(sx, sz).out, "3 m to the side: not moved").toBeCloseTo(STOOP.run / 2, 3);
  });
});

describe("given a corner rowhome and a resident who walks down the street at its side, 0.7 m clear of its stoop's stone", () => {
  /** A frame of her walk (m), and as much again for a corner's rounding. */
  const FRAME_S = 1 / FRAME_HZ;
  const MOST_M = 2 * PACE * FRAME_S;
  const CLEAR_M = 0.7;

  // mutation: sed -i '/^        if (Math.abs(toFront) > Math.abs(along)) continue;/d' src/game/world/openworld/openworld-stoops.ts
  for (const side of [-1, 1]) {
    it(`when she passes the front's line with the stoop on her ${side < 0 ? "left" : "right"}, then she walks on: no frame moves her more than two of her steps' worth`, () => {
      const mid = EDGE.length / 2;
      const beside = DOOR.across + side * (STOOP.width / 2 + CLEAR_M);
      const house: Frontage = { ...HOUSE, x: START.x + EDGE.dirX * mid - detSin(HOUSE_YAW) * beside, z: START.z + EDGE.dirZ * mid - detCos(HOUSE_YAW) * beside };
      const { crowd, person } = leaving(new Stoops([house]));
      const { x, z, shown } = crowd.poses;
      let most = 0;
      let passed = 0;
      for (let t = (mid - 3) / PACE; t <= (mid + 3) / PACE; t += FRAME_S) {
        const [fromX, fromZ] = [x[person]!, z[person]!];
        const drawn = shown[person] === 1;
        crowd.step(t, [], true);
        if (!drawn) continue;
        passed++;
        most = Math.max(most, hypot2(x[person]! - fromX, z[person]! - fromZ));
      }
      expect(passed, "frames of her walk past the front").toBeGreaterThan(100);
      expect(most, "the farthest she moves in a frame (m)").toBeLessThan(MOST_M);
    });
  }
});

/** Her drawn distance out from HOUSE's facade after one step in which the law's overlay draws her at the middle of its stoop. */
function outAfterOverlayOnStoop(stoops: Stoops | null, marked = false): { out: number; lift: number } {
  const { crowd, person } = leaving(stoops);
  const out = STOOP.run / 2;
  crowd.overlay = (poses) => {
    poses.x[person] = HOUSE.x + detCos(HOUSE.yaw) * out + detSin(HOUSE.yaw) * DOOR.across;
    poses.z[person] = HOUSE.z - detSin(HOUSE.yaw) * out + detCos(HOUSE.yaw) * DOOR.across;
    poses.onSpur[person] = marked ? 1 : 0;
  };
  crowd.step(1, [], true);
  expect(crowd.poses.shown[person], "she is drawn").toBe(1);
  return { out: (crowd.poses.x[person]! - HOUSE.x) * detCos(HOUSE.yaw) - (crowd.poses.z[person]! - HOUSE.z) * detSin(HOUSE.yaw), lift: crowd.poses.feetY[person]! };
}

describe("given a resident the law's overlay draws at the middle of a rowhome's stoop", () => {
  it("when the crowd takes the overlay, then she is drawn the stoop's run and 0.6 m out from the facade", () => {
    expect(outAfterOverlayOnStoop(new Stoops([HOUSE])).out).toBeCloseTo(STOOP.run + 0.6, 3);
  });

  it("when the overlay marks her on the spur (the law's walker on the graph), then she stays where it drew her, on the step under her", () => {
    const drawn = outAfterOverlayOnStoop(new Stoops([HOUSE]), true);
    expect(drawn.out, "out from the facade (m)").toBeCloseTo(STOOP.run / 2, 3);
    expect(drawn.lift, "her height (m)").toBeGreaterThan(0);
  });
});

/** A crowd whose overlay draws her `out` m out from HOUSE's facade on the door's line, marked on the spur as the law's suspects are, stepped once (she is drawn). */
function drawnAt(out: number): { crowd: CivilianCrowd; person: number } {
  const { crowd, person } = leaving(new Stoops([HOUSE]));
  crowd.overlay = (poses) => {
    poses.x[person] = HOUSE.x + detCos(HOUSE.yaw) * out + detSin(HOUSE.yaw) * DOOR.across;
    poses.z[person] = HOUSE.z - detSin(HOUSE.yaw) * out + detCos(HOUSE.yaw) * DOOR.across;
    poses.onSpur[person] = 1;
  };
  crowd.step(1, [], true);
  expect(crowd.poses.shown[person], "she is drawn").toBe(1);
  return { crowd, person };
}

describe("given a resident the law draws on a rowhome's landing or on the sidewalk in front of it", () => {
  it("when a punch knocks her out on the landing, then her throw starts at the sill's height; on the sidewalk, at the street's", () => {
    for (const [out, height] of [[0.2, STOOP.sill], [STOOP.run + 2, 0]] as const) {
      const { crowd, person } = drawnAt(out);
      crowd.takeStrikes();
      crowd.knockOut(person, 1, 1, 0);
      const strikes = crowd.takeStrikes();
      expect(strikes.length, `one throw at ${out} m`).toBe(1);
      expect(strikes[0]!.y, `where she starts at ${out} m out (m)`).toBeCloseTo(height, 2);
    }
  });

  it("when a bullet takes her on the landing, then her throw starts at the sill's height", () => {
    const { crowd, person } = drawnAt(0.2);
    crowd.takeStrikes();
    crowd.shoot(person, 1, 1, 0, 9);
    expect(crowd.takeStrikes()[0]!.y, "where she starts (m)").toBeCloseTo(STOOP.sill, 2);
  });
});

describe("given the city's own map, its residents standing out at a door by their rows", () => {
  const city = buildOpenWorldMap(layOutLots());
  const stooped = city.places.filter((place) => place.doorNode >= 0 && hasStoop(place));
  const home = stooped.find((place) => place.kind === PLACE_KIND.home)!;
  /** The pigeon coop and the rooftop deck, on two rowhomes' roofs: each is entered by its house's own door. */
  const roofPlaces = [PLACE_NAMES.salCoop, PLACE_NAMES.okaforDeck].map((name) => city.places.find((place) => place.name === name)!);
  const shop = city.places.find((place) => place.kind === PLACE_KIND.shop && place.doorNode >= 0)!;
  const ARRIVES = 2;
  const HAZARD_OUT = 10;
  /** What the separation's passes may leave of a gap (m). */
  const RESIDUAL = 0.005;

  /** Residents out at `place`'s door for `purpose`, one for each of `laterals`, the hazard they look at `HAZARD_OUT` m out in the street. */
  function standing(place: Place, purpose: number, laterals: readonly number[]): { crowd: CivilianCrowd; persons: number[] } {
    const crowd = newCrowd(city);
    crowd.stoops = new Stoops(homeFrontages(stooped), stooped.map((other) => other.doorNode));
    const persons = people(crowd, laterals.length, true);
    const { ints, floats } = crowd.state;
    for (const [at, person] of persons.entries()) {
      const row = person * RESIDENT_INT_STRIDE;
      ints[row + RESIDENT_INT.pathCount] = 0;
      ints[row + RESIDENT_INT.place] = city.places.indexOf(place);
      ints[row + RESIDENT_INT.fromPlace] = city.places.indexOf(place);
      ints[row + RESIDENT_INT.legPurpose] = purpose;
      ints[row + RESIDENT_INT.companion] = NO_PLACE;
      ints[row + RESIDENT_INT.departTick] = ARRIVES;
      ints[row + RESIDENT_INT.arriveTick] = ARRIVES;
      ints[row + RESIDENT_INT.nextDecisionTick] = NEVER_TICK;
      seesTrouble(crowd, person, place.doorX + detCos(place.yaw) * HAZARD_OUT, place.doorZ - detSin(place.yaw) * HAZARD_OUT);
      floats[person * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral] = laterals[at]!;
    }
    return { crowd, persons };
  }

  it("when one stands at her rowhome's door and one at a shop's, then the first is on the landing and the second at the street's height", () => {
    for (const purpose of [PURPOSE.stoopTalk, PURPOSE.lookOn]) {
      for (const [place, height] of [[home, STOOP.sill], [shop, 0]] as const) {
        const { crowd, persons } = standing(place, purpose, [0]);
        crowd.step(ARRIVES / DECISION_HZ + 2, [], true);
        expect(crowd.poses.shown[persons[0]!], `${place.name}, purpose ${purpose}: drawn`).toBe(1);
        expect(crowd.poses.feetY[persons[0]!], `${place.name}, purpose ${purpose}: her feet (m)`).toBeCloseTo(height, 3);
      }
    }
  });

  /** The crowd at the middle of `person`'s flinch from the trouble she sees, as the jumpiest makes it: a step back of the whole `RECOIL_STEP_METRES`. */
  function midFlinch(crowd: CivilianCrowd, person: number): void {
    crowd.state.jumpyLook[person] = lookOf(crowd.state.seed, crowd.state.ints, person * RESIDENT_INT_STRIDE);
    crowd.state.jumpy[person] = 1;
    crowd.step(ARRIVES / DECISION_HZ + ACTIVITY_SECONDS.recoil / 2, [], true);
    expect(crowd.poses.activity[person], "control: she is flinching").toBe(ACTIVITY.recoil);
  }

  it("when she flinches back from trouble in the street, then she stays on the landing: not through the house's face and down to the street", () => {
    const { crowd, persons } = standing(home, PURPOSE.lookOn, [0]);
    midFlinch(crowd, persons[0]!);
    expect(crowd.poses.feetY[persons[0]!], "her feet (m)").toBeCloseTo(STOOP.sill, 3);
  });

  it("when she stands alone at the landing's side and flinches along the front past its edge, then she stays on the landing, no nearer the steps", () => {
    const { crowd, persons } = standing(home, PURPOSE.lookOn, [LATERAL_MAX]);
    const [person] = persons as [number];
    seesTrouble(crowd, person, home.doorX - detSin(home.yaw) * HAZARD_OUT, home.doorZ - detCos(home.yaw) * HAZARD_OUT);
    midFlinch(crowd, person);
    const dx = crowd.poses.x[person]! - home.doorX;
    const dz = crowd.poses.z[person]! - home.doorZ;
    expect(dx * detSin(home.yaw) + dz * detCos(home.yaw), "control: she is held at the side (m across)").toBeCloseTo(0.65, 2);
    expect(crowd.poses.feetY[person], "her feet (m)").toBeCloseTo(STOOP.sill, 3);
    expect(Math.abs(dx * detCos(home.yaw) - dz * detSin(home.yaw)), "how far she moved toward the steps (m)").toBeLessThan(0.02);
  });

  /** Puts resident `person` of `crowd`, standing at her door, in a fight met `out` m out from the home's face on its door's line, with `partner` (-1: nobody). */
  function putInFight(crowd: CivilianCrowd, person: number, partner: number, out: number): void {
    const [front] = homeFrontages([home]) as [Frontage];
    const row = person * RESIDENT_INT_STRIDE;
    const { ints } = crowd.state;
    ints[row + RESIDENT_INT.fightTick] = ARRIVES;
    ints[row + RESIDENT_INT.fightPartner] = partner;
    ints[row + RESIDENT_INT.fightBearing] = NO_BEARING;
    ints[row + RESIDENT_INT.fightX] = Math.round((front.x + detCos(front.yaw) * out + detSin(front.yaw) * DOOR.across) * CENTIMETRES_PER_METRE);
    ints[row + RESIDENT_INT.fightZ] = Math.round((front.z - detSin(front.yaw) * out + detCos(front.yaw) * DOOR.across) * CENTIMETRES_PER_METRE);
  }

  it("when two fight at the door, then both are on the landing, and the one a client hears knocked out is thrown from its height", () => {
    const { crowd, persons } = standing(home, PURPOSE.fight, [0, 0]);
    const [victim, striker] = persons as [number, number];
    putInFight(crowd, victim, striker, 0);
    putInFight(crowd, striker, victim, 0);
    const at = ARRIVES / DECISION_HZ + 2;
    crowd.step(at, [], false);
    for (const person of persons) {
      expect(crowd.poses.partner[person], "control: in the fight").toBe(person === victim ? striker : victim);
      expect(crowd.poses.feetY[person], "a fighter's feet (m)").toBeCloseTo(STOOP.sill, 3);
    }
    crowd.takeStrikes();
    crowd.hear(Float64Array.of(EVENT_KIND.knock, victim, at, EVENT_KIND.push, victim, at, EVENT_KIND.alongside, striker, at));
    crowd.step(at + FRAME_SECONDS, [], false);
    const strikes = crowd.takeStrikes();
    expect(strikes.length, "one throw").toBe(1);
    expect(strikes[0]!.guard, "the one knocked out").toBe(victim);
    expect(strikes[0]!.y, "where she starts (m)").toBeCloseTo(STOOP.sill, 2);
  });

  it("when one fights on the third step, then she is on that step", () => {
    const { crowd, persons } = standing(home, PURPOSE.fight, [0]);
    putInFight(crowd, persons[0]!, -1, (STEP_3.near + STEP_3.far) / 2);
    crowd.step(ARRIVES / DECISION_HZ + 2, [], true);
    expect(crowd.poses.shown[persons[0]!], "drawn").toBe(1);
    expect(crowd.poses.feetY[persons[0]!], "her feet (m)").toBeCloseTo(STEP_3.top, 3);
  });

  /** People talking at the door of `place`, one for each of `laterals`, two seconds in: each is drawn. */
  function talkingAtDoor(laterals: readonly number[], place: Place): { crowd: CivilianCrowd; persons: number[] } {
    const stood = standing(place, PURPOSE.stoopTalk, laterals);
    stood.crowd.step(ARRIVES / DECISION_HZ + 2, [], true);
    for (const person of stood.persons) expect(stood.crowd.poses.shown[person], "drawn").toBe(1);
    return stood;
  }

  /** The same at the home's door or `place`'s, each on the landing. */
  function talkingOnLanding(laterals: readonly number[], place = home): { crowd: CivilianCrowd; persons: number[] } {
    const stood = talkingAtDoor(laterals, place);
    for (const person of stood.persons) expect(stood.crowd.poses.feetY[person], "her feet (m)").toBeCloseTo(STOOP.sill, 3);
    return stood;
  }

  it("when two stand at one side of the landing and are pushed apart, then both are on it, a body's width from each other", () => {
    const { crowd, persons } = talkingOnLanding([LATERAL_MAX, 0.9 * LATERAL_MAX]);
    const [first, second] = persons as [number, number];
    const { x, z } = crowd.poses;
    expect(hypot2(x[first]! - x[second]!, z[first]! - z[second]!), "the gap between them (m)").toBeGreaterThanOrEqual(BODY_GAP - RESIDUAL);
  });

  it("when two stand at one side of the door of a place on a rowhome's roof, then both are on the house's landing, a body's width from each other", () => {
    for (const place of roofPlaces) {
      const { crowd, persons } = talkingOnLanding([LATERAL_MAX, 0.9 * LATERAL_MAX], place);
      const [first, second] = persons as [number, number];
      const { x, z } = crowd.poses;
      expect(hypot2(x[first]! - x[second]!, z[first]! - z[second]!), `${place.name}: the gap between them (m)`).toBeGreaterThanOrEqual(BODY_GAP - RESIDUAL);
    }
  });

  it("when three stand at one side of the landing, more than fit beside each other there, then two are on it, the third on the step below, each a body's width from the others", () => {
    const { crowd, persons } = talkingAtDoor([LATERAL_MAX, 0.9 * LATERAL_MAX, 0.8 * LATERAL_MAX], home);
    const { x, z, feetY } = crowd.poses;
    const heights = persons.map((person) => feetY[person]!).sort((a, b) => a - b);
    for (const [at, height] of [STOOP.sill - STOOP.rise, STOOP.sill, STOOP.sill].entries()) expect(heights[at], `feet of the person ${at + 1} from the lowest (m)`).toBeCloseTo(height, 3);
    for (const [first, second] of [[0, 1], [0, 2], [1, 2]] as const) {
      const [a, b] = [persons[first]!, persons[second]!];
      expect(hypot2(x[a]! - x[b]!, z[a]! - z[b]!), `the gap between ${first} and ${second} (m)`).toBeGreaterThanOrEqual(BODY_GAP - RESIDUAL);
    }
  });

  it("when a car runs down one standing on the landing, then her throw starts at the sill's height", () => {
    const { crowd, persons } = talkingOnLanding([0]);
    const [person] = persons as [number];
    const { car } = carAtWalker(crowd, person, 1, 14);
    crowd.takeStrikes();
    crowd.step(ARRIVES / DECISION_HZ + 2 + FRAME_SECONDS, [car], true);
    const strike = crowd.takeStrikes().find((thrown) => thrown.guard === person);
    expect(strike, "she is thrown").toBeDefined();
    expect(strike!.y, "where she starts (m)").toBeCloseTo(STOOP.sill, 2);
  });
});

describe("given a client that hears a knock of a resident walking out of a rowhome's door", () => {
  it("when it throws her from the car nearest, then she starts at the height she was drawn at on the landing", () => {
    const { crowd, person } = leaving(new Stoops([HOUSE], [EDGE.from]));
    const at = 0.1 / PACE;
    crowd.step(at, [], false);
    expect(crowd.poses.feetY[person], "control: she is on the landing (m)").toBeCloseTo(STOOP.sill, 2);
    const car = pooledCar(0);
    car.group.position.set(START.x + 10, 0, START.z);
    crowd.hear(Float64Array.of(EVENT_KIND.knock, person, at, EVENT_KIND.push, person, at));
    crowd.step(at + FRAME_SECONDS, [car], false);
    const strikes = crowd.takeStrikes();
    expect(strikes.length, "one throw").toBe(1);
    expect(strikes[0]!.y, "where she starts (m)").toBeCloseTo(STOOP.sill, 2);
  });
});

describe("given a resident who walks out of a rowhome's door, sits down on its third step, sits, and stands up", () => {
  const FRAME_S = 1 / FRAME_HZ;
  const ONE_FRAME_MM = 45;
  /** The hips travel this much (mm) a frame while the seat does (sitting down, getting up): that is the clip's own motion; any other frame holds `ONE_FRAME_MM`. */
  const SEAT_TRAVEL_FRAME_MM = 65;
  const SOLE_MM = 25;
  /** A tread is the whole of its step: no riser ease. */
  const NO_EASE = 1e-3;
  const MM = 1000;
  const SEAT_OUT = 0.92;
  const SIT_SECONDS = 2;
  const SEAT_AT = 0;
  const SEAT_FROM_MM = -10;
  const SEAT_TO_MM = 15;
  const SHOT_RADIUS = 0.35;
  const STAY_SECONDS = 12;
  /** The end of a stay that holds the getting up and the walk back. */
  const LAST_SECONDS = 4;
  /** First drawn within a step of the door, and back within the drawn spot's lag of it. */
  const NEAR_DOOR_M = 0.1;
  const BACK_AT_DOOR_M = 0.25;
  /** Climbing at `PACE` her root rises up to 44 mm a frame on a riser, and her walk's own bob is on top. */
  const HOMECOMING_FRAME_MM = 50;
  /** Between two treads both feet are off them for a few frames: there is no stairs gait. */
  const CLIMB_FLOAT_MM = 90;
  const HEADING_RAD = 0.01;
  const arriveAt = SEAT_OUT / PACE;
  const sitsAt = arriveAt + ACTIVITY_SECONDS.sitDown;
  const risesAt = sitsAt + SIT_SECONDS;
  const doneAt = risesAt + ACTIVITY_SECONDS.standUp;

  const MAN: DriverLook = { woman: false, shirt: 0xc0392b, pants: 0x333840, hair: 0x3a2618, hat: null, mustache: false };

  /** Resident `person` of the crowd, stepped and drawn every 1/60 s from second `from` to `until` as the engine does (`fillPoses`, separation, `liftWalkers`, then `poseCivilian` with its smoothing): a row for each frame she is shown. */
  function drawFrames(crowd: CivilianCrowd, person: number, stoops: Stoops, from: number, until: number, look = MAN) {
    const mesh = new DummyMesh(1);
    mesh.dress(0, false, look);
    const bones = mesh.geometry.getAttribute(BONES_ATTRIBUTE).array as Float32Array;
    const smoothing = new PoseSmoothing(crowd.poses.count);
    const under = new Float32Array(1);
    const treadAt = (x: number, z: number, ease: number): number => {
      stoops.liftFeet(Float32Array.of(x), Float32Array.of(z), under, 0, ease);
      return under[0]!;
    };
    const hip = new THREE.Vector3();
    const chest = new THREE.Vector3();
    const frames: { at: number; activity: number; feetY: number; spotX: number; spotZ: number; yaw: number; walkY: number; hips: number; chestY: number; x: number; z: number; lowestFoot: number; deepestFoot: number; float: number; seatGapMm: number }[] = [];
    for (let frame = 0; from + frame * FRAME_S <= until; frame++) {
      const at = from + frame * FRAME_S;
      crowd.step(at, [], true);
      if (crowd.poses.shown[person] !== 1) continue;
      smoothing.begin(frame + 1, FRAME_S);
      poseCivilian(mesh, 0, crowd.poses, person, smoothing, stoops);
      const posed = posedOf({ mesh, slot: 0 });
      let lowestFoot = Infinity;
      let deepestFoot = 0;
      const soles = [Infinity, Infinity];
      for (let vertex = 0; vertex < posed.drawn.length; vertex++) {
        const bone = bones[vertex * 4 + 2]! < 0.5 ? bones[vertex * 4]! : bones[vertex * 4 + 1]!;
        if (posed.drawn[vertex] === 0 || (bone !== 10 && bone !== 11)) continue;
        lowestFoot = Math.min(lowestFoot, posed.position[vertex * 3 + 1]!);
        const over = posed.position[vertex * 3 + 1]! - treadAt(posed.position[vertex * 3]!, posed.position[vertex * 3 + 2]!, NO_EASE);
        deepestFoot = Math.min(deepestFoot, over);
        soles[bone - 10] = Math.min(soles[bone - 10]!, over);
      }
      mesh.partPoint(0, 0, hip.set(0, 0.84, 0), hip);
      mesh.partPoint(0, 0, chest.set(0, CHEST_HEIGHT, 0), chest);
      const activity = crowd.poses.activity[person]!;
      const seatGapMm = activity === ACTIVITY.sitSteps && frame % 6 === 0 ? surfaceContact({ mesh, slot: 0 }, posed, (x, z) => treadAt(x, z, NO_EASE)).seatGapMm : NaN;
      frames.push({ at, activity, feetY: crowd.poses.feetY[person]!, spotX: crowd.poses.x[person]!, spotZ: crowd.poses.z[person]!, yaw: crowd.poses.yaw[person]!, walkY: treadAt(crowd.poses.x[person]!, crowd.poses.z[person]!, 0.14), hips: hip.y, x: hip.x, z: hip.z, chestY: chest.y, lowestFoot, deepestFoot, float: Math.min(...soles), seatGapMm });
    }
    return frames;
  }

  /** She walks the spur, then the society sits her at the seat on the door's line, drawn as `drawFrames` does. */
  function followSitter() {
    const stoops = new Stoops([HOUSE], [EDGE.from]);
    const { crowd, person } = leaving(stoops);
    const seatX = HOUSE.x + detCos(HOUSE_YAW) * SEAT_OUT + detSin(HOUSE_YAW) * (DOOR.across + SEAT_AT);
    const seatZ = HOUSE.z - detSin(HOUSE_YAW) * SEAT_OUT + detCos(HOUSE_YAW) * (DOOR.across + SEAT_AT);
    crowd.activityReader = (state, resident, seconds, out) => {
      readActivity(state, resident, seconds, out);
      if (resident !== person || seconds < arriveAt || seconds >= doneAt) return;
      out.placed = true;
      out.fixed = true;
      out.x = seatX;
      out.z = seatZ;
      out.yaw = detAtan2(EDGE.dirX, EDGE.dirZ);
      out.surfaceY = STEP_3.top;
      out.partner = -1;
      out.speed = 0;
      out.walked = 0;
      out.code = seconds < sitsAt ? ACTIVITY.sitDown : seconds < risesAt ? ACTIVITY.sitSteps : ACTIVITY.standUp;
      out.sinceSeconds = seconds < sitsAt ? seconds - arriveAt : seconds < risesAt ? seconds - sitsAt : seconds - risesAt;
      out.leftSeconds = seconds < sitsAt ? sitsAt - seconds : seconds < risesAt ? risesAt - seconds : doneAt - seconds;
    };
    return { frames: drawFrames(crowd, person, stoops, 0, doneAt), crowd, person };
  }

  it("when she is drawn every 1/60 s through the whole sequence, then her root is on the tread under her spot, her root, feet and hips change by no more than a frame's worth, her seat rests on the tread when she sits, and no sitting foot is deeper in the steps than her walk was", () => {
    const { frames } = followSitter();
    const sitting = frames.filter((frame) => isSittingOrRising(frame.activity));
    expect(sitting.length, "frames drawn sitting down, sat and standing up").toBeGreaterThan(Math.round(ACTIVITY_SECONDS.sitDown / FRAME_S));
    for (const frame of sitting) expect(frame.feetY, `her root at ${frame.at.toFixed(3)} s (m)`).toBeCloseTo(frame.walkY, 5);
    const walkDepthMm = Math.min(...frames.filter((frame) => frame.at < arriveAt).map((frame) => frame.deepestFoot)) * MM;
    for (let at = 1; at < frames.length; at++) {
      const [now, before] = [frames[at]!, frames[at - 1]!];
      const travelling = now.activity === ACTIVITY.sitDown || now.activity === ACTIVITY.standUp;
      expect(Math.abs(now.feetY - before.feetY) * MM, `root change at ${now.at.toFixed(3)} s (mm)`).toBeLessThanOrEqual(ONE_FRAME_MM);
      expect(Math.abs(now.hips - before.hips) * MM, `hips change at ${now.at.toFixed(3)} s (mm)`).toBeLessThanOrEqual(travelling ? SEAT_TRAVEL_FRAME_MM : ONE_FRAME_MM);
      expect(Math.abs(now.lowestFoot - before.lowestFoot) * MM, `foot change at ${now.at.toFixed(3)} s (mm)`).toBeLessThanOrEqual(ONE_FRAME_MM);
    }
    const seated = frames.filter((frame) => !Number.isNaN(frame.seatGapMm));
    expect(seated.length, "seat readings").toBeGreaterThan(5);
    for (const frame of seated) {
      expect(frame.seatGapMm, `seat's lowest point over the tread at ${frame.at.toFixed(3)} s (mm)`).toBeGreaterThanOrEqual(SEAT_FROM_MM);
      expect(frame.seatGapMm, `seat's lowest point over the tread at ${frame.at.toFixed(3)} s (mm)`).toBeLessThanOrEqual(SEAT_TO_MM);
    }
    for (const frame of sitting) expect(frame.deepestFoot * MM, `deepest foot vertex in the steps at ${frame.at.toFixed(3)} s (mm)`).toBeGreaterThanOrEqual(walkDepthMm - SOLE_MM);
  });

  it("when a shot or a look passes her drawn chest as she sits, then it meets her, and one 0.5 m above her chest misses", () => {
    const { frames, crowd, person } = followSitter();
    const sat = frames.find((frame) => frame.activity === ACTIVITY.sitSteps)!;
    crowd.step(sat.at, [], true);
    const { x, z } = { x: crowd.poses.x[person]!, z: crowd.poses.z[person]! };
    const ray = (height: number): LookRay => Object.assign(new LookRay(), { eyeX: x - 3, eyeY: height, eyeZ: z, dirX: 1, dirY: 0, dirZ: 0 });
    const meeting = { index: -1, along: Infinity };
    expect(chestMet(crowd.poses, crowd.poses.count, null, ray(sat.chestY), SHOT_RADIUS, 10, meeting).index, "a shot at her drawn chest").toBe(person);
    expect(chestMet(crowd.poses, crowd.poses.count, null, ray(sat.chestY + 0.5), SHOT_RADIUS, 10, meeting).index, "a shot 0.5 m above it").toBe(-1);
    expect(residentMet(crowd.poses, ray(sat.chestY), 10).index, "the look panel at her drawn chest").toBe(person);
  });

  /** A resident of the city's own map told to sit out on her home's stoop seat `seat` (0.4 m to a side of the door's line) for `STAY_SECONDS`, by her rows alone: the society's reader places her. Drawn from `skip` s into the stay. */
  function sitsOut(seat: number, look = MAN, skip = 0) {
    const city = buildOpenWorldMap(layOutLots());
    const homes = city.places.filter((place) => (place.stoopSeats ?? 0) > 0);
    const home = homes[0]!;
    const stoops = new Stoops(homeFrontages(homes), homes.map((place) => place.doorNode));
    const crowd = newCrowd(city);
    crowd.stoops = stoops;
    const [person] = people(crowd, 1, true) as [number];
    const row = person * RESIDENT_INT_STRIDE;
    const { ints } = crowd.state;
    const arrives = 2;
    ints[row + RESIDENT_INT.pathCount] = 0;
    ints[row + RESIDENT_INT.place] = city.places.indexOf(home);
    ints[row + RESIDENT_INT.fromPlace] = city.places.indexOf(home);
    ints[row + RESIDENT_INT.legPurpose] = PURPOSE.stoopSit;
    ints[row + RESIDENT_INT.seat] = seat;
    ints[row + RESIDENT_INT.departTick] = arrives;
    ints[row + RESIDENT_INT.arriveTick] = arrives;
    ints[row + RESIDENT_INT.nextDecisionTick] = arrives + STAY_SECONDS * DECISION_HZ;
    const from = arrives / DECISION_HZ;
    return { home, frames: drawFrames(crowd, person, stoops, from + skip, from + STAY_SECONDS - FRAME_S, look) };
  }

  it("when the society sits her out on a seat 0.4 m to either side of her door, then she comes from the door to it, and from the door to seated no frame moves her root, feet or hips by more than a frame's worth and no foot is deeper in the steps than the walk down the door's own line", () => {
    const spurWalk = followSitter().frames.filter((frame) => frame.at < arriveAt);
    const walkDepthMm = Math.min(...spurWalk.map((frame) => frame.deepestFoot)) * MM;
    for (const seat of [0, 1]) {
      const { home, frames } = sitsOut(seat);
      const seated = frames.findIndex((frame) => frame.activity === ACTIVITY.sitSteps);
      expect(seated, `seat ${seat}: the frame she is sat`).toBeGreaterThan(0);
      expect(hypot2(frames[0]!.x - home.doorX, frames[0]!.z - home.doorZ), `seat ${seat}: how far from the door she is first drawn (m)`).toBeLessThan(NEAR_DOOR_M);
      for (let at = 0; at <= seated; at++) {
        const now = frames[at]!;
        expect(now.deepestFoot * MM, `seat ${seat}: deepest foot vertex in the steps at ${now.at.toFixed(3)} s (mm)`).toBeGreaterThanOrEqual(walkDepthMm - SOLE_MM);
        if (at === 0) continue;
        const before = frames[at - 1]!;
        expect(Math.abs(now.feetY - before.feetY) * MM, `seat ${seat}: root change at ${now.at.toFixed(3)} s (mm)`).toBeLessThanOrEqual(ONE_FRAME_MM);
        expect(Math.abs(now.lowestFoot - before.lowestFoot) * MM, `seat ${seat}: foot change at ${now.at.toFixed(3)} s (mm)`).toBeLessThanOrEqual(ONE_FRAME_MM);
        expect(Math.abs(now.hips - before.hips) * MM, `seat ${seat}: hips change at ${now.at.toFixed(3)} s (mm)`).toBeLessThanOrEqual(now.activity === ACTIVITY.sitDown ? SEAT_TRAVEL_FRAME_MM : ONE_FRAME_MM);
        expect(hypot2(now.x - before.x, now.z - before.z) * MM, `seat ${seat}: hips' level travel at ${now.at.toFixed(3)} s (mm)`).toBeLessThanOrEqual(ONE_FRAME_MM);
      }
    }
  });

  it("when she walks between the door and either seat, both ways, then she faces the way she goes", () => {
    for (const seat of [0, 1]) {
      const { frames } = sitsOut(seat);
      let read = 0;
      for (let at = 1; at < frames.length; at++) {
        const [now, before] = [frames[at]!, frames[at - 1]!];
        const [dx, dz] = [now.spotX - before.spotX, now.spotZ - before.spotZ];
        const metres = hypot2(dx, dz);
        if (metres < 0.01 || now.yaw !== before.yaw) continue;
        read++;
        expect((dx * detSin(now.yaw) + dz * detCos(now.yaw)) / metres, `seat ${seat}: the share of her step at ${now.at.toFixed(3)} s along her facing`).toBeGreaterThan(detCos(HEADING_RAD));
      }
      expect(read, "steps read").toBeGreaterThan(60);
    }
  });

  it("when her stay on either seat ends, then she has walked back to the door, where her next leg starts, and no frame of the whole stay moves her hips by more than a frame's worth", () => {
    for (const seat of [0, 1]) {
      const { home, frames } = sitsOut(seat);
      const last = frames[frames.length - 1]!;
      expect(frames.some((frame) => frame.activity === ACTIVITY.standUp), `seat ${seat}: she got up`).toBe(true);
      expect(hypot2(last.x - home.doorX, last.z - home.doorZ), `seat ${seat}: how far from the door she is at the end (m)`).toBeLessThan(BACK_AT_DOOR_M);
      for (let at = 1; at < frames.length; at++) {
        const now = frames[at]!;
        const rising = now.activity === ACTIVITY.sitDown || now.activity === ACTIVITY.standUp;
        expect(Math.abs(now.hips - frames[at - 1]!.hips) * MM, `seat ${seat}: hips change at ${now.at.toFixed(3)} s (mm)`).toBeLessThanOrEqual(rising ? SEAT_TRAVEL_FRAME_MM : ONE_FRAME_MM);
      }
    }
  });

  it("when a man, a woman and a stout man get up from either seat, turn round on the tread and climb back to the door, then no part of a shoe is inside a step, and the lower of their soles is never far over the tread under it (the shoes went 138 to 171 mm into the step as they turned)", () => {
    for (const [name, look] of [["man", MAN], ["woman", { ...MAN, woman: true }], ["stout man", VIP_LOOK]] as const) {
      for (const seat of [0, 1]) {
        const { frames } = sitsOut(seat, look, STAY_SECONDS - LAST_SECONDS);
        const up = frames.findIndex((frame) => !isSittingOrRising(frame.activity));
        expect(up, `${name}, seat ${seat}: the first frame she is up`).toBeGreaterThan(1);
        expect(frames.length - up, `${name}, seat ${seat}: frames walking back`).toBeGreaterThan(30);
        for (const frame of frames.slice(up)) {
          expect(frame.deepestFoot * MM, `${name}, seat ${seat}: deepest shoe vertex in the steps at ${frame.at.toFixed(3)} s (mm)`).toBeGreaterThanOrEqual(-SOLE_MM);
          expect(frame.float * MM, `${name}, seat ${seat}: the lower sole over its tread at ${frame.at.toFixed(3)} s (mm)`).toBeLessThanOrEqual(CLIMB_FLOAT_MM);
        }
      }
    }
  });

  it("when she comes home up the steps, then her hips rise by no more than a frame's worth: she is not on the first tread before she is drawn at it", () => {
    const stoops = new Stoops([HOUSE], [EDGE.from]);
    const { crowd, person } = leaving(stoops, true);
    const foot = (EDGE.length - STOOP.run) / PACE;
    const frames = drawFrames(crowd, person, stoops, foot - 1, foot + STOOP.run / PACE);
    expect(frames.some((frame) => frame.feetY > STOOP.rise), "she climbs").toBe(true);
    for (let at = 1; at < frames.length; at++) expect(Math.abs(frames[at]!.hips - frames[at - 1]!.hips) * MM, `hips change at ${frames[at]!.at.toFixed(3)} s (mm)`).toBeLessThanOrEqual(HOMECOMING_FRAME_MM);
  });

  it("when she comes home up the steps, then no part of a shoe is inside a step, and the lower of her soles is far over the tread under it for one frame at most: the one before a toe is past a riser's edge, wherever the frames fall", () => {
    /** Where in a frame the drawing starts: at one start alone the frame before the edge was met or missed by luck. */
    const STARTS = 12;
    for (let start = 0; start < STARTS; start++) {
      const stoops = new Stoops([HOUSE], [EDGE.from]);
      const { crowd, person } = leaving(stoops, true);
      const foot = (EDGE.length - STOOP.run) / PACE;
      const frames = drawFrames(crowd, person, stoops, foot - 0.6 + (start / STARTS) * FRAME_S, foot + STOOP.run / PACE);
      expect(frames.some((frame) => frame.feetY > STOOP.sill - STOOP.rise / 2), "she reaches the landing").toBe(true);
      for (const [at, frame] of frames.entries()) {
        expect(frame.deepestFoot * MM, `start ${start}: deepest shoe vertex in the steps at ${frame.at.toFixed(3)} s (mm)`).toBeGreaterThanOrEqual(-SOLE_MM);
        const stays = Math.min(frame.float, frames[at + 1]?.float ?? 0);
        expect(stays * MM, `start ${start}: her lower sole over its tread at ${frame.at.toFixed(3)} s and a frame later (mm)`).toBeLessThanOrEqual(CLIMB_FLOAT_MM);
      }
    }
  });
});
