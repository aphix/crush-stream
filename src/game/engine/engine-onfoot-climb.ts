import { detAtan2, hypot2 } from "../kernel/physics-core.js";
import { wrapAngle } from "../present/walker-math.ts";
import { LADDER, ROOF_KIT } from "../world/openworld/openworld-roofs.ts";
import { landingSpot, wayPoint, type WayUp } from "../world/openworld/openworld-ways-up.ts";
import { WAY } from "../world/openworld/walk-graph.ts";

/** He takes hold of a ladder from this far (m) off its foot, its top or a landing's spot, his feet within this much (m) of that floor. Tuned by feel. */
export const LADDER_REACH = 1.3;
const SAME_LEVEL = 0.6;
/** No spot he takes hold from is this far (m) from its ladder. */
export const LADDER_NEAR = 4;
/** Up and down the rungs (m/s), and with the sprint control held. Tuned by feel. */
const CLIMB_SPEED = 1.3;
const CLIMB_FAST = 2.1;
/** Stepping on and off (m/s), and how fast he turns meanwhile (rad/s). Tuned by feel. */
const STEP_SPEED = 1.7;
const TURN_RATE = 8;
/** He steps off onto the roof with his feet this far (m) under it, and onto a landing within this much (m) of its floor. */
const OFF_BELOW_TOP = 0.3;
const LANDING_WITHIN = 0.35;
/** A push aside of this much (0 to 1) steps him onto the landing. */
const ASIDE = 0.5;
/** This near (m) its foot he stands on the floor. */
const AT_FOOT = 0.05;

type Move = "none" | "on" | "hold" | "off";
const PATH_POINTS = 3;

/** The player on a ladder: where his feet are and which way he faces, from the step onto it to the step off it. */
export class OnFootClimb {
  readonly at = { x: 0, feet: 0, z: 0, yaw: 0 };
  way: WayUp | null = null;
  private move: Move = "none";
  /** The points (x, feet, z) of the step on or off, and how many there are and which is next. */
  private readonly path = new Float64Array(3 * PATH_POINTS);
  private points = 0;
  private next = 0;
  private faces = 0;

  get active(): boolean {
    return this.move !== "none";
  }

  /** How far (m) somebody with his feet at (x, feet, z) stands from where he would take hold of `way`; Infinity where he cannot. */
  static gapTo(way: WayUp, x: number, feet: number, z: number): number {
    if (Math.abs(feet - way.top) < SAME_LEVEL) return hypot2(x - way.topX, z - way.topZ);
    const foot = wayPoint(way, 0, LADDER.climber);
    if (Math.abs(feet - way.foot) < SAME_LEVEL) return hypot2(x - foot.x, z - foot.z);
    for (const y of way.landings) {
      if (Math.abs(feet - y) >= SAME_LEVEL) continue;
      const spot = landingSpot(way);
      return hypot2(x - spot.x, z - spot.z);
    }
    return Infinity;
  }

  /** From where he stands he steps onto the ladder. */
  begin(way: WayUp, x: number, feet: number, z: number, yaw: number): void {
    const line = wayPoint(way, 0, LADDER.climber);
    this.way = way;
    this.at.x = x;
    this.at.feet = feet;
    this.at.z = z;
    this.at.yaw = yaw;
    this.points = this.next = 0;
    this.faces = detAtan2(-way.outX, -way.outZ);
    if (Math.abs(feet - way.top) < SAME_LEVEL) {
      const over = way.top + this.sill(way);
      this.add(way.topX + (line.x - way.topX) * 0.4, over, way.topZ + (line.z - way.topZ) * 0.4);
      this.add(line.x, over, line.z);
      this.add(line.x, way.top - OFF_BELOW_TOP, line.z);
    } else this.add(line.x, feet, line.z);
    this.move = "on";
  }

  /** The floor of the landing he is level with on the ladder, or -1. */
  landing(): number {
    if (this.move !== "hold") return -1;
    const { landings } = this.way!;
    for (let k = 0; k < landings.length; k++) if (Math.abs(landings[k]! - this.at.feet) < LANDING_WITHIN) return landings[k]!;
    return -1;
  }

