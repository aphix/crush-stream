import * as THREE from "three";
import type { DeformableCar } from "../vehicle/car.ts";
import type { FigureStrike } from "../scenes/figure-strike.ts";
import type { ReelPeople } from "../present/grounds-art.ts";
import type { Ejection } from "../vehicle/ejection.ts";
import type { CarSurfaces } from "../vehicle/car-surfaces.ts";
import { beginImpact, CONTACT_HOLD, easeTimeScale, FUDGE_GAP, fudgeStrength, impactScale, laterImpact, phaseClock, PRE_IMPACT_LEAD, SLOMO_HOLD, stepPhase, THROW_HOLD, type CrashPhase, type PhaseClock } from "../match/phase.ts";
import { clipTitle, MAX_HITS, type HighlightClip, type Reel } from "../match/highlights.ts";
import type { RaceHud, SaveResult, ViewBox } from "../match/types.ts";
import { mulberry32 } from "../world/placements.ts";
import type { WeatherChoice } from "../world/openworld/weather.ts";
import { AFTERS, OPENERS, pickShot, RUN_INS, ShotCam, type Shot as PickedShot, type ShotKind } from "../present/shot-cam.ts";
import { CINE, type Sight } from "../present/spectate-cam.ts";
import { crashCamEnd, CUTS, hitAim, laterHits, type CrashCam, type CrashHold } from "../present/engine-cine.ts";
import { copyLater, footOf, noteLater, rereadSink, sourceOf } from "./reel-hit-foot.ts";
import type { HitSource } from "../present/hit-foot.ts";
import { overheadPose } from "../present/highlight-cam.ts";
import { ClipSim, NO_RIDE, type ReplayScene } from "./engine-replay.ts";
import { SPARK_MIN_IMPULSE, TIMELINE_HZ } from "./constants.ts";
import { NOW, STEP, type PodiumShow } from "./engine-podium.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";
import { smoothstep } from "../present/walker-math.ts";

/** Wall seconds of the far-overhead flight into each clip. */
export const FLIGHT_S = 3;
/** Solo view: wall seconds a clip's last frame holds before it plays again. */
const SOLO_HOLD = 1.5;
/** Clip s between two asks whether the car is still in the shot it is filmed in. */
const SHOT_CHECK = 0.5;
/**
 * A thrown driver's own eyes (`eyesTimeline`): the lens (deg, m), how high (m) it stays over the ground (its near plane's corners clear of it), and the rate the clip runs at.
 * It eases down over `lead` s, seen from his seat, to `launch` as he leaves it, holds that `held` s, rises to `air` and, `tumble` s after his launch, to `ground`;
 * from when he has lain still `lies` s it is 1 again. His look turns over from the road to where his head points in `turnOver` wall s;
 * a body that is not about `awaited` wall s after his launch (a worker answers some frames late) is not coming.
 */
const EYES = { fov: 82, near: 0.015, over: 0.09, turnOver: 1.5, awaited: 0.4, lead: 0.75, launch: 0.045, held: 0.16, air: 0.12, tumble: 2, ground: 0.25, lies: 0.4 } as const;
/** Each rise of the rate takes this long (clip s). */
const EYES_RISE = 0.34;
/**
 * What the replay may take of a frame: `ms`, and for `eased` wall s after a frame longer than `slow` s only `share` of it. Without that a PC that just misses 60 pictures
 * a second would miss every other one: a late frame asks for more steps, and more of them make the next one late too.
 */
const BUDGET = { ms: 10, slow: 0.02, eased: 1, share: 0.6 } as const;
/** A clip's timeline steps the phase clock at this fixed wall rate (`TIMELINE_HZ`): the same curve on every peer, whatever its frame rate. */
const TL_DT = 1 / TIMELINE_HZ;
/**
 * A peer that reaches a clip more than this far in (wall s: a late join, back from the solo view, a stalled tab)
 * hovers over it until the next flight rather than replaying seconds of it in one frame.
 */
const JOIN_LATE = 0.25;
/** A car–car hit in a replay throws sparks at most this often (wall s), as a race does. */
const SPARK_GAP = 0.16;
/**
 * The held crash cam keeps a cut whose eye sees the hit this long (wall s) past the cars meeting, the car in its sight or
 * not (`CrashHold.hit`): longer than its re-ask (`HOLD_CHECK`), so an ask just before the hit cannot hand the shot off on it.
 */
const HIT_KEEP = 0.3;
/** The held crash cam turns to a later impact of the window this long (wall s) before it lands: its aim takes about 0.75 s to settle (`HOLD_AIM`). */
const HIT_LEAD = 0.75;

/** A clip's wall timeline from the phase.ts slow-mo: per `TL_DT` the clip time, the time scale and the crash phase. */
type Timeline = {
  /** Wall seconds the clip plays. */
  wall: number;
  sim: Float64Array;
  scale: Float32Array;
  phase: CrashPhase[];
  /** Wall s the crash cam begins: `CUTS[0]` before `onset`, so its first cut lands as the slow-mo starts easing in (never before the clip). */
  impact: number;
  /** Wall s the slow-mo starts easing in, `PRE_IMPACT_LEAD` sim s before the recorded first impact. */
  onset: number;
  /** Wall s of the recorded first impact itself (the cars meet): the ease has reached the slow scale, the crash clock's `impact` phase starts, the flash and burst go off. */
  contact: number;
  /** Wall s from `impact` to the last slow-mo's hand-back to 1× (or to the clip's end, if it comes first): the crash cam's window covers every crash of the clip. */
  hold: number;
};

/**
 * The phase clock run at fixed wall steps over a `length` s clip: 1× to `PRE_IMPACT_LEAD` before the first impact, the
 * ease into the auto slow-mo (the live sandbox's `preImpact`), the slow-mo held over the cars meeting and every throw
 * (clip s, in order) that comes while it runs, then back to 1×. Each `later` hit (clip s, in order, after the first) is a crash
 * of its own (`laterImpact`): one while the slow-mo holds, or whose lead (`PRE_IMPACT_LEAD`) opens while it holds, holds it on; any other drops it again with the same lead and ease.
 */
