import { detCos, detSin } from "../../kernel/physics-core.js";
import { DOOR, type Frontage, STOOP } from "./openworld-facade-solids.ts";

/** A riser is climbed over this long (m) of the walk, centred on the riser's edge: a person's feet follow a tread and go up to the next over a stride, not in a jump. */
const RISER_EASE = 0.14;
/** The door stands this far (m) in from the facade face and is still the landing: a door node a hair inside the wall keeps the sill's height. */
const DOOR_DEPTH = 0.3;
/** The stoop's cell (m) in the lookup grid: a stoop is 1.6 m wide and 1.6 m out, so the cell its middle stands in and its eight neighbours hold every point that is on it. */
const CELL = 4;
/** Where a stoop's middle is out from the facade (m). */
const STOOP_MIDDLE = STOOP.run / 2;
/** The grid's cells are numbered up to half this many each way from the origin (a cell is 4 m: the open world is some hundreds of metres across). */
const CELL_KEYS = 4096;
/** A walker on the sidewalk is kept this far (m) beyond a stoop's foot: half a body and the drawn walk's lag. */
const KEEP_CLEAR = 0.6;
/** Two stoops of one row with no more bare wall (m) between them than this are passed on one line: a lot's 5.6 m less the stone's 1.6 m, and some to spare. */
const ROW_GAP = 4.5;
/** Over this much (m) of a door's spur before its street end the walker is led out to where the lane's walkers are kept (`leadOut`). */
const LEAD_OUT = 1;
/** Someone standing at a stoop's door keeps this far (m) in from the stone's side: about half her stance. */
const EDGE_KEEP = 0.15;
/** The landing is flat to this far (m) out, where the climb of its riser begins; someone who gives way farther stands on the middle of the step below, this far out, not on the edge between. */
const LANDING_FLAT = STOOP.landing - RISER_EASE / 2;
const STEP_BELOW = STOOP.landing + STOOP.tread / 2;
/** The most (m) a flinch (0.5 m) and a neighbour's push (0.7 m) carry her off her stoop. */
const KEEP_ON_REACH = 1.2;

/** The cell `column`, `row` as one number. */
function cellKey(column: number, row: number): number {
  return (column + CELL_KEYS / 2) * CELL_KEYS + (row + CELL_KEYS / 2);
}

/**
 * How high the rowhomes' stoops lift whoever walks them: from the facade out, five risers of `STOOP.rise` end in the sill at the door, each climbed over a short stretch, so a civilian who leaves her
 * door appears at the sill's height, goes down the steps with her feet following the treads and is at the street's height a step past the bottom one. Pure in the place: every peer reads the same. A stoop lifts
 * only the walker on its door's spur (`leadsToDoor`): one who passes along the sidewalk in front of it, the lane's offset taking her over its foot, stays on the street.
 * Lookups allocate nothing: they take the rows they read and write, not numbers.
 */
export class Stoops {
  private readonly cells = new Map<number, number[]>();
  private readonly frontX: Float64Array;
  private readonly frontZ: Float64Array;
  private readonly cosYaw: Float64Array;
  private readonly sinYaw: Float64Array;
  private readonly doors: Uint8Array;
  /** The bare wall (m) from a stoop's stone to the row's next one, toward the lot's -u and its +u; 0 with none within `ROW_GAP`. */
  private readonly bareBefore: Float64Array;
  private readonly bareAfter: Float64Array;

  /** `frontages` are the stoops, `doorNodes` the walk graph's nodes of their doors. */
  constructor(frontages: readonly Frontage[], doorNodes: readonly number[] = []) {
    this.frontX = Float64Array.from(frontages, (frontage) => frontage.x);
    this.frontZ = Float64Array.from(frontages, (frontage) => frontage.z);
    this.cosYaw = Float64Array.from(frontages, (frontage) => detCos(frontage.yaw));
    this.sinYaw = Float64Array.from(frontages, (frontage) => detSin(frontage.yaw));
    this.doors = new Uint8Array(doorNodes.reduce((most, node) => Math.max(most, node + 1), 0));
    for (const node of doorNodes) this.doors[node] = 1;
    for (let house = 0; house < frontages.length; house++) this.register(house);
    this.bareBefore = new Float64Array(frontages.length);
    this.bareAfter = new Float64Array(frontages.length);
    for (let house = 0; house < frontages.length; house++) this.measureRow(house);
  }

