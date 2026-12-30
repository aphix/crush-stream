import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { frame, FRAME, makeWorld, type World } from "../world/race-world.test-util.ts";
import { blankPoint, type Track } from "../world/track.ts";
import { layOnGround } from "../vehicle/car-air-points.ts";
import { clipTitle, type HighlightClip } from "../match/highlights.ts";
import { phaseClock, PRE_IMPACT_LEAD } from "../match/phase.ts";
import type { ViewBox } from "../match/types.ts";
import { CrashCam } from "../present/engine-cine.ts";
import { RagdollSystem } from "../present/engine-ragdoll.ts";
import { VIP_LOOK } from "../present/dummy-dress.ts";
import { addCars, sightLine, withCars, type Sight } from "../present/spectate-cam.ts";
import { coverLens, FLIGHT_S, ReelDirector, type ReelHost } from "./engine-highlights.ts";
import { PoseBlend } from "../present/pose-blend.ts";
import { wheelEyes } from "../present/seated-drivers.ts";
import { hypot2 } from "../kernel/physics-core.js";

/**
 * The results reel's cameras headless, as the engine runs them minus the renderer (`ReelDirector.aim`: the thrown driver's
 * ride-along, the crash cam, the clip's shots), and what each shows at the moments a highlight is about: the first impact,
 * every driver thrown out and the subject car's take-offs. Not a test file itself.
 */

/** What "the moment is visible" means (owner, 2026-10-06), measurably. */
export const VIEW = {
  /** The moment's point projects inside this share of the frame's half-width and half-height (NDC): a 10 % margin at each edge. */
  margin: 0.8,
  /** A subject this tall (m: a car's length seen end-on, a driver) spans at least `share` of the frame's height. */
  subject: 2,
  share: 1 / 16,
};

/** The page the reel plays on (CSS px) and the panels open over it (the results sheet, the standings list). */
export type Screen = { view: ViewBox; covers: readonly ViewBox[] };

/** The browser probe's desktop page, nothing over it. */
export const DESKTOP: Screen = { view: { left: 0, top: 0, right: 1280, bottom: 720 }, covers: [] };

/** The scene's lens (deg), as `ChaseCamera.lens`. */
const LENS = 55;

export type MomentKind = "impact" | "hit" | "throw" | "takeoff";

/**
 * At a `hit` (an impact of the clip's scope after its first): the previous impact's point in the frame, and whether the
 * camera changed since that impact (a cut: another rig, another shot, another crash-cam cut), and whether that change is
 * the crash cam onto this crash's own axis (`axis`, `CrashCam.retarget`). `inFrame`: front of the eye, inside `VIEW.margin`
 * (inside the frame's edge when the held crash cam is on it, see the judge below) and clear of the panels.
 */
export type Back = { cut: boolean; axis: boolean; inFrame: boolean; ndcX: number; ndcY: number };

/** One moment of a clip and the reel's camera at it. */
export type MomentView = {
  scene: string;
  title: string;
  kind: MomentKind;
  /** Clip seconds of the moment, and of the clip's first impact. */
  at: number;
  hitAt: number;
  /** Which camera held the frame: "ride", "crash", "shot:<kind>" ("chase" for a spot-less shot), "flight". */
  rig: string;
  x: number;
  y: number;
  z: number;
  /** The point in normalized device coordinates; `front` false: behind the eye. */
  ndcX: number;
  ndcY: number;
  front: boolean;
  /** No wall, building or hill of the course stands on the line from the eye to the point (`sightLine` over the static solids). */
  clear: boolean;
  /** The point lies under a panel, or within the frame's margin of one. */
  covered: boolean;
  /** The share of the frame's height a `VIEW.subject` m subject at the point spans. */
  share: number;
  seen: boolean;
  /** The camera stack at the moment: the rig, the shot's index in the clip and the crash cam's held cut. */
  cam: string;
  /** Set for a `hit` (see `Back`), null for the other moments. */
  back: Back | null;
  /** Wall seconds the viewer watches from the moment to the slow-mo's hand-back to 1× (`holdAfter`); 0 when it comes at 1×. */
  hold: number;
  /** Wall seconds into the clip's timeline of the moment, of its slow-mo's lead (`PRE_IMPACT_LEAD` of clip time before it: where a later hit's drop begins), and of the clip's end (no hold outlasts it). */
  wall: number;
  open: number;
  end: number;
  /** What the camera stack was doing: the moment's car is the clip's subject or not, the crash cam's clock. */
  note: string;
  /** The camera's lens (deg) at the moment. */
  fov: number;
};

