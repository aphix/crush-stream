import { hypot2 } from "../kernel/physics-core.js";
import { activeGround } from "../world/ground.ts";
import { lapPart, PART } from "../kernel/frame-parts.ts";
import * as THREE from "three";
import type { DeformableCar } from "../vehicle/car.ts";
import { applyCarFinish, finishForTier } from "../vehicle/car-finish.ts";
import { CANDY_FILM, CANDY_TIER } from "../vehicle/car-candy.ts";
import { SCRATCH_TIER } from "./paint-scratch.ts";
import { MATERIAL_GRAIN, MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { SURFACE_IDS, SURFACES } from "../world/catalog.ts";
import { SNOW_RELIEF } from "../vehicle/snow-relief.ts";
import { lampsOnSnow } from "./snow-lamp.ts";
import { SMOOTHING_TIER } from "../vehicle/normal-smooth.ts";
import { setConcreteDetailTier } from "./concrete-detail.ts";
import { reliefForTier, setReliefTier } from "./surface-relief.ts";
import type { ChaseCamera } from "./engine-camera.ts";
import { TireSmokeSystem, WHEEL_PUFF, type SparkSystem } from "./engine-fx.ts";
import type { FountainSystem } from "./fountain-system.ts";
import { setWaterTier } from "./water-look.ts";
import { setNatureTier } from "./nature-look.ts";
import { SkidMarks } from "./engine-marks.ts";
import { PostFX, type FxTier } from "./engine-post.ts";
import { boostZoomStrength, easeBoostZoomSpeed, stepBoostZoom } from "./boost-zoom.ts";
import { GpuTimer, WebGpuTimer } from "./gpu-timer.ts";
import { glRendererOf, type GameRenderer } from "./game-renderer.ts";
import type { WebGpuBoot } from "./gpu-frame.ts";
import { SKIN_SSS } from "./dummy-shader.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import { SLOTS } from "./ragdoll-config.ts";
import { fovFor, inFrame } from "./highlight-cam.ts";
import { camUsable, sightLine, type Sight } from "./spectate-cam.ts";
import { leadTarget } from "./crash-cam-lead.ts";
import { AIM_UP, aimSink, CAR_HIT, hitFoot, type HitSource } from "./hit-foot.ts";
import type { Ultra } from "./ultra/ultra.ts";
import { fillsPicture, nearMetal } from "./lens-metal.ts";
import { FX_REACH, type Witness } from "./witness.ts";
import { NO_FLOOR } from "../world/ground.ts";
import { SLOMO_HOLD } from "../match/phase.ts";
import { MIN_SIM_DT } from "./constants.ts";

/** The frame's GPU timer: the renderer's own timestamps under WebGPU (null where the device has no `timestamp-query`), the timer-query extension under WebGL (null where the browser has none). */
function frameTimerFor(renderer: GameRenderer, webgpu: WebGpuBoot | null): GpuTimer | WebGpuTimer | null {
  if (webgpu !== null) return webgpu.timed ? new WebGpuTimer(webgpu.renderer) : null;
  const glRenderer = glRendererOf(renderer);
  return glRenderer === null ? null : GpuTimer.create(glRenderer.getContext() as WebGL2RenderingContext);
}

/** Mark-map edge (texels) per tier: 2048 over the 96 m sandbox is 4.7 cm a texel. */
const MARK_RES: Record<FxTier, number> = { off: 0, minimal: 1024, low: 1024, high: 2048, ultra: 2048 };

/** Per-frame speed change (m/s) of one car that counts as a hit, and where it is full strength. */
const HIT_DV = 4.5;
const HIT_FULL = 14;
/** What brakes, gas or a corner change of a car's speed in a second (m/s) is no hit: at time 10 a frame holds a whole second. */
const TIRE_DV = 12;
/** A car nobody follows opens the lens only this near the camera (m). */
const HIT_NEAR_M = 60;
/** Hit-stop: wall seconds of near-freeze on the driven car's big hits, and the sim rate during it. */
const HIT_STOP = 0.09;
const HIT_STOP_SCALE = 0.05;
/** The hit-stop's ease rates (1/s of wall): in 95 % in 50 ms, out 95 % in 150 ms, so the freeze is a dip, not a switch. */
const WARP_IN = 60;
const WARP_OUT = 20;

/** The hit-stop's sim rate one frame of `dt` wall s on: `warp` eased toward `HIT_STOP_SCALE` while a stop runs (`stop`) and back to 1 after, exactly 1 once within a thousandth. */
export function easeWarp(warp: number, stop: boolean, dt: number): number {
  const next = warp + ((stop ? HIT_STOP_SCALE : 1) - warp) * (1 - Math.exp(-dt * (stop ? WARP_IN : WARP_OUT)));
  return next > 0.999 ? 1 : next;
}

/** Crash cam: cut times (wall s after the first impact) for the three replay angles, then hand back, under the sandbox's `SLOMO_HOLD`. */
export const CUTS = [1.3, 2.9, 4.5, 6.1] as const;
/**
 * Wall s after the impact when the crash cam hands the camera back (`direct` false again) under a slow-mo held `hold` wall s:
 * `CUTS[3]`, later by as much as a longer hold (a highlight reel's) runs, so the cuts stay on the hit until the slow-mo hands back.
 */
export function crashCamEnd(hold: number): number {
  return CUTS[3] + Math.max(0, hold - SLOMO_HOLD);
}

/** The surfaces a rolling wheel raises dust from; grass and mud give up theirs to a slipping one alone. */
const DUSTY = SURFACE_IDS.map((id) => id === "dirt" || id === "gravel" || id === "sand");
/** The dust of each loose surface: what it spatters a car with, as pale as it hangs in the air. Null: a sealed one. */
const DUST = SURFACE_IDS.map((id) => {
  const { paved, spatter } = SURFACES[id];
  return paved || spatter === undefined ? null : new THREE.Color(spatter.color).lerp(new THREE.Color(1, 1, 1), 0.3);
});
/** Snow in the air, seen against its own shade: a little darker and bluer than what lies. */
const POWDER = new THREE.Color(0.72, 0.79, 0.9);
/** From this share of a full fall on, a wheel raises powder and not the ground's own dust. */
const POWDER_SNOW = 0.15;
/** A rolling wheel raises dust from `from` m/s, all of it at `full`: powder sooner than dust. */
const DUST_PACE = { from: 6, full: 20 } as const;
const POWDER_PACE = { from: 4, full: 15 } as const;
/** A wheel under this slip leaves no smoke. */
const SMOKE_SLIP = 0.2;
/** Puffs a second of a standing wheel that smokes, and more for each m/s it goes: dense enough along its way that they run into one trail. */
const WHEEL_PUFFS = { standing: 8, perMetre: 1.8 } as const;
/** Past this distance (m) from the eye a wheel throws fewer puffs, in step with how small they are drawn: the pool is for what the shot shows. */
const PUFFS_WHOLE_WITHIN = 16;

const _v = new THREE.Vector3();
const _side = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _eye = new THREE.Vector3();
const _foot = new THREE.Vector3();
const _seen = new THREE.Vector3();
/** A view along the ground looks at a point this far (m) ahead, so whoever turns about sees his own trail; one from above, at the ground it meets, up to this many times its height off. */
const SEEN_AHEAD = 10;
const SEEN_FROM_ABOVE = 8;
/** The hit holds still: `camUsable`'s target velocity for a crash-cam eye. */
const STILL = { x: 0, y: 0, z: 0 };
/** Impact-axis turns (cos, sin) tried in order for a clear crash cam: as hit, reversed, then the quarter turns. */
const TURNS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;
/** Shares of a crash-cam eye's flat offset from the hit tried in order, the eye pulled in toward a hit by a wall. */
const REACH = [1, 0.75, 0.55, 0.35] as const;
/** No pulled-in eye stands closer (m, flat) to the hit: the cars are not in the sight lines, and a closer one sat under the wreck. */
const REACH_MIN = 3;
/** Times through a cut (start to end, the middle among them) at which an eye must be usable. */
const CUT_SAMPLES = 9;
/** The crash cam's pick spends this many `camUsable` calls a wall second (about 15 % of a frame), and finishes whatever is left this long (s) before its first cut. */
const PICK_RATE = 1000;
const PICK_DEADLINE = 0.05;
/** A reel's held crash cam prefers the crane (widest, highest, the cut least often in the way), then the long lens, then the bumper cam. */
const HOLD_ORDER = [1, 2, 0] as const;
/** A held eye's room and sight are asked again this often (wall s): `camUsable` costs about 0.15 ms a call. */
const HOLD_CHECK = 0.25;
/** The held cam turns toward its car this fast (1/s). */
const HOLD_AIM = 4;

/**
 * The crash cam's eye at `t` (`CUTS[0]` ≤ t < `CUTS[3]`) about impact point `at` and axis `n`, its flat offset from
 * `at` scaled by `reach`; returns its lens (deg).
 */
export function crashEye(out: THREE.Vector3, t: number, at: THREE.Vector3, n: THREE.Vector3, drift: number, reach: number): number {
  _side.crossVectors(n, _up);
  const floor = at.y - AIM_UP;
  let fov: number;
  if (t < CUTS[1]) {
    // Bumper cam: low and side-on to the impact axis, creeping along it.
    out.copy(at).addScaledVector(_side, 5.4).addScaledVector(n, -1.1 + (t - CUTS[0]) * drift * 0.4);
    out.y = floor + 0.32;
    fov = 34;
  } else if (t < CUTS[2]) {
    // Crane: high over the wreck, turning slowly.
    const a = Math.atan2(_side.x, _side.z) + 0.7 + (t - CUTS[1]) * 0.22 * drift;
    out.set(at.x + Math.sin(a) * 6.5, floor + 7.2, at.z + Math.cos(a) * 6.5);
    fov = 46;
  } else {
    // Long lens from a quarter angle, panning a touch.
    _v.copy(_side).multiplyScalar(0.72).addScaledVector(n, -0.7).normalize();
    out.copy(at).addScaledVector(_v, 19).addScaledVector(_side, (t - CUTS[2]) * 0.6 * drift);
    out.y = floor + 1.5;
    fov = 21;
  }
  out.x = at.x + (out.x - at.x) * reach;
  out.z = at.z + (out.z - at.z) * reach;
  return fov;
}

/** Where a crash's camera aims at a hit at (x, z) by a car at height `y`: `AIM_UP` over the car, or over the ground there (on a course, `sight`) when the car is no higher. */
export function hitAim(out: THREE.Vector3, x: number, y: number, z: number, sight: Sight | null): THREE.Vector3 {
  const g = sight ? sight.ground.heightAt(x, z, y + 1) : 0;
  return out.set(x, (g === NO_FLOOR ? y : Math.max(g, y)) + AIM_UP, z);
}

/** `camUsable` for an eye on the hit at `at`, whose own point sits `sink` m under it (`aimSink`): the line to that point is clear too. */
function seesHit(s: Sight, eye: THREE.Vector3, at: THREE.Vector3, sink: number): boolean {
  return camUsable(s, eye, at, STILL, 0) && (sink === 0 || sightLine(s, eye.x, eye.y, eye.z, at.x, at.y - sink, at.z) >= 0);
}

/**
 * The crash cam's pick as a search that can pause between two `camUsable` calls (`run`): the cut eyes are only needed
 * `CUTS[0]` s after the hit, and the whole search, at 1-15 ms, would drop a frame at the impact. For each impact-axis turn
 * (`TURNS`; as hit, reversed, then the quarter turns) and each cut: the longest `REACH` whose eye is usable (`camUsable`:
 * `CLEAR.radius` m of room, in sight of `at`) at `CUT_SAMPLES` times from the cut's start to its end, the middle among them.
 * The eye pans and turns through its cut (a held cut stands at its start, a still one at its middle), so a spot only the middle
 * passes drifts into a wall or behind a corner: measured on the courses, 7 (stunt) to 74 (city) cuts lost their room or sight at
 * one end of a middle-only pick (engine-cine.test.ts). The axis kept is the turn whose cuts see `at` from furthest out (summed
 * reach), the first at full reach on all three. A race hit on a wall or beside one put the side-on eyes behind it: the replay
 * showed the wall's back, never the cars. The answer does not depend on how `run` is sliced.
 */
export class CrashPick {
  private s: Sight | null = null;
  private at = new THREE.Vector3();
  private n = new THREE.Vector3();
  private out: Float32Array = new Float32Array(3);
  private readonly base = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();
  private readonly turnReach = new Float32Array(3);
  private readonly best = new THREE.Vector3();
  private readonly bestReach = new Float32Array(3);
  private most = -1;
  private turns = 0;
  private turn = 0;
  private cut = 0;
  private ri = 0;
  private i = 0;
  /** How far (m) the hit's own point sits under `at` (`aimSink`). */
  private sink = 0;

  /** A search is under way (`begin` ran, `run` has not finished it). */
  get pending(): boolean {
    return this.s !== null;
  }

  /** Start a search over `turns` of `TURNS`; it leaves the chosen axis in `n` (turned in place) and each cut's reach in `reach` when `run` finishes it. `sink`: `aimSink` of `at`. */
  begin(s: Sight, at: THREE.Vector3, n: THREE.Vector3, reach: Float32Array, turns: number = TURNS.length, sink = 0): void {
    this.s = s;
    this.at = at;
    this.n = n;
    this.sink = sink;
    this.out = reach;
    this.base.copy(n);
    this.turns = turns;
    this.most = -1;
    this.turn = -1;
    this.nextTurn();
  }

  /** Drop an unfinished search. */
  cancel(): void {
    this.s = null;
  }

  /** Spend up to `units` `camUsable` calls (about 0.15 ms each) on the search, a hit with a foot under its aim costing two (the second sight line); true when it is finished. */
  run(units: number): boolean {
    for (; this.s && units > 0; units -= this.sink > 0 ? 2 : 1) this.step();
    return this.s === null;
  }

  private nextTurn(): void {
    this.turn++;
    const [c, sn] = TURNS[this.turn]!;
    this.axis.set(c * this.base.x - sn * this.base.z, 0, c * this.base.z + sn * this.base.x);
    this.turnReach.fill(0);
    this.cut = 0;
    this.ri = 0;
    this.i = 0;
  }

  /** One `camUsable` call (or the cheap distance check that ends a cut's search) on the current cut, reach and time. */
  private step(): void {
    const s = this.s!;
    const from = CUTS[this.cut]!;
    const span = CUTS[this.cut + 1]! - from;
    const r = REACH[this.ri]!;
    if (this.i === 0) {
      crashEye(_eye, from + span / 2, this.at, this.axis, 1, r);
      if (r < 1 && hypot2(_eye.x - this.at.x, _eye.z - this.at.z) < REACH_MIN) return this.nextCut();
    }
    crashEye(_eye, from + (span * this.i) / (CUT_SAMPLES - 1), this.at, this.axis, 1, r);
    if (!seesHit(s, _eye, this.at, this.sink)) {
      this.i = 0;
      if (++this.ri === REACH.length) this.nextCut();
      return;
    }
    if (++this.i < CUT_SAMPLES) return;
    this.turnReach[this.cut] = r;
    this.nextCut();
  }

  private nextCut(): void {
    this.i = 0;
    this.ri = 0;
    if (++this.cut < 3) return;
    const score = this.turnReach[0]! + this.turnReach[1]! + this.turnReach[2]!;
    if (score > this.most) {
      this.most = score;
      this.best.copy(this.axis);
      this.bestReach.set(this.turnReach);
    }
    if (score === 3 || this.turn + 1 === this.turns) {
      // A cut with no usable eye keeps `reach` 0: `direct` leaves that cut to the chase / reel camera.
      this.n.copy(this.best);
      this.out.set(this.bestReach);
      this.s = null;
    } else this.nextTurn();
  }
}

/**
 * The crash-cam cut a reel holds through one crash: `current` while its eye (still at the cut's start) is usable, that
 * is `CLEAR.radius` m of room round it and sight of `target` (`camUsable`), and of every impact of `later` from `ahead` on
 * (those still to come) with the impact before each in its frame as it turns to it (`inFrame`: the viewer keeps the place);
 * otherwise the first of `HOLD_ORDER` that is. When no cut sees every later impact so, the cuts that see
 * `target` alone count as before. When none does (a car in the way, the other car of a head-on, the wreck behind a pile),
 * the crash keeps its shot: `current`, else the first cut with an eye (`crashAxis` checked that eye's room and its sight of
 * `at`), because handing a crash window's frames to the reel's own camera cut away from the crash (a pile-up's later
 * impacts played on the chase shot). -1 only when no cut has an eye at all (the reel camera keeps the shot). `reach`:
 * `crashAxis`'s, 0 = no eye on that cut. `first`: the impact before `later`'s first (the crash's own, where the eyes stand
 * round a later crash's `at`).
 */
export function heldCut(s: Sight, at: THREE.Vector3, n: THREE.Vector3, reach: Float32Array, target: THREE.Vector3, current: number, later: LaterHits = NO_LATER, ahead = 0, first = at): number {
  const usable = (cut: number, every: boolean): boolean => {
    if (reach[cut] === 0) return false;
    const fov = crashEye(_eye, CUTS[cut]!, at, n, 0, reach[cut]!);
    if (!camUsable(s, _eye, target, STILL, 0)) return false;
    if (every) for (let k = ahead; k < later.n; k++) if (!seesHit(s, _eye, later.at[k]!, later.sink[k]!) || !inFrame(_eye, later.at[k]!, k === 0 ? first : later.at[k - 1]!, fov)) return false;
    return true;
  };
  // First the cuts that see every impact still to come, then those that see the car alone.
  for (let pass = 0; pass < 2; pass++) {
    const every = pass === 0;
    if (every && ahead >= later.n) continue;
    if (current >= 0 && usable(current, every)) return current;
    for (const cut of HOLD_ORDER) if (cut !== current && usable(cut, every)) return cut;
  }
  if (current >= 0 && reach[current]! > 0) return current;
  for (const cut of HOLD_ORDER) if (reach[cut]! > 0) return cut;
  return -1;
}

/**
 * The impacts of a clip's scope after its first that fall inside the crash cam's window, in time order (`n` of them): per
 * impact the wall second (into the crash cam) the held cam starts to look at it and the one it stops, where it lands (and how
 * far its own point sits under that, `aimSink`), and whether it is a driver thrown (1: the cam keeps its axis) rather than a crash (0: the axis moves onto it).
 * `y`, `a` and `b`: the recorded height and the clip's cars of a crash (`b` -1: a wall hit), to read its sink again when the cam reaches it (`CrashHold.refresh`).
 */
export type LaterHits = { n: number; from: Float64Array; until: Float64Array; at: THREE.Vector3[]; sink: Float64Array; y: Float64Array; a: Int32Array; b: Int32Array; thrown: Uint8Array };

/** Room for `max` later impacts. */
export function laterHits(max: number): LaterHits {
  return { n: 0, from: new Float64Array(max), until: new Float64Array(max), at: Array.from({ length: max }, () => new THREE.Vector3()), sink: new Float64Array(max), y: new Float64Array(max), a: new Int32Array(max).fill(-1), b: new Int32Array(max).fill(-1), thrown: new Uint8Array(max) };
}

const NO_LATER = laterHits(0);

/**
 * What a held crash cam asks of the reel clip: the point it aims at once the hit has landed (the clip's focus car; the hit
 * itself before), the scene's solids round it, built when asked, until when (wall s into the crash cam) the hit itself
 * is still to come (`heldCut`'s `hit`), and the clip's later impacts of the window (`LaterHits`): it looks at each as it comes.
 */
export type CrashHold = { target: THREE.Vector3; sight: () => Sight; hit: number; later: LaterHits; refresh?: (later: number) => void };

const _aim = new THREE.Vector3();
/** The points `holdAim` took the middle of, this frame (`n` of them). */
const _taken = { n: 0, pts: [] as THREE.Vector3[] };
/** The widest lens (deg) a held crash cam opens to when a moment's points (two drivers thrown together) are further apart than its own lens frames. */
const WIDEN_MAX = 70;
/** The lens opens (1/s) faster than the aim turns (`HOLD_AIM`): a beat 0.75 s ahead (`HIT_LEAD`) finds it fully open, where the aim's own rate left it 5 % short. */
const WIDEN_RATE = 8;

/**
 * What a held crash cam at `eye` looks at `t` wall s in: the middle, as the eye sees them, of what is happening now (the first hit until it has landed, each later
 * impact, half way down to the point its car is judged at (`LaterHits.sink`), or thrown driver from its `from` to its `until`: two drivers thrown a tenth of a second apart are one shot), else `car` (the subject, led).
 * The points it took are left in `_taken`.
 */
function holdAim(hold: CrashHold, eye: THREE.Vector3, at: THREE.Vector3, t: number, car: THREE.Vector3): THREE.Vector3 {
  const l = hold.later;
  _taken.n = 0;
  _aim.set(0, 0, 0);
  const first = t < hold.hit;
  if (first) _taken.pts[_taken.n++] = at;
  let later = 0;
  let far = 0;
  for (let k = 0; k < l.n; k++) {
    if (t < l.from[k]! || t >= l.until[k]!) continue;
    // Directions, not places: the middle in metres leaves the nearer of two drivers farther out in the frame than the other.
    _v.copy(l.at[k]!).sub(eye);
    _v.y -= l.sink[k]! / 2;
    const away = _v.length();
    _aim.addScaledVector(_v, 1 / away);
    far += away;
    _taken.pts[_taken.n++] = l.at[k]!;
    later++;
  }
  // The hit before them stays in the frame (a point of the lens) but not in the aim's middle: it sat to one side of two drivers thrown from it and pulled the pair to the frame's other edge.
  if (later > 0) return _aim.setLength(far / later).add(eye);
  return first ? _aim.copy(at) : car;
}

/**
 * The Burnout-style crash cam: the camera half of `Cinematics`, with no GPU in it (the headless reel harness runs this very
 * one). From a hit (`begin`) it letterboxes in, takes the camera for its three replay cuts in slow-mo and hands it back at
 * `crashCamEnd` of the slow-mo's hold, its cuts spread evenly from `CUTS[0]` to then; in a reel (`direct`'s `hold`) it keeps one cut per crash.
 */
export class CrashCam {
  /** Wall seconds into the crash cam; < 0 when it is not running. */
  camT = -1;
  /** The cars as they stand this frame: a cut ends once its eye is in the metal of one (`nearMetal`). */
  cars: readonly DeformableCar[] = [];
  /** The bodies flung about, null for none: a cut ends once one fills its picture (`fillsPicture`), whatever goes on behind him. */
  bodies: Pick<RagdollSystem, "torso"> | null = null;
  /** The letterbox's share this frame (0 to 1), set by `direct`. */
  letterbox = 0;
  private readonly reduceMotion: boolean;
  private readonly camAt = new THREE.Vector3();
  private readonly camN = new THREE.Vector3(1, 0, 0);
  /** Per crash-cam cut: the share of its eye's offset from the hit that sees it (`crashAxis`). */
  private readonly camReach = new Float32Array([1, 1, 1]);
  private readonly pick = new CrashPick();
  /** The crash's own hit (`begin`'s): the axis moves on to each later crash's, the first beat stays here. */
  private readonly firstAt = new THREE.Vector3();
  /** A later crash's axis while its pick runs (`retarget`): the cam keeps its cut until the pick is done, then stands on it. */
  private readonly nextAt = new THREE.Vector3();
  private readonly nextN = new THREE.Vector3();
  private readonly nextReach = new Float32Array(3);
  private retargeting = false;
  /** A reel's held crash cam: the cut it stands on (-1 none usable), when it is asked again (`camT`), and where it aims. */
  private heldAt = -1;
  private held = -1;
  /** Entries of the hold's `later` whose look has begun. */
  private reached = 0;
  private aimSet = false;
  /** The subject car's place the last frame: what its lead is measured from (`leadTarget`). */
  private readonly prevTarget = new THREE.Vector3();
  private readonly aim = new THREE.Vector3();
  /** The lens a held cut opens beyond its own (deg) to keep the moment's points in frame, eased; unset until the cut's first frame, and again when the held cut changes (a new eye has a new own lens: the opening is its first frame's, not eased from the last cut's). */
  private widen = 0;
  private widenSet = false;
  private widenCut = -1;
  /** Wall s into the crash cam at which it hands the camera back (`crashCamEnd` of `begin`'s hold). */
  private end: number = CUTS[3];

  constructor(reduceMotion: boolean) {
    this.reduceMotion = reduceMotion;
  }

  /**
   * The crash cam on a hit at `contact` along `normal`, its slow-mo held `hold` wall s. `sight` (a course): it stands on its
   * ground and turns its axis so its eyes see the hit.
   */
  begin(contact: THREE.Vector3, normal: THREE.Vector3, sight: Sight | null, hold: number, source: Readonly<HitSource> = CAR_HIT): void {
    this.end = crashCamEnd(hold);
    hitAim(this.camAt, contact.x, contact.y, contact.z, sight);
    this.firstAt.copy(this.camAt);
    this.retargeting = false;
    this.camN.set(normal.x, 0, normal.z);
    if (this.camN.lengthSq() < 1e-6) this.camN.set(1, 0, 0);
    this.camN.normalize();
    // On a course the pick runs over the lead-in frames (`direct`): no eye on any cut until it is done.
    this.camReach.fill(sight ? 0 : 1);
    if (sight) this.pick.begin(sight, this.camAt, this.camN, this.camReach, TURNS.length, aimSink(this.camAt, hitFoot(_foot, contact.x, contact.y, contact.z, sight, source)));
    else this.pick.cancel();
    this.camT = 0;
    this.held = -1;
    this.heldAt = -1;
    this.reached = 0;
    this.aimSet = false;
    this.widen = 0;
    this.widenSet = false;
    this.widenCut = -1;
  }

  /**
   * A later crash while it cuts (a sandbox pile-up): a fresh axis on that hit, its cuts starting over at once and ending as far
   * past the hit as a first crash's (`hold`: wall s from it to the hand-back). One before its crash's first cut has played is left to it.
   */
  recut(contact: THREE.Vector3, normal: THREE.Vector3, sight: Sight | null, hold: number, source: Readonly<HitSource> = CAR_HIT): void {
    if (!this.cutting || this.camT < CUTS[1]) return;
    this.camT = CUTS[0];
    this.end = CUTS[0] + crashCamEnd(hold);
    hitAim(this.nextAt, contact.x, contact.y, contact.z, sight);
    this.nextN.set(normal.x, 0, normal.z);
    if (this.nextN.lengthSq() < 1e-6) this.nextN.copy(this.camN);
    this.retarget(this.nextN.normalize(), sight, aimSink(this.nextAt, hitFoot(_foot, contact.x, contact.y, contact.z, sight, source)));
  }

  /** The pick for the axis at `nextAt` (its own point `sink` m under it, `aimSink`) along `n`, run over the next frames by `direct`, which moves the cam onto it once it is done. */
  private retarget(n: THREE.Vector3, sight: Sight | null, sink: number): void {
    this.nextN.copy(n);
    this.nextReach.fill(sight ? 0 : 1);
    if (sight) this.pick.begin(sight, this.nextAt, this.nextN, this.nextReach, TURNS.length, sink);
    else this.pick.cancel();
    this.retargeting = true;
  }

  /** Whether cut `cut`'s eye at `eyeT` is in a car's metal or a flying body fills its picture; the cut has no eye from then on. */
  private loseEye(cut: number, eyeT: number): boolean {
    if (this.camReach[cut] === 0) return false;
    const fov = crashEye(_eye, eyeT, this.camAt, this.camN, this.reduceMotion ? 0 : 1, this.camReach[cut]!);
    if (!nearMetal(this.cars, _eye) && !this.isBehindBody(_eye, fov)) return false;
    this.camReach[cut] = 0;
    return true;
  }

  private isBehindBody(eye: THREE.Vector3, fov: number): boolean {
    const { bodies } = this;
    if (bodies === null) return false;
    for (let slot = 0; slot < SLOTS; slot++) if (bodies.torso(slot, _v, null) && fillsPicture(_v, eye, this.aimSet ? this.aim : this.camAt, fov)) return true;
    return false;
  }

  /** On to the start of the next cut that has an eye; false when none is left, or the pick is not done. */
  skipToEye(): boolean {
    if (this.pick.pending) return false;
    const stretch = (this.end - CUTS[0]) / (CUTS[3] - CUTS[0]);
    for (let cut = 1; cut < 3; cut++) {
      const at = CUTS[0] + (CUTS[cut]! - CUTS[0]) * stretch;
      if (at <= this.camT || this.camReach[cut] === 0) continue;
      this.camT = at;
      return true;
    }
    return false;
  }

  /** Off, with no letterbox. */
  reset(): void {
    this.camT = -1;
    this.letterbox = 0;
  }

  /** The crash cam is on a cut (not just letterboxing in or out): it holds the camera this frame. */
  get cutting(): boolean {
    return this.camT >= CUTS[0] && this.camT < this.end;
  }

  /** The hit the cuts stand on (a later crash's once its pick is done). */
  get hit(): THREE.Vector3 {
    return this.camAt;
  }

  /**
   * The crash cam's window is open, from its hit (`begin`) to its hand-back at `crashCamEnd`: the lead-in before its first cut
   * and every cut. A thrown driver's ride-along waits for it (owner, 2026-10-10): the crash shots play first, then the camera
   * follows the flying dummy.
   */
  get holding(): boolean {
    return this.camT >= 0 && this.camT < this.end;
  }

  /**
   * Takes the camera for the replay cuts. False when the orbit / chase camera should run. With `hold` (the results reel)
   * it keeps ONE cut per crash, its eye where its cut begins, turning smoothly toward the car, and moves to another when a
   * later crash's look begins or its eye has no room or no sight of the car (`heldCut`); no usable eye: the reel camera.
   * `lens` false: the cut's own lens is not set, a ride-along placing the camera over it owns the lens (two writers made it jump at each cut).
   */
  direct(camera: THREE.PerspectiveCamera, wallDt: number, allowed: boolean, hold: CrashHold | null = null, lens = true): boolean {
    if (this.camT < 0) return false;
    if (!allowed) this.camT = -1;
    else this.camT += wallDt;
    const t = this.camT;
    const end = this.end;
    this.letterbox = t < 0 ? 0 : t < CUTS[0] ? THREE.MathUtils.clamp(t / 0.4, 0, 1) : t < end ? 1 : Math.max(0, 1 - (t - end) / 0.5);
    if (t < 0 || t >= end + 0.5) {
      this.camT = -1;
      this.pick.cancel();
      this.letterbox = 0;
      return false;
    }
    if (this.pick.pending) this.pick.run(this.retargeting || t < CUTS[0] - PICK_DEADLINE ? wallDt * PICK_RATE : Infinity);
    if (this.retargeting && !this.pick.pending) {
      this.retargeting = false;
      // The later crash's axis is taken with an eye on it (owner 2026-10-19: a new angle per crash, even where the wreck before leaves the frame).
      if (this.nextReach[0]! + this.nextReach[1]! + this.nextReach[2]! > 0) {
        this.camAt.copy(this.nextAt);
        this.camN.copy(this.nextN);
        this.camReach.set(this.nextReach);
        this.held = -1;
        this.heldAt = -1;
        this.aimSet = false;
      }
    }
    if (t < CUTS[0] || t >= end) return false;
    // Where wall `t` falls on the `CUTS` schedule, stretched from `CUTS[0]` to the hand-back.
    const u = CUTS[0] + ((t - CUTS[0]) * (CUTS[3] - CUTS[0])) / (end - CUTS[0]);
    let cut = u < CUTS[1] ? 0 : u < CUTS[2] ? 1 : 2;
    let eyeT = u;
    let aim = this.camAt;
    if (hold) {
      const l = hold.later;
      if (t >= this.heldAt || (this.reached < l.n && l.from[this.reached]! <= t)) {
        this.heldAt = t + HOLD_CHECK;
        let ahead = 0;
        while (ahead < l.n && l.until[ahead]! <= t) ahead++;
        const s = hold.sight();
        // Each later crash its own angle: the axis moves to it as its look begins (a thrown driver keeps the cut).
        for (; this.reached < l.n && l.from[this.reached]! <= t; this.reached++) {
          if (l.thrown[this.reached] === 1) continue;
          hold.refresh?.(this.reached);
          this.nextAt.copy(l.at[this.reached]!);
          this.retarget(this.camN, s, l.sink[this.reached]!);
        }
        this.held = heldCut(s, this.camAt, this.camN, this.camReach, hold.target, this.held, l, ahead, this.firstAt);
      }
      while (this.held >= 0 && this.loseEye(this.held, CUTS[this.held]!)) this.held = heldCut(hold.sight(), this.camAt, this.camN, this.camReach, hold.target, this.held);
      cut = this.held;
      // A cut is a new shot: it begins on its subject, not gliding there from where the last shot aimed.
      if (cut !== this.widenCut) {
        this.widenCut = cut;
        this.widenSet = false;
        this.aimSet = false;
      }
      if (cut >= 0) eyeT = CUTS[cut]!;
    }
    // No usable eye on this cut (a wall or a building in the way all round, a car's metal or a body at it): the chase / reel camera keeps the shot.
    if (cut < 0 || this.loseEye(cut, eyeT) || this.camReach[cut] === 0) return false;
    let fov = crashEye(camera.position, eyeT, this.camAt, this.camN, this.reduceMotion ? 0 : 1, this.camReach[cut]!);
    if (hold) {
      // The hit itself until it has landed (the reel's moment, framed at the lens's centre), each later impact of the window as it comes, else the car, aimed a little ahead of where it is going.
      const want = holdAim(hold, camera.position, this.firstAt, t, leadTarget(hold.target, this.prevTarget, !this.aimSet, wallDt, HOLD_AIM));
      if (this.aimSet) this.aim.lerp(want, 1 - Math.exp(-wallDt * HOLD_AIM));
      else this.aim.copy(want);
      this.aimSet = true;
      aim = this.aim;
      // The lens opens (never past `WIDEN_MAX`) to keep every beat of the moment in the frame of the narrowest screen, eased at `WIDEN_RATE`.
      camera.lookAt(aim);
      let need = fov;
      for (let k = 0; k < _taken.n; k++) need = fovFor(camera.position, aim, _taken.pts[k]!, need);
      this.widen += (Math.min(need, WIDEN_MAX) - fov - this.widen) * (this.widenSet ? 1 - Math.exp(-wallDt * WIDEN_RATE) : 1);
      this.widenSet = true;
      fov += Math.max(0, this.widen);
    }
    camera.lookAt(aim);
    if (lens && camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    return true;
  }
}

/** How fast the shot goes (m/s): the car it watches, else the fastest of `cars`. */
function paceOf(cars: readonly DeformableCar[], watched: DeformableCar | null): number {
  if (watched !== null) return hypot2(watched.velocity.x, watched.velocity.z);
  let fastest = 0;
  for (let i = 0; i < cars.length; i++) fastest = Math.max(fastest, hypot2(cars[i]!.velocity.x, cars[i]!.velocity.z));
  return fastest;
}

type FxRefs = { sparks: SparkSystem; fountains: FountainSystem; witness: Witness };

/**
 * Cinematic director: the quality tier, the post chain, the tyre-mark map and every effect that only reads
 * sim state: impact punch (shake, FOV kick, flash, chromatic split), hit-stop on the driven car's big hits,
 * the Burnout-style crash cam (three cut angles in slow-mo, letterboxed), boost radial blur, tyre smoke
 * and hub-scrape sparks from wheel slip. Reduced motion: no shake, flash, punch, blur or camera moves.
 */
export class Cinematics {
  readonly post: PostFX;
  readonly marks: SkidMarks;
  /** Thin wide tyre smoke, separate from the dense crash plumes. */
  readonly tyreSmoke: TireSmokeSystem;
  private tierNow: FxTier = "off";
  /** The Ultra look, once loaded (`CrashEngine.loadUltra`); the tier "ultra" needs it. */
  ultra: Ultra | null = null;
  private readonly renderer: GameRenderer;
  /** `renderer` as the WebGL renderer, resolved once; null under WebGPU. */
  private readonly glRenderer: THREE.WebGLRenderer | null;
  private readonly scene: THREE.Scene;
  private readonly view: ChaseCamera;
  private readonly fx: FxRefs;
  private readonly reduceMotion: boolean;
  private readonly pvx: Float32Array;
  private readonly pvz: Float32Array;
  private readonly hitCool: Float32Array;
  private readonly smokeAcc: Float32Array;
  private readonly sparkAcc: Float32Array;
  private havePrev = false;
  private hitStop = 0;
  /** The hit-stop's sim rate: eased toward `HIT_STOP_SCALE` while a stop runs and back to 1, never snapped. */
  private warp = 1;
  private flash = 0;
  private punch = 0;
  /** 0..1, linear in time: how far the boost zoom has eased in (`stepBoostZoom`). */
  private zoomProgress = 0;
  /** The speed (m/s) the boost zoom scales by: eased toward the watched car's, held when no car is watched (`easeBoostZoomSpeed`). */
  private zoomSpeed = 0;
  /** The crash cam (the camera half of the crash): `impact` starts it, `direct` runs it. */
  readonly crash: CrashCam;
  private gpu: GpuTimer | WebGpuTimer | null;
  /** The engine's warm-up of the car paint alone (`EngineWarm.queuePaintWarm`): links and draws it in both finish states, outside a frame. */
  private readonly warmFinish: () => void;

  constructor(renderer: GameRenderer, scene: THREE.Scene, view: ChaseCamera, fx: FxRefs, maxCars: number, reduceMotion: boolean, warmFinish: () => void, webgpu: WebGpuBoot | null = null) {
    this.renderer = renderer;
    this.glRenderer = glRendererOf(renderer);
    this.scene = scene;
    this.warmFinish = warmFinish;
    this.gpu = frameTimerFor(renderer, webgpu);
    this.view = view;
    this.fx = fx;
    this.reduceMotion = reduceMotion;
    this.crash = new CrashCam(reduceMotion);
    this.post = new PostFX(renderer, window.devicePixelRatio || 1, webgpu?.frame ?? null);
    this.marks = new SkidMarks(maxCars);
    this.tyreSmoke = new TireSmokeSystem(scene, 360);
    this.pvx = new Float32Array(maxCars);
    this.pvz = new Float32Array(maxCars);
    this.hitCool = new Float32Array(maxCars);
    this.smokeAcc = new Float32Array(maxCars * 4);
    this.sparkAcc = new Float32Array(maxCars * 4);
  }

  get tier(): FxTier {
    return this.tierNow;
  }

  setTier(tier: FxTier): void {
    if (tier === "ultra" && this.ultra === null) throw new Error("FX tier ultra needs the Ultra chunk: await CrashEngine.loadUltra() first");
    const was = this.tierNow;
    this.tierNow = tier;
    this.post.setTier(tier);
    this.marks.setResolution(MARK_RES[tier]);
    setWaterTier(tier);
    setNatureTier(tier);
    const on = tier !== "off";
    // The over-bright glow is for the bloom; the canvas-only tiers draw plain sparks.
    const bloom = tier === "low" || tier === "high" || tier === "ultra";
    this.fx.sparks.glow(bloom ? 2.4 : 1);
    this.fx.fountains.glow(bloom ? 2.2 : 1);
    if (tier === "ultra") this.ultra!.enable();
    else if (was === "ultra") this.ultra?.disable();
    this.dressCarFinish(tier);
    MATERIAL_GRAIN.value = finishForTier(tier) ? 1 : 0;
    SNOW_RELIEF.value = this.marks.phone || !finishForTier(tier) ? 0 : tier === "ultra" ? 2 : 1;
    lampsOnSnow();
    SKIN_SSS.value = finishForTier(tier) ? 1 : 0;
    SMOOTHING_TIER.value = finishForTier(tier) ? 1 : 0;
    CANDY_TIER.value = tier === "off" || tier === "minimal" ? 0 : 1;
    CANDY_FILM.value = finishForTier(tier) ? 1 : 0;
    SCRATCH_TIER.value = finishForTier(tier) ? 2 : on ? 1 : 0;
    setConcreteDetailTier(finishForTier(tier));
    // After Ultra's wear or unwear above: a ground material it has dressed keeps its photograph, one it has undressed takes the relief state again.
    setReliefTier(reliefForTier(tier, this.marks.phone));
    if (!on) this.reset();
  }

  /**
   * Every car in the scene wears the paint finish on the tiers that draw it (`finishForTier`); a new or re-dressed car gets the tier's
   * state from `dressCar`. A change queues the paint's warm-up, which links and draws both states, so the next frame links nothing. Not
   * for Ultra: its pick linked and drew the finish it wears before switching (`EngineWarm.warmUltra`), and a warm-up here would link the
   * canvas and finish-off variants of its look, which it never draws, in the frames right after the switch.
   */
  private dressCarFinish(tier: FxTier): void {
    if (applyCarFinish(this.scene, finishForTier(tier)) && tier !== "ultra") this.warmFinish();
  }

  /** Sim time multiplier for this frame: eased below 1 during a hit-stop (`WARP_IN`/`WARP_OUT`). */
  get timeWarp(): number {
    return this.warp;
  }

  /** Scene reset: wipe marks, drop the crash cam and hit history. */
  reset(): void {
    this.marks.clear();
    this.havePrev = false;
    this.hitStop = 0;
    this.warp = 1;
    this.flash = 0;
    this.punch = 0;
    this.crash.reset();
    this.post.flash = 0;
    this.post.punch = 0;
    this.post.radial = 0;
    this.zoomProgress = 0;
    this.zoomSpeed = 0;
    this.post.letterbox = 0;
    this.smokeAcc.fill(0);
    this.sparkAcc.fill(0);
    this.tyreSmoke.reset();
  }

  /**
   * The first big impact of a crash run (fleet / barrier): punch, FOV kick and, unless the user framed the shot, the
   * crash cam, its cuts over a slow-mo held `hold` wall s. `sight` (a course): the crash cam stands on its ground and turns its axis so its eyes see the hit.
   */
  impact(contact: THREE.Vector3, normal: THREE.Vector3, impulse: number, crashCam: boolean, sight: Sight | null, hold: number, source: Readonly<HitSource> = CAR_HIT): void {
    if (this.tierNow === "off") return;
    const k = THREE.MathUtils.clamp(impulse / 30, 0.35, 1);
    this.kick(k);
    if (crashCam) this.crash.begin(contact, normal, sight, hold, source);
  }

  /** The crash cam alone, started apart from the impact (a reel's cut lands before its hit does). */
  beginCrashCam(contact: THREE.Vector3, normal: THREE.Vector3, sight: Sight | null, hold: number, source: Readonly<HitSource> = CAR_HIT): void {
    if (this.tierNow !== "off") this.crash.begin(contact, normal, sight, hold, source);
  }

  /** A later crash of a sandbox run: its own crash cam cut, if the cam is cutting (`CrashCam.recut`). */
  recutCrashCam(contact: THREE.Vector3, normal: THREE.Vector3, sight: Sight | null, hold: number): void {
    this.crash.recut(contact, normal, sight, hold);
  }

  /**
   * After the physics and FX steps: hits from each car's velocity jump,
   * the boost zoom of `zoomCar` (the car the shot watches; null: none, or the setting off), the pace of `watched` (that car, whatever the setting), and the decay of every punch value. `velocityHits`: the world's own
   * contacts are not running here (a netplay client mirrors the host's cars), so the followed car's velocity jump also shakes its view.
   */
  update(wallDt: number, simDt: number, cars: readonly DeformableCar[], followed: DeformableCar | null, driving: boolean, velocityHits: boolean, zoomCar: DeformableCar | null, watched: DeformableCar | null): void {
    if (this.tierNow === "off") return;
    this.hitStop = Math.max(0, this.hitStop - wallDt);
    if (simDt > MIN_SIM_DT) this.detectHits(cars, followed, driving, wallDt, simDt, velocityHits);
    this.warp = easeWarp(this.warp, this.hitStop > 0, wallDt);
    this.flash = Math.max(0, this.flash - wallDt * 4);
    this.punch = Math.max(0, this.punch - wallDt * 2.2);
    const calm = this.reduceMotion;
    this.post.flash = calm ? 0 : this.flash;
    this.post.punch = calm ? 0 : this.punch;
    const boosting = !calm && zoomCar !== null && zoomCar.drive.boostK > 0;
    this.zoomProgress = stepBoostZoom(this.zoomProgress, boosting, wallDt);
    if (zoomCar !== null) this.zoomSpeed = easeBoostZoomSpeed(this.zoomSpeed, zoomCar.speed, wallDt);
    this.post.radial = boostZoomStrength(this.zoomProgress, this.zoomSpeed);
    // Only WebGPU's motion blur reads it: a WebGL frame does not look for its fastest car.
    if (this.glRenderer === null) this.post.pace = calm ? 0 : paceOf(cars, watched);
  }

  /**
   * Once the cars stand where this frame draws them: tyre marks, smoke and hub sparks from the slip of the wheels of `cars` (the ones the tyre voices hear), which moved over `drawnDt` sim s since the last frame.
   * `mirrored`, `stepped`: `SkidMarks.update`'s. `listening`: audio is on; at tier "off" the pass runs for the tyre voices alone, so with nobody listening that tier costs nothing here.
   */
  wheelFrame(simDt: number, cars: readonly DeformableCar[], drawnDt: number, mirrored: boolean, stepped: boolean, fxDensity: number, listening: boolean): void {
    if (this.tierNow === "off" && !listening) {
      this.marks.forget();
      return;
    }
    this.marks.update(cars, drawnDt, mirrored, stepped);
    if (this.tierNow === "off") return;
    this.emitSlipFx(cars.length, simDt, fxDensity);
    this.tyreSmoke.update(simDt);
  }

  /** The crash cam is on a cut (not just letterboxing in or out): it holds the camera this frame. */
  get cutting(): boolean {
    return this.crash.cutting;
  }

  /** The crash cam's window is open (`CrashCam.holding`): a thrown driver's ride-along waits for it. */
  get holding(): boolean {
    return this.crash.holding;
  }

  /** The crash cam's `direct`, its letterbox drawn by the post chain. */
  direct(camera: THREE.PerspectiveCamera, wallDt: number, allowed: boolean, hold: CrashHold | null = null, lens = true): boolean {
    const on = this.crash.direct(camera, wallDt, allowed, hold, lens);
    this.post.letterbox = this.crash.letterbox;
    return on;
  }

  /** Where the middle of `camera`'s view meets the ground, no further than `ahead` m or, from above, `SEEN_FROM_ABOVE` (level): a scratch, good until the next call. */
  groundSeen(camera: THREE.Camera, ahead = SEEN_AHEAD): THREE.Vector3 {
    const { position } = camera;
    camera.getWorldDirection(_seen);
    const level = hypot2(_seen.x, _seen.z);
    const over = Math.max(0, position.y - activeGround().heightAt(position.x, position.z));
    const far = _seen.y < 0 ? Math.min(Math.max(ahead, SEEN_FROM_ABOVE * over), (over * level) / -_seen.y) : ahead;
    const share = level > 0 ? far / level : 0;
    return _seen.set(position.x + _seen.x * share, 0, position.z + _seen.z * share);
  }

  /**
   * Stamp the mark map, its window round `markFocus` (what the shot watches: a camera far off still records the marks it films),
   * then draw the frame through the post chain (timed on the GPU where the browser has a timer).
   */
  render(scene: THREE.Scene, camera: THREE.Camera, wallDt: number, markFocus: THREE.Vector3): void {
    this.post.clean();
    this.gpu?.begin();
    this.marks.flush(this.renderer, wallDt, markFocus.x, markFocus.z, camera);
    lapPart(PART.marks);
    this.post.render(scene, camera, wallDt);
    // Only a frame the game moved on in has a pace (`update`): turning round a paused game smears nothing.
    this.post.pace = 0;
    this.gpu?.end();
  }

  /** GPU ms of the newest finished draw since the last call; -1 when none finished or the browser has no timer. */
  gpuMs(): number {
    return this.gpu ? this.gpu.take() : -1;
  }

  /** The context came back (`webglcontextrestored`): the timer's queries died with the old one. */
  contextRestored(): void {
    this.gpu = frameTimerFor(this.renderer, null);
  }

  dispose(): void {
    this.gpu?.dispose();
    this.ultra?.dispose();
    this.post.dispose();
    this.marks.dispose();
    this.tyreSmoke.dispose();
  }

  private kick(k: number): void {
    this.flash = Math.max(this.flash, 0.55 * k);
    this.punch = Math.max(this.punch, k);
    if (this.reduceMotion) return;
    const cam = this.view.camera;
    cam.fov += 7 * k;
    cam.updateProjectionMatrix();
  }

  private detectHits(cars: readonly DeformableCar[], followed: DeformableCar | null, driving: boolean, wallDt: number, simDt: number, velocityHits: boolean): void {
    const n = Math.min(cars.length, this.pvx.length);
    const eye = this.view.camera.position;
    for (let i = 0; i < n; i++) {
      const v = cars[i]!.velocity;
      const dv = hypot2(v.x - this.pvx[i]!, v.z - this.pvz[i]!) - TIRE_DV * simDt;
      this.pvx[i] = v.x;
      this.pvz[i] = v.z;
      this.hitCool[i] = Math.max(0, this.hitCool[i]! - wallDt);
      if (!this.havePrev || dv < HIT_DV || this.hitCool[i]! > 0) continue;
      const k = THREE.MathUtils.clamp((dv - HIT_DV) / (HIT_FULL - HIT_DV), 0, 1);
      const mine = cars[i] === followed;
      const at = cars[i]!.group.position;
      if (!mine && (followed || k < 0.5 || hypot2(at.x - eye.x, at.z - eye.z) > HIT_NEAR_M)) continue;
      this.hitCool[i] = 0.3;
      this.kick(mine ? 0.3 + 0.7 * k : 0.25 * k);
      if (mine && velocityHits) this.view.jolt(dv);
      if (mine && driving && k > 0.3) this.hitStop = HIT_STOP;
    }
    this.havePrev = true;
  }

  /** Smoke off every slipping tire, dust or snow powder behind every wheel fast enough to raise it (a car's rear pair, so it trails) and sparks off a scraping hub, over `dt` s of the effects' clock. The pool thins them all alike when they ask for more than it holds. */
  private emitSlipFx(nCars: number, dt: number, fxDensity: number): void {
    const w = this.marks.wheels;
    const slots = Math.min(nCars * 4, w.slip.length);
    for (let s = 0; s < slots; s++) {
      const slip = w.slip[s]!;
      const surface = w.surface[s]!;
      const powder = surface !== 255 && MATERIAL_SNOW.value > POWDER_SNOW;
      const pace = hypot2(w.vx[s]!, w.vz[s]!);
      const raised = powder ? POWDER_PACE : DUST_PACE;
      const rolled = s % 4 >= 2 && (powder || DUSTY[surface] === true) ? Math.min(1, Math.max(0, (pace - raised.from) / (raised.full - raised.from))) : 0;
      const strength = Math.max(rolled, slip < SMOKE_SLIP ? 0 : Math.min(1, slip * slip * 1.3));
      if (strength === 0) {
        this.smokeAcc[s] = 0;
        continue;
      }
      _v.set(w.px[s]!, w.py[s]! + 0.14, w.pz[s]!);
      if (!this.fx.witness.sees(_v, FX_REACH.smoke)) {
        this.smokeAcc[s] = 0;
        this.sparkAcc[s] = 0;
        continue;
      }
      const near = Math.min(1, PUFFS_WHOLE_WITHIN / Math.max(1, _v.distanceTo(this.view.camera.position)));
      const rate = (WHEEL_PUFFS.standing + WHEEL_PUFFS.perMetre * pace) * fxDensity * near;
      this.smokeAcc[s]! += rate * dt;
      if (this.smokeAcc[s]! >= 1) {
        const count = this.smokeAcc[s]! | 0;
        this.smokeAcc[s]! -= count;
        const dust = DUST[surface] ?? null;
        _side.set(w.vx[s]!, 0, w.vz[s]!);
        this.tyreSmoke.emitAt(_v, _side, count, powder ? WHEEL_PUFF.powder : dust !== null ? WHEEL_PUFF.dust : WHEEL_PUFF.tire, powder ? POWDER : dust, strength, count / rate);
      }
      if (!w.scrape[s]) continue;
      this.sparkAcc[s]! += dt * 70 * fxDensity;
      if (this.sparkAcc[s]! < 1) continue;
      const count = this.sparkAcc[s]! | 0;
      this.sparkAcc[s]! -= count;
      _side.set(w.vx[s]!, 0, w.vz[s]!).normalize();
      _v.y = w.py[s]! + 0.05;
      this.fx.sparks.poof(_v, _side, count, 0);
    }
  }
}
