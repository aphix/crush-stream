import { setImmediate as settled } from "node:timers/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FIRST_BUILD, RENDERER, WEBGPU_REFUSED, type RendererAsked, type RendererBuild, type RendererKind } from "../game/kernel/renderer-kind.ts";
import { buildEngine } from "./engine-build.ts";
import { remember, remembered } from "./use-stored-string.ts";
import { firstBuild, START_LIMIT_MS } from "./webgpu-start.ts";

/** Where a start that has not ended is marked, and where the pick is kept. */
const STARTING_KEY = "crush.webgpu.starting";
const PICK_KEY = "crush.quality.renderer";

/** This browser: its storage, the locks its tabs hold by name, its clock (ms), whether it has WebGPU; and the page's: whether he looks at it, and what it does when that changes. */
const store = new Map<string, string>();
const browser = { locks: [] as string[], ms: 0, gpu: { requestAdapter() {} } as object | undefined, vendor: "Google Inc." };
const pageShown = { hidden: false, heard: new Set<() => void>() };
const locks = {
  request: async (name: string, held: () => Promise<void>): Promise<void> => {
    browser.locks.push(name);
    await held();
    browser.locks.splice(browser.locks.indexOf(name), 1);
  },
  query: async () => ({ held: browser.locks.map((name) => ({ name })), pending: [] }),
};
const document = {
  get hidden() {
    return pageShown.hidden;
  },
  addEventListener: (_type: string, listener: () => void) => void pageShown.heard.add(listener),
  removeEventListener: (_type: string, listener: () => void) => void pageShown.heard.delete(listener),
};
const localStorage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) };
Object.assign(globalThis, { window: { localStorage }, document });
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks, userAgent: "", get gpu() { return browser.gpu; }, get vendor() { return browser.vendor; } } });
performance.now = () => browser.ms;

/** He turns to the page (`hidden` false) or away from it; a reload and a closed tab hide it too. */
function turn(hidden: boolean): void {
  pageShown.hidden = hidden;
  for (const listener of pageShown.heard) listener();
}

/** The tab is gone, for whatever reason: the browser frees its locks, and none of its code runs again. */
function tabGone(): void {
  browser.locks.length = 0;
  pageShown.heard.clear();
  pageShown.hidden = false;
}

/** An engine whose warm-up ends when the row says so and whose device is lost when it is asked about it, if `lost`. */
class StandInEngine {
  disposed = 0;
  warm: () => void = () => {};
  private readonly warmed = new Promise<void>((resolve) => (this.warm = resolve));
  private readonly lost: boolean;

  constructor(lost = false) {
    this.lost = lost;
  }

  onDeviceLost(listener: (loss: { message: string; reason: null }) => void): void {
    if (this.lost) listener({ message: "gone", reason: null });
  }

  settled(): Promise<void> {
    return this.warmed;
  }

  onRendererPick(): void {}
  start(): void {}
  dispose(): void {
    this.disposed++;
  }
}

const asks = (asked: RendererKind, more: Partial<RendererBuild> = {}): RendererAsked => ({ ...FIRST_BUILD, ...more, asked });
/** `engine` built for a page that writes down what it is told; `open` in place of handing the engine over at once. */
function onPage(build: RendererAsked, engine: StandInEngine, open: () => Promise<StandInEngine | null> = () => Promise.resolve(engine)) {
  const told: string[] = [];
  /** Whether the player is told that a renderer starts, as the page shows it. */
  const notice = { shown: false };
  const cancel = buildEngine(Promise.resolve(build), {
    starts: () => void (notice.shown = true),
    open,
    runs: (_, { turn: nth }) => told.push(`runs ${nth}`),
    draws: () => told.push("draws"),
    rebuild: ({ asked, refused, losses, turn }) => told.push(`rebuild on ${asked}, refused ${refused}, losses ${losses}, turn ${turn}`),
    refuse: (reason) => told.push(`refused ${reason}`),
    fails: (message) => told.push(`fails ${message.split("\n")[0]}`),
  });
  return { told, cancel, notice };
}

beforeEach(() => {
  for (const key of [STARTING_KEY, PICK_KEY]) remember(key, null);
  tabGone();
});