export function clipTimeline(firstImpact: number, length: number, throws: readonly number[], later: readonly number[]): Timeline {
  const c = phaseClock();
  // The slow-mo holds until the cars meeting sets its hand-back.
  c.hold = Infinity;
  const sim: number[] = [];
  const scale: number[] = [];
  const phase: CrashPhase[] = [];
  let onset = Infinity;
  let contact = Infinity;
  let next = 0;
  let hit = 0;
  for (let t = 0; ; ) {
    const due = hit === 0 ? firstImpact : later[hit - 1];
    // A later hit whose lead has opened while a slow-mo runs is held on to: the slow-mo has no hand-back to ease up from and down again.
    if (due !== undefined && contact !== Infinity && t >= due - PRE_IMPACT_LEAD && (c.phase === "impact" || c.phase === "slowmo")) c.hold = Math.max(c.hold, c.wallSinceImpact + 2 * TL_DT);
    if (due !== undefined && t >= due - PRE_IMPACT_LEAD && (c.phase === "approach" || c.phase === "aftermath")) {
      c.phase = "approach";
      c.targetScale = impactScale(c);
      if (onset === Infinity) onset = sim.length * TL_DT;
    }
    if (contact === Infinity && t >= firstImpact) {
      beginImpact(c, true);
      contact = sim.length * TL_DT;
      c.hold = c.wallSinceImpact + CONTACT_HOLD;
      hit = 1;
    }
    for (; contact !== Infinity && hit <= later.length && later[hit - 1]! <= t; hit++) laterImpact(c, CONTACT_HOLD);
    // A throw before the cars meet is an earlier crash's; one while no slow-mo holds plays at 1×.
    for (; next < throws.length && throws[next]! <= t; next++) {
      if (contact !== Infinity && (c.phase === "impact" || c.phase === "slowmo")) c.hold = Math.max(c.hold, c.wallSinceImpact + THROW_HOLD);
    }
    sim.push(Math.min(t, length));
    scale.push(c.timeScale);
    phase.push(c.phase);
    if (t >= length) break;
    // tickInner's order: ease, step the sim at the eased scale, then the phase.
    easeTimeScale(c, TL_DT);
    t += TL_DT * c.timeScale;
    stepPhase(c, TL_DT);
  }
  let back = phase.length;
  while (back > 0 && phase[back - 1] === "aftermath") back--;
  const impact = Math.max(0, onset - CUTS[0]);
  const hold = Math.min(back, sim.length - 1) * TL_DT - impact;
  return { wall: (sim.length - 1) * TL_DT, sim: Float64Array.from(sim), scale: Float32Array.from(scale), phase, impact, onset, contact, hold };
}

/** 0 until clip time `from`, 1 once `span` s later, eased. */
const ramp = (from: number, span: number, t: number): number => smoothstep((t - from) / span);

/** The rate a clip runs at, at clip time `t`, for the driver thrown at `at` who lies still from `rest` on (`EYES`). */
function eyesRate(t: number, at: number, rest: number): number {
  if (t >= rest) return 1;
  if (t < at) return 1 + (EYES.launch - 1) * ramp(at - EYES.lead, EYES.lead, t);
  const flies = ramp(at + EYES.held, EYES_RISE, t);
  const tumbles = ramp(at + EYES.tumble, EYES_RISE, t);
  return EYES.launch + (EYES.air - EYES.launch) * flies + (EYES.ground - EYES.air) * tumbles;
}

/** The timeline of a `length` s clip seen through the eyes of the driver thrown at `at` (`eyesRate`): no crash cam. */
function eyesTimeline(firstImpact: number, length: number, at: number, rest: number): Timeline {
  const sim: number[] = [];
  const scale: number[] = [];
  const phase: CrashPhase[] = [];
  let contact = Infinity;
  for (let t = 0; ; t += TL_DT * scale[scale.length - 1]!) {
    if (contact === Infinity && t >= firstImpact) contact = sim.length * TL_DT;
    sim.push(Math.min(t, length));
    scale.push(eyesRate(t, at, rest));
    phase.push(t < at - EYES.lead ? "approach" : t < rest ? "slowmo" : "aftermath");
    if (t >= length) break;
  }
  return { wall: (sim.length - 1) * TL_DT, sim: Float64Array.from(sim), scale: Float32Array.from(scale), phase, impact: Infinity, onset: contact, contact, hold: 0 };
}

/** Clip time at wall `w` s into the timeline. */
export function simAt(tl: Timeline, w: number): number {
  const k = Math.max(0, w) / TL_DT;
  const i = Math.min(Math.floor(k), tl.sim.length - 1);
  const j = Math.min(i + 1, tl.sim.length - 1);
  return tl.sim[i]! + (tl.sim[j]! - tl.sim[i]!) * Math.min(1, k - i);
}

/** Wall seconds into the timeline at which the clip reaches clip time `t` (the first step that does; the timeline's end when none does). */
function wallAt(tl: Timeline, t: number): number {
  let lo = 0;
  let hi = tl.sim.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tl.sim[mid]! >= t) hi = mid;
    else lo = mid + 1;
  }
  return lo * TL_DT;
}

/** Clip time at which the replay starts showing a hit recorded at `t`: the start of the recorded step that ended on it (`ReplaySim.advanceTo` runs whole steps and `present` draws the cars between a step's ends). */
function shownFrom(clip: HighlightClip, t: number): number {
  let start = 0;
  let end = 0;
  for (let i = 0; i < clip.h.length && end < t - 1e-9; i++) {
    start = end;
    end += clip.h[i]!;
  }
  return start;
}

/** A camera from clip time `at`: a picked shot (`present/shot-cam.ts`, the director the Auto spectator cam shares); `hit`: the cars meet while it is on. */
type Shot = PickedShot & { at: number; hit: boolean };

/**
 * A clip's shots, picked from the reel's seed (docs/HIGHLIGHTS.md "Cameras"): an opener, a run-in about a second before
 * the hit (the crash cam takes the hit and every later one), and the aftermath once the crash cam hands back. Same seed, same shots.
 */
function shotsFor(clip: HighlightClip, tl: Timeline, rand: () => number): Shot[] {
  const shots: Shot[] = [];
  const add = (at: number, kinds: readonly ShotKind[]): void => {
    shots.push({ at, hit: false, ...pickShot(kinds, shots[shots.length - 1]?.kind, rand) });
  };
  add(0, OPENERS);
  const runIn = clip.firstImpact - 1 - rand() * 0.8;
  if (runIn > 0.8) add(runIn, RUN_INS);
  shots[shots.length - 1]!.hit = true;
  const after = simAt(tl, tl.impact + crashCamEnd(tl.hold));
  if (after < tl.sim[tl.sim.length - 1]!) add(after, AFTERS);
  return shots;
}

