import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { once } from "../../kernel/scalar.ts";
import { MAX_CARS } from "../../scenes/fleet.ts";
import { idleDrive, type DriveInput } from "../../vehicle/car-drive.ts";
import type { ClassStats } from "../../vehicle/vehicle-classes.ts";
import { LAYOUT, PARK_BLOCK } from "../../world/openworld/openworld-constants.ts";
import { openWorldLoop, type StreetLoop } from "../../world/openworld/openworld-course.ts";
import { mulberry32 } from "../../world/placements.ts";
import { openWorldGeometry } from "../../world/openworld/openworld-layout.ts";
import { activeGround } from "../../world/ground.ts";
import { blankProjection, projectPath, Track } from "../../world/track.ts";
import { AI_EVERY_SLICE } from "../constants.ts";
import { blankAiCar, type AiCar } from "../derby-ai.ts";
import { copyDrive, RaceBrain } from "../race-ai.ts";

/** She is on the course from this pace (m/s) on, while she points within this cosine of its line and is this far (m) inside its edge: slower or slantwise, still leaving a space, the brain makes for its line through whatever stands there. */
const ENTERS = { speed: 9, along: 0.95, inside: 1 } as const;
/** The course has lost her this far (m) past its edge, or after so long (s) under this pace (m/s). */
const LOST = { outside: 2, speed: 3, seconds: 1.2 } as const;
/** The brain's number for the car it drives. */
const HER = 0;
const OFF = -1;
/** She goes round the park for so many corners at the least and up to so many more, then round one of the blocks beside it and back: an outer street she passes only on one side of such a block. */
const CORNERS = { least: 2, more: 4 } as const;
/** She is on a straight while her car points within this (rad) of the way of a street. */
const STRAIGHT = 0.2;
const QUARTER_TURN = Math.PI / 2;
/** The park's loop is the first, each block's both ways round. */
const WAYS = 2;
/** The brain is told the streets are this much (m) narrower at either curb: right behind it stand the trees. */
const OFF_THE_CURB = 0.5;

/** The race courses she drives: round the park and round each of the four blocks beside it, every one the one way and the other. */
const courses = once((): readonly Track[] => {
  const geometry = openWorldGeometry(LAYOUT);
  const { streetX, streetZ } = geometry;
  const { column, row } = PARK_BLOCK;
  const round = (at: number, down: number): StreetLoop => ({ x0: streetX[at]!, z0: streetZ[down]!, x1: streetX[at + 1]!, z1: streetZ[down + 1]! });
  return [round(column, row), round(column, row - 1), round(column + 1, row), round(column, row + 1), round(column - 1, row)].flatMap((block) => {
    const street = openWorldLoop(geometry, block);
    const loop = { ...street, road: { ...street.road, width: geometry.carriageway - 2 * OFF_THE_CURB } };
    const [start, ...rest] = loop.nodes;
    return [new Track(loop), new Track({ ...loop, nodes: [start!, ...rest.reverse()] })];
  });
});

/** Whether car `self` points along a street, not across one. */
export function isAlongStreet(self: AiCar): boolean {
  return Math.abs(self.yaw - Math.round(self.yaw / QUARTER_TURN) * QUARTER_TURN) < STRAIGHT;
}

/**
 * One car at a time driven through the city's inner streets by the race's own brain, hard and out for blood: round the park, and off round a block beside it and back. The brain knows the cars by numbers of its own: hers, everyone else's, and from `guarded` on the police, whom it
 * runs from and does not mind hitting.
 */
export class CourseDriver {
  private readonly brains = courses().map((track) => new RaceBrain(track, 1));
  private readonly numbered: readonly AiCar[] = Array.from({ length: MAX_CARS }, (_, id) => blankAiCar(id));
  /** The first of `numbered`, as many as there are cars. */
  private readonly field: AiCar[] = [];
  private readonly number = new Int16Array(MAX_CARS);
  private readonly at = blankProjection();
  private readonly race = { next: 0, lap: 0 };
  private readonly held: DriveInput = idleDrive();
  private readonly policeFrom: number;
  private readonly policeEnd: number;
  private way = OFF;
  private cls: ClassStats | null = null;
  private slowFor = 0;
  /** The way of the street she is on, in quarter turns, and the corners left before she turns off onto another loop. */
  private quarter = 0;
  private corners = 0;
  private readonly dice = mulberry32(0x6e7a);

  /** The police cars are cars `policeFrom` up to `policeEnd`. */
  constructor(policeFrom: number, policeEnd: number) {
    this.policeFrom = policeFrom;
    this.policeEnd = policeEnd;
    for (const brain of this.brains) {
      brain.setDifficulty(HER, AI_EVERY_SLICE);
      brain.setAggression(HER, 1);
    }
  }

