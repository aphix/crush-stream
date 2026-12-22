import { createElement, type FunctionComponent, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { INITIAL_HUD, type CrashHudState } from "../game/hud/hud-store.ts";
import { DEFAULT_RACE_OPTIONS } from "../game/match/types.ts";
import type { NetStatus } from "../game/net/net-ports.ts";
import { publicKindOf } from "./scene-picks.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

const OFFLINE: NetStatus = {
  role: "off", public: null, finding: false, room: "", tx: "rtc", selfId: "", car: -1, lobby: null, nextIn: null, autoNext: null, gate: null,
  survivalCourse: { id: "", courses: [] }, peers: [], snapHz: 0, bytesPerSec: 0, problem: null, relayError: null, cityKept: false, unreachable: false,
};

type EntryProps = { engine: { current: { net: { status: () => NetStatus } } }; state: CrashHudState };
type ButtonProps = { engine: { current: { net: { publicMatch: (kind: string) => Promise<void> } } }; kind: string; className: string; onPlay: () => void };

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

describe("given the online entry the HUD mounts", () => {
  let server: ViteDevServer;
  let OnlineEntry: FunctionComponent<EntryProps>;
  let PlayOnline: (props: ButtonProps) => ReactElement<{ onClick: () => void }>;

  beforeAll(async () => {
    server = await compiler();
    OnlineEntry = (await server.ssrLoadModule("/src/components/online-entry.tsx")).OnlineEntry as typeof OnlineEntry;
    PlayOnline = (await server.ssrLoadModule("/src/components/play-online.tsx")).PlayOnline as typeof PlayOnline;
  });
  afterAll(() => server.close());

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

  it("when Play online is tapped, then one search starts, for the game it names", () => {
    const publicMatch = vi.fn(async (_kind: string) => {});
    PlayOnline({ engine: { current: { net: { publicMatch } } }, kind: "derby", className: "", onPlay: () => {} }).props.onClick();
    expect(publicMatch, "searches started").toHaveBeenCalledTimes(1);
    expect(publicMatch.mock.calls[0]?.[0], "the game searched for").toBe("derby");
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