/** A framed subject keeps this share of the view's width (height) from a panel's edge, as from the view's own edges. */
const COVER_MARGIN = 0.1;

/**
 * `camera`'s lens over the canvas box `view` with the boxes `covers` of the panels open over it. Of the strips of the
 * canvas clear of every panel whose edges are the canvas's and the panels', it takes the one with the most room for a
 * subject kept `COVER_MARGIN` from every edge (then the largest), and frames that room as a bare canvas's inner
 * `1 - 2 * COVER_MARGIN`: the screen is the room grown about its middle (its aspect, the projection centre there) and the
 * rest of the canvas shows what lies past the screen's edges. The reel's cameras keep their subject inside that inner share
 * of their screen, so it plays in the part of the view the panels leave free, clear of them as of the canvas's edges.
 */
export function coverLens(camera: THREE.PerspectiveCamera, view: ViewBox, covers: readonly ViewBox[]): void {
  const w = Math.max(1, view.right - view.left);
  const h = Math.max(1, view.bottom - view.top);
  const clamp = THREE.MathUtils.clamp;
  const boxes = covers
    .map((c) => ({ l: clamp(c.left - view.left, 0, w), r: clamp(c.right - view.left, 0, w), t: clamp(c.top - view.top, 0, h), b: clamp(c.bottom - view.top, 0, h) }))
    .filter((c) => c.r > c.l && c.b > c.t);
  const xs = [0, w, ...boxes.flatMap((c) => [c.l, c.r])];
  const ys = [0, h, ...boxes.flatMap((c) => [c.t, c.b])];
  const mx = COVER_MARGIN * w;
  const my = COVER_MARGIN * h;
  let room = -1;
  let area = -1;
  let [x, y, fw, fh] = [0, 0, w, h];
  for (const x0 of xs) {
    for (const x1 of xs) {
      if (x1 <= x0) continue;
      for (const y0 of ys) {
        for (const y1 of ys) {
          if (y1 <= y0 || boxes.some((c) => c.l < x1 && c.r > x0 && c.t < y1 && c.b > y0)) continue;
          const r = Math.max(0, x1 - x0 - 2 * mx) * Math.max(0, y1 - y0 - 2 * my);
          const a = (x1 - x0) * (y1 - y0);
          if (r < room || (r === room && a <= area)) continue;
          [room, area, x, y, fw, fh] = [r, a, x0, y0, x1 - x0, y1 - y0];
        }
      }
    }
  }
  if (fw >= w && fh >= h) {
    camera.aspect = w / h;
    camera.clearViewOffset();
    return;
  }
  // The room (a strip too thin for one: the strip itself), grown about the strip's middle.
  const grow = 1 / (1 - 2 * COVER_MARGIN);
  const sw = fw > 2 * mx ? (fw - 2 * mx) * grow : fw;
  const sh = fh > 2 * my ? (fh - 2 * my) * grow : fh;
  camera.aspect = sw / sh;
  camera.setViewOffset(sw, sh, sw / 2 - (x + fw / 2), sh / 2 - (y + fh / 2), w, h);
}

/** What the reel needs from the engine. */
export type ReelHost = {
  /** The cars a clip replays on, in its `cars` order. */
  carsOf(clip: HighlightClip): DeformableCar[];
  live(): readonly DeformableCar[];
  scene: ReplayScene;
  /** Every knocked prop back on its spot before a clip plays. */
  resetProps(): void;
  /** Empties the scene (`CrashEngine.clearLocal`): torn parts, loose wheels, dummies, fx and downed poles that the race or an earlier clip left. */
  clear(): void;
  /** The course's solids with every visible car but `focus` (the cinematic eye's sight lines). */
  sight(focus: DeformableCar): Sight;
  /** The course's own solids, no car in them: what a sight line to a moment to come is checked against. */
  still(): Sight;
  /** The engine's crash clock: the reel mirrors its slow-mo into it (letterbox, HUD). */
  clock: PhaseClock;
  /** A clip's crash cam begins (`CUTS[0]` before the slow-mo eases in): its letterbox, then its cut at the hit's point. `source`: what the point's height records (`HitSource`). */
  crash(contact: THREE.Vector3, normal: THREE.Vector3, source: Readonly<HitSource>): void;
  /** A clip's first impact, the cars meet: the kick, flash and burst. */
  impact(contact: THREE.Vector3, normal: THREE.Vector3, closing: number): void;
  /** The clip's first impact is still ahead, the slow-mo easing in: sparks and dust on its point, `strength` (0..1, `fudgeStrength`: by its cars' drawn bodies) of a full burst (at most every `FUDGE_GAP` wall s until the cars meet, none while they are not near). */
  fudge(contact: THREE.Vector3, normal: THREE.Vector3, strength: number): void;
  /** A replay's car–car hit: sparks. */
  hit(contact: THREE.Vector3, normal: THREE.Vector3, impulse: number): void;
  /** A driver in the clip was thrown out (`ClipSim.take`, `e.car` the engine slot): his dummy flies, from the recording's numbers; `ride`: he was thrown in the clip's own crash, so the camera follows his flight (only such a driver is ever framed by the ride); `kept`: the clip is seen through his eyes, so no later throw takes his body. */
  eject(e: Ejection, ride: boolean, kept: boolean): void;
  /** The course's VIP rode in car `car` (the engine slot) and is thrown with its driver, who was just thrown (`eject`): beside him, as the live race threw him, after every driver of the step. */
  passenger(car: number): void;
  /** A car in the clip ran down a figure (`ClipSim.takeStrikes`, `s.car` the engine slot): he is thrown again from the recording's numbers. */
  strike(s: FigureStrike): void;
  /** The thrown drivers' ride-along places `camera` on them this frame (`subject`: the clip's focus car); false when no ride is on. */
  ride(camera: THREE.PerspectiveCamera, wallDt: number, subject: DeformableCar): boolean;
  /** The eyes of car `car`'s driver (the engine slot) as he sits at its wheel, into `at` and `turn` (a camera's). */
  wheelEyes(car: number, at: THREE.Vector3, turn: THREE.Quaternion): void;
  /** The eyes of the driver thrown with `kept` (`eject`) as his head is drawn now, into `at` and `turn` (a camera's): how long (s) he has lain still, -1 while he is not about. */
  eyes(at: THREE.Vector3, turn: THREE.Quaternion): number;
};

