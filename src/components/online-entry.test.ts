import { createElement, type FunctionComponent, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { INITIAL_HUD, type CrashHudState } from "../game/hud/hud-store.ts";
import { DEFAULT_RACE_OPTIONS } from "../game/match/types.ts";
import type { NetStatus } from "../game/net/net-ports.ts";
import { publicKindOf } from "./scene-picks.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

const OFFLINE: NetStatus = {
  role: "off", public: null, finding: false, waits: false, room: "", tx: "rtc", selfId: "", car: -1, lobby: null, nextIn: null, autoNext: null, gate: null,
  survivalCourse: { id: "", courses: [] }, peers: [], snapHz: 0, bytesPerSec: 0, problem: null, relayError: null, cityKept: false, unreachable: false,
};

type Reads = { current: { net: { status: () => NetStatus } } };
type ButtonProps = { engine: { current: { net: { publicMatch: (kind: string, autoNext: boolean) => Promise<void> } } }; kind: string; autoNext: boolean; className: string; onPlay: () => void };
type Tappable = ReactElement<{ onClick: () => void }>;

/** Node's loader cannot read .tsx, so a Vite server in middleware mode compiles the components (nothing is served or watched). */
const compiler = (): Promise<ViteDevServer> =>
  createServer({
    root: ROOT,
    configFile: false,
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true, hmr: false, watch: null },
    resolve: { alias: { "@": `${ROOT}src` } },
    optimizeDeps: { noDiscovery: true },
  });

let server: ViteDevServer;
let OnlineEntry: FunctionComponent<{ engine: Reads; state: CrashHudState }>;
let RoomNotice: FunctionComponent<{ engine: Reads }>;
let PlayOnline: (props: ButtonProps) => Tappable;
let LeaveSearch: (props: { engine: { current: { net: { leave: () => void } } } }) => Tappable;

beforeAll(async () => {
  server = await compiler();
  OnlineEntry = (await server.ssrLoadModule("/src/components/online-entry.tsx")).OnlineEntry as typeof OnlineEntry;
  RoomNotice = (await server.ssrLoadModule("/src/components/room-notice.tsx")).RoomNotice as typeof RoomNotice;
  const buttons = await server.ssrLoadModule("/src/components/play-online.tsx");
  PlayOnline = buttons.PlayOnline as typeof PlayOnline;
  LeaveSearch = buttons.LeaveSearch as typeof LeaveSearch;
});
afterAll(() => server.close());
afterEach(() => vi.unstubAllGlobals());

describe("given the online entry the HUD mounts", () => {
  const testCases = [
    { it: "when he is offline in the fleet, then Play online for a race stands beside Online", scene: {}, status: {}, expectedLabel: "Play online: Race", expectedText: "Online" },
    { it: "when he is offline in a derby, then Play online is for a derby", scene: { derby: true }, status: {}, expectedLabel: "Play online: Derby", expectedText: "Online" },
    { it: "when he is offline in the open world, then Play online is for the open world", scene: { openworld: true }, status: {}, expectedLabel: "Play online: Open World", expectedText: "Online" },
    { it: "when a search runs, then the chip with Leave stands in its place", scene: {}, status: { finding: true }, expectedLabel: null, expectedText: "Finding a room…" },
    { it: "when a session is on, then its chip stands in its place", scene: {}, status: { role: "host", public: "race", lobby: 9 }, expectedLabel: null, expectedText: "Waiting for players · starts in 9 s" },
  ] as const;
  for (const testCase of testCases) {
    it(testCase.it, () => {
      const status: NetStatus = { ...OFFLINE, ...testCase.status };
      const markup = renderToStaticMarkup(createElement(OnlineEntry, { engine: { current: { net: { status: () => status } } }, state: { ...INITIAL_HUD, ...testCase.scene } }));
      expect(/aria-label="(Play online[^"]*)"/.exec(markup)?.[1] ?? null, "the Play online button").toBe(testCase.expectedLabel);
      expect(markup, "what the entry says").toContain(testCase.expectedText);
      expect(markup.includes('aria-label="Leave online match"'), "Leave").toBe(testCase.expectedLabel === null);
    });
  }

  const spokenCases = [
    { it: "when he is offline, then its spoken line is there without words, so the next one is heard", status: {}, expectedSpoken: "" },
    { it: "when a search runs, then its spoken line stays empty: the line over the game speaks it", status: { finding: true }, expectedSpoken: "" },
    { it: "when a session is on, then its spoken line says so", status: { role: "host", public: "race", lobby: 9 }, expectedSpoken: "Waiting for players · in the lobby" },
  ] as const;
  for (const testCase of spokenCases) {
    it(testCase.it, () => {
      const status: NetStatus = { ...OFFLINE, ...testCase.status };
      const markup = renderToStaticMarkup(createElement(OnlineEntry, { engine: { current: { net: { status: () => status } } }, state: { ...INITIAL_HUD } }));
      expect(/role="status"[^>]*>([^<]*)</.exec(markup)?.[1], "the spoken line").toBe(testCase.expectedSpoken);
    });
  }

  it("when Play online is tapped, then one search starts, for the game it names", () => {
    const publicMatch = vi.fn(async (_kind: string, _autoNext: boolean) => {});
    PlayOnline({ engine: { current: { net: { publicMatch } } }, kind: "derby", autoNext: false, className: "", onPlay: () => {} }).props.onClick();
    expect(publicMatch, "searches started").toHaveBeenCalledTimes(1);
    expect(publicMatch.mock.calls[0]?.[0], "the game searched for").toBe("derby");
    expect(publicMatch.mock.calls[0]?.[1], "his Auto next choice").toBe(false);
  });
});

