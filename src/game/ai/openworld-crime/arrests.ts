import { NO_CAR_COMES } from "../civilians/civilian-constants.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { wrapPi } from "../../kernel/scalar.ts";
import type { OpenWorldMap, WalkGraph } from "../../world/openworld/walk-graph.ts";
import { PLACE_NAMES } from "../../world/openworld/openworld-programme.ts";
import { DRIVER_SIDE } from "../../vehicle/constants.ts";
import { ARREST } from "../civilians/civilian-activity.ts";
import { CAR_DOOR, FAR_BACK_DOOR, type DoorSpot } from "../civilians/civilian-car-door.ts";
import type { CrowdPoses } from "../civilians/crowd-poses.ts";
import { type AtDoor, blankAtDoor, copAtDoor, PAIR_SECONDS, pairDoorOpenness, PLAYER_IN_SECONDS, suspectAtDoor } from "./car-boarding.ts";
import { ESCORT_TO, SUBJECT_MODE, type CaseTable } from "./case-table.ts";
import { roundCar } from "./round-car.ts";
import { BOARD_REACH, CAR_BOARD_SECONDS, CAR_COME_SECONDS, CLIMB_OUT_SECONDS, CONVEY_GIVE_UP_SECONDS, COP_DAZED_SECONDS, COP_HURT_SECONDS, COPS_PER_CASE, DOOR_APPROACH, ROUND_THE_WRECK_SECONDS, CRIME_STEP_SECONDS, ESCORT_AHEAD_DISTANCE, ESCORT_ARRIVE, ESCORT_MIN_DISTANCE, ESCORT_SECONDS, FOOT_COP_COUNT, LAST_NODE_APPROACH, MAX_SUBJECTS, PLAYER_WALKED_SECONDS, RIDE_FROM, RIDE_SLACK_SECONDS, STATION_ESCORT_SECONDS, SUBJECTS_PER_CASE } from "./crime-constants.ts";
import { COP_MODE, type FootCops } from "./foot-cops.ts";
import type { PatrolCars } from "./patrol-cars.ts";
import type { FootWalkers } from "./foot-walkers.ts";
import { BREAK } from "./suspect-will.ts";

/** From where they stand as they come to the car's door the cop and his suspect take their places by it in this long (s): his hand is on the handle by then. */
const SETTLE_SECONDS = 0.3;

/** Told to get out within this long (s) of having got in, they were not driven anywhere. */
const SHORTEST_RIDE = 1;

/** The car is gone from where the two are getting in or out once its door is this far (m) from where it was. */
const CAR_MOVED = 0.5;

/** The police station's door, where the law takes the arrested. */
type Station = { readonly x: number; readonly z: number };

/** The map's police station, null when it has none (a fixture's map): the arrested are then led a few metres along the street. */
export function stationOf(map: OpenWorldMap): Station | null {
  const place = map.places.find((candidate) => candidate.name === PLACE_NAMES.policeStation && candidate.doorNode >= 0);
  return place === undefined ? null : { x: map.graph.nodeX[place.doorNode]!, z: map.graph.nodeZ[place.doorNode]! };
}

/** The patrol car side of an arrest: the host's `PatrolCars`, or a client's view of the cars the host has them in (`ArrestRides`). */
/** `carForArrest` on a client: the host will say which car comes (`carHeard`), or that none does. */
export const CAR_AWAITED = -2;
export type ArrestCars = Pick<PatrolCars, "carForArrest" | "doorSpot" | "isStill" | "openDoor" | "convey" | "finishRide" | "carIndexOf">;

/** What an arrest asks of the law around it. */
interface ArrestHooks {
  /** The suspect of subject slot `slot` of case `caseIndex` is at the station: the host's arrest of her. */
  raise(caseIndex: number, slot: number): void;
  /** The law's cars for an arrest; null when it has none. */
  cars(): ArrestCars | null;
  /** Car `carIndex` of the engine's list has come for the suspect of subject slot `slot` and her cop, who waited for it; `NO_CAR_COMES`: they are far from the station and walk all the same. */
  carComes(slot: number, carIndex: number): void;
  /** The arrest of subject slot `slot` cannot be finished as it goes: true when it is a player's and this machine's to end (`PlayerLaw.knockOut`), and nothing more happens to it here. */
  cannotFinish(slot: number): boolean;
  /** Whether the player of subject slot `slot` has been struck down by his cop. */
  isOut(slot: number): boolean;
  /** The suspect of subject slot `slot` and her cop start getting into car `carIndex` of the engine's list. */
  rode(slot: number, carIndex: number): void;
  /** The suspect of subject slot `slot` and her cop start getting out of car `carIndex`: it is at the station, or it found no way there. */
  alighted(slot: number, carIndex: number): void;
  /** Car `carIndex`, with the suspect of subject slot `slot` in it, has come to stand after a crash. */
  wrecked(slot: number, carIndex: number): void;
  /** What she does there (`BREAK`), her cop hurt or not. */
  breakOf(slot: number, copHurt: boolean): number;
  /** She stands at the wreck's far back door, out of her cop's hands. */
  brokeOut(slot: number): void;
}

