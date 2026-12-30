import { detCos, detSin } from "../../kernel/physics-core.js";

/** What traffic asks of the open world's sight field (`present/openworld-sight.ts`, which satisfies this shape; the ai layer cannot name it). */
export type TrafficSight = {
  /** Seconds a thing stays drawn after no eye saw it. */
  readonly hideGrace: number;
  /** Reserves `count` consecutive ids for this caller; returns the first. */
  claim(count: number): number;
  /** Whether any local eye sees a body of `radius` m at (x, z); stamps the id as seen when so, at second `at` (default: the field's own wall clock). `byGuests`: also when any player could see it from where he is, whichever way he looks. */
  observe(id: number, x: number, z: number, radius: number, at?: number, byGuests?: boolean): boolean;
  /** Seconds from when `id` was last seen to `at`, on the clock it was observed by (0 before it was ever observed). Traffic counts in crowd seconds: by the wall clock a slow machine put a car away at an earlier crowd second than a fast one. */
  unseenFor(id: number, at?: number): number;
  reset(id: number): void;
  /** Gives back the ids `first` to `first + count - 1` of a claim, for the next claim to reuse. */
  release(first: number, count: number): void;
  /** Whether a player's car is within `radius` m of (x, z). */
  near(x: number, z: number, radius: number): boolean;
};

/** Residents on a drive leg right now, filled by the society each tick: `count` entries of resident, the place they set out from, the place they drive to and the crowd second they are due there. */
type DriveLegs = { count: number; resident: Int32Array; fromPlace: Int32Array; toPlace: Int32Array; arriveSeconds: Float64Array };

/** Residents' cars standing at a place's kerb (those not on a drive leg), filled by the society each tick. */
export type ParkedResidentCars = { count: number; resident: Int32Array; place: Int32Array };

/** What the society tells traffic of its residents' cars; `aboard`: who sits in which seat of whose car, and who drives car `carIndex` about town (absent: nobody is known). */
export type CommuterFeed = { legs: DriveLegs; parked: ParkedResidentCars; aboard?: { at(owner: number, seat: number): number; about(carIndex: number): number } };

/** The people on the streets, as the crowd draws them (`CrowdPoses` is one), each walking the way of its `yaw` at `speed` m/s: a car stops for any shown one on its way. */
export type PeopleField = { readonly count: number; readonly x: Float32Array; readonly z: Float32Array; readonly yaw: Float32Array; readonly speed: Float32Array; readonly shown: Uint8Array };

/** The bodies on foot the crowd makes room for (`CrowdWalkers` is one: the players, standing or lying, the foot cops and the medics), each of the first `count` there and on the move at `velocityX`, `velocityZ` (m/s): a car stops for one on its way as for a person. */
export type WalkerField = { readonly count: number; readonly x: Float32Array; readonly z: Float32Array; readonly velocityX: Float32Array; readonly velocityZ: Float32Array };

/** `clearAhead` for the shown people of `field` as they will be when somebody going `pace` m/s is `near` m short of them, at the pace and the way each walks now. */
export function clearAheadThen(field: PeopleField | null, x: number, z: number, yaw: number, look: number, side: number, pace: number, near: number): number {
  if (field === null) return look;
  const forwardX = detSin(yaw);
  const forwardZ = detCos(yaw);
  let clear = look;
  for (let index = 0; index < field.count; index++) {
    if (field.shown[index] === 0) continue;
    const dx = field.x[index]! - x;
    const dz = field.z[index]! - z;
    // Nobody walks farther meanwhile than somebody runs in the time to the end of the look.
    if (Math.abs(dx) > 2 * look || Math.abs(dz) > 2 * look) continue;
    const now = dx * forwardX + dz * forwardZ;
    const walks = field.speed[index]! * (Math.max(0, now - near) / pace);
    // Too far aside or ahead to come before it whichever way they walk, which costs no sine to see.
    if (Math.abs(dx * forwardZ - dz * forwardX) > side + walks || now > clear + walks || now + walks < 0) continue;
    const thenX = dx + walks * detSin(field.yaw[index]!);
    const thenZ = dz + walks * detCos(field.yaw[index]!);
    const ahead = thenX * forwardX + thenZ * forwardZ;
    if (ahead > 0 && ahead < clear && Math.abs(thenX * forwardZ - thenZ * forwardX) < side) clear = ahead;
  }
  return clear;
}

/** `clearAheadThen` for the bodies on foot of `field`. */
export function walkersAheadThen(field: WalkerField | null, x: number, z: number, yaw: number, look: number, side: number, pace: number, near: number): number {
  if (field === null) return look;
  const forwardX = detSin(yaw);
  const forwardZ = detCos(yaw);
  let clear = look;
  for (let index = 0; index < field.count; index++) {
    const dx = field.x[index]! - x;
    const dz = field.z[index]! - z;
    const later = Math.max(0, dx * forwardX + dz * forwardZ - near) / pace;
    const thenX = dx + field.velocityX[index]! * later;
    const thenZ = dz + field.velocityZ[index]! * later;
    const ahead = thenX * forwardX + thenZ * forwardZ;
    if (ahead > 0 && ahead < clear && Math.abs(thenX * forwardZ - thenZ * forwardX) < side) clear = ahead;
  }
  return clear;
}

/** How far (m) ahead of (x, z) along `yaw` the nearest of `field` is (those not `shown` left out) that stands within `side` m of that line; `look` with none nearer. */
export function clearAhead(field: Pick<WalkerField, "count" | "x" | "z"> | null, shown: Uint8Array | null, x: number, z: number, yaw: number, look: number, side: number): number {
  if (field === null) return look;
  const forwardX = detSin(yaw);
  const forwardZ = detCos(yaw);
  let clear = look;
  for (let index = 0; index < field.count; index++) {
    if (shown !== null && shown[index] === 0) continue;
    const dx = field.x[index]! - x;
    const dz = field.z[index]! - z;
    const ahead = dx * forwardX + dz * forwardZ;
    if (ahead > 0 && ahead < clear && Math.abs(dx * forwardZ - dz * forwardX) <= side) clear = ahead;
  }
  return clear;
}
