import * as THREE from "three";
import { MAX_CARS } from "../scenes/fleet.ts";
import { MAX_ACTORS } from "../scenes/seat-table.ts";
import { frontNeighbour, MAX_SEATS, scootShare, seatCount, SEAT_DRIVER, seatDoorSide, seatHip } from "../vehicle/car-seats.ts";
import { BEARING, boosterUnder, CUSHION_UNDER_HIP, seatTurn, type SeatTurn, slide } from "../vehicle/seat-body.ts";
import type { SeatRiders } from "./seat-riders.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import type { BodyStyle } from "../vehicle/car-variants.ts";
import { copDriver } from "../vehicle/ejection.ts";
import { benchPlace, driverSeat, HEAD } from "../vehicle/interior.ts";
import { PART_KIND } from "../vehicle/part-geometry.ts";
import { statureOf, type DriverLook } from "./driver-look.ts";
import { ANKLE_Y, headToEyes, JOINTS, PARTS } from "./ragdoll-body.ts";
import { LEFT_LEG } from "./dummy-rig.ts";
import { EYES_KEPT } from "./dummy-eyes.ts";
import { seatedGeometry } from "./dummy-skin.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";
import { HATCH_STOOL } from "./service-shells.ts";

/** Standing joints (`JOINTS` rows): [shoulder, elbow, hip, knee, ankle] per side, his right (-x) first; and his hips' middle. */
const LIMB_JOINTS = [
  [1, 2, 5, 6, 9],
  [3, 4, 7, 8, 10],
] as const;
/** Body parts per side: upper arm, forearm, thigh, shin, foot (`PARTS`). */
const LIMB_PARTS = [
  [2, 3, 6, 7, 10],
  [4, 5, 8, 9, 11],
] as const;
const HIP_MID = new THREE.Vector3(0, JOINTS[5]![3], 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
/** Elbow to the palm's grip on the rim (m): the forearm's 0.28 and the hand's root. */
const FOREARM_GRIP = 0.35;
/** The knee to the ankle (m): the shin's whole length. */
const SHIN_LENGTH = JOINTS[6]![3] - JOINTS[9]![3];
/** Elbows bend out and down, knees up and a little ahead. */
const ELBOW_POLE = [0.6, -1, 0] as const;
const KNEE_POLE = new THREE.Vector3(0, 1, 0.3).normalize();

/** A seated driver's twelve parts (`PARTS` order) in car space: each part's centre and turn from standing. */
interface SeatedPose {
  readonly p: readonly THREE.Vector3[];
  readonly q: readonly THREE.Quaternion[];
}

/** The share of the seat's lean his neck takes back, as a walker's does, and where it nods (standing). */
const HEAD_LEVEL = 0.9;
const SKULL_BASE = new THREE.Vector3(0, 1.55, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const _u = new THREE.Vector3();
const _v = new THREE.Vector3();

/** The middle joint of a two-bone limb from `root` toward `tip` (`a` then `b` long), bending toward `pole`, into `out`. */
function bend(out: THREE.Vector3, root: THREE.Vector3, tip: THREE.Vector3, a: number, b: number, pole: THREE.Vector3): THREE.Vector3 {
  _u.subVectors(tip, root);
  const d = Math.min(_u.length(), a + b - 1e-4);
  _u.normalize();
  const cos = (a * a + d * d - b * b) / (2 * a * d);
  _v.copy(pole).addScaledVector(_u, -_u.dot(pole)).normalize();
  return out.copy(root).addScaledVector(_u, a * cos).addScaledVector(_v, a * Math.sqrt(Math.max(0, 1 - cos * cos)));
}

/** Each style's poses, by `poseKey`. */
const poses = new WeakMap<BodyStyle, SeatedPose[]>();
const Z_AXIS = new THREE.Vector3(0, 0, 1);
/** A slumped head hangs this much further forward than the back (rad), a ducked one is tucked in this much. */
const NOD = { slumped: 0.5, ducked: 0.35 } as const;
/** A slumped man's hands hang from the shoulder: this far out, down and ahead (m); a ducked one holds them over his head, this far out, up and ahead of its middle (m). */
const HANDS = { slumped: [0.1, -0.56, 0.12], ducked: [0.09, 0.1, 0.04] } as const;
/** The elbows of raised arms point out and ahead. */
const RAISED_POLE = [0.8, -0.2, 0.6] as const;

/** Where the hands of one who sits upright are: a driver's on the wheel, a passenger's on his thighs or folded in his lap, by who he is, those of one under arrest behind his back. */
const ARMS = { wheel: 0, thighs: 1, lap: 2, cuffed: 3 } as const;
const ARMS_COUNT = 4;
/** A passenger's hand rests this share of the way from his hip to his knee, this far (m) over that line (the thigh's half-thickness and the palm's) and this far out from his middle; one folded hand lies this much higher than the other. */
const RESTING = { thighs: { along: 0.68, over: 0.1, out: 0.11 }, lap: { along: 0.62, over: 0.1, out: 0.03 }, onTop: 0.03 } as const;
/** Cuffed hands on the back (m, standing): this far out from the middle, this high, this far behind it. */
const CUFFED_AT = [0.05, 1.0, -0.13] as const;
/** The elbows of one who rests his hands point down and out, as far as the narrowest body's door lets them: further in they are in the bench's back. Those of cuffed arms point back and out. */
const RESTING_POLE = [0.8, -1, -0.1] as const;
const CUFFED_POLE = [0.5, -0.2, -1] as const;
/** By `ARMS`: where the elbows point. */
const UPRIGHT_POLES = [ELBOW_POLE, RESTING_POLE, RESTING_POLE, CUFFED_POLE] as const;

/** Which of a style's poses: upright is one for each way to hold the arms, in front, on the bench, and slid down on it (`isSunk`); ducked and slumped, each seat has its own. */
const poseKey = (seat: number, bearing: number, arms: number, isSunk: boolean): number =>
  bearing === BEARING.upright ? ARMS_COUNT * (frontNeighbour(seat) >= 0 ? 0 : 1 + Number(isSunk)) + arms : 3 * ARMS_COUNT + MAX_SEATS * (bearing - 1) + seat;

/** Where the hand on side `side` (0: his right, -x) of one who holds his arms as `arms` says is, his leg from `hip` to `knee`, the grip on that side of the wheel `wheel`; `onTorso` takes a standing point to his turned torso. One who slides down `sunk` m under a low roof has his thighs that much deeper: his hands stay over the cushion. */
function handAt(arms: number, side: number, wheel: THREE.Vector3, hip: THREE.Vector3, knee: THREE.Vector3, sunk: number, onTorso: (rest: THREE.Vector3) => THREE.Vector3): THREE.Vector3 {
  const out = side === 0 ? -1 : 1;
  if (arms === ARMS.wheel) return wheel;
  if (arms === ARMS.cuffed) return onTorso(new THREE.Vector3(out * CUFFED_AT[0], CUFFED_AT[1], CUFFED_AT[2]));
  const rest = arms === ARMS.thighs ? RESTING.thighs : RESTING.lap;
  const over = rest.over + (arms === ARMS.lap && side === 1 ? RESTING.onTop : 0);
  const thigh = knee.clone().sub(hip).normalize();
  // Square to the thigh, up and back: (0, 1, 0) with its part along the thigh taken out.
  const up = new THREE.Vector3(0, 1, 0).addScaledVector(thigh, -thigh.y).normalize();
  const middle = hip.x - out * Math.abs(JOINTS[5]![2]);
  const at = hip.clone().lerp(knee, rest.along).addScaledVector(up, over).setX(middle + out * rest.out);
  return at.setY(at.y + sunk);
}

/**
 * `style`'s driver sat on his drawn seat (`driverSeat`): hips on the H-point, back on the seat's lean, hands where `arms` (`ARMS`) has them,
 * soles on the floor ahead. Built once per style, `arms` and `bearing` (`BEARING`: ducked, his hands over his head; slumped, his arms hanging), whoever sits in `seat` as if in the driver's.
 * One who slides down on a bench as a grown-up does there (`isSunk`) has his hands on thighs that much deeper.
 * The upright pose a thrown driver can start from, so the seated one hands over without a jump.
 */
function seatedPose(style: BodyStyle, seatIndex: number, bearing: number, arms: number, isSunk: boolean): SeatedPose {
  let made = poses.get(style);
  if (made === undefined) poses.set(style, (made = []));
  const key = poseKey(seatIndex, bearing, arms, isSunk);
  if (made[key] !== undefined) return made[key];
  const seat = driverSeat(style);
  // Under 0 the bench has room to spare: who slides down there does so under a crushed roof, and his hands with him.
  const sunk = isSunk ? Math.max(0, benchPlace(style).over) : 0;
  const turn: SeatTurn = seatTurn(style, seatIndex, bearing, { forward: 0, inward: 0, down: 0 });
  // How far one who sits upright has to slide down under a low roof depends on his size too: `slide`.
  const hipAt = seat.hip.clone().setY(seat.hip.y - (bearing === BEARING.upright ? 0 : turn.down));
  const torso = new THREE.Quaternion().setFromAxisAngle(Z_AXIS, seatDoorSide(seatIndex) * turn.inward).multiply(new THREE.Quaternion().setFromAxisAngle(X_AXIS, turn.forward));
  const p = PARTS.map(() => new THREE.Vector3());
  const q = PARTS.map(() => new THREE.Quaternion());
  const stand = (k: number) => new THREE.Vector3(...PARTS[k]!.c);
  const joint = (j: number) => new THREE.Vector3(JOINTS[j]![2], JOINTS[j]![3], JOINTS[j]![4]);
  const onTorso = (rest: THREE.Vector3) => rest.sub(HIP_MID).applyQuaternion(torso).add(hipAt);
  p[0]!.copy(onTorso(stand(0)));
  q[0]!.copy(torso);
  // His eyes are on the road: the head nods level against the lean at the skull's base (about the collar his crown would rise into a low roof).
  if (bearing === BEARING.upright) q[1]!.setFromAxisAngle(X_AXIS, (1 - HEAD_LEVEL) * turn.forward);
  else q[1]!.copy(torso).multiply(new THREE.Quaternion().setFromAxisAngle(X_AXIS, bearing === BEARING.slumped ? NOD.slumped : NOD.ducked));
  p[1]!.copy(stand(1).sub(SKULL_BASE).applyQuaternion(q[1]!).add(onTorso(SKULL_BASE.clone())));
  const down = DOWN.clone().applyQuaternion(torso);
  /** Part `k` hung from joint `j` (standing `rest`) at `at`, pointing down `dir`. */
  const hang = (k: number, rest: THREE.Vector3, at: THREE.Vector3, dir: THREE.Vector3) => {
    q[k]!.setFromUnitVectors(down, dir).multiply(torso);
    p[k]!.copy(stand(k).sub(rest).applyQuaternion(q[k]!).add(at));
  };
  for (let side = 0; side < 2; side++) {
    const [shoulderJ, elbowJ, hipJ, kneeJ, ankleJ] = LIMB_JOINTS[side]!;
    const [upper, fore, thigh, shin, foot] = LIMB_PARTS[side]!;
    const out = side === 0 ? -1 : 1;
    const hip = onTorso(joint(hipJ));
    const thighLen = joint(hipJ).distanceTo(joint(kneeJ));
    const ankle = seat.feet[side]!.clone().setY(seat.feet[side]!.y + ANKLE_Y);
    const knee = bend(new THREE.Vector3(), hip, ankle, thighLen, SHIN_LENGTH, KNEE_POLE);
    const shoulder = onTorso(joint(shoulderJ));
    const upperLen = joint(shoulderJ).distanceTo(joint(elbowJ));
    const [handX, handY, handZ] = bearing === BEARING.slumped ? HANDS.slumped : HANDS.ducked;
    const grip = bearing === BEARING.upright ? handAt(arms, side, seat.grips[side]!, hip, knee, sunk, onTorso) : new THREE.Vector3(out * handX, handY, handZ).add(bearing === BEARING.slumped ? shoulder : p[1]!);
    const [poleX, poleY, poleZ] = bearing === BEARING.upright ? UPRIGHT_POLES[arms]! : bearing === BEARING.ducked ? RAISED_POLE : ELBOW_POLE;
    const elbow = bend(new THREE.Vector3(), shoulder, grip, upperLen, FOREARM_GRIP, new THREE.Vector3(out * poleX, poleY, poleZ).normalize());
    hang(upper, joint(shoulderJ), shoulder, elbow.clone().sub(shoulder).normalize());
    hang(fore, joint(elbowJ), elbow, grip.clone().sub(elbow).normalize());
    hang(thigh, joint(hipJ), hip, knee.clone().sub(hip).normalize());
    hang(shin, joint(kneeJ), knee, ankle.clone().sub(knee).normalize());
    p[foot]!.copy(stand(foot).sub(joint(ankleJ)).add(ankle));
  }
  const pose = { p, q };
  made[key] = pose;
  return pose;
}

/** The eyes of `car`'s driver as he sits upright at the wheel, in or thrown out, dressed as `look`, into `at` and (a camera's) `turn`. */
export function wheelEyes(car: DeformableCar, look: DriverLook, at: THREE.Vector3, turn: THREE.Quaternion): void {
  const pose = seatedPose(car.style, SEAT_DRIVER, BEARING.upright, ARMS.wheel, false);
  const { hip } = driverSeat(car.style);
  const size = statureOf(look);
  car.interior.updateWorldMatrix(true, false);
  car.interior.matrixWorld.decompose(_at, _turn, _scale);
  at.copy(pose.p[1]!);
  turn.copy(pose.q[1]!);
  headToEyes(at, turn);
  at.sub(hip).multiplyScalar(size).add(hip);
  at.y += (size - 1) * CUSHION_UNDER_HIP + boosterUnder(size);
  at.applyMatrix4(car.interior.matrixWorld);
  turn.premultiply(_turn);
}

/** The world frame that puts `car`'s driver, posed at the wheel, on the stool behind the hatch, turned to the kerb with his hands on the counter. */
function atHatch(car: DeformableCar): THREE.Matrix4 {
  const { hip } = driverSeat(car.style);
  return _stool.compose(_at.set(HATCH_STOOL.x, HATCH_STOOL.y, HATCH_STOOL.z), TO_KERB, _scale.set(1, 1, 1)).multiply(_hips.makeTranslation(-hip.x, -hip.y, -hip.z)).premultiply(car.group.matrixWorld);
}

/** How somebody shot at in a car holds himself: `bearingOf` (`BEARING`) and how far he is into it (0 to 1). */
type SeatBearings = { bearingOf(car: number, seat: number): number; shareOf(car: number, seat: number): number };

/** Whether `car`'s driver is in and drawn: not thrown, and his cabin is. */
function seatedShown(car: DeformableCar, seat: THREE.Object3D): boolean {
  return car.driverOut === null && cabinShown(car, seat);
}

/** Whether `car`'s front `seat` is on the car and on the camera (`CarDetail` cuts it with the cabin). */
function cabinShown(car: DeformableCar, seat: THREE.Object3D): boolean {
  if (!seat.layers.isEnabled(0)) return false;
  for (let o: THREE.Object3D | null = seat; o; o = o.parent) {
    if (!o.visible) return false;
    if (o === car.group) return true;
  }
  return false;
}

const _at = new THREE.Vector3();
const _turn = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _lean = new THREE.Quaternion();
const _bent = new THREE.Quaternion();
const _duck = { lean: 0, down: 0 };
/** A ducking head stays this far (m) ahead of the roof's rear end: the roof rolls down there, open from above until the rear glass. */
const ROOF_END_CLEAR = 0.05;

/**
 * How `style`'s driver leans further back (rad) and then slumps down (m) to bring his head `d` m lower, under a roof crushed that
 * far: he leans until his head would leave the roof's rear end or meet the cab's back wall (a short truck cab's come first), then slumps.
 */
function duck(style: BodyStyle, d: number): { lean: number; down: number } {
  _duck.lean = 0;
  _duck.down = 0;
  if (d <= 0) return _duck;
  const { recline, hip } = driverSeat(style);
  const back = Math.max(style.rearBulkhead.z, style.roofZ[0]) + HEAD.r + ROOF_END_CLEAR;
  const wall = Math.asin(THREE.MathUtils.clamp((hip.z - back) / HEAD.up, 0, 1));
  const to = Math.min(wall, Math.acos(Math.max(-1, Math.cos(recline) - d / HEAD.up)));
  _duck.lean = Math.max(0, to - recline);
  _duck.down = d - HEAD.up * (Math.cos(recline) - Math.cos(recline + _duck.lean));
  return _duck;
}

/** Passengers of the open world's own in a car farther from the camera than this (m) are not drawn: a head behind glass is a few pixels there. */
const PASSENGER_REACH = 40;
/** Slots the draw holds: as many as a `DummyMesh` counts (a bit each). Every car's driver, then the players in other seats, then the open world's passengers, while there is one left: cars far off are drawn with nobody in them. */
const SLOTS = 32;
/** A rider's slot is keyed from here, above every car index. */
const RIDER_KEY = MAX_CARS;
/** A passenger of the open world's own: from here, by her number. */
const CITY_KEY = RIDER_KEY + MAX_ACTORS;

/** Who of the open world's own sits in seat `seat` of car `car` (-1: nobody), whether she is under arrest there, and how she is dressed (`CarPeople`). */
type CitySeats = { occupantAt(car: number, seat: number): number; isHeldAt(car: number, seat: number): boolean; lookOf(resident: number): DriverLook; driverPlace?(car: number): number };
/** Where the driver of a car is: at its wheel, on his way through its body, or at the ice cream truck's hatch, facing the kerb. */
export const DRIVER_PLACE = { wheel: 0, between: 1, hatch: 2 } as const;
const TO_KERB = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2);
const _stool = new THREE.Matrix4();
const _hips = new THREE.Matrix4();
/** A passenger's way to rest his hands, one of the two for good: `who` is his number. */
const restingArms = (who: number): number => (who % 2 === 0 ? ARMS.thighs : ARMS.lap);
const _hip = { x: 0, y: 0, z: 0 };
const _from = { x: 0, y: 0, z: 0 };
const _driver = { x: 0, y: 0, z: 0 };
const _shift = new THREE.Vector3();

/**
 * Every seated driver and rider, seated while he is in: one instanced draw (`DummyMesh` on `seatedGeometry`), the figures shown packed
 * from slot 0 so the draw ends at the last of them; no shadow (the car's covers him).
 */
export class SeatedDrivers {
  readonly mesh = new DummyMesh(SLOTS, false, seatedGeometry());
  /** Slots holding a figure, from 0. */
  private drawn = 0;
  /** How far (0 to 1) whoever `shift` placed last is on his way to his own seat. */
  private settled = 1;
  /** Each slot's key (a car's index for its driver, `RIDER_KEY` + the actor for a player the seat table holds, `CITY_KEY` + the number of a passenger of the open world's) and how it is dressed. */
  private readonly keyOf = new Int16Array(SLOTS).fill(-1);
  private readonly dressed: (DriverLook | null)[] = Array.from({ length: SLOTS }, () => null);
  private readonly cops = new Uint8Array(SLOTS);

  /** How those shot at in their cars hold themselves; null where nobody is shot at. */
  bearings: SeatBearings | null = null;
  /** The car's glass is off the camera (`CarDetail.isMid`), so no one sees him there. */
  private readonly cut: (car: DeformableCar) => boolean;

  constructor(cut: (car: DeformableCar) => boolean) {
    this.cut = cut;
    this.mesh.name = "seatedDrivers";
    // The hook's sight line passes a seated figure, so no ray skins him for a hit nobody reads.
    this.mesh.raycast = () => {};
    this.mesh.castShadow = false;
    this.mesh.outdoors = false;
    this.mesh.receiveShadow = true;
  }

  /**
   * Pose the drivers of `cars` (world matrices current), dressed as `lookOf` has them, and the players `riders` seats at their own seats with their own looks; empty slots, thrown drivers,
   * cut cars, car `away` (its driver is out walking) and a car `empty` says is parked hide. `city`: the open world's own passengers, near `eye`.
   */
  sync(cars: readonly DeformableCar[], lookOf: (car: number) => DriverLook, uniform: (car: number, cop: boolean) => boolean, away = -1, empty: ((car: number, body: DeformableCar) => boolean) | null = null, riders: SeatRiders | null = null, city: CitySeats | null = null, eye: THREE.Vector3 | null = null): void {
    let s = 0;
    for (let c = 0; c < MAX_CARS; c++) {
      const car = cars[c];
      const seat = car?.partSeats[PART_KIND.seatFront];
      if (!car || !seat || c === away || (riders !== null && riders.drives(c)) || this.cut(car) || !seatedShown(car, seat) || (empty !== null && empty(c, car))) continue;
      const place = city?.driverPlace?.(c) ?? DRIVER_PLACE.wheel;
      if (place === DRIVER_PLACE.between) continue;
      _shift.set(0, 0, 0);
      this.figure(s++, c, car, uniform(c, copDriver(car)), lookOf(c), _shift, c, SEAT_DRIVER, ARMS.wheel, place === DRIVER_PLACE.hatch ? atHatch(car) : car.interior.matrixWorld);
    }
    for (let r = 0; riders !== null && r < riders.count && s < SLOTS; r++) {
      const car = cars[riders.car[r]!];
      const seat = car?.partSeats[PART_KIND.seatFront];
      if (!car || !seat || this.cut(car) || !(riders.seat[r] === SEAT_DRIVER ? seatedShown(car, seat) : cabinShown(car, seat))) continue;
      const actor = riders.actor[r]!;
      this.shift(car, riders.seat[r]!, riders.from[r]!, riders.slid[r]!);
      this.figure(s++, RIDER_KEY + actor, car, false, riders.lookOf(actor), _shift, riders.car[r]!, riders.seat[r]!, riders.seat[r] === SEAT_DRIVER ? ARMS.wheel : restingArms(actor));
    }
    if (city !== null && eye !== null) s = this.passengers(s, cars, city, eye);
    for (let k = s; k < this.drawn; k++) this.mesh.hide(k);
    this.drawn = s;
  }

  /** The open world's own in every seat but the driver's, in the slots from `slot` on; the first slot after them. */
  private passengers(slot: number, cars: readonly DeformableCar[], city: CitySeats, eye: THREE.Vector3): number {
    let s = slot;
    for (let c = 0; c < MAX_CARS; c++) {
      const car = cars[c];
      const front = car?.partSeats[PART_KIND.seatFront];
      if (!car || !front || car.group.position.distanceToSquared(eye) > PASSENGER_REACH * PASSENGER_REACH || this.cut(car) || !cabinShown(car, front)) continue;
      const seats = seatCount(car.style);
      for (let seat = SEAT_DRIVER + 1; seat < seats && s < SLOTS; seat++) {
        const resident = city.occupantAt(c, seat);
        if (resident < 0) continue;
        this.shift(car, seat, -1, 0);
        this.figure(s++, CITY_KEY + resident, car, false, city.lookOf(resident), _shift, c, seat, city.isHeldAt(c, seat) ? ARMS.cuffed : restingArms(resident));
      }
    }
    return s;
  }

  /** Into `_shift`: how far (car frame) a figure in `seat` sits from the driver's seat, `slid` s into a slide from seat `from` (-1: none). */
  private shift(car: DeformableCar, seat: number, from: number, slid: number): void {
    seatHip(car.style, SEAT_DRIVER, _driver);
    seatHip(car.style, seat, _hip);
    this.settled = from >= 0 ? scootShare(slid) : 1;
    if (from >= 0) {
      seatHip(car.style, from, _from);
      const share = this.settled;
      _hip.x = _from.x + (_hip.x - _from.x) * share;
      _hip.y = _from.y + (_hip.y - _from.y) * share;
      _hip.z = _from.z + (_hip.z - _from.z) * share;
    }
    _shift.set(_hip.x - _driver.x, _hip.y - _driver.y, _hip.z - _driver.z);
  }

  /** Slot `s` holds the figure `key` of `car`, dressed `look` (a `cop` in uniform), sat `shift` (car frame) from the driver's seat: in seat `seat` of car index `index`, his arms as `arms` (`ARMS`), ducked or slumped as `bearings` has him, a child as small as she walks. `frame` is where his seat is: the cabin's, or that of the stool at the hatch. */
  private figure(s: number, key: number, car: DeformableCar, cop: boolean, look: DriverLook, shift: THREE.Vector3, index: number, seat: number, arms: number, frame: THREE.Matrix4 = car.interior.matrixWorld): void {
    // Another figure in the slot dresses it afresh, so its bust starts at rest there.
    if (this.keyOf[s] !== key || this.cops[s] !== Number(cop) || !sameLook(this.dressed[s] ?? null, look)) {
      this.mesh.dress(s, cop, look);
      this.keyOf[s] = key;
      this.dressed[s] = look;
      this.cops[s] = Number(cop);
    }
    const size = statureOf(look);
    const lift = boosterUnder(size);
    const isOnBench = frontNeighbour(seat) < 0;
    const slid = isOnBench ? slide(car.style, -car.cabin.roofSink, size, lift) : 0;
    const isSunk = slid > 0 && slid > benchPlace(car.style).over / 2;
    const pose = seatedPose(car.style, seat, BEARING.upright, arms, isSunk);
    const into = this.bearings?.shareOf(index, seat) ?? 0;
    const bent = into > 0 ? seatedPose(car.style, seat, this.bearings!.bearingOf(index, seat), arms, isSunk) : pose;
    this.mesh.keepEyes(s, into > 0 && this.bearings!.bearingOf(index, seat) === BEARING.slumped ? EYES_KEPT.out : EYES_KEPT.awake);
    frame.decompose(_at, _turn, _scale);
    const place = driverSeat(car.style);
    const drop = duck(car.style, isOnBench ? 0 : -car.cabin.roofSink);
    // He is posed at a grown-up's size and drawn at his own after.
    if (isOnBench) drop.down = (this.settled * slid) / size;
    // Bent forward he is under a crushed roof already.
    drop.down *= 1 - into;
    _lean.setFromAxisAngle(X_AXIS, -drop.lean * (1 - into));
    // His legs (parts from LEFT_LEG on) are cut from `seatedGeometry`.
    for (let k = 0; k < LEFT_LEG; k++) {
      _p.copy(pose.p[k]!).lerp(bent.p[k]!, into).sub(place.hip).applyQuaternion(_lean).add(place.hip);
      _p.y += lift / size - drop.down;
      _p.add(shift);
      this.mesh.pose(s, k, _p.applyMatrix4(frame), _q.copy(_turn).multiply(_lean).multiply(_bent.copy(pose.q[k]!).slerp(bent.q[k]!, into)));
    }
    _p.copy(place.hip).add(shift);
    _p.y -= CUSHION_UNDER_HIP;
    _p.applyMatrix4(frame);
    this.mesh.sizeAbout(s, _p.x, _p.y, _p.z);
  }

  /** The body geometry is shared (`seatedGeometry`, on `dummyGeometry`'s attributes): only this mesh's material and instance buffers go. */
  dispose(): void {
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}

/** Two looks dress a figure alike. */
function sameLook(a: DriverLook | null, b: DriverLook): boolean {
  return (
    a !== null &&
    a.woman === b.woman &&
    a.shirt === b.shirt &&
    a.pants === b.pants &&
    a.hair === b.hair &&
    a.hat === b.hat &&
    a.mustache === b.mustache &&
    a.portly === b.portly &&
    a.outfit === b.outfit &&
    a.shades === b.shades &&
    a.face === b.face &&
    a.tie === b.tie &&
    a.accent === b.accent &&
    a.front === b.front &&
    a.gloves === b.gloves &&
    a.knitted === b.knitted &&
    a.boots === b.boots &&
    a.who === b.who &&
    a.marks === b.marks &&
    a.age === b.age
  );
}
