import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { INITIAL_HUD, type CrashHudState } from "../game/hud/hud-store.ts";
import { DEFAULT_RACE_OPTIONS, type RaceHud } from "../game/match/types.ts";
import { GAME_KINDS } from "../game/net/codec.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const COURSES = [{ id: "oval", name: "Brickyard Oval", blurb: "" }, { id: "rally", name: "Ridge Rally", blurb: "" }];
const MENU = { courses: COURSES, survival: [{ id: "havana", name: "Havana", blurb: "" }] };
const SOUND = { on: true, music: 1, engines: 1, tyres: 1, crashes: 1, glass: 1, world: 1, interface: 1 };

/** What the menus read of a race; `more` is the case's. */
const raceHud = (more: object): RaceHud =>
  ({
    menu: "setup", mode: "single", options: { ...DEFAULT_RACE_OPTIONS, campaign: ["rally"], campaignWeather: { rally: "snow" } }, weather: "rain", courses: COURSES, survivalCourses: MENU.survival, survivalCourse: "havana",
    trackName: "Oval", laps: 3, survival: null, you: null, results: [], winnerName: null, team: null, reel: null, saved: [], outdated: 0, autoPurge: false, campaign: null, campaignReel: 0, nextCourse: "Ridge Rally", ...more,
  }) as unknown as RaceHud;

/** The Weather rows' readings, and the marks' labels, in the order they stand. */
const rowsIn = (markup: string): string => [...markup.matchAll(/aria-label="Weather"[^>]*aria-valuetext="([^"]*)"/g)].map(([, shown]) => shown).join();
const marksIn = (markup: string): string => [...markup.matchAll(/aria-label="(Weather on [^"]*)"/g)].map(([, label]) => label!.replace("&#x27;", "'")).join();

let server: ViteDevServer;
let menu: (race: RaceHud, isGuest?: boolean) => string;
let LobbyGate: FunctionComponent<Record<string, unknown>>;
let HostForm: FunctionComponent<Record<string, unknown>>;
let shared: typeof import("./online-host-shared.ts");

beforeAll(async () => {
  server = await createServer({
    root: ROOT, configFile: false, appType: "custom", logLevel: "silent",
    server: { middlewareMode: true, hmr: false, watch: null }, resolve: { alias: { "@": `${ROOT}src` } }, optimizeDeps: { noDiscovery: true },
  });
  const { RaceOverlay } = (await server.ssrLoadModule("/src/components/race-hud.tsx")) as { RaceOverlay: FunctionComponent<Record<string, unknown>> };
  menu = (race, isGuest = false) => renderToStaticMarkup(createElement(RaceOverlay, { race, pad: false, reset: null, inRoom: isGuest, isGuest, audio: SOUND, settings: () => null, onCommand: () => {} }));
  LobbyGate = (await server.ssrLoadModule("/src/components/lobby-gate.tsx")).LobbyGate as typeof LobbyGate;
  HostForm = (await server.ssrLoadModule("/src/components/online-host.tsx")).HostForm as typeof HostForm;
  shared = (await server.ssrLoadModule("/src/components/online-host-shared.ts")) as typeof shared;
});
afterAll(() => server.close());

