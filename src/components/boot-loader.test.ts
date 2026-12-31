import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRAME_HZ } from "../game/kernel/constants.ts";
import { bootLines, FIRST_LINE } from "../lib/boot-lines.ts";
import { BootBar, BootCover, STALL_LIMIT_S } from "../lib/boot-loader.ts";

const FRAME_S = 1 / FRAME_HZ;
/** What a start has done, second by second: it stands still, jumps, and falls back as another renderer takes the first one's place. */
const DONE = [0.03, 0.03, 0.1, 0.2, 0.36, 0.36, 0.9, 0.2, 0.36, 0.95, 0.95];

describe("given the loading bar over a start", () => {
  it("when the start stands still, jumps ahead and begins again on another renderer, then the bar moves on in every second, never falls and is not full until all is done", () => {
    const bar = new BootBar();
    let before = 0;
    for (const done of DONE) {
      const from = bar.width;
      for (let t = 0; t < 1; t += FRAME_S) {
        bar.step(FRAME_S, done);
        expect(bar.width, `at ${done}`).toBeGreaterThanOrEqual(before);
        before = bar.width;
      }
      if (done >= 0.9 || before < 0.4) expect(before, `a second at ${done}`).toBeGreaterThan(from);
    }
    expect(before, "with all but the last frames done").toBeLessThan(1);
    let end = 0;
    while (bar.width < 1 && end < 2) {
      bar.step(FRAME_S, 1);
      end += FRAME_S;
    }
    expect(bar.width, "all done").toBe(1);
    expect(end, "seconds the full bar keeps him").toBeLessThan(0.6);
  });

  it("when lines are drawn for two rounds, then each comes once a round, in another order than written, and none twice in a row", () => {
    const lines = bootLines();
    const drawn = Array.from({ length: 70 }, () => lines.next().value);
    expect(new Set(drawn.slice(0, 35)).size, "the first round").toBe(35);
    expect(new Set(drawn.slice(35)).size, "the second").toBe(35);
    expect(drawn.includes(FIRST_LINE), "the page's own line").toBe(false);
    expect(drawn.some((line, at) => line === drawn[at + 1]), "one twice in a row").toBe(false);
  });
});

describe("given the cover in the page", () => {
  const classes = new Set<string>();
  const parts = { "bl-fill": { style: { transform: "" } }, "bl-line": { textContent: FIRST_LINE } };
  let frames: ((now: number) => void)[] = [];
  let now = 0;
  const run = (seconds: number): boolean => {
    for (const end = now + seconds * 1000; now < end; ) {
      now += 1000 * FRAME_S;
      for (const frame of frames.splice(0)) frame(now);
    }
    return classes.has("boot-done");
  };

  beforeEach(() => {
    classes.clear();
    frames = [];
    now = 0;
    const el = { classList: { add: (name: string) => classes.add(name), contains: (name: string) => classes.has(name) }, querySelector: (selector: string) => Reflect.get(parts, selector.slice(1)), remove() {} };
    vi.stubGlobal("document", { getElementById: () => el });
    vi.stubGlobal("window", { setTimeout: () => 0 });
    vi.stubGlobal("requestAnimationFrame", (frame: (now: number) => void) => frames.push(frame));
    vi.spyOn(performance, "now").mockImplementation(() => now);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("when a start goes on for longer than the limit, then the cover stays, under a new line every few seconds, until all is done and the bar is full", () => {
    let done = 0;
    const seen = new Set<string>();
    new BootCover().follow(() => done);
    for (let s = 0; s < 2 * STALL_LIMIT_S; s++) {
      done += 0.02;
      expect(run(1), `after ${s + 1} s`).toBe(false);
      seen.add(parts["bl-line"].textContent);
    }
    expect(seen.size, "lines he read").toBeGreaterThan(12);
    done = 1;
    expect(run(1), "all done").toBe(true);
    expect(parts["bl-fill"].style.transform).toBe("translateX(0%)");
  });

  it("when nothing of the start moves any more, then the cover goes at the limit", () => {
    new BootCover().follow(() => 0.4);
    expect(run(STALL_LIMIT_S - 1), "before it").toBe(false);
    expect(run(2), "past it").toBe(true);
  });
});
