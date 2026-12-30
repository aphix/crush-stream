import { describe, expect, it } from "vitest";
import { OUTFIT, type DriverLook } from "./driver-look.ts";
import { VIP_LOOK } from "./dummy-dress.ts";
import { restFits } from "./dummy-fit.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { hairAt, herSkins, VIEWS, viewOf, viewsApart } from "./dummy-hair-view.test-util.ts";
import { headAt, measureFace, measureHead, RIM_AT } from "./dummy-head.ts";
import { loft, surfaceZ, type Lofted } from "./dummy-loft.ts";
import { drawnRows, type Drawn } from "./dummy-pose.test-util.ts";
import { BUILD, CAPPED, HEAD, ROLE, type Shell } from "./dummy-rig.ts";
import { KNIT_PULL, wearFor } from "./dummy-wear.ts";

/** Within this half width (m) of the face's middle and `FACE_CLEAR` inside the head's, from `FACE_FROM` of the head's height over the chin up to `FACE_TOP` (over the brows), no hair stands closer than `FACE_CLEAR` m behind the face's surface. */
const FACE_OPEN = 0.05;
const FACE_FROM = 0.1;
const FACE_TOP = 0.72;
const FACE_CLEAR = 0.01;
/** The reference man's hair stands about 0.023 m over his crown. */
const CROWN_VOLUME = 0.018;
/** Her hair frames her face: at eye height (within `EYE_BAND` m) it reaches past this |x| (m) on each side, and it ends above `HAIR_ENDS` m (her shoulders). */
const EYE_BAND = 0.012;
const FRAME_X = 0.1;
const HAIR_ENDS = 1.4;

const MAN: DriverLook = { woman: false, shirt: 0x2c4f9e, pants: 0x283650, hair: 0x4a3020, hat: null, mustache: false, outfit: OUTFIT.TEE };
const WOMAN: DriverLook = { woman: true, shirt: 0x7b4fa6, pants: 0x7f9fc6, hair: 0xb5532a, hat: null, mustache: false, outfit: OUTFIT.TOP };
const fits = restFits();
const HEADS = [
  { name: "man", look: MAN, fit: fits.man, kinds: BUILD.MAN },
  { name: "president", look: VIP_LOOK, fit: fits.portly, kinds: BUILD.PORTLY },
  { name: "woman", look: WOMAN, fit: fits.woman, kinds: BUILD.WOMAN },
] as const;

const hairOf = (rows: readonly Drawn[]) => rows.filter((row) => row.wear && (row.role === ROLE.HAIR || row.role === ROLE.LOCKS));

describe("given the people's hair", () => {
  for (const { name, look, fit } of HEADS) {
    it(`when the ${name} stands bare-headed, then the hair stays off the face from under the chin's line to over the brows`, () => {
      const head = measureHead(fit);
      const height = head.top - head.chin;
      const band = hairOf(drawnRows(false, look).rows).filter((row) => row.at.y > head.chin + FACE_FROM * height && row.at.y < head.chin + FACE_TOP * height && Math.abs(row.at.x) < Math.min(FACE_OPEN, headAt(head, row.at.y)[0] - FACE_CLEAR));
      expect(band.length, "the hair crosses that band (behind the head)").toBeGreaterThan(0);
      const over = band.filter((row) => row.at.z > surfaceZ(fit, row.at.x, row.at.y) - FACE_CLEAR);
      expect(over.length, `${over.length} hair vertices over the face`).toBe(0);
    });
  }

  it("when the man stands bare-headed, then his hair stands full over his crown", () => {
    const head = measureHead(fits.man);
    const top = Math.max(...hairOf(drawnRows(false, MAN).rows).map((row) => row.at.y));
    expect(top, `it stands ${(top - head.top).toFixed(3)} m over his crown`).toBeGreaterThanOrEqual(head.top + CROWN_VOLUME);
  });

  it("when she stands, then her hair frames her face past her cheeks on both sides at eye height and ends on her shoulders", () => {
    const eyes = measureFace(fits.woman).eyes.own;
    const hair = hairOf(drawnRows(false, WOMAN).rows);
    const atEyes = hair.filter((row) => Math.abs(row.at.y - eyes) < EYE_BAND);
    expect(Math.max(...atEyes.map((row) => row.at.x)), `it reaches x = ${Math.max(...atEyes.map((row) => row.at.x)).toFixed(3)} m on her left`).toBeGreaterThanOrEqual(FRAME_X);
    expect(Math.min(...atEyes.map((row) => row.at.x)), `it reaches x = ${Math.min(...atEyes.map((row) => row.at.x)).toFixed(3)} m on her right`).toBeLessThanOrEqual(-FRAME_X);
    expect(Math.min(...hair.map((row) => row.at.y)), `it hangs to ${Math.min(...hair.map((row) => row.at.y)).toFixed(3)} m`).toBeGreaterThanOrEqual(HAIR_ENDS);
  });
});

