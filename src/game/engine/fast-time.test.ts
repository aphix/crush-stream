import { describe, expect, it } from "vitest";
import { BEAT_S, FastTime } from "./fast-time.ts";

/** `seconds` of a screen of `hz` at `speed`, a beat costing `beatMs` and drawing one `drawMs` more: the city's seconds, the pictures drawn, the longest frame (ms). */
function watch({ hz = 60, speed, seconds = 4, beatMs, drawMs, firstMs = beatMs }: { hz?: number; speed: number; seconds?: number; beatMs: number; drawMs: number; firstMs?: number }) {
  const fast = new FastTime();
  const refresh = 1000 / hz;
  let ms = 0, last = 0, beats = 0, drawn = 0, longest = 0, drawnTwice = 0;
  while (ms < seconds * 1000) {
    // The browser calls at the next refresh after the last frame's work.
    ms = (Math.floor(ms / refresh + 1e-6) + 1) * refresh;
    const wallS = (ms - last) / 1000;
    if (!fast.isDue(wallS, speed)) continue;
    last = ms;
    const from = ms;
    let pictures = 0;
    fast.frame(wallS, speed, () => ms, (isDrawn) => {
      ms += beats++ === 0 ? firstMs : beatMs;
      if (!isDrawn) return;
      ms += drawMs;
      pictures++;
    });
    drawn += pictures;
    if (pictures !== 1) drawnTwice++;
    // The first frame does not know yet what a beat costs.
    if (from > 100) longest = Math.max(longest, ms - from);
  }
  return { speed: (beats * BEAT_S) / (ms / 1000), pictures: drawn / (ms / 1000), longest, drawnTwice, reached: fast.reached };
}

describe("given time running faster than the clock", () => {
  it("when the machine is quick enough, then the city goes exactly as fast as asked, on a 60 Hz and on a 144 Hz screen, one picture a frame", () => {
    for (const hz of [60, 144]) {
      for (const speed of [1.5, 2, 5, 10]) {
        const seen = watch({ hz, speed, beatMs: 0.2, drawMs: 3 });
        expect(seen.speed, `${speed}x at ${hz} Hz`).toBeCloseTo(speed, 1);
        expect(seen.reached, `the speed shown for ${speed}x at ${hz} Hz`).toBeCloseTo(speed, 0);
        expect(seen.drawnTwice, `frames without exactly one picture, ${speed}x at ${hz} Hz`).toBe(0);
      }
    }
  });

  it("when beats cost too much for the speed asked, then it still draws near 30 pictures a second, falls short, and shows the speed it really reached", () => {
    const seen = watch({ speed: 10, beatMs: 4, drawMs: 8 });
    expect(seen.pictures, "pictures a second").toBeGreaterThan(28);
    expect(seen.speed, "falls short of 10x").toBeLessThan(4);
    expect(seen.speed, "but several beats a frame").toBeGreaterThan(2);
    expect(seen.reached, "the speed shown").toBeCloseTo(seen.speed, 0);
    expect(seen.longest, "the longest frame (ms)").toBeLessThan(1000 / 30);
  });

  it("when a picture takes 32 ms and a beat 4, then the city goes at normal speed at least, whatever was asked", () => {
    for (const speed of [2, 10]) expect(watch({ speed, seconds: 20, beatMs: 4, drawMs: 32 }).speed, `asked for ${speed}x`).toBeGreaterThan(0.98);
  });

  it("when 48 frames of a sixtieth pass at ten times, then the city does 480 beats, whatever the clock read as they began", () => {
    // Counted on from 10, 40 or 200 s the same frames come out a hair short of a sixtieth.
    for (const from of [5_000, 10_000, 20_000, 40_000, 100_000, 200_000, 86_400_000]) {
      const fast = new FastTime();
      let ms = from, beats = 0;
      for (let frame = 0; frame < 48; frame++) {
        const last = ms;
        ms += BEAT_S * 1000;
        const wallS = (ms - last) / 1000;
        if (fast.isDue(wallS, 10)) fast.frame(wallS, 10, () => ms, () => void beats++);
      }
      expect(beats, `beats from ${from / 1000} s`).toBe(480);
    }
  });

  it("when the very first beat takes 60 ms, then the city is as fast a few seconds later as if it had not", () => {
    const usual = watch({ speed: 10, seconds: 20, beatMs: 1.6, drawMs: 12 });
    const held = watch({ speed: 10, seconds: 20, beatMs: 1.6, drawMs: 12, firstMs: 60 });
    expect(usual.speed, "the usual speed").toBeGreaterThan(5);
    expect(held.reached, "the speed at the end").toBeCloseTo(usual.reached, 0);
  });

  it("when one frame was held up for a tenth of a second, then the next does no more beats than its own time asks for", () => {
    const fast = new FastTime();
    let ms = 0, beats = 0;
    const beat = (): void => void (beats++, (ms += 100));
    fast.frame(0.1, 10, () => ms, beat);
    beats = 0;
    fast.frame(BEAT_S, 2, () => ms, () => void beats++);
    expect(beats, "beats after the hold-up").toBeLessThanOrEqual(3);
  });
});
