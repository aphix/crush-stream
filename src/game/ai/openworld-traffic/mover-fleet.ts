import { detSin, hypot2 } from "../../kernel/physics-core.js";
import { hash01 } from "../../kernel/scalar.ts";
import type { DriveInput } from "../../vehicle/car-drive.ts";
import type { AiCar } from "../derby-ai.ts";
import type { CarStyleId } from "../../vehicle/car-variants.ts";
import { laneOfSpot } from "../../world/openworld/openworld-parking.ts";
import { HEADING_DX, HEADING_DZ } from "../../world/openworld/openworld-roads.ts";
import { FLIPPED_UP_Y } from "../../vehicle/constants.ts";
import { carClass, classStats, stepGridRev, type ClassStats } from "../../vehicle/vehicle-classes.ts";
import { BOOKKEEPING_SECONDS, COMMUTER_HOLD_SECONDS, DWELL_SECONDS, FOLLOW_GAP, FORGOTTEN_SECONDS, FREE_SELF_SECONDS, KERB_BESIDE, KERB_KEEP, MANNER, MIN_TRIP_METRES, OFF_SPACE_M, PARK_LOOK, PATH_REACH, PRIME_PASSES, PULL_OUT_GAP, SHUT_SHORT_OF, SIGHT_RADIUS, SPAWN_CLEAR, STANDING_SPEED, STUCK_SECONDS, TOW_SECONDS, TRAFFIC_SEED, TRIP_PACE, TRIP_SPARE_SECONDS } from "./traffic-constants.ts";
import { AMBULANCE_COLOUR } from "./traffic-constants.ts";
import { FLEE_FAR_METRES, FLEE_NOTICE_METRES, FLEE_REPLAN_METRES } from "./traffic-constants.ts";
import { GetawayDriver, SHOVE } from "./getaway-driver.ts";
import { WAY_OUT } from "./pull-out.ts";
import { ShotWheels, WHEEL } from "./shot-wheel.ts";
import { TrafficDriver } from "./traffic-driver.ts";
import { residentBody, residentColour } from "./traffic-look.ts";
import { carBehind, CARLESS, heldByHuman, spotBlocked, spotUnseen, STANDING, type TrafficCar, type TrafficContext, type TrafficPorts } from "./traffic-ports.ts";
import { haltOnRoute, RoutePlanner, TripRoute } from "./trip-route.ts";

const _halt = { arc: 0, gap: 0 };

/** A car taking a trip other than the ambient traffic's: its own driver may replace traffic's. */
type CarDriver = (self: AiCar, cars: readonly AiCar[], dt: number) => DriveInput;

/** What an owner holds of a car it leased from traffic (`MoverFleet.spawn`). */
export class DrivenCar {
  readonly index: number;
  /** Set to drive the car yourself (applied through the AI wheel); null hands it back to traffic's driver. */
  driver: CarDriver | null = null;
  /** Its siren is on: it leaves a kerb without waiting for a gap. */
  onCall = false;
  /** The car has come to the space it was sent to and stands in it. */
  arrived = false;
  /** The tow truck, whose own cable is no reason to be cleared; and the car it is after, -1 for none: a street that one shuts is where it goes. */
  tows = false;
  fetches = -1;
  /** The car is not (or no longer) the owner's: not leased yet, towed, or a peer took its id. */
  lost = true;
  private readonly ports: TrafficPorts;

  constructor(index: number, ports: TrafficPorts) {
    this.index = index;
    this.ports = ports;
  }

  get car(): TrafficCar {
    return this.ports.cars()[this.index]!;
  }
}

const MOVER = { free: 0, parked: 1, driving: 2 } as const;
/** What a slot is leased as: ambient traffic and residents' cars (any slot but the last few), an ambulance, a patrol cruiser, or a service of the city's (the bus, the rubbish truck). */
export const LEASE = { ambient: 0, ambulance: 1, patrol: 2, service: 3 } as const;
type LeaseKind = (typeof LEASE)[keyof typeof LEASE];
/** `retired`: its owner is done with it while somebody could see it go, and it drives off to be put away elsewhere. */
const ROLE = { ambient: 0, commuter: 1, leased: 2, retired: 3 } as const;
/** A car on a trip that is no farther (m) than this from where it came to stand has not got on, however it shuffles. */
const SAME_PLACE_M = 3;
/** No paint of its own choosing: the car stands as the fleet painted it. */
const NO_COLOUR = -1;
/** No resident: the car is nobody's. */
const NO_RESIDENT = -1;
/** A car that waits before its space stands this far (m of its way) short of its middle, in its lane yet, and brakes over this many metres for each (m/s)² it goes. */
const STOP_SHORT_M = 8.5;
const METRES_PER_SPEED2 = 0.1;
/** Spaces tried when picking where a car goes: the whole list, from a seeded start. */
const SEED_STEP = 97;
/** What nearly every trip needs (s) for `metres` of way. */
function tripSeconds(metres: number): number {
  return TRIP_SPARE_SECONDS + metres / TRIP_PACE;
}

/** A driver who stops and waits. */
const FOOT_DOWN: DriveInput = { throttle: 0, steer: 0, brake: 1, ebrake: false, boost: false };
/** Two at one wheel: it is thrown this far from side to side, this often (rad/s), at this share of the throttle. Tuned by feel. */
const FOUGHT_STEER = 0.45;
const FOUGHT_RATE = 7;
const FOUGHT_GAS = 0.35;
/** Which driver with no name is a hothead: drawn per car. */
const TEMPER_SEED = 0x7e3a;
/** Whoever drives off in a car that is not hers minds no light for so long (s), or until the police are off her: as long as they go after a driver. */
const STOLEN_BOLTS_SECONDS = 180;
/** Once the police have lost her she drives on like that for this long (s), so as to be well away before she waits at a light like anyone. */
const GETS_CLEAR_SECONDS = 20;
/** A car this fast (m/s) and going away does not hold up a pull-out once it is `FOLLOW_GAP` off; a slower one beside the space may stand there. */
const MOVING_SPEED = 1;

export function isWreck(car: TrafficCar): boolean {
  return car.driverOut !== null || !car.deform.drivetrainAlive || car.group.matrixWorld.elements[5]! < FLIPPED_UP_Y;
}

/**
 * The cars that drive the streets: a pool of real cars past the seated ones, each parked in a space or on a trip to one. Ambient cars wait out a seeded dwell, pull out, drive to a free space
 * and park; leased cars (a resident's commute, a patrol) take a trip they are told. State is per slot; the bookkeeping pass runs `BOOKKEEPING_SECONDS` apart, the driving every sim step.
 */
export class MoverFleet {
  readonly first: number;
  readonly size: number;
  /** The last `patrol` slots are police cruisers, the `ambulance` before them ambulances and the `service` before those the city's: each leased only as what it is. */
  readonly patrol: number;
  readonly ambulance: number;
  readonly service: number;
  readonly handles: DrivenCar[];
  /** How hot-headed a resident is, 0 to 1; null: nobody knows them. */
  temperOf: ((resident: number) => number) | null = null;
  /** The longest time (s) anybody of the city has for a drive about town now; null: nobody of the city drives. */
  spareTime: (() => number) | null = null;
  /** The resident whose car stops short of the space it goes to and waits there, -1: nobody's. */
  haltsFor = NO_RESIDENT;
  /** `spareTime` in this pass, asked once: -1 until a car wants to know, 0 once one has set out, for who drives it is known only after the pass. */
  private spare = -1;
  private readonly context: TrafficContext;
  private readonly planner: RoutePlanner;
  private readonly driver: TrafficDriver;
  private readonly routes: TripRoute[];
  /** The route a re-plan is written into; it trades places with the car's on success, so a failed one leaves the car's route as it was. */
  private spareRoute = new TripRoute();
  private readonly classes: ClassStats[];
  private readonly state: Uint8Array;
  private readonly role: Uint8Array;
  private readonly urgent: Uint8Array;
  /** The space the car stands in while parked, or goes to while driving. */
  private readonly spot: Int32Array;
  private readonly resident: Int32Array;
  private readonly readyAt: Float64Array;
  /** The crowd second a leased car's rider is due at his destination (Infinity: none): a car still on the road then, that no one sees, stands in its space. */
  private readonly dueAt: Float64Array;
  /** The space a car told to leave still stands in and holds while it waits for a gap (`wayClear`), -1 when it waits for none; and the crowd second it was told. */
  private readonly leaves: Int32Array;
  private readonly waitsFrom: Float64Array;
  /** The engine id of the patrol car chasing a slot's car (-1: none), and whether the car has noticed it and runs. */
  private readonly chaser: Int16Array;
  private readonly fleeing: Uint8Array;
  /** Who has the wheel of a slot's car once its driver has been shot at. */
  private readonly wheels: ShotWheels;
  /** The paint a slot's car stands in (sRGB, `NO_COLOUR`: its own): a resident's car wears his. */
  private readonly colour: Int32Array;
  private readonly wreckedFor: Float64Array;
  /** Per slot, how long (s) the hook has had its car; kept once the cable is off for as long as the car is where it was dragged to. */
  private readonly hookedFor: Float64Array;
  /** Per slot, 1 when the car left standing on the hook (`leave`) had nobody in it. */
  private readonly leftEmpty: Uint8Array;
  /** Per slot, whose car was left in the road by whoever drove it (`abandon`), -1 for any other. */
  private readonly leftOwner: Int32Array;
  /** Per slot, the crowd second its car was left standing as nobody's (`leave`). */
  private readonly leftAt: Float64Array;
  /** Per slot, where its car on a trip came to stand: `stillFor` counts from there. */
  private readonly stoodX: Float64Array;
  private readonly stoodZ: Float64Array;
  /** Per slot, 1 for a car somebody on the run drove off in, until it is put away or a player has it, and whose it was (-1: nobody's). */
  private readonly stolen: Uint8Array;
  private readonly stolenFrom: Int32Array;
  private readonly getaway: GetawayDriver;
  /** Per slot, the second until which its car stays where it stands: somebody is about to get in (`keep`). */
  private readonly keptUntil: Float64Array;
  /** Per slot, how its driver drives (`MANNER`) and until which second. */
  private readonly manner: Uint8Array;
  private readonly mannerUntil: Float64Array;
  private readonly stillFor: Float64Array;
  private readonly trips: Uint32Array;
  private seconds = 0;
  private sinceBookkeeping = 0;
  private spawnedThisPass = false;
  private passes = 0;

