/**
 * Vehicle classes: how each body drives, how much punishment it takes, and the
 * one arcade ↔ realistic axis (`HANDLING.realism`) that scales assists, grip
 * and when damage kills. Read by `applyDrive`, race AI (`classStats`) and the HUD.
 */
import * as THREE from "three";
import type { CarStyleId } from "./car-variants.ts";
import { CLASS_HUBS, CLASS_LIFT } from "./constants.ts";
import { MU_TYRE } from "../world/surfaces.ts";
import { SURFACE_IDS, SURFACES, type Surface } from "../world/catalog.ts";
import { FRICTION_G } from "../deform/physics-util.ts";

/** What the traction and driveline laws read of a car's frame: its half wheelbase and its tyre. */
type Axles = { readonly halfBase: number; readonly rig: { readonly tyre: { readonly r: number } } };

export type VehicleClassId = "sedan" | "muscle" | "truck" | "monster" | "police" | "hatch" | "suv";
/** Netplay wire order (a snapshot sends the index): append only. */
export const VEHICLE_CLASS_IDS: readonly VehicleClassId[] = ["sedan", "muscle", "truck", "monster", "police", "hatch", "suv"];

/**
 * Which axles the engine turns: `fwd` / `rwd` one axle; `awd` both through an open centre differential (the torque split evenly, so the
 * first axle to slip limits both: Uncharted 4 13:11–13:26); `4wd` both locked together (the axles' grip adds).
 */
export type Driveline = "fwd" | "rwd" | "awd" | "4wd";

type Tyre = "road" | "allTerrain" | "mud";

/**
 * What a tyre makes of loose ground (`Surface.paved` false): a multiplier on its grip, and the least rolling-resistance coefficient it rolls at there.
 * Paved ground reads as it is for every tyre: the class figures were sourced on asphalt on the car's own tyre. Research 2026-10-30 (class pace): on
 * dirt a road tyre corners at 0.50-0.65 of its pavement grip, an all-terrain 0.75-0.90, a monster's as on pavement or better, and a road car holds
 * 0.60-0.75 of its top there; the road tyre's floor gives 0.64-0.78 at the default slider (`terminalSpeed`).
 */
const TYRES: Readonly<Record<Tyre, { readonly grip: number; readonly rollFloor: number }>> = {
  road: { grip: 0.9, rollFloor: 0.45 },
  allTerrain: { grip: 1.15, rollFloor: 0 },
  mud: { grip: 1.4, rollFloor: 0 },
};

/** Surface `s`'s grip (1 = dry asphalt) under tyre `t`. */
export function tyreGrip(t: Tyre, s: Surface): number {
  return s.paved ? s.grip : s.grip * TYRES[t].grip;
}

/** Surface `s`'s rolling-resistance coefficient under tyre `t`. */
export function tyreRoll(t: Tyre, s: Surface): number {
  return s.paved ? s.roll : Math.max(s.roll, TYRES[t].rollFloor);
}

/** Per tyre, by surface index (`C_SURF`), for the drive: the multiplier the tyre puts on a wheel's contact grip, and the surface's Crr under it. */
const byTyre = (f: (t: Tyre, s: Surface) => number) =>
  Object.fromEntries((Object.keys(TYRES) as Tyre[]).map((t) => [t, Float64Array.from(SURFACE_IDS, (id) => f(t, SURFACES[id]))])) as Record<Tyre, Float64Array>;
export const TYRE_GRIP = byTyre((t, s) => (s.paved ? 1 : TYRES[t].grip));
export const TYRE_ROLL = byTyre(tyreRoll);

