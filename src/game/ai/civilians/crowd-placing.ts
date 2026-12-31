import { usesFarDoor } from "./society-cars.ts";
import type { Stoops } from "../../world/openworld/openworld-stoops.ts";
import { ACTIVITY, isSittingOrRising } from "./civilian-activity.ts";
import { STATURE_OF_AGE } from "./civilian-ages.ts";
import { dayOf } from "./civilian-clock.ts";
import type { DoorSpot } from "./civilian-car-door.ts";
import { DECISION_HZ, FLAG, NO_PLACE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "./civilian-constants.ts";
import { STRIDE_RADIANS_PER_METRE } from "./civilian-crowd-constants.ts";
import { colouringOf } from "./civilian-descent.ts";
import { LegPose, legPositionAtClock } from "./civilian-leg.ts";
import { placeAnimal } from "./animal-spot.ts";
import { lookBits } from "./civilian-look-word.ts";
import { marksWord } from "./civilian-marks.ts";
import type { CrowdSeparation } from "./civilian-separation.ts";
import { drawnAgeOf, type CityState } from "./civilian-state.ts";
import { ActivityReading, type readActivityAtClock } from "./society-activity.ts";
import type { CrowdPoses } from "./crowd-poses.ts";
import { HOUSE_CLOTHES, OUTING_WEAR, outingWear, marksOfWorn, WORN_IN_VIEW, wornOf } from "./winter-wear.ts";

/** Where the driver's door of resident `resident`'s car stands (the spot and facing of a person at it, her feet's height there, her seat top's and her soles' on the cabin floor), filled for activity `code` (`ACTIVITY.carIn` or `carOut`); false when she has no car to be at. */
export type DriverDoors = (resident: number, code: number, out: DoorSpot) => boolean;

/** Where somebody stands on the bonnet of the car parked nearest (x, z), her feet's height there and the way the car faces; false when none stands near. */
export type Bonnets = (x: number, z: number, out: DoorSpot) => boolean;

/** Fills the crowd's poses from the brain's rows at a crowd time: each resident's spot, facing, walk and what she is doing. */
export class CrowdPlacing {
  /** 1 for a resident walking or flinching on a leg that is not a door's spur: the ones `Stoops.keepOut` moves. */
  readonly laneWalking: Uint8Array;
  /** The way a walker of the lanes goes (`Stoops.keepOut`): along the graph's edge she is on, of any length; whichever way she faces. */
  readonly wayX: Float32Array;
  readonly wayZ: Float32Array;
  /** For someone on a door's spur (`CrowdPoses.onSpur`): the metres of it between her and its street end as she walks it, -1 as she stands on it and for an animal. */
  readonly spurLeft: Float32Array;
  /** 1 for a resident standing at a stoop's door or flinching on its spur: the ones `Stoops.keepOn` holds on the stone. */
  readonly doorStanding: Uint8Array;
  /** The tick each resident's marks were last read at: they are asked for once a tick, not every frame. */
  private readonly marksTick: Int32Array;
  private dressedTick = -1;
  /** In a city just joined, until its people are first dressed here: who may be in view on the host's machine (`CityState.worn`). */
  private inView: Uint8Array | null = null;
  private dressedWeather = 0;
  private readonly door: DoorSpot = { x: 0, z: 0, yaw: 0, feetY: 0, surfaceY: 0, floorY: 0 };
  private readonly pose = new LegPose();
  /** Of the class, not a literal like it: with two shapes of reading V8 boxes the numbers `readActivity` writes into it, for everybody asked about. */
  private readonly reading = new ActivityReading();

  constructor(capacity: number) {
    this.laneWalking = new Uint8Array(capacity);
    this.wayX = new Float32Array(capacity);
    this.wayZ = new Float32Array(capacity);
    this.spurLeft = new Float32Array(capacity);
    this.doorStanding = new Uint8Array(capacity);
    this.marksTick = new Int32Array(capacity).fill(-1);
  }

  /** `poses` and the brain spots of `separation` for crowd time `seconds`; `driverDoors`, `bonnets`, `stoops` and `activityReader` are the crowd's. */
  fillPoses(seconds: number, state: CityState, poses: CrowdPoses, separation: CrowdSeparation, driverDoors: DriverDoors | null, bonnets: Bonnets | null, stoops: Stoops | null, activityReader: typeof readActivityAtClock): void {
    const { ints, floats } = state;
    const { yaw, stride, speed, shown, feetY, surfaceY } = poses;
    const { present, fixed, brainX, brainZ, velocityX, velocityZ } = separation;
    const pose = this.pose;
    const reading = this.reading;
    reading.clock = seconds;
    const door = this.door;
    const { nodeX, nodeZ } = state.map.graph;
    const tick = Math.floor(seconds * DECISION_HZ);
    const day = dayOf(tick, state.startHour);
    const isAnew = this.isAnew(state, tick);
    if (tick !== this.dressedTick) this.dressToGoOut(state, poses, tick, isAnew);
    for (let resident = 0; resident < state.capacity; resident++) {
      const intBase = resident * RESIDENT_INT_STRIDE;
      const isSeen = mayBeInView(state, resident, poses, tick);
      shown[resident] = 0;
      poses.abed[resident] = 0;
      poses.lying[resident] = 0;
      present[resident] = 0;
      poses.onSpur[resident] = 0;
      this.laneWalking[resident] = 0;
      this.doorStanding[resident] = 0;
      // Told before anyone is found to be hidden: whoever is thrown or stood from where nobody saw her is drawn at her own age.
      // A year older only where nobody sees her grow: at midnight she would gain 6 cm in one frame. A clock somebody moved is another day.
      if (!isSeen || isAnew) poses.age[resident] = drawnAgeOf(state, resident, day);
      const age = poses.age[resident]!;
      if (ints[intBase + RESIDENT_INT.species] !== SPECIES.person) {
        pose.clock = seconds;
        this.laneWalking[resident] = placeAnimal(state, resident, pose, poses, separation, stoops) ? 1 : 0;
        this.wayX[resident] = pose.dirX;
        this.wayZ[resident] = pose.dirZ;
        this.spurLeft[resident] = -1;
        continue;
      }
      activityReader(state, resident, reading);
      if (reading.hidden) continue;
      if (reading.abed) {
        if (poses.atWheel[resident] === 0) this.layAbed(resident, state, poses);
        continue;
      }
      const walkSpeed = floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
      const atCar = reading.code === ACTIVITY.carIn || reading.code === ACTIVITY.carOut;
      if (atCar) {
        if (driverDoors === null || !driverDoors(resident, reading.code, door)) continue;
        brainX[resident] = door.x;
        brainZ[resident] = door.z;
        velocityX[resident] = 0;
        velocityZ[resident] = 0;
        yaw[resident] = door.yaw;
        speed[resident] = 0;
        stride[resident] = 0;
        feetY[resident] = door.feetY;
        surfaceY[resident] = door.surfaceY;
        poses.floorY[resident] = door.floorY;
        poses.farDoor[resident] = usesFarDoor(state, resident) ? 1 : 0;
      } else if (reading.placed) {
        brainX[resident] = reading.x;
        brainZ[resident] = reading.z;
        velocityX[resident] = 0;
        velocityZ[resident] = 0;
        yaw[resident] = reading.yaw;
        speed[resident] = reading.speed;
        stride[resident] = (reading.walked * STRIDE_RADIANS_PER_METRE) / STATURE_OF_AGE[age]!;
        if (stoops !== null && reading.fromNode >= 0) {
          poses.onSpur[resident] = stoops.leadsToDoor(reading.fromNode, reading.toNode) ? 1 : 0;
          this.doorStanding[resident] = poses.onSpur[resident] === 1 && !reading.fixed ? 1 : 0;
          this.laneWalking[resident] = poses.onSpur[resident] === 0 && reading.fromNode !== reading.toNode ? 1 : 0;
          this.spurLeft[resident] = -1;
          this.wayX[resident] = nodeX[reading.toNode]! - nodeX[reading.fromNode]!;
          this.wayZ[resident] = nodeZ[reading.toNode]! - nodeZ[reading.fromNode]!;
        }
      } else {
        const onLeg = ints[intBase + RESIDENT_INT.pathCount]! > 0 && seconds >= ints[intBase + RESIDENT_INT.departTick]! / DECISION_HZ && seconds < ints[intBase + RESIDENT_INT.arriveTick]! / DECISION_HZ;
        if (!onLeg) continue;
        pose.clock = seconds;
        if (!legPositionAtClock(state, resident, pose)) continue;
        poses.onSpur[resident] = stoops !== null && stoops.leadsToDoor(pose.from, pose.to) ? 1 : 0;
        this.laneWalking[resident] = poses.onSpur[resident] === 1 ? 0 : 1;
        if (stoops !== null) {
          this.wayX[resident] = pose.dirX;
          this.wayZ[resident] = pose.dirZ;
        }
        if (poses.onSpur[resident] === 1) {
          const spurX = nodeX[pose.to]! - nodeX[pose.from]!;
          const spurZ = nodeZ[pose.to]! - nodeZ[pose.from]!;
          this.spurLeft[resident] = Math.sqrt(spurX * spurX + spurZ * spurZ) * (stoops!.leadsToDoor(pose.from, pose.from) ? 1 - pose.along : pose.along);
        }
        brainX[resident] = pose.x;
        brainZ[resident] = pose.z;
        velocityX[resident] = pose.dirX * pose.speed;
        velocityZ[resident] = pose.dirZ * pose.speed;
        yaw[resident] = pose.yaw;
        speed[resident] = Math.abs(pose.speed);
        stride[resident] = (walkSpeed * (seconds - ints[intBase + RESIDENT_INT.departTick]! / DECISION_HZ) * STRIDE_RADIANS_PER_METRE) / STATURE_OF_AGE[age]!;
      }
      shown[resident] = 1;
      present[resident] = 1;
      fixed[resident] = reading.fixed || atCar ? 1 : 0;
      this.describe(resident, atCar, state, poses);
      if (reading.onCar > 0 && bonnets !== null && bonnets(reading.x, reading.z, door)) this.liftOntoCar(resident, poses, separation);
      if (this.marksTick[resident] === tick) continue;
      this.marksTick[resident] = tick;
      poses.marks[resident] = marksWord(state, resident, tick) | (poses.marks[resident]! & OUTING_WEAR);
    }
  }

  /** Whether somebody moved the clock or picked the weather since the last step. */
  private isAnew(state: CityState, tick: number): boolean {
    return this.dressedTick < 0 || Math.abs(tick - this.dressedTick) > DECISION_HZ || state.weather !== this.dressedWeather;
  }

  /** For who joins now: what everybody has on, and who may be in view. */
  noteWorn(state: CityState, poses: CrowdPoses): void {
    for (let resident = 0; resident < state.capacity; resident++) state.worn[resident] = wornOf(poses.marks[resident]!, mayBeInView(state, resident, poses, state.nextTick));
  }

  /** Everybody has on what the host said, in a city that was just joined. */
  wearAsHost(state: CityState, poses: CrowdPoses): void {
    for (let resident = 0; resident < state.capacity; resident++) poses.marks[resident] = marksOfWorn(state.worn[resident]!);
    this.inView = state.worn.map((worn) => worn & WORN_IN_VIEW);
  }

  /** Whoever may be in view keeps on what she has, unless somebody moved the clock or picked the weather. */
  private dressToGoOut(state: CityState, poses: CrowdPoses, tick: number, isAnew: boolean): void {
    const { marks } = poses;
    this.dressedTick = tick;
    this.dressedWeather = state.weather;
    const { inView } = this;
    this.inView = null;
    for (let resident = 0; resident < state.capacity; resident++) {
      const base = resident * RESIDENT_INT_STRIDE;
      if (state.ints[base + RESIDENT_INT.alive] === 0 || state.ints[base + RESIDENT_INT.species] !== SPECIES.person) continue;
      // Nobody is drawn here yet in a city just joined: who is in view the host has said.
      if (inView !== null ? inView[resident] !== 0 : !isAnew && mayBeInView(state, resident, poses, tick)) continue;
      marks[resident] = (marks[resident]! & ~OUTING_WEAR) | outingWear(state, resident, tick);
    }
  }

  /** Somebody who came out of a car this instant (`isOutOfCar`) is placed beside it at crowd time `seconds`, on ground `groundY`, before the next step places everybody: a body can be stood for her and a strike take her there. */
  standOut(resident: number, seconds: number, state: CityState, poses: CrowdPoses, groundY: number, activityReader: typeof readActivityAtClock): void {
    const reading = this.reading;
    reading.clock = seconds;
    activityReader(state, resident, reading);
    this.dress(resident, seconds, state, poses);
    this.describe(resident, false, state, poses);
    poses.x[resident] = reading.x;
    poses.z[resident] = reading.z;
    poses.yaw[resident] = reading.yaw;
    poses.speed[resident] = 0;
    poses.stride[resident] = 0;
    poses.feetY[resident] = groundY;
    poses.shown[resident] = 1;
  }

  /** What `resident` looks like at crowd time `seconds`, for one drawn where her row does not have her. */
  dress(resident: number, seconds: number, state: CityState, poses: CrowdPoses): void {
    const tick = Math.floor(seconds * DECISION_HZ);
    if (!mayBeInView(state, resident, poses, tick)) poses.age[resident] = drawnAgeOf(state, resident, dayOf(tick, state.startHour));
    poses.look[resident] = lookBits(state.seed, state.ints, resident * RESIDENT_INT_STRIDE);
    poses.colouring[resident] = colouringOf(state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.descent]!);
    poses.marks[resident] = marksWord(state, resident, tick) | (poses.marks[resident]! & OUTING_WEAR);
  }

  /** Someone asleep, from the reading just taken: drawn in her bed and nowhere in the street's way. */
  private layAbed(resident: number, state: CityState, poses: CrowdPoses): void {
    const reading = this.reading;
    this.describe(resident, false, state, poses);
    poses.abed[resident] = 1;
    // Nobody changes for a cell's bunk.
    if ((state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! & FLAG.custody) === 0) poses.marks[resident] = poses.marks[resident]! | HOUSE_CLOTHES;
    poses.x[resident] = reading.x;
    poses.z[resident] = reading.z;
    poses.yaw[resident] = reading.yaw;
    poses.speed[resident] = 0;
    poses.stride[resident] = 0;
    poses.feetY[resident] = reading.floorY;
  }

  /** She steps up onto the bonnet `door` has, from the pavement: `ActivityReading.onCar` of the way there. */
  private liftOntoCar(resident: number, poses: CrowdPoses, separation: CrowdSeparation): void {
    const { door, reading } = this;
    separation.brainX[resident] = reading.x + (door.x - reading.x) * reading.onCar;
    separation.brainZ[resident] = reading.z + (door.z - reading.z) * reading.onCar;
    poses.feetY[resident] = door.feetY * reading.onCar;
    if (reading.onCar === 1) poses.yaw[resident] = door.yaw;
  }

  /** Once she is placed: who she is and what she is doing, from the reading of her activity just taken. */
  private describe(resident: number, atCar: boolean, state: CityState, poses: CrowdPoses): void {
    const { look, activity, activityClock, activityLeft, partner, surfaceY, feetY } = poses;
    const reading = this.reading;
    look[resident] = lookBits(state.seed, state.ints, resident * RESIDENT_INT_STRIDE);
    poses.colouring[resident] = colouringOf(state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.descent]!);
    activity[resident] = reading.code;
    activityClock[resident] = reading.sinceSeconds;
    activityLeft[resident] = reading.leftSeconds;
    partner[resident] = reading.partner;
    poses.ball[resident] = reading.ball;
    if (!atCar) {
      feetY[resident] = reading.feetY;
      surfaceY[resident] = reading.surfaceY;
    }
  }
}

