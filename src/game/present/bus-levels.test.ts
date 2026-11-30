import { describe, expect, it } from "vitest";
import { DEFAULT_VOLUMES } from "./audio-mix.ts";
import { busReadings } from "./bus-levels.test-util.ts";

/** Each bus's reference sound at the default sliders, loudest 400 ms RMS before the master chain (dBFS): the owner's balance from the earlier build, raised 0.8 dB for the quieter master (glass and world sit under the old -32 to -27 window by his choice), engines and tyres 3 dB over it, music's quiet Calm passage level with the crashes. */
const DEFAULT_LEVELS = { engines: -26.9, tyres: -27.4, hits: -30.4, glass: -33.8, ambient: -41.2, ui: -30.7, music: -29.3 } as const;
const ANCHOR_TOLERANCE_DB = 0.5;
/** The six buses but the ambient bed sit within this many dB of each other at the defaults (the old window was 5). */
const SPREAD_DB = 7;

describe("given the sliders at their defaults", () => {
  it("when each bus's reference sound is read before the master chain, then every bus is within 0.5 dB of its anchor and the six but the ambient bed within 7 dB of each other", async () => {
    const readings = await busReadings();
    const levels = new Map(readings.map((r) => [r.bus, r.momentaryDb]));
    for (const [bus, anchor] of Object.entries(DEFAULT_LEVELS)) expect(Math.abs(levels.get(bus)! - anchor), `${bus} (${levels.get(bus)!.toFixed(2)} dBFS) off its anchor ${anchor} (dB)`).toBeLessThanOrEqual(ANCHOR_TOLERANCE_DB);
    const six = ["engines", "tyres", "hits", "glass", "ui", "music"].map((bus) => levels.get(bus)!);
    expect(Math.max(...six) - Math.min(...six), "spread of the six (dB)").toBeLessThanOrEqual(SPREAD_DB);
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
