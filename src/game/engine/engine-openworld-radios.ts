import { residentPick } from "../ai/civilians/civilian-draws.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { clamp01 } from "../kernel/scalar.ts";
import { type WorldSong, secondsToNextSong } from "../present/world-music.ts";
import { MAX_CARS } from "../scenes/fleet.ts";

/** The cars as the radios need them, the same on every machine. */
type RadioCars = {
  cars(): readonly { readonly group: { readonly position: { readonly x: number; readonly z: number } }; readonly velocity: { length(): number } }[];
  /** The resident engine car `car` belongs to or is driven about town by; -1 for none, a player's own among them. */
  personOf(car: number): number;
  /** Whether one of the city sits at its wheel. */
  isDriven(car: number): boolean;
};

/** One resident in this many has the radio on in the car. */
const ONE_IN = 3;
const RADIO_SALT = 911;
const PHASE_SALT = 912;
/** The radios' numbers among the places that play music begin here, by resident. */
const RADIO_PLACE = 4096;
/** Somebody on foot hears the radio of a car this near (m) that is no faster than this (m/s), once he has been by it this long (s); then on until it is farther or faster than the second pair. */
const HEARD_WITHIN = 6;
const HEARD_BELOW = 2;
const HEARD_AFTER_S = 1.5;
const LOST_BEYOND = 8;
const LOST_ABOVE = 4;
/** What comes out through a car's windows: how loud beside it, how far off (m) half of that, and which pitches (Hz) beside it and at the farthest. */
const WINDOW_GAIN = 0.7;
const HALF_AT = 3;
const WINDOW_HZ = 1100;
const FAR_HZ = 350;
const INSIDE_HZ = 18000;
/** Farther from the player than this (m) a car's radio is forgotten: the pool has set the car down elsewhere as another. */
const FORGOTTEN_BEYOND = 60;
const NONE = -1;

/** The radios of the city's cars: who has one on, which song it plays, and how it is heard, from his seat or beside the car. */
export class CarRadios {
  private readonly song: WorldSong = { place: RADIO_PLACE, name: "Car radio", seed: 0, clock: 0, claim: 1, gain: 1, cutoff: INSIDE_HZ, x: 0, z: 0 };
  private readonly world: RadioCars;
  /** Whose radio each car has: whoever of the city last had the car, while a player drives it too. */
  private readonly person = new Int16Array(MAX_CARS).fill(NONE);
  /** How far (s) the player has gone on by himself in the car's songs, and whether he has switched it off. */
  private readonly ahead = new Float64Array(MAX_CARS);
  private readonly off = new Uint8Array(MAX_CARS);
  private seed = 0;
  private clock = 0;
  /** The car the player sits in; -1 for none. */
  private inside = NONE;
  private beside = NONE;
  private besideFor = 0;

  constructor(world: RadioCars) {
    this.world = world;
  }

  /** Once a frame, before either `hear`: the city's seed and second, the car the player sits in (-1: none), and where he is. */
  frame(seed: number, clock: number, inside: number, x: number, z: number): void {
    this.seed = seed;
    this.clock = clock;
    this.inside = inside;
    const cars = this.world.cars();
    for (let car = 0; car < cars.length && car < MAX_CARS; car++) {
      const person = this.world.personOf(car);
      const { position } = cars[car]!.group;
      if (person >= 0) this.tune(car, person);
      else if (car !== inside && hypot2(position.x - x, position.z - z) > FORGOTTEN_BEYOND) this.person[car] = NONE;
    }
  }

  /** The radio of the car he sits in: its owner's plays on when he takes the car. Null without one, or while it is off. */
  hearInside(): WorldSong | null {
    const { inside } = this;
    if (this.state() !== "on") return null;
    const { position } = this.world.cars()[inside]!.group;
    return this.play(inside, 1, INSIDE_HZ, position.x, position.z);
  }

  /** The radio of the car somebody on foot at (x, z) stands by; null where none is on. */
  hearBeside(x: number, z: number, dt: number): WorldSong | null {
    const cars = this.world.cars();
    const near = this.nearest(cars, x, z);
    this.besideFor = near === this.beside ? this.besideFor + dt : 0;
    this.beside = near;
    if (near === NONE || this.besideFor < HEARD_AFTER_S) return null;
    const { position } = cars[near]!.group;
    const away = hypot2(position.x - x, position.z - z);
    return this.play(near, WINDOW_GAIN / (1 + (away / HALF_AT) ** 2), WINDOW_HZ + (FAR_HZ - WINDOW_HZ) * clamp01(away / LOST_BEYOND), position.x, position.z);
  }

  /** Whose radio car `car` has; -1 for none. */
  ownerOf(car: number): number {
    return this.person[car]!;
  }

  /** Whether the radio of car `car` is there and on. */
  isOn(car: number): boolean {
    return this.hasRadio(this.person[car]!) && this.off[car] === 0;
  }

  /** Whether the car the player sits in has somebody's radio, and whether it is on; null for a car without one. */
  state(): "on" | "off" | null {
    const { inside } = this;
    if (inside < 0 || !this.hasRadio(this.person[inside]!)) return null;
    return this.off[inside] === 1 ? "off" : "on";
  }

  /** The player goes on to the next song; a radio that is off comes on. */
  next(): void {
    const { inside } = this;
    if (this.state() === "off") this.off[inside] = 0;
    else this.ahead[inside]! += secondsToNextSong(this.clockOf(inside));
  }

  toggle(): void {
    this.off[this.inside] = 1 - this.off[this.inside]!;
  }

  private tune(car: number, person: number): void {
    if (this.person[car] === person) return;
    this.person[car] = person;
    this.ahead[car] = 0;
    this.off[car] = 0;
  }

  private hasRadio(person: number): boolean {
    return person >= 0 && residentPick(this.seed, person, RADIO_SALT, 0, ONE_IN) === 0;
  }

  private nearest(cars: ReturnType<RadioCars["cars"]>, x: number, z: number): number {
    let nearest = NONE;
    let least = Infinity;
    for (let car = 0; car < cars.length && car < MAX_CARS; car++) {
      const isHeard = car === this.beside;
      const { position } = cars[car]!.group;
      const away = hypot2(position.x - x, position.z - z);
      if (away > (isHeard ? LOST_BEYOND : HEARD_WITHIN) || !this.isOn(car)) continue;
      if (cars[car]!.velocity.length() > (isHeard ? LOST_ABOVE : HEARD_BELOW) || !this.world.isDriven(car)) continue;
      if (isHeard) return car;
      if (away >= least) continue;
      least = away;
      nearest = car;
    }
    return nearest;
  }

  /** The second of its own songs car `car` is at: each radio changes songs at a moment of its own. */
  private clockOf(car: number): number {
    return this.clock + residentPick(this.seed, this.person[car]!, PHASE_SALT, 0, Math.ceil(secondsToNextSong(0))) + this.ahead[car]!;
  }

  private play(car: number, gain: number, cutoff: number, x: number, z: number): WorldSong {
    const { song } = this;
    song.place = RADIO_PLACE + this.person[car]!;
    song.seed = this.seed;
    song.clock = this.clockOf(car);
    song.gain = gain;
    song.cutoff = cutoff;
    song.x = x;
    song.z = z;
    return song;
  }
}
