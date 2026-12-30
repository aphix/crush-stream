import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { HudStore, INITIAL_HUD, type CrashHudState } from "../hud/hud-store.ts";
import { SETTING_IDS, SETTINGS, type SettingId } from "../hud/settings-changes.ts";
import { decodeShare, encodeShare, type ShareState } from "../hud/share-url.ts";
import { setGround } from "../world/ground.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, stubBrowser } from "./engine-headless.test-util.ts";

/** The settings no address sets, and why. */
const NOT_IN_ADDRESS: Partial<Record<SettingId, string>> = {
  audio: "a browser lets a page sound only after a tap, so a link could only show it on and stay silent",
  renderer: "the page reads gpu= and builds the engine on it (engine-renderer-choice.test.ts)",
};
/** Keys that are nothing in the menu: they join a room, change the scene, build another engine, or put up the frame-time panel (a page's DOM, on Backslash). */
const NOT_A_SETTING: ReadonlySet<string> = new Set(["room", "tx", "scene", "gpu", "seed", "stats"]);
/** Tried in turn as a key's value till one moves something; a pick with none of these words needs one of its own here. */
const VALUES = ["1", "0", "0.5", "2", "30", "storm", "off", "high", "lattice", "truck", "hungry"];

describe("given the settings menu's own table and the page's address", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let engine: CrashEngine;
  let hud: HudStore;
  const address = (): string => encodeShare({ ...engine["shareState"](), seed: null });
  const isMoved = (field: string): boolean => hud.get()[field as keyof CrashHudState] !== INITIAL_HUD[field as keyof CrashHudState];
  const fieldsOf = (id: SettingId): string[] => Object.keys(SETTINGS[id].defaults);
  /** Opens `key` at the first value that moves a setting; the settings it moved. */
  const open = (key: string): SettingId[] => {
    const isDefault = (raw: string): boolean => encodeShare(decodeShare(`${key}=${raw}`)) === "";
    for (const raw of VALUES) {
      if (isDefault(raw)) continue;
      engine["arrive"](decodeShare(`${key}=${raw}`), false);
      const moved = SETTING_IDS.filter((id) => fieldsOf(id).some(isMoved));
      if (moved.length > 0) return moved;
    }
    return [];
  };

  beforeAll(async () => {
    stubBrowser();
    hud = new HudStore();
    engine = await bootEngine({ hud });
  });
  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  // mutation: sed -i '/^      if (differs("society")) this.toggleSociety();/d' src/game/engine/engine-share.ts
  // mutation: sed -i 's/^      rig: this.showRig,/      rig: false,/' src/game/engine/engine-share.ts
  // mutation: sed -i 's/^  society: { section: "debug"/  forgotten: { section: "debug", label: "New", defaults: { fps: 0 } },\n&/' src/game/hud/settings-changes.ts
  it("when every key is opened in turn, then every setting but those named above is set by one, stands in the address while it is changed, and leaves it with its reset", () => {
    expect(address(), "nothing changed, nothing written").toBe("");
    const reached = new Set<string>();
    for (const key of Object.keys(decodeShare("")) as (keyof ShareState)[]) {
      if (NOT_A_SETTING.has(key)) continue;
      const moved = open(key);
      for (const id of moved) for (const field of fieldsOf(id).filter(isMoved)) reached.add(field);
      if (moved.length > 0) expect(address(), `${key} opened`).toMatch(new RegExp(`(^|&)${key.replaceAll(".", "\\.")}=`));
      for (const id of moved) engine.resetSetting(id);
      if (moved.length > 0) expect(address(), `${moved.join(" and ")} reset`).toBe("");
      engine["arrive"](decodeShare(""), false);
    }
    const missing = SETTING_IDS.filter((id) => !fieldsOf(id).every((field) => reached.has(field)));
    expect(missing.sort().join(" "), "settings no key sets: give each a field in share-url.ts and its line in engine-share.ts").toBe(Object.keys(NOT_IN_ADDRESS).sort().join(" "));
  });
});
