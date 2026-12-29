import { hypot2 } from "../../kernel/physics-core.js";
import { ACTIVITY, ACTIVITY_SECONDS } from "../civilians/civilian-activity.ts";
import { CAR_DOOR, carDoorOpenness, type DoorSpot } from "../civilians/civilian-car-door.ts";
import type { CrowdPoses } from "../civilians/crowd-poses.ts";
import type { PathFinder } from "../civilians/walk-path.ts";
import { type CaseTable, SUBJECT_MODE } from "./case-table.ts";
import { BUST_REACH, COP_RUN_SPEED, CRIME_STEP_SECONDS, CRIME_STREAM, FLEE_REPLAN_STEPS, FOOT_COP_COUNT, MAX_SUBJECTS } from "./crime-constants.ts";
import { crimeDraw } from "./crime-draw.ts";
import type { Flight } from "./flight.ts";
import type { FootWalkers } from "./foot-walkers.ts";
import type { GetawayPorts, OffenceSource, Spot } from "./offence-source.ts";
import { roundCar } from "./round-car.ts";
import { type Edge, GETAWAY, getawayOf } from "./suspect-will.ts";

/** She goes for a car only when every cop after her is this much (m) farther from it than she is. */
const LEAD = 4;
/** This near (m) the door, with no wall between, she leaves the sidewalk for it; from this far she runs across the street to it where no car stands in her way either; this near she is at it. */
const TO_DOOR = 10;
const ACROSS_STREET = 30;
const AT_DOOR = 0.15;
/** She throws herself in this many times as fast as somebody with the time gets into a car. */
const HURRY = 2;
const BOARD_SECONDS = ACTIVITY_SECONDS.carIn / HURRY;
/** Getting round the car to its door takes her so many metres (m) more than the straight way. */
const ROUND_CAR = 4;

interface GetawayHooks {
  stepIndex(): number;
  /** The suspect of subject slot `slot` drives off in car `car` of the engine's list. */
  droveOff(caseIndex: number, slot: number, car: number): void;
}

/** The runners who go for a car (`getawayOf`, asked once a run): each runs to its driver's door, gets in and drives off. Until she is in, a cop who reaches her has her like anybody who runs. */
export class Getaways {
  private readonly table: CaseTable;
  private readonly walkers: FootWalkers;
  private readonly finder: PathFinder;
  private readonly source: OffenceSource;
  private readonly flight: Flight;
  private readonly ports: GetawayPorts | null;
  private readonly hooks: GetawayHooks;
  private readonly seed: number;
  private readonly fear: Float32Array;
  private readonly edge: Edge = { age: 0, record: false, atEnd: false };
  private readonly door: DoorSpot = { x: 0, z: 0, yaw: 0, feetY: 0, surfaceY: 0, floorY: 0 };
  private readonly way: Spot = { x: 0, z: 0 };
  /** Per subject slot: the car whose door stands open for her (-1: none). */
  private readonly opened = new Int16Array(MAX_SUBJECTS).fill(-1);
  /** Per subject slot: the car that was none for her in the end (-1: none), which she does not try again at once. */
  private readonly refused = new Int16Array(MAX_SUBJECTS).fill(-1);
  /** Who looks for a car now, and how fast (m/s) she runs, for `isClear` and `isInTime`. */
  private readonly seeker = { caseIndex: 0, x: 0, z: 0, speed: 1 };
  private readonly isClear = (x: number, z: number): boolean => hypot2(x - this.seeker.x, z - this.seeker.z) + LEAD <= this.flight.copGap(this.seeker.caseIndex, x, z);
  /** Whether she is in the car at (x, z) before the nearest cop could be at its door. */
  private readonly isInTime = (x: number, z: number): boolean => {
    const seconds = (hypot2(x - this.seeker.x, z - this.seeker.z) + ROUND_CAR) / this.seeker.speed + BOARD_SECONDS;
    return seconds * COP_RUN_SPEED + BUST_REACH <= this.flight.copGap(this.seeker.caseIndex, x, z);
  };

  constructor(parts: { table: CaseTable; walkers: FootWalkers; finder: PathFinder; source: OffenceSource; flight: Flight }, ports: GetawayPorts | null, hooks: GetawayHooks, nodeCount: number, seed: number) {
    this.table = parts.table;
    this.walkers = parts.walkers;
    this.finder = parts.finder;
    this.source = parts.source;
    this.flight = parts.flight;
    this.ports = ports;
    this.hooks = hooks;
    this.seed = seed;
    this.fear = new Float32Array(nodeCount);
  }

  /** One grid step of `pace` m toward the car, or in at its door; false, nothing done, for a runner who has no car to go for. */
  step(caseIndex: number, slot: number, pace: number, seconds: number): boolean {
    const { table, walkers, ports, door } = this;
    if (ports === null || !this.hasCar(ports, caseIndex, slot, seconds)) return false;
    const car = table.getawayCar[slot]!;
    if (!ports.holdCar(car, door)) return this.tryNext(ports, caseIndex, slot);
    const walker = FOOT_COP_COUNT + slot;
    if (table.boardedAt[slot] !== Infinity) return this.stepIn(ports, caseIndex, slot, seconds);
    const x = walkers.x[walker]!;
    const z = walkers.z[walker]!;
    const gap = hypot2(door.x - x, door.z - z);
    if (gap <= AT_DOOR) {
      if (!ports.takeWheel(car)) return this.tryNext(ports, caseIndex, slot);
      walkers.halt(walker);
      walkers.speed[walker] = 0;
      walkers.yaw[walker] = door.yaw;
      table.boardedAt[slot] = seconds;
      this.opened[slot] = car;
      return true;
    }
    if (gap <= ACROSS_STREET) {
      const aim = roundCar(door.x, door.z, door.yaw, x, z, true, this.way) ? this.way : door;
      if ((gap <= TO_DOOR || ports.isOpenGround(car, x, z, aim.x, aim.z)) && walkers.straightClear(x, z, door.x, door.z)) {
        walkers.halt(walker);
        walkers.moveToward(walker, aim.x, aim.z, pace, CRIME_STEP_SECONDS);
        return true;
      }
    }
    if (!walkers.hasRoute(walker) || this.isPlanStep(slot)) {
      if (!walkers.plan(walker, this.finder, walkers.nearestSeenNode(door.x, door.z), this.fear, 0)) return this.tryNext(ports, caseIndex, slot);
    }
    walkers.advance(walker, pace, CRIME_STEP_SECONDS);
    return true;
  }

