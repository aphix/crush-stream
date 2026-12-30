import * as THREE from "three";
import { EPICENTER, epicenterValues, loadEpicenter } from "../deform/epicenter.ts";
import { beginFakeFall, type DeformableCar } from "../vehicle/car.ts";
import { FLIGHT, FLIGHT_EULER, FLIGHT_POSITION, FLIGHT_VELOCITY } from "../vehicle/car-flight.ts";
import { looseStateLength, PART_STATE } from "../vehicle/part-state.ts";
import { EXIT_PANES, POKE } from "../vehicle/car-core.ts";
import { applyDrive, BRAKE_STEPS, idleDrive, THROTTLE_STEPS, type DriveInput } from "../vehicle/car-drive.ts";
import { HANDLING } from "../vehicle/vehicle-classes.ts";
import { CLIP_NO_CAR, type ClipPoke, countsAsImpact, INPUT_BYTES, MEMORY, type HighlightClip } from "../match/highlights.ts";
import { DRAFT } from "../match/session.ts";
import { makeSnapshot, readSnapshot, Reader, type Snapshot } from "../net/codec.ts";
import { carLayout } from "../net/car-pose.ts";
import { type CourseKey, readCourseKey } from "../net/course-key.ts";
import { foldHeading } from "../present/shot-cam.ts";
import type { PoseBlend } from "../present/pose-blend.ts";
import { newWorld, settleStep, stepWorld, type World } from "./world-step.ts";
import type { Ejection } from "../vehicle/ejection.ts";
import type { FigureStrike } from "../scenes/figure-strike.ts";
import { LawnGuard, NO_TARGET, SQUAD_SHOT, SQUAD_TARGET, squadStateLength, type SquadEvent } from "../scenes/lawn-guard.ts";
import type { GuardSpec } from "../world/track-schema.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { activeGround } from "../world/ground.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-constants.ts";

/**
 * What a replay needs from its scene: dress a respawned car, the course's walls and props for car `slot`, and (a scene
 * with a course) what the course remembers: `restore` car `slot` as a keyframe held it (its `MEMORY` doubles at `at` in
 * `mem`: its road projection hint, `RaceField.remember`), `knocks` the props a keyframe held knocked
 * (a bit each, `RaceField.knockTo`), `leans` the posts it held leaning (`RaceField.leanTo`).
 */
export type ReplayScene = {
  dress(car: DeformableCar): void;
  collide(car: DeformableCar, slot: number, h: number): void;
  restore?(slot: number, mem: Float64Array, at: number): void;
  /** A scene with a course that puts cars away: whether car `slot` standing at (x, z) is put away there (hidden, as the record had it), not on the road (`RaceDirector.stored`). */
  stored?(slot: number, x: number, z: number): boolean;
  knocks?(bits: Uint8Array): void;
  leans?(leans: Float32Array): void;
  /** A scene with a course that has guarded grounds: their spec (`TrackJson.guards`), which a clip's squad (`HighlightClip.squad`) is stepped on; none otherwise. */
  guards?(): GuardSpec | null;
  /** The blend the cars are drawn with, live play's (`PoseBlend`): the sim brackets its steps with it and draws between them. */
  blend: PoseBlend;
};

/** A throw the clip fires: the recorded ejection, `car` the engine slot, `own` whether the clip's scope owns it (`ClipEjection.own`), `vip` whether the course's VIP rode in the car and is thrown with its driver. */
type FiredEjection = Ejection & { own: boolean; vip: boolean };
const NO_EJECTIONS: readonly FiredEjection[] = [];
/** `ClipSim.vipRide` while the VIP rides in no car. */
export const NO_RIDE = -1;
const NO_STRIKES: readonly FigureStrike[] = [];
const _push = new THREE.Vector3();

/**
 * One highlight clip re-run through the real sim (docs/HIGHLIGHTS.md): its cars respawned from keyframe 0 (a wreck
 * with its netplay wreck section: dents, lost parts, lamps, glass, then its solver state; style and class are the
 * caller's, `cars[j]` is `clip.cars[j]`), then each recorded step's dt and drive outputs fed through `applyDrive` +
 * `stepWorld` + `settleStep`. A step some of the clip's cars were put on a spot in (a respawn, a police wake or
 * put-away) puts them there again from its keyframe; nothing else corrects the replay, which is the sim that recorded it
 * (the pedals are on the 8-bit grid in the live sim itself). The sim only has the whole steps' states
 * (1/240–1/114 s of clip time each; the reel plays the hit at about 1/30 of that), so a frame mostly lands inside a
 * step: `present` draws the cars between the last step's before and after.
 */
