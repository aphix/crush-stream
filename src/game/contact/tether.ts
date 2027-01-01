import * as THREE from "three";
import { detCos, detSin } from "../kernel/physics-core.js";
import type { DeformableCar } from "../vehicle/car.ts";
import { rigidCentre } from "../vehicle/car-air.ts";
import { invInertia } from "../vehicle/car-air-body.ts";
import { carClass, CLASSES } from "../vehicle/vehicle-classes.ts";
import { CABLE_ROW, MAX_TETHERS, WINCH_MIN_LENGTH, WINCH_SPEED } from "../kernel/constants.ts";

/** The farthest (m) a hook reaches: Just Cause 4's grapple range. */
export const TETHER_RANGE = 80;
/** The most pull (N) a retract gives: it takes a sedan (1.4 t) to `WINCH_SPEED` in 0.7 s and a monster truck (2.9 t) in 1.5, so the heavy one arrives later and a cable between the two moves the sedan twice as far. */
const RETRACT_FORCE = 55_000;
/** What a new cable holds (N) before it snaps: above the retract (55 kN) and a sedan swinging 15 m below its anchor (40 kN), below a sedan yanked at 12 m/s (150 kN). */
const BREAK_FORCE = 140_000;
/** The window (s) a cable's tension is averaged over before it is compared to its strength, so the break does not depend on the slice length. */
const BREAK_SMOOTH_S = 0.1;
/** Share of a cable's stretch the solver pulls back in one slice: under Baumgarte's 0.1 to 0.3, since a cable that is already taut only ever stretches by a step's rounding. */
const STRETCH_BIAS = 0.1;
/** The most (m/s) the stretch correction pulls the ends together, so a large error never throws a body. */
const MAX_PULL_IN = 1;
/** Passes over the cables per slice: two cables sharing a car settle on each other. */
const PASSES = 4;
/** Anchors nearer than this (m) have no direction to pull along. */
const MIN_SPAN = 1e-6;

/** A cable end is a point of a car (its car-frame coordinates), of the world, or of a thing in the dummies' world (a dummy, a prop, a box: `RAPIER`, its coordinates the world point the dummies' world last put it at). */
export const WORLD = -1;
export const RAPIER = -2;

/** What a `RAPIER` end is, in `TetherSet.thing`: a kind and its index, one number. */
export const THING = { doll: 1, prop: 2, box: 3 } as const;
const THING_RADIX = 1 << 16;

/** A cable that has pulled this hard (N), about a tenth of a small car's weight, tows; one tied to a car at rest only trembles far below it. */
const TOW_TENSION = 1000;
/** One cable's numbers in `TetherSet.rows`: alive, the two ends' car index, the two ends' coordinates, its length (m), its averaged tension (N), its strength (N), the two ends' things, the actor that fired it (`NO_OWNER`: none) and whether its winch reels. */
export const ROW = 16;
const R_ALIVE = 0;
const R_CAR = 1;
const R_POS = 3;
const R_LENGTH = 9;
const R_TENSION = 10;
export const R_STRENGTH = 11;
const R_THING = 12;
const R_OWNER = 14;
const R_REEL = 15;
/** The owner of a cable no actor fired. */
const NO_OWNER = -1;

/** A thing's `THING` kind and index as the one number `TetherSet.setEnd` keeps, and back. */
export function thingCode(kind: number, index: number): number {
  return kind * THING_RADIX + index;
}

export function thingKind(code: number): number {
  return Math.floor(code / THING_RADIX);
}

export function thingIndex(code: number): number {
  return code % THING_RADIX;
}

/** The cables of a world: at most `MAX_TETHERS`, each held in a row of numbers so a step with none costs one read of `count`. */
export class TetherSet {
  readonly rows = new Float64Array(MAX_TETHERS * ROW);
  /** Cables alive. */
  count = 0;
  /** Some cable's winch reels; assigned, every cable's does (the all-cables switch; `setReel` reels one actor's). */
  get reeling(): boolean {
    for (let i = 0; i < MAX_TETHERS; i++) if (this.isAlive(i) && this.reels(i)) return true;
    return false;
  }

  set reeling(on: boolean) {
    for (let i = 0; i < MAX_TETHERS; i++) this.rows[i * ROW + R_REEL] = on ? 1 : 0;
  }

  /** The cable's winch reels it in. */
  reels(slot: number): boolean {
    return this.rows[slot * ROW + R_REEL] === 1;
  }

