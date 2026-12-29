import { isBesideWay, SWEEP_REACH } from "../ai/civilians/city-transit.ts";
import { CENTIMETRES_PER_METRE } from "../ai/civilians/civilian-constants.ts";
import { LITTER_CAP, NO_PIECE, PIECE, PIECE_INTS, type LitterTable } from "../ai/civilians/litter-table.ts";
import { isWreck } from "../ai/openworld-traffic/mover-fleet.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import type { LooseBody } from "../vehicle/car-core.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { LOOSE_BODIES } from "../vehicle/part-state.ts";

/** The mouth is this far (m) ahead of the car's middle, under the bumper. */
const MOUTH_AHEAD = 1.9;
/** A thing slides to the mouth this much faster (m/s) than the mouth moves, and is in it this near (m). */
const DRAWN_IN = 6;
const IN_MOUTH = 0.9;
/** What lies higher (m) than this over the wheels' ground, on a roof or a bench, stays there. */
const LOW = 1;
/** A mouth that is this far (m) from where it was a step ago was put there, not driven. */
const PUT_M = 4;
/** What somebody on foot is this near (m) to, past its own half size, is under him: it stays. */
const UNDERFOOT = 0.4;

/** Whoever is on foot (`CrowdWalkers`). */
type OnFoot = { readonly count: number; readonly x: ArrayLike<number>; readonly z: ArrayLike<number> };

function isUnderfoot({ count, x, z }: OnFoot, atX: number, atZ: number, half: number): boolean {
  for (let row = 0; row < count; row++) if (hypot2(x[row]! - atX, z[row]! - atZ) < half + UNDERFOOT) return true;
  return false;
}

/** The middle of `body` in the plan, into `out`. */
function middleOf({ object, shape }: LooseBody, out: { x: number; y: number; z: number }): void {
  const { x, y, z, w } = object.quaternion;
  const c = shape.centre;
  // The centre turned by the quaternion: c + 2w (q × c) + 2 q × (q × c).
  const tx = 2 * (y * c.z - z * c.y);
  const ty = 2 * (z * c.x - x * c.z);
  const tz = 2 * (x * c.y - y * c.x);
  out.x = object.position.x + c.x + w * tx + y * tz - z * ty;
  out.y = object.position.y + c.y + w * ty + z * tx - x * tz;
  out.z = object.position.z + c.z + w * tz + x * ty - y * tx;
}

const _middle = { x: 0, y: 0, z: 0 };

/** The street sweeper's mouth: loose car parts and litter near it slide in and are gone. The host's word is what counts for a part (`PartNetState`); a guest's copy of it slides alike and goes when the host's has. */
export class StreetSweeper {
  private x = 0;
  private z = 0;
  private velocityX = 0;
  private velocityZ = 0;
  /** Per slot of the litter table: the tick its piece fell, while that slides (else -1), and where it is by now (m). */
  private readonly sliding = new Int32Array(LITTER_CAP).fill(-1);
  private readonly slidX = new Float64Array(LITTER_CAP);
  private readonly slidZ = new Float64Array(LITTER_CAP);

  /** Once a step of `dt` s, a guest's once a frame: `car` is the sweeper (undefined: none), `cars` everybody's. `takes`: this machine has the city, and what reaches the mouth is gone. */
  step(car: DeformableCar | undefined, cars: readonly DeformableCar[], walkers: OnFoot, dt: number, takes: boolean): void {
    if (car === undefined || car.stored || isWreck(car) || dt <= 0) return;
    const { position } = car.group;
    const x = position.x + detSin(car.yaw) * MOUTH_AHEAD;
    const z = position.z + detCos(car.yaw) * MOUTH_AHEAD;
    const isPut = hypot2(x - this.x, z - this.z) > PUT_M;
    this.velocityX = isPut ? 0 : (x - this.x) / dt;
    this.velocityZ = isPut ? 0 : (z - this.z) / dt;
    this.x = x;
    this.z = z;
    for (let index = 0; index < cars.length; index++) {
      const from = cars[index]!;
      if (from.stored || from.vaporized) continue;
      for (let part = 0; part < LOOSE_BODIES; part++) {
        const body = from.looseBody(part);
        if (body !== null) this.draw(body, position.y, walkers, takes);
      }
    }
  }