/**
 * An arrest as the drawing acts it (`ARREST`): the cop takes hold from behind the suspect, both facing her way, while the cuffs go on; then he leads her at his right side, at a walk, to the police station's door, or, cuffed
 * farther than `RIDE_FROM` from it, to a patrol car that drives her there in its back seat, and she is gone from the street there. A map with no station has him lead her along the street.
 */
export class Arrests {
  private readonly walkers: FootWalkers;
  private readonly cops: FootCops;
  private readonly table: CaseTable;
  private readonly graph: WalkGraph;
  private readonly station: Station | null;
  private readonly hooks: ArrestHooks;
  private readonly door: DoorSpot = { x: 0, z: 0, yaw: 0, feetY: 0, surfaceY: 0, floorY: 0 };
  /** Per subject slot: the driver's door spot she and her cop get into the car or out of it by, while they do (the car stands). */
  private readonly doorX = new Float64Array(MAX_SUBJECTS);
  private readonly doorZ = new Float64Array(MAX_SUBJECTS);
  private readonly doorYaw = new Float64Array(MAX_SUBJECTS);
  /** Per subject slot: the crowd second the car she waits for with her cop had come, -1 while it has not. */
  private readonly cameAt = new Float64Array(MAX_SUBJECTS).fill(-1);
  /** Per subject slot: 1 while she and her cop, out of the car, walk round it to the sidewalk. */
  private readonly roundsCar = new Uint8Array(MAX_SUBJECTS);
  /** Per subject slot: 1 when the two walked up to the door of the car they get into (`takeToDoor`). */
  private readonly settles = new Uint8Array(MAX_SUBJECTS);
  /** Per subject slot, the cop then her: where the two stood and faced as they came to the car's door. */
  private readonly cameX = new Float64Array(2 * MAX_SUBJECTS);
  private readonly cameZ = new Float64Array(2 * MAX_SUBJECTS);
  private readonly cameYaw = new Float64Array(2 * MAX_SUBJECTS);
  /** Per subject slot: the crowd second the car she rides in had come to stand after a crash (-1: it has not), when its cop is out of it, and when she climbs out by herself. `Infinity`: a client waits for the host's word of either. */
  private readonly wreckedAt = new Float64Array(MAX_SUBJECTS).fill(-1);
  private readonly copOutAt = new Float64Array(MAX_SUBJECTS).fill(Infinity);
  private readonly climbsAt = new Float64Array(MAX_SUBJECTS).fill(Infinity);
  /** Per foot cop: when he is out of the wreck his suspect has left him in and round it (`Infinity`: he sits in none), and which car that is. */
  private readonly followsAt = new Float64Array(FOOT_COP_COUNT).fill(Infinity);
  private readonly wreckOf = new Int32Array(FOOT_COP_COUNT).fill(-1);
  private readonly way = { x: 0, z: 0 };
  /** What one of the two does at the door (`readAtDoor`), and where that is in the world. */
  private readonly at: AtDoor = blankAtDoor();
  private readonly spot = { x: 0, z: 0, yaw: 0 };

  constructor(walkers: FootWalkers, cops: FootCops, table: CaseTable, graph: WalkGraph, station: Station | null, hooks: ArrestHooks) {
    this.graph = graph;
    this.walkers = walkers;
    this.cops = cops;
    this.table = table;
    this.station = station;
    this.hooks = hooks;
  }

  /** Whether an arrest ends at a police station (so the host's arrest is raised there, not at the cuffs). */
  get endsAtStation(): boolean {
    return this.station !== null;
  }

  /** A client at crowd second `seconds` heard the host's pair start getting into car `carIndex` at crowd second `toldAt`, which its own clip runs from: the suspect `subject` (a resident, or a player on foot by `playerSubject`), if she is being led away here, and her cop get into it here too, from wherever this client's own walk to the station has them, and are off the street till `alight`. False when she is not led away or the car has no door here. */
  rideHeard(subject: number, carIndex: number, toldAt: number, seconds: number): boolean {
    const { table } = this;
    const slot = table.slotOfSubject(subject);
    if (slot < 0 || table.mode[slot] !== SUBJECT_MODE.escorted || !this.hooks.cars()?.doorSpot(carIndex, this.door)) return false;
    table.carOf[slot] = carIndex;
    this.takeToDoor(slot, table.holder[slot]!, toldAt, SUBJECT_MODE.boarding, false);
    if (seconds - toldAt >= PAIR_SECONDS.boarding) this.rideOff(slot);
    return true;
  }

  /** A client hears from the host which car has come for the arrested `subject`, who waits with her cop, at crowd second `toldAt`; or that they walk. */
  carHeard(subject: number, carIndex: number, toldAt: number, seconds: number): void {
    const { table, station } = this;
    const slot = table.slotOfSubject(subject);
    if (slot < 0 || station === null || table.mode[slot] !== SUBJECT_MODE.escorted || table.escortTo[slot] !== ESCORT_TO.car) return;
    table.carOf[slot] = carIndex === NO_CAR_COMES ? -1 : carIndex;
    if (carIndex === NO_CAR_COMES) this.walkToStation(slot, table.holder[slot]!, seconds, station);
    else this.cameAt[slot] = toldAt;
  }