/** Her loose hair, bare-headed: its shells, and them as triangles. */
const herShells = (): Shell[] => wearFor(BUILD.WOMAN, fits.woman).filter((shell) => shell.rings[0]![4] === ROLE.LOCKS && (shell.kinds & CAPPED) === 0);
function herHair(): Lofted {
  const hair: Lofted = { position: [], bones: [], roleKind: [], print: [], index: [], coarse: [] };
  for (const shell of herShells()) loft(shell, hair);
  return hair;
}

describe("given her long hair, seen from in front and from behind", () => {
  const { position, index } = herHair();
  const seen = (bearing: number): Uint8Array => viewOf(herSkins().near, { points: position, index }, bearing);
  const face = measureFace(fits.woman);

  // mutation: sed -i 's/line: 0.83, arc: 7,/line: 0.83, arc: 0,/' src/game/present/dummy-hair.ts
  it("when her hairline is followed over her forehead, then it is an arc: highest at her parting, over a centimetre lower toward either temple, with no step of 6 mm or more between points 4 mm apart", () => {
    const front = seen(VIEWS.front);
    const lineAt = (x: number): number => hairAt(front, x).find((y) => y > face.brows.own)!;
    const line = Array.from({ length: 21 }, (_, k) => lineAt(-0.036 + 0.004 * k));
    const steepest = Math.max(...line.slice(1).map((y, k) => Math.abs(y - line[k]!)));
    expect(lineAt(0.02) - lineAt(-0.036), "parting over her right temple (m)").toBeGreaterThan(0.01);
    expect(lineAt(0.02) - lineAt(0.06), "parting over her left temple (m)").toBeGreaterThan(0.01);
    expect(steepest, "the widest step (m)").toBeLessThan(0.0061);
  });

  // mutation: sed -i 's/  \[0.086, 0.1, 0.09, 0.096\],/  [0.086, 0.126, 0.09, 0.1],/' src/game/present/dummy-hair.ts
  it("when it is measured beside her eyes, then it falls close to her head: under 11.5 cm out from her middle, where a helmet stood 13", () => {
    const widest = Math.max(...Array.from({ length: position.length / 3 }, (_, v) => (Math.abs(position[v * 3 + 1]! - face.eyes.own) < EYE_BAND ? Math.abs(position[v * 3]!) : 0)));
    expect(widest, "how far out it stands (m)").toBeLessThan(0.115);
  });

  // mutation: sed -i 's/Math.sin(WAVES \* Math.acos(ahead) -/Math.sin(WAVES * angle -/' src/game/present/dummy-hair.ts
  it("when its left half is laid on its right behind her, then they are alike", () => {
    let uneven = 0;
    for (const { sides, rings } of herShells()) {
      // Side k's angle runs from her left through her front to her right and round behind: behind her, side k faces the one as far from the end.
      for (const ring of rings) for (let k = sides / 2; k < sides; k++) uneven = Math.max(uneven, Math.abs(ring[6]![k]! - ring[6]![(3 * sides) / 2 - 1 - k]!));
    }
    expect(uneven, "her left against her right (m)").toBeLessThan(0.0005);
  });

  // mutation: sed -i 's/^const END_JAG = 0.055;/const END_JAG = 0;/' src/game/present/dummy-hair.ts
  it("when its ends are seen from behind, then they are locks: on either side of her nape a gap ends 2 cm over the lock beside it", () => {
    const behind = seen(VIEWS.behind);
    for (const side of [1, -1]) {
      const [gap, lock] = [0.025, 0.045].map((x) => hairAt(behind, side * x)[0]!);
      expect(gap! - lock!, `at x ${side < 0 ? "under" : "over"} 0: the gap's end over the lock's (m)`).toBeGreaterThan(0.02);
    }
  });
});