export interface ClassStats {
  id: VehicleClassId;
  label: string;
  /** Body mesh this class spawns with. */
  style: CarStyleId;
  /** Kerb mass (kg). Drives launch / brake feel (accel, brake) and the HUD; contact masses stay the shared rig's. */
  mass: number;
  /** Forward / reverse top speed on asphalt (m/s). */
  topSpeed: number;
  revSpeed: number;
  /** Gear buckets, low to high: each gear's top end as a share of `topSpeed`. The gauge's gear, the shift kick's and the AI's; the pull does not step at them (`enginePull`). */
  gears: readonly number[];
  /**
   * The engine's pull on the driven wheels (m/s²) from a standstill, at the arcade and the realistic end of `HANDLING.realism` (lerped):
   * flat until the class's `power` is reached (the knee, `power / launch`), then constant power. The realistic end with `power` gives
   * the sourced 0–100 km/h on asphalt (docs/HANDLING.md § Acceleration), so both are net of asphalt's rolling resistance and air drag.
   */
  launch: readonly [arcade: number, real: number];
  /** Constant power per kilogram (W/kg) the pull tails along past the knee, `power / wheelSpeed`, through every gear (one power: the pull is continuous across a shift). Fitted to the sourced 0–100 with `launch` (docs/HANDLING.md § Acceleration). */
  power: readonly [arcade: number, real: number];
  /** The driveline layout: the axles whose grip and load carry the engine's pull (`tractionLimit`) and lay the stripes. */
  drive: Driveline;
  /** What its tyres make of a loose surface (`TYRES`). */
  tyre: Tyre;
  /** Height of the centre of gravity over the ground (m): the load the launch moves between the axles (`tractionLimit`) and the drawn squat / dive (`LoadTransfer`). */
  cgHeight: number;
  /** The engine's redline (rpm): the motor voice's top (`motorRpm`) and the driveline's overall ratio at a wheel speed (`rotatingShare`). */
  redlineRpm: number;
  /** Service brake (m/s²). */
  brake: number;
  /** Full-lock yaw rate at speed (rad/s). */
  turn: number;
  /** Lateral grip on dry asphalt at the arcade end (m/s²). */
  grip: number;
  /** 0–1: how readily the tail steps out under power and how loose it stays. */
  drift: number;
  /** Boost multipliers on top speed and acceleration. */
  boostTop: number;
  boostAccel: number;
  /** Damage tolerance: × the realistic engine-kill travel (see `killTravel`). */
  durability: number;
  /** Visual body lift above the stock ride (m) and wheel scale; collision hulls stay stock. */
  lift: number;
  wheelScale: number;
  /** The share of the platform rig's crash mass (858 kg) this class's body carries: the masses and beams of its soft body (`RigTables.massScale`), so a heavier archetype pushes a little more in a crash (±20 % about the sedan). */
  crashMass: number;
  /** The hit speed (m/s EBS) under which no hit takes this class's wheels off (`RigTables.hubHoldMps`); 0: only the platform's gates stand. Hub hardware is built for loads that follow its wheel's mass, so a Monster Jam truck's is the platform's `HUB_POP_MPS` times the square root of its corner's unsprung share of the car over a sedan's (380 of 5440 kg a corner against 40 of 1500): 24. */
  hubHoldMps: number;
  /** A torn front and rear bumper's mass (kg): what tears off, the cover or face bar, the beam behind it staying on the car (car-part and bumper-masses research, 2026-10-30). What it flies and strikes a dummy with. */
  bumperKg: readonly [front: number, rear: number];
  /** A torn door mirror's mass (kg), its base car's (mirror-masses research, 2026-10-30). */
  mirrorKg: number;
}

const SEDAN: ClassStats = {
  id: "sedan",
  label: "Sedan",
  style: "sedan",
  mass: 1400,
  topSpeed: 200 / 3.6,
  revSpeed: 11,
  gears: [0.24, 0.42, 0.6, 0.8, 1],
  launch: [17.2, 6.9],
  power: [179.7, 72.2],
  drive: "fwd", // the sourced car (2018 Accord Sport) is front-drive, as are the hatchback and wagon bodies that borrow its stats
  tyre: "road",
  cgHeight: 0.5,
  redlineRpm: 6800,
  brake: 28,
  turn: 1.55,
  grip: 39,
  drift: 0.35,
  boostTop: 1.2,
  boostAccel: 1.55,
  durability: 1,
  lift: 0,
  wheelScale: 1,
  crashMass: 1,
  hubHoldMps: 0,
  bumperKg: [5, 6], // 2006 Corolla (E130): a plastic cover
  mirrorKg: 2.3, // 2006 Corolla: a power mirror
};

/**
 * Pace: on pavement muscle > sedan > hatch, SUV > truck > monster, the monster at least 15 % off a muscle's lap on the open paved courses; on loose
 * ground the truck's and the monster's tyres (`TYRES`) put them ahead and the road cars behind (`class-pace.test.ts` laps both).
 */
