import { SPECIES, SPECIES_SPEED } from "../ai/civilians/civilian-constants.ts";
import { LOOK, STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import { type AnimalPoses, type CrowdPoses, sizeOf } from "../ai/civilians/crowd-poses.ts";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { activeGround } from "../world/ground.ts";
import { heightInto, PQ_SIZE, PQ_X, PQ_Y, PQ_Z } from "../world/surfaces.ts";
import { LEG_SWING, PAW_FORWARD, PAW_HEIGHT } from "./animal-figure.ts";
import { ANIMAL_SHAPES } from "./animal-shapes.ts";
import { landsAhead, SETTLE_UNDER } from "./civilian-anim-walk.ts";
import { PARTS } from "./ragdoll-body.ts";
import type { SnowPrinter } from "./snow-press.ts";
import { FOOTPRINT, FP, KIND, SHOE } from "./snow-tracks.ts";

/** Somebody as drawn: where, facing, stride phase (rad) and pace (m/s). Slots the caller fills, so no double is boxed to cross a call. */
export const DRAWN = new Float64Array(5);
export const DRAWN_AT = { x: 0, z: 1, yaw: 2, stride: 3, speed: 4 } as const;

const TURN = 2 * Math.PI;
const FEET = 4;
/** Feet this far (m) over the ground are on a stoop or a floor, where no snow lies. */
const OFF_GROUND = 0.1;
/** A paw's print is this many times as long as the drawn leg is thick: its toes spread. */
const PAW_SPREAD = 1.25;
const HIP = PARTS[8].c[0];

const QUERY = new Float64Array(PQ_SIZE);

/** The prints of a crowd drawn without bodies: each foot's as its stride brings it down, seen by an eye or not. */
export class CrowdSteps {
  private readonly printer: SnowPrinter;
  /** Per row and foot: how far through its stride it was, NaN when it was not walking the ground. */
  private readonly cycles: Float32Array;
  private readonly wasNear: Uint8Array;
  private empty = true;

  constructor(rows: number, printer: SnowPrinter) {
    this.printer = printer;
    this.cycles = new Float32Array(rows * FEET).fill(NaN);
    this.wasNear = new Uint8Array(rows);
  }

  /** Whether snow lies: with none every foot is forgotten. */
  begin(): boolean {
    if (MATERIAL_SNOW.value > 0) return !(this.empty = false);
    if (!this.empty) this.cycles.fill(NaN);
    this.empty = true;
    return false;
  }

  /** Row `row` leaves none: in, held by a body, or not a walker. */
  stop(row: number): void {
    this.cycles.fill(NaN, row * FEET, (row + 1) * FEET);
  }

  /** The person of row `row` as `DRAWN` has her; `near`: by the dummy she is posed in, whose stride is its own. */
  person(poses: CrowdPoses, row: number, near: boolean): void {
    const speed = DRAWN[DRAWN_AT.speed]!;
    if (speed < SETTLE_UNDER || poses.onSpur[row] === 1 || poses.lying[row] === 1 || this.wasNear[row] !== +near) {
      this.wasNear[row] = +near;
      this.stop(row);
      return;
    }
    const landed = DRAWN[DRAWN_AT.stride]! / TURN - 0.25;
    for (let foot = 0; foot < 2; foot++) {
      if (!this.comesDown(row * FEET + foot, landed + foot / 2)) continue;
      const size = sizeOf(poses, row);
      const right = foot === 0 ? 1 : -1;
      FOOTPRINT[FP.wide] = SHOE.wide * size;
      FOOTPRINT[FP.long] = SHOE.long * size;
      FOOTPRINT[FP.side] = right;
      FOOTPRINT[FP.x] = -right * HIP * size;
      FOOTPRINT[FP.z] = (landsAhead(speed) + SHOE.middle - SHOE.ankle) * size;
      this.put(poses.feetY, row, KIND.shoe);
    }
  }

  /** The cat or dog of row `row`, whose feet are kept from `first` on, as `DRAWN` has it. */
  animal(poses: AnimalPoses, row: number, first: number): void {
    const species = poses.look[row]! >>> LOOK.speciesShift;
    const shape = ANIMAL_SHAPES[species];
    const speed = DRAWN[DRAWN_AT.speed]!;
    if (shape === undefined || species === SPECIES.person || speed < SETTLE_UNDER || poses.lying[row] === 1) {
      this.stop(first + row);
      return;
    }
    const strides = DRAWN[DRAWN_AT.stride]! / STRIDE_RADIANS_PER_METRE / shape.stride;
    const reach = (shape.leg - PAW_HEIGHT) * Math.sin(LEG_SWING * Math.min(1, speed / SPECIES_SPEED[species]!)) + PAW_FORWARD * shape.legHalf;
    for (let paw = 0; paw < FEET; paw++) {
      if (!this.comesDown((first + row) * FEET + paw, strides + (paw === 0 || paw === 3 ? 0.25 : -0.25))) continue;
      FOOTPRINT[FP.wide] = FOOTPRINT[FP.long] = shape.legHalf * PAW_SPREAD;
      FOOTPRINT[FP.side] = 1;
      FOOTPRINT[FP.x] = (paw & 1) === 0 ? -shape.legX : shape.legX;
      FOOTPRINT[FP.z] = (paw < 2 ? shape.legZ : -shape.legZ) + reach;
      this.put(poses.feetY, row, KIND.paw);
    }
  }

  /** Foot `foot`, `at` strides on, has begun a new one since it was last asked. */
  private comesDown(foot: number, at: number): boolean {
    const was = this.cycles[foot]!;
    const cycle = at - Math.floor(at);
    this.cycles[foot] = cycle;
    return was - cycle > 0.5;
  }

  /** The footprint of `kind`, its x and z still as far across and ahead of whoever `DRAWN` is, unless the feet of row `row` are over the ground there. */
  private put(feet: Float32Array, row: number, kind: number): void {
    const across = FOOTPRINT[FP.x]!;
    const along = FOOTPRINT[FP.z]!;
    const feetY = feet[row]!;
    const sin = Math.sin(DRAWN[DRAWN_AT.yaw]!);
    const cos = Math.cos(DRAWN[DRAWN_AT.yaw]!);
    const x = DRAWN[DRAWN_AT.x]! + cos * across + sin * along;
    const z = DRAWN[DRAWN_AT.z]! - sin * across + cos * along;
    QUERY[PQ_X] = x;
    QUERY[PQ_Z] = z;
    QUERY[PQ_Y] = feetY + 1;
    heightInto(activeGround(), QUERY);
    if (feetY - QUERY[PQ_Y]! > OFF_GROUND) return;
    FOOTPRINT[FP.x] = x;
    FOOTPRINT[FP.z] = z;
    FOOTPRINT[FP.dirX] = sin;
    FOOTPRINT[FP.dirZ] = cos;
    FOOTPRINT[FP.deep] = 1;
    this.printer.print(kind);
  }
}
