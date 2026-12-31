import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { EVENT_KIND, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM } from "../ai/civilians/civilian-constants.ts";
import { colouringOf } from "../ai/civilians/civilian-descent.ts";
import { residentDraws } from "../ai/civilians/civilian-draws.ts";
import { lookOf } from "../ai/civilians/civilian-look-word.ts";
import { marksWord } from "../ai/civilians/civilian-marks.ts";
import { OUTING_WEAR } from "../ai/civilians/winter-wear.ts";
import { isNamed } from "../ai/civilians/civilian-state.ts";
import { isOutOfCar } from "../ai/civilians/out-of-car.ts";
import { canDriveAbout, CarsAboard, isUnseenInside, stayLeft } from "../ai/civilians/society-aboard.ts";
import { CREW_CALL, isOnTruckDuty, repoDriverAt, towDriverAt } from "../ai/civilians/society-tow.ts";
import { isWreck } from "../ai/openworld-traffic/mover-fleet.ts";
import { REV_SECONDS } from "../ai/openworld-traffic/getaway-driver.ts";
import type { OpenWorldTraffic } from "../ai/openworld-traffic/openworld-traffic.ts";
import { NEXT_OUT_SECONDS } from "../ai/openworld-traffic/traffic-constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { dressOfPerson } from "../present/civilian-dress.ts";
import type { DriverLook } from "../present/driver-look.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import type { SeatTable } from "../scenes/seat-table.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { MAX_SEATS, SEAT_DRIVER } from "../vehicle/car-seats.ts";

const NOBODY = -1;
/** By car, who drives it about town when nobody had time for it: a driver without a name. */
const NAMELESS = -2;
/** What a car is to the city (`SeatTable.cityCar`) from this number on: one that the resident of the number over it got away from the police in. */
const GETAWAY_CODE = 8192;
/** The seat of a patrol car somebody under arrest rides in: behind, on the far side from the driver. */
const CUSTODY_SEAT = 3;
/** For a car nobody had time for as it set out (a round before breakfast), or whose driver was called away, somebody is looked for again this often (s), while nobody looks at it: its driver's looks change. */
const ASK_AGAIN_SECONDS = 10;
/** People get out of a wreck, or a car its driver has left, once it is this slow (m/s), or after this long (s) however fast it slides. */
const STANDS_SPEED = 1;
const LONGEST_SLIDE = 4;

/** Has whoever sits in `seat` of car `carIndex` get out of it; false when she cannot. */
type GetOut = (carIndex: number, seat: number) => boolean;

/**
 * Who of the city sits in its cars, on every machine: the host's traffic says whose each car is and who drives one about town (`SeatTable.cityCar`, told to every guest), and the rows, which every machine has, say who of a car's people
 * has got in and sits where. And, on the host, getting them out of a car that is wrecked or left by its driver.
 */
export class CarPeople {
  private readonly table: () => SeatTable;
  private readonly inCustody: (carIndex: number) => number;
  private readonly isSeen: (x: number, z: number) => boolean;
  private crowd: CivilianCrowd | null = null;
  private seats: CarsAboard | null = null;
  /** Host: by car, who drives it about town. */
  private readonly drivers = new Int16Array(MAX_CARS).fill(NOBODY);
  private asksAgainAt = 0;
  /** By car, who was last at its wheel, for the figure a crash throws out of it. */
  private readonly lastDriver = new Int16Array(MAX_CARS).fill(NOBODY);
  /** Host: by car, the seconds until the next of its people gets out of it (`letOut`); 0 while nobody has to. */
  private readonly outIn = new Float64Array(MAX_CARS);
  /** Guest: by car, how long (s) whoever got away in it has been at its wheel, up to `REV_SECONDS`. */
  private readonly revved = new Float64Array(MAX_CARS);
  /** By resident, her dress and what it was made from: another object once either changes (`SeatedDrivers` tells two looks apart by them). */
  private readonly dresses = new Map<number, { look: number; marks: number; dress: DriverLook }>();