export const CLASSES: Readonly<Record<VehicleClassId, ClassStats>> = {
  sedan: SEDAN,
  muscle: {
    id: "muscle",
    label: "Muscle",
    style: "coupe",
    mass: 1650,
    topSpeed: 215 / 3.6, // the class-pace research's Chevelle SS 454
    revSpeed: 11,
    gears: [0.24, 0.42, 0.6, 0.8, 1],
    launch: [20.4, 9.2],
    power: [230.5, 104.8],
    drive: "rwd", // 2018 Mustang GT: rear-drive muscle
    tyre: "road",
    cgHeight: 0.5,
    redlineRpm: 6200,
    brake: 26,
    turn: 1.36,
    grip: 35.5,
    drift: 0.85,
    boostTop: 1.2,
    boostAccel: 1.55,
    durability: 1.15,
    lift: 0,
    wheelScale: 1,
    crashMass: 1,
    hubHoldMps: 0,
    bumperKg: [27, 25], // 1970 Nova SS: a chrome steel bar, the bumper's structure itself
    mirrorKg: 2, // 1970 Nova SS: a chrome mirror
  },
  truck: {
    id: "truck",
    label: "Truck",
    style: "pickup",
    mass: 2100,
    topSpeed: 175 / 3.6, // the Tacoma TRD Off-Road's governed 174 km/h
    revSpeed: 10,
    gears: [0.3, 0.53, 0.76, 1],
    launch: [16.3, 5],
    power: [178.2, 57.1],
    drive: "4wd", // 2026 Tacoma TRD Off-Road: part-time 4WD, a locked transfer case
    tyre: "allTerrain", // the TRD Off-Road's all-terrain tyres
    cgHeight: 0.8,
    redlineRpm: 5000,
    brake: 27,
    turn: 1.4,
    grip: 35,
    drift: 0.25,
    boostTop: 1.22,
    boostAccel: 1.6,
    durability: 1.25,
    lift: 0,
    wheelScale: 1,
    crashMass: 1,
    hubHoldMps: 0,
    bumperKg: [28, 30], // 1998-2011 Ford Ranger: a steel bar, a step bumper behind
    mirrorKg: 2, // Ford Ranger: Ford's listing, 4.3-4.5 lb
  },
  monster: {
    id: "monster",
    label: "Monster",
    style: "monster",
    mass: 2900,
    topSpeed: 160 / 3.6, // a real one does 113 km/h: raised so it still races, last on pavement
    revSpeed: 10,
    gears: [0.3, 0.53, 0.76, 1],
    launch: [17.1, 8.4],
    power: [243.6, 123.4],
    drive: "4wd", // Monster Jam trucks: solid axles, all four driven and locked
    tyre: "mud",
    cgHeight: 1.2,
    redlineRpm: 5500,
    brake: 26,
    turn: 0.9,
    grip: 30,
    drift: 0.2,
    boostTop: 1.22,
    boostAccel: 1.6,
    durability: 1.7,
    // The monster's body is the pickup family's at its stock ride: lifted from its rocker (0.40) to the reference's (1.27), on the truck tyre scaled to 1.23 m.
    lift: 0.87,
    wheelScale: 1.73,
    crashMass: 1,
    hubHoldMps: 24,
    bumperKg: [80, 65], // a lifted pickup's aftermarket steel bar
    mirrorKg: 9, // a pickup's towing mirror: Chevrolet's listing, 8.98 kg
  },
  /**
   * The sedan's drive on the black-and-white body with the light bar, rear-driven: the archetype is a rear-drive pursuit sedan
   * (Crown Victoria, Charger Pursuit). An AI police unit takes a little more before it dies: ×1.3 gives +16 % kill travel at the
   * HUD's default realism (0.45 → 0.52 m; ×1.25 gives only +13.5 %), +14.5 % at the arcade end, where `KILL_CEILING` caps it, and
   * +30 % at the realistic end. A player's police car keeps the sedan's (`killClass`).
   */
  police: { ...SEDAN, id: "police", label: "Police", style: "police", drive: "rwd", redlineRpm: 7000, durability: 1.3, bumperKg: [7, 7], mirrorKg: 2.3 }, // Crown Victoria Police Interceptor: its cover (the steel push bar stays on the car), a 2.3 kg mirror
  /** A front-driven compact hatchback (2017 Golf 1.8T: 0-60 mph 7.3 s, 127 mph, 3061 lb, 0.84 g, Car and Driver): lighter than the sedan, turning as it does, a little slower flat out, and it takes less before it dies. */
  hatch: { ...SEDAN, id: "hatch", label: "Hatchback", style: "hatchback", mass: 1390, topSpeed: 192 / 3.6, launch: [17, 6.5], power: [178.5, 58.4], cgHeight: 0.52, redlineRpm: 6500, turn: 1.55, grip: 40.5, drift: 0.3, durability: 0.95, bumperKg: [4.5, 5.5], mirrorKg: 2.5 }, // Golf GTI, Peugeot 206-208 GTi: a plastic cover; Golf GTI / Peugeot 207 mirror
  /** A front-driven luxury SUV on the wagon body (2018 Range Rover Velar P250: 0-60 mph 7.4 s, 4392 lb, 0.84 g, Car and Driver), front-driven as the sedan it replaces: tall and heavy, slower to turn, tougher in a crash. */
  suv: { ...SEDAN, id: "suv", label: "SUV", style: "wagon", mass: 1990, topSpeed: 190 / 3.6, revSpeed: 10, launch: [16.6, 6], power: [178.05, 58.6], cgHeight: 0.7, redlineRpm: 6000, brake: 27, turn: 1.42, grip: 37, drift: 0.25, boostTop: 1.22, boostAccel: 1.6, durability: 1.2, bumperKg: [7, 7], mirrorKg: 3.5 }, // Range Rover (L322): a plastic cover, a power-folding mirror
};

