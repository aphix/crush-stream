import { describe, expect, it } from "vitest";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { rangeSiteOf } from "../world/openworld/roof-range.ts";
import { ROOF_WORKS_REACH, RoofWorks } from "./roof-works.ts";
import { type DrawnBox, facesInOnePlane } from "./same-plane.test-util.ts";

/** The smallest step (m) a 24 bit depth buffer tells apart as far off as the roofs' fittings are drawn, and a little more. */
const APART = 0.01;

/** What is drawn on roof `at`: parapets, ladder, hatch and chairs, and the golf. */
function boxesOn(works: RoofWorks, at: number): DrawnBox[] {
  const { boxes, colours, first } = { boxes: works["boxes"], colours: works["colours"], first: works["first"] };
  return Array.from({ length: first[at + 1]! - first[at]! }, (_, step) => {
    const box = first[at]! + step;
    const [middle, size] = [boxes.subarray(6 * box, 6 * box + 3), boxes.subarray(6 * box + 3, 6 * box + 6)];
    return {
      low: Array.from(middle, (value, axis) => value - size[axis]! / 2),
      high: Array.from(middle, (value, axis) => value + size[axis]! / 2),
      colour: Array.from(colours.subarray(3 * box, 3 * box + 3), (value) => value.toFixed(2)).join("/"),
    };
  });
}

describe("given what is drawn on the city's roofs, the golf over the park with it", () => {
  it("when it is looked at from anywhere above, then no two boxes of different colours show a face in one plane", () => {
    const map = buildOpenWorldMap(layOutLots());
    const works = new RoofWorks(map, ROOF_WORKS_REACH.desktop);
    const site = rangeSiteOf(map.places, map.roofs!.map(({ roof }) => roof))!;
    for (const at of Object.values(site)) expect(boxesOn(works, at).length, "control: boxes on a roof with golf").toBeGreaterThan(20);
    const flickers = map.roofs!.flatMap((_, at) => facesInOnePlane(boxesOn(works, at), APART).map((pair) => `roof ${at}: ${pair}`));
    expect(flickers.slice(0, 5).join("\n"), `${flickers.length} pairs`).toBe("");
    works.dispose();
  });
});
