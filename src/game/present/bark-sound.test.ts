import { describe, expect, it } from "vitest";
import { BARK_HEARD_M, BarkSound } from "./bark-sound.ts";
import { FakeContext, FakeNode, type FakeSource } from "./hit-sound.test-util.ts";

/** The listener's matrix elements, at the origin. */
const LISTENER = new Float64Array(16);

function recorded(): { ctx: FakeContext; sound: BarkSound; last: () => FakeSource } {
  const ctx = new FakeContext(true);
  return { ctx, sound: new BarkSound(ctx, new FakeNode(true), LISTENER), last: () => ctx.sources[ctx.sources.length - 1]! };
}

describe("given dogs that bark near the listener", () => {
  it("when a small one and a big one bark from the same spot, then the small one's bark is the higher by about the share it is smaller", () => {
    const { ctx, sound, last } = recorded();
    sound.bark(0.75, 3, 0, 0);
    const small = last().playbackRate.value;
    ctx.currentTime = 1;
    sound.bark(1.25, 3, 0, 0);
    expect(small / last().playbackRate.value, "the small one's pitch to the big one's").toBeCloseTo(1.25 / 0.75, 5);
  });

  it("when one barks 3 m off, 30 m off and out of hearing, then the far one is under a third as loud, and the last is not played", () => {
    const { ctx, sound, last } = recorded();
    sound.bark(1, 3, 0, 0);
    const near = last().sentTo!.gain.value;
    ctx.currentTime = 1;
    sound.bark(1, 30, 0, 0);
    expect(last().sentTo!.gain.value / near, "30 m to 3 m").toBeLessThan(1 / 3);
    ctx.currentTime = 2;
    expect(sound.bark(1, BARK_HEARD_M + 1, 0, 0), "out of hearing").toBe(false);
  });

  it("when more bark at once than there are voices, then the ones under way are not cut off", () => {
    const { ctx, sound } = recorded();
    const heard = Array.from({ length: 5 }, () => sound.bark(1, 3, 0, 0));
    expect(heard.filter(Boolean), "barks heard at once").toHaveLength(3);
    ctx.currentTime = 1;
    expect(sound.bark(1, 3, 0, 0), "a second later there is a voice again").toBe(true);
  });
});