  /** The brain takes car `self` over with `meter` of its nitro left, if it is on the course and at speed. Not on ice, of which the race knows nothing: she runs along the streets. */
  enter(self: AiCar, cars: readonly AiCar[], cls: ClassStats, meter: number): boolean {
    if (hypot2(self.vx, self.vz) < ENTERS.speed || activeGround().slick < 1) return false;
    const way = this.courseAt(self, 0, courses().length);
    if (way === OFF) return false;
    this.slowFor = 0;
    this.take(way, self, cars.length, cls, meter);
    return true;
  }

  /** Of the courses `from` up to `to`, the first whose street car `self` is on, the way she points; `OFF` for none. */
  private courseAt(self: AiCar, from: number, to: number): number {
    const tracks = courses();
    for (let way = from; way < to; way++) {
      const { path } = tracks[way]!;
      const { k, lateral } = projectPath(path, self.x, self.z, -1, this.at);
      if (Math.abs(lateral) <= path.half[k]! - ENTERS.inside && path.tx[k]! * detSin(self.yaw) + path.tz[k]! * detCos(self.yaw) >= ENTERS.along) return way;
    }
    return OFF;
  }

  private take(way: number, self: AiCar, count: number, cls: ClassStats, meter: number): void {
    this.way = way;
    this.cls = cls;
    this.at.k = -1;
    this.quarter = Math.round(self.yaw / QUARTER_TURN);
    this.corners = way < WAYS ? CORNERS.least + Math.floor(this.dice() * CORNERS.more) : 1;
    const brain = this.brains[way]!;
    brain.reset();
    brain.setClass(HER, cls);
    brain.meter[HER] = meter;
    this.numberCars(self.id, count, brain);
  }

  /** Once she has come out of enough corners she goes on round the next block from the street they share: from the park one beside it, from there the park again. */
  private turnOff(self: AiCar, count: number): void {
    if (!isAlongStreet(self)) return;
    const quarter = Math.round(self.yaw / QUARTER_TURN);
    if (((quarter - this.quarter) & 3) !== 0) this.corners--;
    this.quarter = quarter;
    if (this.corners > 0) return;
    const next = this.way < WAYS ? this.courseAt(self, WAYS, courses().length) : this.courseAt(self, 0, WAYS);
    if (next !== OFF) this.take(next, self, count, this.cls!, this.meter);
  }

  private isPolice(id: number): boolean {
    return id >= this.policeFrom && id < this.policeEnd;
  }

  private numberCars(self: number, count: number, brain: RaceBrain): void {
    let next = HER + 1;
    for (let id = 0; id < count; id++) if (id !== self && !this.isPolice(id)) this.number[id] = next++;
    brain.guarded = next;
    for (let id = 0; id < count; id++) if (this.isPolice(id)) this.number[id] = next++;
    this.number[self] = HER;
    this.field.length = count;
    for (let id = 0; id < count; id++) this.field[id] = this.numbered[id]!;
  }

  leave(): void {
    this.way = OFF;
  }

  /** The nitro her run on the course has left her. */
  get meter(): number {
    return this.way === OFF ? 0 : this.brains[this.way]!.meter[HER]!;
  }

  /** One step of car `self` on the course; null once it is off it, or stands, or the road freezes. */
  drive(self: AiCar, cars: readonly AiCar[], dt: number): DriveInput | null {
    if (this.way === OFF || cars.length !== this.field.length || activeGround().slick < 1) return null;
    this.turnOff(self, cars.length);
    const { path } = courses()[this.way]!;
    projectPath(path, self.x, self.z, this.at.k, this.at);
    this.slowFor = hypot2(self.vx, self.vz) < LOST.speed ? this.slowFor + dt : 0;
    if (Math.abs(this.at.lateral) > path.half[this.at.k]! + LOST.outside || this.slowFor > LOST.seconds) return null;
    for (let id = 0; id < cars.length; id++) this.see(cars[id]!, this.field[this.number[id]!]!);
    const brain = this.brains[this.way]!;
    const her = this.field[HER]!;
    copyDrive(brain.think(her, this.field, this.race, dt), this.held);
    return brain.guard(her, this.field, this.held, dt);
  }

  private see(car: AiCar, as: AiCar): void {
    as.x = car.x;
    as.y = car.y;
    as.z = car.z;
    as.yaw = car.yaw;
    as.vx = car.vx;
    as.vz = car.vz;
    as.alive = car.alive;
    as.crashed = car.crashed;
  }
}