/** A guard further than this (m) from where he was a step before did not run there. */
const SQUAD_PUT = 0.5;

export class ClipSim {
  readonly clip: HighlightClip;
  readonly cars: readonly DeformableCar[];
  /** Next step to run. */
  step = 0;
  /** Clip seconds simulated so far. */
  time = 0;
  /** The replay's own first impact at or after `watchFrom` (clip s; −1 none yet). */
  firstHit = -1;
  watchFrom = 0;
  /** Clip second the last run step began at (`present`'s blend runs from there). */
  private stepAt = 0;
  /** The engine's blend (`PoseBlend`): each run step is bracketed by it, `present` draws the cars between the step's two ends. */
  private readonly blend: PoseBlend;
  /**
   * The focus car's travel direction (flat, unit: its velocity, its body's heading when nearly still), low-passed per
   * step by `foldHeading`: a wreck's own velocity swings 4° and more between frames, which a camera behind it must not copy.
   * As drawn: between the last run step's two ends (`headingFrom`, `headingTo`), as the cars are, or a slow-mo camera steps aside once a step.
   */
  readonly heading = new THREE.Vector2();
  private readonly headingFrom = new THREE.Vector2();
  private readonly headingTo = new THREE.Vector2();
  /** Clip seconds the recording runs. */
  readonly length: number;
  private key = 0;
  private readonly keys: Snapshot[];
  /** Per keyframe: every car's flight block (`DeformableCar.flight`), its course memory (`MEMORY` doubles), and each wreck's solver state (`simState`); the knocked props' bits. */
  private readonly flight: Float64Array[] = [];
  private readonly memory: Float64Array[] = [];
  private readonly course: CourseKey[] = [];
  /** Next of `clip.knocks` to apply, and a scratch in the keyframes' bit layout to hand the scene one prop at a time (`knockProp`). */
  private knockAt = 0;
  /** Next of `clip.stirs` to hand the world. */
  private stirAt = 0;
  /** Next of `clip.partHits` to apply. */
  private partHitAt = 0;
  /** Next of `clip.partStirs` to open, the runs open now (from, end: the replay's slice count, as the recorder's), and the slices run so far. */
  private partStirAt = 0;
  private readonly partStirRuns: { car: number; body: number; from: number; end: number }[] = [];
  private sliceNow = 0;
  /** Next of `clip.slicks` to apply, and the grip the ground has in the step about to run. */
  private slickAt = 0;
  /** Next of `clip.pokes` to apply. */
  private pokeAt = 0;
  private slick = 1;
  private readonly knockBits: Uint8Array;
  private readonly sim: (Float64Array | null)[][] = [];
  /** Per keyframe, per car: where its torn parts and popped wheels lie (`CarParts.looseState`). */
  private readonly loose: (Float64Array | null)[][] = [];
  /** The replay's own world: `strongest` holds the last step's hardest contact. */
  readonly world: World;
  private readonly dress: (car: DeformableCar) => void;
  private readonly restoreCar: ((slot: number, mem: Float64Array, at: number) => void) | undefined;
  private readonly stored: ((slot: number, x: number, z: number) => boolean) | undefined;
  private readonly restoreKnocks: ((bits: Uint8Array) => void) | undefined;
  private readonly restoreLeans: ((leans: Float32Array) => void) | undefined;
  private readonly input: DriveInput = idleDrive();
  /** The first impact's car still had a running engine after the last step (a kill-opened cluster's impact is its death). */
  private aliveA = true;
  /** Next of `clip.ejections` to fire, and the throws fired since `take`. */
  private ejectAt = 0;
  private fired: FiredEjection[] = [];
  /** Next of `clip.strikes` to fire, and the figures run down since `takeStrikes`. */
  private strikeAt = 0;
  private struck: FigureStrike[] = [];
  /**
   * The clip's guard squad stepped alongside it (null: the clip or its course has none): the recorded decisions (`HighlightClip.squad`) applied at their steps and the guards moved
   * as the live sim moved them, so the replay draws them as they stood. It throws no figure (the clip's `strikes` do) and kills nothing (the recorder keyed the kills).
   */
  readonly squad: LawnGuard | null = null;
  private squadAt = 0;
  private readonly squadState = new Float32Array(0);
  /** Every guard's x, then every guard's z, at the last run step's two ends: `present` draws them between, and the squad has the later back before it steps on. */
  private squadFrom = new Float64Array(0);
  private squadTo = new Float64Array(0);
  private readonly squadEvent: SquadEvent = { kind: 0, a: 0, b: 0, c: 0 };
  /** The clip's cars by engine slot (a hole for every other car): what the squad aims at. */
  private readonly squadCars: DeformableCar[] = [];
  /** The engine slot of the car the clip's VIP rides in as of the last step run (-1: none): `HighlightClip.vip` as its steps ran, ended by the throw of that car's driver. */
  vipRide = NO_RIDE;
  private vipAt = 0;
  /**
   * Clip time each car pair (a·n + b, a < b) and each car against the walls last touched: a contact marks the first hit
   * only after a quiet spell and hard enough, the recorder's own rule (`countsAsImpact`).
   */
  private readonly pairAt: Float64Array;
  private readonly wallAt: Float64Array;

