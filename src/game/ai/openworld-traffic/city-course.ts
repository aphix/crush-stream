import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { once } from "../../kernel/scalar.ts";
import { MAX_CARS } from "../../scenes/fleet.ts";
import { idleDrive, type DriveInput } from "../../vehicle/car-drive.ts";
import type { ClassStats } from "../../vehicle/vehicle-classes.ts";
import { LAYOUT } from "../../world/openworld/openworld-constants.ts";
import { openWorldLoop } from "../../world/openworld/openworld-course.ts";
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

/** The city's race course, one way round and the other. */
const courses = once((): readonly [Track, Track] => {
  const loop = openWorldLoop(openWorldGeometry(LAYOUT));
  const [start, ...rest] = loop.nodes;
  return [new Track(loop), new Track({ ...loop, nodes: [start!, ...rest.reverse()] })];
});

/**
 * One car at a time driven round the city's course by the race's own brain, hard and out for blood. The brain knows the cars by numbers of its own: hers, everyone else's, and from `guarded` on the police, whom it
 * runs from and does not mind hitting.
 */
export class CourseDriver {
  private readonly brains = courses().map((track) => new RaceBrain(track, 1));
  private readonly field: AiCar[] = [];
  private readonly number = new Int16Array(MAX_CARS);
  private readonly at = blankProjection();
  private readonly race = { next: 0, lap: 0 };
  private readonly held: DriveInput = idleDrive();
  private readonly policeFrom: number;
  private readonly policeEnd: number;
  private way = OFF;
  private slowFor = 0;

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
    const { path } = courses()[0];
    const { k, lateral } = projectPath(path, self.x, self.z, -1, this.at);
    const along = path.tx[k]! * detSin(self.yaw) + path.tz[k]! * detCos(self.yaw);
    if (Math.abs(lateral) > path.half[k]! - ENTERS.inside || Math.abs(along) < ENTERS.along) return false;
    this.way = along > 0 ? 0 : 1;
    this.slowFor = 0;
    this.at.k = -1;
    const brain = this.brains[this.way]!;
    brain.reset();
    brain.setClass(HER, cls);
    brain.meter[HER] = meter;
    this.numberCars(self.id, cars.length, brain);
    return true;
  }

  private numberCars(self: number, count: number, brain: RaceBrain): void {
    let next = HER + 1;
    const isPolice = (id: number): boolean => id >= this.policeFrom && id < this.policeEnd;
    for (let id = 0; id < count; id++) if (id !== self && !isPolice(id)) this.number[id] = next++;
    brain.guarded = next;
    for (let id = 0; id < count; id++) if (isPolice(id)) this.number[id] = next++;
    this.number[self] = HER;
    while (this.field.length < count) this.field.push(blankAiCar(this.field.length));
    this.field.length = count;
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