/** A clip ready to play. `id` names it for as long as the director holds it (every loop of a reel, and its solo view, are the same id); `from` is how it came (the results reel, a saved highlight). */
type Prepared = { id: number; from: "reel" | "saved"; clip: HighlightClip; sim: ClipSim; tl: Timeline; shots: Shot[]; thrownAt: readonly number[] };
/**
 * `passes`: how many times the clip plays before the view ends by itself (Infinity: until `back`); `back` hears whether it ended that way. `outside`: the timeline of the clip's own shots;
 * `eyes`: the ejection (`clip.ejections`) whose driver's eyes it is seen through, -1 for those shots; `rest`: the clip time from which he lies still, Infinity until he has.
 */
type Solo = Prepared & { startAt: number; frameAt: number; back: (ended: boolean) => void; passes: number; outside: Timeline; eyes: number; rest: number };

/** The longest frame (s) a clip watched alone runs on by: the wrecks and their shaders load on its first ones, and its first hit would be over unseen. */
const SOLO_FRAME_MAX = 0.1;

const NO_CARS: readonly DeformableCar[] = [];
const _c = new THREE.Vector3();
const _n = new THREE.Vector3();
const _turn = new THREE.Quaternion();

/**
 * The results reel (docs/HIGHLIGHTS.md): from `startAt` (this browser's `performance.now()` seconds) it loops
 * [overhead flight → clip] over the reel's clips. Wall time decides everything (the clip, its clip time through the
 * slow-mo timeline, the shot), so peers that share the reel and its start show the same frames at the same moment.
 * While it plays the engine's own sim is paused; the reel hides every car but the clip's and gives them back after.
 */
export class ReelDirector {
  /** A reel or solo clip drew this frame (`frame` returned non-null). */
  playing = false;
  /** Replay stepping per frame (ms, `BUDGET`); a frame behind its target catches up over the next ones (tests: Infinity). */
  stepBudgetMs: number = BUDGET.ms;
  /** When (s) the last frame was, and the last one that came slowly (`BUDGET`). */
  private lastFrame = -Infinity;
  private slowFrame = -Infinity;
  private readonly host: ReelHost;
  private clips: Prepared[] = [];
  private startAt = Infinity;
  private loopWall = 0;
  private solo: Solo | null = null;
  /** The podium that has the screen (docs/PODIUM.md), over a reel that keeps its clock; null when none does. */
  private podium: PodiumShow | null = null;
  /** Each reel clip's last Save result (the HUD shows it). */
  private readonly saved = new Map<number, SaveResult>();
  /** The clip being replayed, and which pass of it (a new pass restarts it). */
  private cur: Prepared | null = null;
  private pass = -1;
  private shot = -1;
  /** The clip time the shot on screen was last asked whether it shows the car (`SHOT_CHECK`). */
  private askedAt = 0;
  /** The camera's near plane before a driver's eyes took it, null while none have. */
  private near: number | null = null;
  /** Wall s into the clip's timeline the last frame was drawn at (`run`): the ride-along waits for the crash cam's window to end. */
  private wall = 0;
  /** The crash cam has begun / the cars have met (the flash and burst have gone off) on this pass of the clip. */
  private began = false;
  private met = false;
  /** Wall s into the clip's timeline of the last fudge before its first impact. */
  private fudgedAt = -Infinity;
  /** The clip time (s) the replay was last drawn at: what the ragdolls, debris and FX advance by, not the steps the replay ran to get there. */
  private presentedAt = 0;
  private sparkAt = -Infinity;
  /** The step of the replay whose contact has been offered to the sparks (`run`): a step's contact is thrown once, not again for as long as the replay stands on it. */
  private hitStep = -1;
  /** The reel hovers over a clip it reached late (`JOIN_LATE`), set up at its opening and not playing. */
  private hovering = false;
  /** Reel clip on screen, −1 in a flight. */
  private showing = -1;
  /** The last clip id handed out (`prepare`). */
  private serial = 0;
  private flying = false;
  private readonly flight = { ax: 0, az: 0, bx: 0, bz: 0, u: 0 };
  private readonly shotCam = new ShotCam();
  /** What the held crash cam asks about the clip's focus car (`crashHold`). */
  private readonly hold: CrashHold = { target: new THREE.Vector3(), sight: () => this.host.sight(this.focus()!), hit: 0, later: laterHits(2 * MAX_HITS), refresh: (later) => this.refreshSink(later) };
  /** Every live car's visibility when the reel took them. */
  private shown: boolean[] | null = null;
  /** What `people` hands out, written in place each frame. */
  private readonly reelPeople: ReelPeople = { squad: null, vip: NO_RIDE };

  constructor(host: ReelHost) {
    this.host = host;
  }

  /** A results reel is set (it may not have started yet); a saved clip's solo view alone is not one. */
  get hasReel(): boolean {
    return this.clips.length > 0;
  }

  /** The driver-look seed of the clip on screen (`driverLook`), null while no clip plays: its drivers look as they did in the race. */
  get look(): number | null {
    return this.playing ? (this.cur?.clip.look ?? null) : null;
  }

  /** The weather of the clip that plays, null while none does. */
  get weather(): WeatherChoice | null {
    return this.playing ? (this.cur?.clip.weather ?? null) : null;
  }

  /** What the grounds draw while a reel plays, undefined while none does: the guard squad of the clip on screen (`ClipSim.squad`, null while no clip is on or it carries none) and the car its VIP rides in (`ClipSim.vipRide`), not the race's own squad and VIP. */
  get people(): ReelPeople | undefined {
    if (!this.playing) return undefined;
    this.reelPeople.squad = this.cur?.sim.squad ?? null;
    this.reelPeople.vip = this.cur?.sim.vipRide ?? NO_RIDE;
    return this.reelPeople;
  }

  /** The cars' tops of the clip on screen's replay world (`World.surfaces`), null while no clip plays. */
  get surfaces(): CarSurfaces | null {
    return this.playing ? (this.cur?.sim.world.surfaces ?? null) : null;
  }