  constructor(context: TrafficContext, first: number, size: number, patrol: number, ambulance: number, service: number, driver: TrafficDriver) {
    this.context = context;
    this.first = first;
    this.size = size;
    this.patrol = patrol;
    this.ambulance = ambulance;
    this.service = service;
    this.driver = driver;
    this.planner = new RoutePlanner(context.network, context.spots, context);
    this.handles = Array.from({ length: size }, (_, slot) => new DrivenCar(first + slot, context.ports));
    this.routes = Array.from({ length: size }, () => new TripRoute());
    this.classes = Array.from({ length: size }, () => classStats("sedan"));
    this.state = new Uint8Array(size);
    this.role = new Uint8Array(size);
    this.urgent = new Uint8Array(size);
    this.spot = new Int32Array(size).fill(-1);
    this.resident = new Int32Array(size).fill(NO_RESIDENT);
    this.readyAt = new Float64Array(size);
    this.dueAt = new Float64Array(size).fill(Infinity);
    this.leaves = new Int32Array(size).fill(-1);
    this.waitsFrom = new Float64Array(size);
    this.chaser = new Int16Array(size).fill(-1);
    this.fleeing = new Uint8Array(size);
    this.wheels = new ShotWheels(size);
    this.colour = new Int32Array(size).fill(NO_COLOUR);
    this.wreckedFor = new Float64Array(size);
    this.hookedFor = new Float64Array(size);
    this.leftEmpty = new Uint8Array(size);
    this.leftOwner = new Int32Array(size).fill(NO_RESIDENT);
    this.leftAt = new Float64Array(size);
    this.stoodX = new Float64Array(size);
    this.stoodZ = new Float64Array(size);
    this.stolen = new Uint8Array(size);
    this.stolenFrom = new Int32Array(size).fill(NO_RESIDENT);
    this.getaway = new GetawayDriver(size, driver, context.network, first + size - patrol, first + size);
    this.keptUntil = new Float64Array(size);
    this.manner = new Uint8Array(size);
    this.mannerUntil = new Float64Array(size);
    this.stillFor = new Float64Array(size);
    this.trips = new Uint32Array(size);
  }

  /** Cars on a trip now. */
  drivingCount(): number {
    let count = 0;
    for (let slot = 0; slot < this.size; slot++) if (this.state[slot] === MOVER.driving) count++;
    return count;
  }

  /** The lease handle of car `id` when it is one of the fleet's and on a trip, else null. */
  handleAt(id: number): DrivenCar | null {
    const slot = id - this.first;
    return slot >= 0 && slot < this.size && this.state[slot] === MOVER.driving ? this.handles[slot]! : null;
  }

  /** The resident at the wheel of car `id`, -1 when it is not one of the fleet's, stands put away, or is no resident's. */
  residentAt(id: number): number {
    const slot = id - this.first;
    return slot >= 0 && slot < this.size && this.state[slot] !== MOVER.free ? this.resident[slot]! : NO_RESIDENT;
  }

  /** Whether a resident's leased car is on a trip right now. */
  hasTripFor(resident: number): boolean {
    for (let slot = 0; slot < this.size; slot++) if (this.state[slot] === MOVER.driving && this.resident[slot] === resident) return true;
    return false;
  }

  /** Every ordinary car is put away at once, seen or not, but the hook's, a human's and one a patrol car is after, and the pool fills the streets as it does when the city opens (`OpenWorldTraffic.clockJumped`). */
  clearStreets(): void {
    for (let slot = 0; slot < this.size; slot++) {
      if (this.state[slot] === MOVER.free || this.kindOf(slot) !== LEASE.ambient || this.chaser[slot]! >= 0 || this.hookedFor[slot]! > 0 || this.context.ports.roped(this.first + slot) || heldByHuman(this.context, this.first + slot)) continue;
      this.tow(slot);
    }
    this.passes = 0;
  }

  /** One sim step at crowd time `seconds`: the bookkeeping pass when it is due. */
  step(seconds: number, dt: number): void {
    this.seconds = seconds;
    this.driver.cables.read(this.context.ports, seconds, this.driver.pass);
    this.sinceBookkeeping += dt;
    if (this.sinceBookkeeping < BOOKKEEPING_SECONDS) return;
    const passDt = this.sinceBookkeeping;
    this.sinceBookkeeping = 0;
    this.passes++;
    this.spawnedThisPass = false;
    this.spare = -1;
    for (let slot = 0; slot < this.size; slot++) {
      this.tend(slot, passDt);
      const id = this.first + slot;
      if (this.state[slot] !== MOVER.free && !heldByHuman(this.context, id) && !isWreck(this.context.ports.cars()[id]!)) this.driver.horns.inHand(id, seconds);
    }
  }

  /** What car `id` does for `dt` s when it is one of the fleet's on a trip; null leaves it to the engine's default (parked cars, and one waiting to pull out, stand on their brakes). */
  inputOf(id: number, dt: number): DriveInput | null {
    const slot = id - this.first;
    if (slot < 0 || slot >= this.size || this.state[slot] !== MOVER.driving || heldByHuman(this.context, id)) return null;
    const manner = this.seconds < this.mannerUntil[slot]! ? this.manner[slot]! : MANNER.usual;
    if (this.stolen[slot] === 1) this.easeRevs(slot, manner, dt);
    // One shot at the wheel has no foot to put down.
    if (manner === MANNER.stands && !this.wheels.isAdrift(slot)) return FOOT_DOWN;
    const snaps = this.context.snaps;
    const handle = this.handles[slot]!;
    const scared = this.wheels.mode[slot] === WHEEL.flee;
    const getsAway = this.getsAway(slot);
    if (getsAway) {
      const own = this.ownWay(slot, dt);
      if (own !== null) return own;
    }
    const pushes = handle.onCall || scared;
    if (this.leaves[slot]! >= 0) {
      if (this.wheels.holds(slot)) return null;
      const { network, spots } = this.context;
      const space = this.leaves[slot]!;
      const yaw = spots.yaw[space]!;
      const { exit } = this.driver;
      const way = exit.look(snaps[id]!, yaw, snaps, this.seconds);
      if (way === WAY_OUT.back) return this.driver.rollBack(snaps[id]!, yaw, this.classes[slot]!);
      if (!pushes && (way === WAY_OUT.boxed || !this.wayClear(slot))) return null;
      this.quitSpace(slot);
      if (way !== WAY_OUT.free) exit.begin(id, spots.x[space]!, spots.z[space]!, yaw, network.parkingOffset - network.laneOffset);
    }
    if (this.wheels.isAdrift(slot)) return this.wheels.adrift(slot, dt);
    const swing = this.driver.exit.isSwinging(id) ? this.driver.swingOut(snaps[id]!, this.classes[slot]!, snaps, pushes) : null;
    if (swing !== null && getsAway) return this.getaway.dash(slot, snaps[id]!, snaps, swing, dt);
    if (swing !== null) return this.wheels.mode[slot] === WHEEL.stop ? this.wheels.braked(swing) : swing;
    if (!getsAway && this.stopsShort(slot)) {
      this.driver.back.forget(id);
      return FOOT_DOWN;
    }
    const from = scared ? this.wheels.from[slot]! : this.fleeing[slot] === 1 ? snaps[this.chaser[slot]!]! : null;
    // A car somebody else drives does not wait in traffic: what it stood for him counts for no turning back later.
    if (handle.driver !== null) this.driver.back.forget(id);
    const { order } = this.driver;
    if (this.urgent[slot] === 1) order.ask(snaps[id]!, handle.driver !== null ? null : this.routes[slot]!, handle.onCall, snaps, this.seconds, dt);
    // Whoever hunts is not asked while he stands and waits: giving gas and getting nowhere, he would take himself for wedged and shoot backwards (`Backoff`).
    if (handle.driver !== null && this.urgent[slot] === 1 && order.isHeld(snaps[id]!)) return FOOT_DOWN;
    const goesRound = getsAway && this.flees(slot);
    this.driver.goesRound[id] = goesRound ? 1 : 0;
    const input = handle.driver !== null ? handle.driver(snaps[id]!, snaps, dt) : this.driver.think(snaps[id]!, this.routes[slot]!, this.classes[slot]!, snaps, this.seconds, dt, this.urgent[slot] === 1 || manner === MANNER.bolts, from);
    if (handle.driver !== null && this.urgent[slot] === 1) order.brake(snaps[id]!, input);
    if (this.wheels.mode[slot] === WHEEL.stop) return this.wheels.braked(input);
    if (manner === MANNER.fought) {
      input.steer = Math.max(-1, Math.min(1, input.steer + FOUGHT_STEER * detSin(FOUGHT_RATE * this.seconds)));
      input.throttle *= FOUGHT_GAS;
    }
    if (goesRound) this.getaway.passPeople(snaps[id]!, snaps, this.classes[slot]!, input);
    return getsAway ? this.getaway.dash(slot, snaps[id]!, snaps, input, dt) : input;
  }

