import * as THREE from "three";
import { surfaceSoundMat, type HitEvent, type ScrapeEvent, type SoundMat } from "../present/hit-sound.ts";
import { MAT, MATERIALS, type MaterialId } from "../kernel/material-ids.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import type { GlassName } from "../vehicle/car-core.ts";
import { FLIPPED_UP_Y } from "../vehicle/constants.ts";
import { activeGround } from "../world/ground.ts";
import { audibleImpulse, VOICES } from "../present/audio-mix.ts";
import { PANE_CRACK_IMPULSE, PANE_SHATTER_IMPULSE } from "../present/hit-synth.ts";
import { LandingWatch } from "../present/landing.ts";

/** What a car's steel parts sound like: its chrome bumpers (a muscle car's, a pickup's), its wheels and rims, its frame and underside. */
export const STEEL: SoundMat = "steel";
/** What the rest of its body sounds like: panels and painted or black plastic bumpers are mostly fibreglass and plastic, not sheet metal. */
export const FIBREGLASS: SoundMat = "fibreglass";
/** What the feed plays into: `GameAudio`. A `HitEvent` or `ScrapeEvent` is only read during the call, so the feed reuses one of each. */
export interface HitSink {
  hit(e: HitEvent): void;
  scrape(e: ScrapeEvent): void;
}

/** What the feed reads of a car (a `DeformableCar` has all of it). `restPointOf` and `surfaceAt` are the sim's own answer to "what is the car made of at this world point": a bumper's material while it is on, a tyre's on a wheel still on, else the body's paint. */
export type FeedCar = {
  velocity: THREE.Vector3;
  stored: boolean;
  airborne: boolean;
  wheelsDown: number;
  group: { position: THREE.Vector3; visible: boolean; matrixWorld: THREE.Matrix4 };
  style: { dims: { rideHeight: number } };
  restPointOf(world: THREE.Vector3, out: THREE.Vector3): THREE.Vector3;
  surfaceAt(rest: THREE.Vector3): MaterialId;
  glassPanes: readonly { name: GlassName }[];
  glassBits(): number;
  glassWorld(name: GlassName, out: THREE.Vector3): THREE.Vector3;
  /** Slices in which the body slid on the world (`Car.bodySlides`): a frame that saw it grow heard a slide. A guest's cars never run it. */
  bodySlides: number;
};

/** A car pair's hit as `World.pairHit` reports it. */
export type PairContact = { impulse: number; contact: { x: number; y: number; z: number }; normal: { x: number; y: number; z: number } };

/** A contact under this closing speed (m/s) is a touch, not a hit: it may still scrape. */
const HIT_MIN_IMPULSE = 1.5;
/** A contact that kept reporting is one hit, however long it is held: it hits again only after `HIT_GAP_S` s of sim time unreported, or when its impulse grows past the last hit's by `REHIT_GROWTH` (a second, harder blow). */
const HIT_GAP_S = 0.1;
const REHIT_GROWTH = 1.5;
/** Most hits queued between two frames, and most played in one frame (the audibly loudest). */
const QUEUE = 24;
const PLAYED_PER_FRAME = 6;
/** Contacts tracked at once. */
const CONTACTS = 32;
/** A contact slides under `SCRAPE_MIN_SPEED` m/s of slip not at all, and counts as touching for `SCRAPE_ACTIVE_S` s after it was last reported (a step is under a frame). */
const SCRAPE_MIN_SPEED = 1;
const SCRAPE_ACTIVE_S = 0.06;
/** Scrape force (0..1): a light touch, rising with the contact's closing speed to a hard press at `SCRAPE_PRESS_IMPULSE`. */
const SCRAPE_FORCE_FLOOR = 0.25;
const SCRAPE_PRESS_IMPULSE = 20;
/** A body that gains this much upward speed (m/s) in one frame without its four wheels down slammed the ground; a move of more than `TELEPORT_M` m in a frame was a placement. */
const GROUND_HIT_DV = 3;
const TELEPORT_M = 2;

const KIND_PAIR = 0;
const KIND_WALL = 1;
const KIND_GROUND = 2;

const _pane = new THREE.Vector3();
const _world = new THREE.Vector3();
const _rest = new THREE.Vector3();
const _scrape: ScrapeEvent = { id: 0, speed: 0, force: 0, x: 0, y: 0, z: 0, a: "steel", b: "steel" };

