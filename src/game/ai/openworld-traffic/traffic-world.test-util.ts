import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { fleetStyle } from "../../scenes/fleet.ts";
import { CABLE_ROW } from "../../kernel/constants.ts";
import type { DriveInput } from "../../vehicle/car-drive.ts";
import type { CarStyleId } from "../../vehicle/car-variants.ts";
import { blankAiCar, type AiCar } from "../derby-ai.ts";
import { OpenWorldTraffic } from "./openworld-traffic.ts";
import { ALL_RED_SECONDS, LEFT_GREEN_SECONDS, STORE_AT, THROUGH_GREEN_SECONDS, YELLOW_SECONDS } from "./traffic-constants.ts";
import type { ServiceDesk } from "./city-services.ts";
import type { TrafficPorts } from "./traffic-ports.ts";
import { PLACE_KIND, type Place } from "../../world/openworld/walk-graph.ts";
import type { CommuterFeed, PeopleField, WalkerField } from "./traffic-sight.ts";

/** A home whose door is at (x, z): all a test needs of a place. */
export function homeAt(x: number, z: number): Place {
  return { kind: PLACE_KIND.home, name: "Home", doorNode: 0, doorX: x, doorZ: z, yaw: 0, x, z, width: 5.6, depth: 15, storeys: 3, style: "rowbrick", sector: "" };
}

/** A commuter feed with room for `capacity` rows each, empty. */
export function emptyFeed(capacity: number): CommuterFeed {
  return {
    legs: { count: 0, resident: new Int32Array(capacity), fromPlace: new Int32Array(capacity), toPlace: new Int32Array(capacity), arriveSeconds: new Float64Array(capacity) },
    parked: { count: 0, resident: new Int32Array(capacity), place: new Int32Array(capacity) },
  };
}

/** A car with the figures of a sedan's drive, enough to run traffic against without the physics: forward thrust and drag that settle at a sedan's 55 m/s top, a brake, a turn that needs speed. */
const THRUST = 17.2;
const DRAG = THRUST / 55;
const BRAKE = 9;
const REVERSE = 11;
const TURN = 1.55;
export const STEP_SECONDS = 1 / 30;

/** One whole signal cycle (s): the four phases' greens, each with its yellow and all red. */
export const CYCLE_SECONDS = 2 * THROUGH_GREEN_SECONDS + 2 * LEFT_GREEN_SECONDS + 4 * (YELLOW_SECONDS + ALL_RED_SECONDS);

const UPRIGHT = Array.from({ length: 16 }, (_, index) => (index % 5 === 0 ? 1 : 0));

export const HOLD: DriveInput = { throttle: 0, steer: 0, brake: 1, ebrake: false, boost: false };

/** Sight when no field of view is known: no eye sees anything, and a player's car is near what lies within the radius of it. */
export class ProximitySight {
  readonly hideGrace: number = 0;
  /** Every claim and every release, as (first, count), in order. */
  readonly claims: { first: number; count: number }[] = [];
  readonly releases: { first: number; count: number }[] = [];
  private claimed = 0;
  private readonly ports: TrafficPorts;

  constructor(ports: TrafficPorts) {
    this.ports = ports;
  }

  claim(count: number): number {
    const first = this.claimed;
    this.claimed += count;
    this.claims.push({ first, count });
    return first;
  }

  observe(): boolean {
    return false;
  }

  unseenFor(): number {
    return Infinity;
  }

  reset(): void {}

  release(first: number, count: number): void {
    this.releases.push({ first, count });
  }

  near(x: number, z: number, radius: number): boolean {
    const cars = this.ports.cars();
    for (let id = 0; id < cars.length; id++) {
      if (!this.ports.seated(id)) continue;
      const car = cars[id]!;
      if (hypot2(car.group.position.x - x, car.group.position.z - z) < radius) return true;
    }
    return false;
  }
}

export class KinematicCar {
  readonly group = { visible: true, position: { x: 0, z: 0 }, matrixWorld: { elements: UPRIGHT } };
  readonly velocity = { x: 0, z: 0 };
  readonly driverOut = null;
  readonly deform = { drivetrainAlive: true };
  style: { id: CarStyleId } = { id: "sedan" };
  crashed = false;
  gridRev = 0;
  stored = false;
  /** Rolls backwards under a throttle below 0, as the field's cars do. Off for a driver's rows: this car pulls away so gently that `Backoff` takes it for stuck and backs it off, which the engine's never is. */
  reverses = false;
  yaw = 0;
  speed = 0;

  stand(x: number, z: number, yaw: number): void {
    this.group.position.x = x;
    this.group.position.z = z;
    this.yaw = yaw;
    this.speed = 0;
    this.velocity.x = 0;
    this.velocity.z = 0;
  }