  constructor(clip: HighlightClip, cars: readonly DeformableCar[], scene: ReplayScene) {
    this.clip = clip;
    this.cars = cars;
    this.pairAt = new Float64Array(cars.length * cars.length);
    this.wallAt = new Float64Array(cars.length);
    this.length = clip.h.reduce((a, h) => a + h, 0);
    this.blend = scene.blend;
    const L = carLayout(cars[0]!);
    const r = new Reader();
    this.keys = clip.keys.map((bytes, k) => {
      const snap = makeSnapshot();
      readSnapshot(r.reset(bytes), snap, L);
      const carried = snap.cars.slice(0, snap.count);
      snap.cars.length = 0;
      const course = readCourseKey(r);
      const fl = new Float64Array(cars.length * FLIGHT);
      const mem = new Float64Array(cars.length * MEMORY);
      const sims: (Float64Array | null)[] = cars.map(() => null);
      const looses: (Float64Array | null)[] = cars.map(() => null);
      // The cars the keyframe carries (a later one only those put on a spot): the snapshot's q-th is the clip's q-th set bit of `keyCars`.
      for (let j = 0, q = 0; j < cars.length; j++) {
        if (!((clip.keyCars[k]! >>> j) & 1)) continue;
        const f = carried[q++]!;
        snap.cars[j] = f;
        for (let i = 0; i < FLIGHT; i++) fl[j * FLIGHT + i] = r.f64();
        for (let i = 0; i < MEMORY; i++) mem[j * MEMORY + i] = r.f64();
        // The snapshot's pose is the netplay wire's (1e-4 rad, 1 cm/s, float32 metres); the block's is the car's own.
        const base = j * FLIGHT;
        f.pitch = fl[base + FLIGHT_EULER]!;
        f.yaw = fl[base + FLIGHT_EULER + 1]!;
        f.roll = fl[base + FLIGHT_EULER + 2]!;
        f.vx = fl[base + FLIGHT_VELOCITY]!;
        f.vy = fl[base + FLIGHT_VELOCITY + 1]!;
        f.vz = fl[base + FLIGHT_VELOCITY + 2]!;
        f.x = fl[base + FLIGHT_POSITION]!;
        f.y = fl[base + FLIGHT_POSITION + 1]!;
        f.z = fl[base + FLIGHT_POSITION + 2]!;
        const n = r.u16();
        const words = new Uint32Array(2 * n);
        for (let i = 0; i < words.length; i++) words[i] = r.u32();
        const doubles = new Float64Array(words.buffer);
        const looseLength = looseStateLength(doubles[0]!);
        const rest = n - looseLength;
        if (looseLength < 0 || (rest !== PART_STATE && rest !== cars[j]!.solverSize() + PART_STATE)) throw new RangeError("a keyframe's solver state is another build's");
        looses[j] = doubles.subarray(0, looseLength);
        sims[j] = doubles.subarray(looseLength);
      }
      this.flight.push(fl);
      this.memory.push(mem);
      this.course.push(course);
      this.sim.push(sims);
      this.loose.push(looses);
      return snap;
    });
    this.knockBits = new Uint8Array(this.course[0]!.knocked.length);
    const w = newWorld(cars);
    // The city alone lets intact cars sleep (`World.restSleep`).
    w.restSleep = clip.trackId === OPENWORLD_ID;
    const slots = clip.cars.map((c) => c.slot);
    w.collide = (car, k, h) => scene.collide(car, slots[k]!, h);
    w.pairHit = (a, b, hit) => this.noteHit(a, b, hit.impulse);
    this.world = w;
    this.dress = scene.dress;
    this.restoreCar = scene.restore;
    this.stored = scene.stored;
    this.restoreKnocks = scene.knocks;
    this.restoreLeans = scene.leans;
    const spec = clip.squad ? scene.guards?.() : null;
    if (clip.squad && spec && clip.squad.state.length === squadStateLength(spec.count)) {
      this.squad = new LawnGuard(spec, 0);
      this.squadState = new Float32Array(clip.squad.state.length);
      this.squadFrom = new Float64Array(2 * spec.count);
      this.squadTo = new Float64Array(2 * spec.count);
      for (const [j, c] of clip.cars.entries()) this.squadCars[c.slot] = cars[j]!;
    }
  }

