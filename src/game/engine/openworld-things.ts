import * as THREE from "three";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { GRAVITY } from "../kernel/constants.ts";
import { hypot3 } from "../kernel/physics-core.js";
import { EFFECT } from "../present/effect-synth.ts";
import { type HeldArt, heldGeometry } from "../present/held-art.ts";
import { surfaceSoundMat } from "../present/hit-sound.ts";
import type { CitySounds } from "./engine-audio-effects.ts";
import type { DrawnFloor } from "../present/civilian-pose.ts";
import { askStreet, LIFTED, POINT } from "../present/street-lift.ts";
import { smoothstep } from "../present/walker-math.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";
import { HELD, heldItem } from "../world/openworld/held-items.ts";
import { LOWER_S } from "./engine-onfoot-carry.ts";
import { CITY_HEARS_S } from "./engine-openworld.ts";

/** Things let go of that this machine moves at once: the oldest goes for the next. */
const SLOTS = 12;
/** A slot is empty; its thing falls or flies; goes down from the hand to where it stands; lies there. */
const GONE = 0;
const FLYING = 1;
const LOWERING = 2;
const LYING = 3;
/** Let fall, it turns onto its side at this rate (rad/s): on its side before it lands from the hand; thrown it goes on turning at the second; once it has hit something it turns on to its next side at the third. */
const FALL_TURN = 5;
const THROWN_TURN = 9;
const SETTLE_TURN = 12;
const ON_ITS_SIDE = Math.PI / 2;
/** What a hit leaves of its speed: up off the ground, along it, and back off what stands in its way. A bounce slower than this (m/s) is none. Tuned by feel. */
const BOUNCE_UP = 0.2;
const BOUNCE_ALONG = 0.4;
const BOUNCE_BACK = 0.3;
const STILL = 0.8;
/** What it meets is felt for with a ball of this radius (m), and the ground under it this far (m) down. */
const BALL = 0.03;
const UNDER = 0.05;
/** One that has not come to rest by now (s) stays where it is. */
const LONGEST_FLIGHT_S = 8;
/** Each points this much (rad) round from the last. */
const TURN_ROUND = 2.4;
/** One higher than this (m) over the ground may stand on a car, and falls once that car has moved this far (m). */
const OFF_GROUND = 0.25;
const CAR_MOVED = 0.15;

/** By thing (`HELD`), what it sounds like on something hard; a cup of paper, food and the rest make no sound worth hearing. */
const KNOCK: Partial<Record<number, number>> = {
  ...Object.fromEntries([HELD.bottle, HELD.glass, HELD.cocktail, HELD.tumbler, HELD.shot].map((id) => [id, EFFECT.clink])),
  ...Object.fromEntries([HELD.can, HELD.fork, HELD.golfClub].map((id) => [id, EFFECT.dink])),
  ...Object.fromEntries([HELD.bat, HELD.stick, HELD.broom, HELD.phone, HELD.screen].map((id) => [id, EFFECT.tock])),
};
/** One that comes down at this speed (m/s) is as loud as it gets; put down or taken up by a hand it is this loud (0 to 1). */
const LOUD_FALL = 6;
export const BY_HAND = 0.3;

/** What moving things needs of the engine. */
type ThingsHost = {
  /** What they are heard by; absent: by nothing (a harness without sound). */
  sounds?(): CitySounds;
  /** How far (m) along `ray`, within `range`, a thing player `actor` let go of gets before a wall, a car or somebody is in its way; whom it hits takes it as a shove (`OpenWorldDirector.thrownAt`). */
  thrownAt(actor: number, ray: LookRay, range: number): number;
  /** How far a ball gets before something solid stops it (`RagdollThrower.sightClear`). */
  sightClear(x: number, y: number, z: number, dx: number, dy: number, dz: number, length: number, radius: number): number;
  /** Thing `id` came to rest at (x, y, z), its foot there: the authority tells the city. */
  lies(id: number, x: number, y: number, z: number): void;
  /** What lay at (x, z) is there no more. */
  gone(x: number, z: number): void;
  /** The city has a piece lying at (x, z) by now: it draws it, and this machine's own goes. */
  cityHas(x: number, z: number): boolean;
  /** The car whose top is right under (x, y, z), -1 for none, and where car `car` is. */
  carUnder(x: number, y: number, z: number): number;
  carAt(car: number): { x: number; z: number } | null;
  /** How high the street is drawn over the ground. */
  floor(): DrawnFloor | null;
};

