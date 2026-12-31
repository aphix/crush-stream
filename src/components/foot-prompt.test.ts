import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FootHud } from "@/game/hud/hud-store";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

const seated: FootHud = { out: true, prompt: null, refusal: null, arms: null, thing: null, wheel: null, act: { verb: "Talk", text: "Talk to Ana" }, seated: true, door: null, said: null, resetHold: 0 };

describe("given a player who sits across from Ana", () => {
  let server: ViteDevServer;
  let words: (foot: FootHud) => string;

  beforeAll(async () => {
    server = await createServer({
      root: ROOT, configFile: false, appType: "custom", logLevel: "silent",
      server: { middlewareMode: true, hmr: false, watch: null }, resolve: { alias: { "@": `${ROOT}src` } }, optimizeDeps: { noDiscovery: true },
    });
    const { FootPrompt } = (await server.ssrLoadModule("/src/components/foot-prompt.tsx")) as { FootPrompt: FunctionComponent<{ foot: FootHud; onAir: null; button: string; hands: null; door: string; gas: string; up: string }> };
    words = (foot) => renderToStaticMarkup(createElement(FootPrompt, { foot, onAir: null, button: "E", hands: null, door: "F", gas: "W", up: "Space" })).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  });
  afterAll(() => server.close());

  it("when E would talk to her, then the prompt also says how he gets up; when E itself gets him up, it says so once", () => {
    expect(words(seated)).toBe("E Talk to Ana · Space: Stand up");
    expect(words({ ...seated, act: { verb: "Stand", text: "Stand up" } })).toBe("E Stand up");
    expect(words({ ...seated, seated: false })).toBe("E Talk to Ana");
  });

  it("when the reset control is being held, then the prompt says what the hold is for", () => {
    expect(words({ ...seated, resetHold: 0.2 })).toBe("Hold: back to your car E Talk to Ana · Space: Stand up");
  });
});