  /** Whether the walk from node `from` to node `to` is the spur of a stoop's door (the door is one of its ends): the only walk a stoop lifts. */
  leadsToDoor(from: number, to: number): boolean {
    return this.doors[from] === 1 || this.doors[to] === 1;
  }

  /** `feetY[at]` = the height of the stoop under (`xs[at]`, `zs[at]`): 0 off every stoop. A riser is climbed over `ease` m (the people's feet's `RISER_EASE`; an animal's paw, which has no ankle to ease with, asks for a hair of it: the tread under it). */
  liftFeet(xs: Float32Array, zs: Float32Array, feetY: Float32Array, at: number, ease = RISER_EASE): void {
    const x = xs[at]!;
    const z = zs[at]!;
    const houses = this.cells.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    feetY[at] = 0;
    if (houses === undefined) return;
    for (let found = 0; found < houses.length; found++) {
      const house = houses[found]!;
      const dx = x - this.frontX[house]!;
      const dz = z - this.frontZ[house]!;
      const out = dx * this.cosYaw[house]! - dz * this.sinYaw[house]!;
      const across = dx * this.sinYaw[house]! + dz * this.cosYaw[house]! - DOOR.across;
      if (Math.abs(across) > STOOP.width / 2 || out < -DOOR_DEPTH || out > STOOP.run + ease / 2) continue;
      let lift = 0;
      for (let riser = 0; riser < STOOP.steps; riser++) {
        const climbed = Math.min(1, Math.max(0, (STOOP.run - riser * STOOP.tread + ease / 2 - out) / ease));
        lift += STOOP.rise * climbed * climbed * (3 - 2 * climbed);
      }
      feetY[at] = lift;
      return;
    }
  }

  /**
   * A sidewalk walker at (`xs[at]`, `zs[at]`) who would stand on a stoop, or within `KEEP_CLEAR` of its foot, is moved straight out from the facade until she is clear. Between two stoops of a row she stays on that line, she does not go back to the wall and out again at every house. Past the row's last one the keep-out narrows at 45 degrees, so she slides round it
   * as she walks along the front; one who walks by the house's side (her way (`wayXs[at]`, `wayZs[at]`), of any length, nearer square to the front than along it) is clear of the stone and is not moved: held at the front's line, she was let go
   * 1.8 m on in one frame. The way her walk runs, not where she faces: she turns to look at trouble. No ways: she is held whichever way she goes. `clear`: how far (m) beyond the foot, for somebody narrower.
   */
  keepOut(xs: Float32Array, zs: Float32Array, at: number, wayXs: Float32Array | null, wayZs: Float32Array | null, clear = KEEP_CLEAR): void {
    const x = xs[at]!;
    const z = zs[at]!;
    const houses = this.cells.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (houses === undefined) return;
    for (let found = 0; found < houses.length; found++) {
      const house = houses[found]!;
      const dx = x - this.frontX[house]!;
      const dz = z - this.frontZ[house]!;
      const out = dx * this.cosYaw[house]! - dz * this.sinYaw[house]!;
      const across = dx * this.sinYaw[house]! + dz * this.cosYaw[house]! - DOOR.across;
      const beside = Math.abs(across) - STOOP.width / 2;
      const bare = across < 0 ? this.bareBefore[house]! : this.bareAfter[house]!;
      const need = STOOP.run + clear - (beside <= bare ? 0 : beside);
      if (out < -DOOR_DEPTH || out >= need) continue;
      if (beside > 0 && wayXs !== null && wayZs !== null) {
        const toFront = wayXs[at]! * this.cosYaw[house]! - wayZs[at]! * this.sinYaw[house]!;
        const along = wayXs[at]! * this.sinYaw[house]! + wayZs[at]! * this.cosYaw[house]!;
        if (Math.abs(toFront) > Math.abs(along)) continue;
      }
      xs[at] = x + (need - out) * this.cosYaw[house]!;
      zs[at] = z - (need - out) * this.sinYaw[house]!;
      return;
    }
  }

