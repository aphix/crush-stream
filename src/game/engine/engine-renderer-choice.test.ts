import { setTimeout as delay } from "node:timers/promises";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { HudStore } from "../hud/hud-store.ts";
import { RENDERER, RENDERER_IN_ROOM, WEBGPU_REFUSED, type RendererKind } from "../kernel/renderer-kind.ts";
import { NET_TX } from "../net/net-ports.ts";
import { setGround } from "../world/ground.ts";
import { CrashEngine } from "./engine.ts";
import { element, stubBrowser } from "./engine-headless.test-util.ts";

/** Whether the stand-in browser's `requestAdapter` answers one. */
const browser = { hasAdapter: false };

/** The state of a history entry the router or the page made: its place in the stack. One he typed or pasted has none. */
const PLACED = { __TSR_index: 0 };

/** `hash` comes into `page`'s bar: typed or pasted, or `stepped` to (Back, Forward) on an entry the page made. */
function land(page: Page, hash: string, stepped = false): void {
  Object.assign(globalThis.history, { state: stepped ? PLACED : null });
  globalThis.location.hash = hash;
  page.engine["onShareHash"]();
}

/** A page at `hash` whose address bar follows the engine, on a browser with WebGPU. */
function openPage(hash: string): void {
  stubBrowser();
  const location = { pathname: "/", search: "", hash, href: "http://x/", origin: "http://x" };
  const history: { state: unknown; replaceState: unknown; pushState: unknown } = { state: PLACED, replaceState: null, pushState: null };
  history.replaceState = history.pushState = (state: unknown, _title: string, url: string): void => {
    history.state = state;
    location.hash = url.includes("#") ? url.slice(url.indexOf("#")) : "";
  };
  Object.assign(globalThis, { location, history });
  vi.stubGlobal("navigator", { userAgent: "Linux", gpu: { requestAdapter: async () => (browser.hasAdapter ? { features: [], requestDevice: async () => ({}) } : null) } });
}

/** An engine, its HUD, and what its page was told: the renderers to build on with the bar at that moment, and the refusals. */
type Page = { hud: HudStore; engine: CrashEngine; built: { kind: RendererKind; bar: string }[]; refusals: string[] };

describe("given an address changed to name WebGPU while the page still makes the engine on WebGL, with nobody listening yet", () => {
  it("when the engine stands, then the page is asked to build it on WebGPU, with the bar naming it", async () => {
    browser.hasAdapter = true;
    openPage("#scene=doors&gpu=webgpu");
    const page = await bootPage(RENDERER.webgl);
    await delay(1);
    expect(page.built.map(({ kind }) => kind).join(), "builds").toBe(RENDERER.webgpu);
    expect(new URLSearchParams(page.built[0]!.bar.slice(1)).get("gpu"), "the bar as it is built").toBe("webgpu");
    page.engine.dispose();
    setGround(null);
    vi.unstubAllGlobals();
  });
});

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
    land(page, "#wet=1&gpu=webgpu");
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

  it("when the bar is edited to name WebGPU and then WebGL, then the page builds the engine on each, with the bar as it was typed", () => {
    for (const { typed, kind } of [
      { typed: "#scene=doors&gpu=webgpu", kind: RENDERER.webgpu },
      { typed: "#scene=doors&gpu=webgl", kind: RENDERER.webgl },
    ]) {
      land(page, typed);
      expect(page.built.at(-1)?.kind, `built on after ${typed}`).toBe(kind);
      expect(page.built.at(-1)?.bar, `the bar after ${typed}`).toBe(typed);
    }
  });

  it("when the HUD publishes after he pasted an address and before the browser has told of it, then the bar keeps his address, and it is taken: once, though the browser tells of it later", async () => {
    page.built.length = 0;
    const typed = "#scene=doors&gpu=webgpu";
    Object.assign(globalThis.history, { state: null });
    globalThis.location.hash = typed;
    page.engine["emitHud"]();
    expect(globalThis.location.hash, "the bar after the publish").toBe(typed);
    await delay(1);
    page.engine["onShareHash"]();
    expect(page.built.map(({ kind, bar }) => `${kind} ${bar}`).join("; "), "builds").toBe(`${RENDERER.webgpu} ${typed}`);
    page.engine["rendererPick"] = RENDERER.webgl;
    page.engine["emitHud"]();
    page.built.length = 0;
  });

  for (const { picked, entry, bar } of [
    { picked: RENDERER.webgpu, entry: "#scene=doors", bar: "doors webgpu" },
    { picked: RENDERER.webgl, entry: "#scene=press&gpu=webgpu", bar: "press null" },
  ]) {
    it(`when he has picked ${picked} and Back lands on a scene he left before the pick (${entry}), then the engine stands, takes that scene, and the bar names his pick`, () => {
      page.engine["rendererPick"] = picked;
      land(page, entry, true);
      expect(page.built, "builds").toHaveLength(0);
      expect(page.hud.get().renderer, "the setting").toBe(picked);
      expect(`${barNames("scene")} ${barNames("gpu")}`, "the bar").toBe(bar);
      page.engine["rendererPick"] = RENDERER.webgl;
    });
  }

  it("when he comes back to an entry he once typed, then that is a step too: it asked for its renderer when he typed it", () => {
    land(page, "#scene=press&gpu=webgl");
    expect(globalThis.history.state, "the entry's place in the stack").toEqual(PLACED);
  });

  it("when the browser's adapter is gone by the time WebGPU is picked, then the pick is refused with the reason and the scene stands", async () => {
    browser.hasAdapter = false;
    expect(await page.engine.setRenderer(RENDERER.webgpu), "taken").toBe(false);
    expect(page.hud.get().webgpuRefused, "why").toBe(WEBGPU_REFUSED.noDevice);
    expect(page.refusals.join(), "told to the page").toBe(WEBGPU_REFUSED.noDevice);
    expect(page.built, "builds").toHaveLength(0);
  });
});

