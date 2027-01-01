import type * as THREE from "three";
import { hypot3 } from "../kernel/physics-core.js";
import { EFFECT } from "../present/effect-synth.ts";
import { POOF_LOG } from "../present/engine-fx.ts";
import { BODY_HIT_FLOATS, BODY_HIT_LOG } from "../present/ragdoll-step.ts";
import { SLOTS } from "../present/ragdoll-config.ts";
import { SPOUT } from "../present/water-spray.ts";
import { surfaceSoundMat, type EffectEvent, type HitEvent, type ScrapeEvent, type SoundMat } from "../present/hit-sound.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { flapInto } from "../vehicle/car-wear.ts";
import { LOOSE_BODIES, PART_SLOTS } from "../vehicle/part-state.ts";
import type { SkidMarks } from "../present/engine-marks.ts";
import { SURFACE_IDS } from "../world/catalog.ts";
import { activeGround } from "../world/ground.ts";

/** What the effects feed plays into: `GameAudio`. A `HitEvent`, `EffectEvent` or `ScrapeEvent` is only read during the call, so the feed reuses one of each. */
export interface EffectSink {
  effect(e: EffectEvent): void;
  hit(e: HitEvent): void;
  scrape(e: ScrapeEvent): void;
}

/** The calls by which what happens in the city is heard. */
export type CitySounds = Pick<AudioEffects, "cityEffect" | "cityHit" | "cityLanding">;

