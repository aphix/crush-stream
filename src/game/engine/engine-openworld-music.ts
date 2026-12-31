import { tickAt } from "../ai/civilians/civilian-clock.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { isPlaceDark } from "../ai/civilians/society-blackout.ts";
import { playerAt } from "../ai/civilians/society-decks.ts";
import { withinHours } from "../ai/civilians/society-hours.ts";
import { EYE_HEIGHT } from "../ai/openworld-crime/crime-constants.ts";
import { hypot2, hypot3 } from "../kernel/physics-core.js";
import { clamp01 } from "../kernel/scalar.ts";
import type { WorldSong } from "../present/world-music.ts";
import { type OpenWorldMap, STAIR_ENDS } from "../world/openworld/walk-graph.ts";

/** An eye this high (m) over the street is on it; under that it is on the stair or in the cellar. */
const OVER_STREET = 1;
/** Within this (m) of the stair's middle line an eye under the street is on the stair. */
const STAIR_HALF = 0.9;
/** What comes through (Hz) in the room itself, at the street door, and from `BASS_FROM` (m) past it on: only the bass. */
const OPEN_HZ = 18000;
const DOOR_HZ = 1000;
const BASS_HZ = 140;
const BASS_FROM = 6;
/** How loud it is at the door, and how far from it (m) that is down to half. */
const DOOR_GAIN = 0.6;
const HALF_AT = 8;
/** The game's own music starts to make room this far (m) from the door, and has by the nearer distance. */
const CLAIM_FROM = 25;
const CLAIM_WHOLE = 12;
/** In the open air what one hears is half as loud this far (m) from where it plays, whole up to the first of these distances (m), and at its reach only what is under this pitch (Hz). */
const OPEN_AIR_HALF_AT = 14;
const WHOLE_WITHIN = 4;
const OPEN_AIR_FAR_HZ = 500;
/** One dances this close (m) to a speaker in the open. */
const DANCED_WITHIN = 7;
/** Whoever goes by this fast (m/s) keeps his own music; at the slower speed he hears the place's. */
const PASSES_BY = 12;
const LISTENS = 6;
const SPEED_TAU_S = 0.4;
/** Farther than this (m) in one frame the eye was put there. */
const CUT = 4;

/** How far `at` is on the way from `from` to `to` (0 to 1). */
const wayTo = (at: number, from: number, to: number): number => clamp01((at - from) / (to - from));
/** The pitch `share` of the way from `low` to `high`, as an ear divides it. */
const pitchBetween = (low: number, high: number, share: number): number => low * (high / low) ** share;

/** Music that plays in the open: `place` is a number of its own, no place's of the map (its songs are picked by it), `reach` how far off (m) it is heard, `plays` whether it does at the city's second `clock`, the same on every machine. */
type OpenAirMusic = { place: number; name: string; x: number; z: number; reach: number; plays(state: CityState, clock: number): boolean };

/** What the open world plays that is music, and how the eye's place hears it: the club's, in its cellar and through its door, and what plays in the open. */
export class PlaceMusic {
  private readonly song: WorldSong = { place: -1, name: "", seed: 0, clock: 0, claim: 0, gain: 0, cutoff: OPEN_HZ, x: 0, z: 0 };
  private readonly openAir: readonly OpenAirMusic[];
  private readonly openAirSong: WorldSong = { ...this.song };
  private readonly club: number;
  private readonly stair: ArrayLike<number>;
  private readonly stairLength: number;
  private x = NaN;
  private y = 0;
  private z = 0;
  private speed = 0;

  constructor({ places }: OpenWorldMap, openAir: readonly OpenAirMusic[] = []) {
    this.openAir = openAir;
    this.club = places.findIndex((place) => place.interior === "club");
    const club = places[this.club];
    this.stair = club?.stair ?? [0, 0, 0, 0, 0, 0];
    const { stair } = this;
    this.stairLength = hypot3(stair[STAIR_ENDS.roomX]! - stair[STAIR_ENDS.streetX]!, stair[STAIR_ENDS.roomY]! - stair[STAIR_ENDS.streetY]!, stair[STAIR_ENDS.roomZ]! - stair[STAIR_ENDS.streetZ]!);
    Object.assign(this.song, { place: this.club, name: club?.name ?? "", x: club?.x ?? 0, z: club?.z ?? 0 });
  }

  /** Whether somebody plays at the club's decks at the city's second `clock`: with nobody there, or without power, it is silent. */
  isPlaying(state: CityState, clock: number): boolean {
    const tick = tickAt(clock);
    return this.club >= 0 && withinHours(state, this.club, tick) && !isPlaceDark(state, this.club, tick) && playerAt(state, this.club, clock) >= 0;
  }