describe("given a page drawn by WebGL and a room's link", () => {
  let page: Page;
  const joined: string[] = [];
  /** He is a guest in room `room`, or in none. */
  const seatIn = (room: string): void => {
    Object.assign(page.engine.net, { role: room === "" ? "off" : "client", room, tx: NET_TX.rtc });
  };
  const open = (hash: string): void => land(page, hash);
  beforeAll(async () => {
    browser.hasAdapter = true;
    openPage("");
    page = await bootPage(RENDERER.webgl);
  });
  beforeEach(() => {
    // Every row starts with the spies of the one before taken off (`restoreMocks`).
    vi.spyOn(page.engine.net, "join").mockImplementation((room) => void joined.push(room));
    page.built.length = 0;
    page.refusals.length = 0;
    joined.length = 0;
    page.engine["rendererPick"] = RENDERER.webgl;
  });
  afterEach(() => seatIn(""));
  afterAll(() => {
    page.engine.dispose();
    setGround(null);
    vi.unstubAllGlobals();
  });

  it("when he opens one that names WebGPU, in no room or in another, then the page builds the engine on it with the link as typed, and this engine joins nothing", () => {
    for (const from of ["", "AAAA2222"]) {
      page.engine["rendererPick"] = RENDERER.webgl;
      // Another engine's page each time: the bar this one knows is not yet the link.
      page.engine["barKnown"] = "";
      seatIn(from);
      open("#room=BBBB3333&gpu=webgpu");
      expect(page.built.at(-1)?.kind, `built on, from room "${from}"`).toBe(RENDERER.webgpu);
      expect(page.built.at(-1)?.bar, `the bar, from room "${from}"`).toBe("#room=BBBB3333&gpu=webgpu");
    }
    expect(page.built, "builds").toHaveLength(2);
    expect(joined, "joined by this engine").toHaveLength(0);
  });

  it("when he draws with WebGPU and opens one that names the room alone, then he joins with the engine he has", () => {
    page.engine["rendererPick"] = RENDERER.webgpu;
    open("#room=BBBB3333");
    expect(joined.join(), "joined").toBe("BBBB3333");
    expect(page.built, "builds").toHaveLength(0);
    expect(page.hud.get().renderer, "the setting").toBe(RENDERER.webgpu);
  });

  it("when he adds WebGPU to the link of the room he is in, then he stays in it on WebGL, is told why, and the bar drops it", () => {
    seatIn("AAAA2222");
    open("#room=AAAA2222&gpu=webgpu");
    expect(page.refusals.join(), "told to the page").toBe(RENDERER_IN_ROOM);
    expect(page.built, "builds").toHaveLength(0);
    expect(joined, "joined").toHaveLength(0);
    expect(globalThis.location.hash, "the bar").toBe("#room=AAAA2222");
  });
});