/** The class each body style drives as unless assigned another. */
export const STYLE_CLASS: Readonly<Record<CarStyleId, VehicleClassId>> = {
  sedan: "sedan",
  hatchback: "hatch",
  wagon: "suv",
  coupe: "muscle",
  pickup: "truck",
  police: "police",
  monster: "monster",
};

export function classStats(id: VehicleClassId): ClassStats {
  return CLASSES[id];
}

/** The gear bucket (0-based) a wheel speed `v` (m/s) sits in, past the top gear's end (a boost) still top. */
export function gearAt(k: ClassStats, v: number): number {
  let g = 0;
  while (g < k.gears.length - 1 && v >= k.gears[g]! * k.topSpeed) g++;
  return g;
}

/** Where gear `g`'s bucket starts and ends (m/s): `lo` 0 for 1st. */
export function gearLo(k: ClassStats, g: number): number {
  return g === 0 ? 0 : k.gears[g - 1]! * k.topSpeed;
}
export function gearHi(k: ClassStats, g: number): number {
  return k.gears[g]! * k.topSpeed;
}

/** The class's constant power (W/kg) at `realism`. */
export function enginePower(k: ClassStats, realism: number): number {
  return k.power[0] + (k.power[1] - k.power[0]) * realism;
}

/**
 * The engine's pull (m/s²) with the driven wheels at `ws` m/s: the class's launch pull until its power is reached, then constant
 * power tailing off as 1/ws through every gear (masterclass 14:38, gears tail off toward the next gear's working range; one power
 * for all gears, so the pull is continuous across each shift and a road's drag meets it mid-gear, never at a shift's step).
 */
export function enginePull(k: ClassStats, ws: number, realism: number): number {
  const launch = k.launch[0] + (k.launch[1] - k.launch[0]) * realism;
  return Math.min(launch, enginePower(k, realism) / Math.max(ws, 1e-6));
}

/** Where the arcade ↔ realistic slider starts: arcade-leaning, per the design pillars. */
export const DEFAULT_REALISM = 0.25;

/** The arcade ↔ realistic axis. 0 = Burnout (assists on, near-indestructible), 1 = sourced crash data. */
export const HANDLING = { realism: DEFAULT_REALISM };

const assigned = new WeakMap<object, VehicleClassId>();

/** A car's class: assigned at spawn, else its body style's. */
export function carClass(car: { style: { id: CarStyleId } }): VehicleClassId {
  return assigned.get(car) ?? STYLE_CLASS[car.style.id];
}

/** The driven wheels' tread speed along the nose (m/s): the body's speed plus what the tread runs ahead of it (`drive.spinSpeed`). */
function wheelSpeed(car: { velocity: { x: number; z: number }; fwdFlat: { x: number; z: number }; drive: { spinSpeed: number } }): number {
  const along = car.velocity.x * car.fwdFlat.x + car.velocity.z * car.fwdFlat.z;
  return along < 0 ? along : along + car.drive.spinSpeed;
}

/** The gauge's gear for a car: its driven wheels' speed's bucket 1-based (`gearAt`), 0 rolling backwards. */
export function carGear(car: { style: { id: CarStyleId }; velocity: { x: number; z: number }; fwdFlat: { x: number; z: number }; drive: { spinSpeed: number } }): number {
  const ws = wheelSpeed(car);
  return ws < -0.5 ? 0 : gearAt(CLASSES[carClass(car)], ws) + 1;
}

/** Revs (0-1 of the dial) at the foot of a gear bucket; a shift drops back to it. */
const REV_FLOOR = 0.3;
/** Revs at a stopped or reversing car. */
export const REV_IDLE = 0.18;
/** Revs (0-1 of the dial) a full pedal makes on the grid, held on the brakes: short of the redline, as a launch-control limiter holds it. */
const GRID_REV_TOP = 0.85;

/** Seconds the held pedal takes to bring the grid revs most of the way up, and most of the way down once it is let go (an engine winds up quicker than it falls). */
const GRID_REV_RISE_S = 0.12;
const GRID_REV_FALL_S = 0.35;

/** The grid revs (`DeformableCar.gridRev`, 0–1) after `dt` s with the pedal at `pedal` (0–1). */
export function stepGridRev(rev: number, pedal: number, dt: number): number {
  return rev + (pedal - rev) * (1 - Math.exp(-dt / (pedal > rev ? GRID_REV_RISE_S : GRID_REV_FALL_S)));
}