describe("given the line over the game", () => {
  const testCases = [
    { it: "when a search runs and the entry's chip is not on the screen, then the line shows it with Leave", status: { finding: true }, chipBoxes: 0, expectedText: "Finding a room…", expectedShown: true, expectedLeave: true },
    { it: "when a search runs and the entry's chip is on the screen, then the line only speaks it", status: { finding: true }, chipBoxes: 1, expectedText: "Finding a room…", expectedShown: false, expectedLeave: false },
    { it: "when a guest's search for a new host runs, then the line leaves it to the session's chip", status: { finding: true, role: "client" }, chipBoxes: 0, expectedText: "", expectedShown: false, expectedLeave: false },
    { it: "when the relay is out of reach, then the line says so without Leave", status: { unreachable: true }, chipBoxes: 1, expectedText: "Can&#x27;t reach the online rooms: try again in a moment", expectedShown: true, expectedLeave: false },
  ] as const;
  for (const testCase of testCases) {
    it(testCase.it, () => {
      vi.stubGlobal("document", { querySelector: () => ({ getClientRects: () => ({ length: testCase.chipBoxes }) }) });
      const status: NetStatus = { ...OFFLINE, ...testCase.status };
      const markup = renderToStaticMarkup(createElement(RoomNotice, { engine: { current: { net: { status: () => status } } } }));
      const [, classes, text] = /role="status" class="([^"]*)">([^<]*)</.exec(markup) ?? [];
      expect(text, "its words").toBe(testCase.expectedText);
      expect(classes?.includes("sr-only"), "only spoken").toBe(!testCase.expectedShown);
      expect(markup.includes('aria-label="Stop looking for a room"'), "Leave").toBe(testCase.expectedLeave);
    });
  }

  it("when its Leave is tapped, then the search is left", () => {
    const leave = vi.fn();
    LeaveSearch({ engine: { current: { net: { leave } } } }).props.onClick();
    expect(leave, "times left").toHaveBeenCalledTimes(1);
  });
});

describe("given a player in race mode", () => {
  const run = { cops: 0, wrecked: 0, best: null, result: null };
  const testCases = [
    { it: "when the race setup menu is on a single race, then Play online looks for a race", menu: "setup", survival: null, mode: "single", campaign: ["oval"], expected: "race" },
    { it: "when the setup menu is on a campaign, then it looks for a campaign", menu: "setup", survival: null, mode: "campaign", campaign: ["oval"], expected: "campaign" },
    { it: "when the setup menu is on a campaign with no course ticked, then it looks for a race", menu: "setup", survival: null, mode: "campaign", campaign: [], expected: "race" },
    { it: "when Survival's menu is open, then it looks for Survival", menu: "survival", survival: null, mode: "single", campaign: [], expected: "survival" },
    { it: "when a Survival run is on, then it looks for Survival", menu: null, survival: run, mode: "campaign", campaign: ["oval"], expected: "survival" },
  ] as const;
  for (const testCase of testCases) {
    it(testCase.it, () => {
      const { menu, survival, mode, campaign } = testCase;
      expect(publicKindOf({ openworld: false, derby: false, race: { menu, survival, options: { ...DEFAULT_RACE_OPTIONS, mode, campaign } } }), "the game looked for").toBe(testCase.expected);
    });
  }
});
