import * as THREE from "three";
import { detAtan2, detCos, detSin, hypot2, hypot3 } from "../kernel/physics-core.js";
import { ACT, NAMED, UNIT_SLACK, type Act, type Named } from "../net/act-codec.ts";
import { MOVED, MOVED_POSE, type MovedProps } from "../net/moved-props.ts";
import type { RagdollSystem } from "../present/engine-ragdoll.ts";
import type { HeldPose } from "../present/ragdoll-props.ts";
import { smoothstep } from "../present/walker-math.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import type { PrefabId } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";
import { HELD, heldItem } from "../world/openworld/held-items.ts";
import type { Placed } from "../world/placements.ts";
import type { ActorPlace } from "./engine-openworld-law.ts";

/** What two hands can lift: what the prompt calls it, and what it is in them; it leaves a throw a third or more past what its mass takes to knock a standing man down (`knocksDown`). A bench and a bike rack are too much for one man. */
const LOADS = new Map<PrefabId, { text: string; id: number }>([
  [PREFAB.litterBin, { text: "Pick up the trash can", id: HELD.litterBin }],
  [PREFAB.newsBox, { text: "Pick up the news box", id: HELD.newsBox }],
  [PREFAB.lawnChair, { text: "Take the lawn chair", id: HELD.lawnChair }],
]);
/** Thrown, it also goes up this fast (m/s). Tuned by feel. */
const THROW_UP = 2;
/** It comes up into his hands over this long (s), and slides to where the host has it over this long (s). Tuned by feel. */
export const LIFT_S = 0.4;
const SLIDE_S = 0.4;
/** A guest's copy at rest farther than this (m) from the host's slides there; the host tells of one at rest that has moved this far (m), or turned over. */
const ASTRAY_M = 0.5;
const MOVED_M = 0.25;
const TURNED = 0.9;
/** The host looks for bins at rest this often (Hz). */
const WATCH_HZ = 5;
/** A guest's hands reach this far (m) as the host sees him: the prompt's 1.3 m and what a sprint covers in the oldest honest view of him (7 m/s x 0.25 s). */
const GRAB_M = 3.1;
/** One given back falls this far (m) ahead of him. */
const GIVEN_BACK_AHEAD = 0.45;
/** A guest is given one no sooner than this (s) after his last: every hand-over sends the whole table to everybody. */
const GRAB_AGAIN_S = 0.25;
/** He lets go of it no farther from him than this (m): his arms, `SET_AHEAD`, and the same view of him. */
const LET_GO_M = 3.5;

/** How hands let go of a load: stood at a spot, thrown ahead, or dropped. The `arg` of `ACT.letGo`. */
export const LET_GO = { stand: 0, throw: 1, drop: 2 } as const;

/** What a load on this machine is doing: lying or flying by itself, in another player's hands, or sliding to where the host has it. */
const FREE = 0;
const IN_HANDS = 1;
const SLIDING = 2;

type LoadsHost = {
  ragdolls: Pick<RagdollSystem, "holdProp" | "letGoProp" | "propAt" | "propRests" | "propHalfHeight">;
  race: {
    readonly props: readonly Placed[];
    readonly moved: MovedProps;
    propKnocked(index: number): boolean;
    takeProp(index: number): void;
    /** The table changed: the guests are told. */
    tellMoved(): void;
  };
  /** This machine is a guest: the host's table is read, never written. */
  guest(): boolean;
  /** This machine's player, and the load in his hands (-1: none). */
  own(): number;
  ownCarry(): number;
  actorPlace(actor: number, out: ActorPlace): boolean;
  /** Whether player `car` was on his feet in the frame last read. */
  upright(car: number): boolean;
  /** Where load `id` (`HELD`) in player `car`'s hands has its middle as he is drawn, and its turn, into `out`; false while nothing says where he is. */
  handsOf(car: number, out: HeldPose, id: number): boolean;
  yawOf(car: number): number;
  /** The pool slot of the body that stands for player `car` (-1: none), and that body's two arms held out or let hang. */
  slotOf(car: number): number;
  holdLoad(slot: number, held: boolean, id: number): void;
  wallBetween(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean;
  sendAct(kind: number, arg: number, eye: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }, name?: Named | null): void;
};

