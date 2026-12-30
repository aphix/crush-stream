import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { MindHud } from "@/game/hud/mind-readers";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** Without a page React renders a stored value as its default; a mounted panel reads the store itself, and so does this. */
const readsTheStore = {
  name: "reads-the-store",
  enforce: "pre",
  transform: (code: string) => code.replace('import { useSyncExternalStore } from "react";', "const useSyncExternalStore = (_subscribe, read) => read();"),
} as const;

const mind = (id: number, title: string): MindHud => ({
  id, title, levels: [], facts: [], plan: [], feed: [], verdict: null, options: [],
  needle: { status: "ready", thought: null, idea: null, asks: [] },
});
/** What hides everything of a panel under its header. */
const FOLDED = "[&amp;&gt;:not(:first-child)]:hidden";

describe("given a player on a tablet who cycles through the city's people", () => {
  let server: ViteDevServer;
  let panelOf: (mind: MindHud) => string;
  let folds: { useKeptPanelFold: (key: string) => { open: boolean; toggle: () => void } };

  beforeAll(async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {} }));
    vi.stubGlobal("window", { matchMedia: globalThis.matchMedia, localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) } });
    server = await createServer({
      root: ROOT, configFile: false, appType: "custom", logLevel: "silent", plugins: [readsTheStore],
      server: { middlewareMode: true, hmr: false, watch: null }, resolve: { alias: { "@": `${ROOT}src` } }, optimizeDeps: { noDiscovery: true },
    });
    const { MindPanel } = (await server.ssrLoadModule("/src/components/mind-panel.tsx")) as { MindPanel: FunctionComponent<{ mind: MindHud }> };
    folds = (await server.ssrLoadModule("/src/components/use-panel-fold.ts")) as typeof folds;
    panelOf = (shown) => renderToStaticMarkup(createElement(MindPanel, { mind: shown }));
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await server.close();
  });

  it("when he has touched nothing yet, then the thinking panel is folded to its header", () => {
    expect(panelOf(mind(1, "Rosa Kim"))).toContain(FOLDED);
  });

  it("when he unfolds it and a cop or a dog, who has no such panel, comes between two people, then the next person's is unfolded too, and folded again once he folds it", () => {
    folds.useKeptPanelFold("crush.hud.mind").toggle();
    expect(panelOf(mind(1, "Rosa Kim")), "the one he unfolded it on").not.toContain(FOLDED);
    expect(panelOf(mind(2, "Bo Ray")), "the next person's").not.toContain(FOLDED);
    folds.useKeptPanelFold("crush.hud.mind").toggle();
    expect(panelOf(mind(3, "Ann Lee")), "after he folded it").toContain(FOLDED);
  });
});
