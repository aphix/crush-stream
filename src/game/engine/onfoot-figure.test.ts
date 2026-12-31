import { describe, expect, it } from "vitest";
import { ActFigure } from "./onfoot-figure.ts";

/** A fast screen's frame (s), and an escort's pace (m/s). */
const FRAME = 1 / 150;
const PACE = 1.2;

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

  it("when the physics worker has no answer yet in some frames, then he is drawn walking at his pace in every one of them, neither standing nor running", () => {
    const speeds = led(new ActFigure(), 300, PACE, (frame) => frame % 5 !== 1 && frame % 3 !== 2).slice(30);
    expect(Math.min(...speeds), "slowest (m/s)").toBeGreaterThan(0.9 * PACE);
    expect(Math.max(...speeds), "fastest (m/s)").toBeLessThan(1.1 * PACE);
  });

  it("when he comes to a stop, then he is drawn standing within a fifth of a second", () => {
    const figure = new ActFigure();
    expect(led(figure, 60, PACE, () => true).at(-1), "control: he walks (m/s)").toBeCloseTo(PACE, 6);
    expect(led(figure, 30, 0, () => true, figure.pose.x).at(-1), "speed (m/s)").toBe(0);
  });
});
