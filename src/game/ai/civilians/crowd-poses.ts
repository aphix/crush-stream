import { ACTIVITY, ACTIVITY_OPEN_ENDED } from "./civilian-activity.ts";
import { FIGURE_KG } from "../../scenes/figure-strike.ts";
import { STATURE_OF_AGE } from "./civilian-ages.ts";
import { SPECIES } from "./civilian-constants.ts";
import { CHEST_HEIGHT, LOOK } from "./civilian-crowd-constants.ts";
import { NO_BALL } from "./society-catch.ts";
import { dogSizeOf } from "./dog-temper.ts";

/** The drawn crowd, one entry per civilian, owned by the crowd and read by its drawing; `stride` is the walk phase (rad), `shown` 0 hides one. */
export type CrowdPoses = {
  /** How many residents it has, and how many rows with the dogs of the table after them (`DogPlacing`): whatever meets a body in the street asks every row. */
  count: number;
  bodies: number;
  x: Float32Array;
  z: Float32Array;
  yaw: Float32Array;
  stride: Float32Array;
  speed: Float32Array;
  look: Uint32Array;
  /** Her skin and natural hair (`colouringOf` her descent); 0: as her look word draws them. */
  colouring: Uint8Array;
  /** What shows on her (`civilian-marks.ts`); 0 a plain sober adult of the usual build. */
  marks: Uint32Array;
  shown: Uint8Array;
  /** 1 for someone in her own home, asleep in bed or at table: `shown` is 0 (nothing in the street meets her) and only the drawing of the homes looks here. Her row holds the mattress or the chair (`surfaceY` its top, `feetY` the floor); asleep, her head is at the yaw's back. */
  abed: Uint8Array;
  /** 1 for someone who drives a car about town (`CarPeople.read`): she is not at the table at home meanwhile. */
  atWheel: Uint8Array;
  /** Her age in years: her size, build and gait follow it. */
  age: Uint8Array;
  /** What she is doing: an `ACTIVITY` code, 0 walking or standing. */
  activity: Uint8Array;
  /** Seconds since her activity began, the clip's own time. */
  activityClock: Float32Array;
  /** Seconds until her activity ends (`ACTIVITY_OPEN_ENDED` when unknown), so a looping clip can ease out. */
  activityLeft: Float32Array;
  /** World y of the seat top she sits on, or the counter top she buys at (m). */
  surfaceY: Float32Array;
  /** World y of her soles in the car she gets into or out of (m): `DoorSpot.floorY`. */
  floorY: Float32Array;
  /** 1 while she gets in or out at the door across from the driver's: her clip is mirrored. */
  farDoor: Uint8Array;
  /** What is in her hand (`HELD`). */
  held: Uint8Array;
  /** How far through a use of it she is: 0 to 1 through a sip or a bite, 1 to 2 through a throw. */
  use: Float32Array;
  /** How much of the food in her hand or on her plate is left: 1 whole, 0 eaten up. */
  left: Float32Array;
  /** The ball she plays catch with (`ActivityReading.ball`): 0 in her hand, up to 1 on its way to her partner's, -1 for none. */
  ball: Float32Array;
  /** The table before her: how far ahead of her seat her plate's place is (m; 0: no table) and its top (world y); 1 for a plate there, and the drink that stands by it (`HELD`). */
  tableAhead: Float32Array;
  tableTop: Float32Array;
  plate: Uint8Array;
  beside: Uint8Array;
  /** The civilian (an index into these rows) a bump, fight or talk is with, -1 for none. */
  partner: Int32Array;
  /** World y her feet stand on (m): the floor, a stoop step. */
  feetY: Float32Array;
  /** 1 for a resident whose walk now is the spur of a stoop's door, or whom the law draws on the walk graph (where only a door's spur meets a stoop): the only walkers a stoop lifts, whom the crowd does not move off a stoop, and whose feet the drawing plants on the treads. */
  onSpur: Uint8Array;
  /** 1: drawn laid flat on its back, its feet at (x, feetY, z), head along yaw (a person the host has down, with no ragdoll on this machine); `asleep` too, she is carried: her hips at (x, z), `surfaceY` under her back, her head the way her back is. */
  lying: Uint8Array;
};

/** What the drawing of an animal reads: the crowd's own rows have it, and the dogs that are no residents. */
export type AnimalPoses = Pick<CrowdPoses, "count" | "x" | "z" | "yaw" | "speed" | "stride" | "shown" | "look" | "activityClock" | "feetY" | "lying" | "age">;

