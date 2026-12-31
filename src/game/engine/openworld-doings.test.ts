import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { fieldOff } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { addBodyRecord, BODY_KIND, BODY_POSTURE, clearBodyFrame, DOING, GRASP, makeBodyFrame, packArms } from "../net/body-codec.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { raisedAt } from "../present/hand-grips.ts";
import { HOVER } from "../present/walker-rocker.ts";
import { LADDER } from "../world/openworld/openworld-roofs.ts";
import type { WayUp } from "../world/openworld/openworld-ways-up.ts";
import { WAY } from "../world/openworld/walk-graph.ts";
import { TORSO_ABOVE_FEET } from "./body-follow.ts";
import { likesHand, OpenWorldDoings, PET_S } from "./openworld-doings.ts";
import { OpenWorldPlayers } from "./openworld-players.ts";

const FRAME = 1 / FRAME_HZ;
const OWN = 0;
const CAR = 3;
const DOG = 40;
const SHOP = 7;
/** Somebody who lies at the origin. */
const DOWNED = 61;
const BODY_SLOT = 5;
/** He stands here (m), before the one seat, whose hips are at the origin facing him. */
const STANDS = { x: 0, z: 0.8 };
const SEATS = Float64Array.of(0, 0, 0, 0.48, 0, 0.3, 0, 0.8, -1);
const COUNTER = [0, 1.5, 0, 1.1];

/** A ladder on a wall at z 1.32, the climber's line through where he stands. */
const LADDER_WAY: WayUp = { roof: 0, place: 0, kind: WAY.ladder, x: STANDS.x, z: STANDS.z + LADDER.climber, outX: 0, outZ: -1, sideX: 1, sideZ: 0, foot: 0, top: 9, landings: [], topX: 0, topZ: 2 };

type Says = { doing?: number; target?: number; slot?: number; shots?: number; y?: number; posture?: number };

/** One other player as this machine reads him, and what drawing his doings asked of the world. */
function watched() {
  const players = new OpenWorldPlayers(100);
  const frame = makeBodyFrame();
  const pets: { animal: number; seconds: number }[] = [];
  const asked: { what: string; who: number; player: number }[] = [];
  const veiled = new Set<number>();
  const body = { slot: -1 };
  /** The leap his body was last told of (-1: none). */
  const told = { leap: -1 };
  const doings = new OpenWorldDoings({
    players,
    ways: () => [LADDER_WAY],
    seats: () => SEATS,
    animalAt: (civilian, out) => {
      Object.assign(out, { x: 0, z: 1.2, dog: true });
      return civilian === DOG;
    },
    counterAt: (place) => (place === SHOP ? COUNTER : undefined),
    crowdSeconds: () => 0,
    slotOf: () => body.slot,
    host: { torso: () => false, veil: (slot, on) => void (on ? veiled.add(slot) : veiled.delete(slot)), leap: (_slot, _to, word) => void (told.leap = word) },
    pet: (animal, seconds) => void pets.push({ animal, seconds }),
    feed: () => {},
    downedAt: (who, out) => {
      Object.assign(out, { x: 0, y: 0, z: 0 });
      return who === DOWNED;
    },
    helpUp: (who, player) => void asked.push({ what: "hand", who, player }),
    callFor: (who) => void asked.push({ what: "call", who, player: -1 }),
  });
  /** A frame in which his record says `says` (null: he is in a car). */
  const draw = (says: Says | null): void => {
    clearBodyFrame(frame);
    if (says !== null) {
      const at = addBodyRecord(frame, BODY_KIND.player, CAR, says.posture ?? BODY_POSTURE.stand);
      frame.pos.set([STANDS.x, says.y ?? 1, STANDS.z], 3 * at);
      frame.heading[at] = Math.PI;
      frame.activity[at] = says.doing ?? DOING.none;
      frame.target[at] = says.target ?? 0;
      frame.arms[at] = packArms(says.slot ?? 0, says.shots ?? 0);
    }
    players.clearRows();
    players.readArms(frame, OWN, 0);
    doings.frame(FRAME);
  };
  const run = (seconds: number, says: Says | null): void => {
    for (let f = 0; f < Math.round(seconds / FRAME); f++) draw(says);
  };
  const { poses } = players;
  const seen = () => ({ shown: poses.shown[CAR] === 1, activity: poses.activity[CAR]!, x: poses.x[CAR]!, z: poses.z[CAR]!, held: poses.held[CAR]!, raised: raisedAt(poses.use[CAR]!) });
  return { players, doings, pets, asked, veiled, body, told, draw, run, seen };
}