const _euler = new THREE.Euler(0, 0, 0, "YXZ");
const _turn = new THREE.Quaternion();
const _at = new THREE.Vector3();
const _matrix = new THREE.Matrix4();
const _still = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1);

/** The cups, cans and whatever else hands have let go of: each flies, falls or is lowered on every machine alike from the spot and speed its holder's record says, lies where it comes to rest, and is the city's litter from then on (`lies`). */
export class OpenWorldThings {
  private readonly host: ThingsHost;
  private next = 0;
  private readonly state = new Uint8Array(SLOTS);
  private readonly id = new Uint8Array(SLOTS);
  private readonly actor = new Int8Array(SLOTS);
  /** 1 once it has struck somebody or something on its way: from then on only what is solid stops it, or it would hang on whoever is under it. */
  private readonly struck = new Uint8Array(SLOTS);
  private readonly pos = new Float64Array(3 * SLOTS);
  private readonly vel = new Float64Array(3 * SLOTS);
  /** Where one being lowered came from and goes to. */
  private readonly from = new Float64Array(3 * SLOTS);
  private readonly to = new Float64Array(3 * SLOTS);
  /** How far each has turned onto its side (rad), where that ends and how fast it goes. */
  private readonly tipped = new Float64Array(SLOTS);
  private readonly tipTo = new Float64Array(SLOTS);
  private readonly tipRate = new Float64Array(SLOTS);
  private readonly age = new Float64Array(SLOTS);
  /** Authority: the car each lies on (-1: none), and where that car was. */
  private readonly car = new Int8Array(SLOTS).fill(-1);
  private readonly carWas = new Float64Array(2 * SLOTS);
  private readonly ray = new LookRay();
  /** The frame's seconds (a double handed across a call is boxed; a field is written in place). */
  dt = 0;

  constructor(host: ThingsHost) {
    this.host = host;
  }

  /** Thing `id` leaves player `actor`'s hand at `from`, thrown at `v` m/s or let fall. */
  fly(actor: number, id: number, from: THREE.Vector3, v: THREE.Vector3): void {
    const slot = this.begin(FLYING, actor, id, from);
    v.toArray(this.vel, 3 * slot);
    const thrown = v.x !== 0 || v.z !== 0;
    this.tipTo[slot] = thrown ? Infinity : ON_ITS_SIDE;
    this.tipRate[slot] = thrown ? THROWN_TURN : FALL_TURN;
  }

  /** Thing `id` goes down from player `actor`'s hand at `from` to stand with its foot at `to`. */
  stand(actor: number, id: number, from: THREE.Vector3, to: THREE.Vector3): void {
    const slot = this.begin(LOWERING, actor, id, from);
    // What does not stand up by itself is laid down.
    this.tipTo[slot] = heldItem(id).carry === "upright" ? 0 : ON_ITS_SIDE;
    this.tipRate[slot] = SETTLE_TURN;
    from.toArray(this.from, 3 * slot);
    to.toArray(this.to, 3 * slot);
    this.to[3 * slot + 1] = to.y + this.halfHeight(id, this.tipTo[slot]!);
  }