  /** The winch of every cable `owner` fired reels (or stops). */
  setReel(owner: number, on: boolean): void {
    for (let i = 0; i < MAX_TETHERS; i++) if (this.isAlive(i) && this.rows[i * ROW + R_OWNER] === owner) this.rows[i * ROW + R_REEL] = on ? 1 : 0;
  }

  /** The actor that fired cable `slot` (`NO_OWNER`: none). */
  owner(slot: number): number {
    return this.rows[slot * ROW + R_OWNER]!;
  }

  /** The slot a full set gives up next (the oldest). */
  private oldest = 0;
  /** Per slot, the most (N) the cable pulls with: past that its winch slips, and it stretches instead of throwing whoever holds it over; and how fast (m/s) it takes a stretch in. */
  private readonly most = new Float64Array(MAX_TETHERS).fill(Infinity);
  private readonly takesIn = new Float64Array(MAX_TETHERS).fill(MAX_PULL_IN);
  /** Per slot, how near (m) the middles of its two cars come, level: a tow truck's arm holds the car off as well as on. 0: a cable only pulls. */
  private readonly apart = new Float64Array(MAX_TETHERS);
  /** Per slot, 1 once the cable has pulled with `TOW_TENSION`: it tows from then on, slack or not. */
  private readonly towed = new Uint8Array(MAX_TETHERS);

  isAlive(slot: number): boolean {
    return this.rows[slot * ROW + R_ALIVE] === 1;
  }

  /** A fresh cable in a free slot (the oldest one's, if the set is full), fired by `owner` (an actor's car index), its ends unset: set both (`setEnd`), then `fit` it. */
  open(owner = NO_OWNER): number {
    let slot = -1;
    for (let i = 0; i < MAX_TETHERS; i++) {
      if (!this.isAlive(i)) {
        slot = i;
        break;
      }
    }
    if (slot < 0) {
      slot = this.oldest;
      this.release(slot);
    }
    this.oldest = (slot + 1) % MAX_TETHERS;
    const o = slot * ROW;
    this.rows.fill(0, o, o + ROW);
    this.towed[slot] = 0;
    this.most[slot] = Infinity;
    this.takesIn[slot] = MAX_PULL_IN;
    this.apart[slot] = 0;
    this.rows[o + R_ALIVE] = 1;
    this.rows[o + R_OWNER] = owner;
    this.rows[o + R_STRENGTH] = BREAK_FORCE;
    this.count++;
    return slot;
  }

  /** End `end` (0 or 1) of cable `slot`: car `car` (or `WORLD`, or `RAPIER` with its `thing`) at (x, y, z), a car-frame point for a car. */
  setEnd(slot: number, end: number, car: number, x: number, y: number, z: number, thing = 0): void {
    const o = slot * ROW;
    this.rows[o + R_CAR + end] = car;
    this.rows[o + R_POS + 3 * end] = x;
    this.rows[o + R_POS + 3 * end + 1] = y;
    this.rows[o + R_POS + 3 * end + 2] = z;
    this.rows[o + R_THING + end] = thing;
  }

  /** The cable is as long as its ends stand apart now (slack from here on when they come closer). False, and no change, where a car is gone. */
  fit(slot: number, cars: readonly DeformableCar[]): boolean {
    if (!this.anchor(slot, 0, cars, _from) || !this.anchor(slot, 1, cars, _to)) return false;
    this.rows[slot * ROW + R_LENGTH] = _to.distanceTo(_from);
    return true;
  }

  /** The world place of cable `slot`'s end `end` into `out`; false where its car is not in `cars`. */
  anchor(slot: number, end: number, cars: readonly DeformableCar[], out: THREE.Vector3): boolean {
    const o = slot * ROW;
    const car = this.rows[o + R_CAR + end]!;
    out.set(this.rows[o + R_POS + 3 * end]!, this.rows[o + R_POS + 3 * end + 1]!, this.rows[o + R_POS + 3 * end + 2]!);
    if (car === WORLD || car === RAPIER) return true;
    const body = cars[car];
    if (body === undefined) return false;
    out.applyQuaternion(body.group.quaternion).add(body.group.position);
    return true;
  }

  /** The car index (or `WORLD`) cable `slot`'s end `end` is on. */
  endCar(slot: number, end: number): number {
    return this.rows[slot * ROW + R_CAR + end]!;
  }

  /** Whether a cable has an end on car `car`. */
  holdsCar(car: number): boolean {
    if (this.count === 0) return false;
    for (let slot = 0; slot < MAX_TETHERS; slot++) if (this.isAlive(slot) && (this.endCar(slot, 0) === car || this.endCar(slot, 1) === car)) return true;
    return false;
  }

