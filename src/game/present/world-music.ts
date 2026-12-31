import { clamp, clamp01 } from "../kernel/scalar.ts";
import { residentPick } from "../ai/civilians/civilian-draws.ts";
import { LOWPASS } from "./audio-mix.ts";
import { loadManifest, stationOf, trackUrl, type MusicTrack } from "./music-manifest.ts";
import { SongDeck } from "./song-deck.ts";

/** What sounds at a place in the world, as one ear hears it: the one the ear is nearest to, since two tunes never play at once. */
export type WorldSong = {
  /** Which place: its songs are its own. */
  place: number;
  name: string;
  seed: number;
  /** The city's clock (s): with the seed it says which song plays and at which second, on every machine alike. */
  clock: number;
  /** How much of the ear it takes (0 none, 1 all of it): the game's own music makes room by as much. */
  claim: number;
  gain: number;
  /** What the walls between let through (Hz). */
  cutoff: number;
  x: number;
  z: number;
};

const NOWHERE = -1;
/** A song's turn (s), and how long the one before runs on under it. Every track is longer than both. */
const TURN_SECONDS = 105;
const BLEND_SECONDS = 4;
/** The next song is fetched this long (s) before its turn. */
const AHEAD_SECONDS = 12;
/** The city's clock runs at most this many times as fast as the wall's. */
const PACE_MOST = 4;
/** The least time (s) from the game's music alone to the world's alone, and back. */
const CROSS_SECONDS = 2.4;
/** One salt for the first song and one for the step from song to song. */
const FIRST_SALT = 901;
const STEP_SALT = 902;
/** How far to a side a sound is placed at most, whole from this far off (m): nearer it is all round. */
const SIDE_MOST = 0.7;
const SIDE_FROM = 6;
const PLACE_TAU_S = 0.08;
export const GAIN_STEP = 0.005;
const SIDE_STEP = 0.02;
/** A cutoff is sent again once it has moved by this share. */
export const CUTOFF_STEP = 0.03;
/** The bass the lights go by: under this pitch (Hz), read over this many samples; its loudest of late fades by this share a second. */
const BASS_HZ = 130;
const BASS_SAMPLES = 1024;
const LOUDEST_FADES = 0.15;
/** A swell rises and falls no faster than this a second: a light that follows it never jumps, whatever the song's pace. */
const SWELL_RISES = 4;
const SWELL_FALLS = 2;

function commonDivisor(a: number, b: number): number {
  return b === 0 ? a : commonDivisor(b, a % b);
}

/** Which of `count` songs `place` plays in its `turn`: each once before any comes again, in an order of its own, the same on every machine. */
function songOf(seed: number, place: number, turn: number, count: number): number {
  if (count < 2) return 0;
  let step = 1 + residentPick(seed, place, STEP_SALT, 0, count - 1);
  while (commonDivisor(step, count) !== 1) step = (step % (count - 1)) + 1;
  return (residentPick(seed, place, FIRST_SALT, 0, count) + turn * step) % count;
}

/** How long (s) from second `clock` of a place's music until its next song. */
export function secondsToNextSong(clock: number): number {
  return TURN_SECONDS - (clock % TURN_SECONDS);
}

/** Music that plays at a place in the world: two streaming decks that take turns, through what stands between it and the ear. */
export class WorldMusic {
  /** Whatever sounds at the place goes in here, and is heard as from there: the decks, or any other source. */
  readonly input: GainNode;
  /** From 0 (the game's own music alone) to 1 (the world's alone); at a half neither is heard. */
  private crossed = 0;
  private readonly context: AudioContext;
  private readonly base: string;
  private readonly walls: readonly BiquadFilterNode[];
  private readonly loudness: GainNode;
  private readonly side: StereoPannerNode;
  private readonly bass: AnalyserNode;
  private readonly samples = new Float32Array(BASS_SAMPLES);
  private loudest = 0;
  private swelled = 0;
  private decks: readonly SongDeck[] = [];
  private tracks: readonly MusicTrack[] | null = null;
  private place = NOWHERE;
  /** How far (s) the song has run ahead of the city's clock, which slow motion, a clip or a slow machine holds back, and where that clock was when it was last heard. */
  private slip = 0;
  private heardAt = NaN;
  /** How loud the place was when it was last heard: what fades as he leaves it. */
  private gain = 0;
  private sentGain = 0;
  private sentCutoff = 0;
  private sentSide = 0;
  private started = 0;
  private startedTurn = NOWHERE;
  private title = "";