  /**
   * Someone on her door's spur at (`xs[at]`, `zs[at]`), `left[at]` m of it from its street end. Who keeps to the houses' side of the walk comes round that corner nearer the steps than `keepOut` lets the lane's walkers, so the spur's last
   * `LEAD_OUT` m take her out to their line, not the first frame of her walk on it (0.74 m).
   */
  leadOut(xs: Float32Array, zs: Float32Array, at: number, left: Float32Array): void {
    const near = 1 - left[at]! / LEAD_OUT;
    if (near <= 0) return;
    const x = xs[at]!;
    const z = zs[at]!;
    this.keepOut(xs, zs, at, null, null);
    const share = near * near * (3 - 2 * near);
    xs[at] = x + (xs[at]! - x) * share;
    zs[at] = z + (zs[at]! - z) * share;
  }

  /** Someone standing at a stoop's door at (`xs[at]`, `zs[at]`) whom a push or a flinch took past the stone's side or through the house's face is held at that edge: past it she would drop to the street. Held at the side by a neighbour's push she gives way down the steps instead, until she is `gap` m from the neighbour (0: nobody pushed her). */
  keepOn(xs: Float32Array, zs: Float32Array, at: number, gap: number): void {
    const x = xs[at]!;
    const z = zs[at]!;
    const houses = this.cells.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (houses === undefined) return;
    for (let found = 0; found < houses.length; found++) {
      const house = houses[found]!;
      const cos = this.cosYaw[house]!;
      const sin = this.sinYaw[house]!;
      const dx = x - this.frontX[house]!;
      const dz = z - this.frontZ[house]!;
      const out = dx * cos - dz * sin;
      const across = dx * sin + dz * cos - DOOR.across;
      if (Math.abs(across) > STOOP.width / 2 + KEEP_ON_REACH || out < -KEEP_ON_REACH || out > STOOP.run) continue;
      const side = STOOP.width / 2 - EDGE_KEEP;
      const over = Math.max(-side, Math.min(side, across)) - across;
      let to = Math.max(0, out);
      if (over !== 0 && gap > 0) {
        const beside = Math.max(0, gap - Math.abs(over));
        to += Math.sqrt(gap * gap - beside * beside);
        if (to > LANDING_FLAT && to < STEP_BELOW) to = STEP_BELOW;
      }
      const back = to - out;
      xs[at] = x + back * cos + over * sin;
      zs[at] = z - back * sin + over * cos;
      return;
    }
  }

  /** How far the wall is bare on each side of house `house`'s stoop, up to the next one on the same front line. */
  private measureRow(house: number): void {
    const cos = this.cosYaw[house]!;
    const sin = this.sinYaw[house]!;
    for (let other = 0; other < this.frontX.length; other++) {
      const dx = this.frontX[other]! - this.frontX[house]!;
      const dz = this.frontZ[other]! - this.frontZ[house]!;
      const along = dx * sin + dz * cos;
      const bare = Math.abs(along) - STOOP.width;
      const facesAlike = cos * this.cosYaw[other]! + sin * this.sinYaw[other]! > 0.999;
      if (bare <= 0 || bare > ROW_GAP || !facesAlike || Math.abs(dx * cos - dz * sin) > 0.1) continue;
      (along < 0 ? this.bareBefore : this.bareAfter)[house] = bare;
    }
  }

  /** House `house` is listed under the cells its stoop's middle and a stoop's reach round it fall in. */
  private register(house: number): void {
    const middleX = this.frontX[house]! + this.cosYaw[house]! * STOOP_MIDDLE + this.sinYaw[house]! * DOOR.across;
    const middleZ = this.frontZ[house]! - this.sinYaw[house]! * STOOP_MIDDLE + this.cosYaw[house]! * DOOR.across;
    const column = Math.floor(middleX / CELL);
    const row = Math.floor(middleZ / CELL);
    for (let near = -1; near <= 1; near++) {
      for (let nearer = -1; nearer <= 1; nearer++) {
        const key = cellKey(column + near, row + nearer);
        const houses = this.cells.get(key);
        if (houses === undefined) this.cells.set(key, [house]);
        else houses.push(house);
      }
    }
  }
}