/**
 * The gauge's revs 0-1: they climb with the driven wheels' speed through its gear bucket (`gearAt`): `REV_FLOOR` at the bucket's foot,
 * 1 (the redline) at its top, and back down at the next gear's foot. Wheelspin revs the dial with the wheels, not the body (Uncharted 4
 * 13:28: next frame's rpm from the fastest-spinning wheel). Pure function of the car's state and class, so it matches the gear shown beside it.
 */
export function carRpm(car: { style: { id: CarStyleId }; velocity: { x: number; z: number }; fwdFlat: { x: number; z: number }; drive: { spinSpeed: number }; gridRev?: number }): number {
  const ws = wheelSpeed(car);
  // The held pedal on the grid (`DeformableCar.gridRev`): the revs the engine makes against its brakes, never under what the wheels' speed gives.
  const held = REV_IDLE + (GRID_REV_TOP - REV_IDLE) * (car.gridRev ?? 0);
  if (ws < 0) return held;
  const k = CLASSES[carClass(car)];
  const g = gearAt(k, ws);
  const lo = gearLo(k, g);
  const hi = gearHi(k, g);
  const share = Math.min(1, (ws - lo) / (hi - lo));
  return Math.max(held, g === 0 ? REV_IDLE + (1 - REV_IDLE) * share : REV_FLOOR + (1 - REV_FLOOR) * share);
}

/** The class whose durability arms a car's kill limits: a police cruiser in the player's slot (car 0) keeps the sedan's, so only AI police units are tougher. */
export function killClass(car: { style: { id: CarStyleId }; group: { userData: Record<string, unknown> } }): VehicleClassId {
  const cls = carClass(car);
  return cls === "police" && car.group.userData.carIndex === 0 ? "sedan" : cls;
}

// --- arcade ↔ realistic -----------------------------------------------------

/** Rearward engine travel (m) that kills a sedan at the realistic end: streamed-deform's sourced ENGINE_KILL_TRAVEL. */
const REAL_KILL_TRAVEL = 0.15;
/** Arcade-end kill travel (m) for a sedan: three 50 km/h wall hits leave ~0.48 m, the fourth ~0.64 m. */
const ARCADE_KILL_TRAVEL = 0.55;
/** Worst travel the block reaches by accumulated wrecking (~0.64 m): stay under it so a wreck can still die. */
const KILL_CEILING = 0.63;

/**
 * Derby kill limits: travel × the race/fleet value, plus wear (`StreamedDeformation.wreckEnergy`: every hit's
 * EBS² capped at 36 m²/s², summed over all ends); the travel share and the wear share add. Lane
 * crash-realism-8 swept the scale alone (ten-car derby, seeds 1–5, 300 s): ×0.46 wrecks 3/5, first death
 * 10.6 s; ×0.36 4/5 but first death 2.6 s: below ×0.46 one hard hit kills before any wrecking has added up.
 * crash-realism-10, on the contact-spin fix: ×0.46 alone 3/5 wrecks, every death by travel alone. With wear
 * (seeds 1–5): ×0.79 / 400 wrecks 5/5, first deaths 14.1–36.9 s, every heat tail first; ×0.69 / 400 4/5 but
 * seed 1 nose-heavy (F55/R64); ×0.69 / 300 a death at 4.7 s; ×0.69 / 500 3/5. A derby is a wrecking
 * contest; a race or fleet car keeps the sourced tolerance and no wear limit.
 * Retuned with the re-armed hit's damage base (`DeformHit.rearmHit`: read in the frame the clamp keeps, no longer
 * relative to the cell's planted offset): the offset had counted up to 0.12 m of crush into every re-hit, and with
 * it gone 5 of 40 six-car matches (seeds 1–40, 90 s) ended by elimination, against 33 of 40 on the base before.
 * The scale stays (lowering it limps cars earlier and kills fewer: 0.7 → 0/20, 0.6 → 1/20), the wear share takes
 * the lost lethality: 400 → 250 is 53 of 80 matches against the base's 56 of 80, 378 deaths in both.
 */
const DERBY_KILL_SCALE = 0.7935;
const DERBY_WRECK_ENERGY = 250;
/**
 * A derby hit wears a car this many times what the same hit wears it in the formula the races use (every hit's EBS² capped at 36, `DeformHit`): the wear share
 * is `wear / wreckEnergy`, so the gain divides the limit (`armKill`) and no hit, state byte or race changes. 4b2c1dec (a wreck at a prism is shoved out of
 * its overlap no further than it sank in) took 3-6.4 % of the wear the derby's cars dealt each other and the props (seeds 1-20, summed over the matches: wear 24148 → 23391,
 * 6414 → 6033 of it from props and walls) and six-car matches ending by elimination in 90 s (5 of 6 cars dead) fell from 9/20 to 5/20, against `derby-matches.ai-long-run.ts`'s 10/20 bar.
 * The owner took 1.35. Six-car matches ending by elimination, seeds 1-60 pooled, at gain 1.0 / 1.1 / 1.2 / 1.35: 14 / 20 / 27 / 39 of 60 (23 / 33 / 45 / 65 %); a 10/20 bar clears with margin at about 65 %
 * (its comment measured 14/20 on 765d53e and 13/20 on the airborne lane; b8422485 read 9/20). Over those 60 seeds at 1.35 against 1.0 the median match ends at 68 s, not 88 s, the median first death is at 23 s, not 28 s,
 * and none comes before 8 s (the earliest 13 s). A single 20-seed window is chaotic (seeds 1-20: 5, 6, 6, 6 at 1.0, 1.05, 1.075, 1.1 and 12, 10, 14, 14 at 1.2, 1.35, 1.5, 1.7), so the rate is read over 60.
 */
