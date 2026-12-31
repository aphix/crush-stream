import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { INITIAL_HUD } from "../game/hud/hud-store.ts";
import { DEFAULT_RACE_OPTIONS, type RaceHud } from "../game/match/types.ts";
import type { NetStatus } from "../game/net/net-ports.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
/** Without a page React renders the mouse's HUD; a mounted one asks the screen, and so does this. */
const asksTheScreen = {
  name: "asks-the-screen",
  enforce: "pre",
  transform: (code: string) => code.replace('import { useSyncExternalStore } from "react";', "const useSyncExternalStore = (_subscribe, read) => read();"),
} as const;
const ROOM = {
  role: "host", public: null, finding: false, waits: false, room: "ABCD", tx: "rtc", selfId: "", car: 0, lobby: null, nextIn: null, autoNext: null, gate: { min: 2, players: 1, kind: "race", course: "oval", playlist: [] },
  survivalCourse: { id: "", courses: [] }, peers: [], snapHz: 0, bytesPerSec: 0, problem: null, relayError: null, cityKept: false, unreachable: false,
} as unknown as NetStatus;
/** What the HUD reads of a race course nobody races on (`phase` null) or one that is raced. */
const course = (phase: "racing" | null): Partial<RaceHud> => ({
  menu: null, mode: "single", options: DEFAULT_RACE_OPTIONS, weather: "auto", courses: [], survivalCourses: [], phase, trackName: "Oval", laps: 3, time: 0, you: null, view: null, field: 1, standings: [], spectating: null, winnerName: null,
  winBy: null, results: null, campaign: null, nextCourse: null, podium: null, campaignReel: 0, reel: null, solo: null, shown: null, saved: [], outdated: 0, survival: null, team: null,
});
const VOID_TAGS = new Set(["input", "img", "br", "path", "circle", "rect", "line", "polyline", "polygon", "ellipse"]);

/** Whether the element labeled `label` is in `markup` with nothing hidden round it; null when it is not there. */
function isShown(markup: string, label: string): boolean | null {
  const open: boolean[] = [];
  for (const [tag, close, name, rest] of markup.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>/gi)) {
    if (close) {
      open.pop();
      continue;
    }
    const isHidden = / class="(?:[^"]* )?hidden(?: [^"]*)?"/.test(rest!);
    if (rest!.includes(`aria-label="${label}"`)) return !isHidden && !open.includes(true);
    if (!tag.endsWith("/>") && !VOID_TAGS.has(name!)) open.push(isHidden);
  }
  return null;
}

/** Whether the box round the Menu button goes pale once nothing has changed for a while. */
const clusterFades = (markup: string): boolean => /<div class="([^"]*)">(?:(?!<div).)*?aria-label="Menu"/s.exec(markup)![1]!.includes("calm:opacity");

describe("given a phone whose player drives round his room's lobby, where there is no race to pause", () => {
  let server: ViteDevServer;
  let hud: (phase: "racing" | null, openworld?: boolean) => string;

  beforeAll(async () => {
    const matchMedia = (query: string) => ({ matches: query === "(pointer: coarse)", addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal("matchMedia", matchMedia);
    vi.stubGlobal("window", { matchMedia, localStorage: { getItem: () => null, setItem: () => {} }, addEventListener: () => {}, removeEventListener: () => {}, location: { search: "", hash: "" } });
    vi.stubGlobal("document", { addEventListener: () => {}, removeEventListener: () => {}, fullscreenElement: null, documentElement: {}, body: {} });
    server = await createServer({
      root: ROOT, configFile: false, appType: "custom", logLevel: "silent", plugins: [asksTheScreen],
      server: { middlewareMode: true, hmr: false, watch: null }, resolve: { alias: { "@": `${ROOT}src` } }, optimizeDeps: { noDiscovery: true },
    });
    const { Hud } = (await server.ssrLoadModule("/src/components/hud.tsx")) as { Hud: FunctionComponent<Record<string, unknown>> };
    hud = (phase, openworld = false) => {
      const state = { ...INITIAL_HUD, seat: "drive", inRoom: true, openworld, race: course(phase) };
      const store = { subscribe: () => () => {}, get: () => state };
      return renderToStaticMarkup(createElement(Hud, { store, engine: { current: { net: { status: () => ROOM } } }, onlineShown: true }));
    };
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await server.close();
  });

  it("when he looks for the room, then its chip and the Menu button are on the screen: Go, the code and Leave are behind the chip", () => {
    const markup = hud(null);
    expect(isShown(markup, "Online session details"), "the room's chip").toBe(true);
    expect(isShown(markup, "Menu"), "Menu").toBe(true);
    expect(isShown(markup, "Reset crash"), "Reset, whose place the chip needs").toBe(false);
    expect(clusterFades(markup), "it fades as he drives on").toBe(false);
  });

  it("when the room is of the open world, then the chip is there and so are Reset, the only one to a finger there, Pause and Settings", () => {
    const markup = hud(null, true);
    for (const label of ["Online session details", "Menu", "Reset crash", "Settings"]) expect(isShown(markup, label), label).toBe(true);
    expect(isShown(markup, "Pause") ?? isShown(markup, "Play"), "Pause").toBe(true);
  });

  it("when the race is on, then the chip is off the road again: Pause has it", () => {
    expect(isShown(hud("racing"), "Online session details")).toBe(false);
    expect(clusterFades(hud("racing")), "control: the cluster fades in a race").toBe(true);
  });
});