  /** `inCustody`: the resident a patrol car drives to the station, -1 for none (`OpenWorldLaw.riderOf`). `isSeen`: whether a player is near enough to (x, z) to see somebody there gone. */
  constructor(table: () => SeatTable, inCustody: (carIndex: number) => number = () => NOBODY, isSeen: (x: number, z: number) => boolean = () => false) {
    this.table = table;
    this.inCustody = inCustody;
    this.isSeen = isSeen;
  }

  start(crowd: CivilianCrowd): void {
    this.stop();
    this.crowd = crowd;
    this.seats = new CarsAboard(crowd.state);
  }

  stop(): void {
    this.crowd = null;
    this.seats = null;
    this.drivers.fill(NOBODY);
    this.asksAgainAt = 0;
    this.lastDriver.fill(NOBODY);
    this.outIn.fill(0);
    this.revved.fill(0);
    this.dresses.clear();
  }

  /** What the host's traffic asks of it (`CommuterFeed.aboard`). */
  at(owner: number, seat: number): number {
    return this.seats?.at(owner, seat) ?? NOBODY;
  }

  /** Host: who drives car `carIndex` about town, -1 for nobody with a name. */
  about(carIndex: number): number {
    return this.namedAbout(this.drivers[carIndex] ?? NOBODY);
  }

  /** The rows as they stand now: once a step on the host, once a frame on a guest. */
  read(): void {
    if (this.crowd === null) return;
    this.seats?.read(tickAt(this.crowd.crowdSeconds));
    this.markDrivers(this.crowd);
  }

  /** Whoever drives about town by the table every machine has is at no table at home from the crowd's next step on. */
  private markDrivers(crowd: CivilianCrowd): void {
    const { atWheel } = crowd.poses;
    const table = this.table();
    atWheel.fill(0);
    for (let car = 0; car < MAX_CARS; car++) {
      const code = table.cityCar(car);
      const driver = code < GETAWAY_CODE && code % 2 === 1 ? this.namedAbout(Math.floor(code / 2)) : NOBODY;
      if (driver >= 0) atWheel[driver] = 1;
    }
  }

  /** Host, once a step: whose each of `traffic`'s cars is, and who drives those that go about town, into the table every machine has. */
  note(traffic: OpenWorldTraffic): void {
    const table = this.table();
    const crowd = this.crowd!;
    const { crowdSeconds } = crowd;
    const asksAgain = crowdSeconds >= this.asksAgainAt;
    if (asksAgain) {
      this.asksAgainAt = crowdSeconds + ASK_AGAIN_SECONDS;
      this.callIn(crowd);
    }
    for (let car = 0; car < MAX_CARS; car++) {
      const owner = traffic.cityOwnerOf(car);
      const service = traffic.services?.crewedAs(car) ?? -1;
      const isNamedNow = this.drivers[car] === NOBODY || (asksAgain && this.about(car) === NOBODY && traffic.isUnwatched(car));
      if (traffic.tow?.carIndex === car) {
        // Whoever had it died at the wheel of old age, say.
        if (isNamedNow) this.takeTowTruck(car, this.towDriver());
      } else if (traffic.repo?.carIndex === car) {
        if (isNamedNow) this.takeTowTruck(car, this.repoDriver(), EVENT_KIND.repoOut);
      } else if (service >= 0) {
        if (isNamedNow) this.takeTowTruck(car, this.towDriver(CREW_CALL[service]!), CREW_CALL[service]!);
      } else if (!traffic.goesAbout(car)) {
        // Broken down or left, the truck still has her in it until she gets out (`letOut`).
        if (!this.isOnTow(this.drivers[car]!) || traffic.isStored(car)) this.drivers[car] = NOBODY;
      } else if (isNamedNow) this.drivers[car] = this.pick(car, traffic.secondsLeft(car));
      const driver = this.drivers[car]!;
      if (traffic.isStolen(car)) {
        const thief = traffic.occupantAt(car, SEAT_DRIVER);
        table.setCityCar(car, thief >= 0 ? GETAWAY_CODE + thief : NOBODY);
        continue;
      }
      // A player who takes a car with people of the city in the back has them along.
      if (owner < 0 && table.driverOf(car) >= 0 && this.takenMask(car) !== 0) continue;
      table.setCityCar(car, owner >= 0 ? owner * 2 : driver >= 0 ? driver * 2 + 1 : NOBODY);
    }
    this.markDrivers(crowd);
  }