const DERBY_WEAR_GAIN = 1.35;

/** Engine-kill travel (m) for a class at `realism`, in a derby or anywhere else. */
export function killTravel(id: VehicleClassId, realism: number, ctx: "derby" | "default"): number {
  const d = CLASSES[id].durability;
  const arcade = Math.min(KILL_CEILING, ARCADE_KILL_TRAVEL * (1 + (d - 1) * 0.5));
  const real = Math.min(KILL_CEILING, REAL_KILL_TRAVEL * d);
  return THREE.MathUtils.lerp(arcade, real, THREE.MathUtils.clamp(realism, 0, 1)) * (ctx === "derby" ? DERBY_KILL_SCALE : 1);
}

/** A car's kill limits for its context: engine travel, plus the wreck energy in a derby. */
export function armKill(deform: { killTravel: number; wreckEnergy: number }, id: VehicleClassId, realism: number, ctx: "derby" | "default"): void {
  deform.killTravel = killTravel(id, realism, ctx);
  deform.wreckEnergy = ctx === "derby" ? DERBY_WRECK_ENERGY / DERBY_WEAR_GAIN : Infinity;
}

/** Lateral grip share kept at the realistic end (the arcade end is 1). */
const REAL_GRIP = 0.62;

/** The slowest self-right delay (s) the slider gives, reached just under the realistic end where only R rights a car. */
export const SELF_RIGHT_SLOWEST = 3;

export type Assists = {
  /** × class grip. */
  grip: number;
  /** Max slip angle (rad) the drift assist lets the body reach before carrying the velocity round. */
  slipCap: number;
  /** Slide decay rate (1/s) once the slide is released: the auto-catch. */
  catchRate: number;
  /** Share of lateral speed scrubbed (lost) as the tyres bite; the rest turns back into forward speed. */
  scrub: number;
  /** Seconds on its roof / side before the driven car rights itself; Infinity = R key only. */
  selfRight: number;
};

export function assists(realism: number, out: Assists): Assists {
  const r = THREE.MathUtils.clamp(realism, 0, 1);
  out.grip = THREE.MathUtils.lerp(1, REAL_GRIP, r);
  out.slipCap = THREE.MathUtils.lerp(0.62, 1.45, r);
  out.catchRate = THREE.MathUtils.lerp(4.5, 1.1, r);
  out.scrub = THREE.MathUtils.lerp(0.2, 1, r);
  out.selfRight = r < 0.6 ? THREE.MathUtils.lerp(1.2, SELF_RIGHT_SLOWEST, r / 0.6) : Infinity;
  return out;
}

// --- damage → drivability ---------------------------------------------------

type DamageStage = "healthy" | "dented" | "damaged" | "limping" | "dead";

/** Top speed never drops below this share of the class's until the drivetrain dies. */
export const LIMP_FLOOR = 0.6;
/** Health bands: above DENT it only looks hit, above LIMP it pulls and loses a little. */
const DENT = 0.6;
const LIMP = 0.25;

export type Drivability = {
  stage: DamageStage;
  /** × acceleration. */
  power: number;
  /** × top speed. */
  top: number;
  /** Yaw bias (rad/s, + = left) the driver has to hold off. */
  pull: number;
};

/**
 * Graded damage. `health` is the drivetrain's 0–1 (`deform.drivetrainHealth`),
 * `wheelsOn` 0–4, `pullSide` the struck side (+1 left, −1 right).
 * The arcade end softens every loss; nothing falls below LIMP_FLOOR until dead.
 */