  get done(): boolean {
    return this.step >= this.clip.h.length;
  }

  /**
   * The clip car the shots, the sun's shadow box and the heading follow: the clip's focus once it is on the road. A focus put away at
   * the clip's start (a cop that drops in seconds after it) is not there to frame: the first impact's car that is, until it is.
   */
  get subject(): number {
    const { focus, firstA, firstB } = this.clip;
    if (this.cars[focus]!.group.visible) return focus;
    return this.cars[firstA]!.group.visible ? firstA : firstB >= 0 ? firstB : focus;
  }

  /**
   * The dummies thrown since the last call: the clip's `ejections` as their steps ran, `car` the engine slot of the clip's
   * car (a shared empty array when none). The recording's own numbers, so every replay launches the same throws.
   */
  take(): readonly FiredEjection[] {
    if (this.fired.length === 0) return NO_EJECTIONS;
    const out = this.fired;
    this.fired = [];
    return out;
  }

  /** The figures the clip's cars ran down since the last call: its `strikes` as their steps ran, `car` the engine slot of the clip's car (a shared empty array when none). The recording's own numbers, so every replay throws the same figures. */
  takeStrikes(): readonly FigureStrike[] {
    if (this.struck.length === 0) return NO_STRIKES;
    const out = this.struck;
    this.struck = [];
    return out;
  }

  /** The torn parts and popped wheels the record woke in step `s` (of `slices` slices) by a mover the clip leaves out (or its own): woken at the same slices (`World.partStirs`). */
  private stirBodies(s: number, slices: number): void {
    const out = this.world.partStirs;
    out.length = 0;
    const runs = this.partStirRuns;
    for (const ps = this.clip.partStirs; this.partStirAt < ps.length && ps[this.partStirAt]!.step <= s; this.partStirAt++) {
      const x = ps[this.partStirAt]!;
      runs.push({ car: x.car, body: x.body, from: this.sliceNow + x.slice, end: this.sliceNow + x.slice + x.slices });
    }
    const end = this.sliceNow + slices;
    for (let k = runs.length - 1; k >= 0; k--) {
      const run = runs[k]!;
      for (let g = Math.max(run.from, this.sliceNow); g < Math.min(run.end, end); g++) out.push(g - this.sliceNow, run.car, run.body);
      if (run.end <= end) runs.splice(k, 1);
    }
    this.sliceNow = end;
  }

