import type * as THREE from "three";
import { EFFECT } from "../present/effect-synth.ts";
import { POOF_LOG } from "../present/engine-fx.ts";
import { BODY_HIT_FLOATS, BODY_HIT_LOG } from "../present/ragdoll-step.ts";
import { SLOTS } from "../present/ragdoll-config.ts";
import { surfaceSoundMat, type HitEvent, type SoundMat } from "../present/hit-sound.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { flapAmp } from "../vehicle/car-wear.ts";
import { LOOSE_BODIES, PART_SLOTS } from "../vehicle/part-state.ts";
import type { SkidMarks } from "../present/engine-marks.ts";
import { SURFACE_IDS } from "../world/catalog.ts";
import { activeGround } from "../world/ground.ts";
import { clamp01 } from "../kernel/scalar.ts";

/** What the effects feed plays into: `GameAudio`. A `HitEvent` is only read during the call, so the feed reuses one. */
export interface EffectSink {
  effect(kind: number, strength: number, x: number, y: number, z: number, seed: number): void;
  hit(e: HitEvent): void;
  scrape(id: number, speed: number, force: number, x: number, y: number, z: number, a: SoundMat, b: SoundMat): void;
}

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
/** A spring compressing at this rate (m/s) or more over a speed of `RATTLE_MIN_SPEED` m/s rattles the chassis, at the bump stop at `KNOCK_RATE` it knocks, and between `SQUEAK_RATE` and the rattle's it squeaks; each at most this often (s). */
const SQUEAK_RATE = 0.06;
const RATTLE_RATE = 0.25;
const KNOCK_RATE = 0.4;
const RATTLE_MIN_SPEED = 3;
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

/** What the feed reads of the marks' wheel slots (`SkidMarks.wheels`): a bare hub's scrape, where it is and how it slides. */
type HubWheels = Pick<SkidMarks["wheels"], "scrape" | "surface" | "px" | "pz" | "vx" | "vz">;

const _hit: HitEvent = { impulse: 0, x: 0, y: 0, z: 0, a: "fibreglass", b: "asphalt" };

/** The kind of thud a surface gives a body: paving's, loose ground's or grass's. */
function thudOn(surface: SoundMat): number {
  if (surface === "concrete" || surface === "asphalt" || surface === "stone" || surface === "steel") return EFFECT.thudHard;
  if (surface === "gravel" || surface === "sand" || surface === "dirt" || surface === "mud") return EFFECT.thudLoose;
  return EFFECT.thudSoft;
}

function surfaceAt(x: number, y: number, z: number): SoundMat {
  return surfaceSoundMat(activeGround().surfaceAt(x, z, y));
}

/**
 * Sounds for the effects the game already makes, read where they are made and before any effects-tier gate (the audio pass runs with audio on at every tier): the spark log of
 * `SparkSystem` (the contact's own count, whatever the particle density or the camera sees), the skin's give of a body that hit (`RagdollStepper.hits`), each car's new paint strokes and growing crush, parts that tore off or fly and slide, hung panels that drag, a hub that
 * scrapes (`SkidMarks.wheels`), the hinges' swing and stop, and the springs' compression. Plays through `HitSound`'s voices, panners and slow-mo (the Crashes bus).
 */
export class AudioEffects {
  private readonly sink: EffectSink;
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
  private readonly bodyAt = new Float64Array(SLOTS).fill(-Infinity);
  private readonly looseAt = new Float64Array(MAX_CARS * LOOSE_BODIES).fill(-Infinity);
  private readonly creakAt = new Float64Array(MAX_CARS * PART_SLOTS).fill(-Infinity);
  private readonly swingLoad = new Float64Array(MAX_CARS * PART_SLOTS);
  private readonly wasAir = new Uint8Array(MAX_CARS * LOOSE_BODIES);
  /** Per loose body, the speed (m/s) it was falling at last frame: a landing is heard at it. */
  private readonly looseFall = new Float64Array(MAX_CARS * LOOSE_BODIES);
  private readonly compression = new Float64Array(MAX_CARS * 4);
  private readonly squeakAt = new Float64Array(MAX_CARS * 4).fill(-Infinity);
  private readonly rattleAt = new Float64Array(MAX_CARS).fill(-Infinity);
  private readonly knockAt = new Float64Array(MAX_CARS).fill(-Infinity);
  private sparkAt = -Infinity;
  private readonly seedState = Int32Array.of(1);