export function drivability(
  alive: boolean,
  crashed: boolean,
  health: number,
  wheelsOn: number,
  pullSide: number,
  realism: number,
  out: Drivability,
): Drivability {
  if (!alive) {
    out.stage = "dead";
    out.power = 0;
    out.top = 0;
    out.pull = 0;
    return out;
  }
  const sev = THREE.MathUtils.lerp(0.55, 1, THREE.MathUtils.clamp(realism, 0, 1));
  const lost = Math.max(0, 4 - wheelsOn);
  const hurt = THREE.MathUtils.clamp((DENT - health) / (DENT - LIMP), 0, 1);
  const limp = THREE.MathUtils.clamp((LIMP - health) / LIMP, 0, 1);
  // Lost wheels cost top speed and thrust in `wheelLoss` (the wheels still on), not here.
  const loss = sev * (0.12 * hurt + 0.14 * limp);
  out.top = Math.max(LIMP_FLOOR, 1 - loss);
  out.power = Math.max(LIMP_FLOOR - 0.1, 1 - loss * 1.3);
  out.pull = pullSide * sev * (0.1 * hurt + 0.12 * limp + 0.16 * Math.min(2, lost));
  out.stage =
    health <= LIMP || lost >= 2 ? "limping" : health <= DENT || lost > 0 ? "damaged" : crashed ? "dented" : "healthy";
  return out;
}

const _stage: Drivability = { stage: "healthy", power: 1, top: 1, pull: 0 };

type DamagedCar = {
  crashed: boolean;
  deform: { drivetrainAlive: boolean; drivetrainHealth: number; wheelsOn: number; impactInward: { x: number } };
};

/** A car's damage stage right now (HUD, smoke). */
export function damageStage(car: DamagedCar): DamageStage {
  return carDrivability(car, HANDLING.realism, _stage).stage;
}

export function carDrivability(car: DamagedCar, realism: number, out: Drivability): Drivability {
  const d = car.deform;
  // Car +x is the driver's left: a hit there drives the impact inward along −x, and the crushed corner drags left.
  const side = d.impactInward.x < 0 ? 1 : d.impactInward.x > 0 ? -1 : 0;
  return drivability(d.drivetrainAlive, car.crashed, d.drivetrainHealth, d.wheelsOn, side, realism, out);
}

// --- planning helpers (race AI, tests) ---------------------------------------

/** The rolling resistance (m/s²) a driven car feels on a surface of coefficient `crr`: its excess over asphalt's (the sourced launch and power already carry asphalt's share). */
export function rollingOver(crr: number): number {
  return (crr - SURFACES.asphalt.roll) * FRICTION_G;
}

/**
 * Fastest a class holds flat out on a road costing `roll` m/s² over asphalt (`scale`: the boost's thrust): where its constant power meets the
 * drag, `power · scale / roll`; Infinity when that is past the class top (the top, boosted or drafted, caps then).
 */
export function terminalSpeed(s: ClassStats, roll: number, scale = 1, realism = HANDLING.realism): number {
  if (roll <= 0) return Infinity;
  const v = (enginePower(s, realism) * scale) / roll;
  return v >= s.topSpeed ? Infinity : v;
}

/** Fastest a class should take a corner of radius `r` (m) on grip `mu` without sliding or running out of lock. */
export function cornerSpeed(s: ClassStats, r: number, mu = 1, realism = HANDLING.realism): number {
  const grip = s.grip * mu * THREE.MathUtils.lerp(1, REAL_GRIP, THREE.MathUtils.clamp(realism, 0, 1));
  const steerAuth = 0.45 + 0.55 * mu;
  return Math.min(s.topSpeed, Math.sqrt(grip * r), s.turn * steerAuth * r);
}

/** Driven-axle bits of a class's driveline: 1 the front axle, 2 the rear. */
export function drivenAxles(k: ClassStats): number {
  return k.drive === "fwd" ? 1 : k.drive === "rwd" ? 2 : 3;
}

/** Gillespie, Fundamentals of Vehicle Dynamics, ch. 2 "Acceleration Performance": the mass factor (M + M_r) / M ≈ 1 + 0.04 + 0.0025 · N², N the overall engine:wheel ratio. */
const ROTATING_FIXED = 0.04;
const ROTATING_PER_RATIO2 = 0.0025;

/**
 * The driveline's rotating mass as a share of the car's, with the driven wheels at `ws` m/s (Gillespie's mass factor less 1): N is the
 * overall ratio that puts the engine at its redline at `ws`, held at 1st's top below it. Gillespie's per-gear value at every gear's top,
 * continuous between: a per-gear step fed the gear back into the spin and hunted at a bucket edge.
 */
export function rotatingShare(frame: Axles, k: ClassStats, ws: number): number {
  const ratio = (((k.redlineRpm * 2 * Math.PI) / 60) * frame.rig.tyre.r * k.wheelScale) / Math.max(ws, gearHi(k, 0));
  return ROTATING_FIXED + ROTATING_PER_RATIO2 * ratio * ratio;
}