  /** Cop `cop` takes hold of the suspect in subject slot `slot`: she turns her back to him and he steps in half behind her (`ARREST`). */
  grip(slot: number, cop: number, seconds: number): void {
    const { walkers, table } = this;
    const walker = FOOT_COP_COUNT + slot;
    table.mode[slot] = SUBJECT_MODE.gripped;
    table.since[slot] = seconds;
    table.holder[slot] = cop;
    walkers.halt(walker);
    walkers.speed[walker] = 0;
    const gap = hypot2(walkers.x[walker]! - walkers.x[cop]!, walkers.z[walker]! - walkers.z[cop]!);
    let yaw = gap > 0 ? detAtan2(walkers.x[walker]! - walkers.x[cop]!, walkers.z[walker]! - walkers.z[cop]!) : walkers.yaw[cop]!;
    // By a wall there is room behind her on some other side.
    for (let turn = 0; turn < 3 && !this.hasRoomBehind(walker, yaw); turn++) yaw += Math.PI / 2;
    walkers.yaw[walker] = yaw;
    this.cops.grip(cop);
    this.cuffingSpot(walker, yaw);
    walkers.place(cop, this.way.x, this.way.z);
    walkers.face(cop, walkers.x[walker]!, walkers.z[walker]!);
    this.cops.aimX[cop] = walkers.x[walker]!;
    this.cops.aimZ[cop] = walkers.z[walker]!;
  }

  /** Where the cop who cuffs walker `walker`, facing `yaw`, stands, into `way`. */
  private cuffingSpot(walker: number, yaw: number): void {
    const sin = detSin(yaw);
    const cos = detCos(yaw);
    this.way.x = this.walkers.x[walker]! - sin * ARREST.cuffBehind + cos * ARREST.cuffAside;
    this.way.z = this.walkers.z[walker]! - cos * ARREST.cuffBehind - sin * ARREST.cuffAside;
  }

  private hasRoomBehind(walker: number, yaw: number): boolean {
    this.cuffingSpot(walker, yaw);
    return this.walkers.straightClear(this.walkers.x[walker]!, this.walkers.z[walker]!, this.way.x, this.way.z);
  }

  /** The cuffs are on: with a station, her cop walks her to its door, or, farther than `RIDE_FROM` from it, waits with her for a patrol car (`PatrolCars.carForArrest`), they get in, he drives her there and they walk in at the door (on foot all the way when no car can be had); with none he leads her to the sidewalk node at least `ESCORT_MIN_DISTANCE` m off that is nearest a point `ESCORT_AHEAD_DISTANCE` m ahead of him. */
  escort(caseIndex: number, slot: number, seconds: number): void {
    const { table, walkers, cops } = this;
    const cop = table.holder[slot]!;
    table.mode[slot] = SUBJECT_MODE.escorted;
    table.since[slot] = seconds;
    // From half behind her he turns her way, and she is at his right hand already.
    walkers.yaw[cop] = walkers.yaw[FOOT_COP_COUNT + slot]!;
    if (this.station === null) {
      this.leadAlongStreet(caseIndex, slot, cop);
      return;
    }
    this.sendOtherCopsBack(caseIndex, cop);
    const cars = this.hooks.cars();
    const far = cars !== null && cops.gapTo(cop, this.station.x, this.station.z) > RIDE_FROM;
    const car = far ? cars.carForArrest(caseIndex, cop, walkers.x[cop]!, walkers.z[cop]!, seconds) : -1;
    if (car === -1) {
      if (far) this.hooks.carComes(slot, NO_CAR_COMES);
      this.walkToStation(slot, cop, seconds, this.station);
      return;
    }
    table.carOf[slot] = car;
    this.cameAt[slot] = -1;
    this.leadTo(slot, cop, ESCORT_TO.car, walkers.x[cop]!, walkers.z[cop]!);
    cops.leaveSidewalkFor(cop, DOOR_APPROACH);
  }

  /** Once a grid step, after the cops moved: each led-away suspect walks at her cop's right; where he has led her she is gone from the street (or in the car, or at the station's door) and he runs on for the case. */
  step(seconds: number): void {
    const { table } = this;
    for (let slot = 0; slot < table.mode.length; slot++) {
      const mode = table.mode[slot]!;
      if (this.hooks.isOut(slot)) continue;
      if (mode === SUBJECT_MODE.escorted) this.stepEscort(slot, seconds);
      else if (mode === SUBJECT_MODE.boarding || mode === SUBJECT_MODE.alighting) this.stepDoor(slot, mode, seconds);
      else if (this.isInWreck(slot)) this.stepWreck(slot, seconds);
      else if (mode === SUBJECT_MODE.conveyed && seconds - table.since[slot]! > CONVEY_GIVE_UP_SECONDS + RIDE_SLACK_SECONDS) this.hooks.cannotFinish(slot);
    }
    for (let cop = 0; cop < FOOT_COP_COUNT; cop++) if (seconds >= this.followsAt[cop]!) this.followOut(cop, seconds);
  }

