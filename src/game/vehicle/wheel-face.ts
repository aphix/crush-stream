import type { DeformableCar } from "./car.ts";
import { ACC, body, CLIMB_NY, CONTACTS, give, GRIP, N, _s, S_J, S_JD, _tn, TYRE, _x } from "./car-air-body.ts";
import { hubsUnderBody, ROW_WHEEL } from "./car-air-points.ts";
import { carClass, CLASSES, drivenAxles } from "./vehicle-classes.ts";
import { MU_TYRE } from "../world/surfaces.ts";

/** The face law's state for the slice: the engine's impulse the faces may still take, the part of it the road never had, the nose (plan) and the gear's way along it. */
const LEFT_TO_GIVE = 0;
const SPARE = 1;
const NOSE_X = 2;
const NOSE_Z = 3;
const GEAR = 4;
const state = new Float64Array(5);
/** Bits 1 (front) and 2 (rear), as `drivenAxles` names them: the axles the engine turns, and the ones the brakes hold. */
const axles = { driven: 0, braked: 0 };
/** Per row: what its tread has pulled along its face so far this slice (per unit mass). */
const CLIMBED = new Float64Array(CONTACTS);

/**
 * Starts the slice for `car`'s `n` rows: what its engine has for the faces its tyres press, and which wheels its brakes hold. Nothing for a car whose body hangs lower than its hubs:
 * its bumper meets a face, and a pickup with its nose crushed in pulled itself 11° up a slab by the tyres that laid bare.
 */
export function openFaces(car: DeformableCar, n: number): void {
  const { drive, treadPull } = car;
  const { dt } = body;
  state[LEFT_TO_GIVE] = Math.abs(treadPull) * dt;
  state[SPARE] = car.treadSpare * dt;
  state[NOSE_X] = car.fwdFlat.x;
  state[NOSE_Z] = car.fwdFlat.z;
  const climbs = hubsUnderBody(car);
  state[GEAR] = climbs ? Math.sign(treadPull) : 0;
  // Spent by this step: a body the drive leaves alone has no pull to climb with.
  car.treadPull = 0;
  car.treadSpare = 0;
  axles.driven = drivenAxles(CLASSES[carClass(car)]);
  axles.braked = !climbs ? 0 : drive.brake > 0 ? 3 : drive.ebrake ? 2 : 0;
  CLIMBED.fill(0, 0, n);
}

/** Whether row `c` is a tyre against a face too steep to stand on. */
function onFace(c: number): boolean {
  return TYRE[c]! && N[c]!.y < CLIMB_NY;
}

const axleOf = (c: number): number => (ROW_WHEEL[c]! < 2 ? 1 : 2);

/** Whether row `c` is a wheel its brakes hold against a face: it rubs there every way, as a locked tyre does. */
export function lockedOnFace(c: number): boolean {
  return onFace(c) && (axles.braked & axleOf(c)) !== 0;
}

/**
 * One pass of the engine's pull at row `c`: a driven tread pressed on a face runs down it and pulls its car up, by at most its friction times the press
 * and what the engine has left. What the face takes the road does not get, so that much of the push along the nose is taken back.
 */
export function climbFace(c: number): void {
  if (state[GEAR] === 0 || !onFace(c) || (axles.driven & axleOf(c)) === 0) return;
  _tn.crossVectors(_x, N[c]!).multiplyScalar(state[GEAR]!);
  const facing = _tn.length();
  if (facing < 1e-6) return;
  _tn.divideScalar(facing);
  const held = CLIMBED[c]!;
  const short = MU_TYRE * GRIP[c]! * facing * Math.max(0, ACC[c]!) - held;
  // Each unit given leaves the press a unit weaker: taken whole, the press and the pull would swing each other every pass.
  const j = short > 0 ? Math.min(short / (1 + MU_TYRE), state[LEFT_TO_GIVE]!) : Math.max(short, -held);
  if (Math.abs(j) < 1e-9) return;
  CLIMBED[c] = held + j;
  state[LEFT_TO_GIVE] = state[LEFT_TO_GIVE]! - j;
  _s[S_J] = j;
  _s[S_JD] = j;
  give(c, body.v, body.w, body.q, _tn, body.surf);
  const spare = Math.max(0, Math.min(j, state[SPARE]!));
  state[SPARE] = state[SPARE]! - spare;
  const taken = (j - spare) * state[GEAR]!;
  body.v.x -= state[NOSE_X]! * taken;
  body.v.z -= state[NOSE_Z]! * taken;
}
