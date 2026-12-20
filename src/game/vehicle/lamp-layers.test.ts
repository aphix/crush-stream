import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { type BodyStyle, CAR_STYLES } from "./car-variants.ts";
import { PART_KIND } from "./part-geometry.ts";
import { drawnPart } from "./part-variants.ts";

type Shapes = NonNullable<BodyStyle["lamps"]["shapes"]>;

/** A fascia's rows far above any bumper lamp: a style given it as its band lifts none of its lamps. */
const BAND_ABOVE_LAMPS = [0.9, 0.95] as const;

const hatchback = CAR_STYLES.hatchback;
const wagon = CAR_STYLES.wagon;

/** The hatchback with its rear lamp drawn with `bezel`, and its rear band's rows as `band` (default its own). */
function hatchbackRear(bezel: boolean, band: readonly [number, number] = hatchback.bumpers.rear.band!): BodyStyle {
  const rear = hatchback.lamps.shapes!.rear!;
  return {
    ...hatchback,
    bumpers: { ...hatchback.bumpers, rear: { ...hatchback.bumpers.rear, band } },
    lamps: { ...hatchback.lamps, shapes: { ...hatchback.lamps.shapes, rear: bezel ? { ...rear, bezel: "black" } : rear } },
  };
}

/** The farthest back (z, m) the style's rear bumper lamps reach: the tail trim of a plateless bumper is its lamps alone. */
function rearmost(style: BodyStyle): number {
  const position = drawnPart(PART_KIND.tailTrim, style).geometry.getAttribute("position") as THREE.BufferAttribute;
  return new THREE.Box3().setFromBufferAttribute(position).min.z;
}

describe("given the hatchback's rear lamps, which lie wholly over its band's rows", () => {
  it("when the lamp is drawn, then it stands the band inlay's height further out than the same lamp over bare fascia", () => {
    const lifted = rearmost(hatchback);
    const bare = rearmost(hatchbackRear(false, BAND_ABOVE_LAMPS));
    expect(bare - lifted, "how much farther back the lamp over the band reaches (m)").toBeGreaterThan(0.001);
  });

  it("when the lamp is drawn with a bezel whose 8 mm lip reaches past the band's top row, then it is not lifted: its lip would hang over bare fascia", () => {
    const withBand = rearmost(hatchbackRear(true));
    const withoutBand = rearmost(hatchbackRear(true, BAND_ABOVE_LAMPS));
    expect(withBand, "the bezelled lamp's rearmost z with and without a band under it (m)").toBeCloseTo(withoutBand, 6);
  });
});

/** The wagon's front lamp shape with `cells` given it, so its strips stand over a cell. */
function wagonFront(cells: NonNullable<Shapes["front"]>["cells"]): BodyStyle {
  const front = wagon.lamps.shapes!.front!;
  return { ...wagon, lamps: { ...wagon.lamps, shapes: { ...wagon.lamps.shapes, front: cells ? { ...front, cells } : front } } };
}

/** The farthest forward (z, m) of the vertices the front fittings of `style` have and those of `other` have not: what its lamp's strips add. */
function onlyHere(style: BodyStyle, other: BodyStyle): number {
  const key = (p: THREE.BufferAttribute, i: number): string => `${Math.round(p.getX(i) * 1e6)},${Math.round(p.getY(i) * 1e6)},${Math.round(p.getZ(i) * 1e6)}`;
  const mine = drawnPart(PART_KIND.grille, style).geometry.getAttribute("position") as THREE.BufferAttribute;
  const theirs = drawnPart(PART_KIND.grille, other).geometry.getAttribute("position") as THREE.BufferAttribute;
  const known = new Set<string>();
  for (let i = 0; i < theirs.count; i++) known.add(key(theirs, i));
  let far = -Infinity;
  for (let i = 0; i < mine.count; i++) if (!known.has(key(mine, i))) far = Math.max(far, mine.getZ(i));
  return far;
}

describe("given the wagon's front lamp, whose splitter strips run along bare fascia", () => {
  it("when the same lamp is given a cell, then its strips stand a cell's step (2.5 mm) further out than with none: a lamp with no cell under its strips does not float them an inlay's height", () => {
    const cell: NonNullable<Shapes["front"]>["cells"] = [{ loop: { points: [[0.64, 0.42], [0.7, 0.42], [0.7, 0.5], [0.64, 0.5]] }, tone: "dark" }];
    const over = wagonFront(cell);
    const bare = wagonFront(undefined);
    // With strips at one height either way the two lamps share every strip vertex and there is nothing to compare: that is the defect, not a pass.
    const bareStrips = onlyHere(bare, over);
    expect(Number.isFinite(bareStrips), "the bare lamp's strips stand elsewhere than the celled lamp's").toBe(true);
    expect(onlyHere(over, bare) - bareStrips, "how much farther forward the strips reach over a cell (m)").toBeGreaterThan(0.001);
  });
});
