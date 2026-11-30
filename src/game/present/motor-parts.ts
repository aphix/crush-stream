/** What the engine's parts read of a car (a `DeformableCar` is one): the drivetrain's health, how crushed its front and rear are, whether its bonnet and trunk lid are gone. */
export interface EngineDamage {
  deform: { drivetrainHealth: number; partCompression(name: "bonnet" | "bumperFront" | "boot" | "bumperRear"): number };
  hoodOff(): boolean;
  lidOff(): boolean;
}

/**
 * The engine as parts that break: where each number sits in the kernel's `parts` array (`kernels/engine/src/lib.rs` has the same table).
 * A cylinder's strength 0..1 (0 is a dead cylinder: its ignition is missing from the firing), the misfire chance a firing, the muffler's
 * silencing 0..1 (0 is no muffler), the exhaust leak and the intake leak 0..1, and how much the block rattles 0..1.
 */
export const PART = { cylinders: 0, misfire: 8, muffler: 9, exhaustLeak: 10, intakeLeak: 11, blockRattle: 12, length: 16 } as const;

/** The health (0..1, `drivetrainHealth`) at which the first cylinder dies, and the last: cylinders drop out one by one between them. */
const FIRST_DEATH_HEALTH = 0.5;
const LAST_DEATH_HEALTH = 0.08;
/** A cylinder weakens over this much health before it stops. */
const WEAKEN_SPAN = 0.15;
/** Under this health (the stage "damaged" starts here) the engine misfires; the chance a firing at no health. */
const ROUGH_BELOW = 0.6;
const MISFIRE_AT_NONE = 0.3;
/** A part's crush (`partCompression`, metres, as the hinge code reads it) counts as damage from `CRUSH_START` and as total at `CRUSH_FULL`: a hood starts to fold at 0.1 m. */
const CRUSH_START = 0.1;
const CRUSH_FULL = 0.5;
/** A crushed front at its worst leaks this much intake (and an open engine bay with no bonnet this much): the hood is the intake's baffle. */
const FRONT_INTAKE_LEAK = 0.8;
const BONNET_OFF_LEAK = 0.6;
/** A crushed rear at its worst leaves the muffler this much of its silencing and leaks this much exhaust before it; a torn-off trunk lid counts as this much crush (m). */
const REAR_MUFFLER_LOSS = 0.85;
const REAR_EXHAUST_LEAK = 0.7;
const LID_OFF_CRUSH = 0.3;

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/** How far `crush` (m) is from `CRUSH_START` to `CRUSH_FULL`, 0..1. */
function crushShare(crush: number): number {
  return clamp01((crush - CRUSH_START) / (CRUSH_FULL - CRUSH_START));
}

/** `value` with its low `bits` bits mirrored. */
function mirrored(value: number, bits: number): number {
  let out = 0;
  for (let bit = 0; bit < bits; bit++) out |= ((value >> bit) & 1) << (bits - 1 - bit);
  return out;
}

/** When cylinder `k` of `n` gives out, 0 the first: the cylinders in the order of their mirrored index, so the first two to go are as far apart in the firing order as they can be. */
function dyingOrder(k: number, n: number): number {
  const bits = n <= 4 ? 2 : 3;
  const last = mirrored(k, bits);
  let before = 0;
  for (let j = 0; j < last; j++) if (mirrored(j, bits) < n) before++;
  return before;
}

/** Cylinder `k` of `n` at drivetrain `health`: whole above its weakening, gone below its death. */
function cylinderStrength(k: number, n: number, health: number): number {
  const death = FIRST_DEATH_HEALTH - ((FIRST_DEATH_HEALTH - LAST_DEATH_HEALTH) * dyingOrder(k, n)) / (n - 1);
  return clamp01((health - death) / WEAKEN_SPAN);
}

/** Writes the state of `car`'s engine parts into `out` (`PART`) from what the car's crash has done to it: the drivetrain's health (cylinders weakening, missing, dying), a crushed or torn front (intake leak, block rattle), a crushed or torn rear (muffler, exhaust leak). Reads the car, writes nothing to it. */
export function partsOf(car: EngineDamage, cylinders: number, out: Float32Array): void {
  const health = car.deform.drivetrainHealth;
  for (let k = 0; k < PART.misfire; k++) out[PART.cylinders + k] = k < cylinders ? cylinderStrength(k, cylinders, health) : 0;
  out[PART.misfire] = MISFIRE_AT_NONE * clamp01(1 - health / ROUGH_BELOW);
  const front = crushShare(Math.max(car.deform.partCompression("bonnet"), car.deform.partCompression("bumperFront")));
  out[PART.intakeLeak] = Math.max(front * FRONT_INTAKE_LEAK, car.hoodOff() ? BONNET_OFF_LEAK : 0);
  out[PART.blockRattle] = Math.max(front, car.hoodOff() ? 1 : 0);
  const rear = crushShare(Math.max(car.deform.partCompression("boot"), car.deform.partCompression("bumperRear"), car.lidOff() ? LID_OFF_CRUSH : 0));
  out[PART.muffler] = 1 - rear * REAR_MUFFLER_LOSS;
  out[PART.exhaustLeak] = rear * REAR_EXHAUST_LEAK;
}