/** Hair `HAIRLINE_PROUD` m or more proud of the skin is found at `HAIRLINE_ANGLES` directions round the head by slicing the drawn hair and the baked head every `HAIRLINE_STEP` m of height. */
const HAIRLINE_ANGLES = 180;
const HAIRLINE_STEP = 0.002;
const HAIRLINE_PROUD = 0.0005;
/** Between directions 2 degrees apart (3 mm of arc) the hairline may not step more than this (m): a staircase of whole rings steps 20 to 30 mm. */
const HAIRLINE_MAX_STEP = 0.016;
/** The men's hair ends at the nape this share of the head's height over the chin; under it is bare neck. */
const NAPE_LINE = 0.3;
/** The slices are read from about the head's middle (x, z). */
const SLICE_AT = [0, -0.01] as const;

describe("given a bare-headed man's hair and skin, sliced level", () => {
  /** The horizontal segments (x0, z0, x1, z1) where the triangles `corners` cross height `y`. */
  function slice(at: (vertex: number) => [number, number, number], corners: readonly number[], y: number): number[] {
    const out: number[] = [];
    for (let t = 0; t < corners.length; t += 3) {
      const p = [at(corners[t]!), at(corners[t + 1]!), at(corners[t + 2]!)];
      const ends: number[] = [];
      for (let e = 0; e < 3; e++) {
        const [a, b] = [p[e]!, p[(e + 1) % 3]!];
        if (a[1] < y === b[1] < y) continue;
        const f = (y - a[1]) / (b[1] - a[1]);
        ends.push(a[0] + f * (b[0] - a[0]), a[2] + f * (b[2] - a[2]));
      }
      if (ends.length === 4) out.push(...ends);
    }
    return out;
  }
  /** How far a ray from the head's middle at `angle` reaches into `segments`. */
  function reach(segments: readonly number[], angle: number): number {
    const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
    let far = 0;
    for (let s = 0; s < segments.length; s += 4) {
      const [ox, oz, ex, ez] = [segments[s]! - SLICE_AT[0], segments[s + 1]! - SLICE_AT[1], segments[s + 2]! - segments[s]!, segments[s + 3]! - segments[s + 1]!];
      const den = dx * ez - dz * ex;
      if (Math.abs(den) < 1e-12) continue;
      const [along, across] = [(ox * ez - oz * ex) / den, (ox * dz - oz * dx) / den];
      if (along > far && across >= 0 && across <= 1) far = along;
    }
    return far;
  }

  /** `look`'s hair and skin cut at each of `heights`, the skin from `floor` (m) up. */
  function cutsOf(look: DriverLook, floor: number, heights: readonly number[]): (readonly [hair: number[], skin: number[]])[] {
    const { mesh, rows } = drawnRows(false, look);
    const where = new Map(rows.map((row) => [row.index, row]));
    const at = (vertex: number): [number, number, number] => {
      const row = where.get(vertex)!;
      return [row.at.x, row.at.y, row.at.z];
    };
    const hairT: number[] = [];
    const skinT: number[] = [];
    const source = mesh.geometry.index!;
    for (let t = 0; t < source.count; t += 3) {
      const corners = [source.getX(t), source.getX(t + 1), source.getX(t + 2)];
      if (!corners.every((vertex) => where.has(vertex))) continue;
      if (corners.every((vertex) => where.get(vertex)!.wear && where.get(vertex)!.role === ROLE.HAIR)) hairT.push(...corners);
      else if (corners.every((vertex) => vertex < BODY_VERTICES && at(vertex)[1] > floor)) skinT.push(...corners);
    }
    return heights.map((y) => [slice(at, hairT, y), slice(at, skinT, y)] as const);
  }

  for (const { name, look, fit } of HEADS.filter((head) => head.name !== "woman")) {
    // mutation: sed -i 's/^  const lowest = head.chin + Math.min(...style.hairline) \* height;/  const lowest = head.chin + (Math.min(...style.hairline) - RISE) * height;/' src/game/present/dummy-hair.ts
    it(`when the ${name}'s neck is seen under his hairline, then no hair comes through its skin`, () => {
      const head = measureHead(fit);
      const heights: number[] = [];
      for (let y = head.chin + NAPE_LINE * (head.top - head.chin); y > head.chin; y -= HAIRLINE_STEP) heights.push(y);
      const cuts = cutsOf(look, head.chin - 0.05, heights);
      let out = -Infinity;
      for (const [hair, skin] of cuts) {
        for (let a = 0; a < HAIRLINE_ANGLES; a++) {
          const angle = (a * 2 * Math.PI) / HAIRLINE_ANGLES;
          expect(reach(skin, angle), "control: skin all round").toBeGreaterThan(0);
          out = Math.max(out, reach(hair, angle) - reach(skin, angle));
        }
      }
      expect(out, "how far hair stands out of the neck's skin (m)").toBeLessThan(0);
    });
  }

  it("when the hair meets the skin all round his head, then the line it makes steps no more than 16 mm between directions 2 degrees apart", () => {
    const head = measureHead(fits.man);
    const heights: number[] = [];
    for (let y = head.top; y > head.chin; y -= HAIRLINE_STEP) heights.push(y);
    const cuts = cutsOf(MAN, head.chin - 0.02, heights);
    const lowest: number[] = [];
    for (let a = 0; a < HAIRLINE_ANGLES; a++) {
      const angle = (a * 2 * Math.PI) / HAIRLINE_ANGLES;
      let low = NaN;
      for (let k = 0; k < heights.length; k++) {
        if (reach(cuts[k]![0], angle) > reach(cuts[k]![1], angle) + HAIRLINE_PROUD) low = heights[k]!;
        else if (!Number.isNaN(low) && heights[k]! < low - 0.02) break;
      }
      lowest.push(low);
    }
    expect(lowest.filter((height) => !Number.isNaN(height)).length, "directions with hair").toBeGreaterThan(HAIRLINE_ANGLES / 2);
    let widest = 0;
    for (let a = 0; a < HAIRLINE_ANGLES; a++) {
      const [here, next] = [lowest[a]!, lowest[(a + 1) % HAIRLINE_ANGLES]!];
      if (!Number.isNaN(here) && !Number.isNaN(next)) widest = Math.max(widest, Math.abs(here - next));
    }
    expect(widest, "the widest step of the hairline between neighbouring directions (m)").toBeLessThanOrEqual(HAIRLINE_MAX_STEP);
  });
});