  /** Whether whoever drove off in slot `slot`'s car has its wheel: nobody has shot her off it, and the police do not have her pull over. */
  private getsAway(slot: number): boolean {
    return this.stolen[slot] === 1 && this.wheels.mode[slot] === WHEEL.his && this.handles[slot]!.driver === null;
  }

  /** Whether she drives for dear life: a police car is after her, or she has only just got away. */
  private flees(slot: number): boolean {
    return this.chaser[slot]! >= 0 || this.seconds < this.mannerUntil[slot]!;
  }

  /** The engine of slot `slot`'s stolen car screams while she revs it up, and no longer once somebody has her foot off it. */
  private easeRevs(slot: number, manner: number, dt: number): void {
    const { ports, snaps } = this.context;
    const id = this.first + slot;
    const car = ports.cars()[id]!;
    const revs = snaps[id]!.alive && manner !== MANNER.stands && this.getsAway(slot) && this.getaway.isRevving(slot, this.seconds);
    car.gridRev = stepGridRev(car.gridRev, revs ? 1 : 0, dt);
  }

  /** What she does in her getaway car by no route (`GetawayDriver`); null: she follows hers. */
  private ownWay(slot: number, dt: number): DriveInput | null {
    const { snaps } = this.context;
    const id = this.first + slot;
    if (this.getaway.isRevving(slot, this.seconds) || !snaps[id]!.alive) return FOOT_DOWN;
    // With nobody after her any more she waits in traffic like anyone, but not where no way begins.
    const isPressed = this.chaser[slot]! >= 0 || this.getaway.isLost(slot);
    const patience = isPressed ? SHOVE.chased : this.flees(slot) ? SHOVE.free : Infinity;
    const own = this.getaway.drive(slot, snaps[id]!, snaps, this.classes[slot]!, patience, this.seconds, dt);
    if (own !== null) this.quitSpace(slot);
    return own === null && this.getaway.isLost(slot) ? FOOT_DOWN : own;
  }

  /** How the driver of car `id` drives (`MANNER`) for the next `seconds`; nothing for a car that is none of this fleet's. */
  behave(id: number, manner: number, seconds: number): void {
    const slot = id - this.first;
    if (slot < 0 || slot >= this.size) return;
    this.manner[slot] = manner;
    this.mannerUntil[slot] = this.seconds + seconds;
  }

  /** Has car `id` driven as `wheel` (`WHEEL`) says after a shot from (x, z), until it is told otherwise; false when it is not on a trip. */
  takeWheel(id: number, wheel: number, x: number, z: number): boolean {
    const slot = id - this.first;
    if (slot < 0 || slot >= this.size || this.state[slot] !== MOVER.driving) return false;
    const was = this.wheels.mode[slot];
    this.wheels.take(slot, wheel, x, z, this.seconds);
    if (wheel === WHEEL.flee && was !== wheel) this.planRun(slot, this.context.snaps[id]!, this.wheels.from[slot]!);
    return true;
  }

  /**
   * Patrol car `chaserId` is after traffic car `carId`: once it is within `FLEE_NOTICE_METRES` the car runs as a racer evades one (`TrafficDriver.think`'s `chaser`) along the streets to a far space, and on to another when
   * that is near, until `endEvade`. False for a car that is not traffic's, is not on a trip, is leased as a patrol or ambulance, or has a human at the wheel.
   */
  evade(carId: number, chaserId: number): boolean {
    const slot = carId - this.first;
    if (slot < 0 || slot >= this.size || this.state[slot] !== MOVER.driving || this.kindOf(slot) !== LEASE.ambient || heldByHuman(this.context, carId)) return false;
    if (this.stolen[slot] === 1 && this.chaser[slot]! < 0) this.behave(carId, MANNER.bolts, STOLEN_BOLTS_SECONDS);
    this.chaser[slot] = chaserId;
    this.driver.onTheRun[carId] = 1;
    return true;
  }

  /** The chase of car `carId` is over: it drives as traffic again (on the route it has, which ends in a space); somebody who got away in it a little later. */
  endEvade(carId: number): void {
    const slot = carId - this.first;
    if (slot < 0 || slot >= this.size) return;
    this.chaser[slot] = -1;
    this.fleeing[slot] = 0;
    if (this.stolen[slot] === 1) this.behave(carId, MANNER.bolts, GETS_CLEAR_SECONDS);
    else this.driver.onTheRun[carId] = 0;
  }

  /** Whether car `carId` runs from a chaser now. */
  isFleeing(carId: number): boolean {
    const slot = carId - this.first;
    return slot >= 0 && slot < this.size && this.fleeing[slot] === 1;
  }

  /** The chased car's bookkeeping: it starts running when the chaser comes within `FLEE_NOTICE_METRES`, and plans a new run when little of the last is left. */
  private tendChased(slot: number): void {
    const { snaps } = this.context;
    const me = snaps[this.first + slot]!;
    const them = snaps[this.chaser[slot]!]!;
    if (this.fleeing[slot] === 0) {
      if (hypot2(them.x - me.x, them.z - me.z) > FLEE_NOTICE_METRES) return;
      this.fleeing[slot] = 1;
      this.planRun(slot, me, them);
    } else if (this.driver.remaining(this.first + slot, this.routes[slot]!) < FLEE_REPLAN_METRES) this.planRun(slot, me, them);
  }

  /** Sends the car on to the free space farthest from the chaser that is at least `FLEE_FAR_METRES` from the car; the trip it had is kept when there is none or no way. */
  private planRun(slot: number, me: AiCar, them: AiCar): void {
    const best = this.farSpace(me.x, me.z, them.x, them.z);
    if (best >= 0) this.rerouteFrom(slot, best);
  }

  /** The free space off the outer streets (`anywhere`: on any) farthest from (themX, themZ) that is at least `FLEE_FAR_METRES` from (x, z), -1 with none. */
  private farSpace(x: number, z: number, themX: number, themZ: number, anywhere = false): number {
    const { spots, taken } = this.context;
    const { outer } = this.planner;
    let best = -1;
    let bestAway = 0;
    for (let spot = 0; spot < spots.count; spot++) {
      if (spots.stays[spot] === 1 || taken[spot] === 1 || (!anywhere && outer[laneOfSpot(spots, spot)] === 1) || hypot2(spots.x[spot]! - x, spots.z[spot]! - z) < FLEE_FAR_METRES) continue;
      const away = hypot2(spots.x[spot]! - themX, spots.z[spot]! - themZ);
      if (away <= bestAway) continue;
      best = spot;
      bestAway = away;
    }
    return best;
  }

  /** Plans the driving car's trip afresh from where it is to space `toSpot` and takes it over (`straightOn`: over the next junction without a turn); false (the trip kept) when there is no way. */
  private rerouteFrom(slot: number, toSpot: number, straightOn = false): boolean {
    const snap = this.context.snaps[this.first + slot]!;
    this.keepOutOfShut(slot);
    if (!this.planner.planFrom(this.spareRoute, snap.x, snap.z, snap.yaw, toSpot, straightOn)) return false;
    const old = this.routes[slot]!;
    this.routes[slot] = this.spareRoute;
    this.spareRoute = old;
    this.driver.newRoute(this.first + slot);
    this.makeFor(slot, toSpot);
    return true;
  }

  /** The car on a trip is on its way to space `toSpot` now, not to the one it had. */
  private makeFor(slot: number, toSpot: number): void {
    const { taken } = this.context;
    taken[this.spot[slot]!] = 0;
    taken[toSpot] = 1;
    this.spot[slot] = toSpot;
    this.handles[slot]!.arrived = false;
  }

  /** As `rerouteFrom`, and where no route begins, for the car stands across the street, its driver first turns it along that (`TurnBack.straighten`). */
  private findWay(slot: number, toSpot: number): boolean {
    if (this.rerouteFrom(slot, toSpot)) return true;
    const snap = this.context.snaps[this.first + slot]!;
    if (this.handles[slot]!.driver !== null || hypot2(snap.vx, snap.vz) >= STANDING_SPEED || !this.driver.back.straighten(snap, this.seconds)) return false;
    this.makeFor(slot, toSpot);
    return true;
  }

  /** The parked car, pushed out of its space, sets off from where it stands for space `toSpot`; false (it stays) when there is no way. */
  private goFromHere(slot: number, toSpot: number): boolean {
    const { standing } = this.context;
    const from = this.spot[slot]!;
    this.driver.forget(this.first + slot);
    if (!this.findWay(slot, toSpot)) return false;
    if (standing[from] === STANDING.mover) standing[from] = STANDING.none;
    this.stillFor[slot] = 0;
    this.beginTrip(slot);
    return true;
  }

  /** Pool car `id` stays where it stands for `seconds` more, a driver in it with his foot down. */
  keep(id: number, seconds: number): void {
    const slot = id - this.first;
    if (slot < 0 || slot >= this.size) return;
    this.keptUntil[slot] = this.seconds + seconds;
    if (this.state[slot] === MOVER.driving) this.behave(id, MANNER.stands, seconds);
  }

  /** Whether somebody on the run drove off in pool car `id`, at its wheel still or not. */
  isStolen(id: number): boolean {
    const slot = id - this.first;
    return slot >= 0 && slot < this.size && this.stolen[slot] === 1;
  }

