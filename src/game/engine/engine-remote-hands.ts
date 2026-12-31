import * as THREE from "three";
import { type Act, ACT, HAND, HAND_THINGS } from "../net/act-codec.ts";
import { BODY_POSTURE } from "../net/body-codec.ts";
import type { HeldArt } from "../present/held-art.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { HELD, HELD_COUNT, heldItem, isWeapon } from "../world/openworld/held-items.ts";
import { DRIVE_FASTEST } from "./openworld-golf.ts";
import type { OpenWorldPlayers } from "./openworld-players.ts";

type RemoteHandsHost = {
  /** Thing `id` in player `car`'s hand as he is drawn, into `out`; false while nothing draws him. */
  pose(car: number, id: number, out: THREE.Matrix4): boolean;
  /** The arms of the body that stands for player `car` hold thing `id`. */
  hold(car: number, id: number, use: number): void;
  /** Player `car` let go of thing `id` at `from`: it flies at `v` m/s, or goes down to stand with its foot at `to`. */
  thrown(car: number, id: number, from: THREE.Vector3, v: THREE.Vector3): void;
  stood(car: number, id: number, from: THREE.Vector3, to: THREE.Vector3): void;
  /** Player `car` struck a golf ball at `from`, off at `v` m/s; `golfTee`: the ball's place on the mat he stands at with his torso at `torso`, into `out`, false for none. */
  golfed(car: number, from: THREE.Vector3, v: THREE.Vector3): void;
  golfTee(torso: { x: number; y: number; z: number }, out: THREE.Vector3): boolean;
  /** Player `car` took what lay at `at`; false when nothing does. */
  taken(at: THREE.Vector3): boolean;
  /** This machine is a guest: what its own player's hands do it tells the host (`sendAct`), and what other players' did it reads off their records. */
  guest(): boolean;
  sendAct(kind: number, arg: number, eye: THREE.Vector3, dir: THREE.Vector3): void;
  /** The wall clock (s). */
  now(): number;
};

/** A peer's throw leaves the hand no faster than its row and the lift of a throw make it, with this much (m/s) to spare; what he sets down stands no farther (m) from his hand than this. */
const THROW_SLACK = 3;
const SET_WITHIN = 2;
/** The record of one he let fall names a spot this far (m) over his hand: past `SET_WITHIN`, so it is not taken for one set down. */
export const DROPPED_OVER = 10;
/** The host takes a guest's word for what his hand did no farther (m) from where it last saw him than this: his arm, and a sprint of 1.5 s, which an act held up by a lost message is late. */
const HAND_REACH = 12;
/** He strikes no more than one golf ball in this long (s). */
const DRIVE_EVERY_S = 1;
/** His hands do no more than one thing in this long (s) on the whole; those of the last second may all come at once, held up together. */
const HAND_EVERY_S = 0.1;
const HAND_BACKLOG_S = 1;
/** What he threw and took up again may still be in the air here when both are heard at once: it is waited for this long (s). */
const TAKE_WAIT_S = 4;

const _far = new THREE.Vector3();
const _spot = new THREE.Vector3();
const _way = new THREE.Vector3();
const _matrix = new THREE.Matrix4();

/** Whether `id` is something one hand holds that is no weapon. */
function isThing(id: number): boolean {
  return !isWeapon(id) && heldItem(id).hands === 1;
}

/** The fastest (m/s) thing `id` is taken to leave a hand. */
function fastest(id: number): number {
  return heldItem(id).throwSpeed + THROW_SLACK;
}

/**
 * What every other player on foot has in his hands, from his record: his arms hold it and it is drawn there. Where it goes when he lets go of it, and what he takes up, the host hears from a guest himself (`ACT.hand`), since a
 * record that is lost tells nothing; a guest reads it off the records, for the litter comes to him with the host's city whatever he saw.
 */
export class RemoteHands {
  private readonly host: RemoteHandsHost;
  /** Per player: what was in his hand last frame (none while he is not seen), his counter then, and where his hand was. */
  private readonly was = new Uint8Array(MAX_CARS);
  private readonly shots = new Uint8Array(MAX_CARS);
  private readonly palm = Array.from({ length: MAX_CARS }, () => new THREE.Vector3());
  /** Host: where each was last seen, and what he let go of while his record still has it in his hand (`HELD.none`: nothing). */
  private readonly place = Array.from({ length: MAX_CARS }, () => new THREE.Vector3(NaN, NaN, NaN));
  private readonly gone = new Uint8Array(MAX_CARS);
  /** Host: the time (s) his acts so far have used `HAND_EVERY_S` up to; and where he took a thing that is not there yet, and until when it is waited for. */
  private readonly busyUntil = new Float64Array(MAX_CARS);
  private readonly takenAt = Array.from({ length: MAX_CARS }, () => new THREE.Vector3());
  private readonly takeUntil = new Float64Array(MAX_CARS);

  constructor(host: RemoteHandsHost) {
    this.host = host;
  }