  /** Play `reel` from `startAt` on, looping, replacing any reel. */
  play(reel: Reel, startAt: number): void {
    this.stop();
    if (reel.clips.length === 0) return;
    this.clips = reel.clips.map((clip, i) => this.prepare(clip, mulberry32(reel.seed ^ Math.imul(i + 1, 0x9e3779b9)), "reel"));
    this.loopWall = this.clips.reduce((a, p) => a + FLIGHT_S + p.tl.wall, 0);
    this.startAt = startAt;
  }

  /** The reel's clip `i` alone (solo view), from `now`; the reel resumes at its next flight after `back`. */
  view(i: number, now: number): void {
    const p = this.clips[i];
    if (p) this.soloOf(p, now, () => {}, Infinity);
  }

  /** A saved clip alone from `now`, `passes` times over (Infinity: until `back`); `back` gives the field back when the solo view ends, and hears whether it ran its passes out (false: left early). */
  viewSaved(clip: HighlightClip, now: number, back: (ended: boolean) => void, passes = Infinity): void {
    this.soloOf(this.prepare(clip, mulberry32(Math.floor(clip.score * 1000)), "saved"), now, back, passes);
  }

  /**
   * The clip watched alone is seen through the eyes of its first thrown driver, of the next one, and after the last from outside again. It goes on from where it is,
   * or starts over if it is past what he is to be seen in.
   */
  nextEyes(): void {
    const s = this.solo;
    if (s === null || s.thrownAt.length === 0) return;
    s.eyes = s.eyes + 1 < s.thrownAt.length ? s.eyes + 1 : -1;
    s.rest = Infinity;
    const isOn = this.cur === s;
    if (!isOn) this.pass = 0;
    // The replay runs up to a step ahead of the picture: a driver it has thrown by then was thrown unmarked (`kept`).
    const isOver = !isOn || (s.eyes >= 0 && (this.began || s.sim.time >= s.thrownAt[s.eyes]!));
    this.retime(s, isOver ? 0 : this.presentedAt);
    if (isOver) {
      this.cur = null;
      return;
    }
    // Outside again in the middle of the crash: its cam and its burst are over.
    this.began ||= this.wall >= s.tl.impact;
    this.met ||= this.wall >= s.tl.contact;
  }

  /** Solo clip `s` runs on from clip time `t` in its present pass, on the timeline of whose eyes it is seen through. */
  private retime(s: Solo, t: number): void {
    s.tl = s.eyes < 0 ? s.outside : eyesTimeline(s.clip.firstImpact, s.sim.length, s.thrownAt[s.eyes]!, s.rest);
    this.wall = wallAt(s.tl, t);
    s.startAt = s.frameAt - Math.max(0, this.pass) * (s.tl.wall + SOLO_HOLD) - this.wall;
  }

  /** Leave the solo view early (to the reel, or nothing). */
  back(): void {
    this.leave(false);
  }

  private leave(ended: boolean): void {
    const s = this.solo;
    if (!s) return;
    this.solo = null;
    this.cur = null;
    if (this.clips.length === 0) this.stop();
    s.back(ended);
  }

  /** A podium takes the screen: the field is hidden (the reel, if one runs, goes on counting its time), the show owns the camera and the cars. */
  showPodium(show: PodiumShow): void {
    this.shown ??= this.host.live().map((c) => c.group.visible);
    for (const c of this.host.live()) c.group.visible = false;
    this.podium = show;
    this.cur = null;
    this.pass = -1;
    this.showing = -1;
  }

  /** The podium is down: a reel that runs sets its clip up again at its next flight; with none running, the field is given back as it was. */
  endPodium(): void {
    if (!this.podium) return;
    this.podium = null;
    this.playing = false;
    this.cur = null;
    this.pass = -1;
    const reeling = this.solo !== null || (this.clips.length > 0 && performance.now() / 1000 >= this.startAt);
    if (!reeling) this.giveBack();
  }

  /** Reel clip `i`'s Save came back `res` (the HUD marks it saved, or says why not). */
  markSaved(i: number, res: SaveResult): void {
    this.saved.set(i, res);
  }

  clip(i: number): HighlightClip | null {
    return this.clips[i]?.clip ?? null;
  }

  /** The clip with `id`, as the director holds it now (the solo clip, or a reel clip); null once it is gone (another reel replaced it, or its view ended). */
  clipById(id: number): Pick<Prepared, "clip" | "from"> | null {
    if (this.solo?.id === id) return this.solo;
    return this.clips.find((p) => p.id === id) ?? null;
  }

  /** Stop: the cars' visibility and the crash clock as they were. */
  stop(): void {
    const s = this.solo;
    this.solo = null;
    this.podium = null;
    this.clips = [];
    this.saved.clear();
    this.startAt = Infinity;
    this.cur = null;
    this.hovering = false;
    this.showing = -1;
    this.playing = false;
    this.giveBack();
    const c = this.host.clock;
    c.phase = "approach";
    c.timeScale = 1;
    c.targetScale = 1;
    c.wallSinceImpact = 0;
    c.hold = SLOMO_HOLD;
    s?.back(false);
  }

  /** The cars' visibility as the reel or the podium took them, and what the clips left (torn parts, dummies, sparks) swept out: it must not reach the race or setup the player returns to. */
  private giveBack(): void {
    const shown = this.shown;
    this.shown = null;
    if (!shown) return;
    const live = this.host.live();
    for (let i = 0; i < live.length && i < shown.length; i++) live[i]!.group.visible = shown[i]!;
    this.host.clear();
  }

