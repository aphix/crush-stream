import * as THREE from "three";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import type { FootHud } from "../hud/hud-store.ts";
import { detCos, detSin } from "../kernel/physics-core.js";
import { throughUse } from "../present/hand-grips.ts";
import { PARTS } from "../present/ragdoll-body.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";
import { blowOf, HELD, heldItem, isSwung, isTasted, isWeapon } from "../world/openworld/held-items.ts";
import { TORSO_ABOVE_FEET } from "./body-follow.ts";
import { type CarryHost, OnFootCarry, setDownSpot } from "./engine-onfoot-carry.ts";
import { type GolfHost, OnFootGolf } from "./engine-onfoot-golf.ts";
import type { PeopleHere } from "./engine-onfoot-talk.ts";
import { besideDoor } from "./onfoot-doors.ts";
import type { FigurePose } from "./openworld-players.ts";

/** What his hands need of the on-foot director and the engine. */
export type HandsHost = CarryHost & GolfHost & {
  people(): PeopleHere;
  /** Where thing `id` is in his hand as he is drawn, into `out`. */
  palm(id: number, out: THREE.Vector3): void;
  /** Thing `id` leaves his hand at `from`, thrown at `v` m/s or let fall; goes down to stand with its foot at `to`: everybody in a room sees it. */
  thingThrown(id: number, from: THREE.Vector3, v: THREE.Vector3): void;
  thingStood(id: number, from: THREE.Vector3, to: THREE.Vector3): void;
  /** He takes a sip or a bite: the others in a room see it. */
  sipped(): void;
  /** What is in his hands changed: the HUD is told at once. */
  changed(): void;
};

/** He throws at the point this far (m) along his aim, and it also goes up this fast (m/s). Tuned by feel. */
const AIM_M = 25;
const THROW_UP = 2;
/** He sets a thing down as far (m) before him as he has room, between these, on whatever is there: felt for with a ball of this radius (m) from this far (m) over his feet, higher than a counter and lower than a shelf. Tuned by feel. */
const SET_FAR = 0.75;
const SET_NEAR = 0.45;
const SET_STEP = 0.15;
const SET_BALL = 0.04;
const SET_OVER_FEET = 1.35;
/** Nothing is set down farther (m) under his feet than this. */
const SET_BELOW = 0.6;
/** The ground a load is stood on is this far (m) over or under the ground he stands on at most. Tuned by feel. */
export const LOAD_FLOOR = 0.8;
/** One he put down himself is known again within this far (m) of where he left it, with what is left in it. */
const HIS_OWN = 0.3;

const _torso = new THREE.Vector3();
const _from = new THREE.Vector3();
const _to = new THREE.Vector3();
const _v = new THREE.Vector3();
const _spot = { x: 0, z: 0 };
const _beside = new THREE.Vector3();
const _aim = new LookRay();

/** Feet this far (m) or more over the ground stand on something it does not know: a roof, a landing, a room's upper floor. */
const OFF_THE_GROUND = 1.5;

/** The height (m) `torso`'s feet are at: the ground's under it, or their own where that is far below, or where they are far below the street (a cellar's slab lies on ground sunk deeper). */
export function feetUnder(torso: THREE.Vector3): number {
  const ground = Math.max(0, activeGround().heightAt(torso.x, torso.z, torso.y));
  const own = torso.y - TORSO_ABOVE_FEET;
  return Math.abs(own - ground) < OFF_THE_GROUND ? ground : own;
}

/** What is in his hands, and the only thing that says so: a weapon, or something that is none in one hand, or a bin or a news box in both (`load`). Everything that is no weapon is used, thrown, set down and let fall the same way (`HELD_ITEMS`). */
export class OnFootHands {
  readonly load: OnFootCarry;
  /** What he does with a golf club where there is a ball to hit. */
  readonly golf: OnFootGolf;
  private readonly host: HandsHost;
  /** His figure while it is drawn in his walker's place: he sets things down from there. */
  private readonly figure: () => FigurePose | null;
  private thing: number = HELD.none;
  /** How often it can still be used, and the seconds since he last began to. */
  private left = 0;
  private usedFor = Infinity;
  /** The seconds until what he is swinging leaves his hand (under 0: he swings nothing). */
  private throwIn = -1;
  /** What he last put down, how much was left of it and where. */
  private putId: number = HELD.none;
  private putLeft = 0;
  private readonly putAt = new THREE.Vector3();
  /** How far through a sip or a bite he is (`CrowdPoses.use`), written once a frame: worked out by each reader, the seconds would be boxed on their way to it. */
  use = 0;

  constructor(host: HandsHost, figure: () => FigurePose | null) {
    this.host = host;
    this.figure = figure;
    this.load = new OnFootCarry(host);
    this.golf = new OnFootGolf(host);
  }