/** How big a cat (4.5 kg) or a medium dog (20 kg) is to a grown-up, by `SPECIES` (0 for a person, whose age says): its weight is the cube of it of his. */
export const SIZE_OF_SPECIES = Float32Array.from([0, 4.5, 20], (kg) => Math.cbrt(kg / FIGURE_KG));

/** A kitten or a puppy in its first year, and in its second: this share of a grown one's size. */
const YOUNG_SIZE = [0.55, 0.8] as const;

/** How big a cat or a dog of `age` years and look word `word` is to a grown cat or a medium dog: dogs come in three sizes. */
export function animalScale(species: number, word: number, age: number): number {
  return (YOUNG_SIZE[age] ?? 1) * (species === SPECIES.dog ? dogSizeOf(word & LOOK.hashMask) : 1);
}

/** How big whoever row `row` is is to a grown-up: a person by her age, an animal by its kind and age. Her body, and where a car, a fist, a bullet or the hook meets it, is as much smaller. */
export function sizeOf(poses: Pick<CrowdPoses, "age" | "look">, row: number): number {
  const species = poses.look[row]! >>> LOOK.speciesShift;
  return species === SPECIES.person ? STATURE_OF_AGE[poses.age[row]!]! : SIZE_OF_SPECIES[species]! * animalScale(species, poses.look[row]!, poses.age[row]!);
}

/** Where a chest is by `SPECIES`, over the size: a person's, and the middle of a cat's (0.24 m) and a dog's (0.4 m) trunk (`RIGS`). */
export const CHEST_OF_SPECIES = Float64Array.of(CHEST_HEIGHT, 0.24 / SIZE_OF_SPECIES[1]!, 0.4 / SIZE_OF_SPECIES[2]!);

/** How high (m) over the feet the chest of whoever row `row` is stands. */
export function chestOver(poses: Pick<CrowdPoses, "age" | "look">, row: number): number {
  return CHEST_OF_SPECIES[poses.look[row]! >>> LOOK.speciesShift]! * sizeOf(poses, row);
}

/** Whether row `row` is a person, not a cat or a dog. */
export function isPerson(poses: Pick<CrowdPoses, "look">, row: number): boolean {
  return poses.look[row]! >>> LOOK.speciesShift === 0;
}

/** Whether row `row` is in her seat at a table that has something of hers on it: not on her way there, nor at the counter buying it. */
export function atTable(poses: Pick<CrowdPoses, "tableAhead" | "surfaceY" | "activity">, row: number): boolean {
  return poses.tableAhead[row]! > 0 && poses.surfaceY[row]! > 0 && poses.activity[row] !== ACTIVITY.buy;
}

/** What a row that nobody ages (a cop, a medic, a player) is drawn as. */
const GROWN_AGE = 30;

/** Rows for `residents` and `dogs` that are none. */
export function createCrowdPoses(residents: number, dogs = 0): CrowdPoses {
  const capacity = residents + dogs;
  return {
    count: residents,
    bodies: capacity,
    x: new Float32Array(capacity),
    z: new Float32Array(capacity),
    yaw: new Float32Array(capacity),
    stride: new Float32Array(capacity),
    speed: new Float32Array(capacity),
    look: new Uint32Array(capacity),
    colouring: new Uint8Array(capacity),
    marks: new Uint32Array(capacity),
    shown: new Uint8Array(capacity),
    abed: new Uint8Array(capacity),
    atWheel: new Uint8Array(capacity),
    age: new Uint8Array(capacity).fill(GROWN_AGE),
    activity: new Uint8Array(capacity),
    activityClock: new Float32Array(capacity),
    activityLeft: new Float32Array(capacity).fill(ACTIVITY_OPEN_ENDED),
    partner: new Int32Array(capacity).fill(-1),
    left: new Float32Array(capacity).fill(1),
    ball: new Float32Array(capacity).fill(NO_BALL),
    tableAhead: new Float32Array(capacity),
    tableTop: new Float32Array(capacity),
    plate: new Uint8Array(capacity),
    beside: new Uint8Array(capacity),
    feetY: new Float32Array(capacity),
    onSpur: new Uint8Array(capacity),
    lying: new Uint8Array(capacity),
    surfaceY: new Float32Array(capacity),
    floorY: new Float32Array(capacity),
    farDoor: new Uint8Array(capacity),
    held: new Uint8Array(capacity),
    use: new Float32Array(capacity),
  };
}