/** A contact reads this far (m) toward the car's middle line before it asks what is there: it lies on a surface, and a bumper's box ends at it. */
const INWARD_M = 0.12;
/** A wall's contact is given at the car's origin height: the part is read at this height (m) over the ground in the car's own rest frame (where a door and every style's two bumpers stand: the coupe's front reaches 0.498, the pickup's rear down to 0.42), whatever the class lift or the car's tilt. */
const WALL_CONTACT_UP_M = 0.45;
/** The catalog roles of the metal a car's own parts can be: a chrome bumper. */
const METAL_ROLES: ReadonlySet<string> = new Set(["metal", "cast-metal", "sheet-metal", "chrome"]);

/**
 * What the part of `car` at world (x, y, z) sounds like (`restY`: the height in its rest frame to read it at, NaN to read it where the point is): steel for a chrome bumper, a wheel (the sim reads a tyre where a wheel is on; its rim is not told apart, so the wheel is steel) and
 * anything under the floor pan (frame, exhaust, skid); fibreglass for every other part: the panels, doors, hood, roof and the painted or black plastic bumpers (a bumper torn off is a panel).
 */
function bodyMat(car: FeedCar, x: number, y: number, z: number, restY: number): SoundMat {
  const rest = car.restPointOf(_world.set(x, y, z), _rest);
  if (!Number.isNaN(restY)) rest.y = restY;
  if (rest.y < car.style.dims.rideHeight) return STEEL;
  rest.x -= Math.sign(rest.x) * INWARD_M;
  rest.z -= Math.sign(rest.z) * INWARD_M;
  const id = car.surfaceAt(rest);
  return id === MAT.TYRE || METAL_ROLES.has(MATERIALS[id]![2]) ? STEEL : FIBREGLASS;
}

/**
 * Turns what the sim reports (car pairs, walls and props, the ground, panes breaking) into `HitEvent`s and `scrape` calls: hits queue as the steps report them and the loudest few play each
 * frame, a car pair that broke a pane sounds as glass; sliding contacts scrape every frame they last. Audio is presentation: this reads the sim and writes nothing to it.
 */
export class AudioFeed {
  private readonly sink: HitSink;
  private readonly cars: () => readonly FeedCar[];
  private readonly event: HitEvent = { impulse: 0, x: 0, y: 0, z: 0, a: STEEL, b: STEEL };
  /** Wall seconds, and the sim's own (wall seconds times the time rate): a contact held through slow-mo is not unseen. */
  private t = 0;
  private simT = 0;
  private lx = 0;
  private ly = 0;
  private lz = 0;

  private queued = 0;
  /** Per queued hit: its impulse, and what it sounds like from the listener as last heard (`audibleImpulse`; a hit that is 0 there is never queued). */
  private readonly qImpulse = new Float64Array(QUEUE);
  private readonly qHeard = new Float64Array(QUEUE);
  private readonly qAt = new Float64Array(QUEUE * 3);
  private readonly qCarA: (FeedCar | null)[] = new Array<FeedCar | null>(QUEUE).fill(null);
  private readonly qCarB: (FeedCar | null)[] = new Array<FeedCar | null>(QUEUE).fill(null);
  private readonly qMatA: SoundMat[] = new Array<SoundMat>(QUEUE).fill(STEEL);
  private readonly qMatB: SoundMat[] = new Array<SoundMat>(QUEUE).fill(STEEL);

  private readonly cKind = new Uint8Array(CONTACTS).fill(255);
  private readonly cCarA: (FeedCar | null)[] = new Array<FeedCar | null>(CONTACTS).fill(null);
  private readonly cCarB: (FeedCar | null)[] = new Array<FeedCar | null>(CONTACTS).fill(null);
  private readonly cId = new Int32Array(CONTACTS);
  private readonly cSeen = new Float64Array(CONTACTS).fill(-Infinity);
  private readonly cSimSeen = new Float64Array(CONTACTS).fill(-Infinity);
  /** The impulse a contact's next hit must outgrow (`REHIT_GROWTH`): the first hit's, then following the contact's reports down, never under `HIT_MIN_IMPULSE`. */
  private readonly cRef = new Float64Array(CONTACTS);
  private readonly cHitSimT = new Float64Array(CONTACTS).fill(-Infinity);
  private readonly cSpeed = new Float64Array(CONTACTS);
  private readonly cForce = new Float64Array(CONTACTS);
  private readonly cAt = new Float64Array(CONTACTS * 3);
  private readonly cMatA: SoundMat[] = new Array<SoundMat>(CONTACTS).fill(STEEL);
  private readonly cMatB: SoundMat[] = new Array<SoundMat>(CONTACTS).fill(STEEL);
  private readonly chosen = new Uint8Array(CONTACTS);
  private nextId = 1;

