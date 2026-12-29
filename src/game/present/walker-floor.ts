import { detCos, detSin } from "../kernel/physics-core.js";
import { activeGround, NO_FLOOR } from "../world/ground.ts";
import { NO_STAIRS, type StairField } from "../world/stairs.ts";
import { armedSolids, heightIn, PQ_SIZE, PQ_X, PQ_Y, PQ_Z, STEP_MAX } from "../world/surfaces.ts";
import { PARTS } from "./ragdoll-body.ts";
import { brakeRate, RUN_SPEED } from "./walker-locomotion.ts";

/** A fixed world-axis box that is not in the ground (an interior's slab, stair tread or counter): `y0` its foot, `y1` its top. */
export type FloorBox = { x0: number; z0: number; x1: number; z1: number; y0: number; y1: number };

/** The tallest step (m) a foot goes up onto, a stair riser or a curb (a person takes 0.30 m without a hand); anything taller is a wall. */
export const WALK_STEP = 0.3;
/** A floor this far (m) or more under the one he walks on is over its edge, not his to step down to (two stair treads and a hand are less): he goes over with his hips, off the ground. */
export const EDGE_DROP = 0.5;
/** A box this much (m) over where his feet ask from is a wall, two treads and more: a foot over it has no floor (the ground under a wall is not his to stand on). */
const WALL_RISE = 2 * WALK_STEP;
/** The ground counts a prism top as floor within `STEP_MAX` above the height asked from, so asking this much higher makes that reach `WALK_STEP`. */
const ASK_LIFT = WALK_STEP - STEP_MAX;
/** A rise or drop of this much (m) within `PACE_REACH` ahead is a step, not a ramp (an 8° ramp rises 0.09 m in 0.6 m, a curb or riser 0.12 or more). */
const STEP_RISE = 0.11;
/** The floor is read every `PACE_LOOK` m out to `PACE_REACH` m ahead of him. */
const PACE_LOOK = 0.2;
const PACE_REACH = 0.6;
/** The pace (m/s) he keeps over steps: the gait's two steps in 0.95 s then reach 0.24 m, a stair tread (0.26 to 0.28 m) or less, so each foot lands on its own tread. */
const STEP_PACE = 0.5;
/** The share of his brake at the pace asked (`brakeRate`) the slowing toward a step plans on, so the jerk-limited brake keeps up with it (tuned by feel). */
const PACE_BRAKE_SHARE = 0.85;
/** The step's edge is found to within `PACE_LOOK` / 2^this m, so the pace ramps smoothly as it nears. */
const EDGE_BISECTIONS = 5;
/** The torso's centre stands this high (m) over the floor. */
export const TORSO_HEIGHT = PARTS[0].c[1];
/** His shoulders' half width (m, to an arm's outer face) and their top over his floor: a wall up to his chest (`TORSO_HEIGHT`) within them is in his way, one whose foot is over them is overhead. */
const SHOULDER_HALF = PARTS[4].c[0] + PARTS[4].h[0];
const SHOULDER_TOP = PARTS[4].c[1] + PARTS[4].h[1];
/** A wall that cuts the line across his shoulders this far (m) ahead of his torso's centre, and not the line through it, stands in front of him: the torso's half depth and a hand's breadth. */
const EDGE_REACH = 0.2;
/** A wall ahead that a sidestep of at most this much (m) clears is an edge he is caught on (a newel post, a door jamb), not a wall he walks into: under half his shoulders. */
const EDGE_MOST = 0.25;

const NO_BOXES: readonly FloorBox[] = [];
const _ask = new Float64Array(PQ_SIZE);
/** Where a box cuts the line across his shoulders (m across, from one side's `half` to the other's): `cutsShoulders` writes it. */
const _cut = new Float64Array(2);

/** A foot whose sole is this near (m) a streamed box's top stands on that box. */
const INDOOR_FOOT_M = 0.1;

