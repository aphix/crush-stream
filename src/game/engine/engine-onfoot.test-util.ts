import { expect, vi } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { detAtan2, hypot2 } from "../kernel/physics-core.js";
import { FRAME_HZ } from "../kernel/constants.ts";
import { FOOT_RESET_HOLD } from "../hud/reset-hold.ts";
import { tapOnFoot } from "../hud/touch-scheme.ts";
import { PAD_BUTTON_COUNT } from "../vehicle/gamepad.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { driverLook } from "../present/driver-look.ts";
import { activeGround, setGround } from "../world/ground.ts";
import type { Walker } from "../present/ragdoll-walker.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, pointerCanvas, pressKey, stubBrowser } from "./engine-headless.test-util.ts";
import { doorSpot } from "./onfoot-doors.ts";

export const FRAME = 1 / FRAME_HZ;

/** A pad in his hands with `button` alone down and its right stick pushed `stick` (-1 to 1) to the right, as the browser hands it to the poll, until the next call; null: no pad. Not the touch strip's bits, which mean other things. */
export function holdPad(button: number | null, stick = 0): void {
  if (button === null && stick === 0) {
    Reflect.deleteProperty(navigator, "getGamepads");
    return;
  }
  const buttons = Array.from({ length: PAD_BUTTON_COUNT }, (_, at) => ({ pressed: at === button, value: at === button ? 1 : 0 }));
  const pad = { connected: true, index: 0, id: "Xbox Controller", mapping: "standard", axes: [0, 0, stick, 0], buttons };
  Object.defineProperty(navigator, "getGamepads", { value: () => [pad], configurable: true });
}
/** The climb out and the climb in (`OnFootFlow`), plus a frame's slack (s). */
const CLIMB_OUT_S = 0.9;
const CLIMB_IN_S = 0.7;
/** The longest a get-up may take from lying still (s): its lie, the slowest route, and a retry's slack. */
const GET_UP_LIMIT_S = 12;
/** The walk's steering: keys are re-chosen every burst (s), and a direction counts as a key's when its share of the way is past this. */
const BURST_S = 0.2;
const KEY_SHARE = 0.38;
/** How far short of the walker the car that runs him down starts (m), how far outward of him it is aimed (m: clear of his own car's flank), and its speed (m/s). */
const RUN_UP_M = 5;
const OUTWARD_M = 0.3;
const HIT_MPS = 5;
/** The scene seed (hex) a boot with no link takes; the rig pins its boot's seed, so the fleet, every reset and every derby it opens roll their layouts from it. */
const DEFAULT_SEED = "1";
/** How far out from his door he walks first (m), so the last stretch to it is clear of the car's body. */
const APPROACH_M = 1.5;
/** The longest walk back to his door a test allows (s): a car's blow flings him tens of metres and he walks 1.3 m/s. */
const WALK_BACK_LIMIT_S = 45;
/** The failure message lists the cars within this many metres of him. */
const NEAR_REPORT_M = 8;
/** The fleet's crash loop: car 0 counts as stopped under this speed (m/s), checked every step (s), for at most this long (sim s). */
const LOOP_STOPPED_MPS = 0.2;
const LOOP_STEP_S = 0.25;
const LOOP_STOPS_WITHIN_S = 40;

const _forward = new THREE.Vector3();
const _spot = new THREE.Vector3();

/** The real engine, headless, with the Rapier world of its dummies in, and the moves a player makes on foot. One per test file: a second `CrashEngine` in a process never resolves `ready`. */
export class OnFootRig {
  readonly engine: CrashEngine;
  /** Where `clockByFrames` left the clock (ms): it goes on from there, so it never runs back between two rows. */
  private wallMs = 0;

  private constructor(engine: CrashEngine) {
    this.engine = engine;
  }