  /** Every cable with a car on it, where its ends are now, a row of `CABLE_ROW` numbers each into `out`; how many. */
  spans(cars: readonly DeformableCar[], out: Float64Array): number {
    let count = 0;
    if (this.count === 0) return count;
    for (let slot = 0; slot < MAX_TETHERS; slot++) {
      if (!this.isAlive(slot) || (this.endCar(slot, 0) < 0 && this.endCar(slot, 1) < 0) || !this.anchor(slot, 0, cars, _from) || !this.anchor(slot, 1, cars, _to)) continue;
      for (let end = 0; end < 2; end++) {
        const at = count * CABLE_ROW + 4 * end;
        const place = end === 0 ? _from : _to;
        out[at] = Math.max(WORLD, this.endCar(slot, end));
        out[at + 1] = place.x;
        out[at + 2] = place.y;
        out[at + 3] = place.z;
      }
      count++;
    }
    return count;
  }

  /** Cable `slot` pulled with `tension` (N) this slice. */
  pulled(slot: number, tension: number): void {
    if (tension > TOW_TENSION) this.towed[slot] = 1;
  }

  /** Whether car `car` is towed: a cable on it has pulled tight since it was tied. One whose other end is a dummy, a prop or a box (`RAPIER`) puts no load on it. */
  pullsCar(car: number): boolean {
    if (this.count === 0) return false;
    for (let slot = 0; slot < MAX_TETHERS; slot++) for (let end = 0; end < 2; end++) if (this.tows(slot, end, car)) return true;
    return false;
  }

  /** Which way a cable that tows car `car` (`pullsCar`) pulls it: 1 from the front, -1 from behind only (a load behind it, or one towed by its tail), 0 for none; then where that cable's other end is now, in `out`. */
  leadOf(car: number, cars: readonly DeformableCar[], out: THREE.Vector3): number {
    const body = cars[car];
    if (this.count === 0 || body === undefined) return 0;
    let lead = 0;
    for (let slot = 0; slot < MAX_TETHERS; slot++) {
      for (let end = 0; end < 2; end++) {
        if (!this.tows(slot, end, car) || !this.anchor(slot, 1 - end, cars, out)) continue;
        const { x, z } = body.group.position;
        if ((out.x - x) * detSin(body.yaw) + (out.z - z) * detCos(body.yaw) > 0) return 1;
        lead = -1;
      }
    }
    return lead;
  }

  /** Cable `slot` tows car `car` by its end `end`. */
  private tows(slot: number, end: number, car: number): boolean {
    return this.isAlive(slot) && this.towed[slot] === 1 && this.endCar(slot, end) === car && this.endCar(slot, 1 - end) !== RAPIER;
  }

  /** The thing (`thingCode` of its `THING` kind and index) on cable `slot`'s `RAPIER` end `end`. */
  thing(slot: number, end: number): number {
    return this.rows[slot * ROW + R_THING + end]!;
  }

  /** End `end` of cable `slot` as it was set (a car end's car-frame point, else a world point) into `out`. */
  point(slot: number, end: number, out: THREE.Vector3): THREE.Vector3 {
    const o = slot * ROW + R_POS + 3 * end;
    return out.set(this.rows[o]!, this.rows[o + 1]!, this.rows[o + 2]!);
  }

  /** Cable `slot` has an end in the dummies' world: that world holds it, the sim's solver leaves it alone. */
  isRapier(slot: number): boolean {
    return this.endCar(slot, 0) === RAPIER || this.endCar(slot, 1) === RAPIER;
  }

  /** Some cable the sim solves is out (not only ones the dummies' world holds). */
  get sim(): boolean {
    if (this.count === 0) return false;
    for (let i = 0; i < MAX_TETHERS; i++) if (this.isAlive(i) && !this.isRapier(i)) return true;
    return false;
  }

  /** Where the dummies' world has `RAPIER` end `end` of cable `slot` now, and how long its rope is. */
  setPlace(slot: number, end: number, x: number, y: number, z: number, length: number): void {
    const o = slot * ROW;
    this.rows[o + R_POS + 3 * end] = x;
    this.rows[o + R_POS + 3 * end + 1] = y;
    this.rows[o + R_POS + 3 * end + 2] = z;
    this.rows[o + R_LENGTH] = length;
  }

  length(slot: number): number {
    return this.rows[slot * ROW + R_LENGTH]!;
  }

