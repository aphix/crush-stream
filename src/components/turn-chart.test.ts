import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RaceHud } from "../game/match/types.ts";
import type { Bend } from "../game/world/track-bends.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const LAP = 2000;
const bend = (from: number, grade: number, isLeft: boolean, isHairpin = false): Bend => ({ grade, isHairpin, isLeft, from, tightest: from + 20, to: from + 40 });
const BENDS = [bend(200, 4, true), bend(300, 2, false, true), bend(450, 6, true), bend(560, 3, true), bend(1500, 5, false)];
const raceHud = (along: number, more: object = {}, you: object = {}): RaceHud =>
  ({ phase: "racing", menu: null, spectating: null, bends: BENDS, lapLength: LAP, view: { along, isBack: false }, you: { status: "racing", wrongWay: false, missed: false, driverOut: false, ...you }, ...more }) as unknown as RaceHud;

describe("given a driver on a course with five turns", () => {
  let server: ViteDevServer;
  /** What the chart says of the turns it shows, the nearest first. */
  let called: (race: RaceHud) => string[];
  beforeAll(async () => {
    server = await createServer({
      root: ROOT, configFile: false, appType: "custom", logLevel: "silent",
      server: { middlewareMode: true, hmr: false, watch: null }, resolve: { alias: { "@": `${ROOT}src` } }, optimizeDeps: { noDiscovery: true },
    });
    const { TurnChart } = (await server.ssrLoadModule("/src/components/turn-chart.tsx")) as { TurnChart: FunctionComponent<{ race: RaceHud }> };
    called = (race) => [...renderToStaticMarkup(createElement(TurnChart, { race })).matchAll(/<li aria-label="([^"]*)"/g)].map(([, label]) => label!.replace(/\d+ yd/, (yards) => `${Math.round(parseInt(yards, 10) / 10.936) * 10} m`));
  });
  afterAll(() => server.close());

  const testCases = [
    { it: "when he is 100 m before the first, then the next three are called, the nearest first", race: raceHud(100), expected: ["Left 4, 100 m", "Right hairpin 2, 200 m", "Left 6, 350 m"] },
    { it: "when he is in one, then it reads now until its tightest place", race: raceHud(210), expected: ["Left 4, now", "Right hairpin 2, 90 m", "Left 6, 240 m"] },
    { it: "when he is past its tightest place, then the next has moved up", race: raceHud(221), expected: ["Right hairpin 2, 80 m", "Left 6, 230 m", "Left 3, 340 m"] },
    { it: "when he is on a long straight, then nothing is called", race: raceHud(700), expected: [] },
    { it: "when he drives a Survival course against its way, then the turns come from the other side and left is right", race: raceHud(700, { view: { along: 700, isBack: true } }), expected: ["Right 3, 100 m", "Right 6, 210 m", "Left hairpin 2, 360 m"] },
    { it: "when he goes the wrong way in a race, then the chart leaves the word to the banner", race: raceHud(100, {}, { wrongWay: true }), expected: [] },
    { it: "when he watches another car, then nothing is called", race: raceHud(100, { spectating: "Moss" }), expected: [] },
    { it: "when the race is paused, then nothing is called", race: raceHud(100, { menu: "pause" }), expected: [] },
  ];
  for (const testCase of testCases) it(testCase.it, () => expect(called(testCase.race).join("; ")).toBe(testCase.expected.join("; ")));
});
