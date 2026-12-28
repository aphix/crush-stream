import * as THREE from "three";
import { BODY_POSTURE } from "../net/body-codec.ts";
import type { HeldArt } from "../present/held-art.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { HELD, heldItem, isWeapon } from "../world/openworld/held-items.ts";
import type { OpenWorldPlayers } from "./openworld-players.ts";

type RemoteHandsHost = {
  /** Thing `id` in player `car`'s hand as he is drawn, into `out`; false while nothing draws him. */
  pose(car: number, id: number, out: THREE.Matrix4): boolean;
  /** The arms of the body that stands for player `car` hold thing `id`. */
  hold(car: number, id: number, use: number): void;
  /** Player `car` let go of thing `id` at `from`: it flies at `v` m/s, or goes down to stand with its foot at `to`. */
  thrown(car: number, id: number, from: THREE.Vector3, v: THREE.Vector3): void;
  stood(car: number, id: number, from: THREE.Vector3, to: THREE.Vector3): void;
  /** Player `car` took what lay at `at`. */
  taken(at: THREE.Vector3): void;
};

/** A peer's throw leaves the hand no faster than its row and the lift of a throw make it, with this much (m/s) to spare; what he sets down stands no farther (m) from his hand than this. */
const THROW_SLACK = 3;
const SET_WITHIN = 2;
/** The record of one he let fall names a spot this far (m) over his hand: past `SET_WITHIN`, so it is not taken for one set down. */
export const DROPPED_OVER = 10;

const _far = new THREE.Vector3();
const _matrix = new THREE.Matrix4();

/** Whether `id` is something one hand holds that is no weapon. */
function isThing(id: number): boolean {
  return !isWeapon(id) && heldItem(id).hands === 1;
}

/** What every other player on foot has in his hands, from his record: his arms hold it, it is drawn there, and it goes where he lets go of it. */
export class RemoteHands {
  private readonly host: RemoteHandsHost;
  /** Per player: what was in his hand last frame (none while he is not seen), his counter then, and where his hand was. */
  private readonly was = new Uint8Array(MAX_CARS);
  private readonly shots = new Uint8Array(MAX_CARS);
  private readonly palm = Array.from({ length: MAX_CARS }, () => new THREE.Vector3());

  constructor(host: RemoteHandsHost) {
    this.host = host;
  }

  /** Once a frame, after the players are posed. */
  frame(players: OpenWorldPlayers | null, art: HeldArt): void {
    for (let car = 0; car < MAX_CARS; car++) {
      // Gone into a car with it, he keeps it.
      if (players === null || players.armsSeen[car] === 0) {
        this.was[car] = HELD.none;
        continue;
      }
      const id = players.armsWeapon[car]!;
      const upright = players.armsPlace[car]!.posture === BODY_POSTURE.stand;
      const use = players.poses.use[car]!;
      this.host.hold(car, upright && players.figured[car] === 0 ? id : HELD.none, use);
      if (this.was[car] !== id) this.change(car, id, players);
      if (isThing(id)) {
        if (this.host.pose(car, id, _matrix)) {
          art.add(id, _matrix);
          this.palm[car]!.setFromMatrixPosition(_matrix);
        } else {
          // Too far off or out of sight to be drawn here, he still lets go of it where he is.
          const { x, y, z } = players.armsPlace[car]!;
          this.palm[car]!.set(x, y, z);
        }
      }
      this.was[car] = id;
      this.shots[car] = players.armsShots[car]!;
    }
  }

  /** What was in his hand is out of it, thrown if his counter stepped, else set down; and `id` came from where his record says, if anything lay there. */
  private change(car: number, id: number, players: OpenWorldPlayers): void {
    const from = this.palm[car]!;
    const was = this.was[car]!;
    _far.fromArray(players.armsFar, 3 * car);
    if (isThing(was)) {
      if (players.armsShots[car] !== this.shots[car]) this.host.thrown(car, was, from, _far.sub(from).clampLength(0, heldItem(was).throwSpeed + THROW_SLACK));
      else if (_far.distanceTo(from) <= SET_WITHIN) this.host.stood(car, was, from, _far);
      else this.host.thrown(car, was, from, _far.set(0, 0, 0));
    } else if (isThing(id)) this.host.taken(_far);
  }
}