const UP = new THREE.Vector3(0, 1, 0);
const _at = new THREE.Vector3();
const _spot = new THREE.Vector3();
const _v = new THREE.Vector3();
const _turn = new THREE.Quaternion();
const _held: HeldPose = { at: new THREE.Vector3(), turn: new THREE.Quaternion(), share: 1 };
const _pose = new Float32Array(MOVED_POSE);
const _place: ActorPlace = { x: 0, y: 0, z: 0, heading: 0, velocityX: 0, velocityZ: 0 };
const _dir = { x: 0, y: 0, z: 0 };
const _named: Named = { kind: NAMED.prop, id: 0, x: 0, y: 0, z: 0 };

/** Whether two hands can lift a `prefab`. */
function isLoad(prefab: PrefabId): boolean {
  return LOADS.has(prefab);
}

/** The loads among `placed`, by index. A function of its own: a closure's captures are allocated on every entry of the function that holds it, made or not. */
export function loadsAmong(placed: readonly Placed[]): readonly number[] {
  return Array.from(placed.keys()).filter((index) => isLoad(placed[index]!.prefab));
}

export function loadText(prefab: PrefabId): string {
  return LOADS.get(prefab)!.text;
}

/** What a `prefab` is in his hands (`HELD`). */
export function loadId(prefab: PrefabId): number {
  return LOADS.get(prefab)!.id;
}

/** How fast (m/s) a `prefab` leaves a throw along `yaw`, into `out`. */
export function throwOf(prefab: PrefabId, yaw: number, out: THREE.Vector3): THREE.Vector3 {
  const { throwSpeed } = heldItem(loadId(prefab));
  return out.set(throwSpeed * detSin(yaw), THROW_UP, throwSpeed * detCos(yaw));
}

/** The bins and news boxes players carry: the host's table of them (`MovedProps`), kept by the host from its own player's hands and its guests' acts, and every copy of them on this machine put where the table says. */
export class OpenWorldLoads {
  private readonly host: LoadsHost;
  private placed: readonly Placed[] | null = null;
  private liftable: readonly number[] = [];
  /** Per placement: what it is doing here, for how long (s), the release last carried out, and, once this guest let go of it himself, one more than the releases the table then had (0: the table says so by now). */
  private state = new Uint8Array(0);
  private clock = new Float32Array(0);
  private released = new Uint8Array(0);
  private letGo = new Uint16Array(0);
  /** Per placement, whose hands it was in last (-1: nobody's). */
  private last = new Int8Array(0);
  /** Per player, whether his body's arms are out, and the load in his hands (`HELD`, 0: none). */
  private readonly laden = new Uint8Array(MAX_CARS);
  private readonly carries = new Uint8Array(MAX_CARS);
  /** Host: per player, for how long (s) he is given no load. */
  private readonly grabWait = new Float32Array(MAX_CARS);
  private watchIn = 0;
  /** The frame's seconds (a double handed across a call is boxed; a field is written in place). */
  private dt = 0;

  constructor(host: LoadsHost) {
    this.host = host;
  }

  /** The placement the host's table has in this player's hands, -1 for none. */
  given(): number {
    const { moved } = this.host.race;
    const row = moved.heldBy(this.host.own());
    return row < 0 || this.letGo[moved.prop[row]!] === 1 + moved.releases[row]! ? -1 : moved.prop[row]!;
  }

  /** Whether load `index` is in another player's hands. */
  taken(index: number): boolean {
    const { moved } = this.host.race;
    const row = moved.find(index);
    return row >= 0 && moved.who[row]! < MAX_CARS && moved.who[row] !== this.host.own();
  }

  /** Guest: this player reaches for load `index`; the host gives it to him, or not. */
  ask(index: number): void {
    if (!this.host.actorPlace(this.host.own(), _place)) return;
    const { moved } = this.host.race;
    const row = moved.find(index);
    if (row < 0 || moved.who[row] !== this.host.own()) this.letGo[index] = 0;
    _named.id = index;
    this.toward(_place.heading);
    this.host.sendAct(ACT.grab, 0, _place, _dir, _named);
  }

  /** This player's hands close on load `index`: at once at the authority; a guest's do when the host's table says so. */
  take(index: number): void {
    this.fit();
    if (!this.host.guest()) this.grab(this.host.own(), index);
    if (this.state[index] === SLIDING) this.host.ragdolls.letGoProp(index, -1, _v.set(0, 0, 0));
    this.state[index] = FREE;
  }