  private begin(state: number, actor: number, id: number, from: THREE.Vector3): number {
    const slot = this.next % SLOTS;
    this.next++;
    this.state[slot] = state;
    this.actor[slot] = actor;
    this.id[slot] = id;
    this.tipped[slot] = 0;
    this.age[slot] = 0;
    this.struck[slot] = 0;
    this.car[slot] = -1;
    from.toArray(this.pos, 3 * slot);
    return slot;
  }

  /** How far (m) the middle of thing `id`, turned by `tipped`, is over what it lies on. */
  private halfHeight(id: number, tipped: number): number {
    const box = heldGeometry(id).boundingBox!;
    return tipped === 0 ? -box.min.y : box.max.z;
  }

  /** The one lying nearest (x, z) within `reach` m whose foot is between `low` and `high` m, -1 for none. */
  near(x: number, z: number, low: number, high: number, reach: number): number {
    let best = -1;
    let bestGap = reach;
    for (let slot = 0; slot < SLOTS; slot++) {
      if (this.state[slot] !== LYING || this.pos[3 * slot + 1]! < low || this.pos[3 * slot + 1]! > high) continue;
      const gap = hypot3(this.pos[3 * slot]! - x, 0, this.pos[3 * slot + 2]! - z);
      if (gap > bestGap) continue;
      bestGap = gap;
      best = slot;
    }
    return best;
  }

  idOf(slot: number): number {
    return this.id[slot]!;
  }

  /** Where the one in `slot` is, into `out`. */
  spotOf(slot: number, out: THREE.Vector3): THREE.Vector3 {
    return out.fromArray(this.pos, 3 * slot);
  }

  /** What lies within `reach` m of `at` here, if anything, is in somebody's hand now; whether it was litter, which the city hears of. */
  taken(at: THREE.Vector3, reach: number): boolean {
    const slot = this.near(at.x, at.z, at.y - reach, at.y + reach, reach);
    if (slot < 0) return false;
    this.drop(slot);
    return heldItem(this.id[slot]!).litter !== null;
  }

  private drop(slot: number): void {
    this.state[slot] = GONE;
    this.car[slot] = -1;
  }

  /** The scene is left: nothing lies about. */
  clear(): void {
    this.state.fill(GONE);
    this.car.fill(-1);
  }

  /** Once a frame, with `dt` set: every thing moves on, and those the city does not draw go into `art`. */
  frame(art: HeldArt): void {
    const floor = this.host.floor();
    for (let slot = 0; slot < SLOTS; slot++) {
      const state = this.state[slot]!;
      if (state === GONE) {
        if (this.car[slot]! >= 0) this.ride(slot);
        continue;
      }
      this.age[slot] = this.age[slot]! + this.dt;
      if (state === FLYING) this.move(slot);
      else if (state === LOWERING) this.lower(slot);
      else if (heldItem(this.id[slot]!).litter !== null && (this.age[slot]! > CITY_HEARS_S || this.host.cityHas(this.pos[3 * slot]!, this.pos[3 * slot + 2]!))) this.state[slot] = GONE;
      else if (this.car[slot]! >= 0) this.ride(slot);
      if (this.state[slot] === GONE) continue;
      if (this.tipped[slot]! < this.tipTo[slot]!) this.tipped[slot] = Math.min(this.tipTo[slot]!, this.tipped[slot]! + this.tipRate[slot]! * this.dt);
      _euler.set(this.tipped[slot]!, slot * TURN_ROUND, 0, "YXZ");
      art.add(this.id[slot]!, _matrix.compose(this.drawnAt(slot, floor), _turn.setFromEuler(_euler), ONE));
    }
  }

  /** Where thing `slot` is drawn: no lower than the street is where it is. */
  private drawnAt(slot: number, floor: DrawnFloor | null): THREE.Vector3 {
    _at.fromArray(this.pos, 3 * slot);
    if (floor === null) return _at;
    const box = heldGeometry(this.id[slot]!).boundingBox!;
    POINT[0] = _at.x;
    POINT[1] = _at.y - (this.tipped[slot] === 0 ? -box.min.y : box.max.z);
    POINT[2] = _at.z;
    POINT[LIFTED] = 0;
    askStreet(floor);
    _at.y += POINT[LIFTED]!;
    return _at;
  }

