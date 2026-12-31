import { clamp } from "../kernel/scalar.ts";
import { isPlayAborted, LOADED_EVENT, releaseSource } from "./audio-element.ts";

/** The element's event for "there is enough of it to be heard". */
const READY_EVENT = "canplay";
const NO_TURN = -1;
/** Off its second by more than this (s) a deck jumps there; by less it runs up to `RATE_MOST` faster or slower, and within `CLOSE` it is left alone. */
const JUMP = 2;
const CLOSE = 0.08;
const RATE_MOST = 0.02;
const RATE_PER_SECOND = 0.05;
/** A gain is sent again only once it has moved this far. */
const LEVEL_STEP = 0.01;
const LEVEL_TAU_S = 0.05;
/** One silent sample: played in the tap that switches the sound on, it lets the element start later without one (iOS). */
const SILENCE = "data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==";

/** One streaming `<audio>` element that keeps to a second it is told: nothing is decoded whole. */
export class SongDeck {
  private readonly element = new Audio();
  private readonly source: MediaElementAudioSourceNode;
  private readonly level: GainNode;
  private sent = 0;
  /** The turn whose song it holds, `NO_TURN` for none, and the second that song should be at. */
  private turn = NO_TURN;
  private second = 0;
  private hasSound = false;
  /** Whether the browser lets it play without a tap, as far as is known. */
  private isArmed = false;

  constructor(context: AudioContext, into: AudioNode) {
    // The mp3s may come from another origin: without CORS the graph would get silence.
    this.element.crossOrigin = "";
    this.element.preload = "none";
    this.element.preservesPitch = false;
    this.element.addEventListener(LOADED_EVENT, this.toSecond);
    this.element.addEventListener(READY_EVENT, this.onSound);
    this.element.addEventListener("error", this.onError);
    this.source = context.createMediaElementSource(this.element);
    this.level = context.createGain();
    this.level.gain.value = 0;
    this.source.connect(this.level).connect(into);
  }

  /** In a tap: lets the element play later on without one. Again only after the browser has refused it. */
  async arm(): Promise<void> {
    if (this.isArmed) return;
    this.isArmed = true;
    if (this.turn === NO_TURN) this.element.src = SILENCE;
    await this.start();
    this.element.pause();
  }

  /** Whether it has the song of `turn` and enough of it to be heard, and may play it. */
  has(turn: number): boolean {
    return this.turn === turn && this.hasSound && this.isArmed;
  }

  /** Whether it has the song of `turn` and is about at `second` of it. */
  isNear(turn: number, second: number): boolean {
    return this.has(turn) && Math.abs(this.placeOf(second) - this.element.currentTime) < JUMP;
  }

  /** Whether the song of `turn` still has to be given (`load`). */
  lacks(turn: number): boolean {
    return this.turn !== turn;
  }

  /** The song at `url` for `turn`, from `second` on: it streams from there and stands until it is played. */
  load(turn: number, url: string, second: number): void {
    this.turn = turn;
    this.second = second;
    this.hasSound = false;
    this.element.preload = "auto";
    this.element.src = url;
    this.element.load();
  }

  /** Plays its song at `second`, as loud as `level` (0 to 1). */
  play(second: number, level: number, now: number): void {
    this.second = second;
    this.setLevel(level, now);
    if (!this.hasSound || this.element.seeking) return;
    if (this.element.paused && this.isArmed) void this.start();
    const off = this.placeOf(second) - this.element.currentTime;
    const isFar = Math.abs(off) > JUMP;
    if (isFar) this.toSecond();
    const rate = isFar || Math.abs(off) < CLOSE ? 1 : 1 + clamp(Math.round(off * RATE_PER_SECOND * 200) / 200, -RATE_MOST, RATE_MOST);
    if (rate !== this.element.playbackRate) this.element.playbackRate = rate;
  }

  /** Stands still, its song kept. */
  hold(now: number): void {
    this.setLevel(0, now);
    if (!this.element.paused) this.element.pause();
  }

  /** Lets go of its song: nothing more is streamed. */
  drop(now: number): void {
    if (this.turn === NO_TURN) return;
    this.hold(now);
    this.turn = NO_TURN;
    this.hasSound = false;
    this.element.preload = "none";
    releaseSource(this.element);
  }

  dispose(): void {
    this.element.removeEventListener(LOADED_EVENT, this.toSecond);
    this.element.removeEventListener(READY_EVENT, this.onSound);
    this.element.removeEventListener("error", this.onError);
    this.drop(0);
    this.source.disconnect();
    this.level.disconnect();
  }

  /** To its second, where the browser can: a server that answers no byte ranges lets it seek nowhere yet, and then the song plays on from what is there. */
  private readonly toSecond = (): void => {
    if (this.turn === NO_TURN) return;
    const place = this.placeOf(this.second);
    if (this.canReach(place)) this.element.currentTime = place;
  };

  private canReach(place: number): boolean {
    const { seekable } = this.element;
    for (let at = 0; at < seekable.length; at++) if (place >= seekable.start(at) && place <= seekable.end(at)) return true;
    return false;
  }

  private readonly onSound = (): void => {
    this.hasSound = this.turn !== NO_TURN;
  };

  private readonly onError = (): void => {
    this.hasSound = false;
    if (this.turn !== NO_TURN) console.warn("world music: song failed", this.element.src, this.element.error?.message);
  };

  /** Where in the file `second` is: a song shorter than its turn starts again. */
  private placeOf(second: number): number {
    const { duration } = this.element;
    return duration > 0 && Number.isFinite(duration) ? second % duration : second;
  }

  private setLevel(level: number, now: number): void {
    if (level === this.sent || (Math.abs(level - this.sent) < LEVEL_STEP && level !== 0 && level !== 1)) return;
    this.sent = level;
    this.level.gain.setTargetAtTime(level, now, LEVEL_TAU_S);
  }

  private async start(): Promise<void> {
    try {
      await this.element.play();
    } catch (reason) {
      // A pause or another song right after the call aborts it. Anything else (no tap yet) stands until the next tap.
      if (!isPlayAborted(reason)) this.isArmed = false;
    }
  }
}
