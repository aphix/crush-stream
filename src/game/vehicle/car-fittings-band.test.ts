import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { withFrontBand, withRearFittings } from "./car-fittings-mesh.ts";
import { makeBumperGeometry } from "./car-mesh.ts";
import { CAR_STYLE_IDS, CAR_STYLES } from "./car-variants.ts";
import { FITTING_ATTRIBUTE, FITTING_TONE } from "./constants.ts";

/** A band inlay (the black strip over a fascia's rows) stands at least this far (m) out of the fascia under it over most of its area: closer, it z-fights the face at a distance. Its edge rows meet the fascia's curve, so the median vertex is measured. */
const BAND_STANDOFF_MIN_M = 0.0025;
/** A black vertex whose ray back into the bumper meets it within this far (m) is an inlay over the fascia; farther is an exhaust throat or the hitch. */
const INLAY_REACH_M = 0.01;

/** The bumpers that carry a band, every style's: [style, front]. */
const BANDED = CAR_STYLE_IDS.flatMap((id) => ([true, false] as const).filter((front) => CAR_STYLES[id].bumpers[front ? "front" : "rear"].band !== undefined).map((front) => [id, front] as const));

/**
 * How far (m) each black inlay vertex of `id`'s `front` bumper with |x| in [`from`, `to`) stands out of the fascia under it, ascending; a vertex buried in the fascia stands under 0. The ray starts 2 cm out along the
 * vertex's normal, so a buried vertex is the one whose ray meets the fascia before it reaches it.
 */
function inlayStands(id: (typeof BANDED)[number][0], front: boolean, from = 0, to = Infinity): number[] {
  const style = CAR_STYLES[id];
  const fascia = new THREE.Mesh(makeBumperGeometry(front, style), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  fascia.updateMatrixWorld(true);
  const drawn = front ? withFrontBand(makeBumperGeometry(front, style), style) : withRearFittings(makeBumperGeometry(front, style), style);
  const position = drawn.getAttribute("position");
  const normal = drawn.getAttribute("normal");
  const tone = drawn.getAttribute(FITTING_ATTRIBUTE);
  const ray = new THREE.Raycaster();
  const at = new THREE.Vector3();
  const inward = new THREE.Vector3();
  const stands: number[] = [];
  for (let vertex = 0; vertex < position.count; vertex++) {
    if (tone.getX(vertex) !== FITTING_TONE.black || Math.abs(position.getX(vertex)) < from || Math.abs(position.getX(vertex)) >= to) continue;
    at.fromBufferAttribute(position, vertex);
    inward.fromBufferAttribute(normal, vertex).negate();
    // Start 2 cm out along the normal so a vertex standing just proud of the face is above it, and look back in.
    ray.set(at.clone().addScaledVector(inward, -0.02), inward);
    const hit = ray.intersectObject(fascia, false)[0];
    if (!hit) continue;
    // The inlay's buried back (the loft's closing quad, split off by its crease) faces into the car: it is meant to be under the fascia, not measured as a vertex over it.
    if (hit.face!.normal.dot(inward) > 0) continue;
    const stand = hit.distance - 0.02;
    if (stand > INLAY_REACH_M) continue;
    stands.push(stand);
  }
  return stands.sort((a, b) => a - b);
}

/** `stands` less the buried ones: the end caps' copies of a lofted-end inlay look along ±x at the fascia's own end cap, which they stand inside. */
const standing = (stands: readonly number[]): number[] => stands.filter((stand) => stand >= 0);

describe("given a bumper whose fascia carries a black band inlay", () => {
  it("when the styles' bumpers are listed, then the sedan's, hatchback's, wagon's and pickup's carry bands: six in all", () => {
    expect(BANDED.length, "banded bumpers").toBe(6);
  });
  for (const [id, front] of BANDED) {
    it(`when the ${id}'s ${front ? "front" : "rear"} inlay is measured against the fascia under it, then the median inlay vertex stands at least 2.5 mm out of it`, () => {
      const stands = standing(inlayStands(id, front));
      expect(stands.length, `${id} ${front ? "front" : "rear"}: inlay vertices over the fascia`).toBeGreaterThan(0);
      expect(stands[Math.floor(stands.length / 2)]!, `${id} ${front ? "front" : "rear"}: the median inlay vertex's stand-off (m)`).toBeGreaterThanOrEqual(BAND_STANDOFF_MIN_M);
    });
  }
  for (const [id] of BANDED.filter(([banded, front]) => front && CAR_STYLES[banded].bumpers.front.wrap.end === undefined)) {
    it(`when the ${id}'s front inlay is measured where its plain wrap turns the corner, then every vertex there stands at least 2.5 mm out of the fascia`, () => {
      const stands = standing(inlayStands(id, true, CAR_STYLES[id].bumpers.front.wrap.from));
      expect(stands.length, `${id}: inlay vertices over the wrap`).toBeGreaterThan(0);
      expect(stands[0]!, `${id}: the lowest inlay vertex over the wrap (m)`).toBeGreaterThanOrEqual(BAND_STANDOFF_MIN_M);
    });
    it(`when the ${id}'s front inlay is measured over its straight face, then no vertex is buried in the fascia and every one stands at least 2.5 mm out of it, its top and bottom rows too`, () => {
      const stands = inlayStands(id, true, 0, CAR_STYLES[id].bumpers.front.wrap.from);
      expect(stands.length, `${id}: inlay vertices over the straight face`).toBeGreaterThan(0);
      expect(stands[0]!, `${id}: the lowest inlay vertex over the straight face (m; under 0 is buried)`).toBeGreaterThanOrEqual(BAND_STANDOFF_MIN_M);
    });
  }
});