  /** The resident in `seat` of car `carIndex` (as `car-seats.ts` numbers them), -1 for nobody the city has a name for: the same on every machine. */
  occupantAt(carIndex: number, seat: number): number {
    if (this.isHeldAt(carIndex, seat)) return this.inCustody(carIndex);
    const table = this.table();
    const code = table.cityCar(carIndex);
    if (code < 0 || table.holderOf(carIndex, seat) >= 0) return NOBODY;
    if (code >= GETAWAY_CODE) return seat === SEAT_DRIVER ? this.getawayDriverOf(carIndex) : NOBODY;
    const resident = Math.floor(code / 2);
    if (code % 2 === 0) return this.at(resident, seat);
    return seat === SEAT_DRIVER ? this.namedAbout(resident) : NOBODY;
  }

  /** The resident car `carIndex` is, or who drives it about town, or got away in it; -1 for none: the same on every machine. */
  personOf(carIndex: number): number {
    const code = this.table().cityCar(carIndex);
    if (code < 0) return NOBODY;
    return code >= GETAWAY_CODE ? code - GETAWAY_CODE : Math.floor(code / 2);
  }

  /** Who got away from the police in car `carIndex` and still drives it, -1 for nobody: the same on every machine. Out of it she is nobody's driver at once, the table says so a step later. */
  getawayDriverOf(carIndex: number): number {
    const { crowd } = this;
    const resident = this.table().cityCar(carIndex) - GETAWAY_CODE;
    return crowd !== null && resident >= 0 && !isOutOfCar(crowd.state, resident, crowd.crowdSeconds) ? resident : NOBODY;
  }

  /** Guest, once a frame of `dt` s: whether whoever has just got into `car`, number `carIndex`, to get away revs it up, as the host has her do (`GetawayDriver`): the table names her, and it still stands. */
  revsUp(carIndex: number, car: { readonly velocity: { readonly x: number; readonly z: number } }, dt: number): boolean {
    if (this.getawayDriverOf(carIndex) < 0) {
      this.revved[carIndex] = 0;
      return false;
    }
    if (this.revved[carIndex]! >= REV_SECONDS) return false;
    this.revved[carIndex] = this.revved[carIndex]! + dt;
    return hypot2(car.velocity.x, car.velocity.z) < STANDS_SPEED;
  }

  /** The car `resident` got away in and still drives (`getawayDriverOf`), -1 for none. */
  getawayCarOf(resident: number): number {
    for (let car = 0; car < MAX_CARS; car++) if (this.getawayDriverOf(car) === resident) return car;
    return NOBODY;
  }

  /** Whether somebody under arrest rides in `seat` of car `carIndex`, her hands cuffed behind her. */
  isHeldAt(carIndex: number, seat: number): boolean {
    return seat === CUSTODY_SEAT && this.inCustody(carIndex) >= 0;
  }

  /** The car whose driver is not at its wheel for now, and where he is (`DRIVER_PLACE`): the ice cream truck's, at the hatch. */
  sellsIn = NOBODY;
  sellsAt = 0;

  driverPlace(carIndex: number): number {
    return carIndex === this.sellsIn ? this.sellsAt : 0;
  }