describe("given a page whose engine is built", () => {
  it("when the engine runs but its warm-up is not over, then the page is not told that it draws until it is", async () => {
    const engine = new StandInEngine();
    const { told } = onPage(asks(RENDERER.webgpu), engine);
    await settled();
    expect(told.join(), "in the warm-up").toBe("runs 0");
    engine.warm();
    await settled();
    expect(told.join(), "after it").toBe("runs 0,draws");
  });

  // On WebGL too: the open world is built before its first frame, and a slow phone outlasts the boot loader over it.
  for (const { it: when, build } of [
    { it: "a page load starts WebGPU", build: asks(RENDERER.webgpu) },
    { it: "a page load starts WebGL", build: asks(RENDERER.webgl) },
    { it: "a page load is refused WebGPU and starts WebGL", build: asks(RENDERER.webgpu, { refused: WEBGPU_REFUSED.died }) },
    { it: "WebGL takes WebGPU's place", build: asks(RENDERER.webgl, { turn: 1 }) },
  ]) {
    it(`when ${when}, then before its engine is even made the player is told that a renderer starts`, async () => {
      const { notice } = onPage(build, new StandInEngine(), () => new Promise(() => {}));
      await settled();
      expect(notice.shown).toBe(true);
    });
  }

  it("when a build replaces another, then the page is told which one runs, so it hands the new engine the name, car, quality and station too", async () => {
    const first = onPage(asks(RENDERER.webgpu), new StandInEngine());
    await settled();
    first.cancel();
    const second = onPage(asks(RENDERER.webgl, { turn: 1 }), new StandInEngine());
    await settled();
    expect(`${first.told.join()}; ${second.told.join()}`).toBe("runs 0; runs 1");
  });

  it("when its device was lost while it was built, then another is built in its place on WebGPU", async () => {
    const { told } = onPage(asks(RENDERER.webgpu), new StandInEngine(true));
    await settled();
    expect(told[0]).toBe("rebuild on webgpu, refused null, losses 1, turn 1");
  });

  it("when its device is lost in WebKit, which gives the page no adapter after that, then WebGL's is built in its place at once and the player reads that a reload tries WebGPU again", async () => {
    browser.vendor = "Apple Computer, Inc.";
    try {
      const { told } = onPage(asks(RENDERER.webgpu), new StandInEngine(true));
      await settled();
      expect(told[0]).toBe("rebuild on webgpu, refused The WebGPU device was lost: reload the page to try it again, losses 1, turn 1");
    } finally {
      browser.vendor = "Google Inc.";
    }
  });

  it("when it cannot be made on WebGPU, then WebGL's is built in its place, and when that cannot either, the page is told why", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = (): Promise<never> => Promise.reject(new Error("no context"));
    const { told } = onPage(asks(RENDERER.webgpu), new StandInEngine(), broken);
    await settled();
    expect(told.join()).toBe(`rebuild on webgpu, refused ${WEBGPU_REFUSED.failed}, losses 0, turn 1`);
    const last = onPage(asks(RENDERER.webgpu, { refused: WEBGPU_REFUSED.failed }), new StandInEngine(), broken);
    await settled();
    expect(last.told.join()).toBe("fails Error: no context");
    errors.mockRestore();
  });

  it("when the build is cancelled while the engine is being made, then the engine is disposed of once it is there and the page is told nothing", async () => {
    const engine = new StandInEngine();
    let cancel = (): void => {};
    const page = onPage(asks(RENDERER.webgpu), engine, async () => {
      cancel();
      return engine;
    });
    cancel = page.cancel;
    await settled();
    expect(engine.disposed, "disposed").toBe(1);
    expect(page.told.join(), "told").toBe("");
  });

  it("when the build is cancelled before the page knows what it starts on, then no engine is made", async () => {
    const open = vi.fn(async () => new StandInEngine());
    onPage(asks(RENDERER.webgpu), new StandInEngine(), open).cancel();
    await settled();
    expect(open).not.toHaveBeenCalled();
    expect(store.has(STARTING_KEY), "a mark").toBe(false);
  });
});