  /** Step `s` has run: the drivers the record threw out in it are out of their cars now (the VIP rides out with the one of his car), and the figures it ran down are queued for `takeStrikes`. */
  private fire(s: number): void {
    const list = this.clip.ejections;
    for (; this.ejectAt < list.length && list[this.ejectAt]!.step <= s; this.ejectAt++) {
      const x = list[this.ejectAt]!;
      const slot = this.clip.cars[x.e.car]!.slot;
      this.cars[x.e.car]!.driverOut = x.e.exit;
      // Live, `EjectionWatch` smashed his way out in this step, and the cars' cages fitted the steps after it without the pane.
      this.cars[x.e.car]!.smashGlass(x.e.exit);
      const vip = this.vipRide === slot;
      if (vip) this.vipRide = NO_RIDE;
      this.fired.push({ ...x.e, car: slot, own: x.own, vip });
    }
    const strikes = this.clip.strikes;
    for (; this.strikeAt < strikes.length && strikes[this.strikeAt]!.step <= s; this.strikeAt++) {
      const x = strikes[this.strikeAt]!;
      this.struck.push({ ...x.s, car: this.clip.cars[x.s.car]!.slot });
    }
  }

  /** The engine slot a VIP car code of the clip names (`CLIP_NO_CAR`: none). */
  private vipSlot(code: number): number {
    return code === CLIP_NO_CAR ? NO_RIDE : this.clip.cars[code]!.slot;
  }

  /** Before step `s` runs: the car the VIP rides in is the one the record had him in by then. */
  private rideVip(s: number): void {
    const events = this.clip.vip.events;
    for (; this.vipAt < events.length && events[this.vipAt]!.step <= s; this.vipAt++) this.vipRide = this.vipSlot(events[this.vipAt]!.car);
  }

  /** The engine slot a squad car code of the clip names (`CLIP_NO_CAR`: no car; a car the clip leaves out keeps its code, a slot no car has). */
  private squadSlot(code: number): number {
    return code === CLIP_NO_CAR ? NO_TARGET : (this.clip.cars[code]?.slot ?? code);
  }

  /** Step `s` of `h` s has run: the squad decided what the record says it did in it, then moves. */
  private followSquad(s: number, h: number): void {
    const events = this.clip.squad!.events;
    const e = this.squadEvent;
    for (; this.squadAt < events.length && events[this.squadAt]!.step <= s; this.squadAt++) {
      const x = events[this.squadAt]!;
      e.kind = x.kind;
      e.a = x.kind === SQUAD_TARGET ? this.squadSlot(x.a) : x.a;
      e.b = x.kind === SQUAD_SHOT ? this.clip.cars[x.b]!.slot : x.b;
      e.c = x.c;
      this.squad!.apply(e);
    }
    this.squad!.follow(this.squadCars, h);
  }

  private keepSquad({ guardX, guardZ }: LawnGuard): void {
    this.squadTo.set(guardX);
    this.squadTo.set(guardZ, guardX.length);
  }

  /** Every guard stands `u` of the way through the last run step (1: just where it left him); one it put somewhere else, coming out or back in, stands there. */
  private standSquad({ guardX, guardZ }: LawnGuard, u: number): void {
    const { squadFrom: from, squadTo: to } = this;
    const count = guardX.length;
    for (let i = 0; i < count; i++) {
      const x = to[i]!;
      const z = to[count + i]!;
      const left = hypot2(x - from[i]!, z - from[count + i]!) > SQUAD_PUT ? 0 : 1 - u;
      guardX[i] = x - (x - from[i]!) * left;
      guardZ[i] = z - (z - from[count + i]!) * left;
    }
  }

  /** Prop `prop` is knocked off its spot, as `RaceField.knockTo` does for a keyframe's bits (a prop the course does not have is ignored). */
  private knockProp(prop: number): void {
    const bits = this.knockBits;
    if (!this.restoreKnocks || prop >> 3 >= bits.length) return;
    bits[prop >> 3] = 1 << (prop & 7);
    this.restoreKnocks(bits);
    bits[prop >> 3] = 0;
  }