  /** This machine's player threw thing `id` from `spot` at `v` m/s (0: it falls), stood it there, took it from there, or struck a golf ball with it (`HAND`): a guest tells the host. */
  tell(how: number, id: number, spot: THREE.Vector3, v: THREE.Vector3 | null = null): void {
    if (!this.host.guest()) return;
    if (v === null) _way.set(0, 0, 0);
    else _way.copy(v).divideScalar(how === HAND.drives ? DRIVE_FASTEST : fastest(id));
    this.host.sendAct(ACT.hand, how * HAND_THINGS + id, spot, _way);
  }

  /** Host: `act` of player `car` when it is about a small thing in his hand: carried out when it could be real. False for any other act. */
  hear(car: number, act: Act): boolean {
    if (act.kind !== ACT.hand) return false;
    const id = act.arg % HAND_THINGS;
    const how = Math.floor(act.arg / HAND_THINGS);
    const now = this.host.now();
    const start = Math.max(this.busyUntil[car]!, now);
    _spot.set(act.eyeX, act.eyeY, act.eyeZ);
    if (id >= HELD_COUNT || !isThing(id) || start - now > HAND_BACKLOG_S || !(_spot.distanceTo(this.place[car]!) <= HAND_REACH)) return true;
    if (how === HAND.drives) {
      this.busyUntil[car] = start + DRIVE_EVERY_S;
      if (id === HELD.golfClub) this.host.golfed(car, _spot, _way.set(act.dirX, act.dirY, act.dirZ).multiplyScalar(DRIVE_FASTEST).clampLength(0, DRIVE_FASTEST));
      return true;
    }
    this.busyUntil[car] = start + HAND_EVERY_S;
    this.gone[car] = how === HAND.takes ? HELD.none : id;
    if (how === HAND.throws) this.host.thrown(car, id, _spot, _way.set(act.dirX, act.dirY, act.dirZ).multiplyScalar(fastest(id)).clampLength(0, fastest(id)));
    else if (how === HAND.stands) this.host.stood(car, id, this.palm[car]!.distanceTo(_spot) <= SET_WITHIN ? this.palm[car]! : _spot, _spot);
    else if (how === HAND.takes) {
      this.takenAt[car]!.copy(_spot);
      this.takeUntil[car] = this.host.taken(_spot) ? 0 : now + TAKE_WAIT_S;
    }
    return true;
  }

  /** Host: what a player took that had not come to rest here by then is taken once it has. */
  private takeLate(car: number): void {
    if (this.host.now() > this.takeUntil[car]! || this.host.taken(this.takenAt[car]!)) this.takeUntil[car] = 0;
  }

  /** Once a frame, after the players are posed. */
  frame(players: OpenWorldPlayers | null, art: HeldArt): void {
    for (let car = 0; car < MAX_CARS; car++) {
      if (this.takeUntil[car]! > 0) this.takeLate(car);
      // Gone into a car with it, he keeps it.
      if (players === null || players.armsSeen[car] === 0) {
        this.was[car] = HELD.none;
        continue;
      }
      const place = players.armsPlace[car]!;
      this.place[car]!.copy(place);
      if (players.armsWeapon[car] !== this.gone[car]) this.gone[car] = HELD.none;
      const id = this.gone[car] === HELD.none ? players.armsWeapon[car]! : HELD.none;
      const upright = place.posture === BODY_POSTURE.stand;
      const use = players.poses.use[car]!;
      this.host.hold(car, upright && players.figured[car] === 0 ? id : HELD.none, use);
      if (this.was[car] !== id && this.host.guest()) this.change(car, id, players);
      // His counter steps with the club still in his hand: he struck a ball, and his record says where to.
      else if (id === HELD.golfClub && players.armsShots[car] !== this.shots[car] && this.host.guest() && this.host.golfTee(place, _spot)) this.host.golfed(car, _spot, _way.fromArray(players.armsFar, 3 * car).sub(_spot).clampLength(0, DRIVE_FASTEST));
      if (isThing(id)) {
        if (this.host.pose(car, id, _matrix)) {
          art.add(id, _matrix);
          this.palm[car]!.setFromMatrixPosition(_matrix);
        } else {
          // Too far off or out of sight to be drawn here, he still lets go of it where he is.
          this.palm[car]!.copy(place);
        }
      }
      this.was[car] = id;
      this.shots[car] = players.armsShots[car]!;
    }
  }

  /** Guest: what was in his hand is out of it, thrown if his counter stepped, else set down; and `id` came from where his record says, if anything lay there. */
  private change(car: number, id: number, players: OpenWorldPlayers): void {
    const from = this.palm[car]!;
    const was = this.was[car]!;
    _far.fromArray(players.armsFar, 3 * car);
    if (isThing(was)) {
      if (players.armsShots[car] !== this.shots[car]) this.host.thrown(car, was, from, _far.sub(from).clampLength(0, fastest(was)));
      else if (_far.distanceTo(from) <= SET_WITHIN) this.host.stood(car, was, from, _far);
      else this.host.thrown(car, was, from, _far.set(0, 0, 0));
    } else if (isThing(id)) this.host.taken(_far);
  }
}
