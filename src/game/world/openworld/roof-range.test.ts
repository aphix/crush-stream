import { describe, expect, it } from "vitest";
import { layOutLots } from "./openworld-lots.ts";
import { fittingBox, overRoof, type RoofBox, roofsOf } from "./openworld-roofs.ts";
import { roofSolidsOf } from "./openworld-ways-up.ts";
import { HOLES, rangeSiteOf, TEES, WINDMILL, windmillTurn } from "./roof-range.ts";
import { WAY } from "./walk-graph.ts";

const lots = layOutLots();
const roofs = roofsOf(lots);
const solids = roofSolidsOf(lots);
const site = rangeSiteOf(lots.places, roofs)!;
/** Half a body's width (m), and the side of the squares the roofs are walked in. */
const BODY = 0.3;
const STEP = 0.1;
/** What he steps up or down onto without a climb (m). */
const STEP_UP = 0.4;

const spotOn = (roof: number, x: number, back: number): { x: number; z: number } => {
  const box = fittingBox(roofs[roof]!, { x0: x, x1: x, back0: back, back1: back }, 0, 0);
  return { x: box.x0, z: box.z0 };
};

/** Whether a body stands clear at (x, z) on one of the range's roofs. */
function standsAt(x: number, z: number): boolean {
  const on = [site.hatch, site.home, site.course].find((at) => overRoof(roofs[at]!, x, z));
  if (on === undefined) return false;
  const top = roofs[on]!.top;
  const meets = (box: RoofBox): boolean => box.y1 > top + STEP_UP && box.y0 < top + 1.7 && x > box.x0 - BODY && x < box.x1 + BODY && z > box.z0 - BODY && z < box.z1 + BODY;
  return ![site.hatch, site.home, site.course].some((at) => solids[at]!.boxes.some(meets));
}

/** Every square a body gets to on foot from (x, z). */
function walkFrom(x: number, z: number): Set<string> {
  const key = (i: number, j: number): string => `${i},${j}`;
  const [i0, j0] = [Math.round(x / STEP), Math.round(z / STEP)];
  const reached = new Set([key(i0, j0)]);
  const queue = [[i0, j0] as const];
  for (const [i, j] of queue) {
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const next = key(i + di, j + dj);
      if (reached.has(next) || !standsAt((i + di) * STEP, (j + dj) * STEP)) continue;
      reached.add(next);
      queue.push([i + di, j + dj]);
    }
  }
  return reached;
}

describe("given the golf on the roofs over the park", () => {
  // mutation: sed -i 's/{ on: "home", x: 1.9 }/{ on: "home", x: 1.9 }, { on: "home", x: 0.4 }/' src/game/world/openworld/roof-range.ts
  it("when somebody comes up through the hatch, then he gets to every tee and to where every hole is teed up and holed on foot", () => {
    const way = lots.ways.find((each) => each.roof === site.hatch && each.kind === WAY.hatch)!;
    const reached = walkFrom(way.topX, way.topZ - 0.6);
    const spots = [...TEES.map((tee) => spotOn(site[tee.on], tee.golfer.x, tee.golfer.back)), ...HOLES.flatMap((hole) => [hole.tee, hole.cup].map((spot) => spotOn(site.course, spot.x, spot.back)))];
    expect(spots.length, "three tees, three holes").toBe(9);
    expect(spots.filter((spot) => !reached.has(`${Math.round(spot.x / STEP)},${Math.round(spot.z / STEP)}`)), "spots out of reach").toEqual([]);
  });

  // mutation: sed -i 's/^export const COURSE_RAIL = { x: 5.45/export const COURSE_RAIL = { x: 4.45/' src/game/world/openworld/roof-range.ts
  it("when the mini golf is laid out, then every hole's felt lies on its roof with its rail outside them all", () => {
    const rail = solids[site.course]!.boxes.at(-1)!;
    for (const felt of HOLES.flatMap((hole) => hole.felt)) {
      const box = fittingBox(roofs[site.course]!, felt, 0, 0);
      expect(overRoof(roofs[site.course]!, box.x0, box.z0) && overRoof(roofs[site.course]!, box.x1, box.z1), "on the roof").toBe(true);
      expect(box.x1, "clear of the rail").toBeLessThan(rail.x0);
    }
  });

  // mutation: sed -i 's/hub: 1.3, blade: 1.24/hub: 1.7, blade: 1.24/' src/game/world/openworld/roof-range.ts
  it("when the windmill turns, then a blade hangs down across the gate once a quarter turn and leaves it open between", () => {
    /** How low (m over the roof) the lowest blade's tip hangs at `seconds`. */
    const tip = (seconds: number): number => WINDMILL.hub - WINDMILL.blade * Math.max(Math.cos(windmillTurn(seconds)), Math.sin(windmillTurn(seconds)));
    expect(tip(0), "shut").toBeLessThan(0.1);
    expect(tip(0.8), "open").toBeGreaterThan(WINDMILL.gateHeight);
    expect(tip(1.6), "shut again").toBeLessThan(0.1);
  });
});