/** A reel clip's wall timeline as `clipTimeline` steps it: per fixed wall step the clip second and the time scale. */
type ScaleCurve = { wall: number; sim: Float64Array; scale: Float32Array };

/** The first wall step of `tl` whose clip second reaches `at`. */
function stepOf(tl: ScaleCurve, at: number): number {
  let k = 0;
  while (k < tl.sim.length - 1 && tl.sim[k]! < at) k++;
  return k;
}

/**
 * Wall seconds from clip second `at` to the slow-mo's hand-back, read off the reel's time-scale curve: the first step on
 * from the moment where the scale, under 1×, starts rising back. 0 when the moment plays at 1× or on the way back up; the
 * clip's end when it ends first.
 */
export function holdAfter(tl: ScaleCurve, at: number): number {
  const dt = tl.wall / (tl.sim.length - 1);
  const k = stepOf(tl, at);
  for (let j = k; j + 1 < tl.scale.length; j++) {
    if (tl.scale[j]! >= 1) return 0;
    if (tl.scale[j + 1]! > tl.scale[j]!) return (j - k) * dt;
  }
  return (tl.scale.length - 1 - k) * dt;
}

/** One frame of a reel clip: its wall second into the clip timeline, its clip second, which camera held it (`MomentView.rig`), the clip's slow-mo hold (`PhaseClock.hold`) and the crash cam's own clock after the frame (`CrashCam.camT`, negative when it is off). */
export type RigSample = { clip: number; wall: number; at: number; rig: string; hold: number; camT: number };

const _ndc = new THREE.Vector3();

/** The moment at `p` as `cam` frames it on `screen`, judged by `VIEW` against the course's static solids `s` (no cars) and the screen's panels. */
export function judge(cam: THREE.PerspectiveCamera, s: Sight, p: THREE.Vector3, screen: Screen): Pick<MomentView, "ndcX" | "ndcY" | "front" | "clear" | "covered" | "share" | "seen"> {
  cam.updateMatrixWorld();
  _ndc.copy(p).project(cam);
  const front = _ndc.z > -1 && _ndc.z < 1;
  const e = cam.position;
  const clear = sightLine(s, e.x, e.y, e.z, p.x, p.y, p.z) >= 0;
  const { view, covers } = screen;
  const w = view.right - view.left;
  const h = view.bottom - view.top;
  // The point on the page, and the frame's margin around each panel (as at the frame's edges).
  const x = view.left + ((_ndc.x + 1) / 2) * w;
  const y = view.top + ((1 - _ndc.y) / 2) * h;
  const mx = ((1 - VIEW.margin) / 2) * w;
  const my = ((1 - VIEW.margin) / 2) * h;
  const covered = covers.some((c) => x > c.left - mx && x < c.right + mx && y > c.top - my && y < c.bottom + my);
  const share = VIEW.subject / (2 * e.distanceTo(p) * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2));
  const seen = front && Math.abs(_ndc.x) <= VIEW.margin && Math.abs(_ndc.y) <= VIEW.margin && clear && !covered && share >= VIEW.share;
  return { ndcX: _ndc.x, ndcY: _ndc.y, front, clear, covered, share, seen };
}

type Moment = { kind: MomentKind; at: number; point: THREE.Vector3 | null; car: number; x: number; z: number };

/**
 * A clip's moments known from its record: the first impact (its point set when it comes), every later impact of its scope
 * (`ClipHit`) and every throw of its own scope (`ClipEjection.own`), by clip time. Another crash's throw in the clip's steps
 * is not the clip's moment.
 */
function momentsOf(clip: HighlightClip): Moment[] {
  const ends = new Float64Array(clip.h.length + 1);
  for (let i = 0; i < clip.h.length; i++) ends[i + 1] = ends[i]! + clip.h[i]!;
  const out: Moment[] = [{ kind: "impact", at: clip.firstImpact, point: null, car: clip.firstA, x: clip.x, z: clip.z }];
  for (const h of clip.hits) if (h.t > clip.firstImpact + 1e-9) out.push({ kind: "hit", at: h.t, point: null, car: h.a, x: h.x, z: h.z });
  for (const x of clip.ejections) if (x.own) out.push({ kind: "throw", at: ends[x.step + 1]!, point: x.e.pos.clone(), car: x.e.car, x: x.e.pos.x, z: x.e.pos.z });
  return out.sort((p, q) => p.at - q.at);
}

