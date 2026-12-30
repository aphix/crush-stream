import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RaceHud } from "@/game/match/types";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** Without a page React renders the mouse's HUD; a mounted one asks the screen, and so does this. */
const asksTheScreen = {
  name: "asks-the-screen",
  enforce: "pre",
  transform: (code: string) => code.replace('import { useSyncExternalStore } from "react";', "const useSyncExternalStore = (_subscribe, read) => read();"),
} as const;

/** What the Pause card reads of a race. */
const PAUSED = { menu: "pause", survival: null, trackName: "Oval", laps: 3, you: null } as unknown as RaceHud;
const SOUND = { on: true, music: 1, engines: 1, tyres: 1, crashes: 1, glass: 1, world: 1, interface: 1 };

describe("given a player who pauses a race", () => {
  let server: ViteDevServer;
  let card: () => string;
  const screen = { touch: false };

  beforeAll(async () => {
    const matchMedia = (query: string) => ({ matches: query === "(pointer: coarse)" && screen.touch, addEventListener: () => {} });
    vi.stubGlobal("matchMedia", matchMedia);
    vi.stubGlobal("window", { matchMedia, localStorage: { getItem: () => null, setItem: () => {} } });
    vi.stubGlobal("document", { addEventListener: () => {}, removeEventListener: () => {}, fullscreenElement: null, documentElement: {} });
    server = await createServer({
      root: ROOT, configFile: false, appType: "custom", logLevel: "silent", plugins: [asksTheScreen],
      server: { middlewareMode: true, hmr: false, watch: null }, resolve: { alias: { "@": `${ROOT}src` } }, optimizeDeps: { noDiscovery: true },
    });
    const { RaceOverlay } = (await server.ssrLoadModule("/src/components/race-hud.tsx")) as { RaceOverlay: FunctionComponent<Record<string, unknown>> };
    card = () => renderToStaticMarkup(createElement(RaceOverlay, { race: PAUSED, pad: false, reset: null, inRoom: false, audio: SOUND, settings: () => null }));
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await server.close();
  });

  /** The words on the card's buttons, top to bottom. */
  const buttons = (): string[] => [...card().matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(([, inside]) => inside!.replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").trim().replace(/\s+/g, " "));

  it("when he plays with a keyboard, then the card has a Settings button that names its key, H", () => {
    screen.touch = false;
    expect(buttons()).toContain("Settings H");
  });

  it("when he plays on a touch screen, then the card has a Settings button of its own, not only one behind Modes", () => {
    screen.touch = true;
    expect(buttons()).toContain("Settings");
  });
});
