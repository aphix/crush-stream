import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import type { HighlightClip } from "../match/highlights.ts";
import { blankEjection } from "../vehicle/ejection.ts";
import { activeGround, setGround } from "../world/ground.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, stubBrowser } from "./engine-headless.test-util.ts";
import { recordFlat, type Spawn } from "./replay-fidelity.test-util.ts";

const FRAME = 1 / FRAME_HZ;
const HEAD_ON: Spawn[] = [
  { x: 0, z: 0, yaw: Math.PI / 2, speed: 25, throttle: 1 },
  { x: 80, z: 0, yaw: -Math.PI / 2, speed: 25, throttle: 1 },
];
/** The second driver leaves his seat this many steps after the first. */
const SECOND_STEPS = 24;
const HEAD = 1;
const GIVE_UP_FRAMES = 120 * FRAME_HZ;
/** Clip s after a launch by which his look has turned over to where his head points. */
const TURNED_S = 0.08;
/** Throws after the two drivers': with them more than the bodies a race has. */
const MORE_THROWS = 4;

/** The recorded head-on with both drivers thrown up out of their cars. */
function headOnWithThrows(): HighlightClip {
  const { clip } = recordFlat(HEAD_ON, 8, true, [], undefined, null, false, true);
  let step = 0;
  for (let at = clip.h[0]!; at < clip.firstImpact; at += clip.h[step]!) step++;
  const ejections = [-1, 1].map((side, car) => {
    const e = blankEjection();
    e.car = car;
    e.pos.set(clip.x + 1.5 * side, 1.3, clip.z);
    e.rel.set(0, 4, 2);
    e.dir.set(-side, 0, 0);
    return { step: step + car * SECOND_STEPS, e, own: true };
  });
  return { ...clip, trackId: "oval", ejections };
}

/** `clip` with `MORE_THROWS` more bodies thrown out of its second car, one every few steps. */
function crowded(clip: HighlightClip): HighlightClip {
  const last = clip.ejections.at(-1)!;
  const more = Array.from({ length: MORE_THROWS }, (_, i) => ({ ...last, step: last.step + 4 * (i + 1) }));
  return { ...clip, ejections: [...clip.ejections, ...more] };
}

/** The real engine with that clip on screen alone, on a clock of the test's own. */
class Screening {
  readonly engine: CrashEngine;
  readonly near: number;
  readonly clip: HighlightClip;
  private now = 0;

  private constructor(engine: CrashEngine, clip: HighlightClip) {
    this.engine = engine;
    this.clip = clip;
    this.near = engine["camera"].near;
    const { reel } = this;
    const frame = reel.frame.bind(reel);
    reel.stepBudgetMs = Infinity;
    reel.frame = () => frame(this.now);
  }

  static async open(): Promise<Screening> {
    setGround(null);
    const clip = headOnWithThrows();
    stubBrowser();
    const engine = await bootEngine({ pacer: true });
    await engine["ragdolls"].preload();
    engine.toggleRace();
    engine["dressForClip"](clip);
    // No race of this engine's finished behind the clip, which the engine would stop it for.
    Object.assign(engine, { stopReel: () => {} });
    return new Screening(engine, clip);
  }

  get reel() {
    return this.engine["highlights"];
  }

  get camera(): THREE.PerspectiveCamera {
    return this.engine["camera"];
  }

  get clipTime(): number {
    return this.reel["presentedAt"];
  }

  start(clip = this.clip): void {
    this.reel.viewSaved(clip, this.now, () => {});
  }

  thrownAt(driver: number): number {
    return this.reel["solo"]!.thrownAt[driver]!;
  }

  run(each: () => void = () => {}, isDone: () => boolean = () => true): void {
    for (let frames = 0; frames < GIVE_UP_FRAMES; frames++) {
      this.now += FRAME;
      this.engine.advance(FRAME, { frameDt: FRAME });
      each();
      if (isDone()) return;
    }
    throw new Error("it never came");
  }

  runTo(clipTime: number, each?: () => void): void {
    this.run(each, () => this.clipTime >= clipTime);
  }

