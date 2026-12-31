import { describe, expect, it } from "vitest";
import { planInterior } from "../../world/openworld/interior-plan.ts";
import type { Furnishing, InteriorPlan } from "../../world/openworld/interior-kinds.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { FRAME_HZ } from "../../kernel/constants.ts";
import { CHANNEL } from "../../world/openworld/screens.ts";
import { SCREEN_GLOW, turnScreens } from "./screen-atlas.ts";
import { tvsOf, type RoomTv } from "./tv-light.ts";

const { places } = layOutLots();
const planOf = (interior: string): InteriorPlan => planInterior(places.find((place) => place.interior === interior)!);

/** Whether the middle of `f` is in the room `tv` lights. */
function isLit(plan: InteriorPlan, tv: RoomTv, f: Furnishing): boolean {
  const [x, z] = [plan.depth / 2 - f.deep - tv.x, f.across - tv.z];
  const ahead = x * tv.wayX + z * tv.wayZ;
  const side = -x * tv.wayZ + z * tv.wayX;
  return f.level === tv.level && ahead >= 0 && ahead <= tv.ahead && side >= tv.low && side <= tv.high;
}

describe("given the TV of a rowhome's living room", () => {
  const plan = planOf("rowhome");
  const tvs = tvsOf(plan);
  const lit = plan.furnishings.filter((f) => tvs.some((tv) => isLit(plan, tv, f)));

  it("when its light is followed through the house, then it falls on the sofa across from it, and on nothing in the kitchen or upstairs", () => {
    expect(tvs.length, "TVs").toBe(1);
    expect(lit.some((f) => f.kind === "sofa"), "the sofa").toBe(true);
    expect(lit.filter((f) => f.level > 0 || ["stove", "fridge", "sink"].includes(f.kind)).map((f) => f.kind), "what it must not reach").toEqual([]);
  });
});

describe("given a flat over a shop", () => {
  it("when its TV's light is followed, then the sofa of its own floor has it and no other floor's", () => {
    const plan = planOf("bar");
    for (const tv of tvsOf(plan)) {
      const sofas = plan.furnishings.filter((f) => f.kind === "sofa" && isLit(plan, tv, f));
      expect(sofas.map((sofa) => sofa.level).join(), `the TV on floor ${tv.level}`).toBe(String(tv.level));
    }
  });
});

describe("given the light TVs throw", () => {
  it("when a minute of it is watched, then each channel has a color of its own, and none swells and fades three times in any second", () => {
    const samples = Array.from({ length: 60 * FRAME_HZ }, () => {
      turnScreens(1 / FRAME_HZ);
      return Float32Array.from(SCREEN_GLOW.value);
    });
    const colors = new Set<string>();
    for (const [name, channel] of Object.entries(CHANNEL)) {
      if (channel === CHANNEL.off) continue;
      const green = samples.map((glow) => glow[3 * channel + 1]!);
      const peaks = green.flatMap((level, at) => (at > 0 && at + 1 < green.length && level > green[at - 1]! && level >= green[at + 1]! ? [at] : []));
      for (let at = 2; at < peaks.length; at++) expect(peaks[at]! - peaks[at - 2]!, `${name}: frames that hold three swells`).toBeGreaterThan(FRAME_HZ);
      colors.add([0, 1, 2].map((part) => (samples[0]![3 * channel + part]! / samples[0]![3 * channel]!).toFixed(2)).join());
    }
    expect(colors.size, "different colors").toBe(Object.keys(CHANNEL).length - 1);
  });
});