  /** Whether the suspect of subject slot `slot` sits in a police car that has come to stand after a crash. */
  isInWreck(slot: number): boolean {
    return this.table.mode[slot] === SUBJECT_MODE.conveyed && this.wreckedAt[slot]! >= 0;
  }

  /** Car `carSlot` has come to stand after a crash at crowd second `seconds`, its cop dazed or hurt: the suspect it carries stays, or climbs out, at once or as her cop does on the other side. */
  crashed(carSlot: number, copHurt: boolean, seconds: number): void {
    const { table } = this;
    const cars = this.hooks.cars();
    if (cars === null) return;
    for (let slot = 0; slot < table.mode.length; slot++) {
      if (table.mode[slot] !== SUBJECT_MODE.conveyed || table.carOf[slot] !== carSlot) continue;
      this.wreckedAt[slot] = seconds;
      this.copOutAt[slot] = seconds + (copHurt ? COP_HURT_SECONDS : COP_DAZED_SECONDS);
      const does = this.hooks.breakOf(slot, copHurt);
      this.climbsAt[slot] = does === BREAK.stays ? Infinity : does === BREAK.atOnce ? seconds + CLIMB_OUT_SECONDS : this.copOutAt[slot]!;
      this.hooks.wrecked(slot, cars.carIndexOf(carSlot));
    }
  }

  /** A client heard at crowd second `seconds` that the car the arrested `subject` rides in has come to stand after a crash: what comes of it the host will say. */
  wreckHeard(subject: number, seconds: number): void {
    const slot = this.table.slotOfSubject(subject);
    if (slot < 0 || this.table.mode[slot] !== SUBJECT_MODE.conveyed) return;
    this.wreckedAt[slot] = seconds;
    this.copOutAt[slot] = Infinity;
    this.climbsAt[slot] = Infinity;
  }

  /** A client heard at crowd second `seconds` that the arrested `subject` climbed out of the wreck: here too. */
  breakHeard(subject: number, seconds: number): void {
    const slot = this.table.slotOfSubject(subject);
    if (slot < 0 || this.table.mode[slot] !== SUBJECT_MODE.conveyed) return;
    this.copOutAt[slot] = seconds + COP_DAZED_SECONDS;
    this.climbOut(slot, seconds);
  }

  private stepWreck(slot: number, seconds: number): void {
    const { table, station } = this;
    const cars = this.hooks.cars();
    if (cars === null || station === null) return;
    if (seconds >= this.climbsAt[slot]!) {
      this.climbOut(slot, seconds);
      return;
    }
    if (seconds < this.copOutAt[slot]! + (table.isPlayerSlot(slot) ? ROUND_THE_WRECK_SECONDS : 0)) return;
    this.letOut(slot, cars, station, seconds);
  }

  /** The suspect of subject slot `slot` is out of the wreck by its far back door; her cop comes after her once he can. */
  climbOut(slot: number, seconds: number): void {
    const { table, walkers, door } = this;
    const cop = table.holder[slot]!;
    const car = table.carOf[slot]!;
    if (this.hooks.cars()?.doorSpot(car, door) !== true) {
      door.x = walkers.x[cop]!;
      door.z = walkers.z[cop]!;
      door.yaw = walkers.yaw[cop]!;
    }
    walkers.place(cop, door.x, door.z);
    this.cops.carStandsAt(cop, door.x, door.z);
    this.followsAt[cop] = Math.max(seconds, this.copOutAt[slot]!) + ROUND_THE_WRECK_SECONDS;
    this.wreckOf[cop] = car;
    // The door spot faces the car: on through it, and back along it.
    const along = door.yaw + DRIVER_SIDE * (Math.PI / 2);
    const x = door.x + detSin(door.yaw) * FAR_BACK_DOOR.across - detSin(along) * FAR_BACK_DOOR.behind;
    const z = door.z + detCos(door.yaw) * FAR_BACK_DOOR.across - detCos(along) * FAR_BACK_DOOR.behind;
    walkers.place(FOOT_COP_COUNT + slot, x, z);
    walkers.yaw[FOOT_COP_COUNT + slot] = door.yaw;
    table.spotX[slot] = x;
    table.spotZ[slot] = z;
    table.carOf[slot] = -1;
    table.holder[slot] = -1;
    this.wreckedAt[slot] = -1;
    this.hooks.brokeOut(slot);
  }

  /** Cop `cop` is out of the wreck his suspect left him in, and after her, if his case is still open; the car is done with. */
  private followOut(cop: number, seconds: number): void {
    this.followsAt[cop] = Infinity;
    this.hooks.cars()?.finishRide(this.wreckOf[cop]!, seconds);
    // He may be on the street again already, his case closed, and even in the next car with somebody else.
    if (this.cops.mode[cop] !== COP_MODE.riding || this.table.mode.some((mode, slot) => mode === SUBJECT_MODE.conveyed && this.table.holder[slot] === cop)) return;
    this.cops.resume(cop);
    if (this.cops.caseOf[cop]! < 0) this.cops.release(cop);
  }