  /** Respawn every car in its keyframe-0 state, at the clip's start. */
  restart(): void {
    this.step = 0;
    this.time = 0;
    this.ejectAt = 0;
    this.strikeAt = 0;
    this.knockAt = 0;
    this.partHitAt = 0;
    this.slickAt = 0;
    this.pokeAt = 0;
    this.slick = this.clip.slick;
    this.stirAt = 0;
    this.partStirAt = 0;
    this.partStirRuns.length = 0;
    this.sliceNow = 0;
    this.fired = [];
    this.struck = [];
    this.stepAt = 0;
    this.squadAt = 0;
    this.vipAt = 0;
    this.vipRide = this.vipSlot(this.clip.vip.start);
    if (this.squad) {
      this.squadState.set(this.clip.squad!.state);
      this.squadState[1] = this.squadSlot(this.squadState[1]!);
      this.squad.restore(this.squadState);
      this.keepSquad(this.squad);
      this.squadFrom.set(this.squadTo);
    }
    // The cars go back on the sim's own poses before they are respawned (a drawn pose written back after it would undo the respawn).
    this.blend.restore();
    this.blend.forget(this.cars);
    this.headingTo.set(0, 0);
    this.firstHit = -1;
    this.pairAt.fill(-Infinity);
    this.wallAt.fill(-Infinity);
    // The last step's hardest contact belongs to the play that just ended: a restart must not hand it to the next play's sparks (`ReelDirector.run`) before its first step.
    this.world.strongest.clear();
    for (let j = 0; j < this.cars.length; j++) this.spawn(j, 0);
    const { knocked, leans } = this.course[0]!;
    this.restoreKnocks?.(knocked);
    this.restoreLeans?.(leans);
    foldHeading(this.headingTo, this.cars[this.subject]!, 0);
    this.headingFrom.copy(this.headingTo);
    this.heading.copy(this.headingTo);
    this.aliveA = this.cars[this.clip.firstA]!.deform.drivetrainAlive;
    this.key = 1;
  }

  /**
   * Run recorded steps until `time` reaches `until` (clip s) or the clip ends: the step `until` falls in runs, and
   * `present` draws `until` between the pose before it and the one it left. With `deadline` (a `performance.now()`
   * ms), also stop once it passes after at least one step, to resume next call.
   */
  advanceTo(until: number, deadline = Infinity): void {
    this.blend.restore();
    if (this.squad) this.standSquad(this.squad, 1);
    const { clip, cars } = this;
    const nc = cars.length;
    const saved = HANDLING.realism;
    HANDLING.realism = clip.realism;
    // The recording's activation, not this browser's: put back after the steps.
    const savedEpicenter = epicenterValues();
    if (clip.epicenter) loadEpicenter(clip.epicenter);
    else EPICENTER.on = 0;
    const ground = activeGround();
    const savedSlick = ground.slick;
    ground.setSlick(this.slick);
    const s0 = this.step;
    while (this.step < clip.h.length && this.time < until - 1e-9 && (this.step === s0 || performance.now() < deadline)) {
      const s = this.step;
      this.stepAt = this.time;
      this.rideVip(s);
      this.blend.begin(cars);
      for (const gs = clip.slicks; this.slickAt < gs.length && gs[this.slickAt]!.step <= s; this.slickAt++) ground.setSlick((this.slick = gs[this.slickAt]!.slick));
      for (const ps = clip.pokes; this.pokeAt < ps.length && ps[this.pokeAt]!.step <= s; this.pokeAt++) this.poke(ps[this.pokeAt]!);
      // The cars the record put on a spot in this step (a respawn, a wake, a put-away) go there respawned, as live placement resets even an intact car (a folded mirror): the one thing the replay cannot drive.
      while (this.key < clip.keyStep.length && clip.keyStep[this.key]! <= s) {
        if (clip.keyStep[this.key] === s) for (let j = 0; j < nc; j++) if ((clip.keyCars[this.key]! >>> j) & 1) this.spawn(j, this.key);
        this.key++;
      }
      // The props a car the clip leaves out knocked off their spot in this step: gone before the clip's cars reach them, as in the record. (A clip car at one in the same step would have knocked it itself.)
      for (const ks = clip.knocks; this.knockAt < ks.length && ks[this.knockAt]!.step <= s; this.knockAt++) this.knockProp(ks[this.knockAt]!.prop);
      // The hits from the dummies' world the live sim applied before this step (`HighlightClip.partHits`): applied here, with no Rapier.
      for (const ph = clip.partHits; this.partHitAt < ph.length && ph[this.partHitAt]!.step <= s; this.partHitAt++) {
        const x = ph[this.partHitAt]!;
        cars[x.car]?.hitPart(x.part, x.energy, _push.set(x.px, x.py, x.pz));
      }
      // The sleeping wrecks the record woke in this step by a mover the clip leaves out (or its own): woken at the same slice (`World.stirs`).
      const stirs = this.world.stirs;
      stirs.length = 0;
      for (const ss = clip.stirs; this.stirAt < ss.length && ss[this.stirAt]!.step <= s; this.stirAt++) if (ss[this.stirAt]!.step === s) stirs.push(ss[this.stirAt]!.slice, ss[this.stirAt]!.car);
      this.stirBodies(s, (clip.shape[s]! & 7) + 1);
      const h = clip.h[s]!;
      const inp = clip.inputs;
      const d = this.input;
      for (let j = 0; j < nc; j++) {
        const o = (s * nc + j) * INPUT_BYTES;
        // The pedals the live sim ran: `applyDrive` puts them on the grid the clip stores them on (`THROTTLE_STEPS`, `BRAKE_STEPS`).
        d.throttle = ((inp[o]! << 24) >> 24) / THROTTLE_STEPS;
        d.steer = ((inp[o + 1]! << 24) >> 24) / THROTTLE_STEPS;
        d.brake = inp[o + 2]! / BRAKE_STEPS;
        d.ebrake = (inp[o + 3]! & 1) !== 0;
        d.boost = (inp[o + 3]! & 2) !== 0;
        d.neutral = (inp[o + 3]! & 8) !== 0;
        cars[j]!.ghost = (inp[o + 3]! & 16) !== 0;
        applyDrive(cars[j]!, d, h, inp[o + 3]! & 4 ? DRAFT.top : 1, (inp[o + 3]! & 32) !== 0);
      }
      // A car standing at its put-away spot is the one the live sim left unstepped (`EPICENTER.storedSkip`: `RaceDirector.putAway` stands it there, nothing else does): a replay skips it too.
      if (this.stored) for (let j = 0; j < nc; j++) cars[j]!.stored = this.stored(clip.cars[j]!.slot, cars[j]!.group.position.x, cars[j]!.group.position.z);
      // The schedule the live world ran this step on, and the cars it ran as lone cars: they depend on every car in it, the clip's or not.
      this.world.plan = clip.shape[s]!;
      this.world.planLoners = clip.lone[s]!;
      stepWorld(this.world, h);
      settleStep(cars, h, clip.bleed);
      this.fire(s);
      if (this.squad) {
        this.squadFrom.set(this.squadTo);
        this.followSquad(s, h);
        this.keepSquad(this.squad);
      }
      // A cluster opened by a kill: the struck car's drivetrain dying is the impact.
      const a = cars[clip.firstA]!;
      if (clip.firstB < 0 && this.aliveA && !a.deform.drivetrainAlive) this.markHit();
      this.aliveA = a.deform.drivetrainAlive;
      this.time += h;
      this.step++;
      this.blend.end(cars);
      this.headingFrom.copy(this.headingTo);
      foldHeading(this.headingTo, this.cars[this.subject]!, h);
    }
    ground.setSlick(savedSlick);
    loadEpicenter(savedEpicenter);
    HANDLING.realism = saved;
  }

