import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { makeBumperGeometry, makeCageBumperGeometry } from "./car-mesh.ts";
import { CAR_STYLE_IDS, CAR_STYLES, type BodyStyle } from "./car-variants.ts";

/** `style` with the `end` bumper's drawn twin taken away: the bumper the cage reads. */
function withoutTwin(style: BodyStyle, end: "front" | "rear"): BodyStyle {
  return { ...style, bumpers: { ...style.bumpers, [end]: { ...style.bumpers[end], drawn: undefined } } };
}

/** Every style's bumper ends: [style id, front]. */
const ENDS = CAR_STYLE_IDS.flatMap((id) => ([true, false] as const).map((front) => [id, front] as const));

describe("given each style's bumper ends, drawn and as the contact cage reads them", () => {
  for (const [id, front] of ENDS) {
    const end = front ? "front" : "rear";
    const style = CAR_STYLES[id];
    it(`when the ${id}'s ${end} bumper is built for the cage, then it is the bumper built from the style without its drawn twin, to the bit`, () => {
      const cage = makeCageBumperGeometry(front, style).getAttribute("position");
      const plain = makeBumperGeometry(front, withoutTwin(style, end)).getAttribute("position");
      expect(firstMismatch(cage.array, plain.array), `${id} ${end}: the cage bumper's first differing coordinate`).toBeUndefined();
    });
    it(`when the ${id}'s ${end} bumper is built for drawing, then it differs from the cage's exactly where the style names a drawn twin, with the same triangles`, () => {
      const drawn = makeBumperGeometry(front, style);
      const cage = makeCageBumperGeometry(front, style);
      expect(drawn.getIndex()!.count, `${id} ${end}: triangle indices`).toBe(cage.getIndex()!.count);
      const same = firstMismatch(drawn.getAttribute("position").array, cage.getAttribute("position").array) === undefined;
      expect(same, `${id} ${end}: drawn equals cage (a twin must move something, none must move nothing)`).toBe(style.bumpers[end].drawn === undefined);
    });
  }
});