/** A take-off counts once the car has flown this long (clip s): a hop over a kerb does not. */
const FLIGHT_MIN = 0.3;
/** Clip seconds the replay runs past its last moment before it may stop: a car the last hit throws is off the ground by then. */
const REPLAY_TAIL = 1;
/** A car airborne within this long (clip s) of being put on a spot was put in the air: a car driven off a crest after being put on the road short of it takes longer. */
const PLACED_GRACE = 0.1;
/** A watched car this far (m) from where it was a frame ago was put on a spot by a respawn the clip records, not driven: no car covers 20 m in a frame. */
const PLACED_M = 20;

/** One screen the replay is judged on: its own lens camera (posed from the replay's), its moments and, per watched car, its take-off view waiting out `FLIGHT_MIN`. */
type ScreenRig = { screen: Screen; camera: THREE.PerspectiveCamera; out: MomentView[]; takeoff: (MomentView | null)[] };

/**
 * Every clip of `clips` played through the reel's cameras at 60 Hz on `w`'s cars, once, and judged on each of `screens` (its lens as
 * the engine fits it, `coverLens`): per screen, each moment judged on the frame it happens in (the first frame whose clip time
 * reaches it). The cameras' pose and lens never read the screen, so one stack of them serves every screen.
 */
export async function reelViews(w: World, clips: readonly HighlightClip[], scene: string, screens: readonly Screen[] = [DESKTOP], trace?: RigSample[]): Promise<MomentView[][]> {
  const ragdolls = new RagdollSystem(new THREE.Scene(), () => {}, () => {});
  await ragdolls.preload();
  const crash = new CrashCam(false);
  let cut = false;
  const crashDirect: Pick<CrashCam, "direct" | "holding"> = { direct: (camera, dt, allowed, hold) => (cut = crash.direct(camera, dt, allowed, hold)), get holding() { return crash.holding; } };
  const course = (): Sight => w.race.courseSight()!;
  const sight = (focus: (typeof w.cars)[number] | null): Sight => {
    const s = course();
    const occ = [...s.occ];
    addCars(occ, w.live(), focus);
    return { ...s, occ };
  };
  let rode = false;
  const clock = phaseClock();
  const host: ReelHost = {
    carsOf: (clip) => clip.cars.map((c) => w.cars[c.slot]!),
    live: () => w.live(),
    scene: { dress: w.dress, collide: (car, slot, h) => w.race.courseHit(car, slot, h), restore: (slot, mem, at) => w.race.remember(slot, mem, at), knocks: (bits) => w.race.knockTo(bits), leans: (leans) => w.race.leanTo(leans), blend: new PoseBlend() },
    resetProps: () => w.race.resetProps(),
    clear: () => ragdolls.reset(),
    sight,
    still: course,
    clock,
    crash: (contact, normal, source) => crash.begin(contact, normal, withCars(course(), w.live()), clock.hold, source),
    impact: () => {},
    fudge: () => {},
    hit: () => {},
    eject: (e, ride, kept) => {
      ragdolls.launch(e, w.live(), ride, undefined, kept);
      if (ride) ragdolls.follow();
    },
    passenger: (car) => ragdolls.throwPassenger(car, VIP_LOOK),
    strike: (s) => ragdolls.throwFigure(s, w.live()),
    ride: (camera, dt, subject) => (rode = ragdolls.rideAlong && ragdolls.frameCamera(camera, dt, false, w.cars.indexOf(subject), false, LENS, () => sight(subject)) !== "none"),
    eyes: (at, turn) => ragdolls.keptEyes(at, turn),
    wheelEyes: (car, at, turn) => wheelEyes(w.cars[car]!, ragdolls.carDriverLook(car), at, turn),
  };
  const reel = new ReelDirector(host);
  reel.stepBudgetMs = Infinity;
  const camera = new THREE.PerspectiveCamera(LENS, 1, 0.1, 900);
  const rigs: ScreenRig[] = screens.map((screen) => {
    const lens = new THREE.PerspectiveCamera(LENS, 1, 0.1, 900);
    coverLens(lens, screen.view, screen.covers);
    return { screen, camera: lens, out: [], takeoff: [null, null, null] };
  });
  const s = course();
  for (const [i, clip] of clips.entries()) {
    crash.reset();
    reel.play({ seed: 0x5eed + i, clips: [clip] }, 0);
    const tl = reel["clips"][0]!.tl;
    const wall = tl.wall;
    const moments = momentsOf(clip);
    const lastAt = moments.reduce((a, m) => Math.max(a, m.at), 0);
    const title = clipTitle(clip);
    // The take-offs of the subject and the first impact's cars: judged as each leaves the ground, kept once it has flown `FLIGHT_MIN`.
    const watch = [clip.focus, clip.firstA, clip.firstB];
    const flightAt = [-1, -1, -1];
    const pending = [false, false, false];
    const lastX = [NaN, NaN, NaN];
    const lastZ = [NaN, NaN, NaN];
    const placedAt = [-Infinity, -Infinity, -Infinity];
    for (const rig of rigs) rig.takeoff.fill(null);
    let last: { cam: string; axis: string; p: THREE.Vector3 } | null = null;
    for (let k = -1; k * FRAME < wall; k++) {
      const dt = reel.frame(FLIGHT_S + k * FRAME) ?? 0;
      ragdolls.update(dt, w.live(), true, false, null);
      rode = false;
      cut = false;
      reel.aim(camera, FRAME, crashDirect);
      for (const rig of rigs) {
        rig.camera.position.copy(camera.position);
        rig.camera.quaternion.copy(camera.quaternion);
        rig.camera.fov = camera.fov;
        rig.camera.updateProjectionMatrix();
      }
      const cur = reel["cur"];
      if (k < 0 || !cur) continue;
      const sim = cur.sim;
      const shot = cur.shots[Math.max(0, reel["shot"])]!;
      const rigName = rode ? "ride" : cut ? "crash" : reel["flying"] ? "flight" : `shot:${shot.kind === "chase" || reel["shotCam"].found ? shot.kind : "chase"}`;
      trace?.push({ clip: i, wall: k * FRAME, at: sim.time, rig: rigName, hold: clock.hold, camT: crash.camT });
      // A crash-cam cut is its held eye on its axis: a later crash moves the axis onto itself (`CrashCam.retarget`).
      const axis = `${crash["camAt"].x.toFixed(1)},${crash["camAt"].z.toFixed(1)}`;
      const cam = `${rigName}|${reel["shot"]}|${crash["held"]}|${axis}`;
      const view = (rig: ScreenRig, kind: MomentKind, at: number, p: THREE.Vector3, car: number): MomentView => ({ scene, title, kind, at, hitAt: clip.firstImpact, rig: rigName, x: p.x, y: p.y, z: p.z, ...judge(rig.camera, s, p, rig.screen), cam, back: null, hold: holdAfter(tl, at), wall: (stepOf(tl, at) * wall) / (tl.sim.length - 1), open: (stepOf(tl, at - PRE_IMPACT_LEAD) * wall) / (tl.sim.length - 1), end: wall, fov: camera.fov, note: `${car === clip.focus ? "subject" : "other car"}, hit at ${clip.firstImpact.toFixed(2)} s, eye ${camera.position.toArray().map((v) => v.toFixed(1))}` });
      for (const m of moments) {
        if (m.at > sim.time + 1e-9 || m.at < 0) continue;
        const p = m.point ?? new THREE.Vector3(m.x, sim.cars[m.car]!.group.position.y + 0.55, m.z);
        for (const rig of rigs) {
          const v = view(rig, m.kind, m.at, p, m.car);
          if (m.kind === "hit" && last) {
            const j = judge(rig.camera, s, last.p, rig.screen);
            // The held crash cam keeps the place only when a cut sees the car, the earlier point and the later one (`heldCut`), else a lens that sees the car alone, so it is judged at the frame's edge.
            const edge = rigName === "crash" ? 1 : VIEW.margin;
            v.back = { cut: cam !== last.cam, axis: axis !== last.axis, inFrame: j.front && Math.abs(j.ndcX) <= edge && Math.abs(j.ndcY) <= edge && !j.covered, ndcX: j.ndcX, ndcY: j.ndcY };
          }
          rig.out.push(v);
        }
        if (m.kind === "impact" || m.kind === "hit") last = { cam, axis, p };
        m.at = -1;
      }
      for (let j = 0; j < watch.length; j++) {
        const car = sim.cars[watch[j]!];
        if (!car || watch.indexOf(watch[j]!) < j) continue;
        // A car put on a spot (a respawn the record holds) did not leave the ground there: put in the air it is airborne within `PLACED_GRACE` of it, and that is no take-off, as one placed in the air at the clip's start is none (`sim.time > 0.05` below).
        const placed = hypot2(car.group.position.x - lastX[j]!, car.group.position.z - lastZ[j]!) > PLACED_M;
        lastX[j] = car.group.position.x;
        lastZ[j] = car.group.position.z;
        if (placed) {
          placedAt[j] = sim.time;
          flightAt[j] = car.airborne ? sim.time : -1;
          pending[j] = false;
          for (const rig of rigs) rig.takeoff[j] = null;
          continue;
        }
        if (!car.airborne) {
          flightAt[j] = -1;
          pending[j] = false;
          for (const rig of rigs) rig.takeoff[j] = null;
          continue;
        }
        if (flightAt[j]! < 0) {
          flightAt[j] = sim.time;
          pending[j] = sim.time > 0.05 && sim.time - placedAt[j]! > PLACED_GRACE;
          const p = car.group.position.clone().setY(car.group.position.y + 0.55);
          for (const rig of rigs) rig.takeoff[j] = pending[j] ? view(rig, "takeoff", sim.time, p, watch[j]!) : null;
        }
        if (pending[j] && sim.time - flightAt[j]! >= FLIGHT_MIN) {
          for (const rig of rigs) {
            rig.out.push(rig.takeoff[j]!);
            rig.takeoff[j] = null;
          }
          pending[j] = false;
        }
      }
      // Every moment judged and every watched car on the ground a while past the last: the rest of the clip judges nothing (a trace wants the whole clip).
      if (!trace && sim.time > lastAt + REPLAY_TAIL && moments.every((m) => m.at < 0) && pending.every((p) => !p) && watch.every((c) => !sim.cars[c]?.airborne)) break;
    }
    reel.stop();
  }
  ragdolls.dispose();
  return rigs.map((rig) => rig.out);
}