  /** Whose car `id` is that somebody on the run drove off in, -1 for nobody's. */
  stolenOwner(id: number): number {
    return this.isStolen(id) ? this.stolenFrom[id - this.first]! : NO_RESIDENT;
  }

  /** Whether a car somebody on the run drove off in goes no farther with her in it: it has come to a space, or she is boxed in for good. */
  isStolenParked(id: number): boolean {
    return this.isStolen(id) && (this.state[id - this.first] === MOVER.parked || this.getaway.hasGivenUp(id - this.first));
  }

  /**
   * Resident `thief` drives off in car `id` of body `body` that stands in space `spot`, `owner`'s and in his paint: the pool's own, else one that takes over from the kerb car as it stands. Its id, -1 when none is free or there is
   * no way.
   */
  stealParked(id: number, spot: number, thief: number, owner: number, body: CarStyleId): number {
    const parked = this.parkedIn(spot);
    const slot = parked >= 0 ? parked - this.first : this.standIn(body);
    if (slot < 0 || this.kindOf(slot) !== LEASE.ambient || this.context.ports.cars()[this.first + slot]!.style.id !== body) return -1;
    const { spots } = this.context;
    const to = this.farSpace(spots.x[spot]!, spots.z[spot]!, spots.x[spot]!, spots.z[spot]!);
    this.keepOutOfShut(slot, true);
    if (to < 0 || !this.planner.plan(this.routes[slot]!, spot, to)) return -1;
    if (parked < 0) this.standAt(slot, spot, owner === NO_RESIDENT ? NO_COLOUR : residentColour(owner), this.context.snaps[id]!);
    this.takeOff(slot, thief, owner);
    this.launch(slot, to);
    return this.first + slot;
  }

  /** The slot a stolen kerb car of body `body` goes on as, -1 for none: a free one, else one nobody sees, parked before one that drives about town. */
  standIn(body: CarStyleId): number {
    const { ports } = this.context;
    let parked = -1;
    let about = -1;
    for (let slot = 0; slot < this.size; slot++) {
      const id = this.first + slot;
      if (this.kindOf(slot) !== LEASE.ambient || ports.cars()[id]!.style.id !== body || heldByHuman(this.context, id) || ports.ridden(id) || this.dragged(slot)) continue;
      if (this.state[slot] === MOVER.free) return slot;
      if (!this.isOutOfSight(slot, SPAWN_CLEAR)) continue;
      if (this.state[slot] === MOVER.parked) {
        if (this.role[slot] !== ROLE.leased && this.seconds >= this.keptUntil[slot]!) parked = slot;
      } else if (this.goesAbout(id) && this.chaser[slot]! < 0 && this.wheels.mode[slot] === WHEEL.his) about = slot;
    }
    return parked >= 0 ? parked : about;
  }

  /** As `stealParked`, for pool car `id` left standing in the road with nobody in it (`abandon`): it goes on from there. */
  stealLeft(id: number, thief: number): boolean {
    const slot = id - this.first;
    if (!this.isLeft(id) || this.leftEmpty[slot] === 0) return false;
    const snap = this.context.snaps[id]!;
    const to = this.farSpace(snap.x, snap.z, snap.x, snap.z);
    this.keepOutOfShut(slot, true);
    if (to < 0 || !this.planner.planFrom(this.routes[slot]!, snap.x, snap.z, snap.yaw, to, false)) return false;
    this.takeOff(slot, thief, this.leftOwner[slot]!);
    this.hookedFor[slot] = 0;
    this.leftOwner[slot] = NO_RESIDENT;
    this.wreckedFor[slot] = 0;
    this.setOff(slot, to);
    return true;
  }

  /** Whether pool car `id` stands where somebody could drive off in it with nobody at its wheel: in its space, or left in the road. */
  standsToTake(id: number): boolean {
    const slot = id - this.first;
    if (slot < 0 || slot >= this.size) return false;
    return this.state[slot] === MOVER.parked ? !this.dragged(slot) : this.isLeft(id) && this.leftEmpty[slot] === 1;
  }

  /** Whether slot `slot`'s car may not go into its space yet (`haltsFor`). */
  private isHalted(slot: number): boolean {
    return this.haltsFor !== NO_RESIDENT && this.resident[slot] === this.haltsFor;
  }

  /** Whether slot `slot`'s car stands, or brakes, before the space it goes to (`haltsFor`). */
  private stopsShort(slot: number): boolean {
    const id = this.first + slot;
    if (!this.isHalted(slot)) return false;
    const { vx, vz } = this.context.snaps[id]!;
    return this.driver.remaining(id, this.routes[slot]!) <= STOP_SHORT_M + (vx * vx + vz * vz) * METRES_PER_SPEED2;
  }

  /** Whether pool car `id` waits in the street with its own driver at the wheel, whom no police car is after. */
  waitsInStreet(id: number): boolean {
    const slot = id - this.first;
    if (slot < 0 || slot >= this.size || this.state[slot] !== MOVER.driving || this.leaves[slot]! >= 0) return false;
    const { velocity } = this.context.ports.cars()[id]!;
    // One kept for somebody still rolls out the last of its way.
    const waits = this.seconds < this.keptUntil[slot]! || hypot2(velocity.x, velocity.z) < STANDING_SPEED;
    return this.kindOf(slot) === LEASE.ambient && this.stolen[slot] === 0 && this.chaser[slot]! < 0 && this.handles[slot]!.driver === null && waits;
  }

  /** `thief` has the wheel of slot `slot`'s car, `owner`'s: she waits for no light and no gap. */
  private takeOff(slot: number, thief: number, owner: number): void {
    const handle = this.handles[slot]!;
    handle.driver = null;
    handle.onCall = true;
    handle.lost = false;
    this.role[slot] = ROLE.leased;
    this.resident[slot] = thief;
    this.urgent[slot] = 0;
    this.stolen[slot] = 1;
    this.stolenFrom[slot] = owner;
    this.classes[slot] = classStats(carClass(this.context.ports.cars()[this.first + slot]!));
    this.behave(this.first + slot, MANNER.bolts, STOLEN_BOLTS_SECONDS);
    this.getaway.begin(slot, this.seconds);
    this.driver.onTheRun[this.first + slot] = 1;
  }

  /** The car somebody drove off in is nobody's getaway any more: its owner, who had none meanwhile, has it again where he parks next. */
  private giveBack(slot: number): void {
    if (this.stolen[slot] === 0) return;
    const owner = this.stolenFrom[slot]!;
    const { residentSpot } = this.context;
    if (owner !== NO_RESIDENT && residentSpot[owner] === CARLESS) residentSpot[owner] = -1;
    this.stolen[slot] = 0;
    this.stolenFrom[slot] = NO_RESIDENT;
  }

  /** The next trip planned is one of the driver of slot `slot`, who keeps out of the lanes he knows are shut, and, if he `runs`, off the outer streets. */
  private keepOutOfShut(slot: number, runs = this.stolen[slot] === 1 || this.fleeing[slot] === 1): void {
    this.driver.streets.fillAvoided(this.first + slot, this.seconds, this.planner.avoided);
    this.planner.shunsOuter = runs;
  }

  /** Whether space `spot` lies in a street that is closed. */
  private isShutIn(spot: number): boolean {
    return this.driver.streets.isClosed(laneOfSpot(this.context.spots, spot));
  }

  /** Whether the driver of slot `slot` knows of nothing that shuts the lane of space `spot` before it. */
  private isReachable(slot: number, spot: number): boolean {
    const { streets } = this.driver;
    const lane = laneOfSpot(this.context.spots, spot);
    return !streets.avoids(this.first + slot, lane, this.seconds) || this.context.spots.along[spot]! < streets.along(lane) - SHUT_SHORT_OF;
  }

  /** The driver goes on to his space another way, or, where that lies behind what shut the street, to the free space nearest it in a street he knows nothing bad of. */
  private goAnotherWay(slot: number): void {
    const { spots, taken } = this.context;
    const wanted = this.spot[slot]!;
    if (this.isReachable(slot, wanted) && this.rerouteFrom(slot, wanted)) return;
    let nearest = -1;
    let nearestAway = Infinity;
    for (let spot = 0; spot < spots.count; spot++) {
      if (spots.stays[spot] === 1 || taken[spot] === 1 || this.driver.streets.avoids(this.first + slot, laneOfSpot(spots, spot), this.seconds)) continue;
      const away = hypot2(spots.x[spot]! - spots.x[wanted]!, spots.z[spot]! - spots.z[wanted]!);
      if (away >= nearestAway) continue;
      nearest = spot;
      nearestAway = away;
    }
    if ((nearest < 0 || !this.rerouteFrom(slot, nearest)) && !this.rerouteFrom(slot, wanted)) this.driver.newRoute(this.first + slot);
  }

  /** Whether the driver, near enough to see down the street he is about to drive into, sees that nobody gets through to where he is going: then he knows it from now on. */
  private seesShutStreet(slot: number): boolean {
    const id = this.first + slot;
    const { streets } = this.driver;
    const { snaps, spots } = this.context;
    const lane = this.driver.laneAhead(id, this.routes[slot]!);
    if (lane < 0 || streets.remembers(id, lane, this.seconds) || !streets.isShut(lane, snaps, this.seconds) || (this.handles[slot]!.tows && streets.shutBy(lane) === this.handles[slot]!.fetches)) return false;
    const spot = this.spot[slot]!;
    if (laneOfSpot(spots, spot) === lane && spots.along[spot]! < streets.along(lane) - SHUT_SHORT_OF) return false;
    streets.remember(id, lane, this.seconds);
    return true;
  }