  /**
   * Once per rendered frame at `now` (s): runs the reel's replay to where wall time puts it and mirrors its slow-mo into
   * the crash clock. The sim seconds it advanced (the frame's sim dt), or null when no reel plays (the engine simulates).
   */
  frame(now: number): number | null {
    if (now - this.lastFrame > BUDGET.slow) this.slowFrame = now;
    this.lastFrame = now;
    if (this.podium) {
      this.playing = true;
      this.podium.time[NOW] = now;
      this.podium.frame();
      return this.podium.time[STEP]!;
    }
    const solo = this.solo;
    const live = solo !== null || (this.clips.length > 0 && now >= this.startAt);
    this.playing = live;
    if (!live) return null;
    this.shown ??= this.host.live().map((c) => c.group.visible);
    if (solo) {
      const lap = solo.tl.wall + SOLO_HOLD;
      solo.startAt += Math.max(0, now - solo.frameAt - SOLO_FRAME_MAX);
      solo.frameAt = now;
      // A frame's timestamp can precede the click that set `startAt`: a negative t would run pass −1 to its end (its hit).
      const t = Math.max(0, now - solo.startAt);
      const pass = Math.floor(t / lap);
      if (pass >= solo.passes) {
        this.leave(true);
        return this.frame(now);
      }
      this.showing = -1;
      if (this.cur !== solo || this.pass !== pass) {
        this.setup(solo, pass);
        if (solo.rest < Infinity) {
          // He lay still, or did not come, in the pass before: this one looks for him anew.
          solo.rest = Infinity;
          this.retime(solo, 0);
          return this.run(solo, 0);
        }
      }
      const asked = Math.min(t - pass * lap, solo.tl.wall);
      const shown = this.run(solo, asked);
      // A replay slower than its clock is waited for.
      if (this.wall < asked) solo.startAt += t - pass * lap - this.wall;
      return shown;
    }
    const elapsed = now - this.startAt;
    const loop = Math.floor(elapsed / this.loopWall);
    let t = elapsed - loop * this.loopWall;
    const n = this.clips.length;
    for (let i = 0; i < n; i++) {
      const p = this.clips[i]!;
      const pass = loop * n + i;
      if (t < FLIGHT_S) {
        const from = this.clips[(i + n - 1) % n]!.clip;
        this.fly(from, p.clip, t / FLIGHT_S);
        if (this.cur !== p || this.pass !== pass) this.setup(p, pass);
        this.showing = -1;
        return 0;
      }
      t -= FLIGHT_S;
      if (t < p.tl.wall) {
        if (this.cur !== p || this.pass !== pass) {
          if (t > JOIN_LATE) {
            // Hovering shows the clip's opening, set up once: the clip or view played before (its sparks, debris, dummies and wrecks) is gone, and nothing stale hangs frozen over the point (the FX advance by the frame's sim time, which a hover has none of).
            if (!this.hovering) {
              this.setup(p, -1);
              this.hovering = true;
            }
            this.fly(p.clip, p.clip, 1);
            this.showing = -1;
            return 0;
          }
          this.setup(p, pass);
        }
        this.showing = i;
        return this.run(p, t);
      }
      t -= p.tl.wall;
    }
    return 0;
  }

  /**
   * The reel's camera this frame: the crash cam while its window is open (its cuts, each later impact of the window as it
   * comes), then the subject's thrown driver's ride-along (it waits for the crash shots, owner 2026-10-10), then the clip's
   * shot or the flight.
   */
  aim(camera: THREE.PerspectiveCamera, wallDt: number, crash: Pick<CrashCam, "direct" | "holding">): void {
    if (this.podium) {
      this.giveLens(camera);
      this.podium.aim(camera);
      return;
    }
    if (this.seeAsThrown(camera)) return;
    this.giveLens(camera);
    if (crash.direct(camera, wallDt, true, this.crashHold())) return;
    const subject = this.focus();
    if (crash.holding || subject === null || this.wall < this.cur!.tl.impact + crashCamEnd(this.cur!.tl.hold) || !this.host.ride(camera, wallDt, subject)) this.camera(camera);
  }

  /** `camera` is the eyes of the driver the clip is seen through, from his last moment at the wheel until he lies still or is gone, never under the ground; false while it is not. */
  private seeAsThrown(camera: THREE.PerspectiveCamera): boolean {
    const s = this.solo;
    if (s === null || s.eyes < 0 || this.cur !== s) return false;
    const launch = s.thrownAt[s.eyes]!;
    if (this.presentedAt < launch - EYES.lead || this.presentedAt >= s.rest) return false;
    const car = s.clip.cars[s.clip.ejections[s.eyes]!.e.car]!.slot;
    this.host.wheelEyes(car, camera.position, camera.quaternion);
    const since = this.wall - wallAt(s.tl, launch);
    const still = this.presentedAt < launch ? -1 : this.host.eyes(camera.position, _turn);
    if (still >= 0) camera.quaternion.slerp(_turn, smoothstep(since / EYES.turnOver));
    // Until a worker answers that he is out, he looks from his seat.
    const isGone = still < 0 && since > EYES.awaited;
    if (isGone || still >= EYES.lies) {
      s.rest = this.presentedAt;
      this.retime(s, s.rest);
    }
    if (isGone) return false;
    const { position } = camera;
    const floor = activeGround().heightAt(position.x, position.z, position.y + 0.6);
    if (floor !== NO_FLOOR) position.y = Math.max(position.y, floor + EYES.over);
    this.near ??= camera.near;
    camera.near = EYES.near;
    camera.fov = EYES.fov;
    camera.updateProjectionMatrix();
    return true;
  }

  /** `camera`'s near plane as it was before a driver's eyes took it. */
  giveLens(camera: THREE.PerspectiveCamera): void {
    if (this.near === null) return;
    camera.near = this.near;
    this.near = null;
    camera.updateProjectionMatrix();
  }

  /** The reel's camera when the crash cam does not hold it: the flight, or the clip's current shot; the chase once a car is at the shot's lens or its car is out of it. */
  camera(cam: THREE.PerspectiveCamera): void {
    if (this.flying) {
      const f = this.flight;
      overheadPose(cam, f.ax, f.az, f.bx, f.bz, f.u);
      return;
    }
    const p = this.cur;
    if (!p) return;
    const car = p.sim.cars[p.sim.subject]!;
    this.shotCam.dropInMetal(car);
    if (this.presentedAt - this.askedAt >= SHOT_CHECK) {
      this.askedAt = this.presentedAt;
      if (this.shotCam.usable(this.host.sight(car), car) === "blocked") this.shotCam.found = false;
    }
    this.shotCam.pose(cam, car, p.shots[Math.max(0, this.shot)]!, p.sim.heading);
  }

  /** The car the shot follows (the sun's shadow box goes with it): the clip's subject (`ClipSim.subject`); null in a flight. */
  focus(): DeformableCar | null {
    if (this.podium) return this.podium.focus();
    const p = this.cur;
    return p && !this.flying ? p.sim.cars[p.sim.subject]! : null;
  }