  /** She has a car in mind, or finds one now. */
  private hasCar(ports: GetawayPorts, caseIndex: number, slot: number, seconds: number): boolean {
    const { table } = this;
    if (table.getawayCar[slot]! >= 0) return true;
    const isFirst = table.getaway[slot] === GETAWAY.unasked;
    if (isFirst) {
      const resident = table.resident[slot]!;
      this.refused[slot] = -1;
      this.source.edgeOf(resident, seconds, this.edge);
      table.getaway[slot] = getawayOf(table.nerve[slot]!, this.edge, crimeDraw(this.seed, CRIME_STREAM.getaway, resident, table.offenceTick[caseIndex]!));
    }
    if (table.getaway[slot] === GETAWAY.onFoot || (!isFirst && !this.isPlanStep(slot))) return false;
    return this.findNext(ports, caseIndex, slot);
  }

  /** The car she was after is none for her: she goes for the next one at once. */
  private tryNext(ports: GetawayPorts, caseIndex: number, slot: number): boolean {
    this.refused[slot] = this.table.getawayCar[slot]!;
    this.giveUp(slot);
    return this.findNext(ports, caseIndex, slot);
  }

  /** A car she is in before any cop is at it, else one she only reaches ahead of them. */
  private findNext(ports: GetawayPorts, caseIndex: number, slot: number): boolean {
    const { table, walkers, seeker } = this;
    const walker = FOOT_COP_COUNT + slot;
    seeker.caseIndex = caseIndex;
    seeker.x = walkers.x[walker]!;
    seeker.z = walkers.z[walker]!;
    seeker.speed = table.fleeSpeed[slot]!;
    const isBold = table.getaway[slot] === GETAWAY.any;
    let car = ports.findCar(table.resident[slot]!, seeker.x, seeker.z, isBold, this.isInTime, this.refused[slot]!);
    if (car < 0) car = ports.findCar(table.resident[slot]!, seeker.x, seeker.z, isBold, this.isClear, this.refused[slot]!);
    if (car < 0) return false;
    table.getawayCar[slot] = car;
    table.hideNode[slot] = -1;
    walkers.halt(walker);
    return true;
  }

  private isPlanStep(slot: number): boolean {
    return (this.hooks.stepIndex() + slot) % FLEE_REPLAN_STEPS === 0;
  }

  private stepIn(ports: GetawayPorts, caseIndex: number, slot: number, seconds: number): boolean {
    const { table } = this;
    if (seconds - table.boardedAt[slot]! < BOARD_SECONDS) return true;
    const car = ports.driveOff(table.getawayCar[slot]!, table.resident[slot]!);
    if (car < 0) return this.tryNext(ports, caseIndex, slot);
    this.opened[slot] = -1;
    this.hooks.droveOff(caseIndex, slot, car);
    return true;
  }

  /** The car she was after is none for her any more, or a cop has her: she runs on foot. */
  giveUp(slot: number): void {
    this.table.getawayCar[slot] = -1;
    this.table.boardedAt[slot] = Infinity;
    this.walkers.halt(FOOT_COP_COUNT + slot);
  }

  /** The doors at which somebody gets in stand as her clip has them at crowd second `seconds`; one nobody gets in at any more is shut. */
  swingDoors(seconds: number): void {
    const { table, ports, opened } = this;
    if (ports === null) return;
    for (let slot = 0; slot < opened.length; slot++) {
      const car = opened[slot]!;
      if (car < 0) continue;
      const boards = table.mode[slot] === SUBJECT_MODE.fleeing && table.boardedAt[slot] !== Infinity;
      ports.openDoor(car, boards ? CAR_DOOR.openRad * carDoorOpenness(ACTIVITY.carIn, Math.max(0, seconds - table.boardedAt[slot]!) * HURRY) : 0);
      if (!boards) opened[slot] = -1;
    }
  }

  /** Pose `index` of the suspect of subject slot `slot` who gets into a car at crowd second `seconds`; false, nothing written, for one who does not. */
  poseIn(slot: number, seconds: number, poses: CrowdPoses, index: number): boolean {
    const { table, ports, door } = this;
    if (ports === null || table.boardedAt[slot] === Infinity || !ports.holdCar(table.getawayCar[slot]!, door)) return false;
    const clock = Math.min(ACTIVITY_SECONDS.carIn, Math.max(0, seconds - table.boardedAt[slot]!) * HURRY);
    poses.x[index] = door.x;
    poses.z[index] = door.z;
    poses.yaw[index] = door.yaw;
    poses.speed[index] = 0;
    poses.activity[index] = ACTIVITY.carIn;
    poses.activityClock[index] = clock;
    poses.activityLeft[index] = ACTIVITY_SECONDS.carIn - clock;
    poses.feetY[index] = door.feetY;
    poses.surfaceY[index] = door.surfaceY;
    poses.floorY[index] = door.floorY;
    return true;
  }
}