  /** This player lets go of load `index` (`LET_GO`), its middle at `at`, facing `yaw`, at `v` m/s. */
  left(index: number, how: number, at: THREE.Vector3, yaw: number, v: THREE.Vector3): void {
    const { moved } = this.host.race;
    const row = moved.find(index);
    if (this.host.guest()) {
      this.letGo[index] = row < 0 ? 0 : 1 + moved.releases[row]!;
      this.toward(yaw);
      this.host.sendAct(ACT.letGo, how, at, _dir);
      return;
    }
    if (row < 0 || moved.who[row] !== this.host.own()) return;
    this.release(row, how, at, yaw, v);
    this.released[index] = moved.releases[row]!;
  }

  /** Authority: load `index`, off its spot and in nobody's hands, stands with its middle at `at`, facing `yaw`, from now on. */
  stand(index: number, at: THREE.Vector3, yaw: number): void {
    this.fit();
    const { moved } = this.host.race;
    const known = moved.find(index);
    this.release(known >= 0 ? known : moved.add(index), LET_GO.stand, at, yaw, _v.set(0, 0, 0));
  }

  /** Guest: the load the host has in his hands, which are no longer his to use (the law has him), falls before him. */
  giveBack(): void {
    const index = this.given();
    if (index < 0 || !this.host.actorPlace(this.host.own(), _place)) return;
    const { heading } = _place;
    _at.set(_place.x + GIVEN_BACK_AHEAD * detSin(heading), _place.y, _place.z + GIVEN_BACK_AHEAD * detCos(heading));
    this.left(index, LET_GO.drop, _at, heading, _v.set(0, 0, 0));
  }

  /** This guest leaves the room, player 0 from here on: the load in his hands stays in them; the others' fall, since nobody holds them up (`tend`). */
  leaveRoom(): void {
    const { moved } = this.host.race;
    const row = moved.find(this.host.ownCarry());
    if (row >= 0 && moved.who[row] === this.host.own()) moved.who[row] = 0;
  }

  /** Host: `act` of player `actor` when it is about a load: carried out when it could be real. False for any other act. */
  hear(actor: number, act: Act): boolean {
    if (act.kind === ACT.grab) this.hearGrab(actor, act.named);
    else if (act.kind === ACT.letGo) this.hearLetGo(actor, act);
    else return false;
    return true;
  }

  private hearGrab(actor: number, { kind, id }: Named): void {
    if (this.grabWait[actor]! > 0 || !this.host.upright(actor)) return;
    const { props } = this.host.race;
    if (kind !== NAMED.prop || id >= props.length || !isLoad(props[id]!.prefab) || !this.host.actorPlace(actor, _place)) return;
    this.fit();
    if (!this.host.race.propKnocked(id)) _spot.set(props[id]!.x, props[id]!.y, props[id]!.z);
    else if (!this.host.ragdolls.propAt(id, _spot, _v)) return;
    if (hypot2(_spot.x - _place.x, _spot.z - _place.z) > GRAB_M || Math.abs(_spot.y - _place.y) > GRAB_M || this.walled(_spot.x, _place.y, _spot.z)) return;
    if (this.grab(actor, id)) this.grabWait[actor] = GRAB_AGAIN_S;
  }

  private hearLetGo(actor: number, act: Act): void {
    const { moved, props } = this.host.race;
    const row = moved.heldBy(actor);
    if (row < 0) return;
    const index = moved.prop[row]!;
    const level = hypot2(act.dirX, act.dirZ);
    _at.set(act.eyeX, act.eyeY, act.eyeZ);
    const his = Math.abs(level - 1) <= UNIT_SLACK && this.host.actorPlace(actor, _place) && hypot3(_at.x - _place.x, _at.y - _place.y, _at.z - _place.z) <= LET_GO_M && !this.walled(_at.x, _place.y, _at.z);
    if (!his) {
      this.fall(row, actor);
      return;
    }
    // Named under the street, it would fall for ever.
    const floor = activeGround().heightAt(_at.x, _at.z, _place.y);
    if (floor !== NO_FLOOR) _at.y = Math.max(_at.y, floor + this.host.ragdolls.propHalfHeight(index));
    const yaw = detAtan2(act.dirX, act.dirZ);
    if (act.arg === LET_GO.throw) throwOf(props[index]!.prefab, yaw, _v);
    else _v.set(0, 0, 0);
    this.release(row, act.arg, _at, yaw, _v);
  }

  /** Whether a wall stands between the player at `_place` and (x, y, z). */
  private walled(x: number, y: number, z: number): boolean {
    return this.host.wallBetween(_place.x, _place.y, _place.z, x, y, z);
  }

  private toward(yaw: number): void {
    _dir.x = detSin(yaw);
    _dir.y = 0;
    _dir.z = detCos(yaw);
  }