/** Whether `resident` was drawn at the last step, sits in a car, lies hurt or is in the police's hands. */
function mayBeInView({ ints }: CityState, resident: number, { shown, atWheel }: CrowdPoses, tick: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  if (shown[resident] === 1 || atWheel[resident] === 1 || (ints[base + RESIDENT_INT.flags]! & (FLAG.custody | FLAG.hurt)) !== 0) return true;
  return ints[base + RESIDENT_INT.carOwner] !== NO_PLACE && tick > ints[base + RESIDENT_INT.departTick]! && tick <= ints[base + RESIDENT_INT.arriveTick]!;
}

/** Every civilian who walks a stoop's door spur, or sits down on its treads, sits there or gets up from them, stands at the step under her: she leaves her door at the sill's height, goes down to the street, and the reverse coming home; a sitter is at her tread's height from her first frame to her last, so she neither drops into the steps as she sits nor as she rises. */
export function liftWalkers(stoops: Stoops | null, poses: CrowdPoses, separation: CrowdSeparation): void {
  if (stoops === null) return;
  const { x, z, feetY, shown, onSpur, activity } = poses;
  for (let resident = 0; resident < separation.capacity; resident++) {
    // Whoever is up somewhere already (in a chair on a roof) stands where her reading has her: no stoop is under her.
    if (shown[resident] === 1 && feetY[resident] === 0 && (onSpur[resident] === 1 || isSittingOrRising(activity[resident]!))) stoops.liftFeet(x, z, feetY, resident);
  }
}

/** The residents the overlay moved off the spot `separate` drew (the law's suspects, running or led) are kept out of the stoops like the lane's walkers, unless the overlay marked them `onSpur` (the law's walkers, on the graph: lifted, not moved): the rest still stand where `separate` left them and are not touched. */
export function keepOverlaidOut(stoops: Stoops | null, poses: CrowdPoses, separation: CrowdSeparation): void {
  if (stoops === null) return;
  const { x, z, shown, onSpur } = poses;
  const { drawX, drawZ } = separation;
  for (let resident = 0; resident < separation.capacity; resident++) {
    if (shown[resident] === 0 || onSpur[resident] === 1 || (x[resident] === drawX[resident] && z[resident] === drawZ[resident])) continue;
    stoops.keepOut(x, z, resident, null, null);
  }
}
