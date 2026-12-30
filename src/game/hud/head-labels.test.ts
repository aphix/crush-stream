import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { headHeight, HEADS_SHOWN, headWidth, layHeads } from "./head-labels.ts";

/** An upright phone's page (px). */
const PHONE = { width: 390, height: 844 } as const;
const BOX = { width: headWidth(PHONE.width), height: headHeight(PHONE.width) };
/** Heads of a knot of people 8 to 10 m ahead, nearest first, x, y, z (m): their labels would all cover each other. */
const KNOT = Float32Array.of(0, 1.9, -8, 0.3, 1.9, -8.5, -0.3, 1.9, -9, 0.1, 1.9, -9.5, 0.2, 1.9, -10);

/** Left and top of each head's label for an eye at head height looking along -z. */
function place(points: Float32Array): { left: number; top: number }[] {
  const camera = new THREE.PerspectiveCamera(60, PHONE.width / PHONE.height, 0.1, 500);
  camera.position.set(0, 1.7, 0);
  camera.updateMatrixWorld();
  const clip = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const count = points.length / 3;
  const out = new Float32Array(HEADS_SHOWN * 2);
  layHeads(clip.elements, points, count, PHONE.width, PHONE.height, out);
  return Array.from({ length: count }, (_, at) => ({ left: out[at * 2]!, top: out[at * 2 + 1]! }));
}

/** A desktop's page (px). */
const DESKTOP = { width: 1920, height: 1080 } as const;

const isOnPage = ({ left, top }: { left: number; top: number }): boolean => left >= 0 && top >= 0 && left + BOX.width <= PHONE.width && top + BOX.height <= PHONE.height;

describe("given a label's box on a phone and on a desktop", () => {
  // mutation: sed -i 's/^  return Math.max(HEAD_BOX.narrow, .*;/  return HEAD_BOX.narrow;/' src/game/hud/head-labels.ts
  it("when it is measured, then two fit side by side on the upright phone, and the desktop's holds the whole of a long place's name at 7 px a letter", () => {
    expect(2 * headWidth(PHONE.width), "two on the phone (px)").toBeLessThanOrEqual(PHONE.width);
    expect(headWidth(DESKTOP.width), "one on the desktop (px)").toBeGreaterThanOrEqual(7 * "walking, on the way to Daily Grind Coffee".length - 8);
  });
});

describe("given labels over people's heads on an upright phone", () => {
  // mutation: sed -i 's/^      top = out\[other \* 2 + 1\]! - box - GAP;/      break;/' src/game/hud/head-labels.ts
  it("when five people stand in a knot, then all five labels are on the page, none covers another, and the nearest one's is lowest", () => {
    const labels = place(KNOT);
    expect(labels.filter(isOnPage).length, "labels on the page").toBe(HEADS_SHOWN);
    const covering = labels.flatMap((label, at) => labels.slice(at + 1).filter((other) => Math.abs(other.left - label.left) < BOX.width && Math.abs(other.top - label.top) < BOX.height));
    expect(covering.length, "pairs that cover each other").toBe(0);
    expect(labels[0]!.top, "the nearest keeps its place").toBe(Math.max(...labels.map((label) => label.top)));
  });

  it("when somebody is behind the eye or is not to be drawn, then her label is off the page and the one ahead's is on it", () => {
    const [ahead, behind, hidden] = place(Float32Array.of(0, 1.9, -8, 0, 1.9, 8, 0, NaN, -8));
    expect(isOnPage(ahead!), "ahead").toBe(true);
    expect(isOnPage(behind!), "behind the eye").toBe(false);
    expect(isOnPage(hidden!), "not to be drawn").toBe(false);
  });
});
