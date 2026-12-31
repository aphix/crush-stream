import { FRAME_HZ } from "../kernel/constants.ts";

/** Above this speed he watches: a hand on the controls is normal speed again, nothing sounds, and passers-by have no bodies. */
export const WATCHES_ABOVE = 2;
/** The fastest a scene other than the open world runs: its steps are the clock's, not whole beats. */
export const SCENE_TIME_MAX = 2;
/** A beat: what a frame at normal speed and 60 frames a second is to the city. */
export const BEAT_S = 1 / FRAME_HZ;
/** A frame drawn at least this often (ms) while time runs fast: beats are done until the drawing would come later. */
const DRAWN_EVERY_MS = 1000 / 30;
/** What a frame leaves the browser of `DRAWN_EVERY_MS` (ms). */
const SPARE_MS = 2;
/** A beat's and a drawing's cost join their running means at this weight. */
const COST_WEIGHT = 0.1;
/** A beat short of due by less than this share of one is due: the clock's rounding, which without it put a beat off to the next frame. */
const BEAT_ROUNDING = 1e-6;
/** The speed reached is a mean over about this long (s). */
const REACHED_OVER_S = 1;

/**
 * Time running faster than the wall clock: each frame does several whole beats, each a frame's work at normal speed in the same order, and draws the last one alone.
 * What does not fit into a frame is not done and not owed: the city falls short of the speed asked for (`reached`), and never catches up in a burst. It never falls under normal speed for that.
 */
export class FastTime {
  /** The speed really reached of late, 1 at normal speed. */
  reached = 1;
  /** Beats due that no frame has done yet: under one after each frame. */
  private due = 0;
  private beatMs = 0;
  private drawMs = 0;

  /** Normal speed again: nothing is owed, and what beats cost is learned anew. */
  reset(): void {
    this.reached = 1;
    this.due = this.beatMs = this.drawMs = 0;
  }

  /** Whether a whole beat is due `wallS` after the last frame that did any: a fast screen asks for frames more often than that. */
  isDue(wallS: number, speed: number): boolean {
    return this.due + (wallS * speed) / BEAT_S >= 1 - BEAT_ROUNDING;
  }

  /**
   * One frame `wallS` after the last at `speed` times normal: `beat` once for each beat that is due and fits, told whether it is the one to draw. A frame does one at least (`isDue`).
   * `now` reads the wall clock (ms).
   */
  frame(wallS: number, speed: number, now: () => number, beat: (isDrawn: boolean) => void): void {
    this.due += (wallS * speed) / BEAT_S;
    const start = now();
    let done = 0;
    for (let from = start, isDrawn = false; !isDrawn; ) {
      // The beat after this one would have to be drawn, and that would come too late. The beats normal speed owes are done all the same.
      isDrawn = this.due - done < 2 - BEAT_ROUNDING || ((done + 1) * BEAT_S >= wallS && from - start + 2 * this.beatMs + this.drawMs > DRAWN_EVERY_MS - SPARE_MS);
      beat(isDrawn);
      done++;
      const to = now();
      // A frame of one beat learns nothing of what a second would cost: the guess is trusted a little less each time, or one slow beat would hold the city at one a frame for good.
      if (isDrawn && done === 1) this.beatMs *= 1 - COST_WEIGHT;
      if (isDrawn) this.drawMs = mean(this.drawMs, Math.max(0, to - from - this.beatMs));
      else this.beatMs = mean(this.beatMs, to - from);
      from = to;
    }
    this.due = Math.max(0, Math.min(this.due - done, 1));
    if (wallS > 0) this.reached += ((done * BEAT_S) / wallS - this.reached) * (1 - Math.exp(-wallS / REACHED_OVER_S));
  }
}

/** `was` moved toward `value`; the first is taken as it is. */
const mean = (was: number, value: number): number => (was === 0 ? value : was + COST_WEIGHT * (value - was));