  /** Authority: load `index` is `actor`'s now, unless somebody has it or his hands are full: the first to ask has it. Whether he was given it. */
  private grab(actor: number, index: number): boolean {
    const { race } = this.host;
    const { moved } = race;
    const known = moved.find(index);
    if (moved.heldBy(actor) >= 0 || (known >= 0 && moved.who[known]! < MAX_CARS)) return false;
    race.takeProp(index);
    moved.who[known >= 0 ? known : moved.add(index)] = actor;
    race.tellMoved();
    return true;
  }

  /** Authority: row `row` leaves its holder's hands. */
  private release(row: number, how: number, at: THREE.Vector3, yaw: number, v: THREE.Vector3): void {
    const { moved } = this.host.race;
    moved.who[row] = how === LET_GO.stand ? MOVED.rest : MOVED.loose;
    moved.releases[row] = moved.releases[row]! + 1;
    _turn.setFromAxisAngle(UP, yaw);
    const o = MOVED_POSE * row;
    moved.pose[o] = at.x;
    moved.pose[o + 1] = at.y;
    moved.pose[o + 2] = at.z;
    moved.pose[o + 3] = _turn.x;
    moved.pose[o + 4] = _turn.y;
    moved.pose[o + 5] = _turn.z;
    moved.pose[o + 6] = _turn.w;
    moved.vel[3 * row] = v.x;
    moved.vel[3 * row + 1] = v.y;
    moved.vel[3 * row + 2] = v.z;
    this.host.race.tellMoved();
  }

  /** Authority: row `row` falls from where `actor`'s hands have it. */
  private fall(row: number, actor: number): void {
    const { props, moved } = this.host.race;
    const spot = props[moved.prop[row]!]!;
    if (!this.host.ragdolls.propAt(moved.prop[row]!, _at, _v)) _at.set(spot.x, spot.y + 1, spot.z);
    this.release(row, LET_GO.drop, _at, this.host.yawOf(actor), _v.set(0, 0, 0));
  }

  /** The columns are the course's. */
  private fit(): void {
    const { props } = this.host.race;
    if (props !== this.placed) this.refit(props);
  }

  private refit(props: readonly Placed[]): void {
    this.placed = props;
    this.liftable = loadsAmong(props);
    this.state = new Uint8Array(props.length);
    this.clock = new Float32Array(props.length);
    this.released = new Uint8Array(props.length);
    this.letGo = new Uint16Array(props.length);
    this.last = new Int8Array(props.length).fill(-1);
  }

  /** Once a drawn frame, after the players are posed. */
  frame(dt: number): void {
    this.dt = dt;
    this.fit();
    const { race } = this.host;
    const { moved } = race;
    if (!this.host.guest()) this.tend();
    this.carries.fill(0);
    const own = this.host.own();
    for (let row = 0; row < moved.count; row++) {
      const index = moved.prop[row]!;
      if (index >= race.props.length || !race.propKnocked(index)) continue;
      const who = moved.who[row]!;
      if (who >= MAX_CARS) this.loose(row, index);
      else {
        // His own release and the next one's grab can come in one message: the mark would eat that one's release.
        if (this.letGo[index] !== 1 + moved.releases[row]!) this.letGo[index] = 0;
        this.released[index] = moved.releases[row]!;
        this.last[index] = who;
        if (who !== own) this.inHands(index, who);
      }
    }
    for (let car = 0; car < MAX_CARS; car++) {
      if (this.carries[car] === 0 && this.laden[car] === 0) continue;
      const slot = this.host.slotOf(car);
      if (slot >= 0) this.host.holdLoad(slot, this.carries[car]! > 0, this.carries[car]!);
      this.laden[car] = this.carries[car]! > 0 ? 1 : 0;
    }
  }

  /** Load `index` is where player `car`'s hands are. */
  private inHands(index: number, car: number): void {
    const id = loadId(this.host.race.props[index]!.prefab);
    this.carries[car] = id;
    if (this.state[index] !== IN_HANDS) {
      if (this.state[index] === SLIDING) this.host.ragdolls.letGoProp(index, -1, _v.set(0, 0, 0));
      this.state[index] = IN_HANDS;
      this.clock[index] = 0;
    }
    this.clock[index] = this.clock[index]! + this.dt;
    _held.share = smoothstep(this.clock[index]! / LIFT_S);
    if (this.host.handsOf(car, _held, id)) this.host.ragdolls.holdProp(index, _held);
  }

