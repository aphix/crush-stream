import { setImmediate as settled } from "node:timers/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FIRST_BUILD, RENDERER, WEBGPU_REFUSED, type RendererAsked, type RendererBuild, type RendererKind } from "../game/kernel/renderer-kind.ts";
import { buildEngine } from "./engine-build.ts";
import { remember, remembered } from "./use-stored-string.ts";
import { firstBuild } from "./webgpu-start.ts";

/** Where a start that has not ended is marked, and where the pick is kept. */
const STARTING_KEY = "crush.webgpu.starting";
const PICK_KEY = "crush.quality.renderer";

/** This browser's storage, and what the page listens to. */
const store = new Map<string, string>();
const heard = new Map<string, () => void>();
Object.assign(globalThis, {
  window: {
    localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) },
    addEventListener: (type: string, listener: () => void) => void heard.set(type, listener),
    removeEventListener: (type: string) => void heard.delete(type),
  },
});

/** An engine whose warm-up ends when the row says so and whose device is lost when it is asked about it, if `lost`. */
class StandInEngine {
  disposed = 0;
  warm: () => void = () => {};
  readonly ready = new Promise<void>((resolve) => (this.warm = resolve));
  private readonly lost: boolean;

  constructor(lost = false) {
    this.lost = lost;
  }

  onDeviceLost(listener: (loss: { message: string; reason: null }) => void): void {
    if (this.lost) listener({ message: "gone", reason: null });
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
  const cancel = buildEngine(build, {
    open,
    runs: () => told.push("runs"),
    draws: () => told.push("draws"),
    rebuild: ({ asked, refused, losses, turn }) => told.push(`rebuild on ${asked}, refused ${refused}, losses ${losses}, turn ${turn}`),
    refuse: (reason) => told.push(`refused ${reason}`),
    fails: (message) => told.push(`fails ${message.split("\n")[0]}`),
  });
  return { told, cancel };
}

beforeEach(() => {
  for (const key of [STARTING_KEY, PICK_KEY]) remember(key, null);
  heard.clear();
});

describe("given a page whose engine is built", () => {
  it("when the engine runs but its warm-up is not over, then the page is not told that it draws until it is", async () => {
    const engine = new StandInEngine();
    const { told } = onPage(asks(RENDERER.webgpu), engine);
    await settled();
    expect(told.join(), "in the warm-up").toBe("runs");
    engine.warm();
    await settled();
    expect(told.join(), "after it").toBe("runs,draws");
  });

  it("when its device was lost while it was built, then another is built in its place on WebGPU", async () => {
    const { told } = onPage(asks(RENDERER.webgpu), new StandInEngine(true));
    await settled();
    expect(told[0]).toBe("rebuild on webgpu, refused null, losses 1, turn 1");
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
    const { told, cancel } = onPage(asks(RENDERER.webgpu), engine);
    cancel();
    await settled();
    expect(engine.disposed, "disposed").toBe(1);
    expect(told.join(), "told").toBe("");
  });
});

describe("given a browser whose tab WebGPU may kill as it starts, and a player who has picked it", () => {
  const nextVisit = (): string => {
    const { asked, refused } = firstBuild("", "");
    return `${asked}, refused ${refused}, pick ${remembered(PICK_KEY)}`;
  };
  const UNHARMED = "webgpu, refused null, pick webgpu";

  it("when the start never ended, then the next page load draws with WebGL and says why, and the one after it is WebGL's too, the pick being forgotten", async () => {
    remember(PICK_KEY, RENDERER.webgpu);
    onPage(asks(RENDERER.webgpu), new StandInEngine());
    await settled();
    expect(store.get(STARTING_KEY), "the mark the tab leaves").toBe("1");
    expect(nextVisit(), "the next").toBe(`webgpu, refused ${WEBGPU_REFUSED.died}, pick null`);
    expect(nextVisit(), "the one after").toBe("webgl, refused null, pick null");
    expect(firstBuild("", "#gpu=webgpu").refused, "a link that asks again gets its try").toBeNull();
  });

  const endings: { it: string; end: (page: ReturnType<typeof onPage>, engine: StandInEngine) => void }[] = [
    { it: "the warm-up ended", end: (_, engine) => engine.warm() },
    { it: "he left or reloaded the page in the start", end: () => heard.get("pagehide")!() },
    { it: "he picked the other renderer in the start", end: (page) => page.cancel() },
  ];
  for (const { it: when, end } of endings) {
    it(`when ${when}, then the next page load tries WebGPU again`, async () => {
      remember(PICK_KEY, RENDERER.webgpu);
      const engine = new StandInEngine();
      const page = onPage(asks(RENDERER.webgpu), engine);
      await settled();
      end(page, engine);
      await settled();
      expect(nextVisit()).toBe(UNHARMED);
      expect(heard.size, "listeners left on the page").toBe(0);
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

  it("when WebGL starts, or WebGPU is refused, then nothing is marked", async () => {
    onPage(asks(RENDERER.webgl), new StandInEngine());
    onPage(asks(RENDERER.webgpu, { refused: WEBGPU_REFUSED.absent }), new StandInEngine());
    await settled();
    expect(store.has(STARTING_KEY)).toBe(false);
  });
});