/** What hears the city. */
type CityEar = {
  /** The camera's `matrixWorld.elements` (its place at 12 to 14), null while the city is not heard: sound is off, or a clip plays. */
  eye(): ArrayLike<number> | null;
  /** Whether a building stands between two points. */
  wallBetween(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean;
};

/** A flying or sliding body of a car: a torn part or a popped wheel. */
type EffectBody = { object: { matrixWorld: THREE.Matrix4 }; velocity: THREE.Vector3; shape: { airborne: boolean; asleep: boolean } };

/** A detachable part: its hinge state (a swing is a door, the hood or the lid), and the body it becomes once torn off. */
export type EffectPart = EffectBody & { detached: boolean; folding: boolean; held: boolean; hingeT: number; mirror: boolean; swing: { omega: number; latched: boolean; load: number } | null };

export type EffectWheel = EffectBody & { loose: boolean };

/** What the feed reads of a car: the state its effects already make (strokes, crush, part and wheel state, the springs), never written. A `DeformableCar` has all of it. */
export type EffectCar = {
  velocity: THREE.Vector3;
  stored: boolean;
  group: { position: THREE.Vector3; visible: boolean };
  scratches: { count: number; version: number; newestSeverity(): number };
  deform: { crushAmount: number };
  partList: readonly EffectPart[];
  wheelList: readonly EffectWheel[];
  suspension: { offset: ArrayLike<number>; room: number };
  wheels: readonly { matrixWorld: THREE.Matrix4 }[];
  flapSpeed: number;
};

/** A paint stroke made or lengthened sounds at most this often (s) a car, with the stroke's severity. */
const SCRATCH_GAP_S = 0.1;
/** Crush growing by this much (m) in a frame is a dent being made; it is at full strength at `CRUSH_FULL_M`; a car bends at most this often (s). */
const CRUSH_MIN_M = 0.004;
const CRUSH_FULL_M = 0.1;
const BEND_GAP_S = 0.15;
/** A part or wheel loose in the world sounds when it lands at this speed (m/s) or more, and scrapes while it slides at it. */
const LOOSE_MIN_MPS = 1.5;
/** A loose part or wheel lands at most this often (s): a panel skittering over bumps is one sound, not one a hop. */
const LOOSE_GAP_S = 0.15;
/** A part sliding or a hung panel dragging presses this hard (0-1). */
const SLIDE_FORCE = 0.35;
const DRAG_FORCE = 0.4;
/** A hub scraping the ground presses this hard (0-1). */
const HUB_FORCE = 0.7;
/** A swinging part creaks while it turns at this rate (rad/s) or more, full at `CREAK_FULL_RATE`, at most every `CREAK_GAP_S`; a hung panel creaks while the wind flaps it by `FLAP_MIN_RAD` or more, full at `FLAP_FULL_RAD`. */
const CREAK_MIN_RATE = 0.3;
const CREAK_FULL_RATE = 3;
const CREAK_GAP_S = 0.22;
const FLAP_MIN_RAD = 0.05;
const FLAP_FULL_RAD = 0.3;
/** The energy (J) the stop takes at which a swing's dink is full. */
const DINK_FULL_J = 20;
/** A swing's stop dinks at most this often (s): a door ground along a wall past its stop is not a hammer. */
const DINK_GAP_S = 0.12;
/** A part wedged against something loads its stop on every step: the blows less than `DINK_REST_S` apart are one, and only one `DINK_OVER` times as hard as the hardest of them dinks again. */
const DINK_REST_S = 0.5;
const DINK_OVER = 2;
/**
 * A spring compressing this fast (m/s) beyond its own ride over the last `RIDE_TAU_S` is a bump (a landing, a kerb strike): it squeaks from `SQUEAK_RATE`, and from `RATTLE_RATE` over `RATTLE_MIN_SPEED` m/s rattles the chassis. Cornering and banking move a spring at 0.2-0.5 m/s for a second: that is the ride, not a bump.
 * Onto the bump stop at `KNOCK_RATE` (the spring's own rate: the stop is the event) it knocks. Each at most this often (s).
 */
const SQUEAK_RATE = 0.8;
const RATTLE_RATE = 1.6;
const KNOCK_RATE = 0.4;
const RATTLE_MIN_SPEED = 3;
const RIDE_TAU_S = 0.12;
const SQUEAK_GAP_S = 0.4;
const RATTLE_GAP_S = 0.2;
const KNOCK_GAP_S = 0.12;
/** A corner within this share of its bump room is on the stop. */
const STOP_SHARE = 0.97;
/** A spark shower of this many sparks is at full strength; showers sound at most this often (s). */
const SPARKS_FULL = 56;
const SPARK_GAP_S = 0.05;
/** A body that changed speed by this much (m/s) beyond the skin's own `HIT_DV` is at full strength. */
const BODY_HIT_FULL_MPS = 10;
const BODY_HIT_FLOOR = 0.3;
/** A dummy thuds at most this often (s). */
const BODY_GAP_S = 0.1;
/** A move of more than this (m) in a frame is a placement, not a flight. */
const TELEPORT_M = 2;
/** Scrape ids of the effects' own contacts, clear of the contact feed's (which count up from 1). */
const ID_HUB = 1 << 20;
const ID_DRAG = 2 << 20;
const ID_SLIDE = 3 << 20;
const ID_WATER = 4 << 20;
/** Water off a broken hydrant hisses as the rustle loop does at this slide (m/s), its top open. */
const WATER_MPS = 15;

/** What the feed reads of the marks' wheel slots (`SkidMarks.wheels`): a bare hub's scrape, where it is and how it slides. */
type HubWheels = Pick<SkidMarks["wheels"], "scrape" | "surface" | "px" | "py" | "pz" | "vx" | "vz">;

/** What sounds at a wall is heard from this far (m) before it: not from behind that wall. */
const OFF_THE_WALL = 0.3;
/** Ground that something small lands in without a sound of its own: a hit of rubber at this speed (m/s) at full strength. */
const SOFT: Partial<Record<SoundMat, true>> = { grass: true, dirt: true, sand: true, mud: true, gravel: true };
const SOFT_LANDING = 3.75;

const _hit: HitEvent = { impulse: 0, x: 0, y: 0, z: 0, a: "fibreglass", b: "asphalt" };
/** The city's own events: only they know of walls. */
const _cityFx: EffectEvent = { kind: 0, strength: 0, x: 0, y: 0, z: 0, seed: 0, behindWall: false };
const _cityHit: HitEvent = { impulse: 0, x: 0, y: 0, z: 0, a: "steel", b: "steel", behindWall: false };
/** The effect and scrape being handed to the sink: reused, so no double is boxed to cross each call. */
const _fx: EffectEvent = { kind: 0, strength: 0, x: 0, y: 0, z: 0, seed: 0 };
const _scrape: ScrapeEvent = { id: 0, speed: 0, force: 0, x: 0, y: 0, z: 0, a: "steel", b: "steel" };
/** Slot 0: the sim seconds the springs are read over this frame (`hearWheels`); slot 1: the share of the ride a spring follows in them. Typed slots, so no double is boxed to cross the call. */
const _wheelDt = new Float64Array(2);

/** The kind of thud a surface gives a body: paving's, loose ground's or grass's. */
function thudOn(surface: SoundMat): number {
  if (surface === "concrete" || surface === "asphalt" || surface === "stone" || surface === "steel") return EFFECT.thudHard;
  if (surface === "gravel" || surface === "sand" || surface === "dirt" || surface === "mud") return EFFECT.thudLoose;
  return EFFECT.thudSoft;
}

/** The surface under the point (x, y, z) of `p`: handed to the ground as the object, so no double crosses a call. */
function surfaceUnder(p: { x: number; y: number; z: number }): SoundMat {
  return surfaceSoundMat(activeGround().surfaceAtPoint(p));
}

/**
 * Sounds for the effects the game already makes, read where they are made and before any effects-tier gate (the audio pass runs with audio on at every tier): the spark log of
 * `SparkSystem` (the contact's own count, whatever the particle density or the camera sees), the skin's give of a body that hit (`RagdollStepper.hits`), each car's new paint strokes and growing crush, parts that tore off or fly and slide, hung panels that drag, a hub that
 * scrapes (`SkidMarks.wheels`), the hinges' swing and stop, and the springs' compression. Plays through `HitSound`'s voices, panners and slow-mo (the Crashes bus).
 */
export class AudioEffects {
  private readonly sink: EffectSink;
  private readonly city: CityEar | null;
  private t = 0;
  private readonly primed = new Uint8Array(MAX_CARS);
  private readonly at = new Float64Array(MAX_CARS * 3);
  private readonly scratchVersion = new Int32Array(MAX_CARS);
  private readonly scratchCount = new Int32Array(MAX_CARS);
  private readonly scratchAt = new Float64Array(MAX_CARS).fill(-Infinity);
  private readonly crush = new Float64Array(MAX_CARS);
  private readonly bendAt = new Float64Array(MAX_CARS).fill(-Infinity);
  private readonly wasDetached = new Uint8Array(MAX_CARS * PART_SLOTS);
  private readonly dinkAt = new Float64Array(MAX_CARS * PART_SLOTS).fill(-Infinity);
  /** When a swing's stop last took anything, and the hardest blow (J) since it last rested. */
  private readonly stopAt = new Float64Array(MAX_CARS * PART_SLOTS).fill(-Infinity);
  private readonly stopMost = new Float64Array(MAX_CARS * PART_SLOTS);
  private readonly bodyAt = new Float64Array(SLOTS).fill(-Infinity);
  private readonly looseAt = new Float64Array(MAX_CARS * LOOSE_BODIES).fill(-Infinity);
  private readonly creakAt = new Float64Array(MAX_CARS * PART_SLOTS).fill(-Infinity);
  private readonly swingLoad = new Float64Array(MAX_CARS * PART_SLOTS);
  private readonly wasAir = new Uint8Array(MAX_CARS * LOOSE_BODIES);
  /** Per loose body, the speed (m/s) it was falling at last frame: a landing is heard at it. */
  private readonly looseFall = new Float64Array(MAX_CARS * LOOSE_BODIES);
  private readonly compression = new Float64Array(MAX_CARS * 4);
  /** Per wheel, the compression rate (m/s) its ride has settled to: the slow roll and pitch of cornering, which a bump is measured against. */
  private readonly ride = new Float64Array(MAX_CARS * 4);
  private readonly squeakAt = new Float64Array(MAX_CARS * 4).fill(-Infinity);
  private readonly rattleAt = new Float64Array(MAX_CARS).fill(-Infinity);
  private readonly knockAt = new Float64Array(MAX_CARS).fill(-Infinity);
  private sparkAt = -Infinity;
  private readonly seedState = Int32Array.of(1);

  /** `city`: null where there is none to hear. */
  constructor(sink: EffectSink, city: CityEar | null = null) {
    this.sink = sink;
    this.city = city;
  }

  /** The one way for something that happens in the city to be heard, called at its moment: one-shot `kind` (`EFFECT`) at `strength` 0-1 at (x, y, z). */
  cityEffect(kind: number, strength: number, x: number, y: number, z: number): void {
    if (!this.placeInCity(_cityFx, x, y, z)) return;
    _cityFx.kind = kind;
    _cityFx.strength = strength;
    _cityFx.seed = this.next();
    this.sink.effect(_cityFx);
  }

  /** As `cityEffect`, for `a` that meets `b` at `speed` m/s, as a car's hit of that speed sounds: what weighs little is given less. */
  cityHit(a: SoundMat, b: SoundMat, speed: number, x: number, y: number, z: number): void {
    if (!this.placeInCity(_cityHit, x, y, z)) return;
    _cityHit.a = a;
    _cityHit.b = b;
    _cityHit.impulse = speed;
    this.sink.hit(_cityHit);
  }

  /** Something small comes down on `surface`: as one-shot `kind` where that is hard, else as the ground gives. */
  cityLanding(kind: number, strength: number, surface: SoundMat, x: number, y: number, z: number): void {
    if (SOFT[surface] === true) this.cityHit("rubber", surface, strength * SOFT_LANDING, x, y, z);
    else this.cityEffect(kind, strength, x, y, z);
  }

  /** Puts `event` at (x, y, z), behind a wall or not; false while the city is not heard. */
  private placeInCity(event: EffectEvent | HitEvent, x: number, y: number, z: number): boolean {
    const eye = this.city?.eye();
    if (!eye) return false;
    event.x = x;
    event.y = y;
    event.z = z;
    const dx = x - eye[12]!;
    const dy = y - eye[13]!;
    const dz = z - eye[14]!;
    const share = 1 - Math.min(1, OFF_THE_WALL / Math.max(hypot3(dx, dy, dz), OFF_THE_WALL));
    event.behindWall = this.city!.wallBetween(eye[12]!, eye[13]!, eye[14]!, eye[12]! + share * dx, eye[13]! + share * dy, eye[14]! + share * dz);
    return true;
  }

  /** Forgets what each car looked like last frame, and the showers and hits logged since: audio is off, or the scene changed. */
  clear(sparks: { poofs: number }, bodies: { bodyHits: number }): void {
    this.primed.fill(0);
    sparks.poofs = 0;
    bodies.bodyHits = 0;
  }

  /**
   * Slot 0: the sim seconds the springs moved this frame (the pacer's slices: 0 on a 240 Hz frame that ran none), set by the engine before `frame`, so a spring's rate is not read as 0 and then 3x;
   * -1: the frame's `dt * rate` (a reel, a client's mirror). A typed slot, not a parameter or a number field: a double crossing the call, or a field changing kind, would be boxed every frame.
   */
  readonly moved = Float64Array.of(-1);

  /**
   * Once a frame, `dt` wall s at presented-time `rate` (0: the sim stands still): the sparks and body hits since the last frame, and per car what its effects did. `wheels`: `SkidMarks.wheels` of the cars
   * (four slots a car, in `cars`' order); `sparks` and `bodies` are the logs `SparkSystem` and `RagdollStepper` fill, emptied here.
   */
  frame(dt: number, rate: number, cars: readonly EffectCar[], wheels: HubWheels, sparks: { poofLog: Float32Array; poofs: number }, bodies: { bodyHitLog: Float32Array; bodyHits: number }): void {
    this.t += dt;
    this.hearSparks(sparks);
    this.hearBodies(bodies);
    const simDt = dt * Math.max(0, rate);
    if (simDt <= 0) return;
    _wheelDt[0] = this.moved[0]! >= 0 ? this.moved[0]! : simDt;
    _wheelDt[1] = 1 - Math.exp(-_wheelDt[0]! / RIDE_TAU_S);
    for (let i = 0; i < cars.length && i < MAX_CARS; i++) {
      const car = cars[i]!;
      if (car.stored || !car.group.visible) {
        this.primed[i] = 0;
        continue;
      }
      if (!this.placed(i, car)) continue;
      this.hearScratches(i, car);
      this.hearCrush(i, car);
      this.hearParts(i, car);
      if (_wheelDt[0]! > 0) this.hearWheels(i, car);
    }
    this.hearHubs(cars, wheels);
  }

  /** Each spout of `spouts` (`WaterSpray.spouts`) that runs hisses at its foot this frame, by its flow; one no longer heard here fades out. */
  hearWater(spouts: Float64Array): void {
    for (let at = 0; at < spouts.length; at += SPOUT.size) {
      if (spouts[at + SPOUT.flow]! <= 0) continue;
      _scrape.id = ID_WATER + at;
      _scrape.speed = WATER_MPS;
      _scrape.force = spouts[at + SPOUT.flow]!;
      _scrape.x = spouts[at + SPOUT.x]!;
      _scrape.y = spouts[at + SPOUT.y]!;
      _scrape.z = spouts[at + SPOUT.z]!;
      _scrape.a = "water";
      _scrape.b = "stone";
      this.sink.scrape(_scrape);
    }
  }

  /** The next variation seed, kept to 30 bits so it crosses a call as a small integer, not a boxed double. */
  private next(): number {
    const s = this.seedState;
    s[0] = Math.imul(s[0]!, 1664525) + 1013904223;
    return s[0]! & 0x3fffffff;
  }

  /** Whether car `i` is where it was a frame ago (not a placement), priming its state on the first frame it is seen. */
  private placed(i: number, car: EffectCar): boolean {
    const { x, y, z } = car.group.position;
    const dx = x - this.at[i * 3]!;
    const dy = y - this.at[i * 3 + 1]!;
    const dz = z - this.at[i * 3 + 2]!;
    this.at[i * 3] = x;
    this.at[i * 3 + 1] = y;
    this.at[i * 3 + 2] = z;
    if (this.primed[i] === 1 && dx * dx + dy * dy + dz * dz <= TELEPORT_M * TELEPORT_M) return true;
    this.primed[i] = 1;
    this.prime(i, car);
    return false;
  }

  /** Car `i`'s state as it is now, so what it holds is not heard as made this frame. */
  private prime(i: number, car: EffectCar): void {
    this.scratchVersion[i] = car.scratches.version;
    this.scratchCount[i] = car.scratches.count;
    this.crush[i] = car.deform.crushAmount;
    const parts = car.partList;
    for (let p = 0; p < PART_SLOTS; p++) {
      const part = parts[p];
      this.wasDetached[i * PART_SLOTS + p] = part?.detached ? 1 : 0;
      this.swingLoad[i * PART_SLOTS + p] = part?.swing?.load ?? 0;
      this.wasAir[i * LOOSE_BODIES + p] = 1;
      this.looseFall[i * LOOSE_BODIES + p] = 0;
    }
    for (let w = 0; w < 4; w++) {
      this.compression[i * 4 + w] = -car.suspension.offset[w]!;
      this.ride[i * 4 + w] = 0;
      this.wasAir[i * LOOSE_BODIES + PART_SLOTS + w] = 1;
      this.looseFall[i * LOOSE_BODIES + PART_SLOTS + w] = 0;
    }
  }

  /** The sparks of each shower since the last frame: one zing a frame, by the biggest. */
  private hearSparks(sparks: { poofLog: Float32Array; poofs: number }): void {
    let big = -1;
    for (let k = 0; k < sparks.poofs && k < POOF_LOG; k++) if (big < 0 || sparks.poofLog[k * 4 + 3]! > sparks.poofLog[big * 4 + 3]!) big = k;
    const count = big < 0 ? 0 : sparks.poofLog[big * 4 + 3]!;
    const o = big * 4;
    sparks.poofs = 0;
    if (count <= 0 || this.t - this.sparkAt < SPARK_GAP_S) return;
    this.sparkAt = this.t;
    _fx.kind = EFFECT.spark;
    _fx.strength = Math.min(1, Math.max(0, count / SPARKS_FULL));
    _fx.x = sparks.poofLog[o]!;
    _fx.y = sparks.poofLog[o + 1]!;
    _fx.z = sparks.poofLog[o + 2]!;
    _fx.seed = this.next();
    this.sink.effect(_fx);
  }

  /** Each doll that hit a surface since the last frame (the log holds its hardest hit): a thud by the surface under it, by how hard it hit, at most every `BODY_GAP_S` a doll. */
  private hearBodies(bodies: { bodyHitLog: Float32Array; bodyHits: number }): void {
    const log = bodies.bodyHitLog;
    for (let k = 0; k < bodies.bodyHits && k < BODY_HIT_LOG; k++) {
      const o = k * BODY_HIT_FLOATS;
      const slot = log[o + 4]! | 0;
      if (slot < 0 || slot >= SLOTS || this.t - this.bodyAt[slot]! < BODY_GAP_S) continue;
      this.bodyAt[slot] = this.t;
      _fx.x = log[o]!;
      _fx.y = log[o + 1]!;
      _fx.z = log[o + 2]!;
      _fx.kind = thudOn(surfaceUnder(_fx));
      _fx.strength = Math.min(1, Math.max(0, BODY_HIT_FLOOR + (1 - BODY_HIT_FLOOR) * (log[o + 3]! / BODY_HIT_FULL_MPS)));
      _fx.seed = this.next();
      this.sink.effect(_fx);
    }
    bodies.bodyHits = 0;
  }

  /** A stroke made or lengthened on car `i`'s paint since the last frame: a scratch, by its severity. */
  private hearScratches(i: number, car: EffectCar): void {
    const s = car.scratches;
    const changed = s.version !== this.scratchVersion[i]! && s.count > 0 && s.count >= this.scratchCount[i]!;
    this.scratchVersion[i] = s.version;
    this.scratchCount[i] = s.count;
    if (!changed || this.t - this.scratchAt[i]! < SCRATCH_GAP_S) return;
    this.scratchAt[i] = this.t;
    const at = car.group.position;
    _fx.kind = EFFECT.scratch;
    _fx.strength = s.newestSeverity();
    _fx.x = at.x;
    _fx.y = at.y;
    _fx.z = at.z;
    _fx.seed = this.next();
    this.sink.effect(_fx);
  }

  /** Car `i`'s crush deepened since the last frame: a bend, by how much. */
  private hearCrush(i: number, car: EffectCar): void {
    const now = car.deform.crushAmount;
    const grew = now - this.crush[i]!;
    this.crush[i] = now;
    if (!(grew >= CRUSH_MIN_M) || this.t - this.bendAt[i]! < BEND_GAP_S) return;
    this.bendAt[i] = this.t;
    const at = car.group.position;
    _fx.kind = EFFECT.bend;
    _fx.strength = Math.min(1, Math.max(0, grew / CRUSH_FULL_M));
    _fx.x = at.x;
    _fx.y = at.y;
    _fx.z = at.z;
    _fx.seed = this.next();
    this.sink.effect(_fx);
  }

  /** Car `i`'s parts: one that tore off snaps, then lands and slides as a body; a hung panel drags; a swing creaks as it turns and dinks when the stop takes its blow; a panel flapping in the wind creaks. */
  private hearParts(i: number, car: EffectCar): void {
    const parts = car.partList;
    for (let p = 0; p < PART_SLOTS && p < parts.length; p++) {
      const part = parts[p]!;
      const slot = i * PART_SLOTS + p;
      const body = i * LOOSE_BODIES + p;
      if (part.detached) {
        if (this.wasDetached[slot] === 0) {
          _fx.strength = part.mirror ? 0.5 : 1;
          this.emit(EFFECT.snap, part.object.matrixWorld.elements);
        }
        this.wasDetached[slot] = 1;
        this.loose(body, part, part.mirror ? "plastic" : "fibreglass");
        continue;
      }
      this.wasDetached[slot] = 0;
      this.looseFall[body] = 0;
      if (!part.held && part.swing === null && !part.folding) continue;
      const e = part.object.matrixWorld.elements;
      if (part.held) this.dragPart(slot, car, e);
      if (part.swing !== null) this.hearSwing(slot, part, e);
      else if (part.folding) this.hearFlap(slot, car, part, e);
    }
  }

  private dragPart(slot: number, car: EffectCar, e: ArrayLike<number>): void {
    const speed = Math.sqrt(car.velocity.x * car.velocity.x + car.velocity.z * car.velocity.z);
    if (speed < LOOSE_MIN_MPS) return;
    _scrape.id = ID_DRAG + slot;
    _scrape.speed = speed;
    _scrape.force = DRAG_FORCE;
    _scrape.x = e[12]!;
    _scrape.y = e[13]!;
    _scrape.z = e[14]!;
    _scrape.a = "fibreglass";
    _scrape.b = surfaceUnder(_scrape);
    this.sink.scrape(_scrape);
  }

  private hearSwing(slot: number, part: EffectPart, e: ArrayLike<number>): void {
    const h = part.swing!;
    const energy = h.load - this.swingLoad[slot]!;
    this.swingLoad[slot] = h.load;
    if (energy > 0) {
      const most = this.t - this.stopAt[slot]! < DINK_REST_S ? this.stopMost[slot]! : 0;
      this.stopAt[slot] = this.t;
      this.stopMost[slot] = Math.max(most, energy);
      if (energy >= DINK_OVER * most && this.t - this.dinkAt[slot]! >= DINK_GAP_S) {
        this.dinkAt[slot] = this.t;
        _fx.strength = Math.min(1, energy / DINK_FULL_J);
        this.emit(EFFECT.dink, e);
      }
    }
    const rate = Math.abs(h.omega);
    if (h.latched || rate < CREAK_MIN_RATE || this.t - this.creakAt[slot]! < CREAK_GAP_S) return;
    this.creakAt[slot] = this.t;
    _fx.strength = Math.min(1, Math.max(0, rate / CREAK_FULL_RATE));
    this.emit(EFFECT.creak, e);
  }

  private hearFlap(slot: number, car: EffectCar, part: EffectPart, e: ArrayLike<number>): void {
    flapInto(car, part, _fx);
    if (_fx.strength < FLAP_MIN_RAD || this.t - this.creakAt[slot]! < CREAK_GAP_S) return;
    this.creakAt[slot] = this.t;
    _fx.strength = Math.min(1, _fx.strength / FLAP_FULL_RAD);
    this.emit(EFFECT.creak, e);
  }

  /** Plays effect `kind` at the translation of the world matrix elements `e` (12 to 14), at the strength already in `_fx`. */
  private emit(kind: number, e: ArrayLike<number>): void {
    _fx.kind = kind;
    _fx.x = e[12]!;
    _fx.y = e[13]!;
    _fx.z = e[14]!;
    _fx.seed = this.next();
    this.sink.effect(_fx);
  }

  /** A torn part or popped wheel in the world: each landing hits the surface under it at the speed it came down (at most every `LOOSE_GAP_S`); each slide on it scrapes. */
  private loose(body: number, thing: EffectBody, mat: SoundMat): void {
    const e = thing.object.matrixWorld.elements;
    const v = thing.velocity;
    const flat = Math.sqrt(v.x * v.x + v.z * v.z);
    const air = thing.shape.airborne;
    if (this.wasAir[body] === 1 && !air && this.looseFall[body]! >= LOOSE_MIN_MPS && this.t - this.looseAt[body]! >= LOOSE_GAP_S) {
      this.looseAt[body] = this.t;
      _hit.impulse = this.looseFall[body]!;
      _hit.x = e[12]!;
      _hit.y = e[13]!;
      _hit.z = e[14]!;
      _hit.a = mat;
      _hit.b = surfaceUnder(_hit);
      this.sink.hit(_hit);
    }
    this.wasAir[body] = air ? 1 : 0;
    this.looseFall[body] = Math.max(0, -v.y);
    if (!air && !thing.shape.asleep && flat >= LOOSE_MIN_MPS) {
      _scrape.id = ID_SLIDE + body;
      _scrape.speed = flat;
      _scrape.force = SLIDE_FORCE;
      _scrape.x = e[12]!;
      _scrape.y = e[13]!;
      _scrape.z = e[14]!;
      _scrape.a = mat;
      _scrape.b = surfaceUnder(_scrape);
      this.sink.scrape(_scrape);
    }
  }

  /** Each wheel of car `i`: a popped one lands and slides as a body; its spring's compression rate beyond the ride (`RIDE_TAU_S`) squeaks or rattles, and onto the bump stop it knocks. */
  private hearWheels(i: number, car: EffectCar): void {
    for (let w = 0; w < 4; w++) this.hearWheel(i, w, car);
  }

  /** Wheel `w` of car `i`, in a function of its own: the wheel loop's doubles live in one call's locals, none across the calls it makes (a loose wheel, an effect). */
  private hearWheel(i: number, w: number, car: EffectCar): void {
    const wheels = car.wheelList;
    const looseWheel = w < wheels.length ? wheels[w]! : null;
    if (looseWheel !== null && looseWheel.loose) this.loose(i * LOOSE_BODIES + PART_SLOTS + w, looseWheel, "rubber");
    else this.looseFall[i * LOOSE_BODIES + PART_SLOTS + w] = 0;
    const now = -car.suspension.offset[w]!;
    const rate = (now - this.compression[i * 4 + w]!) / _wheelDt[0]!;
    this.compression[i * 4 + w] = now;
    const ride = this.ride[i * 4 + w]!;
    const bump = rate - ride;
    this.ride[i * 4 + w] = ride + (rate - ride) * _wheelDt[1]!;
    const room = car.suspension.room;
    const stop = room > 0 && now >= room * STOP_SHARE && rate >= KNOCK_RATE;
    if (!stop && bump < SQUEAK_RATE) return;
    const m = car.wheels[w]?.matrixWorld.elements;
    if (m === undefined) return;
    if (stop && this.t - this.knockAt[i]! >= KNOCK_GAP_S) {
      this.knockAt[i] = this.t;
      _fx.strength = Math.min(1, Math.max(0, rate / 2));
      this.emit(EFFECT.knock, m);
    } else if (bump >= RATTLE_RATE && car.velocity.x * car.velocity.x + car.velocity.z * car.velocity.z >= RATTLE_MIN_SPEED * RATTLE_MIN_SPEED && this.t - this.rattleAt[i]! >= RATTLE_GAP_S) {
      this.rattleAt[i] = this.t;
      _fx.strength = Math.min(1, Math.max(0, bump / (2 * RATTLE_RATE)));
      this.emit(EFFECT.rattle, m);
    } else if (bump >= SQUEAK_RATE && bump < RATTLE_RATE && this.t - this.squeakAt[i * 4 + w]! >= SQUEAK_GAP_S) {
      this.squeakAt[i * 4 + w] = this.t;
      _fx.strength = Math.min(1, Math.max(0, bump / RATTLE_RATE));
      this.emit(EFFECT.squeak, m);
    }
  }

  /** Each car's bare hubs scraping the ground (the flag that throws its sparks): one steel-on-surface scrape a car, at its fastest scraping hub, every frame it scrapes. */
  private hearHubs(cars: readonly EffectCar[], wheels: HubWheels): void {
    const n = Math.min(cars.length, wheels.scrape.length >> 2);
    for (let c = 0; c < n; c++) {
      let hub = -1;
      let fastest = -1;
      for (let s = c * 4; s < c * 4 + 4; s++) {
        if (wheels.scrape[s] === 0) continue;
        const speed2 = wheels.vx[s]! * wheels.vx[s]! + wheels.vz[s]! * wheels.vz[s]!;
        if (speed2 > fastest) {
          fastest = speed2;
          hub = s;
        }
      }
      if (hub < 0) continue;
      _scrape.id = ID_HUB + c;
      _scrape.speed = Math.sqrt(fastest);
      _scrape.force = HUB_FORCE;
      _scrape.x = wheels.px[hub]!;
      _scrape.y = wheels.py[hub]!;
      _scrape.z = wheels.pz[hub]!;
      _scrape.a = "steel";
      const id = wheels.surface[hub]!;
      _scrape.b = id < SURFACE_IDS.length ? surfaceSoundMat(SURFACE_IDS[id]!) : surfaceUnder(_scrape);
      this.sink.scrape(_scrape);
    }
  }
}