  constructor(context: AudioContext, into: AudioNode, base: string) {
    this.context = context;
    this.base = base;
    this.input = context.createGain();
    this.walls = [context.createBiquadFilter(), context.createBiquadFilter()];
    this.loudness = context.createGain();
    this.loudness.gain.value = 0;
    this.side = context.createStereoPanner();
    for (const wall of this.walls) wall.type = LOWPASS;
    const low = context.createBiquadFilter();
    low.type = LOWPASS;
    low.frequency.value = BASS_HZ;
    this.bass = context.createAnalyser();
    this.bass.fftSize = BASS_SAMPLES;
    this.input.connect(low).connect(this.bass);
    this.input.connect(this.walls[0]!).connect(this.walls[1]!).connect(this.loudness).connect(this.side).connect(into);
  }

  /** In a tap that leaves sound and music on: makes the decks, or gives one the browser refused another go. */
  arm(): void {
    if (this.decks.length === 0) this.decks = [new SongDeck(this.context, this.input), new SongDeck(this.context, this.input)];
    for (const deck of this.decks) void deck.arm();
  }

  /** How loud the game's own music may be beside it (0 to 1), and how loud the place is: never both. */
  get gameShare(): number {
    return clamp01(1 - 2 * this.crossed);
  }

  get share(): number {
    return clamp01(2 * this.crossed - 1);
  }

  /** Songs that have come on here so far, and the last one's "Artist – Title · Place". */
  get serial(): number {
    return this.started;
  }

  get nowPlaying(): string {
    return this.title;
  }

  /** How strong the bass is now against its loudest of late (0 to 1), as it is at the place itself, `dt` s after it was last asked. */
  swell(dt: number): number {
    this.bass.getFloatTimeDomainData(this.samples);
    let power = 0;
    for (let at = 0; at < BASS_SAMPLES; at++) power += this.samples[at]! * this.samples[at]!;
    const loud = Math.sqrt(power / BASS_SAMPLES);
    this.loudest = Math.max(loud, this.loudest * (1 - LOUDEST_FADES * Math.min(1, dt)));
    const now = this.loudest > 0 ? loud / this.loudest : 0;
    this.swelled = clamp(now, this.swelled - SWELL_FALLS * dt, this.swelled + SWELL_RISES * dt);
    return this.swelled;
  }

  /** Sound or music is off: silent at once, nothing held. */
  hush(): void {
    this.crossed = 0;
    this.leave();
  }

  /** Once a frame: `song` is what the ear is near to (null: nothing), `ear` its matrix, `live` whether anything is to be heard at all. */
  frame(dt: number, song: WorldSong | null, ear: ArrayLike<number>, live: boolean): void {
    if (this.decks.length === 0) return;
    const isHere = song !== null && song.claim > 0 && song.place === this.place;
    if (!isHere && this.crossed === 0) this.goTo(song);
    const claim = isHere && this.isSounding(song) ? song.claim : 0;
    this.crossed = clamp(claim, this.crossed - dt / CROSS_SECONDS, this.crossed + dt / CROSS_SECONDS);
    if (!isHere) {
      this.send(this.gain * this.share, this.sentCutoff, this.sentSide);
      return;
    }
    const moved = song.clock - this.heardAt;
    this.heardAt = song.clock;
    // A farther step is no pace: the clock was set, or the radio asked for its next song.
    if (live && moved >= 0 && moved < PACE_MOST * dt) this.slip += dt - moved;
    this.turnDecks(song, live);
    this.gain = song.gain;
    this.send(this.gain * this.share, song.cutoff, sideOf(song, ear));
  }

  dispose(): void {
    for (const deck of this.decks) deck.dispose();
    this.side.disconnect();
  }

  private goTo(song: WorldSong | null): void {
    if (song === null || song.claim === 0) {
      this.leave();
      return;
    }
    if (this.place !== NOWHERE) this.leave();
    this.place = song.place;
    if (this.tracks === null) void this.loadTracks();
  }

  private leave(): void {
    if (this.place === NOWHERE) return;
    this.place = NOWHERE;
    this.slip = 0;
    this.heardAt = NaN;
    this.startedTurn = NOWHERE;
    for (const deck of this.decks) deck.drop(this.context.currentTime);
  }

