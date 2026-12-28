import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { INITIAL_HUD, type CrashHudState } from "../game/hud/hud-store.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

let server: ViteDevServer;
let RendererRow: FunctionComponent<{ engine: { current: null }; state: CrashHudState }>;

beforeAll(async () => {
  // Node's loader cannot read .tsx: a Vite server in middleware mode compiles the component, and serves nothing.
  server = await createServer({ root: ROOT, configFile: false, appType: "custom", logLevel: "silent", server: { middlewareMode: true, hmr: false, watch: null }, resolve: { alias: { "@": `${ROOT}src` } }, optimizeDeps: { noDiscovery: true } });
  RendererRow = (await server.ssrLoadModule("/src/components/quality-rows.tsx")).RendererRow as typeof RendererRow;
});
afterAll(() => server.close());

describe("given the settings panel's Renderer row", () => {
  const testCases = [
    { it: "the browser has WebGPU, then WebGL is on, WebGPU can be picked and no reason shows", scene: {}, on: "WebGL", greyed: "", reason: null },
    { it: "WebGPU draws, then it is on and WebGL can be picked", scene: { renderer: "webgpu" }, on: "WebGPU (new)", greyed: "", reason: null },
    { it: "the browser has none, then WebGPU is shown greyed with why", scene: { webgpuRefused: "This browser has no WebGPU" }, on: "WebGL", greyed: "WebGPU (new)", reason: "This browser has no WebGPU" },
    { it: "he is in a room, which a new engine would end, then the other renderer is greyed with why", scene: { inRoom: true }, on: "WebGL", greyed: "WebGPU (new)", reason: "Leave the room to change it" },
  ] as const;
  for (const testCase of testCases) {
    it(`when ${testCase.it}`, () => {
      const markup = renderToStaticMarkup(createElement(RendererRow, { engine: { current: null }, state: { ...INITIAL_HUD, ...testCase.scene } }));
      const buttons = [...markup.matchAll(/<button([^>]*)>([^<]*)</g)].map(([, attributes = "", text = ""]) => ({ attributes, text }));
      const textOf = (mark: string): string => buttons.filter((button) => button.attributes.includes(mark)).map((button) => button.text).join();
      expect(buttons.map((button) => button.text).join(), "the choices").toBe("WebGL,WebGPU (new)");
      expect(textOf('aria-pressed="true"'), "the one in force").toBe(testCase.on);
      expect(textOf('disabled=""'), "greyed").toBe(testCase.greyed);
      expect(/<p[^>]*>([^<]*)<\/p>/.exec(markup)?.[1] ?? null, "why").toBe(testCase.reason);
    });
  }
});
