import { hypot2 } from "../kernel/physics-core.js";
import { blankPoint, blankProjection, pointOn, projectPath, sampleAt, type TrackPath } from "../world/track.ts";

/** Something that drives or stands about on the course: a racer, a police car, traffic, a wreck. */
export type Mover = { id: number; x: number; z: number; vx: number; vz: number };
/** What is about a respawn: the cars, and whether a wall or a prop stands at a spot of the road's height `y`. */
export type Surroundings = { cars: readonly Mover[]; solidAt(x: number, y: number, z: number): boolean };

/** `quiet`: seconds until somebody drives through the spot, 0 with a car standing in it. */
export type RespawnSpot = { x: number; z: number; tx: number; tz: number; k: number; quiet: number };

/** A respawn spot keeps this far (m) from every other car. */
export const CLEARANCE = 6;
/** Seconds nobody drives through a spot a car is put on. */
export const QUIET_SECONDS = 3;
/** The middle of the road, where the field drives, is taken only with nobody due for this long (s). */
const MIDDLE_QUIET_SECONDS = 6;
/** A car passes a spot this far (m) to its side: both half widths and a door's width between them. */
const PASSING_WIDTH = 2.9;
/** From a spot's middle to the bumper of whoever reaches it (m): two half lengths. */
const BUMPERS = 4.6;
/** The car stands this far (m) in from the road's edge. */
const FROM_EDGE = 1.5;
/** A car that is on its way is taken to gain this much (m/s) before it gets here. */
const GAINS = 3;
/** Slower than this (m/s) a car stands. */
const STANDS = 1;
/** On another deck of the course: no car this far (m) over or under a spot meets it. */
const DECK = 3;
/** Steps back along the road, and each one's length (m): just clear of a car standing at the step before. */
const ROWS = 4;
const ROW_STEP = 6.5;

/** Finds where a car goes back onto its road: at the place asked for or a little behind it, in the middle with nobody coming, else beside where the others drive. */
export class RespawnSpots {
  readonly best: RespawnSpot = { x: 0, z: 0, tx: 0, tz: 1, k: 0, quiet: 0 };
  private readonly at = blankPoint();
  private readonly proj = blankProjection();
  private count = 0;
  private readonly arc: number[] = [];
  private readonly lateral: number[] = [];
  private readonly along: number[] = [];
  private readonly height: number[] = [];
  private readonly movers: Mover[] = [];

  /** The first spot from arc length `s` back that nobody drives through for `QUIET_SECONDS`, into `best`; false when there is none, and `best` is the one left alone longest. */
  find(path: TrackPath, s: number, self: number, about: Surroundings): boolean {
    this.read(path, self, about.cars);
    const { at, best } = this;
    best.quiet = -1;
    for (let row = 0; row < ROWS; row++) {
      const arc = path.closed ? s - row * ROW_STEP : Math.max(0, s - row * ROW_STEP);
      pointOn(path, arc, at);
      const edge = Math.max(0, at.half - FROM_EDGE);
      for (let lane = 0; lane < 3; lane++) {
        const lateral = lane === 0 ? 0 : lane === 1 ? edge : -edge;
        const x = at.x + at.tz * lateral;
        const z = at.z - at.tx * lateral;
        if (lane > 0 && about.solidAt(x, at.y, z)) continue;
        const quiet = this.quietAt(path, arc, lateral, x, z, at.y);
        const isFree = quiet >= (lane === 0 ? MIDDLE_QUIET_SECONDS : QUIET_SECONDS);
        if (!isFree && quiet <= best.quiet) continue;
        best.x = x;
        best.z = z;
        best.tx = at.tx;
        best.tz = at.tz;
        best.k = sampleAt(path, arc);
        best.quiet = quiet;
        if (isFree) return true;
      }
    }
    return best.quiet >= QUIET_SECONDS;
  }

  private read(path: TrackPath, self: number, cars: readonly Mover[]): void {
    const { proj } = this;
    this.count = 0;
    for (const car of cars) {
      if (car.id === self) continue;
      projectPath(path, car.x, car.z, -1, proj);
      const n = this.count++;
      this.movers[n] = car;
      this.arc[n] = proj.s;
      this.lateral[n] = proj.lateral;
      this.along[n] = car.vx * path.tx[proj.k]! + car.vz * path.tz[proj.k]!;
      this.height[n] = path.y[proj.k]!;
    }
  }

  /** Seconds until one of the cars read gets to the spot at (x, y, z), `s` m along the road and `lateral` m to its left. */
  private quietAt(path: TrackPath, s: number, lateral: number, x: number, z: number, y: number): number {
    let quiet = Infinity;
    for (let n = 0; n < this.count; n++) {
      const car = this.movers[n]!;
      if (Math.abs(this.height[n]! - y) > DECK) continue;
      const dx = x - car.x;
      const dz = z - car.z;
      if (hypot2(dx, dz) < CLEARANCE) return 0;
      const speed = hypot2(car.vx, car.vz);
      if (speed < STANDS) continue;
      const ahead = (dx * car.vx + dz * car.vz) / speed;
      const aside = Math.abs(dx * car.vz - dz * car.vx) / speed;
      if (ahead > 0 && aside < PASSING_WIDTH) quiet = Math.min(quiet, Math.max(0, ahead - BUMPERS) / (speed + GAINS));
      const along = this.along[n]!;
      if (Math.abs(along) < STANDS || Math.abs(this.lateral[n]! - lateral) > PASSING_WIDTH) continue;
      let gap = (s - this.arc[n]!) * Math.sign(along);
      if (path.closed) gap -= Math.floor(gap / path.length) * path.length;
      if (gap > 0) quiet = Math.min(quiet, Math.max(0, gap - BUMPERS) / (Math.abs(along) + GAINS));
    }
    return quiet;
  }
}

/** Whether `car` is, or within `seconds` will be, near enough (`reach` m, centre to centre) to one of `cars` to touch it. */
export function meetsSoon(car: Mover, cars: readonly Mover[], reach: number, seconds: number): boolean {
  for (let n = 0; n < cars.length; n++) {
    const other = cars[n]!;
    if (other.id === car.id) continue;
    const dx = other.x - car.x;
    const dz = other.z - car.z;
    const vx = other.vx - car.vx;
    const vz = other.vz - car.vz;
    const closing = vx * vx + vz * vz;
    const when = closing > 0 ? Math.max(0, Math.min(seconds, -(dx * vx + dz * vz) / closing)) : 0;
    if (hypot2(dx + vx * when, dz + vz * when) < reach) return true;
  }
  return false;
}