/** The armed solids' floor (the course's props: a low planter, a landing) under (x, z) for a reader asking from `y`; `NO_FLOOR` where none is within reach. */
function solidsHeight(x: number, z: number, y: number): number {
  const solids = armedSolids();
  if (solids === null) return NO_FLOOR;
  _ask[PQ_X] = x;
  _ask[PQ_Z] = z;
  _ask[PQ_Y] = y;
  return heightIn(solids, _ask);
}

/** Whether `box` cuts the line across his shoulders, `half` m to each side, `along` m ahead of (`x`, `z`) facing (`sin`, `cos`); where it does into `_cut`. */
function cutsShoulders(box: FloorBox, x: number, z: number, sin: number, cos: number, along: number, half: number): boolean {
  const fromX = x + sin * along - cos * half;
  const fromZ = z + cos * along + sin * half;
  const dx = 2 * half * cos;
  const dz = -2 * half * sin;
  let near = 0;
  let far = 1;
  if (dx === 0) {
    if (fromX < box.x0 || fromX > box.x1) return false;
  } else {
    const a = (box.x0 - fromX) / dx;
    const b = (box.x1 - fromX) / dx;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  if (dz === 0) {
    if (fromZ < box.z0 || fromZ > box.z1) return false;
  } else {
    const a = (box.z0 - fromZ) / dz;
    const b = (box.z1 - fromZ) / dz;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  if (near > far) return false;
  _cut[0] = half * (2 * near - 1);
  _cut[1] = half * (2 * far - 1);
  return true;
}

/** Throws unless every box is finite with x0 < x1, z0 < z1 and y0 < y1: a non-finite or empty box panics Rapier's broad phase. */
export function assertFloorBoxes(boxes: readonly FloorBox[]): void {
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]!;
    const finite = Number.isFinite(b.x0) && Number.isFinite(b.x1) && Number.isFinite(b.z0) && Number.isFinite(b.z1) && Number.isFinite(b.y0) && Number.isFinite(b.y1);
    if (!finite || b.x0 >= b.x1 || b.z0 >= b.z1 || b.y0 >= b.y1) throw new RangeError(`floor box ${i} is empty or not finite: ${JSON.stringify(b)}`);
  }
}

/** What knows the tops of the loose parts lying still: the top (m) under (x, z) a foot asking from `ask` may step onto, else `NO_FLOOR`. */
type PartTops = { topUnder(x: number, z: number, ask: number): number };

/** What the bodies about him have for a floor (`Reach.top`). */
type Tops = { top(x: number, z: number, from: number, to: number): number };
/** Standing on something the walk does not know, he sees this far (m) down off it. */
const PERCH_DOWN = 1;

/**
 * What the walker's feet stand on: the active ground, the course's solids, the flights of stairs and the boxes a building streams in. A
 * top at most `WALK_STEP` over his planted feet is floor; a taller or overhead one is a wall, which the dummy's own colliders stop him at.
 */
export class WalkFloor {
  /** Boxes the ground does not hold, in force while he is near them. */
  boxes: readonly FloorBox[] = NO_BOXES;
  /** The course's flights of stairs: over one, its tread is the floor and the flat box it is placed as is not read. */
  stairs: StairField = NO_STAIRS;
  /** The loose car parts lying still near him: one's top within a step is floor, so a foot is planted on it and never inside it. */
  parts: PartTops | null = null;
  /** He stands on something only the dummies' world knows (a car, a crate): its tops are floor too, and what is over a step there a wall. */
  perch: Tops | null = null;
  /** The floor (m) under his planted feet: every read is asked from here. */
  level = 0;
  /** How far (m) `level` stands over the floor his other foot last stood on: mid-step on a tread, his torso is between the two. */
  rise = 0;
  /** How big he is to a grown-up (`Doll.size`): how high his torso and his shoulders are over his feet, and how wide. */
  size = 1;
  private readonly footFloor = new Float64Array(2);