  /** How far (m) the camera is from the head of car `car`'s driver, and how nearly it is turned as his face is (1: just so). */
  atHead(car: number): { off: number; faces: number } {
    const ragdolls = this.engine["ragdolls"];
    const slot = ragdolls["dolls"].findIndex((doll) => doll.live && doll.car === car);
    const [at, turn, up, ahead] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
    ragdolls["mesh"].partPose(slot, HEAD, at, turn);
    const upright = up.clone().applyQuaternion(turn).dot(up.applyQuaternion(this.camera.quaternion));
    const looks = ahead.applyQuaternion(turn).dot(this.camera.getWorldDirection(new THREE.Vector3()));
    return { off: this.camera.position.distanceTo(at), faces: Math.min(upright, looks) };
  }
}

describe("given a clip watched alone whose head-on throws both drivers", () => {
  let show: Screening;
  beforeAll(async () => void (show = await Screening.open()));
  beforeEach(() => show.start());
  afterAll(() => {
    show.engine.dispose();
    setGround(null);
  });

  // mutation: sed -i 's/^  turn.multiply(FACE_TO_LENS);$//' src/game/present/ragdoll-body.ts
  it("when his eyes are taken, then from the first moments after the launch on the camera is in his face, turned as his head is while he tumbles, and never under the ground", () => {
    const seen = { faces: 1, off: 0, low: Infinity, up: 1 };
    show.reel.nextEyes();
    expect(show.reel.hud().eyes).toEqual({ at: 1, of: 2 });
    show.runTo(show.thrownAt(0) + TURNED_S);
    show.runTo(show.thrownAt(0) + 1.2, () => {
      const { off, faces } = show.atHead(0);
      const { position, quaternion } = show.camera;
      seen.faces = Math.min(seen.faces, faces);
      seen.off = Math.max(seen.off, off);
      seen.low = Math.min(seen.low, position.y - activeGround().heightAt(position.x, position.z, position.y));
      seen.up = Math.min(seen.up, new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion).y);
    });
    expect(seen.faces, "how nearly it looks where he does, at worst").toBeGreaterThan(0.999);
    expect(seen.off, "farthest from his head's middle (m)").toBeLessThan(0.35);
    expect(seen.low, "lowest over the ground (m)").toBeGreaterThan(0.05);
    expect(seen.up, "control: he does not stay upright").toBeLessThan(0.3);
  });

  // mutation: sed -i 's/turnOver: 1.5,/turnOver: 1e-3,/' src/game/engine/engine-highlights.ts
  it("when he leaves his seat, then his look turns over from the road ahead to where his head points in small steps, with no jump", () => {
    show.reel.nextEyes();
    show.runTo(show.thrownAt(0) - 0.05);
    const road = show.camera.quaternion.clone();
    const last = road.clone();
    let widest = 0;
    show.runTo(show.thrownAt(0) + TURNED_S, () => {
      widest = Math.max(widest, last.angleTo(show.camera.quaternion));
      last.copy(show.camera.quaternion);
    });
    expect(widest, "the widest turn in one frame (rad)").toBeLessThan(0.3);
    // Once he has turned, his head points 0.70 rad off the road.
    expect(road.angleTo(last), "how far his look has turned (rad)").toBeGreaterThan(0.5);
  });

  // mutation: sed -i 's/awaited: 0.4,/awaited: 0,/' src/game/engine/engine-highlights.ts
  it("when his body comes out some frames after his launch, as a worker's does, then until then he looks from his seat, not a shot from outside", () => {
    const { host } = show.reel as unknown as { host: { eyes: (...of: unknown[]) => number } };
    const { eyes } = host;
    show.reel.nextEyes();
    show.runTo(show.thrownAt(0) - 0.05);
    host.eyes = () => -1;
    try {
      show.runTo(show.thrownAt(0) + 0.004, () => expect(show.camera.near, "the lens of his eyes").toBeLessThan(show.near));
    } finally {
      host.eyes = eyes;
    }
  });

  // mutation: sed -i 's/^    for (const doll of this.dolls) doll.kept = false;$//' src/game/present/ragdoll-pool.ts
  it("when it is switched on, then it goes to the next driver's eyes, and then back outside with the lens as it was", () => {
    show.reel.nextEyes();
    show.runTo(show.thrownAt(0) + 0.1);
    show.reel.nextEyes();
    expect(show.reel.hud().eyes).toEqual({ at: 2, of: 2 });
    show.runTo(show.thrownAt(1) + 0.1);
    expect(show.atHead(1).off, "metres from the second driver's head").toBeLessThan(0.35);
    expect(show.camera.near, "the lens on his eyes").toBeLessThan(show.near);
    show.reel.nextEyes();
    expect(show.reel.hud().eyes).toEqual({ at: 0, of: 2 });
    show.run();
    expect(show.camera.near, "the lens outside").toBe(show.near);
    expect(show.atHead(1).off, "metres from his head, outside").toBeGreaterThan(0.6);
  });

  // mutation: sed -i 's/^    if (isGone || still >= EYES.lies) {/    if (isGone) {/' src/game/engine/engine-highlights.ts
  it("when he lies still, then the camera leaves him and the clip runs on at its own pace", () => {
    show.reel.nextEyes();
    const solo = show.reel["solo"]!;
    show.run(undefined, () => solo.rest < Infinity || show.clipTime >= solo.sim.length - 0.01);
    expect(solo.rest, "clip time from which he lies still").toBeLessThan(solo.sim.length);
    show.run();
    expect(show.engine["clock"].timeScale, "the clip's rate").toBe(1);
    expect(show.camera.near, "the lens").toBe(show.near);
  });

  // mutation: sed -i 's/^    t.kept = kept;$//' src/game/present/ragdoll-throw.ts
  it("when more are thrown after him than the pool has bodies, then he keeps his and the camera stays his eyes", () => {
    show.start(crowded(show.clip));
    show.reel.nextEyes();
    let farthest = 0;
    show.runTo(show.thrownAt(0) + TURNED_S);
    show.runTo(show.thrownAt(MORE_THROWS + 1) + 0.5, () => void (farthest = Math.max(farthest, show.atHead(0).off)));
    expect(farthest, "farthest from his head's middle (m)").toBeLessThan(0.35);
  });

  /** One car throws a driver, and another 200 steps later while the first still lies about. How far (m) the camera is from where they left the car just after the second did, seen through the eyes of throw `watched`. */
  function secondOfOneCar(watched: number): number {
    const [first] = show.clip.ejections;
    show.start({ ...show.clip, ejections: [first!, { ...first!, step: first!.step + 200 }] });
    for (let k = 0; k <= watched; k++) show.reel.nextEyes();
    show.runTo(show.thrownAt(1) + 0.01);
    return show.camera.position.distanceTo(first!.e.pos);
  }

  // mutation: sed -i 's/e.index === watched/e.index === 1/' src/game/engine/engine-highlights.ts
  it("when his car throws another driver after him, then the eyes stay his", () => {
    expect(secondOfOneCar(0), "metres from the car").toBeGreaterThan(1.5);
    expect(show.camera.near, "the lens of his eyes").toBeLessThan(show.near);
  });

  // mutation: sed -i 's/e.index === watched/e.index === 0/' src/game/engine/engine-highlights.ts
  it("when his car threw another driver before him, then the eyes are his, at the car", () => {
    expect(secondOfOneCar(1), "metres from the car").toBeLessThan(1);
  });

  // mutation: sed -i 's/^          solo.rest = Infinity;//' src/game/engine/engine-highlights.ts
  it("when his body did not come in one pass of the clip, then the next pass is seen through his eyes again", () => {
    const { host } = show.reel as unknown as { host: { eyes: (...of: unknown[]) => number } };
    const { eyes } = host;
    show.reel.nextEyes();
    show.runTo(show.thrownAt(0) - 0.05);
    host.eyes = () => -1;
    try {
      show.run(undefined, () => show.camera.near === show.near);
    } finally {
      host.eyes = eyes;
    }
    show.run(undefined, () => show.reel["pass"] === 1);
    show.runTo(show.thrownAt(0) + 0.1);
    expect(show.camera.near, "the lens of his eyes").toBeLessThan(show.near);
    expect(show.atHead(0).off, "metres from his head").toBeLessThan(0.35);
  });

  // mutation: sed -i 's/^    if (isGone || still >= EYES.lies) {/    if (still >= EYES.lies) {/' src/game/engine/engine-highlights.ts
  it("when his body is gone or never comes, then the camera goes outside and the clip runs on at its own pace", () => {
    const { host } = show.reel as unknown as { host: { eyes: (...of: unknown[]) => number } };
    const { eyes } = host;
    show.reel.nextEyes();
    show.runTo(show.thrownAt(0) - 0.05);
    host.eyes = () => -1;
    try {
      show.run(undefined, () => show.camera.near === show.near);
      show.run();
      expect(show.engine["clock"].timeScale, "the clip's rate").toBe(1);
    } finally {
      host.eyes = eyes;
    }
  });

  // mutation: sed -i 's/^      this.giveLens(camera);$//' src/game/engine/engine-highlights.ts
  it("when a podium comes up in the middle of his flight, then its camera has the lens as it was", () => {
    show.reel.nextEyes();
    show.runTo(show.thrownAt(0) + 0.1);
    expect(show.camera.near, "control: the lens of his eyes").toBeLessThan(show.near);
    show.reel.showPodium({ aim() {} } as unknown as Parameters<typeof show.reel.showPodium>[0]);
    show.reel.aim(show.camera, FRAME, show.engine["cine"]);
    expect(show.camera.near).toBe(show.near);
    show.reel.endPodium();
  });

  /** The replay stands still for a second just as the cars are about to meet, and then runs on: the flashes before it does, and the wall s the clip's clock moved in the first frame after. */
  function stall(): { early: number; after: number; jump: number } {
    const { host } = show.reel as unknown as { host: { impact: (...of: unknown[]) => void } };
    const { impact } = host;
    const { tl, sim } = show.reel["solo"]!;
    const advanceTo = sim.advanceTo.bind(sim);
    let flashes = 0;
    host.impact = (...of) => {
      flashes++;
      impact(...of);
    };
    try {
      show.run(undefined, () => show.reel["wall"] > tl.contact - 1.5 * FRAME);
      sim.advanceTo = () => {};
      for (let frames = 0; frames < FRAME_HZ; frames++) show.run();
      const [early, stood] = [flashes, show.reel["wall"]];
      sim.advanceTo = advanceTo;
      show.run();
      const jump = show.reel["wall"] - stood;
      show.run(undefined, () => show.reel["wall"] > tl.contact + 2 * FRAME);
      return { early, after: flashes, jump };
    } finally {
      host.impact = impact;
      sim.advanceTo = advanceTo;
    }
  }

  // mutation: sed -i 's/^    this.beats(p, this.wall);/    this.beats(p, w);/' src/game/engine/engine-highlights.ts
  it("when the replay cannot keep up as the cars are about to meet, then the flash waits until they do, and comes once", () => {
    const { early, after } = stall();
    expect(early, "flashes while the replay stood").toBe(0);
    expect(after, "flashes once it had run on").toBe(1);
  });

  // mutation: sed -i 's/^      if (this.wall < asked) solo.startAt += .*$//' src/game/engine/engine-highlights.ts
  it("when the replay has stood for a second, then the clip runs on from where it stood", () => {
    expect(stall().jump, "wall s the clip's clock moved in one frame").toBeLessThan(4 * FRAME);
  });

  const paces = [
    { it: "when he has a second to go, then it runs at full pace", after: -1, rate: 1 },
    { it: "when he leaves his seat, then at 0.045 of it", after: 0.05, rate: 0.045 },
    { it: "when he has left the car behind, then at 0.12", after: 0.6, rate: 0.12 },
    { it: "when he tumbles, then at 0.25", after: 2.4, rate: 0.25 },
  ] as const;

  // mutation: sed -i 's/launch: 0.045, held: 0.16, air: 0.12, tumble: 2, ground: 0.25/launch: 0.5, held: 0.16, air: 0.5, tumble: 2, ground: 0.5/' src/game/engine/engine-highlights.ts
  for (const testCase of paces) {
    it(testCase.it, () => {
      show.reel.nextEyes();
      const { sim, scale } = show.reel["solo"]!.tl;
      expect(scale[sim.findIndex((t) => t >= show.thrownAt(0) + testCase.after)]).toBeCloseTo(testCase.rate, 6);
    });
  }
});