/**
 * A scripted crash: two cars head-on, a car into the wall (or the kerb's buildings), a car into another's side, a car over
 * a crest at `at` (a jump) onto another standing across its line `land` m past the crest, where it comes down, a car
 * driven from (x, z) heading `yaw` up a ramp (a plateau's face) and off its lip, into whatever stands beyond it, or a chain:
 * a car into the rear of an empty one that stands 9 m ahead, which it shoves into a third standing `gap` m behind it.
 * `cars`: the slots of `a`, `b` (and the chain's third; the next pair from car 1 on when absent).
 */
export type Crash = (
  | { kind: "headOn" | "wall" | "tBone" | "jump"; at: number; speed: number; side?: 1 | -1; land?: number }
  | { kind: "chain"; at: number; speed: number; gap: number }
  | { kind: "ramp"; x: number; z: number; yaw: number; speed: number }
) & { cars?: readonly number[] };

const pt = blankPoint();

/** `car` on course `track` at (x, z) facing `yaw` at `speed`, on the road's surface there (as `RaceField.place` puts it). */
function put(track: Track, car: World["cars"][number], x: number, z: number, yaw: number, speed: number): void {
  car.spawnFacing(x, z, yaw, speed);
  car.group.position.y = track.ground().heightAt(x, z, pt.y + 0.5);
  layOnGround(car);
}