  /** A winch other than the hook's own has wound cable `slot` in to `length` m: gently, where the retract would throw a car. */
  wind(slot: number, length: number): void {
    this.rows[slot * ROW + R_LENGTH] = length;
  }

  /** Cable `slot` is on a winch of its own (`wind`): it slips at a pull of `newtons` and winds a load in at `speed` m/s at most. */
  setWinch(slot: number, newtons: number, speed: number): void {
    this.most[slot] = newtons;
    this.takesIn[slot] = speed;
  }

  /** The most (N) cable `slot` pulls with, Infinity for as hard as it takes; and the most (m/s) it takes a stretch in. */
  slipsAt(slot: number): number {
    return this.most[slot]!;
  }

  takesInAt(slot: number): number {
    return this.takesIn[slot]!;
  }

  /** The middles of cable `slot`'s two cars stay `metres` apart at least, level. */
  setApart(slot: number, metres: number): void {
    this.apart[slot] = metres;
  }

  apartOf(slot: number): number {
    return this.apart[slot]!;
  }

  /** Cable `slot` as the host's frame has it, for drawing only: alive, `length` m long, tension `strain` of a strength of 1. */
  setDrawn(slot: number, length: number, strain: number): void {
    const o = slot * ROW;
    if (this.rows[o + R_ALIVE] !== 1) {
      this.rows[o + R_ALIVE] = 1;
      this.count++;
    }
    this.rows[o + R_LENGTH] = length;
    this.rows[o + R_TENSION] = strain;
    this.rows[o + R_STRENGTH] = 1;
  }

  /** The cable's tension (N), averaged over `BREAK_SMOOTH_S`. */
  tension(slot: number): number {
    return this.rows[slot * ROW + R_TENSION]!;
  }

  release(slot: number): void {
    if (!this.isAlive(slot)) return;
    this.rows[slot * ROW + R_ALIVE] = 0;
    this.count--;
  }

  clear(): void {
    for (let i = 0; i < MAX_TETHERS; i++) this.release(i);
    this.reeling = false;
  }
}

const _from = new THREE.Vector3();
const _to = new THREE.Vector3();
const _centre = new THREE.Vector3();
const _spin = new THREE.Vector3();
const _inverse = new THREE.Quaternion();

/** One end of a cable in one slice: where it is, its arm from its body's centre of mass, and what its body gives to a pull along the cable. */
class End {
  car: DeformableCar | null = null;
  readonly point = new THREE.Vector3();
  readonly arm = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  readonly lever = new THREE.Vector3();
  mass = 0;
  /** Takes a spin from a pull off its centre: an intact car's rigid body, not a wreck's masses. */
  rotates = false;
}

const _ends = Array.from({ length: 2 * MAX_TETHERS }, () => new End());
const _axes = Array.from({ length: MAX_TETHERS }, () => new THREE.Vector3());
/** Per cable this slice: whether it is solved, the inverse mass of its pull, the closing speed it asks for (m/s, negative: pull in), the impulse it may still give and the impulse it has given. */
const W_LIVE = 0;
const W_INVERSE_MASS = 1;
const W_TARGET = 2;
const W_ROOM = 3;
const W_GIVEN = 4;
const W_STRIDE = 5;
const _work = new Float64Array(MAX_TETHERS * W_STRIDE);
/** Per cable whose cars are held apart (`setApart`): the level way from the first's middle to the second's, and the speed (m/s) they may close at, negative where they must part. */
const _barAxes = Array.from({ length: MAX_TETHERS }, () => new THREE.Vector3());
const _mayClose = new Float64Array(MAX_TETHERS);

/** A car's tether-end fields for the point `anchor` of it (world), or the world's when `car` is null. */
function placeEnd(end: End, car: DeformableCar | null, anchor: THREE.Vector3): void {
  end.car = car;
  end.point.copy(anchor);
  if (car === null) {
    end.arm.set(0, 0, 0);
    end.mass = 0;
    end.rotates = false;
    return;
  }
  _centre.copy(rigidCentre(car)).applyQuaternion(car.group.quaternion).add(car.group.position);
  end.arm.copy(anchor).sub(_centre);
  end.mass = CLASSES[carClass(car)].mass;
  end.rotates = car.rigid;
}

/** Whether a tether may hold `car`: a put-away, vaporized or fallen car is out of the game. */
function holdable(car: DeformableCar): boolean {
  return !car.stored && !car.vaporized && !car.falling;
}

