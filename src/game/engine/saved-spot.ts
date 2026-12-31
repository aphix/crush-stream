import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { PARKING_STORY } from "../ai/civilians/civilian-cast.ts";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR } from "../ai/civilians/civilian-constants.ts";
import { holderOf, tellerOf } from "../ai/civilians/civilian-roles.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import type { CrowdWalkers } from "../ai/civilians/crowd-walkers.ts";
import { carStandsAt } from "../ai/civilians/society-cars.ts";
import { detAtan2, hypot2 } from "../kernel/physics-core.js";
import type { BodyFrame } from "../net/body-codec.ts";
import { MOVED_POSE } from "../net/moved-props.ts";
import { KERB_SEAT, kerbSeatOf } from "../world/openworld/kerb-seat.ts";
import { residentSpotAt, type ParkingSpots } from "../world/openworld/openworld-parking.ts";
import { rightX, rightZ } from "../world/openworld/openworld-roads.ts";
import { ChairErrand } from "./chair-errand.ts";

/** The lawn chair among the course's things. */
export type ChairPorts = {
  /** Its number, -1 on a course without one. */
  index: number;
  isHeld(index: number): boolean;
  isTakenAway(index: number): boolean;
  /** Off the spot the course was laid with. */
  isOff(index: number): boolean;
  takeAway(index: number): void;
  /** Its middle and its turn into `pose` (`MOVED_POSE` numbers); false while it moves or is in somebody's hands. */
  lies(index: number, pose: Float32Array): boolean;
  /** It stands at (x, z) from now on, looking along `yaw`. */
  stand(index: number, x: number, z: number, yaw: number): void;
  isCarNear(x: number, z: number, metres: number): boolean;
};

/** What the keeper has to know of the street. */
type StreetPorts = {
  /** Whether anybody could see a thing at (x, z). */
  isSeen(x: number, z: number): boolean;
  /** Parking space `spot` is kept for resident `resident` from now on (-1: none is); false while another car has it. */
  saveSpace(spot: number, resident: number): boolean;
  /** Resident `resident`'s car waits short of the space it goes to from now on (-1: nobody's does). */
  holdCar(resident: number): void;
};

const WANTED = { nowhere: 0, space: 1, kerb: 2 } as const;
const LOOK_EVERY_S = 1;
/** One farther (m) than this from where it was put, or leaning past this (its up axis upward), is not as it was left. */
const ASTRAY_M = 1;
const UPRIGHT = 0.8;
/** It is put back this long after it was found so. */
const PUT_BACK_TICKS = TICKS_PER_GAME_HOUR / 2;
/** One that lies within this (m) of where he put it in his space is in his way there. */
const IN_THE_WAY_M = 2;
/** After a hitch he goes on no farther than he would in this long (s). */
const LONGEST_STEP_S = 0.1;
/** No chair is put where a car's middle is nearer (m). */
const CAR_ROOM_M = 2.6;

/** How far the up axis of what is turned by a pose's (x, y, z, w) rises: 1 upright, 0 on its side. */
const upOf = (pose: Float32Array): number => 1 - 2 * (pose[3]! * pose[3]! + pose[5]! * pose[5]!);

/**
 * Whoever guards his parking spot (the story `frank`). `step`, on the machine that has the city: his lawn chair stands at the kerb before his door while he guards the spot and while his car is home, or on its way there, and else in his space.
 * It is put anywhere only while nobody could see it go or come; a chair somebody has moved is put back after a while. Whoever has his space in view when he is home sees him fetch it himself (`ChairErrand`), and his car waits short of the space that long.
 */
export class SavedSpot {
  private readonly crowd: { readonly state: CityState };
  private readonly ports: ChairPorts;
  private readonly spots: ParkingSpots;
  private readonly street: StreetPorts;
  private readonly role: number;
  private readonly errand: ChairErrand;
  private readonly pose = new Float32Array(MOVED_POSE);
  private nextLook = 0;
  private seconds = 0;
  /** Where it was put, and for whom and what. */
  private x = 0;
  private z = 0;
  private wanted: number = WANTED.nowhere;
  private owner = NO_PLACE;
  /** Since when it is not as it was left; 0 while it is. */
  private strayedTick = 0;