  private readonly prevGlass = new Int32Array(MAX_CARS).fill(-1);
  private readonly brokeNow = new Uint8Array(MAX_CARS);
  private readonly prevVy = new Float64Array(MAX_CARS);
  private readonly prevSlides = new Float64Array(MAX_CARS);
  private readonly prevAt = new Float64Array(MAX_CARS * 3);
  private readonly primed = new Uint8Array(MAX_CARS);
  private readonly landing: LandingWatch[] = Array.from({ length: MAX_CARS }, () => new LandingWatch());

  constructor(sink: HitSink, cars: () => readonly FeedCar[]) {
    this.sink = sink;
    this.cars = cars;
  }

  /** Two cars touched (`World.pairHit`, each slice they overlap). */
  pair(a: FeedCar, b: FeedCar, hit: PairContact): void {
    const rx = a.velocity.x - b.velocity.x;
    const ry = a.velocity.y - b.velocity.y;
    const rz = a.velocity.z - b.velocity.z;
    const along = rx * hit.normal.x + ry * hit.normal.y + rz * hit.normal.z;
    const sx = rx - along * hit.normal.x;
    const sy = ry - along * hit.normal.y;
    const sz = rz - along * hit.normal.z;
    this.touch(KIND_PAIR, a, b, hit.impulse, Math.sqrt(sx * sx + sy * sy + sz * sz), hit.contact.x, hit.contact.y, hit.contact.z, bodyMat(a, hit.contact.x, hit.contact.y, hit.contact.z, NaN), bodyMat(b, hit.contact.x, hit.contact.y, hit.contact.z, NaN));
  }

  /** A wall or prop of material `mat` met `car` (the part of it at (x, z), at a bumper's height), closing at `closing` m/s at (x, y, z). */
  wall(car: FeedCar, closing: number, x: number, y: number, z: number, mat: SoundMat): void {
    this.touch(KIND_WALL, car, null, closing, Math.sqrt(car.velocity.x * car.velocity.x + car.velocity.z * car.velocity.z), x, y, z, bodyMat(car, x, car.group.position.y, z, WALL_CONTACT_UP_M), mat);
  }

  /** Forgets everything queued and tracked: audio is off, or the scene changed. */
  clear(): void {
    this.queued = 0;
    this.cSeen.fill(-Infinity);
    this.cSimSeen.fill(-Infinity);
    this.primed.fill(0);
    this.prevGlass.fill(-1);
    for (let i = 0; i < MAX_CARS; i++) this.landing[i]!.reset();
  }

  /**
   * Once a frame, `dt` wall s at time `rate` (1 = real time, 0 = the sim stands still: paused, held or waiting): reads the cars for panes, landings, body slams and slides, plays the audibly loudest
   * queued hits (by their distance from the listener at (lx, ly, lz)), and scrapes the contacts still sliding. `focus` is the car whose tyres already thud on a landing (`TyreSound`).
   */
  frame(dt: number, rate: number, focus: FeedCar | null, lx: number, ly: number, lz: number): void {
    const simDt = dt * Math.max(0, rate);
    this.t += dt;
    this.simT += simDt;
    this.lx = lx;
    this.ly = ly;
    this.lz = lz;
    this.scanCars(simDt, focus);
    this.play();
    this.scrapeSliding();
  }

  private slot(kind: number, a: FeedCar, b: FeedCar | null): number {
    let oldest = 0;
    for (let s = 0; s < CONTACTS; s++) {
      if (this.cKind[s] === kind && this.cCarA[s] === a && this.cCarB[s] === b) return s;
      if (this.cSeen[s]! < this.cSeen[oldest]!) oldest = s;
    }
    this.cKind[oldest] = kind;
    this.cCarA[oldest] = a;
    this.cCarB[oldest] = b;
    this.cId[oldest] = this.nextId++;
    this.cSeen[oldest] = -Infinity;
    this.cSimSeen[oldest] = -Infinity;
    this.cRef[oldest] = Infinity;
    this.cHitSimT[oldest] = -Infinity;
    return oldest;
  }