  /** Bit by bit, the seats of car `carIndex` people of the city sit in: no player gets one of them. */
  takenMask(carIndex: number): number {
    let mask = 0;
    for (let seat = 0; seat < MAX_SEATS; seat++) if (this.occupantAt(carIndex, seat) >= 0) mask |= 1 << seat;
    return mask;
  }

  /** How resident `resident` is dressed in her seat: as she is on the street. */
  lookOf(resident: number): DriverLook {
    const { state, crowdSeconds, poses } = this.crowd!;
    const look = lookOf(state.seed, state.ints, resident * RESIDENT_INT_STRIDE);
    const tick = tickAt(crowdSeconds);
    const marks = marksWord(state, resident, tick) | (poses.marks[resident]! & OUTING_WEAR);
    const age = poses.age[resident]!;
    const kept = this.dresses.get(resident);
    if (kept !== undefined && kept.look === look && kept.marks === marks && kept.dress.age === age) return kept.dress;
    const dress: DriverLook = { woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false };
    dressOfPerson(look, colouringOf(state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.descent]!), marks, age, dress);
    this.dresses.set(resident, { look, marks, dress });
    return dress;
  }

  /** Who sits at the wheel of car `carIndex`, or was the last to; -1 for one the city has no name for. */
  lastAtWheel(carIndex: number): number {
    this.driverLook(carIndex);
    return this.lastDriver[carIndex]!;
  }

  /** Whether a player is at the wheel of car `carIndex`. */
  isPlayers(carIndex: number): boolean {
    return this.table().driverOf(carIndex) >= 0;
  }

  /** How the driver of car `carIndex` looks, or the one who has just been thrown out of it; null for one the city has no name for. */
  driverLook(carIndex: number): DriverLook | null {
    if (this.crowd === null || this.table().cityCar(carIndex) < 0 || this.table().driverOf(carIndex) >= 0) {
      this.lastDriver[carIndex] = NOBODY;
      return null;
    }
    const driver = this.occupantAt(carIndex, SEAT_DRIVER);
    if (driver >= 0) this.lastDriver[carIndex] = driver;
    const last = this.lastDriver[carIndex]!;
    return last >= 0 ? this.lookOf(last) : null;
  }

  /**
   * Host, a step of `dt` s: the city's people get out of a wreck, and out of a car its driver has left, by their own doors, one after the other once it stands. With a player at its wheel they stay in for as long as it rolls.
   */
  letOut(traffic: OpenWorldTraffic, cars: readonly DeformableCar[], dt: number, getOut: GetOut): void {
    const table = this.table();
    for (let index = 0; index < cars.length && index < MAX_CARS; index++) {
      const car = cars[index]!;
      const driven = table.driverOf(index) >= 0;
      if (table.cityCar(index) < 0 || !(driven || isWreck(car) || traffic.isLeftBehind(index) || traffic.isStolenParked(index)) || this.takenMask(index) === 0) {
        this.outIn[index] = 0;
        continue;
      }
      const rolls = car.velocity.length() > STANDS_SPEED;
      if (this.outIn[index] === 0) this.outIn[index] = LONGEST_SLIDE;
      if (!rolls) this.outIn[index] = Math.min(this.outIn[index]!, NEXT_OUT_SECONDS);
      if (rolls && driven) continue;
      this.outIn[index]! -= dt;
      if (this.outIn[index]! > 0) continue;
      this.outIn[index] = NEXT_OUT_SECONDS;
      for (let seat = MAX_SEATS - 1; seat >= 0; seat--) if (this.occupantAt(index, seat) >= 0 && getOut(index, seat)) break;
    }
  }

  /** `resident`, who drives a car about town, while there is one of her: called away from home or work, or come to be seen there, her car's driver has no name. Whoever has one of the city's trucks is not called away. */
  private namedAbout(resident: number): number {
    const { crowd } = this;
    return crowd !== null && resident >= 0 && (isUnseenInside(crowd.state, resident, crowd.poses.shown, tickAt(crowd.crowdSeconds)) || this.isOnTow(resident)) ? resident : NOBODY;
  }

  private isOnTow(resident: number): boolean {
    if (resident < 0) return false;
    const { state, crowdSeconds } = this.crowd!;
    return isOnTruckDuty(state, resident, tickAt(crowdSeconds));
  }

  /** Host: who can take the garage's tow truck (or the truck of event `kind`) out now, -1 for nobody. */
  towDriver(kind: number = EVENT_KIND.towOut): number {
    const { state, poses, crowdSeconds } = this.crowd!;
    return towDriverAt(state, poses, tickAt(crowdSeconds), this.isSeen, kind);
  }

  /** Host: `driver` (-1: nobody) has the tow truck (or the truck of event `kind`), car `carIndex`, from now on, and is nowhere else on any machine. */
  takeTowTruck(carIndex: number, driver: number, kind: number = EVENT_KIND.towOut): void {
    const before = driver < 0 ? -1 : this.drivers.indexOf(driver);
    if (before >= 0) this.drivers[before] = NOBODY;
    this.drivers[carIndex] = driver;
    // Set down farther on as another car of the pool, it is the same trip of hers.
    if (driver < 0 || this.isOnTow(driver)) return;
    const { poses } = this.crowd!;
    this.crowd!.raiseEvent(kind, driver);
    poses.shown[driver] = 0;
    poses.abed[driver] = 0;
  }

  /** Host: whoever can take Rita Repo's truck out now, -1 for nobody. */
  repoDriver(): number {
    if (this.crowd === null) return NOBODY;
    const { state, poses, crowdSeconds } = this.crowd;
    return repoDriverAt(state, poses, tickAt(crowdSeconds), this.isSeen);
  }

  /** Host: the tow truck, the street sweeper or the ice cream truck, car `carIndex`, is in. */
  leaveTowTruck(carIndex: number): void {
    const driver = this.drivers[carIndex]!;
    this.drivers[carIndex] = NOBODY;
    if (driver >= 0) this.crowd!.raiseEvent(EVENT_KIND.towIn, driver);
  }

  /** Host: whoever is out with a truck there is none of any more (put away with her in it, or a host's who left) has her day again. */
  private callIn(crowd: CivilianCrowd): void {
    for (let resident = 0; resident < crowd.state.capacity; resident++) if (this.isOnTow(resident) && this.drivers.indexOf(resident) === -1) crowd.raiseEvent(EVENT_KIND.towIn, resident);
  }

  /** Host: the longest time (s) anybody of the city who drives no car yet has for a drive about town now, 0 when nobody has any. */
  spareTime(): number {
    if (this.crowd === null) return 0;
    const { state, poses, crowdSeconds } = this.crowd;
    const tick = tickAt(crowdSeconds);
    let most = 0;
    for (let resident = 0; resident < state.capacity; resident++) {
      if (isNamed(state, resident)) continue;
      const left = stayLeft(state, resident, tick);
      if (left > most && canDriveAbout(state, resident, poses, tick, left, this.isSeen) && this.drivers.indexOf(resident) === -1) most = left;
    }
    return most;
  }

  /** Who drives car `carIndex` about town from now on, for `seconds`: anybody of the city who has time for it, from a seeded start; `NAMELESS` when nobody has. */
  private pick(carIndex: number, seconds: number): number {
    const { state, poses, crowdSeconds } = this.crowd!;
    const tick = tickAt(crowdSeconds);
    const from = Math.floor(residentDraws(state.seed, carIndex, STREAM.ride, tick)() * state.capacity);
    for (let step = 0; step < state.capacity; step++) {
      const resident = (from + step) % state.capacity;
      if (!isNamed(state, resident) && canDriveAbout(state, resident, poses, tick, seconds, this.isSeen) && this.drivers.indexOf(resident) === -1) {
        // Off her sofa in this very step, not in the crowd's next: there is one of her.
        poses.abed[resident] = 0;
        return resident;
      }
    }
    return NAMELESS;
  }
}