  private stepEscort(slot: number, seconds: number): void {
    const { walkers, table } = this;
    const cop = table.holder[slot]!;
    const walker = FOOT_COP_COUNT + slot;
    const yaw = walkers.yaw[cop]!;
    const cos = detCos(yaw);
    const sin = detSin(yaw);
    // Her spot is body (-escortAcross, escortAhead) in the cop's frame.
    walkers.x[walker] = walkers.x[cop]! - ARREST.escortAcross * cos + ARREST.escortAhead * sin;
    walkers.z[walker] = walkers.z[cop]! + ARREST.escortAcross * sin + ARREST.escortAhead * cos;
    walkers.yaw[walker] = yaw;
    walkers.carry(walker, walkers.speed[cop]! * CRIME_STEP_SECONDS, CRIME_STEP_SECONDS);
    this.finishEscort(slot, cop, seconds);
  }

  private finishEscort(slot: number, cop: number, seconds: number): void {
    const { table, cops, station } = this;
    const caseIndex = Math.floor(slot / SUBJECTS_PER_CASE);
    const elapsed = seconds - table.since[slot]!;
    const to = table.escortTo[slot];
    if (to === ESCORT_TO.car) {
      this.stepToCar(slot, cop, seconds);
      return;
    }
    if (this.roundsCar[slot] === 1 && station !== null) {
      this.stepRoundCar(slot, cop, elapsed, station);
      return;
    }
    const arrived = cops.gapTo(cop, cops.aimX[cop]!, cops.aimZ[cop]!) <= ESCORT_ARRIVE;
    const toStation = to === ESCORT_TO.station;
    if (!arrived && elapsed < (!toStation ? ESCORT_SECONDS : table.isPlayerSlot(slot) ? PLAYER_WALKED_SECONDS : STATION_ESCORT_SECONDS)) return;
    if (!arrived && toStation && this.hooks.cannotFinish(slot)) return;
    if ((toStation && station !== null) || table.isPlayerSlot(slot)) this.hooks.raise(caseIndex, slot);
    this.finishCustody(slot, cop, seconds);
  }

  /** Out of the car on its street side: round it to the sidewalk, then on to the station. */
  private stepRoundCar(slot: number, cop: number, elapsed: number, station: Station): void {
    const { cops, walkers, way } = this;
    if (elapsed < CAR_BOARD_SECONDS && roundCar(this.doorX[slot]!, this.doorZ[slot]!, this.doorYaw[slot]!, walkers.x[cop]!, walkers.z[cop]!, false, way)) {
      cops.aimX[cop] = way.x;
      cops.aimZ[cop] = way.z;
      return;
    }
    this.roundsCar[slot] = 0;
    this.leadTo(slot, cop, ESCORT_TO.station, station.x, station.z);
  }

  /** She is let out of the cop's hands: the crowd keeps her off the street till her next walk, and he runs on for his case. */
  private finishCustody(slot: number, cop: number, seconds: number): void {
    this.table.hold(this.table.resident[slot]!, seconds);
    this.table.free(slot);
    this.cops.resume(cop);
  }

  /** The two stand where the cuffs went on till the car has come, then he leads her to its driver's door, round the car: there they get in. It has not come in `CAR_COME_SECONDS`, or they not to its door in `CAR_BOARD_SECONDS`, or it is gone: they walk. */
  private stepToCar(slot: number, cop: number, seconds: number): void {
    const { table, cops, station } = this;
    const cars = this.hooks.cars();
    const car = table.carOf[slot]!;
    if (car === CAR_AWAITED && cars !== null && station !== null) {
      if (seconds - table.since[slot]! >= CAR_COME_SECONDS) this.walkInstead(slot, cop, seconds, cars, station);
      else this.waitHere(cop);
      return;
    }
    if (cars === null || station === null || !cars.doorSpot(car, this.door)) {
      table.carOf[slot] = -1;
      if (station !== null) this.walkToStation(slot, cop, seconds, station);
      return;
    }
    if (this.cameAt[slot]! < 0) {
      if (cars.isStill(car)) {
        this.cameAt[slot] = seconds;
        this.hooks.carComes(slot, cars.carIndexOf(car));
      } else if (seconds - table.since[slot]! >= CAR_COME_SECONDS) this.walkInstead(slot, cop, seconds, cars, station);
      else this.waitHere(cop);
      return;
    }
    if (cars.isStill(car) && cops.hasStopped(cop)) cops.leaveSidewalkFor(cop, LAST_NODE_APPROACH);
    const aim = roundCar(this.door.x, this.door.z, this.door.yaw, this.walkers.x[cop]!, this.walkers.z[cop]!, true, this.way) ? this.way : this.door;
    cops.aimX[cop] = aim.x;
    cops.aimZ[cop] = aim.z;
    if (cops.roped[cop] === 0 && cops.gapTo(cop, this.door.x, this.door.z) <= BOARD_REACH && cars.isStill(car)) {
      this.takeToDoor(slot, cop, seconds, SUBJECT_MODE.boarding, true);
      this.hooks.rode(slot, cars.carIndexOf(car));
      return;
    }
    if (seconds - this.cameAt[slot]! >= CAR_BOARD_SECONDS) this.walkInstead(slot, cop, seconds, cars, station);
  }

