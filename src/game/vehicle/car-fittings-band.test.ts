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

describe("given a bumper whose fascia carries a black band inlay", () => {
  it("when the styles' bumpers are listed, then the sedan's, hatchback's, wagon's and pickup's carry bands: six in all", () => {
    expect(BANDED.length, "banded bumpers").toBe(6);
  });
  for (const [id, front] of BANDED) {
    it(`when the ${id}'s ${front ? "front" : "rear"} inlay is measured against the fascia under it, then the median inlay vertex stands at least 2.5 mm out of it`, () => {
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
        if (tone.getX(vertex) !== FITTING_TONE.black) continue;
        at.fromBufferAttribute(position, vertex);
        inward.fromBufferAttribute(normal, vertex).negate();
        // Start 2 cm out along the normal so a vertex standing just proud of the face is above it, and look back in.
        ray.set(at.clone().addScaledVector(inward, -0.02), inward);
        const hit = ray.intersectObject(fascia, false)[0];
        if (!hit) continue;
        const stand = hit.distance - 0.02;
        if (stand < 0 || stand > INLAY_REACH_M) continue;
        stands.push(stand);
      }
      expect(stands.length, `${id} ${front ? "front" : "rear"}: inlay vertices over the fascia`).toBeGreaterThan(0);
      stands.sort((a, b) => a - b);
      expect(stands[Math.floor(stands.length / 2)]!, `${id} ${front ? "front" : "rear"}: the median inlay vertex's stand-off (m)`).toBeGreaterThanOrEqual(BAND_STANDOFF_MIN_M);
    });
  }
});