  /** How hot-headed the driver of slot `slot` is, 0 to 1: a resident by his character, the city's own cars in a hurry, anyone else by lot. */
  private temper(slot: number): number {
    if (this.kindOf(slot) === LEASE.service) return 1;
    const resident = this.resident[slot]!;
    return resident === NO_RESIDENT || this.temperOf === null ? hash01(slot, TEMPER_SEED) : this.temperOf(resident);
  }

  /**
   * Leases a car for `resident` (-1: none) to drive from space `fromSpot` to `toSpot`: the resident's own parked car when it stands in `fromSpot`, else a free car or an ambient one parked
   * out of the way, placed there. It takes over from kerb car `kerbCar` in `fromSpot` as that one stands, and one of the same body is preferred, so a car in view does not change as it leaves; with none there (-1) the resident's body.
   * Null when no car is free or there is no way between the spaces.
   */
  spawn(resident: number, fromSpot: number, toSpot: number, kind: LeaseKind, dueSeconds: number, kerbCar: number): DrivenCar | null {
    const body = kerbCar >= 0 ? this.context.ports.cars()[kerbCar]!.style.id : resident === NO_RESIDENT ? null : residentBody(resident);
    // Nobody drives out through whoever closed the street.
    if (this.isShutIn(fromSpot)) return null;
    const slot = this.slotFor(resident, fromSpot, kind, body);
    if (slot < 0) return null;
    const { ports } = this.context;
    const id = this.first + slot;
    const paint = kind === LEASE.ambulance ? AMBULANCE_COLOUR : resident === NO_RESIDENT ? NO_COLOUR : residentColour(resident);
    if (this.state[slot] !== MOVER.parked || this.spot[slot] !== fromSpot) this.standAt(slot, fromSpot, paint, kerbCar >= 0 ? this.context.snaps[kerbCar]! : null);
    this.keepOutOfShut(slot);
    if (!this.planner.plan(this.routes[slot]!, fromSpot, toSpot)) return null;
    this.role[slot] = resident === NO_RESIDENT ? ROLE.leased : ROLE.commuter;
    this.resident[slot] = resident;
    this.urgent[slot] = kind === LEASE.ambient ? 0 : 1;
    if (kind === LEASE.ambulance) ports.sirens(id, true);
    this.classes[slot] = classStats(carClass(ports.cars()[id]!));
    const handle = this.handles[slot]!;
    handle.driver = null;
    handle.onCall = kind === LEASE.ambulance;
    handle.lost = false;
    this.launch(slot, toSpot);
    this.dueAt[slot] = dueSeconds;
    return handle;
  }

  /** Puts slot `slot`'s car, painted `paint`, in space `spot`, which it holds from now on: as car `stood` stands in it, whose place it takes (null: along its middle). */
  private standAt(slot: number, spot: number, paint: number, stood: AiCar | null = null): void {
    const { ports, spots, taken, standing } = this.context;
    this.release(slot);
    ports.place(this.first + slot, stood?.x ?? spots.x[spot]!, stood?.z ?? spots.z[spot]!, stood?.yaw ?? spots.yaw[spot]!, paint === NO_COLOUR ? null : paint);
    this.colour[slot] = paint;
    this.spot[slot] = spot;
    this.state[slot] = MOVER.parked;
    taken[spot] = 1;
    standing[spot] = STANDING.mover;
  }

  /** Leases one of the city's service cars and stands it in space `spot`, painted `paint`, until it is sent on (`redirect`); null when none is free. */
  stand(spot: number, paint: number): DrivenCar | null {
    const slot = this.slotFor(NO_RESIDENT, spot, LEASE.service, null);
    if (slot < 0) return null;
    this.standAt(slot, spot, paint);
    this.role[slot] = ROLE.leased;
    this.classes[slot] = classStats(carClass(this.context.ports.cars()[this.first + slot]!));
    this.handles[slot]!.lost = false;
    this.wreckedFor[slot] = 0;
    this.park(slot);
    return this.handles[slot]!;
  }

  /**
   * Sends leased car `handle` on to space `toSpot`, keeping its urgency: a car on a trip from where it is now (no pull-out), a car that arrived out of its space. False when the car is not
   * the owner's, the space is held or a car stands in it for good (a service car's stops are held for it), or there is no way; the car then goes on as before.
   */
  redirect(handle: DrivenCar, toSpot: number): boolean {
    const slot = handle.index - this.first;
    if (slot < 0 || slot >= this.size || handle.lost || this.state[slot] === MOVER.free) return false;
    if (toSpot === this.spot[slot]) return true;
    const { taken, spots } = this.context;
    if (toSpot < 0 || toSpot >= spots.count || (this.kindOf(slot) !== LEASE.service && (spots.stays[toSpot] === 1 || taken[toSpot] === 1)) || (this.dragged(slot) && !handle.tows)) return false;
    if (this.state[slot] !== MOVER.parked) return this.findWay(slot, toSpot);
    if (this.offSpace(slot, this.spot[slot]!)) return this.goFromHere(slot, toSpot);
    this.keepOutOfShut(slot);
    if (!this.planner.plan(this.spareRoute, this.spot[slot]!, toSpot)) return false;
    const old = this.routes[slot]!;
    this.routes[slot] = this.spareRoute;
    this.spareRoute = old;
    this.launch(slot, toSpot);
    return true;
  }

  /** How near (m) to (x, z) the way from space `from` to space `to` has a car halt in its lane, `doors` m of it behind its middle; Infinity for no way. */
  haltOnWay(from: number, to: number, x: number, z: number, doors: number): number {
    if (!this.planner.plan(this.spareRoute, from, to)) return Infinity;
    haltOnRoute(this.spareRoute, this.context.network, x, z, doors, 0, _halt);
    return _halt.gap;
  }

  /** Leased car `handle` is to halt in its lane on its way, its doors `doors` m behind its middle beside (x, z), if that is nearer there than `within` m; a new way asks for it anew. */
  haltBeside(handle: DrivenCar, x: number, z: number, doors: number, within: number): void {
    const slot = handle.index - this.first;
    const { haltAt } = this.driver;
    if (this.state[slot] !== MOVER.driving || haltAt[handle.index] !== Infinity) return;
    const route = this.routes[slot]!;
    haltOnRoute(route, this.context.network, x, z, doors, route.length - this.driver.remaining(handle.index, route), _halt);
    if (_halt.gap < within) haltAt[handle.index] = _halt.arc;
  }

  /** Whether `handle` stands in its lane at (x, z) as it was told to (`haltBeside`). Held up within `near` m of there, by whoever lies in the road before it perhaps, it halts where it is. */
  isBeside(handle: DrivenCar, x: number, z: number, near: number): boolean {
    const { driver } = this;
    const self = this.context.snaps[handle.index]!;
    if (driver.haltAt[handle.index] !== Infinity && hypot2(self.x - x, self.z - z) < near && hypot2(self.vx, self.vz) < STANDING_SPEED) driver.haltAt[handle.index] = 0;
    return driver.isHalted(handle.index);
  }

  /** The owner is done with the car: it goes on as ambient traffic from where it is; a patrol car, an ambulance or a service car is put away, or drives off first where somebody could see it go; not `atOnce`, as when the clock was moved by hand. */
  despawn(handle: DrivenCar, atOnce = false): void {
    const slot = handle.index - this.first;
    if (slot < 0 || slot >= this.size || handle.lost) return;
    handle.lost = true;
    handle.driver = null;
    if (this.kindOf(slot) !== LEASE.ambient) {
      this.context.ports.sirens(this.first + slot, false);
      if (atOnce || this.context.ports.roped(this.first + slot) || this.isUnwatched(this.first + slot)) this.shelve(slot);
      else this.seeOff(slot);
      return;
    }
    this.role[slot] = ROLE.ambient;
    this.resident[slot] = NO_RESIDENT;
    this.urgent[slot] = 0;
    if (this.state[slot] === MOVER.parked) this.readyAt[slot] = this.seconds + this.dwell(slot);
  }

  /** The car on duty no more drives to the space farthest from where it is, and is put away as soon as nobody sees it. */
  private seeOff(slot: number): void {
    this.role[slot] = ROLE.retired;
    this.urgent[slot] = 0;
    this.dueAt[slot] = Infinity;
    if (isWreck(this.context.ports.cars()[this.first + slot]!)) return;
    const handle = this.handles[slot]!;
    handle.onCall = false;
    const { x, z } = this.context.snaps[this.first + slot]!;
    const far = this.farSpace(x, z, x, z, true);
    handle.lost = false;
    const goes = far >= 0 && this.redirect(handle, far);
    handle.lost = true;
    if (!goes) this.readyAt[slot] = this.seconds + this.dwell(slot);
  }

  private tend(slot: number, passDt: number): void {
    const { ports } = this.context;
    const id = this.first + slot;
    const car = ports.cars()[id];
    if (car === undefined) return;
    if (heldByHuman(this.context, id)) {
      this.handOverToHuman(slot);
      return;
    }
    const state = this.state[slot];
    if (state !== MOVER.free || this.hookedFor[slot]! > 0) this.context.sight.observe(this.context.sightBase + slot, car.group.position.x, car.group.position.z, SIGHT_RADIUS, this.seconds, ports.hasGuest());
    if (state !== MOVER.free && ports.roped(id)) {
      if (!this.handles[slot]!.tows) this.hookedFor[slot] = this.hookedFor[slot]! + passDt;
      this.wreckedFor[slot] = 0;
      this.stillFor[slot] = 0;
      // The law and the ambulance wait for one no longer than for a car in a jam, then it is nobody's.
      if (this.kindOf(slot) !== LEASE.ambient && this.hookedFor[slot]! > STUCK_SECONDS) {
        this.shelve(slot);
        return;
      }
      if (state === MOVER.parked) return;
    } else if (state !== MOVER.free && this.hookedFor[slot]! > 0 && this.leftAstray(slot, car)) return;
    // Somebody lies hurt in it, or keeps his head down: it stands where it came to rest, for him to be got out of it.
    if (state === MOVER.driving && this.wheels.holds(slot)) {
      this.wreckedFor[slot] = 0;
      this.stillFor[slot] = 0;
      return;
    }
    if (state === MOVER.free) this.fill(slot, car, id);
    else if (state === MOVER.parked) this.tendParked(slot, car, passDt);
    else this.tendDriving(slot, car, passDt);
  }