  /** One step of `dt` s under `input`. */
  run(input: DriveInput, dt: number): void {
    const rolling = Math.max(-REVERSE, this.speed + (input.throttle * THRUST - this.speed * DRAG) * dt);
    this.speed = Math.sign(rolling) * Math.max(0, Math.abs(rolling) - input.brake * BRAKE * dt);
    const pace = Math.abs(this.speed);
    // The wheel turns the nose the same way whichever way the car rolls (`applyDrive`).
    this.yaw += input.steer * TURN * (0.35 + 0.65 * Math.min(1, pace / 8)) * Math.min(1, pace / 2) * dt;
    this.velocity.x = detSin(this.yaw) * this.speed;
    this.velocity.z = detCos(this.yaw) * this.speed;
    this.group.position.x += this.velocity.x * dt;
    this.group.position.z += this.velocity.z * dt;
  }

  /** The car as a driver reads it. */
  snapshot(id: number, into: AiCar = blankAiCar(id)): AiCar {
    into.id = id;
    into.x = this.group.position.x;
    into.z = this.group.position.z;
    into.yaw = this.yaw;
    into.vx = this.velocity.x;
    into.vz = this.velocity.z;
    return into;
  }
}

/** The engine as traffic sees it: a list of kinematic cars (car 0 is the local player's), the seats, and placing and putting away. */
export class FakeField {
  readonly cars: KinematicCar[] = [new KinematicCar()];
  /** The ids traffic had rebuilt as another body, in order. */
  readonly rebuilt: number[] = [];
  /** The cars whose lights are flashing, and the angle each car's driver's door was last set to. */
  readonly sirens = new Set<number>();
  readonly doors: number[] = [];
  /** The paint (sRGB; null: the car's own) each car was last stood in. */
  readonly colours: (number | null)[] = [];
  readonly seats = new Set<number>([0]);
  /** Another player is in the room. */
  guest = false;
  /** The cars a cable is on whose other end is nowhere in particular, and the cables between two cars. */
  readonly roped = new Set<number>();
  readonly ridden = new Set<number>();
  readonly kept = new Set<number>();
  /** Kerb cars that drove on as cars of the pool, "from as to". */
  readonly became: string[] = [];
  readonly ties: (readonly [number, number])[] = [];
  /** The cars that hang on such a cable, by id, and where each was tied (`tie`). */
  private readonly tiedAt = new Map<number, { x: number; z: number; yaw: number }>();
  /** A cable ties cars `a` and `b` where they stand: whoever drives one gets it no farther than the cable gives, back and forth. */
  tie(a: number, b: number): void {
    this.ties.push([a, b]);
    for (const id of [a, b]) this.tiedAt.set(id, { x: this.cars[id]!.group.position.x, z: this.cars[id]!.group.position.z, yaw: this.cars[id]!.yaw });
  }

  /** The cars on cables may be moved now, as one is that is towed. */
  letTiedGo(): void {
    this.tiedAt.clear();
  }

  holdTied(): void {
    for (const [id, at] of this.tiedAt) {
      const car = this.cars[id]!;
      const [sin, cos] = [detSin(at.yaw), detCos(at.yaw)];
      const along = (car.group.position.x - at.x) * sin + (car.group.position.z - at.z) * cos;
      const isTaut = Math.abs(along) > CABLE_GIVES_M;
      const speed = isTaut ? 0 : Math.max(-CABLE_GIVES_MPS, Math.min(CABLE_GIVES_MPS, car.speed));
      const held = isTaut ? Math.sign(along) * CABLE_GIVES_M : along;
      car.stand(at.x + held * sin, at.z + held * cos, at.yaw);
      car.speed = speed;
      car.velocity.x = speed * sin;
      car.velocity.z = speed * cos;
    }
  }

  readonly ports: TrafficPorts = {
    cars: () => this.cars,
    ensureCars: (count, bodyOf) => {
      while (this.cars.length < count) {
        const car = new KinematicCar();
        car.reverses = true;
        car.style = { id: bodyOf?.(this.cars.length) ?? fleetStyle(this.cars.length) };
        this.cars.push(car);
      }
    },
    setBody: (id, style) => {
      if (this.cars[id]!.style.id === style) return;
      this.cars[id]!.style = { id: style };
      this.rebuilt.push(id);
    },
    seated: (id) => this.seats.has(id),
    hasGuest: () => this.guest,
    ridden: (id) => this.ridden.has(id),
    kept: (id) => this.kept.has(id),
    carBecomes: (from, to) => {
      this.became.push(`${from} as ${to}`);
      if (this.ridden.delete(from)) this.ridden.add(to);
    },
    roped: (id) => this.roped.has(id) || this.ties.some((tie) => tie.includes(id)),
    cables: (out) => {
      let count = this.ties.length;
      // One whose other end is tied to nothing on wheels: a ring in the ground under it.
      for (const id of this.roped) {
        const { x, z } = this.cars[id]!.group.position;
        out.set([id, x, 0.5, z, -1, x, 0, z], count++ * CABLE_ROW);
      }
      for (let cable = 0; cable < this.ties.length; cable++) {
        for (let end = 0; end < 2; end++) {
          const id = this.ties[cable]![end]!;
          const { x, z } = this.cars[id]!.group.position;
          const row = cable * CABLE_ROW + 4 * end;
          out[row] = id;
          out[row + 1] = x;
          out[row + 2] = 0.5;
          out[row + 3] = z;
        }
      }
      return count;
    },
    place: (id, x, z, yaw, colour) => {
      this.colours[id] = colour;
      const car = this.cars[id]!;
      car.stored = false;
      car.group.visible = true;
      car.stand(x, z, yaw);
    },
    markPolice: () => {},
    groundAt: () => 0,
    sirens: (id, on) => {
      if (on) this.sirens.add(id);
      else this.sirens.delete(id);
    },
    openDoor: (id, radians) => {
      this.doors[id] = radians;
    },
    release: (id) => {
      this.cars[id]!.stored = false;
    },
    putAway: (id) => {
      const car = this.cars[id]!;
      car.stored = true;
      car.group.visible = false;
      car.stand(STORE_AT.x + id * STORE_AT.step, STORE_AT.z, 0);
    },
  };
}