const SITS = { doing: DOING.sit, target: 0 };

describe("given another player whose record says he sits on a street seat", () => {
  it("when he was seen on his feet before, then he sits down on it within 2 s; when he is first seen seated, he is on it in the first frame", () => {
    const watching = watched();
    watching.run(FRAME, {});
    watching.run(FRAME, SITS);
    expect(watching.seen().activity, "a frame after he said so").not.toBe(ACTIVITY.sit);
    watching.run(2, SITS);
    const joined = watched();
    joined.run(FRAME, SITS);
    for (const [who, seen] of [["watching", watching.seen()], ["just joined", joined.seen()]] as const) {
      expect(seen.shown, `${who}: drawn as a figure`).toBe(true);
      expect(seen.activity, `${who}: seated`).toBe(ACTIVITY.sit);
      expect(Math.hypot(seen.x, seen.z), `${who}: his hips from the seat's spot (m)`).toBeLessThan(1e-3);
    }
  });

  it("when his body stands on this machine, then it is not drawn while his figure is, and is again once he has got up", () => {
    const w = watched();
    w.body.slot = BODY_SLOT;
    w.run(FRAME, {});
    w.run(2, SITS);
    expect(fieldOff({ count: w.veiled.size, his: w.veiled.has(BODY_SLOT) }, { count: 1, his: true }), "bodies not drawn").toBeUndefined();
    w.run(1.5, { doing: DOING.claim, target: 0 });
    expect(w.seen().shown, "his figure is gone").toBe(false);
    expect(w.veiled.size, "bodies not drawn").toBe(0);
  });

  // mutation: sed -i 's/^    if (doing === DOING.grasped) {/    if (doing < 0) {/' src/game/engine/openworld-doings.ts
  it("when his record says a cop has him by the hands, then he is drawn so while he pulls too, in cuffs once he is led, and in his own body when he is loose or lies", () => {
    const w = watched();
    w.body.slot = BODY_SLOT;
    w.run(FRAME, {});
    for (const [target, activity] of [[GRASP.held, ACTIVITY.cuffing], [GRASP.pulls, ACTIVITY.cuffing], [GRASP.cuffed, ACTIVITY.cuffed]] as const) {
      w.run(0.3, { doing: DOING.grasped, target });
      expect(w.seen().shown, `grasp ${target}: his figure`).toBe(true);
      expect(w.seen().activity, `grasp ${target}`).toBe(activity);
      expect(w.veiled.has(BODY_SLOT), `grasp ${target}: his body is not drawn`).toBe(true);
    }
    w.run(FRAME, { doing: DOING.grasped, target: GRASP.held, posture: BODY_POSTURE.down });
    expect(w.seen().shown, "on the ground").toBe(false);
    w.run(0.3, { doing: DOING.grasped, target: GRASP.held });
    w.run(FRAME, {});
    expect(w.seen().shown, "loose").toBe(false);
    expect(w.veiled.size, "bodies not drawn").toBe(0);
  });

  // mutation: sed -i 's/players.doing\[car\] === DOING.leap \&\& place/false \&\& place/' src/game/engine/openworld-doings.ts
  it("when his record says he is in a leap, then his body is told which and stays the one drawn, and is told when he is down", () => {
    const w = watched();
    w.body.slot = BODY_SLOT;
    w.run(FRAME, { doing: DOING.leap, target: 4321 });
    expect(w.told.leap, "in the air").toBe(4321);
    expect(fieldOff({ figure: w.seen().shown, bodiesNotDrawn: w.veiled.size }, { figure: false, bodiesNotDrawn: 0 }), "what is drawn").toBeUndefined();
    w.run(FRAME, {});
    expect(w.told.leap, "on his feet").toBe(-1);
  });

  it("when his body is stood again in the same slot while he sits, then that body is not drawn either", () => {
    const w = watched();
    w.body.slot = BODY_SLOT;
    w.run(2, SITS);
    // What `DummyMesh.hide` does to a slot whose dummy goes.
    w.veiled.delete(BODY_SLOT);
    w.run(FRAME, SITS);
    expect(w.veiled.has(BODY_SLOT), "the new body not drawn").toBe(true);
  });

  it("when he has it or is on his way to it, then it is taken; when he does nothing, it is not", () => {
    const w = watched();
    for (const doing of [DOING.claim, DOING.sit]) {
      w.run(FRAME, { doing, target: 0 });
      expect(w.doings.takes(0), `doing ${doing}`).toBe(true);
      expect(w.doings.takes(1), `another seat, doing ${doing}`).toBe(false);
    }
    w.run(FRAME, {});
    expect(w.doings.takes(0), "on his feet").toBe(false);
  });
});