  constructor(sink: EffectSink) {
    this.sink = sink;
  }

  /** Forgets what each car looked like last frame, and the showers and hits logged since: audio is off, or the scene changed. */
  clear(sparks: { poofs: number }, bodies: { bodyHits: number }): void {
    this.primed.fill(0);
    sparks.poofs = 0;
    bodies.bodyHits = 0;
  }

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
      this.hearWheels(i, car, simDt);
    }
    this.hearHubs(cars, wheels);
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
    this.sink.effect(EFFECT.spark, clamp01(count / SPARKS_FULL), sparks.poofLog[o]!, sparks.poofLog[o + 1]!, sparks.poofLog[o + 2]!, this.next());
  }

  /** Each doll that hit a surface since the last frame (the log holds its hardest hit): a thud by the surface under it, by how hard it hit, at most every `BODY_GAP_S` a doll. */
  private hearBodies(bodies: { bodyHitLog: Float32Array; bodyHits: number }): void {
    const log = bodies.bodyHitLog;
    for (let k = 0; k < bodies.bodyHits && k < BODY_HIT_LOG; k++) {
      const o = k * BODY_HIT_FLOATS;
      const slot = log[o + 4]! | 0;
      if (slot < 0 || slot >= SLOTS || this.t - this.bodyAt[slot]! < BODY_GAP_S) continue;
      this.bodyAt[slot] = this.t;
      const x = log[o]!;
      const y = log[o + 1]!;
      const z = log[o + 2]!;
      const strength = clamp01(BODY_HIT_FLOOR + (1 - BODY_HIT_FLOOR) * (log[o + 3]! / BODY_HIT_FULL_MPS));
      this.sink.effect(thudOn(surfaceAt(x, y, z)), strength, x, y, z, this.next());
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
    this.sink.effect(EFFECT.scratch, s.newestSeverity(), at.x, at.y, at.z, this.next());
  }

  /** Car `i`'s crush deepened since the last frame: a bend, by how much. */
  private hearCrush(i: number, car: EffectCar): void {
    const now = car.deform.crushAmount;
    const grew = now - this.crush[i]!;
    this.crush[i] = now;
    if (!(grew >= CRUSH_MIN_M) || this.t - this.bendAt[i]! < BEND_GAP_S) return;
    this.bendAt[i] = this.t;
    const at = car.group.position;
    this.sink.effect(EFFECT.bend, clamp01(grew / CRUSH_FULL_M), at.x, at.y, at.z, this.next());
  }

  /** Car `i`'s parts: one that tore off snaps, then lands and slides as a body; a hung panel drags; a swing creaks as it turns and dinks when the stop takes its blow; a panel flapping in the wind creaks. */
  private hearParts(i: number, car: EffectCar): void {
    const parts = car.partList;
    for (let p = 0; p < PART_SLOTS && p < parts.length; p++) {
      const part = parts[p]!;
      const slot = i * PART_SLOTS + p;
      const body = i * LOOSE_BODIES + p;
      if (part.detached) {
        if (this.wasDetached[slot] === 0) this.emit(EFFECT.snap, part.mirror ? 0.5 : 1, part.object.matrixWorld.elements);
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
    if (speed >= LOOSE_MIN_MPS) this.sink.scrape(ID_DRAG + slot, speed, DRAG_FORCE, e[12]!, e[13]!, e[14]!, "fibreglass", surfaceAt(e[12]!, e[13]!, e[14]!));
  }

  private hearSwing(slot: number, part: EffectPart, e: ArrayLike<number>): void {
    const h = part.swing!;
    const energy = h.load - this.swingLoad[slot]!;
    this.swingLoad[slot] = h.load;
    if (energy > 0 && this.t - this.dinkAt[slot]! >= DINK_GAP_S) {
      this.dinkAt[slot] = this.t;
      this.emit(EFFECT.dink, clamp01(energy / DINK_FULL_J), e);
    }
    const rate = Math.abs(h.omega);
    if (h.latched || rate < CREAK_MIN_RATE || this.t - this.creakAt[slot]! < CREAK_GAP_S) return;
    this.creakAt[slot] = this.t;
    this.emit(EFFECT.creak, clamp01(rate / CREAK_FULL_RATE), e);
  }

  private hearFlap(slot: number, car: EffectCar, part: EffectPart, e: ArrayLike<number>): void {
    const amplitude = flapAmp(car.flapSpeed, part.hingeT);
    if (amplitude < FLAP_MIN_RAD || this.t - this.creakAt[slot]! < CREAK_GAP_S) return;
    this.creakAt[slot] = this.t;
    this.emit(EFFECT.creak, clamp01(amplitude / FLAP_FULL_RAD), e);
  }

  /** Plays effect `kind` at the translation of the world matrix elements `e` (12 to 14). */
  private emit(kind: number, strength: number, e: ArrayLike<number>): void {
    this.sink.effect(kind, strength, e[12]!, e[13]!, e[14]!, this.next());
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
      _hit.b = surfaceAt(e[12]!, e[13]!, e[14]!);
      this.sink.hit(_hit);
    }
    this.wasAir[body] = air ? 1 : 0;
    this.looseFall[body] = Math.max(0, -v.y);
    if (!air && !thing.shape.asleep && flat >= LOOSE_MIN_MPS) this.sink.scrape(ID_SLIDE + body, flat, SLIDE_FORCE, e[12]!, e[13]!, e[14]!, mat, surfaceAt(e[12]!, e[13]!, e[14]!));
  }

  /** Each wheel of car `i`: a popped one lands and slides as a body; its spring's compression rate squeaks, rattles or, on the bump stop, knocks. */
  private hearWheels(i: number, car: EffectCar, dt: number): void {
    const speed = Math.sqrt(car.velocity.x * car.velocity.x + car.velocity.z * car.velocity.z);
    const room = car.suspension.room;
    const wheels = car.wheelList;
    for (let w = 0; w < 4; w++) {
      const looseWheel = w < wheels.length ? wheels[w]! : null;
      if (looseWheel !== null && looseWheel.loose) this.loose(i * LOOSE_BODIES + PART_SLOTS + w, looseWheel, "rubber");
      else this.looseFall[i * LOOSE_BODIES + PART_SLOTS + w] = 0;
      const now = -car.suspension.offset[w]!;
      const rate = (now - this.compression[i * 4 + w]!) / dt;
      this.compression[i * 4 + w] = now;
      if (rate < SQUEAK_RATE) continue;
      const m = car.wheels[w]?.matrixWorld.elements;
      if (m === undefined) continue;
      if (room > 0 && now >= room * STOP_SHARE && rate >= KNOCK_RATE && this.t - this.knockAt[i]! >= KNOCK_GAP_S) {
        this.knockAt[i] = this.t;
        this.emit(EFFECT.knock, clamp01(rate / 2), m);
      } else if (rate >= RATTLE_RATE && speed >= RATTLE_MIN_SPEED && this.t - this.rattleAt[i]! >= RATTLE_GAP_S) {
        this.rattleAt[i] = this.t;
        this.emit(EFFECT.rattle, clamp01(rate / 1.2), m);
      } else if (rate < RATTLE_RATE && this.t - this.squeakAt[i * 4 + w]! >= SQUEAK_GAP_S) {
        this.squeakAt[i * 4 + w] = this.t;
        this.emit(EFFECT.squeak, clamp01(rate / RATTLE_RATE), m);
      }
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
      const y = cars[c]!.group.position.y;
      const id = wheels.surface[hub]!;
      const surface = id < SURFACE_IDS.length ? surfaceSoundMat(SURFACE_IDS[id]!) : surfaceAt(wheels.px[hub]!, y, wheels.pz[hub]!);
      this.sink.scrape(ID_HUB + c, Math.sqrt(fastest), HUB_FORCE, wheels.px[hub]!, y, wheels.pz[hub]!, "steel", surface);
    }
  }
}
