import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { PLACE_NAMES } from "../ai/civilians/civilian-cast.ts";
import { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { CivilianRemote } from "../ai/civilians/civilian-remote.ts";
import { STRIKE_SECONDS, struckAt } from "../ai/civilians/society-golf.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { BODY_KIND } from "../net/body-codec.ts";
import { EFFECT } from "../present/effect-synth.ts";
import { PANE_CRACK_IMPULSE } from "../present/hit-synth.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { personOf } from "./people-index.ts";
import { GolfHits } from "./openworld-golf-hits.ts";
import { OpenWorldGolf } from "./openworld-golf.ts";

const map = buildOpenWorldMap(layOutLots());
const SEED = 5;
const GOLFER = 7;
/** Longer (s) than any ball flies. */
const DOWN_AFTER = 13;

type Heard = { what: string; strength: number; x: number; y: number; z: number };

/** An ear that writes down what it is given. */
function listener() {
  const heard: Heard[] = [];
  const nameOf = (kind: number): string => Object.entries(EFFECT).find(([, at]) => at === kind)![0];
  return {
    heard,
    sounds: {
      cityEffect: (kind: number, strength: number, x: number, y: number, z: number): void => void heard.push({ what: nameOf(kind), strength, x, y, z }),
      cityLanding: (kind: number, strength: number, surface: string, x: number, y: number, z: number): void => void heard.push({ what: `${nameOf(kind)} on ${surface}`, strength, x, y, z }),
      cityHit: (a: string, b: string, speed: number, x: number, y: number, z: number): void => void heard.push({ what: `${a} on ${b}`, strength: speed, x, y, z }),
    },
  };
}

const cityOf = (residents: number): CivilianCrowd => new CivilianCrowd(map, SEED, residents, CivilianRemote.open((error) => { throw error; }), true);

/** What is heard of one swing of a golfer on the first mat, each with the time (s) from her club meeting the ball. */
function swingHeard(): { golf: OpenWorldGolf; heard: (Heard & { at: number })[] } {
  const { state, poses } = cityOf(60);
  const { heard, sounds } = listener();
  const golf = new OpenWorldGolf(map, null, null, sounds);
  state.seatOwner[state.venues.seatBase[map.places.findIndex((place) => place.name === PLACE_NAMES.range)]!] = GOLFER;
  poses.shown[GOLFER] = 1;
  poses.activity[GOLFER] = ACTIVITY.teeOff;
  const timed: (Heard & { at: number })[] = [];
  for (let frame = -2 * FRAME_HZ; frame < 0.5 * FRAME_HZ; frame++) {
    const at = frame / FRAME_HZ;
    poses.activityClock[GOLFER] = STRIKE_SECONDS + at;
    golf.frame({ state, poses, crowdSeconds: struckAt(0, 40) + at, eventLog: () => new Float64Array(0) });
    timed.push(...heard.splice(0).map((sound) => ({ ...sound, at })));
  }
  return { golf, heard: timed };
}

/** What is heard of ball `swing` of the first mat, watched `every` s. */
function flightHeard(swing: number, every: number): { golf: OpenWorldGolf; heard: Heard[] } {
  const { heard, sounds } = listener();
  const golf = new OpenWorldGolf(map, null, null, sounds);
  golf.strike(SEED, 0, swing, true);
  heard.length = 0;
  for (let after = every; after <= DOWN_AFTER; after += every) golf.advance(struckAt(0, swing) + after);
  return { golf, heard };
}

describe("given a golfer on her mat", () => {
  it("when she swings, then her club is heard through the air just before the strike, each once and at her ball", () => {
    const { golf, heard } = swingHeard();
    expect(heard.map(({ what }) => what).join(), "in this order").toBe("whoosh,clubStrike");
    const [whoosh, strike] = heard;
    expect(whoosh!.at, "the whoosh, s from the strike").toBeCloseTo(-0.2, 1);
    expect(Math.abs(strike!.at), "the strike, s from the club meeting the ball").toBeLessThan(2 / FRAME_HZ);
    expect(Math.hypot(strike!.x - golf.tees[0]!, strike!.y - golf.tees[1]!, strike!.z - golf.tees[2]!), "m from her ball").toBeLessThan(0.01);
  });
});

describe("given golf balls on their way over the city", () => {
  it("when one cracks a window, then the crack of a pane is heard at it once, and no pane is heard where none cracks", () => {
    let cracked = 0;
    for (let swing = 0; swing < 200; swing++) {
      const { golf, heard } = flightHeard(swing, 1 / 20);
      const panes = heard.filter(({ what }) => what === "glass on glass");
      expect(panes.length, `swing ${swing}: panes heard`).toBe(golf.panes.cracked);
      if (golf.panes.cracked === 0) continue;
      cracked++;
      const at = golf.panes.crackedAt.findIndex((second) => second > 0);
      expect(panes[0]!.strength, "a crack, not a pane that falls out").toBe(PANE_CRACK_IMPULSE);
      expect(Math.hypot(panes[0]!.x - golf.panes.crackAt[3 * at]!, panes[0]!.z - golf.panes.crackAt[3 * at + 2]!), "m from the crack").toBeLessThan(1);
    }
    expect(cracked, "control: panes cracked").toBeGreaterThan(5);
  });

  it("when one bounces, then each bounce is heard, the first the loudest", () => {
    const { heard } = flightHeard(1, 1 / 20);
    expect(heard.length, "bounces").toBeGreaterThan(1);
    expect(Math.max(...heard.map(({ strength }) => strength)), "the loudest").toBe(heard[0]!.strength);
  });

  it("when they have come to rest, on a roof or on the ground, then each was last heard where it lies", () => {
    const wrong: string[] = [];
    let onGround = 0;
    for (let swing = 0; swing < 60; swing++) {
      const { golf, heard } = flightHeard(swing, 1 / 20);
      const last = heard.at(-1);
      if (last === undefined || Math.hypot(last.x - golf.x[0]!, last.y - golf.y[0]!, last.z - golf.z[0]!) > 0.1) wrong.push(`${swing}, ${golf.y[0]!.toFixed(1)} m up`);
      if (golf.y[0]! < 1) onGround++;
    }
    expect(wrong.join("; "), "balls not heard where they lie").toBe("");
    expect(onGround, "control: on the ground").toBeGreaterThan(10);
  });

  it("when a machine only catches up with a ball long down, then nothing of it is heard", () => {
    expect(flightHeard(1, 1 / 20).heard.length, "control: watched as it flew").toBeGreaterThan(0);
    expect(flightHeard(1, DOWN_AFTER).heard).toHaveLength(0);
  });
});

/** What is heard of a ball that comes through (0, 1.2, 0), past whoever or whatever `meets` it. */
function metHeard(meets: "somebody" | "a player" | "a cop" | "a car's metal" | "nobody"): string {
  const crowd = cityOf(60);
  crowd.step(1, [], true);
  const { poses } = crowd;
  poses.shown.fill(0);
  if (meets === "somebody") {
    poses.shown[0] = 1;
    poses.age[0] = 40;
    poses.activity[0] = ACTIVITY.none;
    poses.feetY[0] = poses.x[0] = poses.z[0] = 0;
  }
  const { heard, sounds } = listener();
  const car = { stored: false, group: { position: { x: 0, y: 0, z: 0 } }, strikeFitting: () => false };
  const ports = {
    cars: () => (meets === "a car's metal" ? [car] : []) as never,
    pickCar: (_ray: LookRay, _range: number, out: { car: number; along: number }): void => void Object.assign(out, { car: 0, along: 1 }),
    shotSparks: () => {},
    isClient: () => false,
    sounds,
  };
  new GolfHits(crowd, ports, {
    struck: () => {},
    actorPlace: (actor, out) => (Object.assign(out, { x: 0, y: 1.2, z: 0 }), meets === "a player" && actor === 1),
    strikeActor: () => {},
    bonked: () => {},
    met: (ray, radius, reach, out) => {
      out.aim(ray, reach);
      out.ask(0, crowd.poses, crowd.poses.bodies, null, null, null, radius);
      if (meets === "a cop") Object.assign(out, { person: personOf(BODY_KIND.cop, 0, crowd.poses.bodies), along: 1 });
    },
  }).meet(Object.assign(new LookRay(), { eyeX: -1, eyeY: 1.2, eyeZ: 0, dirX: 1, dirY: 0, dirZ: 0 }), 2, GOLFER);
  return heard.map(({ what }) => what).join();
}

describe("given somebody or something in the way of a golf ball", () => {
  for (const { meets, expected } of [{ meets: "somebody", expected: "smack" }, { meets: "a player", expected: "smack" }, { meets: "a cop", expected: "smack" }, { meets: "a car's metal", expected: "plastic on steel" }, { meets: "nobody", expected: "" }] as const) {
    it(`when it meets ${meets}, then what is heard is "${expected}"`, () => {
      expect(metHeard(meets)).toBe(expected);
    });
  }
});
