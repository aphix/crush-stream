import * as THREE from "three";
import { COP_LOOK } from "../ai/openworld-crime/crime-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import { dayOf, tickAt } from "../ai/civilians/civilian-clock.ts";
import { placeNow } from "../ai/civilians/civilian-leg.ts";
import { ageOf, isOffStreet } from "../ai/civilians/civilian-state.ts";
import { isAsleep } from "../ai/civilians/society-awake.ts";
import { isFreePerson } from "../ai/civilians/society-reactions.ts";
import { hash01 } from "../kernel/scalar.ts";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import type { OpenWorldTraffic } from "../ai/openworld-traffic/openworld-traffic.ts";
import { dressOfLook } from "../present/civilian-dress.ts";
import type { DriverLook } from "../present/driver-look.ts";
import { blankStrike, felled, type FigureStrike } from "../scenes/figure-strike.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { frontNeighbour, SEAT_DRIVER, seatDoorSide } from "../vehicle/car-seats.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { copDriver } from "../vehicle/ejection.ts";
import { doorSpot } from "./onfoot-doors.ts";
import type { OpenWorldBodies } from "./openworld-bodies.ts";

/** What putting somebody out of a car asks of the open world, on the machine that runs it. */
type OutWorld = {
  crowd: CivilianCrowd;
  traffic: OpenWorldTraffic;
  bodies: OpenWorldBodies | null;
  car: DeformableCar;
  /** The x sign of a door of car `carIndex` with room to come out by, `side`'s first (the far one too for a front seat: `mayCross`); 0 for none. */
  exitSide(carIndex: number, side: number, mayCross: boolean): number;
  /** Who is drawn at the wheel of car `carIndex` when no resident is. */
  driverLook(carIndex: number): DriverLook;
  throwFigure(strike: FigureStrike, look: DriverLook): number;
  eyeX: number;
  eyeZ: number;
};

const NOBODY = -1;
/** The age (years) from which somebody can have been driving. */
const GROWN_UP = 18;
/** Somebody hauled out lands with this share of what a punch that fells gives; one who falls out limp has less. */
const HAULED_SHARE = 0.45;
const LIMP_SHARE = 0.2;
/** A car faster than this (m/s) as its driver leaves rolls out; a slower one stands on its brakes. */
const ROLLS_SPEED = 0.5;

const _spot = new THREE.Vector3();
const _away = new THREE.Vector3();

/** How the one who came out at `_spot` leaves the car: along `_away` with the car's own speed, softly. */
function outStrike(who: number, car: DeformableCar, share: number): FigureStrike {
  const strike = felled(who, _spot.x, _spot.y, _spot.z, _away.x, _away.z, blankStrike());
  strike.vx = Math.fround(strike.vx * share + car.velocity.x);
  strike.vy = Math.fround(strike.vy * share);
  strike.vz = Math.fround(strike.vz * share + car.velocity.z);
  strike.wx = Math.fround(strike.wx * share);
  strike.wz = Math.fround(strike.wz * share);
  return strike;
}

/** The one at the wheel is gone: the trip is over, the car nobody's, and it rolls out (`DeformableCar.driverOut`) or stands. */
function leaveWheel(world: OutWorld, carIndex: number, side: number): void {
  const { car } = world;
  world.traffic.abandon(carIndex);
  if (car.driverOut === null && car.velocity.length() > ROLLS_SPEED) car.driverOut = side === DRIVER_SIDE ? "doorL" : "doorR";
}

/** Somebody to have been at the wheel of car `carIndex`, whose driver the city's rows do not name: a grown-up at home and awake whom nobody sees, -1 for none. The search starts elsewhere for each car and each minute, so it is not always the same one. */
function standIn(crowd: CivilianCrowd, carIndex: number): number {
  const { state, poses } = crowd;
  const tick = tickAt(crowd.crowdSeconds);
  const day = dayOf(tick, state.startHour);
  const from = Math.floor(hash01(carIndex, Math.floor(crowd.crowdSeconds / 60)) * state.capacity);
  for (let step = 0; step < state.capacity; step++) {
    const resident = (from + step) % state.capacity;
    if (poses.shown[resident] === 1 || !isFreePerson(state, resident) || ageOf(state, resident, day) < GROWN_UP) continue;
    if (placeNow(state, resident, tick) === state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.home] && !isOffStreet(state, resident, tick) && !isAsleep(state, resident, tick)) return resident;
  }
  return NOBODY;
}

/** `OpenWorldDirector.putOut` for a car nobody of the players drives. */
export function putOut(world: OutWorld, carIndex: number, seat: number, how: number, at: { x: number; z: number } | null): number {
  const { crowd, traffic, car } = world;
  const named = traffic.occupantAt(carIndex, seat);
  if (named < 0 && (seat !== SEAT_DRIVER || traffic.isEmptyCar(carIndex))) return NOBODY;
  const resident = named >= 0 || traffic.isOnDuty(carIndex) ? named : standIn(crowd, carIndex);
  const thrownAlready = seat === SEAT_DRIVER && car.driverOut !== null;
  const own = seatDoorSide(seat);
  const room = world.exitSide(carIndex, own, frontNeighbour(seat) >= 0);
  const side = room === 0 ? own : room;
  doorSpot(car, _spot, side, seat);
  if (at !== null) {
    _spot.x = at.x;
    _spot.z = at.z;
  }
  _away.set(side, 0, 0).applyQuaternion(car.group.quaternion).setY(0).normalize();
  if (seat === SEAT_DRIVER) leaveWheel(world, carIndex, side);
  const strike = outStrike(resident, car, how === OUT_HOW.fell ? LIMP_SHARE : HAULED_SHARE);
  if (resident < 0) {
    // Nobody of the city's rows (a cop, the ambulance's or the bus's driver): a figure dressed as he was drawn lies there.
    const look = { ...world.driverLook(carIndex) };
    if (copDriver(car)) dressOfLook(COP_LOOK, look);
    if (!thrownAlready) world.throwFigure(strike, look);
    return NOBODY;
  }
  crowd.putOut(resident, how, _spot, _away);
  if (how === OUT_HOW.fell) crowd.fellOut(resident, strike, thrownAlready);
  else if (how === OUT_HOW.pulled) world.bodies?.tumble(crowd.poses, resident, world.eyeX, world.eyeZ, strike);
  return resident;
}
