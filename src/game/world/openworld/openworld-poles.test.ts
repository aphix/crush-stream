import { describe, expect, it } from "vitest";
import { PowerTable } from "../../ai/civilians/power-table.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { PREFAB } from "../constants.ts";
import { parseTrack } from "../track-schema.ts";
import { openWorldCourse } from "./openworld-course.ts";
import { layOutLots } from "./openworld-lots.ts";
import { buildOpenWorldMap } from "./openworld-map.ts";

const lots = layOutLots();
const props = parseTrack(openWorldCourse(lots)).props;
const poles = props.filter((prop) => prop.prefab === PREFAB.utilityPole);
const map = buildOpenWorldMap(lots);

describe("given the poles that carry the city's power", () => {
  it("when the course is laid out, then every block has one, each stands on the block it feeds, and nothing else of the street stands within 1.5 m of it", () => {
    const power = new PowerTable(map.streets);
    expect(poles.map((pole) => power.blockAt(pole.x, pole.z)).sort().join(), "the blocks they stand on").toBe(lots.blocks.map((_, block) => block).join());
    for (const pole of poles) {
      const close = props.filter((prop) => prop !== pole && prop.size === undefined && prop.prefab !== PREFAB.assetDecal && hypot2(prop.x - pole.x, prop.z - pole.z) < 1.5);
      expect(close.map((prop) => prop.prefab).join(), `beside the pole at ${pole.x.toFixed(1)}, ${pole.z.toFixed(1)}`).toBe("");
    }
  });
});