  private lower(slot: number): void {
    const share = smoothstep(Math.min(1, this.age[slot]! / LOWER_S));
    for (let axis = 3 * slot; axis < 3 * slot + 3; axis++) this.pos[axis] = this.from[axis]! + share * (this.to[axis]! - this.from[axis]!);
    if (share < 1 || this.tipped[slot] !== this.tipTo[slot]) return;
    this.knocks(this.id[slot]!, BY_HAND, this.pos[3 * slot]!, this.pos[3 * slot + 1]!, this.pos[3 * slot + 2]!);
    this.rest(slot);
  }

  /** Thing `id` is heard to touch something hard at (x, y, z). */
  knocks(id: number, strength: number, x: number, y: number, z: number): void {
    const kind = KNOCK[id];
    if (kind !== undefined) this.host.sounds?.().cityEffect(kind, strength, x, y, z);
  }

  /** Thing `slot` is heard to come down on the ground at `speed` m/s. */
  private fallsOnGround(slot: number, speed: number): void {
    const kind = KNOCK[this.id[slot]!];
    if (kind === undefined || speed < STILL) return;
    const at = 3 * slot;
    const { pos } = this;
    this.host.sounds?.().cityLanding(kind, speed / LOUD_FALL, surfaceSoundMat(activeGround().surfaceAt(pos[at]!, pos[at + 2]!, pos[at + 1]!)), pos[at]!, pos[at + 1]!, pos[at + 2]!);
  }

  /** One frame of its flight: on its way unless something is in it; on the ground or on top of something it bounces and comes to rest, off anything else it bounces back. */
  private move(slot: number): void {
    const { pos, vel, ray, dt } = this;
    const at = 3 * slot;
    if (this.age[slot]! > LONGEST_FLIGHT_S) return this.rest(slot);
    vel[at + 1] = vel[at + 1]! - GRAVITY * dt;
    const speed = hypot3(vel[at]!, vel[at + 1]!, vel[at + 2]!);
    if (speed === 0) return;
    const way = speed * dt;
    ray.eyeX = pos[at]!;
    ray.eyeY = pos[at + 1]!;
    ray.eyeZ = pos[at + 2]!;
    ray.dirX = vel[at]! / speed;
    ray.dirY = vel[at + 1]! / speed;
    ray.dirZ = vel[at + 2]! / speed;
    const clear = this.host.sightClear(ray.eyeX, ray.eyeY, ray.eyeZ, ray.dirX, ray.dirY, ray.dirZ, way, BALL);
    const range = way + BALL;
    const met = this.struck[slot] === 1 ? range : this.host.thrownAt(this.actor[slot]!, ray, range);
    if (met < range) this.struck[slot] = 1;
    const free = Math.min(met - BALL, clear);
    const gone = Math.max(0, Math.min(way, free));
    pos[at] = pos[at]! + ray.dirX * gone;
    pos[at + 1] = pos[at + 1]! + ray.dirY * gone;
    pos[at + 2] = pos[at + 2]! + ray.dirZ * gone;
    const half = this.halfHeight(this.id[slot]!, ON_ITS_SIDE);
    const ground = activeGround().heightAt(pos[at]!, pos[at + 2]!, pos[at + 1]!);
    const over = pos[at + 1]! - half - (ground === NO_FLOOR ? 0 : ground);
    if (over <= 0) {
      pos[at + 1] = pos[at + 1]! - over;
      this.fallsOnGround(slot, -vel[at + 1]!);
      this.land(slot);
    } else if (met < range || clear < way) {
      const isOnTop = vel[at + 1]! < 0 && this.host.sightClear(pos[at]!, pos[at + 1]!, pos[at + 2]!, 0, -1, 0, UNDER, BALL) < UNDER;
      const into = isOnTop ? -vel[at + 1]! : speed;
      if (into >= STILL) this.knocks(this.id[slot]!, into / LOUD_FALL, pos[at]!, pos[at + 1]!, pos[at + 2]!);
      if (isOnTop) this.land(slot);
      else {
        vel[at] = -BOUNCE_BACK * vel[at]!;
        vel[at + 2] = -BOUNCE_BACK * vel[at + 2]!;
        this.settleOnSide(slot);
      }
    }
  }