  /** What is in his hands (`HELD`). */
  get held(): number {
    return this.load.index >= 0 ? this.load.id : this.thing;
  }

  /** Something that is no weapon is in one of his hands. */
  get full(): boolean {
    return !isWeapon(this.thing);
  }

  /** An object is in his hands, in one or in both. */
  private get holdsThing(): boolean {
    return this.full || this.load.index >= 0;
  }

  frame(dt: number): void {
    this.usedFor += dt;
    this.golf.frame(dt, this.thing);
    this.use = isTasted(this.thing) ? throughUse(this.thing, this.usedFor) : 0;
    // Eaten up: the paper is left. Food he found has never been bitten by him (`usedFor`).
    if (this.left === 0 && this.use === 0 && this.usedFor < Infinity && heldItem(this.thing).finger === true) this.take(HELD.wrapper);
    if (this.throwIn < 0) return;
    this.throwIn -= dt;
    if (this.throwIn < 0) this.throwIt();
  }

  /** Weapon `id` is taken in hand (`HELD.none`: fists), and what was in his hands is set down first. */
  wield(id: number): void {
    if (id === this.held) return;
    this.setDown();
    this.thing = id;
  }

  /** The weapon in his hand is put away; anything else he keeps, and does not throw. */
  sheathe(): void {
    this.throwIn = -1;
    if (!this.full) this.thing = HELD.none;
  }

  /** Thing `id` is in his hand now, `left` uses of it to come, in place of what was. */
  take(id: number, left = heldItem(id).uses): void {
    this.wield(HELD.none);
    this.thing = id;
    this.left = left;
    this.usedFor = Infinity;
    this.use = 0;
    this.throwIn = -1;
    this.host.changed();
  }

  /** What is left of the thing `id` he finds at `at`: as he left it himself; somebody else's is empty. */
  leftOf(id: number, at: THREE.Vector3): number {
    return id === this.putId && at.distanceTo(this.putAt) < HIS_OWN ? this.putLeft : 0;
  }

  /** Placement `index` comes up into both his hands. */
  lift(index: number): void {
    this.wield(HELD.none);
    this.load.take(index);
    this.host.changed();
  }

  /** Fire goes down: a load is thrown; anything else only while he aims, else he takes a sip or a bite if there is one left: no click both drinks a cup and throws it away. False: his hands hold a weapon or something to swing, whose blow it is. */
  fire(aiming: boolean): boolean {
    if (this.load.index >= 0) {
      if (!this.load.lowering) this.load.throwIt();
      return true;
    }
    if (!this.full) return false;
    if (this.throwIn >= 0) return true;
    if (!aiming && isSwung(this.thing)) return this.golf.press();
    if (aiming) {
      this.host.ragdolls.walker.punch();
      this.throwIn = blowOf(this.thing).land;
    } else if (isTasted(this.thing) && this.left > 0 && this.use === 0) {
      this.left--;
      this.usedFor = 0;
      this.host.sipped();
    }
    return true;
  }

  /** What let go does, first to last: a throw is called off, what he holds is set down, his weapon is put away (a first hook end has gone before: `TetherDirector.letGo`). False: there was nothing to let go of. */
  letGo(): boolean {
    if (this.throwIn >= 0) this.throwIn = -1;
    else if (this.held === HELD.none) return false;
    else if (this.holdsThing) this.setDown();
    else this.thing = HELD.none;
    this.host.changed();
    return true;
  }

  /** It leaves his hand, at what he aims at. */
  private throwIt(): void {
    const { thing } = this;
    const { throwSpeed } = heldItem(thing);
    this.host.palm(thing, _from);
    this.host.aimRay(true, _aim);
    _v.set(_aim.eyeX + AIM_M * _aim.dirX, _aim.eyeY + AIM_M * _aim.dirY, _aim.eyeZ + AIM_M * _aim.dirZ).sub(_from).setLength(throwSpeed);
    _v.y += THROW_UP;
    this.leave();
    this.host.thingThrown(thing, _from, _v);
  }

  /** What is in his hands goes down before him, or falls where it has no room. */
  setDown(): void {
    if (this.load.index >= 0) {
      this.setLoadDown();
      return;
    }
    if (!this.full) return;
    const { thing } = this;
    if (!heldItem(thing).setDown || !this.findRoom()) {
      this.drop();
      return;
    }
    this.host.palm(thing, _from);
    this.putId = thing;
    this.putLeft = this.left;
    this.putAt.copy(_to);
    this.leave();
    this.host.thingStood(thing, _from, _to);
  }

  /** What is in his hands falls from them; a weapon stays. */
  drop(): void {
    this.load.drop();
    if (!this.full) return;
    const { thing } = this;
    this.host.palm(thing, _from);
    this.leave();
    this.host.thingThrown(thing, _from, _v.set(0, 0, 0));
  }

