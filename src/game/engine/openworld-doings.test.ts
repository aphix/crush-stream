import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { fieldOff } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { addBodyRecord, BODY_KIND, BODY_POSTURE, clearBodyFrame, CUP_SLOT, DOING, makeBodyFrame, packArms } from "../net/body-codec.ts";
import { raisedAt } from "../present/hand-grips.ts";
import { Cups } from "../present/hand-items.ts";
import { RemoteCups } from "./engine-remote-cups.ts";
import { likesHand, OpenWorldDoings, PET_S } from "./openworld-doings.ts";
import { OpenWorldPlayers } from "./openworld-players.ts";

const FRAME = 1 / FRAME_HZ;
const OWN = 0;
const CAR = 3;
const DOG = 40;
const SHOP = 7;
const BODY_SLOT = 5;
/** He stands here (m), before the one seat, whose hips are at the origin facing him. */
const STANDS = { x: 0, z: 0.8 };
const SEATS = Float64Array.of(0, 0, 0, 0.48, 0, 0.3, 0, 0.8, -1);
const COUNTER = [0, 1.5, 0, 1.1];
const HAND = new THREE.Vector3(0.2, 1.1, 1.1);

type Says = { doing?: number; target?: number; slot?: number; shots?: number };

/** One other player as this machine reads him, and what drawing his doings asked of the world. */
function watched() {
  const players = new OpenWorldPlayers(100);
  const frame = makeBodyFrame();
  const pets: { animal: number; seconds: number }[] = [];
  const veiled = new Set<number>();
  const body = { slot: -1 };
  const doings = new OpenWorldDoings({
    players,
    seats: () => SEATS,
    animalAt: (civilian, out) => {
      Object.assign(out, { x: 0, z: 1.2, dog: true });
      return civilian === DOG;
    },
    counterAt: (place) => (place === SHOP ? COUNTER : undefined),
    crowdSeconds: () => 0,
    slotOf: () => body.slot,
    host: { torso: () => false, veil: (slot, on) => void (on ? veiled.add(slot) : veiled.delete(slot)), holdCup: () => {} },
    pet: (animal, seconds) => void pets.push({ animal, seconds }),
  });
  /** A frame in which his record says `says` (null: he is in a car). */
  const draw = (says: Says | null): void => {
    clearBodyFrame(frame);
    if (says !== null) {
      const at = addBodyRecord(frame, BODY_KIND.player, CAR, BODY_POSTURE.stand);
      frame.pos.set([STANDS.x, 1, STANDS.z], 3 * at);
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
  return { players, doings, pets, veiled, body, draw, run, seen };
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

  it("when a hand is offered at any time, then a dog always likes it, and a cat at some times and not at others", () => {
    const times = Array.from({ length: 20 }, (_, at) => at * 15);
    expect(times.every((seconds) => likesHand(true, DOG, seconds)), "the dog").toBe(true);
    const liked = times.filter((seconds) => likesHand(false, DOG, seconds)).length;
    expect(liked, "times of 20 the cat likes it").toBeGreaterThan(10);
    expect(liked, "times of 20 the cat likes it").toBeLessThan(17);
  });
});

describe("given another player with a coffee cup", () => {
  /** His cup drawn at `HAND`, frame by frame. */
  function drinking() {
    const w = watched();
    const cups = new Cups();
    const remote = new RemoteCups(cups, (_car, out) => out.copy(HAND) === out);
    const run = (seconds: number, says: Says | null): void => {
      for (let f = 0; f < Math.round(seconds / FRAME); f++) {
        w.draw(says);
        remote.frame(w.doings);
      }
    };
    run(1, { slot: CUP_SLOT, shots: 4 });
    return { w, cups, run };
  }

  it("when his sip counter steps, then the cup goes to his mouth once and comes down again", () => {
    const { w, cups, run } = drinking();
    expect(cups.carried.count, "cups in the others' hands").toBe(1);
    expect(w.seen().held, "in his hand").toBe(CUP_SLOT);
    expect(w.seen().raised, "held, not raised").toBe(0);
    run(0.6, { slot: CUP_SLOT, shots: 5 });
    expect(w.seen().raised, "at his mouth").toBeGreaterThan(0.9);
    run(1.5, { slot: CUP_SLOT, shots: 5 });
    expect(w.seen().raised, "down again").toBe(0);
  });

  it("when he lets go of it on foot, then it falls from his hand; when he gets into a car with it, it does not", () => {
    const { cups, run } = drinking();
    run(FRAME, null);
    expect([cups.carried.count, cups.dropped.count], "in the car: carried and dropped").toEqual([0, 0]);
    run(FRAME, { slot: CUP_SLOT, shots: 4 });
    run(FRAME, {});
    expect([cups.carried.count, cups.dropped.count], "let go: carried and dropped").toEqual([0, 1]);
  });
});

describe("given another player seated with a cup", () => {
  it("when 600 frames are drawn, then they allocate under 8 KB", () => {
    const w = watched();
    const says = { ...SITS, slot: CUP_SLOT };
    w.run(2, says);
    const frames = (): void => {
      for (let f = 0; f < 600; f++) w.doings.frame(FRAME);
    };
    for (let warm = 0; warm < 200; warm++) frames();
    expect(untilQuiet(() => allocatedBytes(frames), 8192), "bytes").toBeLessThanOrEqual(8192);
    expect(w.seen().activity, "control: he sat throughout").toBe(ACTIVITY.sit);
  });
});
