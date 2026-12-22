import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { runWall } from "../contact/crash-scenarios.test-util.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { coverReading } from "./bumper-cover.test-util.ts";
import { BUMPER_COVERS } from "./bumper-covers.ts";
import { fitCover } from "./bumper-fit.test-util.ts";
import { makeBumperShell } from "./car-bumper-shell.ts";
import { makeBumperGeometry } from "./car-mesh.ts";
import { DeformableCar } from "./car.ts";
import { paint } from "./test-support.ts";
import { CAR_STYLE_IDS, CAR_STYLES } from "./car-variants.ts";

/** The most of a cover (cm²) any outside view may find under the car's skin, or of its inlay under the cover. */
const HIDDEN_CM2 = 1;
/** The furthest (mm) a cover may stand from both the skin and the bumper it is styled on: its corners stand clear of the body's own turn, under the sill where no skin is. */
const STRAY_MM = 65;
/** How far (m) a bumper may move apart from the skin round it after a light hit on the car's other end, and that hit's speed (km/h). */
const APART_M = 0.005;
const LIGHT_KPH = 10;
/** The skin round a bumper: the body's vertices from this far (m) inside its seat out to the car's end, up to this far over it. */
const ROUND = { inward: 0.15, up: 0.25 } as const;
/** The baked file's unit: tenths of a millimetre. */
const UNITS = 1e4;

/** Every style's bumper ends: [style id, front]. */
const ENDS = CAR_STYLE_IDS.flatMap((id) => ([true, false] as const).map((front) => [id, front] as const));

describe("given each style's bumper ends, drawn and as the contact cage reads them", () => {
  for (const [id, front] of ENDS) {
    const end = front ? "front" : "rear";
    const style = CAR_STYLES[id];

    it(`when the ${id}'s ${end} bumper is looked at from thirty-six views outside, then no more than ${HIDDEN_CM2} cm² of it lies under the body or a lid, nor of its black inlay under its own cover, and none of it stands off as a fin`, () => {
      const read = coverReading(style, front);
      expect(read.skin, `${id} ${end}: cm² of cover under the skin, seen from ${read.view} at ${read.at}`).toBeLessThanOrEqual(HIDDEN_CM2);
      expect(read.inlay, `${id} ${end}: cm² of inlay under the cover, seen from ${read.inlayAt}`).toBeLessThanOrEqual(HIDDEN_CM2);
      expect(read.stray, `${id} ${end}: mm off the skin and the styled bumper at ${read.strayAt}`).toBeLessThan(STRAY_MM);
    });

    it(`when the ${id}'s ${end} cover is fitted again, then the baked file holds it point for point (scripts/bake-bumper-covers.mjs writes it)`, () => {
      const { rows, points } = fitCover(front, style);
      const baked = BUMPER_COVERS[id][end];
      expect(baked.rows, `${id} ${end}: rows`).toBe(rows);
      expect(firstMismatch(baked.points, points.map((v) => Math.round(v * UNITS))), `${id} ${end}: the baked file's first stale number`).toBeUndefined();
    });

    it(`when the ${id}'s ${end} bumper is built for the cage, then its seam moves nothing in it: the cage reads the fascia, never the drawn cover`, () => {
      const cage = makeBumperGeometry(front, style).getAttribute("position").array;
      const seamless = { ...style, bumpers: { ...style.bumpers, [end]: { ...style.bumpers[end], top: undefined, edge: undefined } } };
      expect(firstMismatch(cage, makeBumperGeometry(front, seamless).getAttribute("position").array), `${id} ${end}: the cage bumper's first coordinate the seam moved`).toBeUndefined();
      expect(firstMismatch(cage, makeBumperShell(front, style).getAttribute("position").array), `${id} ${end}: the control: the drawn cover is another shape`).toBeDefined();
    });
  }
});

describe("given a car driven into a wall at 10 km/h", () => {
  for (const [id, front] of ENDS) {
    const [hit, far] = front ? (["rear", "front"] as const) : (["front", "rear"] as const);
    it(`when a ${id}'s ${hit} takes the hit, then its ${far} bumper has moved no more than the skin round it`, () => {
      const car = new DeformableCar(paint(), new THREE.Scene(), null, id);
      runWall(LIGHT_KPH, 1, hit, { car });
      car.updateSkin();
      expect(car.crashed, "the control: the hit crashed the car, so its bumpers are posed").toBe(true);
      const part = car["bumperParts"][front ? 0 : 1];
      const { seat } = CAR_STYLES[id].bumpers[far];
      const [rest, skin] = [car.deform.restSkin, car.body.geometry.getAttribute("position").array];
      const moved = new THREE.Vector3();
      let round = 0;
      for (let v = 0; v < rest.length; v += 3) {
        if ((front ? rest[v + 2]! : -rest[v + 2]!) < seat.z - ROUND.inward || rest[v + 1]! > seat.y + ROUND.up) continue;
        moved.x += skin[v]! - rest[v]!;
        moved.y += skin[v + 1]! - rest[v + 1]!;
        moved.z += skin[v + 2]! - rest[v + 2]!;
        round++;
      }
      expect(round, "the control: skin vertices round the bumper").toBeGreaterThan(20);
      moved.divideScalar(round);
      const off = part.object.position.clone().sub(part.restPos).sub(moved);
      expect(off.length(), `${id} ${far}: apart from its skin by ${off.toArray().map((v) => (v * 1000).toFixed(1)).join(", ")} mm (the skin moved ${moved.toArray().map((v) => (v * 1000).toFixed(1)).join(", ")})`).toBeLessThan(APART_M);
    });
  }
});