  private touch(kind: number, a: FeedCar, b: FeedCar | null, impulse: number, speed: number, x: number, y: number, z: number, matA: SoundMat, matB: SoundMat): void {
    const s = this.slot(kind, a, b);
    const fresh = this.simT - this.cSimSeen[s]! > HIT_GAP_S;
    if (fresh) this.cRef[s] = Infinity;
    this.cSeen[s] = this.t;
    this.cSimSeen[s] = this.simT;
    this.cSpeed[s] = speed;
    this.cForce[s] = SCRAPE_FORCE_FLOOR + (1 - SCRAPE_FORCE_FLOOR) * Math.min(1, impulse / SCRAPE_PRESS_IMPULSE);
    this.cAt[s * 3] = x;
    this.cAt[s * 3 + 1] = y;
    this.cAt[s * 3 + 2] = z;
    this.cMatA[s] = matA;
    this.cMatB[s] = matB;
    const grew = impulse > this.cRef[s]! * REHIT_GROWTH && this.simT - this.cHitSimT[s]! >= HIT_GAP_S;
    if (impulse < HIT_MIN_IMPULSE || !(fresh || grew)) {
      this.cRef[s] = Math.min(this.cRef[s]!, Math.max(impulse, HIT_MIN_IMPULSE));
      return;
    }
    this.cRef[s] = impulse;
    this.cHitSimT[s] = this.simT;
    this.enqueue(impulse, x, y, z, a, b, matA, matB);
  }

  /** Queues a hit that can be heard from the listener at the last frame; with the queue full the one that sounds weakest there goes if this one sounds louder. */
  private enqueue(impulse: number, x: number, y: number, z: number, a: FeedCar | null, b: FeedCar | null, matA: SoundMat, matB: SoundMat): void {
    const heard = audibleImpulse(impulse, x - this.lx, y - this.ly, z - this.lz);
    if (heard <= 0) return;
    let at = this.queued;
    if (at === QUEUE) {
      at = 0;
      for (let q = 1; q < QUEUE; q++) if (this.qHeard[q]! < this.qHeard[at]!) at = q;
      if (this.qHeard[at]! >= heard) return;
    } else this.queued++;
    this.qImpulse[at] = impulse;
    this.qHeard[at] = heard;
    this.qAt[at * 3] = x;
    this.qAt[at * 3 + 1] = y;
    this.qAt[at * 3 + 2] = z;
    this.qCarA[at] = a;
    this.qCarB[at] = b;
    this.qMatA[at] = matA;
    this.qMatB[at] = matB;
  }

  /** Per car: a pane that cracked or shattered since the last frame, a landing (`LandingWatch`: rubber on the ground, not the focus car's, whose tyres thud), a body slam (upward speed jumped without four wheels down), and a body lying on the ground sliding. */
  private scanCars(dt: number, focus: FeedCar | null): void {
    const cars = this.cars();
    this.brokeNow.fill(0);
    for (let i = 0; i < cars.length && i < MAX_CARS; i++) {
      const car = cars[i]!;
      if (car.stored || !car.group.visible) {
        this.primed[i] = 0;
        this.prevGlass[i] = -1;
        this.landing[i]!.reset();
        continue;
      }
      this.scanPanes(car, i);
      const { x, y, z } = car.group.position;
      const dx = x - this.prevAt[i * 3]!;
      const dy = y - this.prevAt[i * 3 + 1]!;
      const dz = z - this.prevAt[i * 3 + 2]!;
      const dv = car.velocity.y - this.prevVy[i]!;
      this.prevVy[i] = car.velocity.y;
      const slid = car.bodySlides !== this.prevSlides[i]!;
      this.prevSlides[i] = car.bodySlides;
      this.prevAt[i * 3] = x;
      this.prevAt[i * 3 + 1] = y;
      this.prevAt[i * 3 + 2] = z;
      if (this.primed[i] === 0 || dx * dx + dy * dy + dz * dz > TELEPORT_M * TELEPORT_M) {
        this.primed[i] = 1;
        this.landing[i]!.reset();
        continue;
      }
      const fall = this.landing[i]!.step(car, dt);
      const speed = Math.sqrt(car.velocity.x * car.velocity.x + car.velocity.z * car.velocity.z);
      if (fall > 0 && car !== focus) this.touch(KIND_GROUND, car, null, fall, speed, x, y, z, "rubber", surfaceSoundMat(activeGround().surfaceAt(x, z, y)));
      else if (dv >= GROUND_HIT_DV && (car.wheelsDown & 15) !== 15) this.touch(KIND_GROUND, car, null, dv, speed, x, y, z, car.group.matrixWorld.elements[5]! < FLIPPED_UP_Y ? FIBREGLASS : STEEL, surfaceSoundMat(activeGround().surfaceAt(x, z, y)));
      else if ((slid || car.group.matrixWorld.elements[5]! < FLIPPED_UP_Y) && (car.wheelsDown & 15) !== 15 && !car.airborne && speed >= SCRAPE_MIN_SPEED) this.touch(KIND_GROUND, car, null, 0, speed, x, y, z, car.group.matrixWorld.elements[5]! < FLIPPED_UP_Y ? FIBREGLASS : STEEL, surfaceSoundMat(activeGround().surfaceAt(x, z, y)));
    }
  }