  /** Load `index` is in nobody's hands: a release is carried out once, and a guest's copy that came to rest elsewhere slides to where the host's lies. */
  private loose(row: number, index: number): void {
    const { race, ragdolls } = this.host;
    const { moved } = race;
    const o = MOVED_POSE * row;
    _held.at.fromArray(moved.pose, o);
    _held.turn.fromArray(moved.pose, o + 3);
    const releases = moved.releases[row]!;
    if (this.released[index] !== releases) {
      if (this.letGo[index] !== 0) this.letGo[index] = 0;
      else if (moved.who[row] === MOVED.loose) {
        _held.share = 1;
        if (!ragdolls.holdProp(index, _held)) return;
        const holder = this.last[index]!;
        ragdolls.letGoProp(index, holder < 0 ? -1 : this.host.slotOf(holder), _v.fromArray(moved.vel, 3 * row));
        this.state[index] = FREE;
      } else this.slide(index);
      this.released[index] = releases;
    } else if (this.state[index] !== SLIDING && moved.who[row] === MOVED.rest && this.astray(index)) this.slide(index);
    if (this.state[index] !== SLIDING) return;
    this.clock[index] = this.clock[index]! + this.dt;
    _held.share = smoothstep(this.clock[index]! / SLIDE_S);
    if (!ragdolls.holdProp(index, _held) || _held.share < 1) return;
    ragdolls.letGoProp(index, -1, _v.set(0, 0, 0));
    this.state[index] = FREE;
  }

  /** Load `index` goes to where the table has it: at once when it has not left its spot here yet (he joined after). */
  private slide(index: number): void {
    const { ragdolls } = this.host;
    if (this.state[index] === IN_HANDS) ragdolls.letGoProp(index, -1, _v.set(0, 0, 0));
    this.state[index] = SLIDING;
    this.clock[index] = ragdolls.propAt(index, _spot, _v) ? 0 : SLIDE_S;
  }

  /** Whether load `index` here is not where the table (`_held`) has it: not off its spot yet, or a guest's come to rest elsewhere. */
  private astray(index: number): boolean {
    const { ragdolls } = this.host;
    if (!ragdolls.propAt(index, _spot, _v)) return true;
    return this.host.guest() && _spot.distanceTo(_held.at) > ASTRAY_M && ragdolls.propRests(index, _pose);
  }

  /** Authority: a row whose load stands on its spot again goes; one whose holder fell, left or let go of it falls; and where each load at rest lies is told. */
  private tend(): void {
    const { dt } = this;
    const { race } = this.host;
    const { moved } = race;
    const own = this.host.own();
    for (let car = 0; car < MAX_CARS; car++) this.grabWait[car] = Math.max(0, this.grabWait[car]! - dt);
    for (let row = moved.count - 1; row >= 0; row--) {
      const index = moved.prop[row]!;
      if (index >= race.props.length || !race.propKnocked(index)) {
        moved.remove(row);
        race.tellMoved();
        continue;
      }
      const who = moved.who[row]!;
      if (who < MAX_CARS && (who === own ? this.host.ownCarry() !== index : !this.host.upright(who))) this.fall(row, who);
    }
    this.watchIn -= dt;
    if (this.watchIn > 0) return;
    this.watchIn = 1 / WATCH_HZ;
    for (let at = 0; at < this.liftable.length; at++) {
      const index = this.liftable[at]!;
      if (race.propKnocked(index) && this.host.ragdolls.propRests(index, _pose)) this.rests(index);
    }
  }

  /** Load `index` lies still at `_pose`: the table has it there. */
  private rests(index: number): void {
    const { moved } = this.host.race;
    const known = moved.find(index);
    // A full table keeps what it has: two bins taking turns in its last row would be told of for ever.
    if (known < 0 && moved.full) return;
    const row = known >= 0 ? known : moved.add(index);
    const o = MOVED_POSE * row;
    if (known >= 0 && moved.who[row] === MOVED.rest) {
      let gapSquared = 0;
      for (let axis = 0; axis < 3; axis++) gapSquared += (moved.pose[o + axis]! - _pose[axis]!) ** 2;
      let same = 0;
      for (let part = 3; part < MOVED_POSE; part++) same += moved.pose[o + part]! * _pose[part]!;
      if (gapSquared <= MOVED_M * MOVED_M && Math.abs(same) >= TURNED) return;
    }
    if (known < 0) this.released[index] = 0;
    moved.who[row] = MOVED.rest;
    moved.pose.set(_pose, o);
    this.host.race.tellMoved();
  }
}