/** The sizes a test names: patrol cars default to none. */
type TestSize = { movers: number; kerb: number; patrol?: number; ambulance?: number; service?: number };

export const SMALL_FLEET: TestSize = { movers: 6, kerb: 4 };

/** Traffic on a fake field with the sight field that knows only where the players are. */
export function makeTraffic(field: FakeField, size: TestSize = SMALL_FLEET, feed: CommuterFeed | null = null, places: readonly Place[] = [], desk: ServiceDesk | null = null): OpenWorldTraffic {
  return new OpenWorldTraffic(places, field.ports, new ProximitySight(field.ports), { ...size, patrol: size.patrol ?? 0, ambulance: size.ambulance ?? 0, service: size.service ?? 0 }, feed, desk);
}

/** People on the street at `x` and `z`, or bodies on foot, standing still; `shown` 0: none of the people there yet. */
export function peopleAt(x: Float32Array, z: Float32Array, shown: 0 | 1 = 1): PeopleField & WalkerField {
  return { count: x.length, x, z, velocityX: new Float32Array(x.length), velocityZ: new Float32Array(x.length), yaw: new Float32Array(x.length), speed: new Float32Array(x.length), shown: new Uint8Array(x.length).fill(shown) };
}

/** Half a car's length and width (m). */
const HALF_LONG = 2.3;
const HALF_WIDE = 0.95;

/** How far (m) the corners of a car at `a` are outside the body of the one at `b`: negative when one is in it. */
export function cornerGap(a: AiCar, b: AiCar): number {
  let least = Infinity;
  for (const [ahead, side] of [[HALF_LONG, HALF_WIDE], [HALF_LONG, -HALF_WIDE], [-HALF_LONG, HALF_WIDE], [-HALF_LONG, -HALF_WIDE]] as const) {
    const dx = a.x + ahead * Math.sin(a.yaw) + side * Math.cos(a.yaw) - b.x;
    const dz = a.z + ahead * Math.cos(a.yaw) - side * Math.sin(a.yaw) - b.z;
    const along = Math.abs(dx * Math.sin(b.yaw) + dz * Math.cos(b.yaw)) - HALF_LONG;
    const across = Math.abs(dx * Math.cos(b.yaw) - dz * Math.sin(b.yaw)) - HALF_WIDE;
    least = Math.min(least, Math.max(along, across));
  }
  return least;
}

/** The crowd clock a test runs traffic on. */
export class Clock {
  seconds = 0;
}

/** How far (m) a car tied to another gets from where it was tied, and how fast (m/s) on so short a way. */
const CABLE_GIVES_M = 0.8;
const CABLE_GIVES_MPS = 1.5;

/** One sim step as the engine runs it: the slice's start, every car's input and motion (a seated car takes `seatedInput`), then the step's bookkeeping. */
export function stepField(field: FakeField, traffic: OpenWorldTraffic, clock: Clock, seatedInput: DriveInput = HOLD): void {
  traffic.drive(field.cars);
  for (let id = 0; id < field.cars.length; id++) {
    const car = field.cars[id]!;
    if (car.stored) continue;
    car.run(field.seats.has(id) ? seatedInput : (traffic.inputOf(id, STEP_SECONDS) ?? HOLD), STEP_SECONDS);
  }
  field.holdTied();
  clock.seconds += STEP_SECONDS;
  traffic.step(clock.seconds, STEP_SECONDS);
}

export function runSeconds(field: FakeField, traffic: OpenWorldTraffic, clock: Clock, seconds: number, each?: () => void): void {
  for (let step = 0; step < seconds / STEP_SECONDS; step++) {
    stepField(field, traffic, clock);
    each?.();
  }
}