  /** `hash`: the page's share link (`#scene=openworld&seed=beef`); none: the fleet at `DEFAULT_SEED`. The boot's seed stays pinned: a link holds it for the first reset only, and a derby or a reset after it would roll a random one. */
  static async boot(hash = `#scene=fleet&seed=${DEFAULT_SEED}`): Promise<OnFootRig> {
    stubBrowser();
    globalThis.location.hash = hash;
    const engine = await bootEngine({ pacer: true, canvas: pointerCanvas() });
    engine.autoSlomo = false;
    engine["pinnedSeed"] = engine["sceneSeed"];
    await engine["ragdolls"].preload();
    return new OnFootRig(engine);
  }

  run(seconds: number): void {
    this.engine.advance(seconds, { frameDt: FRAME });
  }

  /**
   * `performance.now` runs with the engine's frames from here, a frame's time a frame, so what the engine times by it (the second between two asks for the wheel)
   * does not depend on how fast the machine runs the row. Call what it returns to give the real clock back.
   */
  clockByFrames(): () => void {
    this.wallMs = Math.max(performance.now(), this.wallMs);
    const clock = vi.spyOn(performance, "now").mockImplementation(() => this.wallMs);
    const frame = this.engine["frame"].bind(this.engine);
    this.engine["frame"] = (now) => {
      this.wallMs += FRAME * 1000;
      frame(now);
    };
    return () => {
      Reflect.deleteProperty(this.engine, "frame");
      clock.mockRestore();
    };
  }

  press(code: string): void {
    pressKey(this.engine, code);
    this.engine["keys"].delete(code);
  }

  /** `code` held for `seconds`. */
  hold(code: string, seconds: number): void {
    this.engine["keys"].add(code);
    this.run(seconds);
    this.engine["keys"].delete(code);
  }

  /** R pressed and held for `seconds` (until it acts on foot), then let go, with no sim step in between. */
  holdReset(seconds = FOOT_RESET_HOLD): void {
    pressKey(this.engine, "KeyR");
    this.engine["pollInput"](FRAME);
    this.engine["pollInput"](seconds);
    this.engine["keys"].delete("KeyR");
    this.engine["pollInput"](FRAME);
  }

  cars(): DeformableCar[] {
    return this.engine["live"]();
  }

  walker(): Walker {
    return this.engine["ragdolls"].walker;
  }

  /** His torso as drawn this frame (a fresh vector). */
  torso(): THREE.Vector3 {
    const at = new THREE.Vector3();
    expect(this.engine["ragdolls"].walkerTorso(at), "he is out").toBeTruthy();
    return at;
  }

  phase(): string {
    return this.engine["onFoot"].flow.phase;
  }

  /** The car he left, or -1. */
  away(): number {
    return this.engine["onFoot"].away;
  }

  /** The seat takes car `index` at the wheel; in the open world the seat table has him there too. */
  sit(index: number): void {
    this.engine["seat"].focus(index);
    this.engine["seat"].mode = "drive";
    const table = this.engine["desk"].table;
    table.leave(0);
    table.leave(table.driverOf(index));
    table.sit(0, index, 0);
  }

  /** A row's fresh start in the open world: nobody out, the player at the wheel of car 0. */
  freshAtWheel(): void {
    this.engine.pace.reset();
    this.engine["keys"].clear();
    this.engine["onFoot"].reset();
    this.engine["ragdolls"].reset();
    this.engine["race"].adoptCar(0);
    this.sit(0);
    this.run(0.2);
  }

  /** He is out of his car and stands at (x, z) facing `yaw`, wherever that is on the course: on the highest floor under `under` (m). */
  standAt(x: number, z: number, yaw: number, under = Infinity): void {
    if (this.phase() !== "onFoot") this.getOut();
    const ragdolls = this.engine["ragdolls"];
    ragdolls.stopWalker();
    ragdolls.startWalker(new THREE.Vector3(x, activeGround().heightAt(x, z, under), z), yaw, { cop: false, look: driverLook(1, 0) });
    this.run(0.3);
  }

  /** Car `index` at rest at (x, z) facing +z, and drawn: a car an earlier row drove off the disc was vaporized and hidden, which `spawnFacing` alone does not undo. */
  place(index: number, x: number, z: number): void {
    const car = this.cars()[index]!;
    car.spawnFacing(x, z, 0, 0);
    car.group.visible = true;
  }