describe("given another player whose record says he dances", () => {
  it("when he does, then he is drawn dancing where he stands, his body not; when he does nothing again, he is in his own body within 0.5 s", () => {
    const w = watched();
    w.body.slot = BODY_SLOT;
    w.run(FRAME, {});
    w.run(1, { doing: DOING.dance });
    const { shown, activity, x, z } = w.seen();
    expect(fieldOff({ shown, activity }, { shown: true, activity: ACTIVITY.dance })).toBeUndefined();
    expect(hypot2(x - STANDS.x, z - STANDS.z), "from where he stands (m)").toBeLessThan(0.01);
    expect(w.veiled.has(BODY_SLOT), "his body is not drawn").toBe(true);
    w.run(0.5, {});
    expect(w.seen().shown, "his figure is gone").toBe(false);
    expect(w.veiled.size, "bodies not drawn").toBe(0);
  });

  it("when he does so in the club under the street, on a stoop's landing or on a roof, then his figure's feet are on that floor", () => {
    for (const floor of [-4, 0, 0.9, 13.9]) {
      const w = watched();
      w.run(FRAME, {});
      w.run(1, { doing: DOING.dance, y: floor + HOVER + TORSO_ABOVE_FEET });
      expect(w.players.poses.feetY[CAR], `on a floor at ${floor} m`).toBeCloseTo(floor, 2);
    }
  });
});

describe("given another player whose record says he is on a ladder", () => {
  // mutation: sed -i 's/^    this.figures\[car\]!.hang(this.world.ways()\[way\]!, place.x, place.y - TORSO_ABOVE_FEET/    this.figures[car]!.hang(this.world.ways()[way]!, place.x, 0/' src/game/engine/openworld-doings.ts
  it("when he is five metres up it, then he is drawn climbing with his feet at that height, and higher as his record rises; and one that is not near him is refused", () => {
    const w = watched();
    const { poses } = w.players;
    w.run(FRAME, { doing: DOING.climb, target: 0, y: 5 + TORSO_ABOVE_FEET });
    expect(w.seen().activity, "his clip").toBe(ACTIVITY.climb);
    expect(poses.feetY[CAR], "his feet (m)").toBeCloseTo(5, 4);
    const clock = poses.activityClock[CAR]!;
    w.run(FRAME, { doing: DOING.climb, target: 0, y: 5.3 + TORSO_ABOVE_FEET });
    expect(poses.feetY[CAR], "his feet a rung higher (m)").toBeCloseTo(5.3, 4);
    expect(poses.activityClock[CAR]! - clock, "turns of the climb in a rung").toBeCloseTo(0.5, 3);
    expect(w.doings.fits(DOING.climb, 0, STANDS.x + 30, STANDS.z), "a ladder 30 m from him").toBe(false);
  });
});

describe("given another player whose record names a thing that is not there for him", () => {
  const cases = [
    { what: "a seat the street does not have", doing: DOING.sit, target: 9 },
    { what: "an animal that is none", doing: DOING.pet, target: DOG + 1 },
    { what: "a counter in a place without one", doing: DOING.buy, target: SHOP + 1 },
  ];
  for (const { what, doing, target } of cases) {
    it(`when it is ${what}, then it is refused and he is drawn on his feet`, () => {
      const w = watched();
      w.run(0.5, { doing, target });
      expect(w.doings.fits(doing, target, STANDS.x, STANDS.z), "believed").toBe(false);
      expect(w.seen().shown, "drawn as a figure").toBe(false);
    });
  }

  it("when he claims the seat from 5 m off, then it is refused, and from before it it is not", () => {
    const { doings } = watched();
    expect(doings.fits(DOING.claim, 0, 0, 5), "from 5 m").toBe(false);
    expect(doings.fits(DOING.claim, 0, STANDS.x, STANDS.z), "from before it").toBe(true);
  });
});

