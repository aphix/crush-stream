import { describe, expect, it, onTestFinished } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { makeCar } from "../contact/crash-scenarios.test-util.ts";
import { loadedRagdolls } from "./ragdoll-throws.test-util.ts";
import { RagdollRemote } from "./ragdoll-remote.ts";
import { RagdollSystem } from "./engine-ragdoll.ts";
import { SCENERY_ARM } from "../world/constants.ts";
import { square } from "../world/track.test-util.ts";
import { parseTrack } from "../world/track-schema.ts";
import { Track } from "../world/track.ts";
import { CAR_FLAGS, CAR_FLOATS, DOLL_CAR, DOLL_FLOATS, DOLL_LIVE, DOLL_STILL, DOLL_VELOCITY, FLAG_VAPORIZED, LAG, type FromWorker, type ResultMessage, type ToWorker } from "./ragdoll-wire.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { blankEjection } from "../vehicle/ejection.ts";
import { setGround } from "../world/ground.ts";

const FRAME = 1 / FRAME_HZ;
const WINDSHIELD = 0;
/** A torso's strike on the windshield of car 0, as the world reports it. */
const PANE_HIT = { car: 0, part: WINDSHIELD, energy: 0, x: 0, y: 0, z: 0 };
const CRACKED = 1;