  /**
   * The fleet's own loop as a player meets it, slow motion and all: the scene rolled again from `seed` (`engine.reset()`, which launches the cars at each other),
   * the seat on car 0, and the engine run until car 0 has stopped in the crash (the loop's slow motion makes that 5 to 20 s of wall time). The seeds are the loop's;
   * each rolls the same crash. `normalTime` ends it.
   */
  stoppedInFleetLoop(seed: number): DeformableCar {
    const pinned = this.engine["pinnedSeed"];
    this.engine.autoSlomo = true;
    this.engine["pinnedSeed"] = seed;
    this.engine.reset();
    this.engine["pinnedSeed"] = pinned;
    this.sit(0);
    const car = this.cars()[0]!;
    for (let t = 0; t < LOOP_STOPS_WITHIN_S && car.velocity.length() > LOOP_STOPPED_MPS; t += LOOP_STEP_S) this.run(LOOP_STEP_S);
    expect(car.velocity.length(), `car 0 stopped in the loop of seed ${seed}: ${car.velocity.length().toFixed(2)} m/s`).toBeLessThanOrEqual(LOOP_STOPPED_MPS);
    return car;
  }

  /** Time at its own pace, and the engine's automatic slow motion off: a crash earlier in the file does not stretch a later row's seconds. */
  normalTime(): void {
    const clock = this.engine["clock"];
    this.engine.autoSlomo = false;
    clock.userTimeScale = null;
    clock.targetScale = 1;
    clock.timeScale = 1;
    clock.phase = "approach";
  }

  /** Enter in the driving seat, then the climb: he stands on foot beside the door. */
  getOut(): void {
    this.press("Enter");
    this.run(CLIMB_OUT_S);
    expect(this.phase(), `the climb out is over (he was told: ${this.engine["onFoot"].flow.refusal})`).toBe("onFoot");
  }

  /** Button `button` of a pad is down for one frame, and then `seconds` of frames without it. */
  tapPad(button: number, seconds: number): void {
    holdPad(button);
    this.run(FRAME);
    holdPad(null);
    this.run(seconds);
  }

  /** The touch HUD's Out / In button tapped once, and the frames after it. */
  tapOnFoot(seconds: number): void {
    tapOnFoot(this.engine.touch);
    this.run(seconds);
  }

  /** A point on the level, `out` m further out from `car`'s driver door (away from its middle) and `along` m ahead of it: somewhere to walk to that is not through the car. */
  beside(car: DeformableCar, out: number, along: number): THREE.Vector3 {
    const door = doorSpot(car, new THREE.Vector3());
    const away = door.clone().sub(car.group.position).setY(0).normalize();
    car.group.getWorldDirection(_forward);
    _forward.y = 0;
    _forward.normalize();
    return door.addScaledVector(away, out).addScaledVector(_forward, along);
  }

  /** Walks toward `target` with the driving keys in bursts until his torso is within `within` m of it on the level. */
  walkTo(target: THREE.Vector3, within: number, limitSeconds: number): void {
    for (let t = 0; t < limitSeconds; t += BURST_S) if (this.pushToward(target, within)) return;
    this.engine["keys"].clear();
    const at = this.torso();
    const near: string[] = [];
    for (const [i, car] of this.cars().entries()) {
      const gap = hypot2(car.group.position.x - at.x, car.group.position.z - at.z);
      if (gap < NEAR_REPORT_M) near.push(`car ${i} ${gap.toFixed(1)} m at ${car.group.position.x.toFixed(1)}, ${car.group.position.z.toFixed(1)} going ${car.velocity.length().toFixed(1)} m/s`);
    }
    expect.fail(`he did not reach within ${within} m of (${target.x.toFixed(1)}, ${target.z.toFixed(1)}) in ${limitSeconds} s, he stands at ${at.x.toFixed(1)}, ${at.z.toFixed(1)} (${this.walker().state}); near him: ${near.join("; ") || "no car"}`);
  }

