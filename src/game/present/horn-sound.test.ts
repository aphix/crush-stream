import { describe, expect, it } from "vitest";
import { runJob } from "./ambient-jobs.ts";
import type { renderOffThread } from "./audio-render-remote.ts";
import { FakeContext, FakeNode } from "./hit-sound.test-util.ts";
import { HornSound } from "./horn-sound.ts";

function street() {
  const ctx = new FakeContext(true);
  const render: typeof renderOffThread = (jobs, onResult) => {
    for (const job of jobs) onResult(job, runJob(job));
    return { cancel: () => {} };
  };
  return { ctx, horns: new HornSound(ctx, new FakeNode(true), new Float64Array(16), render) };
}

describe("given a listener in the street", () => {
  // mutation: sed -i 's/^const HEARD_M = 90;/const HEARD_M = 900;/' src/game/present/horn-sound.ts
  // mutation: sed -i 's/^const VOICES = 3;/const VOICES = 5;/' src/game/present/horn-sound.ts
  // mutation: sed -i 's/end <= ctx.currentTime/end < 0/' src/game/present/horn-sound.ts
  it("when cars honk, then one 100 m off is not heard, three at once are and a fourth is not, and it is heard again once they are done", () => {
    const { ctx, horns } = street();
    horns.honk(1, 100, 0, 0);
    expect(ctx.sources.length, "100 m off").toBe(0);
    for (let car = 1; car <= 4; car++) horns.honk(car, 10 * car, 0, 0);
    expect(ctx.sources.length, "at once").toBe(3);
    expect(ctx.sources[1]!.sentTo!.sentTo!.sentTo!.positionX.value, "where the second sounds").toBe(20);
    ctx.currentTime += 2;
    horns.honk(4, 40, 0, 0);
    expect(ctx.sources.length, "two seconds later").toBe(4);
  });
});