  private poke({ car, kind, a, b, c }: ClipPoke): void {
    const body = this.cars[car]!;
    if (kind === POKE.door) body.setDoorOpen(a, b);
    else if (kind === POKE.shove) body.shove(a, b, c);
    else if (body.glassPanes[a]) body.hitGlass(body.glassPanes[a].name);
  }

  /**
   * Every car drawn at clip time `until`, inside the last run step (as `advanceTo` leaves it): through the blend live play draws
   * with (`PoseBlend`: the group, the class body, the hubs, the torn parts and popped wheels, the crush skin), between the pose before
   * that step and the one it left, so a frame inside a step moves every drawn part on instead of repeating the last step's. A car the
   * step placed (> `TELEPORT`) stays where it landed. The engine's frame hands the sim's own poses back (`PoseBlend.restore`) once it
   * has drawn them, and so does the next `advanceTo`: the replay itself never runs from a drawn pose.
   */
  present(until: number): void {
    this.blend.restore();
    const span = this.time - this.stepAt;
    const u = span > 1e-9 ? Math.min(1, Math.max(0, (until - this.stepAt) / span)) : 1;
    this.blend.present(this.cars, u);
    if (this.squad) this.standSquad(this.squad, u);
    this.heading.lerpVectors(this.headingFrom, this.headingTo, u).normalize();
  }

