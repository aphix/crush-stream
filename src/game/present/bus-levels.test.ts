import { describe, expect, it } from "vitest";
import { DEFAULT_VOLUMES } from "./audio-mix.ts";
import { busReadings } from "./bus-levels.test-util.ts";

/** Each bus's reference sound at the default sliders, loudest 400 ms RMS before the master chain (dBFS): the owner's balance from the earlier build, raised 0.8 dB for the quieter master (glass and world sit under the old -32 to -27 window by his choice), engines and tyres 3 dB over it, music's quiet Calm passage level with the crashes. */
const DEFAULT_LEVELS = { engines: -26.9, tyres: -27.4, hits: -30.4, glass: -33.8, ambient: -41.2, ui: -30.7, music: -29.3 } as const;
const ANCHOR_TOLERANCE_DB = 0.5;
/** Engines and tyres over the crashes at the defaults (the owner wanted them louder than his own 0.35 balance, 3 dB over it). */
const DRIVE_OVER_HITS_DB = 2.5;
/** Calm's quiet passage within this of the crashes: the owner could barely hear it at the old maximum. */
const MUSIC_NEAR_HITS_DB = 1.5;
/** The ambient bed under the quietest of the other six: present, never in front. */
const BED_UNDER_DB = [5, 12] as const;

describe("given the sliders at their defaults", () => {
  it("when each bus's reference sound is read before the master chain, then every bus is within 0.5 dB of its anchor, engines and tyres sit 2.5 dB or more over the crashes, Calm's quiet passage within 1.5 dB of the crashes, and the bed 5 to 12 dB under the quietest other bus", async () => {
    const readings = await busReadings();
    const levels = new Map(readings.map((r) => [r.bus, r.momentaryDb]));
    for (const [bus, anchor] of Object.entries(DEFAULT_LEVELS)) expect(Math.abs(levels.get(bus)! - anchor), `${bus} (${levels.get(bus)!.toFixed(2)} dBFS) off its anchor ${anchor} (dB)`).toBeLessThanOrEqual(ANCHOR_TOLERANCE_DB);
    const hits = levels.get("hits")!;
    expect(levels.get("engines")! - hits, "engines over the crashes (dB)").toBeGreaterThanOrEqual(DRIVE_OVER_HITS_DB);
    expect(levels.get("tyres")! - hits, "tyres over the crashes (dB)").toBeGreaterThanOrEqual(DRIVE_OVER_HITS_DB);
    expect(Math.abs(levels.get("music")! - hits), "Calm's quiet passage against the crashes (dB)").toBeLessThanOrEqual(MUSIC_NEAR_HITS_DB);
    const quietest = Math.min(...["engines", "tyres", "hits", "glass", "ui", "music"].map((bus) => levels.get(bus)!));
    const under = quietest - levels.get("ambient")!;
    expect(under, "bed under the quietest other bus (dB)").toBeGreaterThanOrEqual(BED_UNDER_DB[0]);
    expect(under, "bed under the quietest other bus (dB)").toBeLessThanOrEqual(BED_UNDER_DB[1]);
    expect(readings.map((r) => r.bus), "every bus is read").toEqual(["engines", "tyres", "hits", "glass", "ambient", "ui", "music"]);
  });

  it("when the music slider goes to 1, then the Calm station's quiet passage plays 4 dB or more over its default and no more than 5 dB over the loudest of the other buses", async () => {
    const base = await busReadings();
    const full = await busReadings({ ...DEFAULT_VOLUMES, music: 1 });
    const music = (rows: typeof base): number => rows.find((r) => r.bus === "music")!.momentaryDb;
    const loudestOther = Math.max(...full.filter((r) => r.bus !== "music").map((r) => r.momentaryDb));
    expect(music(full) - music(base), "slider 0.6 to 1 (dB)").toBeGreaterThanOrEqual(4);
    expect(music(full) - loudestOther, "music at 1 over the loudest other bus (dB)").toBeLessThanOrEqual(5);
  });
});