  constructor(crowd: ConstructorParameters<typeof ChairErrand>[0], ports: ChairPorts, spots: ParkingSpots, street: StreetPorts) {
    this.crowd = crowd;
    this.ports = ports;
    this.spots = spots;
    this.street = street;
    this.errand = new ChairErrand(crowd, {
      isThere: () => this.isInSpace(),
      take: () => ports.takeAway(ports.index),
      setUp: () => this.put(this.owner, WANTED.kerb, true),
      drop: (x, z) => ports.stand(ports.index, x, z, 0),
    });
    this.role = crowd.state.stories.findIndex(({ member }) => member.key === PARKING_STORY);
  }

  step(now: number): void {
    const dt = Math.max(0, Math.min(LONGEST_STEP_S, now - this.seconds));
    this.seconds = now;
    if (this.ports.index < 0 || this.role < 0) return;
    this.errand.step(dt);
    if (now < this.nextLook) return;
    this.nextLook = now + LOOK_EVERY_S;
    this.look(tickAt(now));
  }

  /** Whose space (x, z) is in, that he keeps for himself; -1 for nobody's. */
  ownerAt(x: number, z: number): number {
    const owner = this.role < 0 ? NO_PLACE : holderOf(this.crowd.state, this.role);
    const spot = owner === NO_PLACE ? -1 : this.spaceOf(owner);
    return spot >= 0 && hypot2(this.spots.x[spot]! - x, this.spots.z[spot]! - z) < CAR_ROOM_M ? owner : -1;
  }

  /** On every machine, after the crowd is placed: with no chair upright under him he stands where he would sit. */
  settle(poses: Pick<CrowdPoses, "activity">): void {
    if (this.ports.index < 0 || this.role < 0) return;
    const { state } = this.crowd;
    const owner = holderOf(state, this.role);
    const guard = tellerOf(state, this.role);
    if (owner === NO_PLACE || !this.isOnGuard(guard)) return;
    const doing = poses.activity[guard];
    if (doing !== ACTIVITY.sit && doing !== ACTIVITY.sitDown && doing !== ACTIVITY.standUp) return;
    const seat = kerbSeatOf(state.map, state.ints[owner * RESIDENT_INT_STRIDE + RESIDENT_INT.home]!);
    if (!this.isUpright(seat[KERB_SEAT.x]!, seat[KERB_SEAT.z]!)) poses.activity[guard] = ACTIVITY.idle;
  }

  /** Whether the chair stands on its feet at (x, z), as far as this machine can tell: one that is still moving does. */
  private isUpright(x: number, z: number): boolean {
    const { pose, ports } = this;
    const { index } = ports;
    if (ports.isHeld(index) || ports.isTakenAway(index) || !ports.isOff(index)) return false;
    return !ports.lies(index, pose) || (hypot2(pose[0]! - x, pose[2]! - z) <= ASTRAY_M && upOf(pose) >= UPRIGHT);
  }

  private look(tick: number): void {
    const { ports, crowd } = this;
    const { index } = ports;
    const owner = holderOf(crowd.state, this.role);
    const wanted = owner === NO_PLACE ? WANTED.nowhere : this.wantedBy(owner, tick);
    const isSaved = this.street.saveSpace(wanted === WANTED.space ? this.spaceOf(owner) : -1, owner);
    // Laid with the course, it has stood nowhere anybody knows it from.
    const isNew = !ports.isOff(index);
    const isInHisWay = !isNew && wanted === WANTED.kerb && this.wanted === WANTED.space && owner === this.owner && this.isInSpace() && this.isInView();
    this.street.holdCar(isInHisWay && this.isFetching(owner, tick) ? owner : -1);
    if (isInHisWay || this.errand.isOut || ports.isHeld(index)) return;
    if (wanted === WANTED.nowhere) {
      if (!ports.isTakenAway(index) && (isNew || !this.isInView())) ports.takeAway(index);
      this.wanted = wanted;
      return;
    }
    if (wanted === this.wanted && owner === this.owner && !isNew && !this.isLeftAstray(tick)) return;
    if (wanted === WANTED.space && !isSaved) return;
    if (!isNew && !ports.isTakenAway(index) && this.isInView()) return;
    this.put(owner, wanted, isNew);
  }

  /** Whoever is out for the chair and right at it or at its spot, -1 for nobody. */
  get atChair(): number {
    return this.errand.atChair;
  }

  /** He is a body the others step round while he fetches it. */
  feed(walkers: CrowdWalkers): void {
    this.errand.feed(walkers);
  }

  /** The same, for the guests. */
  writePoses(out: BodyFrame, poses: CrowdPoses): void {
    this.errand.writePoses(out, poses);
  }