  /** He stands with his torso centre at (`x`, `y`, `z`), his feet on no less than `held` (m) where that is known. */
  reset(x: number, y: number, z: number, held = NO_FLOOR): void {
    this.level = y - TORSO_HEIGHT * this.size;
    const floor = Math.max(held, this.under(x, z));
    if (floor !== NO_FLOOR) this.level = floor;
    this.footFloor.fill(this.level);
    this.rise = 0;
  }

  /** The floor straight under (x, z) for feet at `level`; `NO_FLOOR` where there is none. */
  under(x: number, z: number): number {
    const ask = this.level + ASK_LIFT;
    const ground = activeGround().heightAt(x, z, ask);
    const tread = this.stairs.heightAt(x, z);
    if (tread !== NO_FLOOR) return tread <= ask + STEP_MAX ? Math.max(ground, tread) : ground;
    let best = Math.max(ground, solidsHeight(x, z, ask));
    const boxes = this.boxes;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i]!;
      if (x < box.x0 || x > box.x1 || z < box.z0 || z > box.z1) continue;
      if (box.y0 > ask || box.y1 <= best) continue;
      if (box.y1 > ask + WALL_RISE) return NO_FLOOR;
      if (box.y1 > ask + STEP_MAX) continue;
      best = box.y1;
    }
    if (this.parts !== null) best = Math.max(best, this.parts.topUnder(x, z, ask));
    if (this.perch === null) return best;
    const top = this.perch.top(x, z, this.level + WALK_STEP, this.level - PERCH_DOWN);
    return top === Infinity ? NO_FLOOR : Math.max(best, top);
  }

  /** Whether a foot at (`x`, `y`, `z`) stands on a floor a building streamed in (a box top within a hand of `y`), not on the ground or a course's own solid: a room's floor. */
  indoors(x: number, y: number, z: number): boolean {
    const boxes = this.boxes;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i]!;
      if (x >= box.x0 && x <= box.x1 && z >= box.z0 && z <= box.z1 && Math.abs(y - box.y1) < INDOOR_FOOT_M) return true;
    }
    return false;
  }

  /** Whether a wall (a box over `WALL_RISE` above his level, not overhead) stands between (`fromX`, `fromZ`) and (`x`, `z`): a foot set there is across it, a banister's far side, where the floor is not his. */
  walled(fromX: number, fromZ: number, x: number, z: number): boolean {
    const ask = this.level + ASK_LIFT;
    const dx = x - fromX;
    const dz = z - fromZ;
    const boxes = this.boxes;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i]!;
      if (box.y0 > ask || box.y1 <= ask + WALL_RISE) continue;
      let near = 0;
      let far = 1;
      if (dx === 0) {
        if (fromX < box.x0 || fromX > box.x1) continue;
      } else {
        const a = (box.x0 - fromX) / dx;
        const b = (box.x1 - fromX) / dx;
        near = Math.max(near, Math.min(a, b));
        far = Math.min(far, Math.max(a, b));
      }
      if (dz === 0) {
        if (fromZ < box.z0 || fromZ > box.z1) continue;
      } else {
        const a = (box.z0 - fromZ) / dz;
        const b = (box.z1 - fromZ) / dz;
        near = Math.max(near, Math.min(a, b));
        far = Math.min(far, Math.max(a, b));
      }
      if (near < 1 && near <= far) return true;
    }
    return false;
  }

  /** The sideways shift (m, along (`cos`, -`sin`)) that takes his shoulders at (`x`, `z`), facing (`sin`, `cos`), clear of the walls just ahead, when one no wider than `EDGE_MOST` of him is in his way; 0 otherwise. */
  edgeAhead(x: number, z: number, sin: number, cos: number): number {
    const chest = this.level + TORSO_HEIGHT * this.size;
    const overhead = this.level + SHOULDER_TOP * this.size;
    const half = SHOULDER_HALF * this.size;
    let plus = 0;
    let minus = 0;
    const boxes = this.boxes;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i]!;
      // A wall that also cuts the line through his centre is beside him (a banister he walks along), not an edge in front of him.
      if (box.y1 <= chest || box.y0 >= overhead || !cutsShoulders(box, x, z, sin, cos, EDGE_REACH, half)) continue;
      const from = _cut[0]!;
      const to = _cut[1]!;
      if (cutsShoulders(box, x, z, sin, cos, 0, half)) continue;
      plus = Math.max(plus, to + half);
      minus = Math.max(minus, half - from);
    }
    const way = plus <= minus ? plus : -minus;
    return Math.abs(way) <= EDGE_MOST ? way : 0;
  }

  /**
   * The pace (m/s) he may keep at (`x`, `z`) facing `yaw` when asked for `command`: `STEP_PACE` while a step lies ahead or under him, and on the way to it no faster
   * than he can brake to it by the edge (a run or a sprint that reaches a flight too fast plants its first foot a tread too high, and the flight is a wall to him).
   */
  pace(x: number, z: number, yaw: number, command: number): number {
    if (command <= STEP_PACE) return command;
    const sin = detSin(yaw);
    const cos = detCos(yaw);
    const brake = PACE_BRAKE_SHARE * brakeRate(command);
    // Mid-flight his root lags the foot a tread up that sets `level`: the riser under him is a step too, else the next one reads a stride away and he speeds into a skipped tread.
    if (this.stepAt(x, z, sin, cos, 0)) return STEP_PACE;
    const reach = Math.max(PACE_REACH, PACE_LOOK + (command * command - STEP_PACE * STEP_PACE) / (2 * brake));
    for (let ahead = PACE_LOOK; ahead <= reach + PACE_LOOK / 2; ahead += PACE_LOOK) {
      if (!this.stepAt(x, z, sin, cos, ahead)) continue;
      let near = ahead - PACE_LOOK;
      let far = ahead;
      for (let i = 0; i < EDGE_BISECTIONS; i++) {
        const mid = (near + far) / 2;
        if (this.stepAt(x, z, sin, cos, mid)) far = mid;
        else near = mid;
      }
      const share = Math.max(0, Math.min(1, (far - PACE_LOOK) / (PACE_REACH - PACE_LOOK)));
      // Within `PACE_REACH` (on a flight: always) a sprint ramps as a run does, or its first stride on the treads would skip one.
      const top = share < 1 ? Math.min(command, RUN_SPEED) : command;
      const braking = Math.sqrt(STEP_PACE * STEP_PACE + 2 * brake * Math.max(0, far - PACE_LOOK));
      return Math.min(command, STEP_PACE + (top - STEP_PACE) * share, braking);
    }
    return command;
  }

  /** Whether the floor `ahead` m along (`sin`, `cos`) from (`x`, `z`) is a step away from his level: over an edge there is none for his feet to find, and he does not slow for it. */
  private stepAt(x: number, z: number, sin: number, cos: number, ahead: number): boolean {
    const floor = this.under(x + sin * ahead, z + cos * ahead);
    return floor > this.level - EDGE_DROP && Math.abs(floor - this.level) >= STEP_RISE;
  }

  /** The gait has stepped: the higher floor under a planted foot's pivot (`plant` x, y, z per foot) is `level`; a foot across a wall from his root at (`fromX`, `fromZ`) reads none. */
  stand(planted: Uint8Array, plant: Float64Array, fromX: number, fromZ: number): void {
    let level = NO_FLOOR;
    for (let f = 0; f < 2; f++) {
      if (planted[f] !== 1 || this.walled(fromX, fromZ, plant[f * 3]!, plant[f * 3 + 2]!)) continue;
      const floor = this.under(plant[f * 3]!, plant[f * 3 + 2]!);
      if (floor <= this.level - EDGE_DROP) continue;
      this.footFloor[f] = floor;
      level = Math.max(level, floor);
    }
    if (level === NO_FLOOR) return;
    this.level = level;
    this.rise = level - Math.min(this.footFloor[0]!, this.footFloor[1]!);
  }
}
