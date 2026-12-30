import { NEVER_TICK } from "./civilian-constants.ts";

/** One dog in `DogTable.ints`. Its spots are in centimetres, its ticks the crowd's. */
export const DOG = {
  /** Its coat's word (0: the slot has no dog), and its name (`DOG_NAMES` plus one; 0: nobody has named it). */
  coat: 0,
  name: 1,
  /** Whose it is: a resident, `STREET` for a stray, `playerOwner(player)` for a player's. */
  owner: 2,
  /** The resident it is out with (`NOBODY`: none), whether on a leash, and when it last came in from a walk. */
  out: 3,
  leashed: 4,
  walkedTick: 5,
  /** Where it lives, which its owner may move out of. */
  home: 6,
  /** A stray's best friend (as `owner` names one), how far it trusts them (feedings), when they last fed it, and when anybody did. */
  friend: 7,
  trust: 8,
  friendTick: 9,
  fedTick: 10,
  /** The way it goes by itself: from a spot to a spot between two ticks, and when it thinks again. */
  fromX: 11,
  fromZ: 12,
  toX: 13,
  toZ: 14,
  departTick: 15,
  arriveTick: 16,
  nextTick: 17,
  /** The walk graph's node it rests at, and the one it came from. */
  node: 18,
  before: 19,
  /** Who feeds it (`NOBODY`: no one), and until when. */
  feeder: 20,
  feedUntil: 21,
  /** When it does its business on the walk it is on (`NEVER_TICK`: not this time). */
  messTick: 22,
  /** When it was knocked down (`NEVER_TICK`: it is well) and where it lay. */
  hurtTick: 23,
  knockX: 24,
  knockZ: 25,
  /** 1 for a dog with a home whose person let go of the leash in the street: it goes home by itself. */
  loose: 26,
  /** What it is at on the leash (`DEED`), whom it is about (a row of the crowd's bodies: a resident, or after them a dog), and until when. */
  deed: 27,
  deedWith: 28,
  deedUntil: 29,
} as const;
export const DOG_INTS = Object.keys(DOG).length;

/** An owner that is nobody: a stray's. */
export const STREET = -1;
export const NOBODY = -1;

/** The owner (or friend) code of the player in car `player`. */
export function playerOwner(player: number): number {
  return -2 - player;
}

/** The player an owner code names, -1 for a resident or the street. */
export function ownerPlayer(owner: number): number {
  return owner <= -2 ? -2 - owner : -1;
}

/** Tuned by feel: a dog or two a block, a stray rare enough to be noticed; the spare slots are for strays that come after others found a home. */
const PEOPLE_A_DOG = 13;
const PEOPLE_A_STRAY = 45;
const SPARE_DOGS = 4;

/** The dogs beside the named one, in one array that goes out whole in a tick's answer when a tick changed it (`dirty`). */
export class DogTable {
  readonly capacity: number;
  /** How many have a home when the city begins, and how many strays it keeps near. */
  readonly homed: number;
  readonly strays: number;
  readonly ints: Int32Array;
  dirty = false;

  constructor(people: number) {
    this.homed = Math.round(people / PEOPLE_A_DOG);
    this.strays = people === 0 ? 0 : Math.max(1, Math.round(people / PEOPLE_A_STRAY));
    this.capacity = people === 0 ? 0 : this.homed + this.strays + SPARE_DOGS;
    this.ints = new Int32Array(this.capacity * DOG_INTS);
  }

  get(dog: number, field: number): number {
    return this.ints[dog * DOG_INTS + field]!;
  }

  set(dog: number, field: number, value: number): void {
    if (this.ints[dog * DOG_INTS + field] === value) return;
    this.ints[dog * DOG_INTS + field] = value;
    this.dirty = true;
  }

  isDog(dog: number): boolean {
    return dog >= 0 && dog < this.capacity && this.get(dog, DOG.coat) !== 0;
  }

  /** One that is about, not lying hurt or with the vet. */
  isWell(dog: number): boolean {
    return this.isDog(dog) && this.get(dog, DOG.hurtTick) === NEVER_TICK;
  }
}

const DOG_NAMES = [
  "Rusty", "Bella", "Duke", "Daisy", "Rocky", "Luna", "Buddy", "Penny", "Hoagie", "Scrapple", "Pretzel", "Rosie", "Moose", "Olive", "Tank", "Honey",
  "Ziggy", "Pickles", "Bruno", "Maple", "Otis", "Ginger", "Waffles", "Lady", "Gus", "Birdie", "Chester", "Mabel", "Biscotti", "Smokey", "Peanut", "Trixie",
] as const;

export const DOG_NAME_COUNT = DOG_NAMES.length;

export function dogName(name: number): string {
  return name > 0 ? DOG_NAMES[(name - 1) % DOG_NAMES.length]! : "a stray dog";
}
