import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { HudStore } from "../hud/hud-store.ts";
import { RENDERER, WEBGPU_REFUSED, type RendererKind } from "../kernel/renderer-kind.ts";
import { setGround } from "../world/ground.ts";
import { CrashEngine } from "./engine.ts";
import { element, stubBrowser } from "./engine-headless.test-util.ts";

/** Whether the stand-in browser's `requestAdapter` answers one. */
const browser = { hasAdapter: false };

/** A page at `hash` whose address bar follows the engine, on a browser with WebGPU. */
function openPage(hash: string): void {
  stubBrowser();
  const location = { pathname: "/", search: "", hash, href: "http://x/", origin: "http://x" };
  const follow = (_state: unknown, _title: string, url: string): void => {
    location.hash = url.includes("#") ? url.slice(url.indexOf("#")) : "";
  };
  Object.assign(globalThis, { location, history: { state: null, replaceState: follow, pushState: follow } });
  vi.stubGlobal("navigator", { userAgent: "Linux", gpu: { requestAdapter: async () => (browser.hasAdapter ? { features: [], requestDevice: async () => ({}) } : null) } });
}

/** An engine, its HUD, and what its page was told: the renderers to build on with the bar at that moment, and the refusals. */
type Page = { hud: HudStore; engine: CrashEngine; built: { kind: RendererKind; bar: string }[]; refusals: string[] };

/** The engine built as the page builds it, drawing nothing. */
async function bootPage(asked: RendererKind): Promise<Page> {
  const hud = new HudStore();
  const engine = await CrashEngine.open(element(), hud, element(), asked, null);
  Object.assign(engine["renderer"], { render() {}, compile() {}, compileAsync: () => Promise.resolve() });
  const built: Page["built"] = [];
  const refusals: string[] = [];
  engine.onRendererPick({ build: (kind) => built.push({ kind, bar: globalThis.location.hash }), refuse: (reason) => refusals.push(reason) });
  return { hud, engine, built, refusals };
}

const barNames = (key: string): string | null => new URLSearchParams(globalThis.location.hash.slice(1)).get(key);

describe("given a link that asks for WebGPU on a browser that gives no adapter", () => {
  let page: Page;
  beforeAll(async () => {
    browser.hasAdapter = false;
    openPage("#wet=1&gpu=webgpu");
    page = await bootPage(RENDERER.webgpu);
  });
  afterAll(() => {
    page.engine.dispose();
    setGround(null);
    vi.unstubAllGlobals();
  });

  it("when the page has opened, then WebGL draws, the setting says why WebGPU cannot be picked, and the bar keeps the link's other settings without it", () => {
    expect(page.hud.get().renderer, "the setting").toBe(RENDERER.webgl);
    expect(page.hud.get().webgpuRefused, "why").toBe(WEBGPU_REFUSED.noDevice);
    expect(page.hud.get().wet, "the link's other setting").toBe(true);
    expect(barNames("gpu"), "the bar's renderer").toBeNull();
    expect(barNames("wet"), "the bar's other setting").toBe("1");
  });

  it("when it is asked for again, in the bar or the panel, then the page is told why each time and nothing is built again", async () => {
    globalThis.location.hash = "#wet=1&gpu=webgpu";
    page.engine["onShareHash"]();
    expect(await page.engine.setRenderer(RENDERER.webgpu), "taken").toBe(false);
    expect(page.refusals.join("; "), "refusals").toBe(`${WEBGPU_REFUSED.noDevice}; ${WEBGPU_REFUSED.noDevice}`);
    expect(page.built, "builds").toHaveLength(0);
    expect(barNames("gpu"), "the bar's renderer").toBeNull();
  });
});

describe("given a page drawn by WebGL on a browser with WebGPU", () => {
  let page: Page;
  beforeAll(async () => {
    browser.hasAdapter = true;
    openPage("#scene=press");
    page = await bootPage(RENDERER.webgl);
  });
  beforeEach(() => {
    page.built.length = 0;
    page.refusals.length = 0;
  });
  afterAll(() => {
    page.engine.dispose();
    setGround(null);
    vi.unstubAllGlobals();
  });

  it("when nothing was picked, then the setting is WebGL and the bar names no renderer", () => {
    expect(page.hud.get().renderer, "the setting").toBe(RENDERER.webgl);
    expect(page.hud.get().webgpuRefused, "why WebGPU cannot be picked").toBeNull();
    expect(globalThis.location.hash, "the bar").toBe("#scene=press");
  });

  it("when WebGPU is picked and then the defaults are, then each time the bar names the pick and the scene before the page builds the engine on it", async () => {
    expect(await page.engine.setRenderer(RENDERER.webgpu), "taken").toBe(true);
    expect(page.hud.get().renderer, "the setting").toBe(RENDERER.webgpu);
    page.engine.resetSetting("renderer");
    expect(page.hud.get().renderer, "the setting after its reset").toBe(RENDERER.webgl);
    expect(page.built.map((build) => build.kind).join(), "built on").toBe("webgpu,webgl");
    expect(page.built[0]?.bar, "the bar at the first").toBe("#scene=press&gpu=webgpu");
    expect(page.built[1]?.bar, "the bar at the second").toBe("#scene=press");
  });

  it("when the bar is edited to name WebGPU and then to name none, then the page builds the engine on each, with the bar as it was typed", () => {
    for (const { typed, kind } of [
      { typed: "#scene=doors&gpu=webgpu", kind: RENDERER.webgpu },
      { typed: "#scene=doors", kind: RENDERER.webgl },
    ]) {
      globalThis.location.hash = typed;
      page.engine["onShareHash"]();
      expect(page.built.at(-1)?.kind, `built on after ${typed}`).toBe(kind);
      expect(page.built.at(-1)?.bar, `the bar after ${typed}`).toBe(typed);
    }
  });

  it("when the browser's adapter is gone by the time WebGPU is picked, then the pick is refused with the reason and the scene stands", async () => {
    browser.hasAdapter = false;
    expect(await page.engine.setRenderer(RENDERER.webgpu), "taken").toBe(false);
    expect(page.hud.get().webgpuRefused, "why").toBe(WEBGPU_REFUSED.noDevice);
    expect(page.refusals.join(), "told to the page").toBe(WEBGPU_REFUSED.noDevice);
    expect(page.built, "builds").toHaveLength(0);
  });
});
