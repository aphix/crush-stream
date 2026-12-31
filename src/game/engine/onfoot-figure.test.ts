import { describe, expect, it } from "vitest";
import { WALKING_ABOVE } from "../present/civilian-anim.ts";
import { WALK_SPEED } from "../present/walker-locomotion.ts";
import { ActFigure } from "./onfoot-figure.ts";

/** A fast screen's frame (s), and an escort's pace (m/s). */
const FRAME = 1 / 150;
const PACE = 1.2;
/** He has got into his stride after so many frames, and has stood long enough to be drawn standing after so many. */
const STRIDES = 150;
const STOPS = 100;

describe("given a player in cuffs led off on a fast screen", () => {
  /** Frames of the figure over a body that goes `speed` m/s and whose place is news only in the frames `isNews` names, from `x` on; the speeds he is drawn at. */
  const led = (figure: ActFigure, frames: number, speed: number, isNews: (frame: number) => boolean, x = 0): number[] => {
    let shown = x;
    return Array.from({ length: frames }, (_, frame) => {
      if (isNews(frame)) shown = x + speed * frame * FRAME;
      figure.grasp(true, shown, 0, 0, 0, FRAME);
      return figure.pose.speed;
    });
  };

  it("when his body goes far in one frame and hardly at all in the next, then he is drawn walking in every one of them, neither standing nor running", () => {
    const speeds = led(new ActFigure(), 2 * STRIDES, PACE, (frame) => frame % 5 !== 1 && frame % 3 !== 2).slice(STRIDES);
    expect(Math.min(...speeds), "slowest (m/s)").toBeGreaterThan(0.8 * PACE);
    expect(Math.max(...speeds), "fastest (m/s)").toBeLessThan(WALK_SPEED);
  });

  it("when he comes to a stop, then he is drawn standing soon after", () => {
    const figure = new ActFigure();
    expect(led(figure, STRIDES, PACE, () => true).at(-1), "control: he walks (m/s)").toBeCloseTo(PACE, 1);
    expect(led(figure, STOPS, 0, () => true, figure.pose.x).at(-1), "speed (m/s)").toBeLessThan(WALKING_ABOVE);
  });
});
