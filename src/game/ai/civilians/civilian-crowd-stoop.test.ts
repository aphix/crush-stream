import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../../kernel/constants.ts";
import { detAtan2, detCos, detSin } from "../../kernel/physics-core.js";
import { DOOR, type Frontage, STOOP, stoopStepRange } from "../../world/openworld/openworld-facade-solids.ts";
import { Stoops } from "../../world/openworld/openworld-stoops.ts";
import { ACTIVITY, ACTIVITY_SECONDS, isSittingOrRising } from "./civilian-activity.ts";
import { chestMet, LookRay, residentMet } from "./civilian-look.ts";
import { CHEST_HEIGHT } from "./civilian-crowd-constants.ts";
import { PoseSmoothing } from "../../present/civilian-anim-smoothing.ts";
import { poseCivilian } from "../../present/civilian-pose.ts";
import { surfaceContact } from "../../present/dummy-posed-census.test-util.ts";
import { posedOf } from "../../present/dummy-posed.test-util.ts";
import { BONES_ATTRIBUTE } from "../../present/dummy-rig.ts";
import { DummyMesh } from "../../present/ragdoll-mesh.ts";
import { pooledCar } from "../../contact/crash-scenarios.test-util.ts";
import { EVENT_KIND, LATERAL_MAX, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE } from "./civilian-constants.ts";
import { PACE, people, sendAlong, streetEdge } from "./civilian-crowd-contact.test-util.ts";
import { FRAME_SECONDS, newCrowd } from "./civilian-crowd.test-util.ts";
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

