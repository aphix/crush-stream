import { describe, expect, it } from "vitest";
import type { DriverLook } from "./driver-look.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { restFits } from "./dummy-fit.ts";
import { ringCorner } from "./dummy-loft.ts";
import { BUILD, KINDS_ATTRIBUTE, ROLE, SHORT_SLEEVES } from "./dummy-rig.ts";
import { drawnUnderSkull, standingVertices } from "./dummy-vertex.test-util.ts";
import { wearFor } from "./dummy-wear.ts";

const PLAIN: DriverLook = { woman: false, shirt: 1, pants: 1, hair: 1, hat: null, mustache: false, who: 77 };
/** The heaviest of the crowd's builds as a look's marks have it. */
const HEAVY = 7;

/** The face of whoever wears `look` as drawn (m): its half width at the cheekbones and at the jaw, and the head from chin to the skull's crown. */
function faceOf(look: DriverLook): { cheekbones: number; jaw: number; tall: number } {
  const { mesh, read } = standingVertices(look);
  const rest = mesh.geometry.getAttribute("position");
  let [cheekbones, jaw, chin, crown] = [0, 0, Infinity, 0];
  for (let vertex = 0; vertex < BODY_VERTICES; vertex++) {
    const [x, y, z] = [rest.getX(vertex), rest.getY(vertex), rest.getZ(vertex)];
    if (y < 1.5) continue;
    const [across, up] = read(vertex)("transformed") as number[];
    crown = Math.max(crown, up! + drawnUnderSkull(mesh, vertex));
    if (x === 0 && y < 1.53 && z > 0.09) chin = Math.min(chin, up!);
    if (z > 0.02 && y > 1.6 && y < 1.64) cheekbones = Math.max(cheekbones, across!);
    if (z > 0.02 && y > 1.535 && y < 1.565) jaw = Math.max(jaw, across!);
  }
  return { cheekbones, jaw, tall: crown - chin };
}

describe("given the faces of grown-ups and of those about to be", () => {
  it("when a slim woman's is measured, then her jaw tapers to under four fifths of her cheekbones' width, and no slim grown-up's head is wider than three quarters of its height: hers was round and pudgy over a slim body", () => {
    const her = faceOf({ ...PLAIN, woman: true });
    expect(her.jaw / her.cheekbones, "her jaw to her cheekbones").toBeLessThan(0.8);
    for (const woman of [false, true]) {
      const { cheekbones, tall } = faceOf({ ...PLAIN, woman });
      expect((2 * cheekbones) / tall, `${woman ? "her" : "his"} head's width to its height`).toBeLessThan(0.725);
    }
  });

  it("when a heavy woman's is set beside a slim one's, then her jaw is at least 6 mm wider a side, and a heavy girl's of 14 is no wider than a slim one's", () => {
    const wider = (look: DriverLook): number => faceOf({ ...look, marks: HEAVY }).jaw - faceOf(look).jaw;
    expect(wider({ ...PLAIN, woman: true }), "a heavy woman's jaw over a slim one's (m)").toBeGreaterThan(0.006);
    expect(wider({ ...PLAIN, woman: true, age: 14 }), "a heavy girl's (m)").toBeCloseTo(0, 6);
  });

  it("when a boy and a girl turn 18, then neither's head is suddenly more than 7 mm wider or narrower a side", () => {
    for (const woman of [false, true]) expect(Math.abs(faceOf({ ...PLAIN, woman, age: 17 }).cheekbones - faceOf({ ...PLAIN, woman }).cheekbones), `${woman ? "her" : "his"} half width at 17 against 18 (m)`).toBeLessThan(0.007);
  });
});

describe("given a woman's long hair, a crown and a fall that meet round her head", () => {
  it("when both are lit where they meet, then they face the same way there: a crease ran round her head at the temples", () => {
    const { mesh, read } = standingVertices({ ...PLAIN, woman: true });
    const [rest, kinds] = [mesh.geometry.getAttribute("position"), mesh.geometry.getAttribute(KINDS_ATTRIBUTE)];
    const met = new Map<string, number[]>();
    for (let vertex = BODY_VERTICES; vertex < rest.count; vertex++) {
      if (kinds.getX(vertex) !== ROLE.LOCKS || (kinds.getY(vertex) & BUILD.WOMAN) === 0) continue;
      const place = [rest.getX(vertex), rest.getY(vertex), rest.getZ(vertex)].map((lane) => Math.round(lane * 1e5)).join();
      met.set(place, [...(met.get(place) ?? []), vertex]);
    }
    const seams = [...met.values()].filter((vertices) => vertices.length > 1);
    expect(seams.length, "places where two pieces meet").toBeGreaterThan(20);
    for (const seam of seams) {
      const [one, ...others] = seam.map((vertex) => read(vertex)("objectNormal") as number[]);
      for (const other of others) expect(one!.reduce((sum, lane, k) => sum + lane * other[k]!, 0) / Math.hypot(...one!) / Math.hypot(...other), "the cosine between the two").toBeGreaterThan(0.99);
    }
  });
});

describe("given a woman's short sleeves", () => {
  it("when the hem's rings are followed round her arm, then no corner stands more than 6 mm further out than the next: the hems were ragged at the armpit", () => {
    const hems = wearFor(BUILD.WOMAN, restFits().woman).filter((shell) => (shell.kinds & SHORT_SLEEVES) !== 0);
    expect(hems.length, "hems").toBeGreaterThan(0);
    for (const shell of hems) for (const ring of shell.rings) {
      const corners = Array.from({ length: shell.sides }, (_, k) => ringCorner(shell, ring, k));
      const [x, z] = [0, 1].map((lane) => corners.reduce((sum, corner) => sum + corner[lane]!, 0) / corners.length);
      const out = corners.map((corner) => Math.hypot(corner[0] - x!, corner[1] - z!));
      const jump = Math.max(...out.map((far, k) => Math.abs(far - out[(k + 1) % out.length]!)));
      expect(jump, `the hem at ${ring[0].toFixed(3)} m (m)`).toBeLessThan(0.006);
    }
  });
});