  private draw(body: LooseBody, ground: number, walkers: OnFoot, takes: boolean): void {
    middleOf(body, _middle);
    const dx = this.x - _middle.x;
    const dz = this.z - _middle.z;
    const gap = hypot2(dx, dz);
    if (gap > SWEEP_REACH || Math.abs(_middle.y - ground) > LOW || isUnderfoot(walkers, _middle.x, _middle.z, body.shape.reach)) return;
    if (gap <= IN_MOUTH) {
      if (takes) body.object.visible = false;
      else body.velocity.set(this.velocityX, 0, this.velocityZ);
      return;
    }
    // It lies flat as it slides: the wind of its way would lift a bonnet.
    body.velocity.set(this.velocityX + (dx / gap) * DRAWN_IN, Math.min(0, body.velocity.y), this.velocityZ + (dz / gap) * DRAWN_IN);
    body.angular.set(0, 0, 0);
  }

  /** Once a frame of `dt` s, on every machine: the pieces of `litter` near the mouth slide there (`slide`), and one that is in it is `gone`; none that `isLifted` is in a hand. */
  drawLitter(car: DeformableCar | undefined, litter: LitterTable, walkers: OnFoot, dt: number, isLifted: (x: number, z: number) => boolean, slide: (slot: number, x: number, z: number) => void, gone: (x: number, z: number) => void): void {
    if (car === undefined || car.stored || isWreck(car)) return;
    const { ints, pieceBase } = litter;
    const most = (hypot2(this.velocityX, this.velocityZ) + DRAWN_IN) * dt;
    for (let slot = 0; slot < LITTER_CAP; slot++) {
      const base = pieceBase + slot * PIECE_INTS;
      const tick = ints[base + PIECE.tick]!;
      if (ints[base + PIECE.kind] === NO_PIECE || ints[base + PIECE.y]! > 0) continue;
      const lieX = ints[base + PIECE.x]! / CENTIMETRES_PER_METRE;
      const lieZ = ints[base + PIECE.z]! / CENTIMETRES_PER_METRE;
      if (this.sliding[slot] !== tick) {
        if (hypot2(this.x - lieX, this.z - lieZ) > SWEEP_REACH || isLifted(lieX, lieZ) || isUnderfoot(walkers, lieX, lieZ, 0)) continue;
        this.sliding[slot] = tick;
        this.slidX[slot] = lieX;
        this.slidZ[slot] = lieZ;
      }
      const dx = this.x - this.slidX[slot]!;
      const dz = this.z - this.slidZ[slot]!;
      const gap = hypot2(dx, dz);
      if (gap <= Math.max(IN_MOUTH, most)) {
        this.sliding[slot] = -1;
        gone(lieX, lieZ);
        continue;
      }
      this.slidX[slot] = this.slidX[slot]! + (dx / gap) * most;
      this.slidZ[slot] = this.slidZ[slot]! + (dz / gap) * most;
      slide(slot, this.slidX[slot]!, this.slidZ[slot]!);
    }
  }
}

/** The loose parts of `cars` beside `way`, which the sweeper went in hours that were skipped, are gone. */
export function takeAlong(cars: readonly DeformableCar[], way: Float32Array, walkers: OnFoot): void {
  for (let index = 0; index < cars.length; index++) {
    const car = cars[index]!;
    if (car.stored || car.vaporized) continue;
    for (let part = 0; part < LOOSE_BODIES; part++) {
      const body = car.looseBody(part);
      if (body === null) continue;
      middleOf(body, _middle);
      if (Math.abs(_middle.y - car.group.position.y) <= LOW && isBesideWay(way, _middle.x, _middle.z) && !isUnderfoot(walkers, _middle.x, _middle.z, body.shape.reach)) body.object.visible = false;
    }
  }
}