/** A race entered on `trackId` with a ramming field of `aiCount` and its dice from `seed`. */
export function raceOn(trackId: string, seed: number, aiCount: number): World {
  const w = makeWorld();
  w.race.enter();
  w.race.command({ type: "quit" });
  w.race.command({ type: "options", options: { trackId, laps: 1, aiCount, noReset: false, aggression: 1 } });
  w.race.reseed(seed);
  w.race.command({ type: "start" });
  w.seat.mode = "follow";
  return w;
}

/** A staged jump's car runs at the crest from this far (m) short of it: too short for its driver to brake for it. */
const JUMP_RUN = 10;

/**
 * A staged jump: `a` starts `JUMP_RUN` m short of the crest at `c.speed`; `b` (empty: its driver out, it coasts as a wreck does and stays put) is laid across the line `a`
 * flies, `JUMP_RUN + c.land` m on from where `a` started. The AI at `a`'s wheel steers for its first few tenths of a second (its lane is not the staged one), so `b` is
 * placed once `a` is in the air, where its heading is fixed, not on the staged tangent. Returns the step that places it: call it before each frame until it returns true.
 */
function stageJump(track: Track, a: World["cars"][number], b: World["cars"][number], c: { at: number; speed: number; land?: number }): () => boolean {
  track.pointAt(c.at - JUMP_RUN, pt);
  const { x, z, tx, tz } = pt;
  put(track, a, x, z, Math.atan2(tx, tz), c.speed);
  b.driverOut = "windshield";
  const reach = JUMP_RUN + (c.land ?? 0);
  return () => {
    if (!a.airborne) return false;
    const pos = a.group.position;
    const speed = Math.hypot(a.velocity.x, a.velocity.z);
    const dx = a.velocity.x / speed;
    const dz = a.velocity.z / speed;
    const left = reach - Math.hypot(pos.x - x, pos.z - z);
    put(track, b, pos.x + dx * left, pos.z + dz * left, Math.atan2(dz, -dx), 0);
    return true;
  };
}

