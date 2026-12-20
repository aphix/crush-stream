import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { makeRearGlass } from "./car-glass.ts";
import { type BodyStyle, CAR_STYLES, drawnStyle } from "./car-variants.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";

/** The sedan as drawn: its twin's fields over its own (`drawnStyle`), the rear glass sink among them. */
const sedan = drawnStyle(CAR_STYLES.sedan);
/** The same with a zero sink: it draws the pane as the quad is. */
const unsunk: BodyStyle = { ...sedan, rearGlassSink: [0, 0] };

/** The lowest y (m) of the pane's vertices. */
function lowest(geometry: THREE.BufferGeometry): number {
  const position = geometry.getAttribute("position");
  let low = Infinity;
  for (let i = 0; i < position.count; i++) low = Math.min(low, position.getY(i));
  return low;
}

describe("given the sedan's rear glass, drawn with a sink on its base row", () => {
  it("when the pane is built, then its lowest row stands the sink's 22 mm under the unsunk pane's", () => {
    expect(sedan.rearGlassSink, "the sedan sinks its pane").toBeDefined();
    expect(lowest(makeRearGlass(unsunk)) - lowest(makeRearGlass(sedan)), "how much lower the drawn pane's base stands (m)").toBeCloseTo(sedan.rearGlassSink![0], 6);
  });

  it("when the pane is built, then its centre (where a thrown driver leaves and the shatter starts) is the unsunk pane's", () => {
    const sunk = makeRearGlass(sedan).userData.centre as number[];
    const plain = makeRearGlass(unsunk).userData.centre as number[];
    expect(firstMismatch(sunk, plain), "the centre's first differing coordinate").toBeUndefined();
  });
});
