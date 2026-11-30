import { describe, expect, it } from "vitest";
import { busReadings } from "./bus-levels.test-util.ts";

describe("given the sliders at their defaults", () => {
  it("when each bus's reference sound is read before the master chain, then engines, tyres, hits, glass, UI and music sit within 5 dB of each other at -32 to -27 dBFS (loudest 400 ms RMS), and the ambient bed 5 to 10 dB under them", async () => {
    const readings = await busReadings();
    const levels = new Map(readings.map((r) => [r.bus, r.momentaryDb]));
    for (const bus of ["engines", "tyres", "hits", "glass", "ui", "music"]) {
      expect(levels.get(bus), `${bus} (dBFS)`).toBeGreaterThanOrEqual(-32);
      expect(levels.get(bus), `${bus} (dBFS)`).toBeLessThanOrEqual(-27);
    }
    expect(levels.get("ambient"), "ambient (dBFS)").toBeGreaterThanOrEqual(-40);
    expect(levels.get("ambient"), "ambient (dBFS)").toBeLessThanOrEqual(-35);
    expect(readings.map((r) => r.bus), "every bus is read").toEqual(["engines", "tyres", "hits", "glass", "ambient", "ui", "music"]);
  });
});