  private fill(slot: number, car: TrafficCar, id: number): void {
    const { ports } = this.context;
    if (car.group.visible || !car.stored) {
      // One that is nobody's stands until it is off the hook and nobody is near to see it go.
      if (this.hookedFor[slot]! > 0) {
        if (ports.roped(id)) this.leftAt[slot] = this.seconds;
        if (ports.roped(id) || ports.ridden(id) || this.seconds < this.keptUntil[slot]!) return;
        if (!this.unseenAndFar(slot, car) && this.seconds - this.leftAt[slot]! < FORGOTTEN_SECONDS) return;
      }
      this.hookedFor[slot] = 0;
      this.leftOwner[slot] = NO_RESIDENT;
      this.giveBack(slot);
      ports.putAway(id);
      this.driver.forget(id);
    }
    if (this.spawnedThisPass || this.role[slot] !== ROLE.ambient || this.kindOf(slot) !== LEASE.ambient) return;
    const spot = this.chooseSpot(slot, -1, this.passes > PRIME_PASSES);
    if (spot < 0) return;
    const { spots } = this.context;
    ports.place(id, spots.x[spot]!, spots.z[spot]!, spots.yaw[spot]!, null);
    this.spot[slot] = spot;
    this.state[slot] = MOVER.parked;
    this.context.taken[spot] = 1;
    this.context.standing[spot] = STANDING.mover;
    this.readyAt[slot] = this.seconds + hash01(slot + 100, TRAFFIC_SEED) * DWELL_SECONDS.most;
    this.classes[slot] = classStats(carClass(car));
    this.driver.forget(this.first + slot);
    this.wreckedFor[slot] = 0;
    this.spawnedThisPass = true;
  }

  /**
   * The cable is off its car: a driver plans afresh from where he is; with no way from there he drives on, or, dragged off his route into a park or a yard, stays in it where it stands.
   * An empty car dragged out of its space stands there until nobody is near to see it go. True while the car waits for that.
   */
  private leftAstray(slot: number, car: TrafficCar): boolean {
    const parked = this.state[slot] === MOVER.parked;
    const space = parked ? this.spot[slot]! : this.leaves[slot]!;
    const astray = space < 0 || this.offSpace(slot, space);
    if (parked && astray) {
      if (this.unseenAndFar(slot, car)) this.shelve(slot);
      return true;
    }
    this.hookedFor[slot] = 0;
    if (astray) {
      this.quitSpace(slot);
      const { x, z } = car.group.position;
      if (!this.rerouteFrom(slot, this.spot[slot]!) && this.driver.offRoute(this.first + slot, this.routes[slot]!, x, z) > OFF_SPACE_M) {
        this.leave(slot);
        return true;
      }
    }
    return false;
  }

  private offSpace(slot: number, space: number): boolean {
    const { ports, spots } = this.context;
    const { x, z } = ports.cars()[this.first + slot]!.group.position;
    return hypot2(x - spots.x[space]!, z - spots.z[space]!) > OFF_SPACE_M;
  }

  /** Its car is on the hook, left standing after it (`leave`), or parked out of its space where that dragged it: nobody sets off in it. */
  private dragged(slot: number): boolean {
    const id = this.first + slot;
    return this.context.ports.roped(id) || this.isLeft(id) || (this.hookedFor[slot]! > 0 && this.state[slot] === MOVER.parked && this.offSpace(slot, this.spot[slot]!));
  }

  /** Whether pool car `id` is nobody's and still stands where the hook left it. */
  isLeft(id: number): boolean {
    const slot = id - this.first;
    return slot >= 0 && slot < this.size && this.state[slot] === MOVER.free && this.hookedFor[slot]! > 0;
  }

  private tendParked(slot: number, car: TrafficCar, passDt: number): void {
    this.wreckedFor[slot] = isWreck(car) ? this.wreckedFor[slot]! + passDt : 0;
    if (this.wreckedFor[slot]! > TOW_SECONDS) {
      this.giveUp(slot);
      return;
    }
    if (this.tendPushedOut(slot, car, passDt)) return;
    if (this.role[slot] === ROLE.retired) {
      if (this.unseenAndFar(slot, car)) this.shelve(slot);
      else if (this.seconds >= this.readyAt[slot]!) this.seeOff(slot);
      return;
    }
    if (this.seconds < this.readyAt[slot]! || this.seconds < this.keptUntil[slot]! || this.context.ports.ridden(this.first + slot)) return;
    if (this.role[slot] === ROLE.commuter) {
      if (this.unseenAndFar(slot, car)) this.shelve(slot);
      return;
    }
    if (this.role[slot] !== ROLE.ambient) return;
    // Nobody drives about town but somebody of the city: with nobody free the car stays where it is parked.
    if (this.spare < 0) this.spare = this.spareTime?.() ?? Infinity;
    if (this.spare < tripSeconds(MIN_TRIP_METRES)) {
      this.readyAt[slot] = this.seconds + 1;
      return;
    }
    const destination = this.isShutIn(this.spot[slot]!) ? -1 : this.chooseSpot(slot, this.spot[slot]!, false);
    this.keepOutOfShut(slot);
    if (destination < 0 || !this.planner.plan(this.routes[slot]!, this.spot[slot]!, destination)) {
      this.readyAt[slot] = this.seconds + 5;
      return;
    }
    // Nobody has the time for a trip this long: it looks for a nearer one.
    if (this.spare < tripSeconds(this.routes[slot]!.length)) {
      this.readyAt[slot] = this.seconds + 1;
      return;
    }
    if (this.spareTime !== null) this.spare = 0;
    this.launch(slot, destination);
  }

  /** A sound car on duty, or one that goes about town, that something pushed out of its space does not stay in the road: after `FREE_SELF_SECONDS` its driver takes it back to a space. True while the car stands so. */
  private tendPushedOut(slot: number, car: TrafficCar, passDt: number): boolean {
    if (this.role[slot] === ROLE.commuter || this.handles[slot]!.driver !== null || this.wreckedFor[slot]! > 0 || !this.offSpace(slot, this.spot[slot]!)) {
      this.stillFor[slot] = 0;
      return false;
    }
    this.stillFor[slot] = hypot2(car.velocity.x, car.velocity.z) < STANDING_SPEED ? this.stillFor[slot]! + passDt : 0;
    if (this.stillFor[slot]! > FREE_SELF_SECONDS && !this.goFromHere(slot, this.spot[slot]!)) this.stillFor[slot] = 0;
    return true;
  }

  private tendDriving(slot: number, car: TrafficCar, passDt: number): void {
    const id = this.first + slot;
    // Pushed out of the space it waits in for a gap, it is in the street: it would ask for room beside that space for good.
    if (this.leaves[slot]! >= 0 && !this.context.ports.roped(id) && this.offSpace(slot, this.leaves[slot]!)) {
      this.quitSpace(slot);
      this.findWay(slot, this.spot[slot]!);
    }
    this.wreckedFor[slot] = isWreck(car) ? this.wreckedFor[slot]! + passDt : 0;
    const speed = hypot2(car.velocity.x, car.velocity.z);
    const { x, z } = car.group.position;
    if (hypot2(x - this.stoodX[slot]!, z - this.stoodZ[slot]!) > SAME_PLACE_M) {
      this.stoodX[slot] = x;
      this.stoodZ[slot] = z;
      this.stillFor[slot] = 0;
    } else this.stillFor[slot] = this.stillFor[slot]! + passDt;
    if (this.wreckedFor[slot]! > TOW_SECONDS) {
      this.giveUp(slot);
      return;
    }
    // Nobody who stands in a jam is taken away in view: he turns back (`TurnBack`), and one who has no room for that either goes on trying. Where no eye sees it the jam is cleared.
    if (this.stillFor[slot]! > STUCK_SECONDS && !this.handles[slot]!.tows && this.unseenAndFar(slot, car)) {
      this.tow(slot);
      return;
    }
    if (this.role[slot] === ROLE.retired && this.unseenAndFar(slot, car)) {
      this.shelve(slot);
      return;
    }
    if (this.tendGetaway(slot)) return;
    // Shoved across the street as it stood, it needs a new way, which ends the halt.
    if (this.driver.isHalted(id) && !this.driver.back.wantsWay(id)) return;
    // First, also for one that flees or is chased: it stands on its brake until it has a new way.
    if (this.driver.back.wantsWay(id)) this.goAnotherWay(slot);
    else if (this.wheels.mode[slot] === WHEEL.flee) {
      if (this.driver.remaining(id, this.routes[slot]!) < FLEE_REPLAN_METRES) this.planRun(slot, this.context.snaps[id]!, this.wheels.from[slot]!);
    } else if (this.chaser[slot]! >= 0) this.tendChased(slot);
    else if (this.driver.back.isBusy(id)) return;
    else if (this.seesShutStreet(slot)) this.goAnotherWay(slot);
    // A car that stands at a light cannot be passed into a turn: one about to turn there goes straight on round it, and on to where it was going.
    else if (this.driver.pass.heldByTurn(id)) this.rerouteFrom(slot, this.spot[slot]!, true);
    // The swing into its space is laid for whoever stands behind that one now, not for who did when it set off, until it looks into it.
    if (this.driver.remaining(id, this.routes[slot]!) > PARK_LOOK) this.planner.layPullIn(this.routes[slot]!, this.spot[slot]!, carBehind(this.context, this.spot[slot]!, id));
    if (this.seconds > this.dueAt[slot]! && !this.isHalted(slot) && !this.context.ports.roped(id) && this.unseenAndFar(slot, car) && spotUnseen(this.context, this.spot[slot]!, id)) this.standInSpace(slot);
    // Whoever else drives it is on no route: how near its end the traffic's driver last was says nothing of where the car is now.
    else if (this.handles[slot]!.driver !== null || !this.driver.arrived(id, this.routes[slot]!, speed)) return;
    else if (this.offSpace(slot, this.spot[slot]!)) {
      this.findWay(slot, this.spot[slot]!);
      return;
    }
    this.park(slot);
  }