  /** Whether it is where he put it in his space, or not far from there. */
  private isInSpace(): boolean {
    const { pose, ports } = this;
    return !ports.isTakenAway(ports.index) && !ports.isHeld(ports.index) && ports.lies(ports.index, pose) && hypot2(pose[0]! - this.x, pose[2]! - this.z) <= IN_THE_WAY_M;
  }

  /** Whether he is out for the chair in his space, sets out for it now, or will once he is home from the drive he is on. */
  private isFetching(owner: number, tick: number): boolean {
    const { ints, map } = this.crowd.state;
    const base = owner * RESIDENT_INT_STRIDE;
    const home = ints[base + RESIDENT_INT.home]!;
    const seat = kerbSeatOf(map, home);
    if (this.errand.isOut || this.errand.isShaken || this.errand.start(owner, this.pose[0]!, this.pose[2]!, seat[KERB_SEAT.x]!, seat[KERB_SEAT.z]!)) return true;
    return carStandsAt(this.crowd.state, owner, tick) === NO_PLACE || (ints[base + RESIDENT_INT.place] === home && ints[base + RESIDENT_INT.arriveTick]! > tick);
  }

  /** Whether `guard`, he or whoever does it alone for the first time, guards the spot now, or is on his way to. */
  private isOnGuard(guard: number): boolean {
    return guard !== NO_PLACE && this.crowd.state.ints[guard * RESIDENT_INT_STRIDE + RESIDENT_INT.legPurpose] === PURPOSE.guardSpot;
  }

  /** In his space while his car stands somewhere else; at the kerb while he guards his spot and while the car is home or on the road, to or from that space. */
  private wantedBy(owner: number, tick: number): number {
    const { state } = this.crowd;
    const at = carStandsAt(state, owner, tick);
    const isAway = at !== NO_PLACE && at !== state.ints[owner * RESIDENT_INT_STRIDE + RESIDENT_INT.home];
    return isAway && !this.isOnGuard(tellerOf(state, this.role)) ? WANTED.space : WANTED.kerb;
  }

  /** The parking space he takes at home, -1 for none. */
  private spaceOf(owner: number): number {
    const { map, ints } = this.crowd.state;
    const { doorX, doorZ } = map.places[ints[owner * RESIDENT_INT_STRIDE + RESIDENT_INT.home]!]!;
    return residentSpotAt(this.spots, doorX, doorZ, owner);
  }

  /** `isNew`: whoever looks on may see it come. */
  private put(owner: number, wanted: number, isNew: boolean): void {
    const { ports, crowd, spots } = this;
    const { map, ints } = crowd.state;
    const home = ints[owner * RESIDENT_INT_STRIDE + RESIDENT_INT.home]!;
    let x = 0;
    let z = 0;
    let yaw = 0;
    if (wanted === WANTED.kerb) {
      const seat = kerbSeatOf(map, home);
      x = seat[KERB_SEAT.x]!;
      z = seat[KERB_SEAT.z]!;
      yaw = seat[KERB_SEAT.yaw]!;
    } else {
      const spot = this.spaceOf(owner);
      x = spots.x[spot]!;
      z = spots.z[spot]!;
      const heading = spots.heading[spot]!;
      yaw = detAtan2(-rightX(heading), -rightZ(heading));
      if (ports.isCarNear(x, z, CAR_ROOM_M)) return;
    }
    if (!isNew && this.street.isSeen(x, z)) return;
    ports.stand(ports.index, x, z, yaw);
    this.x = x;
    this.z = z;
    this.wanted = wanted;
    this.owner = owner;
    this.strayedTick = 0;
  }

  /** Whether anybody could see it where it lies. */
  private isInView(): boolean {
    const { pose } = this;
    return !this.ports.lies(this.ports.index, pose) || this.street.isSeen(pose[0]!, pose[2]!);
  }

  /** Whether somebody or something has moved it or thrown it over, long enough ago that he has seen to it. */
  private isLeftAstray(tick: number): boolean {
    const { pose, ports } = this;
    if (!ports.lies(ports.index, pose)) return false;
    if (hypot2(pose[0]! - this.x, pose[2]! - this.z) <= ASTRAY_M && upOf(pose) >= UPRIGHT) {
      this.strayedTick = 0;
      return false;
    }
    if (this.strayedTick === 0) this.strayedTick = Math.max(1, tick);
    return tick - this.strayedTick >= PUT_BACK_TICKS;
  }
}