/** A sample of a self-crossing course's loop this near (m) to the crossing is one of its passes through it. */
const CROSSING_REACH = 2;
/** Each car of a crossing hit starts this far (m) short of the crossing along its own arm: inside its braking distance at the staged speed, since racers now yield at a self-crossing. */
const CROSSING_RUN = 6;

/** The arc lengths (m) at which `track`'s loop passes through (x, z), one per arm (neighbouring samples are one pass). */
export function passesThrough(track: Track, x: number, z: number): number[] {
  const passes: number[] = [];
  const p = track.path;
  for (let k = 0; k < p.count; k++) {
    if (Math.hypot(p.x[k]! - x, p.z[k]! - z) > CROSSING_REACH) continue;
    const s = (k / p.count) * track.length;
    if (passes.length === 0 || s - passes[passes.length - 1]! > 20) passes.push(s);
  }
  return passes;
}

/** Cars `a` and `b` on the two arms of the course's crossing at the origin, each `CROSSING_RUN` m short of it and closing on it at `speed`. */
export function stageCrossing(track: Track, a: World["cars"][number], b: World["cars"][number], speed: number): void {
  const arms = passesThrough(track, 0, 0);
  if (arms.length !== 2) throw new Error(`the course crosses itself at the origin ${arms.length} times, not twice`);
  for (const [car, s] of [[a, arms[0]!], [b, arms[1]!]] as const) {
    track.pointAt(s - CROSSING_RUN, pt);
    put(track, car, pt.x, pt.z, Math.atan2(pt.tx, pt.tz), speed);
  }
}

/** Put cars `a` and `b` (`b` unused by a wall hit or a ramp; a chain's third car is `third`) on course `track` for `c`: each a few metres from the meeting point, closing at `c.speed` each. */
export function stage(track: Track, a: World["cars"][number], b: World["cars"][number], c: Crash, third: World["cars"][number] = b): void {
  if (c.kind === "jump") throw new Error("a staged jump places its second car once the first is in the air: use stageJump");
  if (c.kind === "ramp") {
    pt.y = track.ground().heightAt(c.x, c.z);
    put(track, a, c.x, c.z, c.yaw, c.speed);
    return;
  }
  track.pointAt(c.at, pt);
  const yaw = Math.atan2(pt.tx, pt.tz);
  if (c.kind === "headOn") {
    put(track, a, pt.x, pt.z, yaw, c.speed);
    track.pointAt(c.at + 9, pt);
    put(track, b, pt.x, pt.z, yaw + Math.PI, c.speed);
    return;
  }
  if (c.kind === "chain") {
    put(track, a, pt.x, pt.z, yaw, c.speed);
    // All three are empty (driver out: they coast as wrecks do): `a` runs straight into `b` whatever the AI would do, and the other two stand put.
    a.driverOut = "windshield";
    track.pointAt(c.at + 9, pt);
    put(track, b, pt.x, pt.z, yaw, 0);
    b.driverOut = "windshield";
    track.pointAt(c.at + 9 + c.gap, pt);
    put(track, third, pt.x, pt.z, yaw, 0);
    third.driverOut = "windshield";
    return;
  }
  const side = c.side ?? 1;
  // The road's left (+lateral) normal is (tz, −tx).
  const nx = pt.tz * side;
  const nz = -pt.tx * side;
  if (c.kind === "wall") {
    const off = pt.half * 0.3;
    const dx = pt.tx * Math.cos(0.75) + nx * Math.sin(0.75);
    const dz = pt.tz * Math.cos(0.75) + nz * Math.sin(0.75);
    put(track, a, pt.x + nx * off, pt.z + nz * off, Math.atan2(dx, dz), c.speed);
    return;
  }
  // T-bone: `b` crosses the road from the right edge as `a` arrives.
  put(track, a, pt.x - pt.tx * 10, pt.z - pt.tz * 10, yaw, c.speed);
  put(track, b, pt.x - nx * 3, pt.z - nz * 3, Math.atan2(nx, nz), 4);
}