  /** The cars of the clip being played (the lamp pool lights them for real); none when no clip is. */
  cars(): readonly DeformableCar[] {
    if (this.podium) return this.podium.cars();
    return this.cur ? this.cur.sim.cars : NO_CARS;
  }

  /** The crash cam's view of the clip: its focus car's aim point, the scene's solids, and until when its hit is to come; null in a flight. */
  crashHold(): CrashHold | null {
    const car = this.focus();
    if (!car) return null;
    const p = car.group.position;
    this.hold.target.set(p.x, p.y + CINE.aimUp, p.z);
    const tl = this.cur!.tl;
    this.hold.hit = tl.contact - tl.impact + HIT_KEEP;
    return this.hold;
  }

  hud(): Pick<RaceHud, "reel" | "solo" | "eyes" | "shown"> {
    return {
      reel:
        this.clips.length > 0
          ? {
              clips: this.clips.map((p, i) => ({ title: clipTitle(p.clip), score: p.clip.score, cars: p.clip.cars.length, thrown: p.thrownAt.length, saved: this.saved.get(i) ?? null })),
              playing: this.showing,
            }
          : null,
      solo: this.solo ? clipTitle(this.solo.clip) : null,
      eyes: this.solo && this.solo.thrownAt.length > 0 ? { at: this.solo.eyes + 1, of: this.solo.thrownAt.length } : null,
      shown: this.solo ? this.solo.id : this.showing >= 0 ? (this.clips[this.showing]?.id ?? null) : null,
    };
  }

  private prepare(clip: HighlightClip, rand: () => number, from: Prepared["from"]): Prepared {
    const sim = new ClipSim(clip, this.host.carsOf(clip), this.host.scene);
    // The clip's own throws (its scope's, `ClipEjection.own`), each at the end of its step, where `ClipSim.take` hands it over.
    const ends = clip.ejections.map((x) => {
      let at = 0;
      for (let s = 0; s <= x.step; s++) at += clip.h[s]!;
      return at;
    });
    const throws = ends.filter((_, i) => clip.ejections[i]!.own);
    const later = clip.hits.filter((h) => h.t > clip.firstImpact).map((h) => h.t);
    const tl = clipTimeline(clip.firstImpact, sim.length, throws, later);
    return { id: ++this.serial, from, clip, sim, tl, shots: shotsFor(clip, tl, rand), thrownAt: ends };
  }

  private soloOf(p: Prepared, now: number, back: (ended: boolean) => void, passes: number): void {
    this.solo = { ...p, startAt: now, frameAt: now, back, passes, outside: p.tl, eyes: -1, rest: Infinity };
    this.cur = null;
  }

  private fly(a: HighlightClip, b: HighlightClip, u: number): void {
    this.flying = true;
    const f = this.flight;
    f.ax = a.x;
    f.az = a.z;
    f.bx = b.x;
    f.bz = b.z;
    f.u = u;
  }

  /** Clip `p`'s cars respawned at its start, every other car hidden. */
  private setup(p: Prepared, pass: number): void {
    this.cur = p;
    this.pass = pass;
    this.shot = -1;
    this.began = false;
    this.met = false;
    this.fudgedAt = -Infinity;
    this.hitStep = -1;
    this.hovering = false;
    this.host.resetProps();
    // The race's leftovers, torn parts of the cars hidden next and any dummy included, stay out of the clip; the clip's cars respawn after.
    this.host.clear();
    for (const c of this.host.live()) c.group.visible = false;
    p.sim.restart();
    this.presentedAt = 0;
  }

  /** Clip `p` at wall `w` s into its timeline, or as far as its replay gets this frame (`wall`): the flash and burst are those of the moment shown, never ahead of its hit. Returns the clip s shown since the last frame. */
  private run(p: Prepared, w: number): number {
    this.flying = false;
    const { tl, sim } = p;
    const target = simAt(tl, w);
    const shown = this.show(p, target);
    const isLate = !sim.done && sim.time < target - 1e-9;
    this.wall = isLate ? Math.max(0, Math.min(w, wallAt(tl, sim.time) - TL_DT)) : w;
    this.beats(p, this.wall);
    return shown;
  }

  /** The crash cam, flash, burst, dust and slow-mo of clip `p` at wall `w` s into its timeline. */
  private beats(p: Prepared, w: number): void {
    const { tl, sim } = p;
    const k = Math.min(Math.floor(w / TL_DT), tl.phase.length - 1);
    const c = this.host.clock;
    // The crash cam's cuts follow the clip's hold (`crashCamEnd`) from its start on.
    c.hold = tl.hold;
    if (!this.began && w >= tl.impact) {
      this.began = true;
      this.lookahead(p);
      this.firstHit(p);
      this.host.crash(_c, _n, sourceOf(this.host.still(), p.sim.cars[p.clip.firstA], p.clip.firstB < 0));
    }
    if (!this.met && w >= tl.contact) {
      this.met = true;
      this.firstHit(p);
      this.host.impact(_c, _n, p.clip.peakKph / 3.6);
    }
    // The host's flash and burst (`beginCinematic`) restarted its clock: the timeline's own state goes in after it.
    c.phase = tl.phase[k]!;
    c.timeScale = tl.scale[k]!;
    c.targetScale = c.timeScale;
    c.wallSinceImpact = w >= tl.contact ? w - tl.contact : 0;
    if (w >= tl.onset && w < tl.contact && w - this.fudgedAt >= FUDGE_GAP) {
      const { clip } = p;
      const strength = fudgeStrength(clip.x, clip.z, sim.cars[clip.firstA]!, clip.firstB >= 0 ? sim.cars[clip.firstB]! : null);
      if (strength > 0) {
        this.fudgedAt = w;
        this.firstHit(p);
        this.host.fudge(_c.setY(_c.y + 0.4), _n, strength);
      }
    }
  }