  /** He is in the shaft of a hatch, where there is nothing to drop to. */
  inShaft(): boolean {
    return this.way?.skip !== undefined && this.at.feet >= this.way.skip.to;
  }

  /** He steps off onto the landing he is level with. */
  toLanding(): void {
    const y = this.landing();
    if (y < 0) return;
    const way = this.way!;
    const spot = landingSpot(way);
    this.points = this.next = 0;
    this.add(spot.x, y, spot.z);
    this.faces = detAtan2(way.sideX, way.sideZ);
    this.move = "off";
  }

  end(): void {
    this.move = "none";
    this.way = null;
  }

  /** One frame: `up` (-1 to 1) climbs, `aside` steps onto a landing. False once he stands on a floor again. */
  step(dt: number, up: number, aside: number, fast: boolean): boolean {
    if (this.move === "none") return false;
    if (this.move !== "hold") return this.stepAlong(dt);
    if (Math.abs(aside) > ASIDE && Math.abs(aside) > Math.abs(up) && this.landing() >= 0) {
      this.toLanding();
      return true;
    }
    const way = this.way!;
    const { at } = this;
    const before = at.feet;
    at.feet += Math.max(-1, Math.min(1, up)) * (fast ? CLIMB_FAST : CLIMB_SPEED) * dt;
    if (way.skip !== undefined) this.skipShaft(way.skip, before);
    if (at.feet <= way.foot + AT_FOOT && up < 0) {
      at.feet = way.foot;
      return false;
    }
    at.feet = Math.max(way.foot + AT_FOOT, at.feet);
    if (at.feet >= way.top - OFF_BELOW_TOP) this.toRoof(way);
    return true;
  }

  /** Nobody hangs in the dark between a top room's ceiling and the roof: he goes through it in one step. */
  private skipShaft(skip: { from: number; to: number }, before: number): void {
    const { at } = this;
    if (at.feet > skip.from && at.feet < skip.to) at.feet = before <= skip.from ? skip.to : skip.from;
  }

  private toRoof(way: WayUp): void {
    const { at } = this;
    const over = way.top + this.sill(way);
    at.feet = way.top - OFF_BELOW_TOP;
    this.points = this.next = 0;
    this.add(at.x + (way.topX - at.x) * 0.25, over, at.z + (way.topZ - at.z) * 0.25);
    this.add(at.x + (way.topX - at.x) * 0.8, over, at.z + (way.topZ - at.z) * 0.8);
    this.add(way.topX, way.top, way.topZ);
    this.move = "off";
  }

  /** How far (m) over the roof his feet pass on the way: a hatch has its curb. */
  private sill(way: WayUp): number {
    return way.kind === WAY.hatch ? ROOF_KIT.hatch.curb + ROOF_KIT.hatch.lid : 0;
  }

  private add(x: number, feet: number, z: number): void {
    const at = 3 * this.points++;
    this.path[at] = x;
    this.path[at + 1] = feet;
    this.path[at + 2] = z;
  }

  /** Along the points; past the last he holds the ladder, or stands. */
  private stepAlong(dt: number): boolean {
    const { at, path } = this;
    const turn = TURN_RATE * dt;
    at.yaw = wrapAngle(at.yaw + Math.max(-turn, Math.min(turn, wrapAngle(this.faces - at.yaw))));
    let left = STEP_SPEED * dt;
    while (this.next < this.points) {
      const to = 3 * this.next;
      const dx = path[to]! - at.x;
      const dy = path[to + 1]! - at.feet;
      const dz = path[to + 2]! - at.z;
      const gap = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const share = gap <= left ? 1 : left / gap;
      at.x += dx * share;
      at.feet += dy * share;
      at.z += dz * share;
      if (share < 1) return true;
      left -= gap;
      this.next++;
    }
    if (this.move === "off") return false;
    at.yaw = this.faces;
    this.move = "hold";
    return true;
  }
}