  /** Cop `cop` waits where he stands now: one who had to step aside for another pair does not go back to the spot they stand on (the two went round each other till the cars came). */
  private waitHere(cop: number): void {
    this.cops.aimX[cop] = this.walkers.x[cop]!;
    this.cops.aimZ[cop] = this.walkers.z[cop]!;
  }

  /** They have waited long enough: the car is let go and he walks her to the station. */
  private walkInstead(slot: number, cop: number, seconds: number, cars: ArrestCars, station: Station): void {
    cars.finishRide(this.table.carOf[slot]!, seconds);
    this.table.carOf[slot] = -1;
    this.hooks.carComes(slot, NO_CAR_COMES);
    this.walkToStation(slot, cop, seconds, station);
  }

  /** The cop and his suspect are at the car's driver's door (`this.door`) and start getting in or out (`mode`), one after the other (`car-boarding.ts`). `settles`: they walked there and take their places from where they stand; else they are there at once. */
  private takeToDoor(slot: number, cop: number, seconds: number, mode: number, settles: boolean): void {
    const { table } = this;
    this.settles[slot] = settles ? 1 : 0;
    table.mode[slot] = mode;
    table.since[slot] = seconds;
    this.doorX[slot] = this.door.x;
    this.doorZ[slot] = this.door.z;
    this.doorYaw[slot] = this.door.yaw;
    for (let who = 0; who < 2; who++) {
      const walker = who === 0 ? cop : FOOT_COP_COUNT + slot;
      this.cameX[2 * slot + who] = this.walkers.x[walker]!;
      this.cameZ[2 * slot + who] = this.walkers.z[walker]!;
      this.cameYaw[2 * slot + who] = this.walkers.yaw[walker]!;
    }
    this.cops.grip(cop);
    this.standAtDoor(slot, cop, seconds);
  }

  /** `at` and `spot` are what the suspect of subject slot `slot` (`suspect`), or her cop, does at the car's door at crowd second `seconds`. */
  private readAtDoor(slot: number, suspect: boolean, seconds: number): void {
    const { at, spot, table } = this;
    const boarding = table.mode[slot] === SUBJECT_MODE.boarding;
    const clock = seconds - table.since[slot]!;
    if (suspect) suspectAtDoor(boarding, clock, at);
    else copAtDoor(boarding, clock, at);
    const yaw = this.doorYaw[slot]!;
    const left = -DRIVER_SIDE * at.rear;
    spot.x = this.doorX[slot]! + left * detCos(yaw) - at.back * detSin(yaw);
    spot.z = this.doorZ[slot]! - left * detSin(yaw) - at.back * detCos(yaw);
    spot.yaw = yaw + at.turn;
    if (this.settles[slot] === 0 || clock >= SETTLE_SECONDS) return;
    const came = 2 * slot + (suspect ? 1 : 0);
    const share = Math.max(0, clock / SETTLE_SECONDS);
    spot.x = this.cameX[came]! + (spot.x - this.cameX[came]!) * share;
    spot.z = this.cameZ[came]! + (spot.z - this.cameZ[came]!) * share;
    spot.yaw = this.cameYaw[came]! + wrapPi(spot.yaw - this.cameYaw[came]!) * share;
  }

  /** The two walkers stand where they are by the door at crowd second `seconds`. */
  private standAtDoor(slot: number, cop: number, seconds: number): void {
    const { walkers, spot } = this;
    for (let who = 0; who < 2; who++) {
      const walker = who === 0 ? cop : FOOT_COP_COUNT + slot;
      this.readAtDoor(slot, who === 1, seconds);
      walkers.place(walker, spot.x, spot.z);
      walkers.yaw[walker] = spot.yaw;
    }
  }

  /** Row `index` of `poses` is the suspect of subject slot `slot` (`suspect`), or her cop, getting into the car or out of it at crowd second `seconds`: read at the drawn moment, not the grid's, so a clip and the step it is danced on stay together. */
  poseAtDoor(slot: number, suspect: boolean, seconds: number, poses: CrowdPoses, index: number): void {
    const { at, spot } = this;
    this.readAtDoor(slot, suspect, seconds);
    poses.x[index] = spot.x;
    poses.z[index] = spot.z;
    poses.yaw[index] = spot.yaw;
    poses.speed[index] = 0;
    poses.activity[index] = at.activity;
    poses.activityClock[index] = at.clock;
    poses.activityLeft[index] = at.left;
  }

  /** Whether the suspect of subject slot `slot` is in the car: driven off, or a player on foot through its door ahead of his cop. */
  isAboard(slot: number, seconds: number): boolean {
    const mode = this.table.mode[slot];
    return mode === SUBJECT_MODE.conveyed || (mode === SUBJECT_MODE.boarding && seconds - this.table.since[slot]! >= PLAYER_IN_SECONDS);
  }

  /** The arrested resident riding to the station in car `carIndex` of the engine's list, on its far back seat (seat 3 of `car-seats.ts`); -1 for none. */
  riderOf(carIndex: number): number {
    const { table } = this;
    const cars = this.hooks.cars();
    for (let slot = 0; cars !== null && slot < table.mode.length; slot++) if (table.mode[slot] === SUBJECT_MODE.conveyed && cars.carIndexOf(table.carOf[slot]!) === carIndex) return table.resident[slot]!;
    return -1;
  }