/** The inverse mass a pull along `axis` at `end` sees: 1/m with the spin its lever gives an intact car; 0 for the world. */
function inverseMassAt(end: End, axis: THREE.Vector3): number {
  const car = end.car;
  if (car === null) return 0;
  end.lever.crossVectors(end.arm, axis);
  if (!end.rotates) return 1 / end.mass;
  _inverse.copy(car.group.quaternion).invert();
  _spin.copy(end.lever);
  invInertia(_spin, car.group.quaternion, _inverse, car.frame.invI);
  return (1 + _spin.dot(end.lever)) / end.mass;
}

function pointVelocity(end: End): void {
  const car = end.car;
  if (car === null) {
    end.velocity.set(0, 0, 0);
    return;
  }
  end.velocity.crossVectors(car.angular, end.arm).add(car.velocity);
}

/** Impulse `j` (N s, signed) along `axis` at `end`: the body's velocity (and its masses', for a wreck) and, for an intact car, its spin. */
function push(end: End, axis: THREE.Vector3, j: number): void {
  const car = end.car;
  if (car === null) return;
  const dv = j / end.mass;
  shift(end, axis, j);
  if (end.rotates) {
    _inverse.copy(car.group.quaternion).invert();
    _spin.crossVectors(end.arm, axis);
    invInertia(_spin, car.group.quaternion, _inverse, car.frame.invI);
    car.angular.addScaledVector(_spin, dv);
  }
}

/** Impulse `j` along `axis` through the middle of `end`'s car: no spin. */
function shift(end: End, axis: THREE.Vector3, j: number): void {
  const car = end.car!;
  const dv = j / end.mass;
  if (car.asleep) car.wake();
  car.velocity.addScaledVector(axis, dv);
  if (end.rotates) return;
  const masses = car.deform.masses;
  for (let i = 0; i < masses.length; i++) masses[i]!.vel.addScaledVector(axis, dv);
}

/** Cable `slot`'s ends and axis (end 0 toward end 1) as the slice of `h` s finds them, and what it asks of them; false when it cannot be solved (a car gone, the ends on one spot). */
function prepare(set: TetherSet, slot: number, cars: readonly DeformableCar[], h: number): boolean {
  const o = slot * ROW;
  const carA = set.rows[o + R_CAR]!;
  const carB = set.rows[o + R_CAR + 1]!;
  if (carA === carB) return false;
  const bodyA = carA === WORLD ? null : cars[carA];
  const bodyB = carB === WORLD ? null : cars[carB];
  if (bodyA === undefined || bodyB === undefined) return false;
  if ((bodyA !== null && !holdable(bodyA)) || (bodyB !== null && !holdable(bodyB))) return false;
  set.anchor(slot, 0, cars, _from);
  set.anchor(slot, 1, cars, _to);
  const a = _ends[2 * slot]!;
  const b = _ends[2 * slot + 1]!;
  placeEnd(a, bodyA, _from);
  placeEnd(b, bodyB, _to);
  const axis = _axes[slot]!.copy(_to).sub(_from);
  const span = axis.length();
  if (span < MIN_SPAN) return false;
  axis.divideScalar(span);
  const inverse = inverseMassAt(a, axis) + inverseMassAt(b, axis);
  if (inverse <= 0) return false;
  // The winch takes up slack at once: it reels from where the ends stand, and never lets the cable out.
  const reel = set.rows[o + R_REEL] === 1;
  if (reel) set.rows[o + R_LENGTH] = Math.min(set.rows[o + R_LENGTH]!, Math.max(Math.min(WINCH_MIN_LENGTH, set.rows[o + R_LENGTH]!), span - WINCH_SPEED * h));
  const stretch = span - set.rows[o + R_LENGTH]!;
  const w = slot * W_STRIDE;
  _work[w + W_LIVE] = 1;
  _work[w + W_INVERSE_MASS] = inverse;
  _work[w + W_ROOM] = (reel ? RETRACT_FORCE : set.slipsAt(slot)) * h;
  _work[w + W_TARGET] = stretch <= 0 || reel ? -stretch / h : -Math.min((STRETCH_BIAS * stretch) / h, set.takesInAt(slot));
  const apart = set.apartOf(slot);
  if (apart > 0 && bodyA !== null && bodyB !== null) {
    const bar = _barAxes[slot]!.subVectors(bodyB.group.position, bodyA.group.position).setY(0);
    const room = bar.length() - apart;
    bar.normalize();
    _mayClose[slot] = room > 0 ? room / h : Math.max((STRETCH_BIAS * room) / h, -MAX_PULL_IN);
  } else _mayClose[slot] = Infinity;
  return true;
}