  /** It hits what it falls on: a small hop, or none any more. */
  private land(slot: number): void {
    const { vel } = this;
    const at = 3 * slot;
    this.settleOnSide(slot);
    vel[at + 1] = -BOUNCE_UP * Math.min(0, vel[at + 1]!);
    if (vel[at + 1]! < STILL) vel[at + 1] = 0;
    vel[at] = BOUNCE_ALONG * vel[at]!;
    vel[at + 2] = BOUNCE_ALONG * vel[at + 2]!;
    if (hypot3(vel[at]!, vel[at + 1]!, vel[at + 2]!) < STILL && this.tipped[slot] === this.tipTo[slot]) this.rest(slot);
  }

  /** It turns on to the next side it can lie on, and no farther. */
  private settleOnSide(slot: number): void {
    if (this.tipTo[slot]! < Infinity) return;
    this.tipTo[slot] = ON_ITS_SIDE + Math.PI * Math.ceil((this.tipped[slot]! - ON_ITS_SIDE) / Math.PI);
    this.tipRate[slot] = SETTLE_TURN;
  }

  private rest(slot: number): void {
    const { pos } = this;
    const at = 3 * slot;
    this.state[slot] = LYING;
    this.age[slot] = 0;
    this.tipped[slot] = Math.min(this.tipTo[slot]!, this.tipped[slot]!);
    const foot = pos[at + 1]! - this.halfHeight(this.id[slot]!, this.tipTo[slot]!);
    this.host.lies(this.id[slot]!, pos[at]!, foot, pos[at + 2]!);
    const ground = activeGround().heightAt(pos[at]!, pos[at + 2]!, pos[at + 1]!);
    if (foot - (ground === NO_FLOOR ? 0 : ground) < OFF_GROUND) return;
    const car = this.host.carUnder(pos[at]!, pos[at + 1]!, pos[at + 2]!);
    const where = car < 0 ? null : this.host.carAt(car);
    if (where === null) return;
    this.car[slot] = car;
    this.carWas[2 * slot] = where.x;
    this.carWas[2 * slot + 1] = where.z;
  }

  /** What stands on a car falls once the car has driven out from under it. */
  private ride(slot: number): void {
    const where = this.host.carAt(this.car[slot]!);
    if (where !== null && hypot3(where.x - this.carWas[2 * slot]!, 0, where.z - this.carWas[2 * slot + 1]!) < CAR_MOVED) return;
    const { pos } = this;
    const at = 3 * slot;
    const under = this.halfHeight(this.id[slot]!, this.tipped[slot]!) + UNDER;
    if (this.host.sightClear(pos[at]!, pos[at + 1]!, pos[at + 2]!, 0, -1, 0, under, BALL) < under) return;
    this.car[slot] = -1;
    // Somebody else has had it meanwhile.
    if (this.state[slot] === GONE && heldItem(this.id[slot]!).litter !== null && !this.host.cityHas(pos[at]!, pos[at + 2]!)) return;
    this.host.gone(pos[at]!, pos[at + 2]!);
    this.state[slot] = FLYING;
    this.age[slot] = 0;
    this.struck[slot] = 0;
    _still.toArray(this.vel, at);
    this.tipTo[slot] = ON_ITS_SIDE;
    this.tipRate[slot] = FALL_TURN;
  }
}