  /** Somebody takes what is in his hand: what it was, nothing for a weapon. */
  give(): number {
    if (!this.full) return HELD.none;
    const { thing } = this;
    this.leave();
    return thing;
  }

  /** His hand is empty, and nothing is seen to leave it: he is in another scene. */
  clear(): void {
    this.thing = HELD.none;
    this.throwIn = -1;
  }

  private leave(): void {
    this.clear();
    this.host.changed();
  }

  /** Where a thing can stand before him, into `_to`: on the table, counter, bench or bonnet he faces, else on the ground; false: something is in the way everywhere. */
  private findRoom(): boolean {
    const { ragdolls } = this.host;
    const people = this.host.people();
    const figure = this.figure();
    if (figure !== null) _torso.set(figure.x, figure.feetY + PARTS[0].c[1], figure.z);
    else if (!ragdolls.walkerTorso(_torso)) return false;
    const facing = figure?.yaw ?? ragdolls.walker.facing;
    const sin = detSin(facing);
    const cos = detCos(facing);
    const feet = figure?.feetY ?? feetUnder(_torso);
    const eye = feet + SET_OVER_FEET;
    for (let reach = SET_FAR; reach > SET_NEAR - SET_STEP / 2; reach -= SET_STEP) {
      const x = _torso.x + reach * sin;
      const z = _torso.z + reach * cos;
      if (people.wallBetween(_torso.x, eye, _torso.z, x, eye, z) || ragdolls.sightClear(_torso.x, eye, _torso.z, sin, 0, cos, reach, SET_BALL) < reach) continue;
      const floor = activeGround().heightAt(x, z, _torso.y);
      if (floor === NO_FLOOR || feet - floor > SET_BELOW) continue;
      const down = eye - SET_BALL - floor;
      _to.set(x, eye - SET_BALL - ragdolls.sightClear(x, eye, z, 0, -1, 0, down, SET_BALL), z);
      return true;
    }
    return false;
  }

  /** A load is stood on the ground before him, or falls where a wall or something solid leaves it no room. */
  private setLoadDown(): void {
    const { load } = this;
    if (load.lowering) return;
    const { ragdolls } = this.host;
    if (ragdolls.walkerTorso(_torso)) {
      setDownSpot(_torso, ragdolls.walker.facing, _spot);
      const floor = activeGround().heightAt(_spot.x, _spot.z, _torso.y);
      if (this.reaches(_spot.x, floor, _spot.z) && load.hasRoom(_torso, Math.max(floor, feetUnder(_torso)))) {
        load.setDown(_spot.x, floor, _spot.z);
        return;
      }
    }
    load.drop();
  }

  /** Whether he at `_torso` can put a load down at (x, z), where the ground is at `floor`: near his own height and with no wall between. */
  private reaches(x: number, floor: number, z: number): boolean {
    return floor !== NO_FLOOR && Math.abs(floor - feetUnder(_torso)) < LOAD_FLOOR && !this.host.people().wallBetween(_torso.x, _torso.y, _torso.z, x, _torso.y, z);
  }

  /** He gets into `car`: a load goes down beside him on the nearer side of its door with room, out of the door's swing. With no room on either it is let fall when he is in. */
  setAside(car: DeformableCar): void {
    if (this.load.index < 0 || this.load.lowering || !this.host.ragdolls.walkerTorso(_torso)) return;
    const nearer = besideDoor(car, _torso, -1, _beside).distanceToSquared(_torso) <= besideDoor(car, _torso, 1, _beside).distanceToSquared(_torso) ? -1 : 1;
    for (let way = nearer, tries = 0; tries < 2; way = -way, tries++) {
      const { x, z } = besideDoor(car, _torso, way, _beside);
      const floor = activeGround().heightAt(x, z, _torso.y);
      if (!this.reaches(x, floor, z) || !this.load.fitsAt(x, floor, z)) continue;
      this.load.setDown(x, floor, z);
      return;
    }
  }

  /** How much there is still of what he eats (1: whole; so is what somebody else let go of). */
  get leftShare(): number {
    const { uses } = heldItem(this.thing);
    return uses > 0 && (this.left > 0 || this.usedFor < Infinity) ? this.left / uses : 1;
  }

  /** What the HUD shows of something that is no weapon in his hands (`FootHud.thing`). */
  hud(aiming: boolean): FootHud["thing"] {
    if (!this.holdsThing) return null;
    const { name, use } = heldItem(this.held);
    if (this.load.index >= 0) return { name, use: "Throw", aiming };
    if (use === "swing") return this.golf.hud(name, aiming);
    return { name, use: this.left === 0 || !isTasted(this.thing) ? null : use === "eat" ? "Eat" : "Drink", aiming };
  }
}