  /** The course's wall or a prop touched the clip's car in race slot `slot`, closing at `closing` m/s (`RaceField.onWallHit`). */
  noteWall(slot: number, closing: number): void {
    const c = this.clip;
    const j = c.cars.findIndex((x) => x.slot === slot);
    if (j < 0) return;
    const counts = countsAsImpact(this.time - this.wallAt[j]!, closing);
    this.wallAt[j] = this.time;
    if (counts && c.firstB < 0 && j === c.firstA) this.markHit();
  }

  /** The recorded first impact's pair touched at `closing` m/s. */
  private noteHit(a: number, b: number, closing: number): void {
    const { firstA, firstB } = this.clip;
    const k = a * this.cars.length + b;
    const counts = countsAsImpact(this.time - this.pairAt[k]!, closing);
    this.pairAt[k] = this.time;
    if (counts && ((a === firstA && b === firstB) || (a === firstB && b === firstA))) this.markHit();
  }

  private markHit(): void {
    if (this.firstHit < 0 && this.time >= this.watchFrom) this.firstHit = this.time;
  }

  /** Car `j` respawned as keyframe `k` has it: pose and motion, then a wreck's dents, parts (the torn ones where they lay), lamps, glass and solver state. */
  private spawn(j: number, k: number): void {
    // Dressing the car arms its engine's kill travel by the realism in force: the recording's, not this viewer's slider.
    const own = HANDLING.realism;
    HANDLING.realism = this.clip.realism;
    try {
      this.respawn(j, k);
    } finally {
      HANDLING.realism = own;
    }
  }

  private respawn(j: number, k: number): void {
    const car = this.cars[j]!;
    const f = this.keys[k]!.cars[j]!;
    car.spawnFacing(f.x, f.z, f.yaw, 0);
    this.dress(car);
    // The recording's crumple settings, not this browser's HUD (a wreck's own come back with its net state).
    car.deform.squash = this.clip.squash;
    car.deform.buckle = this.clip.buckle;
    car.deform.setMode(this.clip.deformMode);
    car.group.visible = true;
    this.pose(j, k);
    car.crashed = f.crashed;
    const sim = this.sim[k]![j];
    if (f.wreck) car.writeNetState(f.deform, f.parts);
    if (sim) {
      const solver = sim.length - PART_STATE;
      if (solver > 0) car.solverState(sim.subarray(0, solver), true);
      car.partState(sim.subarray(solver), true);
      // After the net state, which throws each torn part off the car afresh: back where the record had it, moving as it moved.
      car.looseState(this.loose[k]![j]!, true);
    }
    // The net state of a car that is no wreck (one with a part torn off) carries no crumple settings: the recording's again.
    car.deform.squash = this.clip.squash;
    car.deform.buckle = this.clip.buckle;
    car.deform.setMode(this.clip.deformMode);
    // What it touches: a wreck on its masses touches what its hubs' last slice left (read again with its wreck state back: `pose` read it as an
    // intact car), any other what the recorded step's last slice left it (`DeformableCar.contact`).
    car.restoreContact();
    car.contact(this.flight[k]!, j * FLIGHT, true);
    if (f.falling) beginFakeFall(car, true);
  }

  /** Pose, motion, drift and flight state from keyframe `k`'s frame of car `j` (the flight block's doubles, not the wire's). */
  private pose(j: number, k: number): void {
    const car = this.cars[j]!;
    const f = this.keys[k]!.cars[j]!;
    car.driverOut = EXIT_PANES[f.driverOut] ?? null;
    // The weight borne on a car by the riders that stepped after it is the replay world's: the flight block restores it there, at the car's place in the clip.
    car.surfaces = this.world.surfaces;
    car.slot = j;
    car.flight(this.flight[k]!, j * FLIGHT, true);
    // A car put away (traffic, a cop waiting off the course) is hidden where it waits, as in the record, until a keyframe puts it on the road.
    car.group.visible = !this.stored?.(this.clip.cars[j]!.slot, f.x, f.z);
    this.restoreCar?.(this.clip.cars[j]!.slot, this.memory[k]!, j * MEMORY);
    car.speed = hypot2(car.velocity.x, car.velocity.z);
    car.refreshBasis();
    car.deform.bindKinematic(car.group, car.velocity, car.angular);
  }
}
