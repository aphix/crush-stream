import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { INITIAL_HUD, type CrashHudState } from "../game/hud/hud-store.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

// The page's storage, empty: node has none of its own.
Object.assign(globalThis, { localStorage: { getItem: () => null } });

let server: ViteDevServer;
type Row = FunctionComponent<{ engine: { current: null }; state: CrashHudState }>;
let RendererRow: Row;
let QualityRows: Row;

beforeAll(async () => {
  // Node's loader cannot read .tsx: a Vite server in middleware mode compiles the component, and serves nothing.
  server = await createServer({ root: ROOT, configFile: false, appType: "custom", logLevel: "silent", server: { middlewareMode: true, hmr: false, watch: null }, resolve: { alias: { "@": `${ROOT}src` } }, optimizeDeps: { noDiscovery: true } });
  ({ RendererRow, QualityRows } = (await server.ssrLoadModule("/src/components/quality-rows.tsx")) as { RendererRow: Row; QualityRows: Row });
});
afterAll(() => server.close());

describe("given the settings panel's Scale row", () => {
  for (const { renderer, least, never } of [
    { renderer: "webgl", least: "1×", never: "0.25×" },
    { renderer: "webgpu", least: "0.25×", never: "or 1×" },
  ] as const) {
    it(`when ${renderer} draws, then Auto's hint names ${least} as the lowest it goes`, () => {
      const markup = renderToStaticMarkup(createElement(QualityRows, { engine: { current: null }, state: { ...INITIAL_HUD, renderer } }));
      const auto = /<button[^>]*aria-label="Render scale automatic"[^>]*>/.exec(markup)?.[0] ?? "";
      const hint = /title="([^"]*)"/.exec(auto)?.[1] ?? "";
      expect(hint).toContain(least);
      expect(hint).not.toContain(never);
    });
  }
});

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

  it("when WebGPU is refused after a run that ended badly, then what that run did last stands under the reason, and it is not shown while WebGPU can be picked", () => {
    const last = "12-29 15:34 apple: drew 4 s at ultra; 512+90 MB (most 640); 212 pipelines; then no adapter";
    Object.assign(globalThis, { localStorage: { getItem: () => last } });
    const markup = (webgpuRefused: string | null): string => renderToStaticMarkup(createElement(RendererRow, { engine: { current: null }, state: { ...INITIAL_HUD, webgpuRefused } }));
    expect(markup("The browser gave no WebGPU device")).toMatch(new RegExp(`gave no WebGPU device</p><p[^>]*>Its last run: ${last.replace(/[()+]/g, "\\$&")}</p>`));
    expect(markup(null)).not.toContain(last);
  });
});