  /**
   * `hitter` is put `runUp` m short of where he stands and driven through him at `mps` along his own car's heading (`from` "behind" his car:
   * toward its nose) or against it (`from` "ahead": toward its tail, where the car's back is to a wall), a little outward of him so it clears
   * the car he left. The car must be one nobody drives, or one that holds its speed (a coasting fleet car); a car that brakes (a derby grid's) needs
   * the speed and the short run-up to reach him fast enough to knock him down (`knocksDown`) still.
   */
  runDownBy(hitter: DeformableCar, own: DeformableCar, from: "behind" | "ahead" = "behind", mps = HIT_MPS, runUp = RUN_UP_M): void {
    const torso = this.torso();
    own.group.getWorldDirection(_forward);
    _forward.y = 0;
    _forward.normalize();
    const side = Math.sign((torso.x - own.group.position.x) * _forward.z - (torso.z - own.group.position.z) * _forward.x) || 1;
    const way = from === "behind" ? 1 : -1;
    const dx = _forward.x * way;
    const dz = _forward.z * way;
    _spot.set(torso.x + dz * side * OUTWARD_M - dx * runUp, 0, torso.z - dx * side * OUTWARD_M - dz * runUp);
    hitter.spawnFacing(_spot.x, _spot.z, detAtan2(dx, dz), mps);
    hitter.group.position.y = own.group.position.y;
    hitter.group.updateMatrixWorld(true);
  }

  /** Walking controls held (his own, as ever) until he stands again after a fall; fails when he does not within `GET_UP_LIMIT_S`. */
  getUp(): void {
    const walker = this.walker();
    this.engine["keys"].add("KeyW");
    for (let t = 0; t < GET_UP_LIMIT_S && walker.state !== "stand"; t += BURST_S) this.run(BURST_S);
    this.engine["keys"].clear();
    expect(walker.state, `he is up: ${walker.state}`).toBe("stand");
  }

  /** The keys that take him toward `target` are down for a burst (`BURST_S`); true, and none is, once he is `within` m of it. */
  pushToward(target: { x: number; z: number }, within: number): boolean {
    const keys = this.engine["keys"];
    const eye = this.engine["camera"].position;
    const look = this.engine["view"].look;
    const at = this.torso();
    const gap = hypot2(target.x - at.x, target.z - at.z);
    keys.clear();
    if (gap < within) return true;
    const reach = hypot2(look.x - eye.x, look.z - eye.z) || 1;
    const fx = (look.x - eye.x) / reach;
    const fz = (look.z - eye.z) / reach;
    const ahead = ((target.x - at.x) * fx + (target.z - at.z) * fz) / gap;
    const across = ((target.x - at.x) * -fz + (target.z - at.z) * fx) / gap;
    if (ahead > KEY_SHARE) keys.add("KeyW");
    else if (ahead < -KEY_SHARE) keys.add("KeyS");
    if (across > KEY_SHARE) keys.add("KeyD");
    else if (across < -KEY_SHARE) keys.add("KeyA");
    this.run(BURST_S);
    return false;
  }

  /** Walks to `car`'s front door at x sign `side` (by default the one on the side he stands on: with a car passing the driver's he got out by the other) by a point out from it, so he does not walk into the body. */
  walkToDoor(car: DeformableCar, side = car.group.worldToLocal(this.torso()).x < 0 ? -1 : 1): void {
    const door = doorSpot(car, new THREE.Vector3(), side);
    const outside = door.clone().sub(car.group.position).setY(0).normalize().multiplyScalar(APPROACH_M).add(door);
    this.walkTo(outside, 1, WALK_BACK_LIMIT_S);
    this.walkTo(door, 1.3, 10);
  }

  /** Walks to the nearer front door of the car he left and presses Enter: he is in the seat and has the wheel. */
  getIn(): void {
    const index = this.away();
    this.walkToDoor(this.cars()[index]!);
    this.press("Enter");
    this.run(CLIMB_IN_S);
    expect(this.phase(), "the climb in is over").toBe("inCar");
    expect(this.engine["seat"].mode, "the seat has the wheel").toBe("drive");
    expect(this.engine["seat"].carIndex, "his own car").toBe(index);
  }

  dispose(): void {
    this.engine.dispose();
    setGround(null);
  }
}