describe("given a browser whose tab WebGPU may kill as it starts, and a player who has picked it", () => {
  const nextVisit = async (): Promise<string> => {
    const { asked, refused } = await firstBuild("", "");
    return `${asked}, refused ${refused}, pick ${remembered(PICK_KEY)}`;
  };
  const UNHARMED = "webgpu, refused null, pick webgpu";
  const FAILED = `webgpu, refused ${WEBGPU_REFUSED.died}, pick null`;
  /** WebGPU, his pick, is starting in the page. */
  const starting = async (): Promise<{ page: ReturnType<typeof onPage>; engine: StandInEngine }> => {
    remember(PICK_KEY, RENDERER.webgpu);
    const engine = new StandInEngine();
    const page = onPage(asks(RENDERER.webgpu), engine);
    await settled();
    return { page, engine };
  };

  it("when the tab died in the start, then the next page load draws with WebGL and says why, and the one after it is WebGL's too, the pick being forgotten", async () => {
    await starting();
    tabGone();
    expect(await nextVisit(), "the next").toBe(FAILED);
    expect(await nextVisit(), "the one after").toBe("webgl, refused null, pick null");
    expect((await firstBuild("", "#gpu=webgpu")).refused, "a link that asks again gets its try").toBeNull();
  });

  for (const hidden of [true, false]) {
    it(`when a second page is opened while the first still starts, ${hidden ? "in its place" : "beside it"}, then it starts WebGPU too and the pick stands`, async () => {
      await starting();
      if (hidden) turn(true);
      expect(await nextVisit()).toBe(UNHARMED);
    });
  }

  it("when the start ended, or he picked the other renderer in it, then the next page load tries WebGPU again, and the page listens to nothing and holds no lock", async () => {
    for (const end of ["warm", "cancel"] as const) {
      const { page, engine } = await starting();
      if (end === "warm") engine.warm();
      else page.cancel();
      await settled();
      expect([pageShown.heard.size, browser.locks.length], `${end}: listeners and locks`).toEqual([0, 0]);
      expect(await nextVisit(), end).toBe(UNHARMED);
    }
  });

  /** What he does while it starts, second by second; then the tab goes. */
  const leavings: { it: string; then: string; steps: readonly (readonly [after: number, hidden: boolean])[]; next: string }[] = [
    { it: "he reloads or leaves the page, or a phone drops the tab he switched away from,", then: "tries WebGPU again", steps: [[5_000, true]], next: UNHARMED },
    { it: "he comes back to it and the tab dies before his eyes", then: "draws with WebGL", steps: [[5_000, true], [5_000, false]], next: FAILED },
    { it: `he has looked at a start that does not settle for ${START_LIMIT_MS / 1000} s and reloads`, then: "draws with WebGL", steps: [[START_LIMIT_MS, true]], next: FAILED },
    { it: "he was away for a minute, looks in and leaves again", then: "tries WebGPU again", steps: [[2_000, true], [60_000, false], [1_000, true]], next: UNHARMED },
  ];
  for (const { it: when, then, steps, next } of leavings) {
    it(`when ${when}, then the next page load ${then}`, async () => {
      await starting();
      for (const [after, hidden] of steps) {
        browser.ms += after;
        turn(hidden);
      }
      tabGone();
      expect(await nextVisit()).toBe(next);
    });
  }

  it("when a build he cancelled ends its warm-up while the next one starts, then the next one's mark stays", async () => {
    const first = new StandInEngine();
    const page = onPage(asks(RENDERER.webgpu), first);
    await settled();
    page.cancel();
    onPage(asks(RENDERER.webgpu, { turn: 1 }), new StandInEngine());
    first.warm();
    await settled();
    expect(store.get(STARTING_KEY)).toBe("1");
  });

  it("when WebGL starts, or WebGPU is refused, or a browser without it (nor locks, over plain http) is asked for it, then nothing is marked or held", async () => {
    const { gpu } = browser;
    onPage(asks(RENDERER.webgl), new StandInEngine());
    onPage(asks(RENDERER.webgpu, { refused: WEBGPU_REFUSED.absent }), new StandInEngine());
    await settled();
    browser.gpu = undefined;
    const { told } = onPage(asks(RENDERER.webgpu), new StandInEngine());
    await settled();
    browser.gpu = gpu;
    expect(told.join(), "control: it was built").toBe("runs 0");
    expect([store.has(STARTING_KEY), browser.locks.length]).toEqual([false, 0]);
  });
});