/**
 * Gillespie ch. 2 traction-limited acceleration, in g, for the class's driveline on front and rear tyre μ `f`, `r`: the static 50/50 split
 * (`frame.halfBase` fore and aft) and the longitudinal transfer a·h/L (h the class CG height, L the wheelbase) give front load share ½ − h·a/(gL), rear
 * ½ + h·a/(gL); fwd a = μF g (½ − h a/(gL)) → ½ μF / (1 + μF h/L); rwd ½ μR / (1 − μR h/L); awd (open centre, equal torque) 2 × the weaker
 * axle's limit; 4wd (locked) the axles' limits add with the transfer moving load from front to rear: ½ (μF + μR) / (1 + (h/L)(μF − μR)).
 */
function tractionG(frame: Axles, k: ClassStats, f: number, r: number): number {
  const h = k.cgHeight / (2 * frame.halfBase);
  return k.drive === "fwd" ? (0.5 * f) / (1 + f * h) : k.drive === "rwd" ? (0.5 * r) / (1 - r * h) : k.drive === "awd" ? Math.min(f / (1 + 2 * f * h), r / (1 - 2 * r * h)) : (0.5 * (f + r)) / (1 + h * (f - r));
}

/**
 * The most forward pull (m/s²) the driven axles pass to the road at `realism`, from the front and rear axle grips (1 = dry asphalt). On dry
 * asphalt it is the class's launch pull at every slider setting: the sourced 0–100 behind `launch` was driven on real tyres, so their traction
 * is in it already, and a cap under it would count the tyre twice. A surface scales that: at the arcade end by the driven axles' grip alone
 * (no load transfer: masterclass 23:19, assists "as subtle as possible"), at the realistic end by what Gillespie's law (`tractionG`, μ = grip ×
 * `MU_TYRE`) gives the layout there against dry asphalt, so a front-driven car loses more of its launch on a loose surface than a rear-driven
 * one and a locked 4wd the least.
 */
export function tractionLimit(frame: Axles, k: ClassStats, muF: number, muR: number, realism: number): number {
  const arcade = k.launch[0] * (k.drive === "fwd" ? muF : k.drive === "rwd" ? muR : k.drive === "awd" ? Math.min(muF, muR) : 0.5 * (muF + muR));
  const real = (k.launch[1] * tractionG(frame, k, muF * MU_TYRE, muR * MU_TYRE)) / tractionG(frame, k, MU_TYRE, MU_TYRE);
  return arcade + (real - arcade) * realism;
}

// --- class dressing (visual lift / wheel scale) -------------------------------

type Dressable = {
  readonly group: THREE.Group;
  readonly wheels: readonly THREE.Object3D[];
  /** Lamp seats and the drawn-only lamp fittings ride the lift like the body they sit on (bare objects, not children of the group); a lid's lamps ride the lid. */
  readonly lamps: readonly { readonly seat: THREE.Object3D }[];
  readonly lampFittings: readonly { readonly seat: THREE.Object3D; readonly lid: object | null }[];
  /** A lifted truck's axles ride the hubs with the wheels. */
  readonly underbody: { readonly axles: readonly THREE.Object3D[] } | null;
  readonly style: { id: CarStyleId };
  readonly frame: Axles;
};


/** How far (m) tires `scale` times the stock ones, of radius `r`, raise the hubs: the class's hub group stands so high. */
export function hubRise(r: number, scale: number): number {
  return r * (scale - 1);
}

/**
 * Give `car` a class: stats for `applyDrive`, plus the monster / truck stance.
 * Body parts ride a lift group and the wheels a hub group inside the car's
 * group, so the physics frame (masses, hulls, contacts) stays stock. A respawn
 * or a host's state puts torn parts and wheels back under these groups
 * (`DeformableCar.resetVisual`, `writeNetState`).
 */
export function assignClass(car: Dressable, id: VehicleClassId): void {
  assigned.set(car, id);
  const s = CLASSES[id];
  const g = car.group;
  let body = g.getObjectByName(CLASS_LIFT);
  let hubs = g.getObjectByName(CLASS_HUBS);
  if (!body) {
    body = new THREE.Group();
    body.name = CLASS_LIFT;
    hubs = new THREE.Group();
    hubs.name = CLASS_HUBS;
    g.add(body, hubs);
  }
  body.position.y = s.lift;
  hubs!.position.y = hubRise(car.frame.rig.tyre.r, s.wheelScale);
  for (let i = g.children.length - 1; i >= 0; i--) {
    const c = g.children[i]!;
    if (c === body || c === hubs) continue;
    if (car.wheels.includes(c) || car.underbody?.axles.includes(c)) hubs!.add(c);
    else body.add(c);
  }
  for (const w of car.wheels) w.scale.setScalar(s.wheelScale);
  for (const lamp of car.lamps) lamp.seat.parent = body;
  for (const f of car.lampFittings) if (f.lid === null) f.seat.parent = body;
}