  /** Once a crowd step: the door of each car two are getting into or out of stands as the cop has it at crowd second `seconds`, the drawn moment (by the grid's tenth of a second it went in jumps). */
  swingDoors(seconds: number): void {
    const { table } = this;
    for (let slot = 0; slot < table.mode.length; slot++) {
      const mode = table.mode[slot]!;
      if (mode !== SUBJECT_MODE.boarding && mode !== SUBJECT_MODE.alighting) continue;
      this.hooks.cars()?.openDoor(table.carOf[slot]!, CAR_DOOR.openRad * pairDoorOpenness(mode === SUBJECT_MODE.boarding, seconds - table.since[slot]!));
    }
  }

  /** In or out of the car: when both are done they are in (off the street, the car driving off) or out (led on to the station's door). */
  private stepDoor(slot: number, mode: number, seconds: number): void {
    const { table, station } = this;
    const cars = this.hooks.cars();
    const car = table.carOf[slot]!;
    const cop = table.holder[slot]!;
    const boarding = mode === SUBJECT_MODE.boarding;
    if (cars === null || station === null) return;
    if (!this.isCarThere(slot, cars)) {
      this.leaveCar(slot, cars, station, seconds);
      return;
    }
    this.standAtDoor(slot, cop, seconds);
    if (seconds - table.since[slot]! < PAIR_SECONDS[boarding ? "boarding" : "alighting"]) return;
    cars.openDoor(car, 0);
    if (boarding) {
      // The car finds no way: they get out of it again, on every peer, and walk.
      if (cars.convey(car, station.x, station.z, seconds)) this.rideOff(slot);
      else this.letOut(slot, cars, station, seconds);
      return;
    }
    table.carOf[slot] = -1;
    cars.finishRide(car, seconds);
    if (this.wreckedAt[slot]! >= 0) {
      // Out of a wreck, not at the station: they wait for another car, or walk.
      this.wreckedAt[slot] = -1;
      this.escort(Math.floor(slot / SUBJECTS_PER_CASE), slot, seconds);
      return;
    }
    this.walkToStation(slot, cop, seconds, station);
    this.roundsCar[slot] = 1;
  }

  /** The two are in the car, off the street, and it drives off. `since` stays the second they started getting in: `letOut` reads the ride's length from it. */
  private rideOff(slot: number): void {
    const cop = this.table.holder[slot]!;
    this.wreckedAt[slot] = -1;
    this.table.mode[slot] = SUBJECT_MODE.conveyed;
    this.cops.ride(cop);
    this.sendOtherCopsBack(Math.floor(slot / SUBJECTS_PER_CASE), cop);
  }

  /** Car `carSlot` has come to the station at crowd second `seconds`, or a client heard that it let its riders out then: the suspects it carries (a client's may still be getting in) get out at its door with their cops. */
  alight(carSlot: number, seconds: number): void {
    const { table, station } = this;
    const cars = this.hooks.cars();
    if (cars === null || station === null) return;
    for (let slot = 0; slot < table.mode.length; slot++) {
      const mode = table.mode[slot]!;
      if ((mode === SUBJECT_MODE.conveyed || mode === SUBJECT_MODE.boarding) && table.carOf[slot] === carSlot) this.letOut(slot, cars, station, seconds);
    }
  }

  /** The suspect of subject slot `slot` and her cop start getting out of their car at crowd second `seconds`, where it stands: a car that has driven them nowhere has to be where they got in. */
  private letOut(slot: number, cars: ArrestCars, station: Station, seconds: number): void {
    const { table } = this;
    const car = table.carOf[slot]!;
    const driven = seconds - table.since[slot]! > PAIR_SECONDS.boarding + SHORTEST_RIDE;
    if (driven ? !cars.doorSpot(car, this.door) : !this.isCarThere(slot, cars)) {
      this.leaveCar(slot, cars, station, seconds);
      return;
    }
    this.cops.carStandsAt(table.holder[slot]!, this.door.x, this.door.z);
    this.takeToDoor(slot, table.holder[slot]!, seconds, SUBJECT_MODE.alighting, false);
    this.hooks.alighted(slot, cars.carIndexOf(car));
  }

  /** Whether the car the suspect of subject slot `slot` is getting into or out of still has its door where they started; `door` is where it has it. */
  private isCarThere(slot: number, cars: ArrestCars): boolean {
    return cars.doorSpot(this.table.carOf[slot]!, this.door) && hypot2(this.door.x - this.doorX[slot]!, this.door.z - this.doorZ[slot]!) <= CAR_MOVED;
  }

  /** Somebody drove the car off from under the two, or knocked it away: they are on foot from where they stand, and its door is his. */
  private leaveCar(slot: number, cars: ArrestCars, station: Station, seconds: number): void {
    const { table } = this;
    const car = table.carOf[slot]!;
    if (table.mode[slot] !== SUBJECT_MODE.alighting) this.hooks.alighted(slot, cars.carIndexOf(car));
    table.carOf[slot] = -1;
    cars.finishRide(car, seconds);
    this.walkToStation(slot, table.holder[slot]!, seconds, station);
  }