/** One pass of the bar that holds cable `slot`'s two cars apart: as much on the one as on the other, through their middles, so it turns neither. */
function holdOff(slot: number): void {
  if (_work[slot * W_STRIDE + W_LIVE] === 0 || _mayClose[slot] === Infinity) return;
  const a = _ends[2 * slot]!;
  const b = _ends[2 * slot + 1]!;
  const axis = _barAxes[slot]!;
  const excess = a.car!.velocity.dot(axis) - b.car!.velocity.dot(axis) - _mayClose[slot]!;
  if (excess <= 0) return;
  const j = excess / (1 / a.mass + 1 / b.mass);
  shift(a, axis, -j);
  shift(b, axis, j);
}

/**
 * One slice of every cable, after the contact passes: each cable pulls its two ends together only while they are farther apart than its length
 * (a one-sided distance constraint, solved as impulses at the anchors with the bodies' mass and inertia), asks for a retract's speed while the
 * retract is held at a capped force, and snaps once its averaged tension passes its strength. A slack cable gives nothing.
 */
export function solveTethers(set: TetherSet, cars: readonly DeformableCar[], h: number): void {
  _work.fill(0);
  for (let slot = 0; slot < MAX_TETHERS; slot++) {
    if (set.isAlive(slot) && !set.isRapier(slot) && !holds(set, slot, cars, h)) {
      set.release(slot);
      _work[slot * W_STRIDE + W_LIVE] = 0;
    }
  }
  for (let pass = 0; pass < PASSES; pass++) {
    for (let slot = 0; slot < MAX_TETHERS; slot++) {
      pull(slot);
      holdOff(slot);
    }
  }
  for (let slot = 0; slot < MAX_TETHERS; slot++) wear(set, slot, h);
}

/** Whether cable `slot` can be solved this slice and stands the load it is about to carry: a shock past its strength snaps it before it stops anything. */
function holds(set: TetherSet, slot: number, cars: readonly DeformableCar[], h: number): boolean {
  return prepare(set, slot, cars, h) && tensionAfter(set, slot, wanted(slot), h) <= set.rows[slot * ROW + R_STRENGTH]!;
}

/** The impulse (N s) cable `slot` still wants to give: what brings its ends' closing speed down to what it asks, within the room the retract's force leaves. */
function wanted(slot: number): number {
  const w = slot * W_STRIDE;
  const axis = _axes[slot]!;
  pointVelocity(_ends[2 * slot]!);
  pointVelocity(_ends[2 * slot + 1]!);
  const closing = _to.copy(_ends[2 * slot + 1]!.velocity).sub(_ends[2 * slot]!.velocity).dot(axis);
  const excess = closing - _work[w + W_TARGET]!;
  return excess <= 0 ? 0 : Math.min(excess / _work[w + W_INVERSE_MASS]!, _work[w + W_ROOM]! - _work[w + W_GIVEN]!);
}

/** One pass of cable `slot`: its wanted impulse, given to the two ends. */
function pull(slot: number): void {
  if (_work[slot * W_STRIDE + W_LIVE] === 0) return;
  const j = wanted(slot);
  if (j <= 0) return;
  push(_ends[2 * slot]!, _axes[slot]!, j);
  push(_ends[2 * slot + 1]!, _axes[slot]!, -j);
  _work[slot * W_STRIDE + W_GIVEN] = _work[slot * W_STRIDE + W_GIVEN]! + j;
}

/** Cable `slot`'s tension (N) after a slice of `h` s in which it gives `impulse` (N s): the impulse as a force, averaged over `BREAK_SMOOTH_S`. */
function tensionAfter(set: TetherSet, slot: number, impulse: number, h: number): number {
  const tension = set.rows[slot * ROW + R_TENSION]!;
  return tension + (impulse / h - tension) * (h / (BREAK_SMOOTH_S + h));
}

/** Cable `slot` keeps this slice's tension; it snaps past its strength. */
function wear(set: TetherSet, slot: number, h: number): void {
  if (_work[slot * W_STRIDE + W_LIVE] === 0) return;
  const tension = tensionAfter(set, slot, _work[slot * W_STRIDE + W_GIVEN]!, h);
  set.rows[slot * ROW + R_TENSION] = tension;
  set.pulled(slot, tension);
  if (tension > set.rows[slot * ROW + R_STRENGTH]!) set.release(slot);
}
