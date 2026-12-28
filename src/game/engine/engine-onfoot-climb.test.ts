import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { LADDER } from "../world/openworld/openworld-roofs.ts";
import { landingSpot, wayPoint, waysUp, type WayUp } from "../world/openworld/openworld-ways-up.ts";
import { OnFootClimb } from "./engine-onfoot-climb.ts";

const lots = layOutLots();
const ways = [lots.ways, waysUp(lots, 1), waysUp(lots, 2), waysUp(lots, 3)].flat();
const FRAME = 1 / FRAME_HZ;
/** Longer (s) than the highest ladder of the city takes. */
const PATIENCE_S = 30;

/** He holds `up` on `climb` until he stands on a floor again; the seconds it took, or `PATIENCE_S`. */
function climbUntilOff(climb: OnFootClimb, up: number, aside = 0): number {
  for (let at = 0; at < PATIENCE_S; at += FRAME) if (!climb.step(FRAME, up, aside, false)) return at;
  return PATIENCE_S;
}

const nameOf = (way: WayUp): string => lots.places[way.place]!.name;
const gapTo = (climb: OnFootClimb, x: number, feet: number, z: number): number => hypot2(climb.at.x - x, climb.at.z - z) + Math.abs(climb.at.feet - feet);

describe("given every way up a roof in four seeds of the city", () => {
  // mutation: sed -i 's/^    if (at.feet >= way.top - OFF_BELOW_TOP) this.toRoof(way);/    void OFF_BELOW_TOP;/' src/game/engine/engine-onfoot-climb.ts
  it("when he takes hold at its foot and holds up, then he stands on its roof at the spot off its top; and when he takes hold there and holds down, then he stands at its foot", () => {
    const wrong: string[] = [];
    for (const way of ways) {
      const climb = new OnFootClimb();
      const foot = wayPoint(way, 0, LADDER.climber);
      climb.begin(way, foot.x + 0.3, way.foot, foot.z, 0);
      const up = climbUntilOff(climb, 1);
      if (up === PATIENCE_S || gapTo(climb, way.topX, way.top, way.topZ) > 0.01) wrong.push(`${nameOf(way)}: not up after ${up.toFixed(0)} s, ${climb.at.feet.toFixed(2)} of ${way.top.toFixed(2)} m`);
      climb.begin(way, way.topX, way.top, way.topZ, 0);
      const down = climbUntilOff(climb, -1);
      if (down === PATIENCE_S || gapTo(climb, foot.x, way.foot, foot.z) > 0.01) wrong.push(`${nameOf(way)}: not down after ${down.toFixed(0)} s, ${climb.at.feet.toFixed(2)} m`);
    }
    expect(wrong.slice(0, 4)).toEqual([]);
  });

  // mutation: sed -i 's/^    if (at.feet > skip.from \&\& at.feet < skip.to) at.feet = .*;$/    void before;/' src/game/engine/engine-onfoot-climb.ts
  it("when he goes up and down a hatch, then in no frame is he in the closed dark between the top room's ceiling and the roof, where he could let go and be shut in", () => {
    const wrong: string[] = [];
    const hatches = ways.filter((way) => way.skip !== undefined);
    expect(hatches.length, "hatches").toBeGreaterThan(20);
    for (const way of hatches) {
      const climb = new OnFootClimb();
      const foot = wayPoint(way, 0, LADDER.climber);
      const { from, to } = way.skip!;
      const inTheDark = (up: number): boolean => {
        for (let at = 0; at < PATIENCE_S && climb.step(FRAME, up, 0, false); at += FRAME) if (climb.at.feet > from && climb.at.feet < to) return true;
        return false;
      };
      climb.begin(way, foot.x, way.foot, foot.z, 0);
      if (inTheDark(1)) wrong.push(`${nameOf(way)}: on the way up`);
      climb.begin(way, way.topX, way.top, way.topZ, 0);
      if (inTheDark(-1)) wrong.push(`${nameOf(way)}: on the way down`);
    }
    expect(wrong.slice(0, 4)).toEqual([]);
  });

  // mutation: sed -i 's/^    if (Math.abs(aside) > ASIDE/    if (Math.abs(aside) > 9/' src/game/engine/engine-onfoot-climb.ts
  it("when he is level with a landing and pushes aside, then he stands on it, and from there he can take hold again", () => {
    const wrong: string[] = [];
    for (const way of ways) {
      for (const y of way.landings) {
        const climb = new OnFootClimb();
        const foot = wayPoint(way, 0, LADDER.climber);
        climb.begin(way, foot.x, way.foot, foot.z, 0);
        while (climb.at.feet < y - 0.1) climb.step(FRAME, 1, 0, false);
        climbUntilOff(climb, 0, 1);
        const spot = landingSpot(way);
        if (gapTo(climb, spot.x, y, spot.z) > 0.01) wrong.push(`${nameOf(way)}: landing ${y.toFixed(1)}`);
        if (OnFootClimb.gapTo(way, climb.at.x, climb.at.feet, climb.at.z) > 0.01) wrong.push(`${nameOf(way)}: no hold from landing ${y.toFixed(1)}`);
      }
    }
    expect(wrong.slice(0, 4)).toEqual([]);
  });
});
