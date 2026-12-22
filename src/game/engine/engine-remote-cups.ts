import * as THREE from "three";
import type { Cups } from "../present/hand-items.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import type { OpenWorldDoings } from "./openworld-doings.ts";

const _hand = new THREE.Vector3();

/** The cup in each other player's hand as he is drawn, which falls where he lets go of it. */
export class RemoteCups {
  private readonly cups: Cups;
  /** Where a cup stands in player `car`'s right hand as he is drawn, into `out`; false while nothing draws him. */
  private readonly handOf: (car: number, out: THREE.Vector3) => boolean;
  /** Per player, whether his cup was drawn last frame, and where (m). */
  private readonly shown = new Uint8Array(MAX_CARS);
  private readonly at = Array.from({ length: MAX_CARS }, () => new THREE.Vector3());

  constructor(cups: Cups, handOf: (car: number, out: THREE.Vector3) => boolean) {
    this.cups = cups;
    this.handOf = handOf;
  }

  /** Once a frame, after the players are posed. */
  frame(doings: OpenWorldDoings | null): void {
    let carried = 0;
    for (let car = 0; car < MAX_CARS; car++) {
      const holds = doings !== null && doings.cupOf(car).held;
      if (holds && this.handOf(car, _hand)) {
        this.cups.poseCarried(carried++, _hand, doings.yawOf(car), doings.cupOf(car).tilt());
        this.at[car]!.copy(_hand);
        this.shown[car] = 1;
        continue;
      }
      // Gone into a car with it, he keeps it.
      if (this.shown[car] === 1 && doings !== null && !holds && doings.sees(car)) this.cups.drop(this.at[car]!);
      this.shown[car] = 0;
    }
    this.cups.showCarried(carried);
  }
}