  /** Once a frame: what an eye at (x, y, z) hears at the city's second `clock`, or null where no music reaches it. */
  hear(state: CityState, clock: number, x: number, y: number, z: number, dt: number): WorldSong | null {
    this.follow(x, y, z, dt);
    return this.hearClub(state, clock, x, y, z) ?? this.hearOpenAir(state, clock, x, y, z);
  }

  /** The nearest of what plays in the open. */
  private hearOpenAir(state: CityState, clock: number, x: number, y: number, z: number): WorldSong | null {
    let source: OpenAirMusic | null = null;
    let away = Infinity;
    for (let at = 0; at < this.openAir.length; at++) {
      const one = this.openAir[at]!;
      const off = hypot2(one.x - x, one.z - z);
      if (off >= one.reach || off >= away || !one.plays(state, clock)) continue;
      source = one;
      away = off;
    }
    // Under the street none of it is heard.
    if (source === null || y < 0) return null;
    const song = this.openAirSong;
    song.claim = (1 - wayTo(away, source.reach / 2, source.reach)) * (1 - wayTo(this.speed, LISTENS, PASSES_BY));
    if (song.claim === 0) return null;
    const past = Math.max(0, away - WHOLE_WITHIN);
    song.place = source.place;
    song.name = source.name;
    song.x = source.x;
    song.z = source.z;
    song.seed = state.seed;
    song.clock = clock;
    song.gain = 1 / (1 + (past / OPEN_AIR_HALF_AT) ** 2);
    song.cutoff = pitchBetween(OPEN_HZ, OPEN_AIR_FAR_HZ, clamp01(past / source.reach));
    return song;
  }

  /** Whether one dances at (x, z), the eye at height `y`: in the club's room or close to a speaker in the open, while it plays. */
  isDancedAt(state: CityState, clock: number, x: number, y: number, z: number): boolean {
    if (this.isPlaying(state, clock) && this.wayOut(x, y, z) === 0) return true;
    for (let at = 0; at < this.openAir.length; at++) {
      const source = this.openAir[at]!;
      if (hypot2(x - source.x, z - source.z) <= DANCED_WITHIN && source.plays(state, clock)) return true;
    }
    return false;
  }

  private hearClub(state: CityState, clock: number, x: number, y: number, z: number): WorldSong | null {
    if (!this.isPlaying(state, clock)) return null;
    const { song, stairLength } = this;
    const out = this.wayOut(x, y, z);
    const past = Math.max(0, out - stairLength);
    song.claim = (1 - wayTo(past, CLAIM_WHOLE, CLAIM_FROM)) * (1 - wayTo(this.speed, LISTENS, PASSES_BY));
    if (song.claim === 0) return null;
    const down = clamp01(out / stairLength);
    song.seed = state.seed;
    song.clock = clock;
    song.gain = (1 + (DOOR_GAIN - 1) * down) / (1 + (past / HALF_AT) ** 2);
    song.cutoff = past > 0 ? pitchBetween(DOOR_HZ, BASS_HZ, clamp01(past / BASS_FROM)) : pitchBetween(OPEN_HZ, DOOR_HZ, down);
    return song;
  }

  /** How far (m) the way from the club's room to the eye is: none in the room, then up the stair, out of the door and on. */
  private wayOut(x: number, y: number, z: number): number {
    const { stair, stairLength } = this;
    const topX = stair[STAIR_ENDS.streetX]!;
    const topY = stair[STAIR_ENDS.streetY]!;
    const topZ = stair[STAIR_ENDS.streetZ]!;
    if (y > topY + OVER_STREET) return stairLength + hypot3(x - topX, y - EYE_HEIGHT - topY, z - topZ);
    const alongX = stair[STAIR_ENDS.roomX]! - topX;
    const alongZ = stair[STAIR_ENDS.roomZ]! - topZ;
    const level = hypot2(alongX, alongZ);
    const along = ((x - topX) * alongX + (z - topZ) * alongZ) / level;
    const aside = Math.abs((x - topX) * alongZ - (z - topZ) * alongX) / level;
    return aside > STAIR_HALF || along > level ? 0 : stairLength * (1 - clamp01(along / level));
  }

  private follow(x: number, y: number, z: number, dt: number): void {
    const moved = hypot3(x - this.x, y - this.y, z - this.z);
    if (dt > 0 && moved < CUT) this.speed += (moved / dt - this.speed) * (1 - Math.exp(-dt / SPEED_TAU_S));
    else if (!(moved < CUT)) this.speed = 0;
    this.x = x;
    this.y = y;
    this.z = z;
  }
}
