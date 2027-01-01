import { describe, expect, it } from "vitest";
import { BUS_FULL, busGain, DEFAULT_VOLUMES } from "./audio-mix.ts";
import { busReadings, momentaryDb, realDrag } from "./bus-levels.test-util.ts";
import { centroidOf } from "./hit-sound.test-util.ts";
import { SAMPLE_RATE } from "./mix-render.test-util.ts";

/** Each bus's reference sound at the default sliders, loudest 400 ms RMS before the master chain (dBFS): the owner's balance from the earlier build, raised 0.8 dB for the quieter master (glass and world sit under the old -32 to -27 window by his choice), engines and tyres 3 dB over it, music's quiet Calm passage under the duck the player's engine puts on it. */
const DEFAULT_LEVELS = { engines: -26.9, tyres: -27.4, hits: -30.4, glass: -33.8, ambient: -40.4, ui: -30.7, music: -33.6 } as const;
const ANCHOR_TOLERANCE_DB = 0.5;
/** Engines and tyres over the crashes at the defaults (the owner wanted them louder than his own 0.35 balance, 3 dB over it). */
const DRIVE_OVER_HITS_DB = 2.5;
/** The Calm station's median 400 ms RMS over the quiet passage the reading plays (-12.9 against the stand-in's -23 dBFS, read from its ten tracks). */
const CALM_MEDIAN_OVER_QUIET_DB = 10.1;
/** The owner split the difference between Calm's quiet passages level with the crashes and its median level with the engine: the quiet passage sits as far under the crashes as the median sits over the engine, within this. */
const MUSIC_SPLIT_DB = 1;
/** The ambient bed under the quietest of the other six: present, never in front. */
const BED_UNDER_DB = [5, 12] as const;

describe("given the sliders at their defaults", () => {
  // mutation: sed -i 's/^const SCRAPE_LOUDEST_SHARE = 2;/const SCRAPE_LOUDEST_SHARE = 1;/' src/game/present/hit-scrapes.ts
  it("when a loose panel drags along the road at 15, 30 and 40 m/s, then at 30 it is at least 4 dB louder than at 15 and sounds the same, at 40 no louder than at 30, and it stays under the player's engine at full load", async () => {
    const [town, fast, faster] = await Promise.all([15, 30, 40].map(realDrag));
    const db = (x: Float32Array): number => momentaryDb(x, SAMPLE_RATE);
    expect(db(fast!) - db(town!), "30 over 15 m/s (dB)").toBeGreaterThanOrEqual(4);
    expect(db(faster!) - db(fast!), "40 over 30 m/s (dB)").toBeCloseTo(0, 6);
    expect(centroidOf(fast!, SAMPLE_RATE) / centroidOf(town!, SAMPLE_RATE), "the sound's middle pitch, 30 over 15 m/s").toBeCloseTo(1, 1);
    const crashBusDb = 20 * Math.log10(busGain(DEFAULT_VOLUMES.crashes, BUS_FULL.hits) * Math.SQRT1_2);
    const engine = (await busReadings()).find((r) => r.bus === "engines")!.momentaryDb;
    expect(db(fast!) + crashBusDb, "the drag at 30 m/s against the engine at full load (dBFS)").toBeLessThan(engine);
  });

  it("when each bus's reference sound is read before the master chain, then every bus is within 0.5 dB of its anchor, engines and tyres sit 2.5 dB or more over the crashes, Calm's quiet passage sits as far under the crashes as its median over the engine (the music under the engine's duck), and the bed 5 to 12 dB under the quietest other bus", async () => {
    const readings = await busReadings();
    const levels = new Map(readings.map((r) => [r.bus, r.momentaryDb]));
    for (const [bus, anchor] of Object.entries(DEFAULT_LEVELS)) expect(Math.abs(levels.get(bus)! - anchor), `${bus} (${levels.get(bus)!.toFixed(2)} dBFS) off its anchor ${anchor} (dB)`).toBeLessThanOrEqual(ANCHOR_TOLERANCE_DB);
    const hits = levels.get("hits")!;
    expect(levels.get("engines")! - hits, "engines over the crashes (dB)").toBeGreaterThanOrEqual(DRIVE_OVER_HITS_DB);
    expect(levels.get("tyres")! - hits, "tyres over the crashes (dB)").toBeGreaterThanOrEqual(DRIVE_OVER_HITS_DB);
    const music = levels.get("music")!;
    const quietUnderHits = hits - music;
    const medianOverEngine = music + CALM_MEDIAN_OVER_QUIET_DB - levels.get("engines")!;
    expect(quietUnderHits, "Calm's quiet passage under the crashes (dB)").toBeGreaterThan(0);
    expect(Math.abs(quietUnderHits - medianOverEngine), `quiet passage ${quietUnderHits.toFixed(1)} dB under the crashes against the median ${medianOverEngine.toFixed(1)} dB over the engine`).toBeLessThanOrEqual(MUSIC_SPLIT_DB);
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
    expect(music(full) - music(base), "slider default to 1 (dB)").toBeGreaterThanOrEqual(4);
    expect(music(full) - loudestOther, "music at 1 over the loudest other bus (dB)").toBeLessThanOrEqual(5);
  });
});
