import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { HudStore } from "../hud/hud-store.ts";
import { CAMERA_PRESETS, cameraPresetValues } from "../hud/camera-presets.ts";
import { setGround } from "../world/ground.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, stubBrowser } from "./engine-headless.test-util.ts";

/**
 * The address bar follows the settings without piling history up (docs/CONTROLS.md): a change inside a scene rewrites the
 * current entry, entering another scene adds exactly one, and Back returns to the scene before with the settings it was left with.
 */

/** Changes made inside one scene: sliders, a preset, a toggle and a switch. */
const CHANGES_PER_SCENE = 12;

describe("given the real engine writing the page's # into a browser history stack", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let engine: CrashEngine;
  let hud: HudStore;
  const entries: string[] = [""];
  let at = 0;
  const hashOf = (url: unknown): string => String(url).slice(String(url).indexOf("#") + 1);
  /** The bar shows the current entry, its `#` in front as a browser has it. */
  const show = (): void => {
    globalThis.location.hash = `#${entries[at]!}`;
  };
  /** The browser's Back: the previous entry's `#` is the bar, and the page hears `hashchange`. */
  const back = (): void => {
    at--;
    show();
    engine["onShareHash"]();
  };
  beforeAll(async () => {
    stubBrowser();
    Object.assign(globalThis, {
      location: { pathname: "/", search: "", hash: "", href: "http://x/", origin: "http://x" },
      history: {
        state: null,
        replaceState(_s: unknown, _u: string, url: string) {
          entries[at] = hashOf(url);
          show();
        },
        pushState(_s: unknown, _u: string, url: string) {
          entries.length = at + 1;
          entries.push(hashOf(url));
          at++;
          show();
        },
      },
    });
    hud = new HudStore();
    engine = await bootEngine({ hud });
  });
  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  const change = (n: number): void => {
    for (let i = 0; i < CHANGES_PER_SCENE / 3; i++) engine.setKnob("cam.pos.lon", 3.5 + n + i * 0.25);
    engine.setKnobs(cameraPresetValues(CAMERA_PRESETS[1]!));
    engine.setKnob("epi.on", n % 2);
    engine.setNight(n % 2 === 0);
    engine.setKnob("cam.shake", 0.1 * (n + 1));
    engine.setKnob("cam.shake", 0.2 * (n + 1));
    engine.setKnob("cam.zeta.lat", 0.5 + 0.05 * n);
    engine.setKnob("cam.driftTilt", 0.5 * n);
  };

  it("when a scene's settings change a dozen times, then the stack has no more entries; entering another scene adds one, its own changes add none, and Back returns to the first scene with its last settings", () => {
    change(1);
    expect(entries.length, "the fleet's changes rewrite the one entry").toBe(1);
    const left = hud.get();
    const fleetBar = entries[0]!;
    expect(fleetBar, "the fleet's settings are in its entry").toMatch(/cam\.pos\.lon=/);

    engine["setScene"]("press");
    expect(engine["sceneId"]).toBe("press");
    expect(entries.length, "one entry for the scene change").toBe(2);
    expect(entries[1]!).toMatch(/scene=press/);
    expect(entries[0], "the fleet's entry is as it was left").toBe(fleetBar);

    change(2);
    expect(entries.length, "the press's changes rewrite its entry").toBe(2);
    expect(entries[1]!).toMatch(/scene=press/);

    back();
    expect(engine["sceneId"]).toBe("fleet");
    expect(hud.get()["cam.pos.lon"], "the camera slider as the fleet left it").toBe(left["cam.pos.lon"]);
    expect(hud.get()["cam.shake"]).toBe(left["cam.shake"]);
    expect(hud.get()["epi.on"], "the activation as the fleet left it").toBe(left["epi.on"]);
    expect(hud.get().night).toBe(left.night);
    expect(entries.length, "going Back writes nothing").toBe(2);
  });

  it("when a setting changes 1800 times on end, as in half a minute under a spray can, then the address is rewritten less often than Safari allows, and soon after the last change it holds it", async () => {
    const rewrite = vi.spyOn(globalThis.history, "replaceState");
    try {
      for (let frame = 0; frame < 1800; frame++) engine.setKnob("cam.shake", 0.5 + (frame % 100) / 1000);
      expect(rewrite.mock.calls.length).toBeLessThan(100);
      engine.setKnob("cam.shake", 0.75);
      await vi.waitFor(() => expect(entries[at]).toMatch(/cam\.shake=0\.75/), { timeout: 3000 });
    } finally {
      rewrite.mockRestore();
    }
  });
});