/** A Worker that records what is posted to it and says only what the test has it say. */
class ScriptedWorker {
  static last: ScriptedWorker;
  readonly posted: ToWorker[] = [];
  onmessage: ((event: { data: FromWorker }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  onmessageerror: (() => void) | null = null;

  constructor() {
    ScriptedWorker.last = this;
  }

  postMessage(message: ToWorker): void {
    this.posted.push(message);
  }

  terminate(): void {}

  say(message: FromWorker): void {
    this.onmessage!({ data: message });
  }
}

/** The answer to frame `seq` of epoch 0: nothing out but a strike of the windshield of car 0 and a dummy still out. */
function answer(seq: number, hits: ResultMessage["hits"]): ResultMessage {
  return { type: "result", seq, epoch: 0, dolls: new Float32Array(0), alpha: 0, lastSlot: 0, purses: new Float32Array(0), props: new Float32Array(0), spawned: [], hits, wanted: new Uint8Array(32), active: true, stepMs: new Float64Array(0), colliders: 0, bodies: 0, ropes: new Float32Array(0), ropeCommand: 0, thuds: new Float32Array(0) };
}

/** Frames posted until the strike in frame 1's answer shows on the car, the answer arriving `arrive` posts after frame 1; -1: not before the sim must have it. */
function glassAfterFrame(arrive: number, frames: number): number[] {
  Object.assign(globalThis, { Worker: ScriptedWorker });
  const remote = RagdollRemote.open(() => expect.fail("the worker failed"))!;
  const worker = ScriptedWorker.last;
  worker.say({ type: "ready" });
  const car = makeCar();
  const cars = [car];
  remote.knock(0, -1, 0, 0, 0);
  const seen: number[] = [];
  for (let frame = 1; frame <= frames; frame++) {
    if (frame === 1 + arrive) worker.say(answer(1, [PANE_HIT]));
    if (frame === LAG + 1 && arrive < 0) expect(remote.behind(true), "the sim waits for the answer it is to hear").toBe(true);
    if (frame === LAG + 1 && arrive < 0) worker.say(answer(1, [PANE_HIT]));
    remote.post(FRAME, cars, true, false, 0, null);
    seen.push((car.glassBits() >> (2 * WINDSHIELD)) & 3);
  }
  remote.dispose();
  return seen;
}

/** The two sequences are as long and agree at every index; a failure names the first index they differ at and both values. */
function assertSame(actual: readonly number[], expected: readonly number[], label: string): void {
  expect(actual.length, `${label}: lengths`).toBe(expected.length);
  const at = actual.findIndex((value, index) => value !== expected[index]);
  expect(at, `${label}: first difference at ${at}: ${actual[at]} against ${expected[at]}`).toBe(-1);
}

describe("given the dummies' world in a worker whose answer to frame 1 struck a car's windshield", () => {
  it("when the answer arrives at different times, then the pane is struck on the car at the same frame, a fixed lag after the frame struck in", () => {
    const early = glassAfterFrame(0, 5);
    const justInTime = glassAfterFrame(LAG - 1, 5);
    const sim = glassAfterFrame(-1, 5);
    const expected = [0, 0, CRACKED, CRACKED, CRACKED];
    assertSame(early, expected, "answer in before frame 2");
    assertSame(justInTime, expected, "answer in before frame LAG");
    assertSame(sim, expected, "answer in only when the sim waited for it");
  });
});

describe("given the dummies' world has something out and its answer to a frame the sim is to hear is missing", () => {
  it("when the answer comes, then the sim stops waiting; a peer that does not own the glass never waits", () => {
    Object.assign(globalThis, { Worker: ScriptedWorker });
    const remote = RagdollRemote.open(() => expect.fail("the worker failed"))!;
    const worker = ScriptedWorker.last;
    worker.say({ type: "ready" });
    remote.knock(0, -1, 0, 0, 0);
    const cars = [makeCar()];
    for (let frame = 1; frame < LAG; frame++) remote.post(FRAME, cars, true, false, 0, null);
    expect(remote.behind(true), "no answer is due yet").toBe(false);
    remote.post(FRAME, cars, true, false, 0, null);
    expect(remote.behind(true), "answer to frame 1 is due").toBe(true);
    expect(remote.behind(false), "a client's glass is the host's").toBe(false);
    worker.say(answer(1, []));
    expect(remote.behind(true), "answer is in").toBe(false);
    remote.dispose();
  });
});

describe("given a car that is drawn and one that is not, posted to the dummies' world in a worker", () => {
  // mutation: sed -i 's/(drawnOnly \&\& !car.group.visible)/false/' src/game/present/ragdoll-remote.ts
  it("when a reel plays, then only the one not drawn is posted as gone; when none plays, neither is", () => {
    Object.assign(globalThis, { Worker: ScriptedWorker });
    const remote = RagdollRemote.open(() => expect.fail("the worker failed"))!;
    const worker = ScriptedWorker.last;
    worker.say({ type: "ready" });
    const cars = [makeCar(), makeCar()];
    cars[1]!.group.visible = false;
    remote.knock(0, -1, 0, 0, 0);
    const gone = (drawnOnly: boolean): string => {
      remote.post(FRAME, cars, false, false, 0, null, drawnOnly);
      const frame = worker.posted[worker.posted.length - 1]!;
      if (frame.type !== "frame") throw new Error(`the last message is a ${frame.type}, not a frame`);
      return cars.map((_, i) => (frame.cars[i * CAR_FLOATS + CAR_FLAGS]! & FLAG_VAPORIZED) !== 0).join();
    };
    expect(gone(true), "a reel plays").toBe("false,true");
    expect(gone(false), "no reel plays").toBe("false,false");
    remote.dispose();
  });
});

describe("given the worker still answering for the course before", () => {
  it("when a new course is set, then the old answer is dropped, and one of the new run is drawn", () => {
    Object.assign(globalThis, { Worker: ScriptedWorker });
    const remote = RagdollRemote.open(() => expect.fail("the worker failed"))!;
    const worker = ScriptedWorker.last;
    worker.say({ type: "ready" });
    remote.setCourse(parseTrack(square({})), SCENERY_ARM.on);
    worker.say(answer(1, []));
    expect(remote.drain().length, "answers of the old course").toBe(0);
    worker.say({ ...answer(2, []), epoch: 1 });
    expect(remote.drain().length, "answers of the new one").toBe(1);
    remote.dispose();
  });
});

describe("given a course set before the dummies' world is loaded, as the page's first scene is", () => {
  // mutation: sed -i 's/^    if (course?.track) this.remote?.setCourse(course.track.json, course.arm);$//' src/game/present/ragdoll-pool.ts
  it("when it loads, then its worker is told that course and how it is dressed, once", async () => {
    Object.assign(globalThis, { Worker: ScriptedWorker });
    const world = new RagdollSystem(new THREE.Scene(), () => {}, () => {});
    const track = new Track(parseTrack(square({})));
    try {
      world.setCourse(track, [], null, SCENERY_ARM.off);
      await world.preload();
      const told = ScriptedWorker.last.posted.filter((message) => message.type === "course");
      expect(told.length, "courses its worker was told").toBe(1);
      expect(told[0]!.json, "the course").toBe(track.json);
      expect(told[0]!.arm, "its dressing").toBe(SCENERY_ARM.off);
    } finally {
      world.dispose();
      Reflect.deleteProperty(globalThis, "Worker");
    }
  });
});

describe("given a driver thrown on a race course, whose body a worker moves", () => {
  const SLOT = 2;
  const FLIES = [4, 6, 9] as const;

  /** The dummies' world on a course, car 0's driver thrown in its first frame, and the worker's answer to it: he flies in `SLOT` at `FLIES`. */
  async function thrownInWorker(kept = false): Promise<RagdollSystem> {
    Object.assign(globalThis, { Worker: ScriptedWorker });
    const world = new RagdollSystem(new THREE.Scene(), () => {}, () => {});
    const track = new Track(parseTrack(square({})));
    setGround(track.ground());
    onTestFinished(() => setGround(null));
    world.setCourse(track, [], null, SCENERY_ARM.off);
    await world.preload();
    const worker = ScriptedWorker.last;
    worker.say({ type: "ready" });
    world.launch(blankEjection(), [makeCar()], true, undefined, kept);
    const { id } = worker.posted.find((message) => message.type === "throw")!;
    const dolls = new Float32Array((SLOT + 1) * DOLL_FLOATS);
    const row = SLOT * DOLL_FLOATS;
    dolls[row + DOLL_LIVE] = 1;
    dolls[row + DOLL_CAR] = 0;
    dolls[row + DOLL_STILL] = 0.25;
    dolls.set(FLIES, row + DOLL_VELOCITY);
    world["adopt"]({ ...answer(1, []), dolls, spawned: [{ id, slot: SLOT }] });
    return world;
  }

  // mutation: sed -i 's/^      if (this.mode === "remote") v.fromArray(d.vel);/      if (false) v.fromArray(d.vel);/' src/game/present/ragdoll-pool.ts
  it("when his torso is asked for, then it moves as the worker's body does, not as this thread's unused one", async () => {
    const world = await thrownInWorker();
    const velocity = new THREE.Vector3();
    expect(world.torso(SLOT, new THREE.Vector3(), velocity), "he is out").toBe(true);
    expect(velocity.toArray()).toEqual([4, 6, 9]);
    world.dispose();
  });

  // mutation: sed -i 's/^      kept: t.kept ?? false,/      kept: false,/' src/game/present/ragdoll-remote.ts
  it("when a replay is seen through his eyes, then the worker is told to keep his body, and is not told so of any other driver's", async () => {
    for (const kept of [true, false]) {
      const world = await thrownInWorker(kept);
      expect(ScriptedWorker.last.posted.find((message) => message.type === "throw")!.kept).toBe(kept);
      world.dispose();
    }
  });

  // mutation: sed -i 's/^    if (kept) this.releaseKept();$//' src/game/present/ragdoll-throw.ts
  it("when the replay goes on to the next driver, then his eyes are nobody's until the worker answers with his body, not those of the one before him", async () => {
    const world = await thrownInWorker(true);
    const eyes = (): number => world.keptEyes(new THREE.Vector3(), new THREE.Quaternion());
    expect(eyes(), "control: the first one's, seconds he has lain still").toBe(0.25);
    world.launch({ ...blankEjection(), car: 1 }, [makeCar(), makeCar()], true, undefined, true);
    expect(eyes()).toBe(-1);
    world.dispose();
  });

  // mutation: sed -i 's/^    if (doll !== undefined) doll.kept = dressing.kept;//' src/game/present/ragdoll-throw.ts
  it("when his eyes are asked for, then they are his in the slot the worker gave him, with how long he has lain still; a driver no replay looks through has none", async () => {
    for (const { kept, still } of [
      { kept: true, still: 0.25 },
      { kept: false, still: -1 },
    ]) {
      const world = await thrownInWorker(kept);
      expect(world.keptEyes(new THREE.Vector3(), new THREE.Quaternion()), `kept ${kept}: seconds he has lain still`).toBe(still);
      world.dispose();
    }
  });
});

/** The same scripted strike (the dummies' world reports the windshield of car 0 struck in its first frame) in the main thread's own world: the glass after each frame. */
async function inlineGlassAfterFrame(frames: number): Promise<{ glass: number[]; digest: string }> {
  Reflect.deleteProperty(globalThis, "Worker");
  const world = await loadedRagdolls();
  const car = makeCar();
  world.place(new THREE.Vector3(40, 3, 40), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3(), 10, 0);
  const glass: number[] = [];
  for (let frame = 1; frame <= frames; frame++) {
    if (frame === 1) world["proxies"].strikes.push({ ...PANE_HIT });
    world.update(FRAME, [car], true, false, null);
    glass.push((car.glassBits() >> (2 * WINDSHIELD)) & 3);
  }
  const digest = `${car.glassBits()} ${car.group.position.toArray().join()}`;
  world.dispose();
  return { glass, digest };
}

describe("given the same scripted strike of a car's windshield in the dummies' world, run in the main thread and through a worker", () => {
  it("when both run the same frames, then the pane is struck on the car at the same frame in both, with equal car digests", async () => {
    const inline = await inlineGlassAfterFrame(5);
    const worker = glassAfterFrame(0, 5);
    const stalled = glassAfterFrame(-1, 5);
    assertSame(inline.glass, [0, 0, CRACKED, CRACKED, CRACKED], "main thread's own world");
    assertSame(inline.glass, worker, "worker, answer early");
    assertSame(inline.glass, stalled, "worker, sim stalled for the answer");
    expect(inline.digest, "the car ends with the windshield cracked and sits where it was").toMatch(/^1 /);
  });
});
