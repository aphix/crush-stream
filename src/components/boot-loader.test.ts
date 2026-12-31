import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRAME_HZ } from "../game/kernel/constants.ts";
import { bootLines, FIRST_LINE } from "../lib/boot-lines.ts";
import { BootBar, BootCover, LATE_MS, STALL_LIMIT_S } from "../lib/boot-loader.ts";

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

/** An element of the cover, as far as it is used here. */
class StandInElement {
  readonly classes = new Set<string>();
  readonly parts = { "bl-fill": { style: { transform: "" } }, "bl-line": { textContent: FIRST_LINE } };
  isIn = true;
  readonly classList = { add: (name: string) => void this.classes.add(name), remove: (name: string) => void this.classes.delete(name) };
  querySelector(selector: string): unknown {
    return Reflect.get(this.parts, selector.slice(1));
  }
  cloneNode(): StandInElement {
    return new StandInElement();
  }
  remove(): void {
    this.isIn = false;
  }
}

describe("given the cover in the page", () => {
  let own: StandInElement;
  /** The covers raised after the page's own. */
  let later: StandInElement[];
  let frames: ((now: number) => void)[] = [];
  let now = 0;
  const run = (seconds: number): void => {
    for (const end = now + seconds * 1000; now < end; ) {
      now += 1000 * FRAME_S;
      for (const frame of frames.splice(0)) frame(now);
    }
  };
  const isGone = (el: StandInElement): boolean => el.classes.has("boot-done") || !el.isIn;

  beforeEach(() => {
    own = new StandInElement();
    later = [];
    frames = [];
    now = 0;
    vi.stubGlobal("HTMLElement", StandInElement);
    vi.stubGlobal("document", { getElementById: () => own, body: { append: (el: StandInElement) => void later.push(el) } });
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
      run(1);
      expect(isGone(own), `after ${s + 1} s`).toBe(false);
      seen.add(own.parts["bl-line"].textContent);
    }
    expect(seen.size, "lines he read").toBeGreaterThan(12);
    done = 1;
    run(1);
    expect(isGone(own), "all done").toBe(true);
    expect(own.parts["bl-fill"].style.transform).toBe("translateX(0%)");
  });

  it("when nothing of the start moves any more, then the cover goes at the limit and the start counts as stalled; a minute in another tab does not count", () => {
    const cover = new BootCover();
    cover.follow(() => 0.4);
    run(STALL_LIMIT_S / 2);
    now += 60_000;
    run(STALL_LIMIT_S / 2 - 1);
    expect([isGone(own), cover.isStalled], "before it").toEqual([false, false]);
    run(2);
    expect([isGone(own), cover.isStalled], "past it").toEqual([true, true]);
  });

  it("when the page draws two frames a second and nothing of the start moves, then the limit is the same by the clock", () => {
    const cover = new BootCover();
    cover.follow(() => 0.4);
    const seconds = (count: number): void => {
      for (let f = 0; f < 2 * count; f++) {
        now += 500;
        for (const frame of frames.splice(0)) frame(now);
      }
    };
    seconds(STALL_LIMIT_S - 2);
    expect(cover.isStalled, "before it").toBe(false);
    seconds(3);
    expect(cover.isStalled, "past it").toBe(true);
  });

  /** The page has started; a scene is picked in play. Its load ends when the row says so. */
  const picked = (cover: BootCover) => {
    let open = (): void => {};
    let settle = (): void => {};
    const load = { opened: new Promise<void>((resolve) => (open = resolve)), settled: new Promise<void>((resolve) => (settle = resolve)) };
    void cover.over(() => 0.2, load);
    return { open, settle };
  };
  const started = (): BootCover => {
    const cover = new BootCover();
    cover.follow(() => 1);
    run(1);
    expect(isGone(own), "control: the start's cover is gone").toBe(true);
    return cover;
  };

  it("when a scene picked in play loads for five seconds, then a cover of its own is there until it runs evenly, its bar from the start on", async () => {
    const cover = started();
    const { open, settle } = picked(cover);
    run(0.1);
    expect(later.length, "covers raised").toBe(1);
    expect(later[0]!.classes.has("boot-late"), "seen only once it takes long").toBe(true);
    expect(parseFloat(later[0]!.parts["bl-fill"].style.transform.slice(11)), "its bar").toBeLessThan(-90);
    run(5);
    open();
    await setImmediate();
    run(1);
    expect(isGone(later[0]!), "its frames still uneven").toBe(false);
    settle();
    await setImmediate();
    run(1);
    expect(isGone(later[0]!), "even").toBe(true);
  });

  it("when a scene picked in play is there within a second, then its cover is taken away unseen", async () => {
    const cover = started();
    const { open } = picked(cover);
    run(LATE_MS / 1000 - 0.2);
    open();
    await setImmediate();
    expect([later[0]!.isIn, later[0]!.classes.has("boot-done")], "in the page, fading").toEqual([false, false]);
  });

  it("when he picks another scene while one loads, then the first one's end does not take the cover away", async () => {
    const cover = started();
    const first = picked(cover);
    run(3);
    picked(cover);
    first.open();
    first.settle();
    await setImmediate();
    run(2);
    expect(later.length, "covers raised").toBe(1);
    expect(isGone(later[0]!)).toBe(false);
  });

  it("when another renderer is picked in play, then the page is covered at once", () => {
    started().follow(() => 0.1);
    expect(later[0]!.classes.has("boot-live")).toBe(true);
  });
});