/**
 * The player's seat floors it, wheel straight: a staged crash's car that the seat drives keeps its speed into the hit, and comes off the
 * gas once it meets the other car (a wreck the seat kept flooring drove on into a second, harder crash 2.6 s later, and that crash's
 * clip cut the staged hit's short of its post-roll).
 */
function floor(w: World): void {
  const i = w.seat.intent;
  i.wheel = 0;
  i.gas = 1;
  i.brake = 0;
  i.handbrake = false;
  w.onPairContact = (a, b) => {
    if (a !== w.seat.carIndex && b !== w.seat.carIndex) return;
    i.gas = 0;
    w.onPairContact = null;
  };
}

/** A race recorded: the clips its recorder kept and the recorder second (`CrashRecorder.now`) each staged crash began at. */
export type Recording = { clips: HighlightClip[]; stagedAt: number[] };

/**
 * Race `w` (entered, its field started) on `track` for `seconds`, or until its recording ends (the race over and its last
 * thrown driver's hold recorded), or until every staged crash has a clip kept (a crash that makes none runs the whole `seconds`;
 * no staged crash: the whole `seconds`), staging `crashes` (each at its own race second from 1 on, on its `cars` or cars 1, 2, 3, … in pairs); the clips its recorder kept.
 */
export function recordRace(w: World, track: Track, crashes: readonly Crash[], seconds: number): Recording {
  const r = w.race;
  const state = { acc: 0 };
  const stagedAt: number[] = [];
  let next = 0;
  const settling: (() => boolean)[] = [];
  for (let n = 0; n * FRAME < seconds && r.recorder.on && (crashes.length === 0 || next < crashes.length || r.recorder.ledger.kept.length < crashes.length); n++) {
    if (next < crashes.length && r.time >= 1 + next * 2.5) {
      const cars = w.live();
      const c = crashes[next]!;
      const a = cars[c.cars?.[0] ?? (1 + 2 * next) % cars.length]!;
      if (c.kind === "jump") settling.push(stageJump(track, a, cars[c.cars?.[1] ?? (2 + 2 * next) % cars.length]!, c));
      else stage(track, a, cars[c.cars?.[1] ?? (2 + 2 * next) % cars.length]!, c, cars[c.cars?.[2] ?? (3 + 2 * next) % cars.length]!);
      if (w.seat.mode === "drive" && a === cars[w.seat.carIndex]) floor(w);
      stagedAt.push(r.recorder.now);
      next++;
    }
    for (let k = settling.length - 1; k >= 0; k--) if (settling[k]!()) settling.splice(k, 1);
    frame(w, state);
  }
  r.recorder.end();
  // A clip the end of the run cut short (an impact in its last seconds, `CrashRecorder.end`) has less than the post-roll (3 s) after its last impact: it plays no full hold, which no race clip owes. One that ends with its own thrown driver's hold is whole: the recorder runs on until that hold is recorded (`CrashRecorder.over`).
  const clips = [...r.recorder.ledger.kept].filter((c) => c.h.reduce((a, h) => a + h, 0) >= c.lastImpact + 2.95 || c.ejections.some((x) => x.own));
  return { clips, stagedAt };
}

/** A staged head-on, wall hit or T-bone meets within this many seconds: `stage` starts its cars at most 20 m from the meeting, the slowest closing at 20 m/s, doubled. */
export const STAGED_MEETING_S = 2;

/** Recorder seconds from the first staged crash to the first impact of the earliest clip; Infinity when there is no clip. */
export function secondsToFirstImpact(rec: Recording): number {
  let soonest = Infinity;
  for (const clip of rec.clips) soonest = Math.min(soonest, clip.t0 + clip.firstImpact - rec.stagedAt[0]!);
  return soonest;
}