/** Seen from six sides, the street body shows hair where the near body shows her skin, or skin where it shows hair, over at most this much in all (cm²). */
const STREET_WRONG_CM2 = 180;

describe("given her hair on the street body", () => {
  it("when her standing head is seen from six sides, then hair and skin stand where the near body has them, but for 180 cm² in all: eight evenly spaced sides, uneven about her face, show 338", () => {
    const hair = herHair();
    const skins = herSkins();
    let wrong = 0;
    for (const bearing of Object.values(VIEWS)) {
      const near = viewOf(skins.near, { points: hair.position, index: hair.index }, bearing);
      const { hairOnSkin, skinInHair } = viewsApart(near, viewOf(skins.street, { points: hair.position, index: hair.coarse }, bearing));
      expect(near.includes(1) && near.includes(2), `skin and hair both seen from ${bearing.toFixed(2)} rad`).toBe(true);
      wrong += hairOnSkin + skinInHair;
    }
    expect(wrong, "hair on her skin and skin in her hair, over six views (cm²)").toBeLessThanOrEqual(STREET_WRONG_CM2);
  });
});

describe("given a knitted cap", () => {
  // mutation: sed -i 's/drop: 0.034, slant: 0.08, wide: 0.07/drop: 0.034, slant: 0.08, wide: 0/' src/game/present/dummy-wear.ts
  it("when it is pulled on over each build's head, then its edge starts at the cap's rim, ends over the forehead clear of the eyes, and lies outside the skull there", () => {
    for (const { name, fit, kinds } of HEADS) {
      const [head, face] = [measureHead(fit), measureFace(fit)];
      const rim = head.chin + RIM_AT * (head.top - head.chin);
      expect(Math.abs(rim - KNIT_PULL.rim), `${name}: the rim's height (m)`).toBeLessThan(0.005);
      const crown = wearFor(kinds, fit).find((shell) => (shell.kinds & CAPPED) !== 0 && shell.print !== undefined)!;
      const edge = crown.rings[crown.rings.length - 1]!;
      const radii = edge[6]!;
      const [side, front] = [Math.max(...radii.filter((_, at) => at % (radii.length / 2) === 0)), Math.max(...radii)];
      const front0 = edge[3]! + front;
      const lowest = rim - (KNIT_PULL.drop - KNIT_PULL.slant * front0);
      const [halfWidth, halfDepth, middle] = headAt(head, rim - KNIT_PULL.drop);
      expect(lowest, `${name}: its front edge over the eyes`).toBeGreaterThan(face.eyes.own + 0.02);
      expect(side * (1 + KNIT_PULL.stretch), `${name}: half its width against the skull's`).toBeGreaterThan(halfWidth + 0.003);
      expect(front0 * (1 + KNIT_PULL.stretch), `${name}: its front against the skull's`).toBeGreaterThan(middle + halfDepth + 0.003);
    }
  });
});