  /** Somebody gets away in slot `slot`'s car: by her own way (true), or she finds one along the streets from where that took her. */
  private tendGetaway(slot: number): boolean {
    if (!this.getsAway(slot)) {
      this.getaway.end(slot);
      return false;
    }
    const { snaps } = this.context;
    const me = snaps[this.first + slot]!;
    const flees = this.flees(slot);
    if (!flees) this.driver.onTheRun[this.first + slot] = 0;
    this.getaway.lookForCourse(slot, me, snaps, this.classes[slot]!, flees);
    if (this.getaway.hasOwnWay(slot)) return true;
    if (!this.getaway.isLost(slot)) return false;
    const them = this.chaser[slot]! >= 0 ? snaps[this.chaser[slot]!]! : me;
    const far = this.farSpace(me.x, me.z, them.x, them.z);
    if (far < 0 || !this.findWay(slot, far)) return true;
    this.getaway.found(slot);
    return false;
  }

  /** The car, late for the walker waiting at its space, stands in the space (no one sees it happen). */
  private standInSpace(slot: number): void {
    this.quitSpace(slot);
    const { ports, spots } = this.context;
    const spot = this.spot[slot]!;
    ports.place(this.first + slot, spots.x[spot]!, spots.z[spot]!, spots.yaw[spot]!, this.colour[slot] === NO_COLOUR ? null : this.colour[slot]!);
    this.driver.forget(this.first + slot);
  }

  /** The car has come to its space: parked, held by whose it is, and a resident's car is his for his next drive. */
  private park(slot: number): void {
    this.state[slot] = MOVER.parked;
    this.wheels.reset(slot);
    this.getaway.end(slot);
    this.dueAt[slot] = Infinity;
    this.chaser[slot] = -1;
    this.fleeing[slot] = 0;
    this.driver.onTheRun[this.first + slot] = 0;
    this.context.standing[this.spot[slot]!] = STANDING.mover;
    this.handles[slot]!.arrived = true;
    if (this.role[slot] === ROLE.commuter) this.context.residentSpot[this.resident[slot]!] = this.spot[slot]!;
    this.readyAt[slot] = this.role[slot] === ROLE.ambient || this.role[slot] === ROLE.retired ? this.seconds + this.dwell(slot) : this.role[slot] === ROLE.commuter ? this.seconds + COMMUTER_HOLD_SECONDS : Infinity;
  }

  /** The parked car is told to leave its space for the route planned into `destination`: it goes once its way is clear. */
  private launch(slot: number, destination: number): void {
    this.leaves[slot] = this.spot[slot]!;
    this.waitsFrom[slot] = this.seconds;
    this.stillFor[slot] = 0;
    if (this.role[slot] === ROLE.commuter) this.context.residentSpot[this.resident[slot]!] = -1;
    this.setOff(slot, destination);
  }

  /** The car is on its trip to space `destination`, by the route planned there. */
  private setOff(slot: number, destination: number): void {
    this.context.taken[destination] = 1;
    this.spot[slot] = destination;
    this.driver.forget(this.first + slot);
    this.beginTrip(slot);
  }

  private beginTrip(slot: number): void {
    this.state[slot] = MOVER.driving;
    this.trips[slot]!++;
    this.dueAt[slot] = Infinity;
    this.handles[slot]!.arrived = false;
    this.driver.back.temper[this.first + slot] = this.temper(slot);
  }

  private dwell(slot: number): number {
    return DWELL_SECONDS.least + hash01(slot * SEED_STEP + this.trips[slot]!, TRAFFIC_SEED) * (DWELL_SECONDS.most - DWELL_SECONDS.least);
  }

  /** A free space picked from a seeded start (not the one at `from`, and `MIN_TRIP_METRES` off it when `from` is given), clear of cars and bodies; when `unseen`, one no eye sees. -1 when none. */
  private chooseSpot(slot: number, from: number, unseen: boolean): number {
    const { spots, taken } = this.context;
    const start = Math.floor(hash01(slot * SEED_STEP + this.trips[slot]! + this.passes, TRAFFIC_SEED) * spots.count);
    for (let step = 0; step < spots.count; step++) {
      const spot = (start + step) % spots.count;
      if (spots.stays[spot] === 1 || taken[spot] === 1) continue;
      if (from >= 0 && hypot2(spots.x[spot]! - spots.x[from]!, spots.z[spot]! - spots.z[from]!) < MIN_TRIP_METRES) continue;
      if (this.planner.isTight(spot) || !this.isReachable(slot, spot)) continue;
      if (unseen ? !spotUnseen(this.context, spot) : spotBlocked(this.context, spot)) continue;
      return spot;
    }
    return -1;
  }

  /** The space the car waited in is free: it goes. Not before, or a car sent there would stop behind it and the two hold each other. */
  private quitSpace(slot: number): void {
    const { taken, standing } = this.context;
    const from = this.leaves[slot]!;
    if (from < 0) return;
    taken[from] = 0;
    standing[from] = STANDING.none;
    this.leaves[slot] = -1;
  }

  /** Whether no car on the lane's line, from behind or oncoming, stands beside the waiting car or reaches it at its own speed (one held up close behind may start any moment: at `MOVING_SPEED` at least) within the gap it asks for (`PULL_OUT_GAP`); one going its way in the oncoming lane passes somebody and is coming back. */
  private wayClear(slot: number): boolean {
    const { network, snaps, spots } = this.context;
    const id = this.first + slot;
    const me = snaps[id]!;
    // The street's own direction, by the space: a car that parked a few degrees off would look metres beside the lane 80 m away, and one 30 degrees off nowhere near it.
    const space = this.leaves[slot]!;
    const heading = spots.heading[space]!;
    const dirX = HEADING_DX[heading]!;
    const dirZ = HEADING_DZ[heading]!;
    // One that rolled back in its space comes into the lane no farther back for it: the way ahead counts from the space.
    const rolled = Math.max(0, (spots.x[space]! - me.x) * dirX + (spots.z[space]! - me.z) * dirZ);
    const isPatient = this.seconds - this.waitsFrom[slot]! <= PULL_OUT_GAP.patience;
    const gap = isPatient ? PULL_OUT_GAP.wanted : PULL_OUT_GAP.least;
    for (let index = 0; index < snaps.length; index++) {
      const other = snaps[index]!;
      if (other.id === id) continue;
      const dx = other.x - me.x;
      const dz = other.z - me.z;
      const along = dx * dirX + dz * dirZ;
      const speed = other.vx * dirX + other.vz * dirZ;
      if (!isPatient && along <= -PULL_OUT_GAP.behind && Math.abs(speed) < STANDING_SPEED) continue;
      if (Math.abs(speed) >= MOVING_SPEED && along * speed > 0 && Math.abs(along) > FOLLOW_GAP) continue;
      const offLane = dx * dirZ - dz * dirX - (network.parkingOffset - network.laneOffset);
      const comesBack = speed >= MOVING_SPEED && offLane > 0 && offLane <= 2 * network.laneOffset + PATH_REACH;
      if ((Math.abs(offLane) <= PATH_REACH || comesBack) && Math.max(along - rolled, -along) - FOLLOW_GAP < gap * Math.max(MOVING_SPEED, Math.abs(speed))) return false;
    }
    return true;
  }

  private kindOf(slot: number): LeaseKind {
    const fromEnd = this.size - 1 - slot;
    if (fromEnd < this.patrol) return LEASE.patrol;
    if (fromEnd < this.patrol + this.ambulance) return LEASE.ambulance;
    return fromEnd < this.patrol + this.ambulance + this.service ? LEASE.service : LEASE.ambient;
  }

  /** Whether pool car `id` stands with nobody in it: parked at a space (leased or not), or left empty by the hook; not one on a trip. */
  standsEmpty(id: number): boolean {
    const slot = id - this.first;
    return slot >= 0 && slot < this.size && (this.state[slot] === MOVER.parked || (this.isLeft(id) && this.leftEmpty[slot] === 1));
  }

  /** Whether pool car `id` is out about town, on a trip that is nobody's of the city's rows. */
  goesAbout(id: number): boolean {
    const slot = id - this.first;
    return slot >= 0 && slot < this.size && this.state[slot] === MOVER.driving && this.role[slot] === ROLE.ambient && this.kindOf(slot) === LEASE.ambient && !this.isLeft(id);
  }

  /** For how long (s) pool car `id`, on a trip, is still out. */
  secondsLeft(id: number): number {
    return tripSeconds(this.driver.remaining(id, this.routes[id - this.first]!));
  }