  /** The suspect of subject slot `slot` is let go. Driven off already (a hook's word comes up to a law step late): the car is done with. At its door, getting in or out: the door is shut as well, every peer hears that nobody rides in it, and her cop, unless he is down, is free for his case. */
  breakOff(slot: number, seconds: number): void {
    const { table } = this;
    const mode = table.mode[slot]!;
    const cars = this.hooks.cars();
    if (cars === null || (mode !== SUBJECT_MODE.boarding && mode !== SUBJECT_MODE.alighting && mode !== SUBJECT_MODE.conveyed)) return;
    const car = table.carOf[slot]!;
    cars.finishRide(car, seconds);
    if (mode === SUBJECT_MODE.conveyed) return;
    cars.openDoor(car, 0);
    if (mode === SUBJECT_MODE.boarding) this.hooks.alighted(slot, cars.carIndexOf(car));
    table.carOf[slot] = -1;
    this.cops.resume(table.holder[slot]!);
  }

  private walkToStation(slot: number, cop: number, seconds: number, station: Station): void {
    this.roundsCar[slot] = 0;
    this.table.since[slot] = seconds;
    this.table.mode[slot] = SUBJECT_MODE.escorted;
    this.leadTo(slot, cop, ESCORT_TO.station, station.x, station.z);
    // No car takes him, and nobody walks a player across the city.
    if (this.cops.gapTo(cop, station.x, station.z) > RIDE_FROM) this.hooks.cannotFinish(slot);
  }

  /** The arrest of subject slot `slot` ends here, wherever it had got to: at the station (where there is one) as if it had been walked there, the car done with and the cop free. */
  cutShort(slot: number, seconds: number): void {
    const { table, station, walkers, cops } = this;
    const cop = table.holder[slot]!;
    const car = table.carOf[slot]!;
    this.breakOff(slot, seconds);
    if (car >= 0) this.hooks.cars()?.finishRide(car, seconds);
    table.carOf[slot] = -1;
    this.wreckedAt[slot] = -1;
    if (station !== null) {
      if (cops.mode[cop] === COP_MODE.riding) walkers.place(cop, station.x, station.z);
      walkers.place(FOOT_COP_COUNT + slot, station.x, station.z);
    }
    this.hooks.raise(Math.floor(slot / SUBJECTS_PER_CASE), slot);
    this.finishCustody(slot, cop, seconds);
  }

  private leadTo(slot: number, cop: number, to: number, x: number, z: number): void {
    this.table.escortTo[slot] = to;
    this.cops.escort(cop, x, z);
  }

  private leadAlongStreet(caseIndex: number, slot: number, cop: number): void {
    const { table, graph } = this;
    if (table.carHere[caseIndex] === 1) {
      this.leadTo(slot, cop, ESCORT_TO.street, table.carX[caseIndex]!, table.carZ[caseIndex]!);
      return;
    }
    const node = this.nodeAhead(cop);
    this.leadTo(slot, cop, ESCORT_TO.street, graph.nodeX[node]!, graph.nodeZ[node]!);
  }

  /** The cops of a case whose suspects are all caught go back to patrol, but the one holding her and any other with a suspect in hand. */
  private sendOtherCopsBack(caseIndex: number, holder: number): void {
    if (!this.table.allCaught(caseIndex)) return;
    for (let index = 0; index < COPS_PER_CASE; index++) {
      const cop = this.table.copAt(caseIndex, index);
      if (cop < 0 || cop === holder || this.cops.mode[cop] === COP_MODE.grip || this.cops.mode[cop] === COP_MODE.escort) continue;
      this.sendCopBack(caseIndex, cop);
    }
  }

  private sendCopBack(caseIndex: number, cop: number): void {
    this.cops.release(cop);
    for (let index = 0; index < COPS_PER_CASE; index++) if (this.table.copAt(caseIndex, index) === cop) this.table.setCop(caseIndex, index, -1);
  }

  /** The node at least `ESCORT_MIN_DISTANCE` m from cop `cop` nearest the point `ESCORT_AHEAD_DISTANCE` m ahead of him, the lowest on a tie (any node when none is that far). */
  private nodeAhead(cop: number): number {
    const { nodeX, nodeZ } = this.graph;
    const x = this.walkers.x[cop]!;
    const z = this.walkers.z[cop]!;
    const aheadX = x + detSin(this.walkers.yaw[cop]!) * ESCORT_AHEAD_DISTANCE;
    const aheadZ = z + detCos(this.walkers.yaw[cop]!) * ESCORT_AHEAD_DISTANCE;
    let best = 0;
    let bestGap = Infinity;
    for (let node = 0; node < nodeX.length; node++) {
      const gap = hypot2(nodeX[node]! - aheadX, nodeZ[node]! - aheadZ);
      if (gap >= bestGap || hypot2(nodeX[node]! - x, nodeZ[node]! - z) < ESCORT_MIN_DISTANCE) continue;
      bestGap = gap;
      best = node;
    }
    return best;
  }
}