describe("given another player who pets a dog", () => {
  it("when he kneels, then the dog has a hand on it, and is let be once he gets up", () => {
    const w = watched();
    w.run(1, { doing: DOING.pet, target: DOG });
    expect(w.seen().activity, "he kneels").toBe(ACTIVITY.kneel);
    expect(w.pets.length, "times the dog was asked").toBe(1);
    expect(fieldOff(w.pets[0]!, { animal: DOG, seconds: PET_S }), "asked of the dog").toBeUndefined();
    expect(w.doings.handOn(DOG), "a hand is on it").toBe(true);
    w.run(1, {});
    expect(w.pets.length, "times the dog was asked, the last when he stopped").toBe(2);
    expect(fieldOff(w.pets[1]!, { animal: DOG, seconds: 0 }), "asked of the dog when he stopped").toBeUndefined();
    expect(w.doings.handOn(DOG), "a hand is on it").toBe(false);
    expect(w.seen().shown, "drawn as a figure").toBe(false);
  });

  // mutation: sed -i 's/ || heldItem(held).use === "eat"//' src/game/engine/openworld-doings.ts
  it("when a hand is offered at any time, then a dog always likes it, and a cat at some times and not at others, but always one with food in it", () => {
    const times = Array.from({ length: 20 }, (_, at) => at * 15);
    expect(times.every((seconds) => likesHand(true, DOG, seconds, HELD.none)), "the dog").toBe(true);
    expect(times.every((seconds) => likesHand(false, DOG, seconds, HELD.takeaway)), "the cat, fed").toBe(true);
    const liked = times.filter((seconds) => likesHand(false, DOG, seconds, HELD.none)).length;
    expect(liked, "times of 20 the cat likes it").toBeGreaterThan(10);
    expect(liked, "times of 20 the cat likes it").toBeLessThan(17);
  });
});

describe("given another player with a coffee cup", () => {
  it("when his sip counter steps, then the cup goes to his mouth once and comes down again", () => {
    const { run, seen } = watched();
    run(1, { slot: HELD.cup, shots: 4 });
    expect(seen().held, "in his hand").toBe(HELD.cup);
    expect(seen().raised, "held, not raised").toBe(0);
    run(0.6, { slot: HELD.cup, shots: 5 });
    expect(seen().raised, "at his mouth").toBeGreaterThan(0.9);
    run(1.5, { slot: HELD.cup, shots: 5 });
    expect(seen().raised, "down again").toBe(0);
  });
});

describe("given another player seated with a cup", () => {
  it("when 600 frames are drawn, then they allocate under 8 KB", () => {
    const w = watched();
    const says = { ...SITS, slot: HELD.cup };
    w.run(2, says);
    const frames = (): void => {
      for (let f = 0; f < 600; f++) w.doings.frame(FRAME);
    };
    for (let warm = 0; warm < 200; warm++) frames();
    expect(untilQuiet(() => allocatedBytes(frames), 8192), "bytes").toBeLessThanOrEqual(8192);
    expect(w.seen().activity, "control: he sat throughout").toBe(ACTIVITY.sit);
  });
});

describe("given another player beside somebody who lies in the street", () => {
  it("when his record says he helps her up, then he kneels and his hand is told of once; when it says he phones, he stands with a phone at his ear and the call is told of once", () => {
    for (const [doing, activity, held, told] of [
      [DOING.helpUp, ACTIVITY.kneel, HELD.none, { what: "hand", who: DOWNED, player: CAR }],
      [DOING.phone, ACTIVITY.phoneCall, HELD.phone, { what: "call", who: DOWNED, player: -1 }],
    ] as const) {
      const w = watched();
      w.run(FRAME, {});
      w.run(1, { doing, target: DOWNED });
      expect(fieldOff({ shown: w.seen().shown, activity: w.seen().activity, held: w.seen().held }, { shown: true, activity, held }), `${told.what}: his figure`).toBeUndefined();
      expect(w.asked.length, `${told.what}: times told of`).toBe(1);
      expect(fieldOff(w.asked[0]!, told), `${told.what}: what is told`).toBeUndefined();
      w.run(1.5, {});
      expect(w.seen().shown, `${told.what}: on his feet in his own body again`).toBe(false);
    }
  });

  it("when his record names somebody who does not lie there, then nothing is told of and he is drawn in his own body", () => {
    const w = watched();
    w.run(FRAME, {});
    w.run(1, { doing: DOING.phone, target: DOWNED + 1 });
    expect(w.asked.length, "told of").toBe(0);
    expect(w.seen().shown, "a figure").toBe(false);
  });
});