  private async loadTracks(): Promise<void> {
    this.tracks = [];
    try {
      this.tracks = (await loadManifest(this.base)).filter((track) => stationOf(track) === "high");
    } catch (reason) {
      console.warn("world music: no songs", reason);
    }
  }

  private clockOf(song: WorldSong): number {
    return song.clock + this.slip;
  }

  /** Whether the turn's song is heard, or still the one before it, which runs out until the turn's has come in. */
  private isSounding(song: WorldSong): boolean {
    const clock = this.clockOf(song);
    const turn = Math.floor(clock / TURN_SECONDS);
    return this.decks[turn & 1]!.has(turn) || this.decks[(turn + 1) & 1]!.isNear(turn - 1, clock - (turn - 1) * TURN_SECONDS);
  }

  /** The turn's song on one deck; on the other the one before while it runs out, then the next as its turn comes near. */
  private turnDecks(song: WorldSong, live: boolean): void {
    if (this.tracks === null || this.tracks.length === 0) return;
    const clock = this.clockOf(song);
    const turn = Math.floor(clock / TURN_SECONDS);
    const second = clock - turn * TURN_SECONDS;
    const blend = Math.min(1, second / BLEND_SECONDS);
    this.follow(song, turn, second, Math.sqrt(blend), live);
    const other = this.decks[(turn + 1) & 1]!;
    if (blend < 1 && other.isNear(turn - 1, second + TURN_SECONDS)) this.follow(song, turn - 1, second + TURN_SECONDS, Math.sqrt(1 - blend), live);
    else if (second > TURN_SECONDS - AHEAD_SECONDS) this.fetch(song, turn + 1, 0);
    else other.drop(this.context.currentTime);
    this.name(song, turn);
  }

  private fetch(song: WorldSong, turn: number, second: number): void {
    const deck = this.decks[turn & 1]!;
    if (deck.lacks(turn)) deck.load(turn, trackUrl(this.base, this.trackOf(song, turn)), second);
  }

  private follow(song: WorldSong, turn: number, second: number, level: number, live: boolean): void {
    this.fetch(song, turn, second);
    const deck = this.decks[turn & 1]!;
    if (live) deck.play(second, level, this.context.currentTime);
    else deck.hold(this.context.currentTime);
  }

  private trackOf(song: WorldSong, turn: number): MusicTrack {
    return this.tracks![songOf(song.seed, song.place, turn, this.tracks!.length)]!;
  }

  /** The song that has come on, told once it is what one hears. */
  private name(song: WorldSong, turn: number): void {
    if (turn === this.startedTurn || this.share === 0) return;
    this.startedTurn = turn;
    const track = this.trackOf(song, turn);
    this.title = `${track.artist} – ${track.title} · ${song.name}`;
    this.started++;
  }

  private send(gain: number, cutoff: number, side: number): void {
    const now = this.context.currentTime;
    if (Math.abs(gain - this.sentGain) > GAIN_STEP || (gain === 0 && this.sentGain !== 0)) {
      this.sentGain = gain;
      this.loudness.gain.setTargetAtTime(gain, now, PLACE_TAU_S);
    }
    if (Math.abs(cutoff - this.sentCutoff) > CUTOFF_STEP * this.sentCutoff) {
      this.sentCutoff = cutoff;
      for (let wall = 0; wall < this.walls.length; wall++) this.walls[wall]!.frequency.setTargetAtTime(cutoff, now, PLACE_TAU_S);
    }
    if (Math.abs(side - this.sentSide) > SIDE_STEP) {
      this.sentSide = side;
      this.side.pan.setTargetAtTime(side, now, PLACE_TAU_S);
    }
  }
}

/** To which side of `ear` (a camera's matrix) `song`'s place lies: -1 left, 1 right, less the nearer it is. */
function sideOf(song: WorldSong, ear: ArrayLike<number>): number {
  const dx = song.x - ear[12]!;
  const dz = song.z - ear[14]!;
  const away = Math.sqrt(dx * dx + dz * dz);
  return away === 0 ? 0 : ((dx * ear[0]! + dz * ear[2]!) / away) * SIDE_MOST * Math.min(1, away / SIDE_FROM);
}