  /** The car parked in space `spot`; -1 for none. */
  parkedIn(spot: number): number {
    for (let slot = 0; slot < this.size; slot++) if (this.state[slot] === MOVER.parked && this.spot[slot] === spot) return this.first + slot;
    return -1;
  }

  /** For a player's report, in words: whose pool car `id` is, what it does and for how long (s) it has stood where it is or hung on a cable; null for a car of no slot. */
  holdOf(id: number): { lease: string; state: string; stood: number; hooked: number } | null {
    const slot = id - this.first;
    if (slot < 0 || slot >= this.size) return null;
    return { lease: Object.keys(LEASE)[this.kindOf(slot)]!, state: this.isLeft(id) ? "left" : Object.keys(MOVER)[this.state[slot]!]!, stood: this.stillFor[slot]!, hooked: this.hookedFor[slot]! };
  }

  /** The space pool car `id` stands in or drives to, -1 when it is none of this fleet's or is free. */
  spotOf(id: number): number {
    const slot = id - this.first;
    return slot >= 0 && slot < this.size && this.state[slot] !== MOVER.free ? this.spot[slot]! : -1;
  }

  /** The resident whose car `id` was left in the road (`abandon`), -1 for any other car. */
  leftBy(id: number): number {
    const slot = id - this.first;
    return slot >= 0 && slot < this.size && this.isLeft(id) ? this.leftOwner[slot]! : NO_RESIDENT;
  }

  /** Car `id` on a trip, one of the city's own at a stop, or one somebody on the run has parked, has nobody at its wheel any more: the trip is over and it stays where it stops, empty, until a player takes it or nobody sees it go. False for any other car. */
  abandon(id: number): boolean {
    const slot = id - this.first;
    if (slot < 0 || slot >= this.size || (this.state[slot] !== MOVER.driving && !(this.state[slot] === MOVER.parked && this.kindOf(slot) === LEASE.service) && !this.isStolenParked(id))) return false;
    this.leaveEmpty(slot);
    return true;
  }

  /** The car stays where it stands with nobody in it, still known as whose it was. */
  private leaveEmpty(slot: number): void {
    const owner = this.stolen[slot] === 1 ? this.stolenFrom[slot]! : this.resident[slot]!;
    this.leave(slot);
    this.leftOwner[slot] = owner;
    this.leftEmpty[slot] = 1;
  }

  /** The wreck goes no farther: put away where nobody sees it, else it stands there empty, nobody's (`fill`). */
  private giveUp(slot: number): void {
    if (this.isUnwatched(this.first + slot)) this.tow(slot);
    else this.leaveEmpty(slot);
  }

  /** Whether pool car `id` stands where it does not belong: nobody's, pushed out of its space, or on a trip and not getting on. */
  isAstray(id: number): boolean {
    const slot = id - this.first;
    if (slot < 0 || slot >= this.size) return false;
    if (this.state[slot] === MOVER.parked) return this.offSpace(slot, this.spot[slot]!);
    return this.state[slot] === MOVER.driving ? this.stillFor[slot]! > STUCK_SECONDS : this.isLeft(id);
  }

  /** The tow truck takes pool car `id`: whoever had it on a trip or a beat has it no more. */
  hookUp(id: number): void {
    const slot = id - this.first;
    if (slot >= 0 && slot < this.size && this.state[slot] !== MOVER.free) this.leaveEmpty(slot);
  }

  /** Pool car `id`, fetched, is back in the store, whole. */
  bringBack(id: number): void {
    const slot = id - this.first;
    if (slot >= 0 && slot < this.size) this.tow(slot);
  }

  /** The engine id of the car standing parked for resident `resident`, -1 when none does. */
  carOf(resident: number): number {
    for (let slot = 0; slot < this.size; slot++) if (this.resident[slot] === resident && this.state[slot] === MOVER.parked && this.role[slot] === ROLE.commuter && !this.dragged(slot)) return this.first + slot;
    return -1;
  }

  /** A slot to lease for a trip out of `fromSpot`: the resident's own car standing there, a free one, or an ambient one parked (taken off its space); an urgent trip takes a patrol car, any other never does. -1 when none. */
  private slotFor(resident: number, fromSpot: number, kind: LeaseKind, body: CarStyleId | null): number {
    for (let slot = 0; slot < this.size; slot++) {
      if (resident !== NO_RESIDENT && this.resident[slot] === resident && this.state[slot] === MOVER.parked && this.spot[slot] === fromSpot) return this.dragged(slot) ? -1 : slot;
    }
    let free = -1;
    let freeMatch = -1;
    let ambient = -1;
    let ambientMatch = -1;
    for (let slot = 0; slot < this.size; slot++) {
      if (heldByHuman(this.context, this.first + slot) || this.context.ports.ridden(this.first + slot) || this.kindOf(slot) !== kind || this.dragged(slot)) continue;
      const matches = body !== null && this.context.ports.cars()[this.first + slot]!.style.id === body;
      if (this.state[slot] === MOVER.free) {
        if (free < 0) free = slot;
        if (matches && freeMatch < 0) freeMatch = slot;
      } else if (this.state[slot] === MOVER.parked && this.role[slot] === ROLE.ambient && this.isOutOfSight(slot)) {
        if (ambient < 0) ambient = slot;
        if (matches && ambientMatch < 0) ambientMatch = slot;
      }
    }
    return freeMatch >= 0 ? freeMatch : free >= 0 ? free : ambientMatch >= 0 ? ambientMatch : ambient;
  }

  /** Lets go of the space a slot holds (parked in it, waiting to leave it, or on the way to it) and of what the slot's owner had. */
  private release(slot: number): void {
    this.quitSpace(slot);
    this.wheels.reset(slot);
    this.getaway.end(slot);
    if (this.stolen[slot] === 1) this.context.ports.cars()[this.first + slot]!.gridRev = 0;
    const { taken, standing, residentSpot } = this.context;
    const spot = this.spot[slot]!;
    if (spot >= 0) {
      const own = this.role[slot] === ROLE.commuter && residentSpot[this.resident[slot]!] === spot;
      if (!own) taken[spot] = 0;
      if (standing[spot] === STANDING.mover) standing[spot] = STANDING.none;
    }
    this.spot[slot] = -1;
    this.colour[slot] = NO_COLOUR;
    this.chaser[slot] = -1;
    this.fleeing[slot] = 0;
    this.state[slot] = MOVER.free;
    // The next owner gets a handle of its own: on a shared one the last owner, who has yet to look, would find the car its own again and steer it too.
    this.handles[slot]!.lost = true;
    this.handles[slot] = new DrivenCar(this.first + slot, this.context.ports);
    this.role[slot] = ROLE.ambient;
    this.resident[slot] = NO_RESIDENT;
    this.urgent[slot] = 0;
    this.mannerUntil[slot] = 0;
    this.driver.onTheRun[this.first + slot] = 0;
    this.driver.streets.forget(this.first + slot);
  }

  /** Whether nobody would notice what changes about pool car `id` now: no eye sees it and no player is near it. */
  isUnwatched(id: number): boolean {
    const slot = id - this.first;
    const car = this.context.ports.cars()[id];
    return slot >= 0 && slot < this.size && car !== undefined && this.unseenAndFar(slot, car);
  }

  /** No eye sees the car of slot `slot` and no player is within `beside` m of it: a trip that needs a car may take it, parked, to where the trip begins. */
  private isOutOfSight(slot: number, beside: number = KERB_BESIDE): boolean {
    const { sight, sightBase, ports } = this.context;
    const { x, z } = ports.cars()[this.first + slot]!.group.position;
    return !sight.near(x, z, beside) && sight.unseenFor(sightBase + slot, this.seconds) >= sight.hideGrace;
  }

  /** No eye sees the car and no player is near it. */
  private unseenAndFar(slot: number, car: TrafficCar): boolean {
    const { sight, sightBase } = this.context;
    return !sight.near(car.group.position.x, car.group.position.z, KERB_KEEP) && sight.unseenFor(sightBase + slot, this.seconds) >= sight.hideGrace;
  }

  /** A resident's car left standing where its owner parked it: put away, the space still the resident's; the kerb stream shows it again when a player comes near. */
  private shelve(slot: number): void {
    const id = this.first + slot;
    // Whatever is tied to one on the hook would go to the store with it.
    if (this.context.ports.roped(id) || this.context.ports.ridden(id)) {
      this.leave(slot);
      return;
    }
    this.release(slot);
    this.giveBack(slot);
    this.driver.forget(id);
    this.hookedFor[slot] = 0;
    this.context.ports.putAway(id);
  }

  /** The car stays where the hook has or left it, nobody's, until it is off the hook and nobody sees it go (`fill`): an empty one empty, else its driver in it, on the brakes. */
  private leave(slot: number): void {
    this.leftEmpty[slot] = this.state[slot] === MOVER.parked ? 1 : 0;
    this.release(slot);
    this.driver.forget(this.first + slot);
    this.wreckedFor[slot] = 0;
    this.hookedFor[slot] = STUCK_SECONDS;
    this.leftAt[slot] = this.seconds;
  }

  private tow(slot: number): void {
    this.shelve(slot);
    this.wreckedFor[slot] = 0;
  }

  /** A peer took the car's id: it is theirs, not traffic's; the slot waits for the id to come free, and its car stands there as nobody's then. */
  private handOverToHuman(slot: number): void {
    this.leftAt[slot] = this.seconds;
    if (this.state[slot] === MOVER.free) return;
    this.leave(slot);
    this.leftEmpty[slot] = 1;
  }
}