  /** Clip `p`'s replay run to clip time `target`, or as far as the frame's budget goes, and drawn there. */
  private show(p: Prepared, target: number): number {
    const { sim, shots } = p;
    const share = this.lastFrame - this.slowFrame < BUDGET.eased ? BUDGET.share : 1;
    const deadline = performance.now() + this.stepBudgetMs * share;
    // Each shot is framed from the car as drawn at the shot's own clip time: every peer picks the same.
    while (this.shot + 1 < shots.length && shots[this.shot + 1]!.at <= target) {
      const next = shots[this.shot + 1]!;
      this.advance(sim, next.at, deadline);
      this.launch(p);
      if (!sim.done && sim.time < next.at - 1e-9) return 0;
      sim.present(next.at);
      this.shot++;
      this.frameShot(p, next);
    }
    this.advance(sim, target, deadline);
    this.launch(p);
    sim.present(target);
    const shownTo = Math.min(target, sim.time);
    // A seek back (the replay restarts from a keyframe) shows no time passing; the next frame counts from there.
    const shown = shownTo >= this.presentedAt ? shownTo - this.presentedAt : 0;
    this.presentedAt = shownTo;
    const hit = sim.world.strongest;
    // The last step's hardest contact is the step's own: thrown once when a step has run since the last look, not again every `SPARK_GAP` while the replay stands on it (slow-mo between steps, the hold after the clip's last).
    const stepped = sim.step !== this.hitStep;
    this.hitStep = sim.step;
    if (stepped && hit.contact && hit.normal && hit.impulse > SPARK_MIN_IMPULSE && performance.now() / 1000 - this.sparkAt > SPARK_GAP) {
      this.sparkAt = performance.now() / 1000;
      this.host.hit(hit.contact, hit.normal, hit.impulse);
    }
    return shown;
  }

  /** Wall ms the clips' sim steps cost (`ClipSim.advanceTo`) since `takeStepMs` last read it: the bench's replay `sim` row (the engine's own `pace.run` does not run while a reel plays). */
  private stepMs = 0;

  private advance(sim: ClipSim, to: number, deadline: number): void {
    const t0 = performance.now();
    sim.advanceTo(to, deadline);
    this.stepMs += performance.now() - t0;
  }

  /** The sim step ms since the last call, and zero. */
  takeStepMs(): number {
    const ms = this.stepMs;
    this.stepMs = 0;
    return ms;
  }

  /**
   * The dummies the clip's steps threw since the last look fly; a driver thrown in the clip's scope (`ClipEjection.own`) gets
   * the ride-along, the subject's or not, so his launch is on screen. One thrown in another crash of the clip's steps is not its own.
   * The course's VIP is thrown with his driver after every driver of the look, as the live race throws him once its frame has run.
   */
  private launch(p: Prepared): void {
    const thrown = p.sim.take();
    const watched = this.solo === p ? this.solo.eyes : -1;
    for (const e of thrown) this.host.eject(e, e.own, e.index === watched);
    for (const e of thrown) if (e.vip) this.host.passenger(e.car);
    for (const s of p.sim.takeStrikes()) this.host.strike(s);
  }

  private frameShot(p: Prepared, shot: Shot): void {
    const { clip, sim } = p;
    const car = sim.cars[sim.subject]!;
    const cam = this.shotCam;
    this.askedAt = shot.at;
    cam.frame(shot, car, this.host.sight(car), clip.x, clip.z, sim.cars);
    if (!shot.hit) return;
    // The shot the cars meet in: its spot must see where they will meet (the record says where) and the lowest point the reel judges there, else it is the chase.
    const still = this.host.still();
    this.firstHit(p);
    const foot = footOf(still, _c.x, _c.y, _c.z, sim.cars[clip.firstA], clip.firstB < 0);
    if (!cam.sees(still, hitAim(_c, _c.x, _c.y, _c.z, still)) || !cam.sees(still, foot)) cam.found = false;
  }

  /** Clip `p`'s first impact: `_c` its recorded point (its height from the record, `ClipHit.y`, not the first car's: the crash cam begins well before the hit, with the car still on its way up a kicker), `_n` the flat line the cars meet along (the car's heading if it hit alone). */
  private firstHit(p: Prepared): void {
    const { clip, sim } = p;
    const a = sim.cars[clip.firstA]!.group.position;
    const b = clip.firstB >= 0 ? sim.cars[clip.firstB]!.group.position : null;
    if (b) _n.set(b.x - a.x, 0, b.z - a.z);
    else _n.set(sim.cars[clip.firstA]!.velocity.x, 0, sim.cars[clip.firstA]!.velocity.z);
    if (_n.lengthSq() < 1e-6) _n.set(1, 0, 0);
    _n.normalize();
    const first = clip.hits[0];
    _c.set(clip.x, first && Math.abs(first.t - clip.firstImpact) < 1e-6 ? first.y : a.y, clip.z);
  }

  /**
   * The clip's impacts after its first, and each driver thrown in its scope (`ClipEjection.own`), that come before the crash
   * cam hands back (`CrashHold.later`), in time order: wall s into the crash cam, where each lands (a throw: at the torso as
   * he leaves the pane), so the cam shows the driver being thrown with the crash instead of leaving it to the ride-along.
   */
  private lookahead(p: Prepared): void {
    const { clip, tl } = p;
    const l = this.hold.later;
    l.n = 0;
    const end = crashCamEnd(tl.hold);
    const s = this.host.still();
    const add = (w: number, x: number, y: number, z: number, thrown: boolean, a: number, b: number): void => {
      if (w >= end || l.n === l.at.length) return;
      let k = l.n++;
      for (; k > 0 && l.until[k - 1]! > w + HIT_KEEP; k--) copyLater(l, k, k - 1);
      l.from[k] = w - HIT_LEAD;
      l.until[k] = w + HIT_KEEP;
      noteLater(l, k, x, y, z, thrown, a, b, s, p.sim.cars[a]);
    };
    for (let k = 1; k < clip.hits.length; k++) {
      const h = clip.hits[k]!;
      add(wallAt(tl, shownFrom(clip, h.t)) - tl.impact, h.x, h.y, h.z, false, h.a, h.b);
    }
    for (const x of clip.ejections) {
      if (!x.own) continue;
      let at = 0;
      for (let i = 0; i <= x.step; i++) at += clip.h[i]!;
      add(wallAt(tl, at) - tl.impact, x.e.pos.x, x.e.pos.y, x.e.pos.z, true, -1, -1);
    }
  }

  private refreshSink(k: number): void {
    const l = this.hold.later;
    if (this.cur) rereadSink(l, k, this.host.still(), this.cur.sim.cars[l.a[k]!]);
  }
}