/** A crowd whose resident `person` walks along the edge at `PACE` from the first second, the stoops in place or not: out of her door at its first node, or (`coming`) home from the far end to it. */
function leaving(stoops: Stoops | null, coming = false): { crowd: CivilianCrowd; person: number } {
  const crowd = newCrowd(map);
  const [person] = people(crowd, 1, true) as [number];
  crowd.stoops = stoops;
  if (coming) sendAlong(crowd, person, EDGE, EDGE.to, EDGE.from);
  else sendAlong(crowd, person, EDGE, EDGE.from, EDGE.to);
  return { crowd, person };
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

describe("given a rowhome whose stoop runs out across the sidewalk a resident walks", () => {
  it("when she walks past it on the side of the lane nearest the houses, then she is drawn at least the stoop's run and 0.6 m out from the facade while level with it", () => {
    const yaw = HOUSE_YAW + Math.PI / 2;
    const mid = EDGE.length / 2;
    const mx = START.x + EDGE.dirX * mid;
    const mz = START.z + EDGE.dirZ * mid;
    // A house that faces the lane: the lane's centre runs 1.5 m out from its facade, and its door line meets the leg's middle.
    const house: Frontage = { ...HOUSE, yaw, x: mx - 1.5 * EDGE.dirZ - DOOR.across * EDGE.dirX, z: mz + 1.5 * EDGE.dirX - DOOR.across * EDGE.dirZ };
    const { crowd, person } = leaving(new Stoops([house]));
    crowd.state.floats[person * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral] = -LATERAL_MAX;
    let level = 0;
    for (let t = (mid - 1.5) / PACE; t <= (mid + 1.5) / PACE; t += 0.1) {
      crowd.step(t, [], true);
      const dx = crowd.poses.x[person]! - house.x;
      const dz = crowd.poses.z[person]! - house.z;
      const out = dx * EDGE.dirZ - dz * EDGE.dirX;
      const across = dx * EDGE.dirX + dz * EDGE.dirZ - DOOR.across;
      if (Math.abs(across) > STOOP.width / 2) continue;
      level++;
      expect(out, `out from the facade, ${across.toFixed(2)} m across the door line`).toBeGreaterThanOrEqual(STOOP.run + 0.6 - 1e-4);
    }
    expect(level, "steps at which she was level with the stoop").toBeGreaterThan(3);
  });

  it("when a point on a stoop's middle is kept out, then it lands the stoop's run and 0.6 m out from the facade on the same line across; a point 3 m to the side is not moved", () => {
    const stoops = new Stoops([HOUSE]);
    const cos = detCos(HOUSE.yaw);
    const sin = detSin(HOUSE.yaw);
    const place = (out: number, across: number): [Float32Array, Float32Array] => [Float32Array.of(HOUSE.x + cos * out + sin * across), Float32Array.of(HOUSE.z - sin * out + cos * across)];
    const read = (xs: Float32Array, zs: Float32Array) => ({ out: (xs[0]! - HOUSE.x) * cos - (zs[0]! - HOUSE.z) * sin, across: (xs[0]! - HOUSE.x) * sin + (zs[0]! - HOUSE.z) * cos });
    const [x, z] = place(STOOP.run / 2, DOOR.across);
    stoops.keepOut(x, z, 0);
    expect(read(x, z).out, "out from the facade").toBeCloseTo(STOOP.run + 0.6, 3);
    expect(read(x, z).across, "the same line across").toBeCloseTo(DOOR.across, 3);
    const [sx, sz] = place(STOOP.run / 2, DOOR.across + 3);
    stoops.keepOut(sx, sz, 0);
    expect(read(sx, sz).out, "3 m to the side: not moved").toBeCloseTo(STOOP.run / 2, 3);
  });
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
  /** The two frames after she is placed at her seat 0.4 m off the door's line (the brain's spot jumps that far) are allowed this much; so is the hips' travel getting up (the seat's 0.7 m over 0.6 s). */
  const PLACED_FRAME_MM = 65;
  const SOLE_MM = 25;
  /** A tread is the whole of its step: no riser ease. */
  const NO_EASE = 1e-3;
  /** Sliding in off the door line her drawn spot trails her seat, so for a tenth of a second a foot is this much deeper in a riser than the walk was. */
  const SLIDE_IN_MM = 70;
  const MM = 1000;
  const SEAT_OUT = 0.92;
  const SIT_SECONDS = 2;
  const SEAT_AT = 0.4;
  const SEAT_FROM_MM = -10;
  const SEAT_TO_MM = 15;
  const SHOT_RADIUS = 0.35;
  const arriveAt = SEAT_OUT / PACE;
  const sitsAt = arriveAt + ACTIVITY_SECONDS.sitDown;
  const risesAt = sitsAt + SIT_SECONDS;
  const doneAt = risesAt + ACTIVITY_SECONDS.standUp;

  /** The crowd stepped and drawn every 1/60 s as the engine does (`fillPoses`, separation, `liftWalkers`, then `poseCivilian` with its smoothing): she walks the spur, then the society sits her at the seat `SEAT_AT` m off the door's line. */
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
    const mesh = new DummyMesh(1);
    mesh.dress(0, false, { woman: false, shirt: 0xc0392b, pants: 0x333840, hair: 0x3a2618, hat: null, mustache: false });
    const bones = mesh.geometry.getAttribute(BONES_ATTRIBUTE).array as Float32Array;
    const smoothing = new PoseSmoothing(crowd.poses.count);
    const under = new Float32Array(1);
    const treadAt = (x: number, z: number, ease: number): number => {
      stoops.liftFeet(Float32Array.of(x), Float32Array.of(z), under, 0, ease);
      return under[0]!;
    };
    const hip = new THREE.Vector3();
    const chest = new THREE.Vector3();
    const frames: { at: number; activity: number; feetY: number; walkY: number; hips: number; chestY: number; lowestFoot: number; deepestFoot: number; seatGapMm: number }[] = [];
    for (let frame = 0; frame * FRAME_S <= doneAt; frame++) {
      const at = frame * FRAME_S;
      crowd.step(at, [], true);
      if (crowd.poses.shown[person] !== 1) continue;
      smoothing.begin(frame + 1, FRAME_S);
      poseCivilian(mesh, 0, crowd.poses, person, smoothing, stoops);
      const posed = posedOf({ mesh, slot: 0 });
      let lowestFoot = Infinity;
      let deepestFoot = 0;
      for (let vertex = 0; vertex < posed.drawn.length; vertex++) {
        const bone = bones[vertex * 4 + 2]! < 0.5 ? bones[vertex * 4]! : bones[vertex * 4 + 1]!;
        if (posed.drawn[vertex] === 0 || (bone !== 10 && bone !== 11)) continue;
        lowestFoot = Math.min(lowestFoot, posed.position[vertex * 3 + 1]!);
        deepestFoot = Math.min(deepestFoot, posed.position[vertex * 3 + 1]! - treadAt(posed.position[vertex * 3]!, posed.position[vertex * 3 + 2]!, NO_EASE));
      }
      mesh.partPoint(0, 0, hip.set(0, 0.84, 0), hip);
      mesh.partPoint(0, 0, chest.set(0, CHEST_HEIGHT, 0), chest);
      const activity = crowd.poses.activity[person]!;
      const seatGapMm = activity === ACTIVITY.sitSteps && frame % 6 === 0 ? surfaceContact({ mesh, slot: 0 }, posed, (x, z) => treadAt(x, z, NO_EASE)).seatGapMm : NaN;
      frames.push({ at, activity, feetY: crowd.poses.feetY[person]!, walkY: treadAt(crowd.poses.x[person]!, crowd.poses.z[person]!, 0.14), hips: hip.y, chestY: chest.y, lowestFoot, deepestFoot, seatGapMm });
    }
    return { frames, crowd, person };
  }

  it("when she is drawn every 1/60 s through the whole sequence, then her root is on the tread under her spot, her root, feet and hips change by no more than a frame's worth, her seat rests on the tread when she sits, and no sitting foot is deeper in the steps than her walk was", () => {
    const { frames } = followSitter();
    const sitting = frames.filter((frame) => isSittingOrRising(frame.activity));
    expect(sitting.length, "frames drawn sitting down, sat and standing up").toBeGreaterThan(Math.round(ACTIVITY_SECONDS.sitDown / FRAME_S));
    for (const frame of sitting) expect(frame.feetY, `her root at ${frame.at.toFixed(3)} s (m)`).toBeCloseTo(frame.walkY, 5);
    const walkDepthMm = Math.min(...frames.filter((frame) => frame.at < arriveAt).map((frame) => frame.deepestFoot)) * MM;
    const placedAt = frames.findIndex((frame) => frame.activity === ACTIVITY.sitDown);
    for (let at = 1; at < frames.length; at++) {
      const [now, before] = [frames[at]!, frames[at - 1]!];
      const bound = at === placedAt || at === placedAt + 1 ? PLACED_FRAME_MM : ONE_FRAME_MM;
      expect(Math.abs(now.feetY - before.feetY) * MM, `root change at ${now.at.toFixed(3)} s (mm)`).toBeLessThanOrEqual(ONE_FRAME_MM);
      expect(Math.abs(now.hips - before.hips) * MM, `hips change at ${now.at.toFixed(3)} s (mm)`).toBeLessThanOrEqual(Math.max(bound, PLACED_FRAME_MM));
      expect(Math.abs(now.lowestFoot - before.lowestFoot) * MM, `foot change at ${now.at.toFixed(3)} s (mm)`).toBeLessThanOrEqual(bound);
    }
    const seated = frames.filter((frame) => !Number.isNaN(frame.seatGapMm));
    expect(seated.length, "seat readings").toBeGreaterThan(5);
    for (const frame of seated) {
      expect(frame.seatGapMm, `seat's lowest point over the tread at ${frame.at.toFixed(3)} s (mm)`).toBeGreaterThanOrEqual(SEAT_FROM_MM);
      expect(frame.seatGapMm, `seat's lowest point over the tread at ${frame.at.toFixed(3)} s (mm)`).toBeLessThanOrEqual(SEAT_TO_MM);
    }
    for (const frame of sitting) expect(frame.deepestFoot * MM, `deepest foot vertex in the steps at ${frame.at.toFixed(3)} s (mm)`).toBeGreaterThanOrEqual(walkDepthMm - SOLE_MM - SLIDE_IN_MM);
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
});