describe("given her hair under a cap", () => {
  /** The vertices (x, y, z each) of `shell` lofted. */
  const lofted = (shell: Shell): number[] => {
    const out: Lofted = { position: [], bones: [], roleKind: [], print: [], index: [], coarse: [] };
    loft(shell, out);
    return out.position;
  };

  it("when her cap and hair are lofted, then no hair vertex between the cap's rim and its top stands outside the cap's crown", () => {
    const head = measureHead(fits.woman);
    const rim = head.chin + RIM_AT * (head.top - head.chin);
    const shells = wearFor(BUILD.WOMAN, fits.woman).filter((shell) => (shell.kinds & CAPPED) !== 0 && shell.bone === HEAD);
    const crown = shells.find((shell) => shell.print !== undefined)!;
    const hair = shells.find((shell) => shell.rings[0]![4] === ROLE.LOCKS)!;
    const crownAt = lofted(crown);
    const hairAt = lofted(hair);
    const heights = crown.rings.map((ring) => ring[0]);
    /** The crown's outline (x, z each side) at height y: its two nearest rings blended. */
    const outline = (y: number): [number, number][] => {
      let k = 0;
      while (k + 1 < heights.length - 1 && y < heights[k + 1]!) k++;
      const f = Math.min(1, Math.max(0, (heights[k]! - y) / (heights[k]! - heights[k + 1]!)));
      const corner = (ring: number, side: number, axis: number): number => crownAt[(ring * crown.sides + side) * 3 + axis]!;
      return Array.from({ length: crown.sides }, (_, s): [number, number] => [corner(k, s, 0) * (1 - f) + corner(k + 1, s, 0) * f, corner(k, s, 2) * (1 - f) + corner(k + 1, s, 2) * f]);
    };
    let judged = 0;
    let outside = 0;
    for (let v = 0; v < hairAt.length / 3; v++) {
      const y = hairAt[v * 3 + 1]!;
      if (y < rim + 0.002 || y > heights[0]! - 1e-4) continue;
      const polygon = outline(y);
      const [cx, cz] = [polygon.reduce((sum, p) => sum + p[0], 0) / polygon.length, polygon.reduce((sum, p) => sum + p[1], 0) / polygon.length];
      const [dx, dz] = [hairAt[v * 3]! - cx, hairAt[v * 3 + 2]! - cz];
      let edge = 0;
      for (let i = 0; i < polygon.length; i++) {
        const [a, b] = [polygon[i]!, polygon[(i + 1) % polygon.length]!];
        const [ex, ez] = [b[0] - a[0], b[1] - a[1]];
        const den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-12) continue;
        const [along, across] = [((a[0] - cx) * ez - (a[1] - cz) * ex) / den, ((a[0] - cx) * dz - (a[1] - cz) * dx) / den];
        if (along > 0 && across >= 0 && across <= 1) edge = Math.max(edge, along);
      }
      judged++;
      if (edge < 1) outside++;
    }
    expect(judged, "hair vertices between the rim and the crown's top").toBeGreaterThan(50);
    expect(outside, "of them outside the crown").toBe(0);
  });
});
