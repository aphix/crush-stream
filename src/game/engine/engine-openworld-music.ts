import { tickAt } from "../ai/civilians/civilian-clock.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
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

/** What the open world plays that is music, and how the eye's place hears it: the club's, in its cellar and through its door. */
export class PlaceMusic {
  private readonly song: WorldSong = { place: -1, name: "", seed: 0, clock: 0, claim: 0, gain: 0, cutoff: OPEN_HZ, x: 0, z: 0 };
  private readonly club: number;
  private readonly stair: ArrayLike<number>;
  private readonly stairLength: number;
  private x = NaN;
  private y = 0;
  private z = 0;
  private speed = 0;

  constructor({ places }: OpenWorldMap) {
    this.club = places.findIndex((place) => place.interior === "club");
    const club = places[this.club];
    this.stair = club?.stair ?? [0, 0, 0, 0, 0, 0];
    const { stair } = this;
    this.stairLength = hypot3(stair[STAIR_ENDS.roomX]! - stair[STAIR_ENDS.streetX]!, stair[STAIR_ENDS.roomY]! - stair[STAIR_ENDS.streetY]!, stair[STAIR_ENDS.roomZ]! - stair[STAIR_ENDS.streetZ]!);
    Object.assign(this.song, { place: this.club, name: club?.name ?? "", x: club?.x ?? 0, z: club?.z ?? 0 });
  }

  /** Whether somebody plays at the club's decks at the city's second `clock`: with nobody there it is silent. */
  isPlaying(state: CityState, clock: number): boolean {
    return this.club >= 0 && withinHours(state, this.club, tickAt(clock)) && playerAt(state, this.club, clock) >= 0;
  }

  /** Once a frame: what an eye at (x, y, z) hears at the city's second `clock`, or null where no music reaches it. */
  hear(state: CityState, clock: number, x: number, y: number, z: number, dt: number): WorldSong | null {
    this.follow(x, y, z, dt);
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