describe("given a player at the race menus with rain picked and snow marked on Ridge Rally", () => {
  const single = { ...DEFAULT_RACE_OPTIONS, campaignWeather: { rally: "snow" } };
  const campaign = { ...single, mode: "campaign", campaign: ["rally", "oval"] };
  const testCases = [
    { it: "when he sets up a single race, then there is the row and no marks", race: { options: single }, isGuest: false, rows: "Rain", marks: "" },
    { it: "when he sets up a campaign, then the row is the campaign's and each ticked course has its mark", race: { options: campaign }, isGuest: false, rows: "Rain", marks: "Weather on Brickyard Oval: the campaign's,Weather on Ridge Rally: Snow" },
    { it: "when he sets up a campaign with one course ticked, then the other has no mark", race: { options: { ...campaign, campaign: ["oval"] } }, isGuest: false, rows: "Rain", marks: "Weather on Brickyard Oval: the campaign's" },
    { it: "when a race is over, then Retry and Next course have the row beside them", race: { menu: "results", options: single }, isGuest: false, rows: "Rain", marks: "" },
    { it: "when a campaign round is scored, then the next round's course has its mark", race: { menu: "standings", mode: "campaign", options: campaign, campaign: { tracks: ["oval", "rally"], round: 1, entry: [], standings: [] } }, isGuest: false, rows: "", marks: "Weather on Ridge Rally: Snow" },
    { it: "when a Survival run is over, then its card has the row", race: { menu: "results", options: single, survival: { cops: 0, wrecked: 0, best: null, result: null } }, isGuest: false, rows: "Rain", marks: "" },
    { it: "when a guest's race is over, then his card offers no weather: it is the host's", race: { menu: "results", options: single }, isGuest: true, rows: "", marks: "" },
  ] as const;
  for (const testCase of testCases) {
    it(testCase.it, () => {
      const markup = menu(raceHud(testCase.race), testCase.isGuest);
      expect(markup, "control: a menu is up").toContain('role="dialog"');
      expect(rowsIn(markup), "the Weather rows").toBe(testCase.rows);
      expect(marksIn(markup), "the marks").toBe(testCase.marks);
    });
  }
});

describe("given a host with fog picked", () => {
  const state = { ...INITIAL_HUD, weather: "fog", race: raceHud({}) } as CrashHudState;
  const engine = { current: { net: { courseMenu: () => MENU, status: () => null } } };
  const gateOf = (role: string, kind: string): string =>
    renderToStaticMarkup(createElement(LobbyGate, { engine, state, status: { role, public: null, lobby: null, gate: { min: 1, kind, course: "oval", playlist: ["rally"], players: 1 } } }));

  it("when he fills in the hosting form or waits in the lobby, then every game but the open world has the row, and a campaign's ticked course its mark", () => {
    for (const kind of GAME_KINDS) {
      const draft = { ...shared.newDraft(MENU), kind, playlist: ["rally"], courseWeather: { rally: "snow" } };
      const form = renderToStaticMarkup(createElement(HostForm, { engine, draft, weather: "fog", onDraft: () => {}, onHosted: () => {} }));
      for (const [place, markup] of [["the form", form], ["the lobby", gateOf("host", kind)]] as const) {
        expect(rowsIn(markup), `${kind}: ${place}'s row`).toBe(kind === "openworld" ? "" : "Fog");
        expect(marksIn(markup), `${kind}: ${place}'s mark`).toBe(kind === "campaign" ? "Weather on Ridge Rally: Snow" : "");
      }
    }
  });

  it("when a guest reads the lobby, then it says in what weather the game starts and offers him no row", () => {
    const markup = gateOf("client", "race");
    expect(markup).toContain("Race on Brickyard Oval starts · Fog");
    expect(rowsIn(markup)).toBe("");
  });

  it("when he presses Host, then the room is opened first and then takes the draft's weather and marks; one he left alone changes nothing", () => {
    const calls: string[] = [];
    const host = (patch: object): string => {
      calls.length = 0;
      const doing = {
        net: { hostRoom: vi.fn(() => calls.push("room")) },
        setWeather: (choice: string) => calls.push(choice),
        raceCommand: (command: { options: { campaignWeather: object } }) => calls.push(JSON.stringify(command.options.campaignWeather)),
      };
      shared.openRoom(doing as unknown as Parameters<typeof shared.openRoom>[0], { ...shared.newDraft(MENU), ...patch }, true);
      return calls.join(" ");
    };
    expect(host({ kind: "campaign", weather: "ice", courseWeather: { rally: "snow" } }), "a campaign").toBe('room ice {"rally":"snow"}');
    expect(host({ kind: "race", weather: "ice" }), "a race").toBe("room ice");
    expect(host({ kind: "race" }), "no weather picked in the form").toBe("room");
    expect(host({ kind: "openworld", weather: "ice" }), "the city, whose form has no row").toBe("room");
  });
});
