import { describe, expect, it } from "vitest";
import { Ear } from "./spatial-pan.ts";

const REF = 6;
const ROLLOFF = 2;
/** The matrix of a camera at (x, y, z) turned `quarters` quarter turns left about the vertical: its right, up and back axes, then its place. */
const camera = (x: number, y: number, z: number, quarters = 0): number[] => {
  const [c = 1, s = 0] = [[1, 0], [0, 1], [-1, 0]][quarters] ?? [];
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, x, y, z, 1];
};

/** The pan and distance gain of a source at (x, y, z) heard from `listener`. */
function heard(listener: number[], x: number, y: number, z: number): { pan: number; gain: number } {
  const ear = new Ear();
  ear.set(listener);
  ear.hear(x, y, z, REF, ROLLOFF);
  return { pan: ear.pan, gain: ear.gain };
}

describe("given a listener at the origin looking down -z", () => {
  const at = camera(0, 0, 0);

  it("when a source is 10 m ahead, then it is panned to the middle at the inverse model's gain; inside the reference distance the gain is 1", () => {
    const ahead = heard(at, 0, 0, -10);
    expect(ahead.pan, "pan").toBeCloseTo(0, 12);
    expect(ahead.gain, "gain").toBeCloseTo(REF / (REF + ROLLOFF * (10 - REF)), 12);
    expect(heard(at, 0, 0, -3).gain, "inside the reference distance").toBe(1);
  });

  it("when a source is 10 m to the right and to the left, then it is panned fully to that side", () => {
    expect(heard(at, 10, 0, 0).pan, "right").toBeCloseTo(1, 12);
    expect(heard(at, -10, 0, 0).pan, "left").toBeCloseTo(-1, 12);
  });

  it("when a source is behind, then it pans as the same source in front: dead behind in the middle, behind and to the right halfway right", () => {
    expect(heard(at, 0, 0, 10).pan, "dead behind").toBeCloseTo(0, 12);
    expect(heard(at, 10, 0, 10).pan, "behind and to the right").toBeCloseTo(0.5, 12);
    expect(heard(at, 10, 0, -10).pan, "ahead and to the right").toBeCloseTo(0.5, 12);
  });

  it("when a source is raised, then its height does not move the pan, as the equal-power panner ignores elevation; straight above, or on the listener, it pans to the middle", () => {
    expect(heard(at, 10, 10, 0).pan, "up and to the right").toBeCloseTo(1, 12);
    expect(heard(at, 0, 10, 0).pan, "straight above").toBe(0);
    const onTop = heard(at, 0, 0, 0);
    expect(onTop.pan, "on the listener: pan").toBe(0);
    expect(onTop.gain, "on the listener: gain").toBe(1);
  });
});

describe("given a listener at (3, 4, 5) turned a quarter turn left", () => {
  const at = camera(3, 4, 5, 1);

  it("when a source is 10 m along its facing and 10 m on its right, then it pans to the middle and fully right: the turn is read from the matrix", () => {
    expect(heard(at, 3 - 10, 4, 5).pan, "ahead (-x)").toBeCloseTo(0, 12);
    expect(heard(at, 3, 4, 5 - 10).pan, "right (-z)").toBeCloseTo(1, 12);
  });
});