  private scanPanes(car: FeedCar, i: number): void {
    const bits = car.glassBits();
    const before = this.prevGlass[i]!;
    this.prevGlass[i] = bits;
    if (before < 0 || bits === before) return;
    for (let p = 0; p < car.glassPanes.length; p++) {
      const was = (before >> (p * 2)) & 3;
      const now = (bits >> (p * 2)) & 3;
      if (now <= was) continue;
      this.brokeNow[i] = 1;
      car.glassWorld(car.glassPanes[p]!.name, _pane);
      this.enqueue(now === 2 ? PANE_SHATTER_IMPULSE : PANE_CRACK_IMPULSE, _pane.x, _pane.y, _pane.z, car, null, "glass", "glass");
    }
  }

  private indexOf(car: FeedCar | null): number {
    const cars = this.cars();
    for (let i = 0; i < cars.length; i++) if (cars[i] === car) return i;
    return -1;
  }

  /** Plays the loudest `PLAYED_PER_FRAME` queued hits, each by its material: a hit on a car that broke a pane this frame sounds as glass on what it met. */
  private play(): void {
    for (let n = 0; n < PLAYED_PER_FRAME && this.queued > 0; n++) {
      let top = -1;
      let loudest = 0;
      for (let q = 0; q < this.queued; q++) {
        if (this.qHeard[q]! > loudest) {
          loudest = this.qHeard[q]!;
          top = q;
        }
      }
      if (top < 0) break;
      const e = this.event;
      e.impulse = this.qImpulse[top]!;
      e.x = this.qAt[top * 3]!;
      e.y = this.qAt[top * 3 + 1]!;
      e.z = this.qAt[top * 3 + 2]!;
      e.a = this.qMatA[top]!;
      e.b = this.qMatB[top]!;
      const a = this.indexOf(this.qCarA[top]!);
      const b = this.indexOf(this.qCarB[top]!);
      if ((e.a === STEEL || e.a === FIBREGLASS) && ((a >= 0 && this.brokeNow[a] === 1) || (b >= 0 && this.brokeNow[b] === 1))) e.a = "glass";
      this.sink.hit(e);
      const last = this.queued - 1;
      this.qImpulse[top] = this.qImpulse[last]!;
      this.qHeard[top] = this.qHeard[last]!;
      this.qAt[top * 3] = this.qAt[last * 3]!;
      this.qAt[top * 3 + 1] = this.qAt[last * 3 + 1]!;
      this.qAt[top * 3 + 2] = this.qAt[last * 3 + 2]!;
      this.qCarA[top] = this.qCarA[last]!;
      this.qCarB[top] = this.qCarB[last]!;
      this.qMatA[top] = this.qMatA[last]!;
      this.qMatB[top] = this.qMatB[last]!;
      this.qCarA[last] = null;
      this.qCarB[last] = null;
      this.queued = last;
    }
    // What is left is older than a frame: a hit not played now is lost, not late.
    for (let q = 0; q < this.queued; q++) {
      this.qCarA[q] = null;
      this.qCarB[q] = null;
    }
    this.queued = 0;
  }

  /** The `VOICES.scrapes` hardest-pressed contacts still touching and slipping, one `scrape` each; a contact left out stops being called, so its sound fades. */
  private scrapeSliding(): void {
    this.chosen.fill(0);
    for (let taken = 0; taken < VOICES.scrapes; taken++) {
      let best = -1;
      for (let s = 0; s < CONTACTS; s++) {
        if (this.chosen[s] === 1 || this.t - this.cSeen[s]! > SCRAPE_ACTIVE_S || this.cSpeed[s]! < SCRAPE_MIN_SPEED) continue;
        if (best < 0 || this.cForce[s]! > this.cForce[best]!) best = s;
      }
      if (best < 0) return;
      this.chosen[best] = 1;
      _scrape.id = this.cId[best]!;
      _scrape.speed = this.cSpeed[best]!;
      _scrape.force = this.cForce[best]!;
      _scrape.x = this.cAt[best * 3]!;
      _scrape.y = this.cAt[best * 3 + 1]!;
      _scrape.z = this.cAt[best * 3 + 2]!;
      _scrape.a = this.cMatA[best]!;
      _scrape.b = this.cMatB[best]!;
      this.sink.scrape(_scrape);
    }
  }
}
