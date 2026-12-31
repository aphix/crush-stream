import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { hypot2 } from "../kernel/physics-core.js";
import type { CityMarker, MarkerKind } from "./city-markers.ts";
import { pickSensed, SENSES_MOST, SensesLayout } from "./senses-layout.ts";

/** A desktop's page (px), and a label on it at its own size. */
const PAGE = { width: 1920, height: 1080 } as const;
const LABEL = { width: 110, height: 52 } as const;
/** Labels have their first gap when they are this far (px) apart. */
const TOUCHING = 1;

type Thing = { x: number; z: number; first?: boolean; unwanted?: boolean };
type Label = { shown: boolean; left: number; top: number; right: number; bottom: number; size: number; beyond: number };

type Box = { left: number; top: number; right: number; bottom: number };

/** The labels of `things` for a player at the origin whose camera looks north from his head's height, with the HUD's own `hud` on the page. */
function labelsOf(things: readonly Thing[], hud: readonly Box[] = []): Label[] {
  const camera = new THREE.PerspectiveCamera(60, PAGE.width / PAGE.height, 0.1, 500);
  camera.position.set(0, 1.7, 0);
  camera.updateMatrixWorld();
  const clip = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const layout = new SensesLayout();
  for (const [at, { x, z, first, unwanted }] of things.entries()) {
    layout.wanted[at] = unwanted === true ? 0 : 1;
    layout.points.set([x, 4, z], at * 3);
    layout.boxes.set([LABEL.width, LABEL.height], at * 2);
    layout.away[at] = hypot2(x, z);
    layout.first[at] = first === true ? 1 : 0;
  }
  layout.keepOff(hud);
  layout.lay(clip.elements, things.length, PAGE.width, PAGE.height);
  return things.map((_, at) => {
    const [left, top, size] = [layout.left[at]!, layout.top[at]!, layout.size[at]!];
    return { shown: layout.shown[at] === 1, left, top, right: left + LABEL.width * size, bottom: top + LABEL.height * size, size, beyond: layout.beyond[at]! };
  });
}

/** How many pairs of the shown `labels` lie on each other. */
function overlaps(labels: readonly Label[]): number {
  const shown = labels.filter((label) => label.shown);
  return shown.reduce((sum, a, at) => sum + shown.slice(at + 1).filter((b) => a.left < b.right - TOUCHING && b.left < a.right - TOUCHING && a.top < b.bottom - TOUCHING && b.top < a.bottom - TOUCHING).length, 0);
}

describe("given what the senses show of a town with many places of a kind, for a player at the origin", () => {
  const marker = (id: string, kind: MarkerKind, away: number, open = true): CityMarker => ({ id, kind, name: id, x: away, z: 0, mapX: away, mapZ: 0, open, note: "" });
  const town = [
    marker("far stop", "busStop", 90),
    marker("near stop", "busStop", 20),
    marker("mid stop", "busStop", 50),
    marker("near cafe", "food", 10, false),
    marker("open pizza", "food", 70),
    marker("shut deli", "groceries", 80, false),
    marker("nearer shut store", "groceries", 40, false),
    marker("The Pit", "club", 60, false),
    marker("Police", "police", 120),
  ];
  /** The names of what the senses show a player `x` m east of the origin. */
  function sensed(x: number, selected: string | null): string {
    const wanted = new Uint8Array(town.length);
    pickSensed(town, x, 0, selected, wanted);
    return town.filter((_, at) => wanted[at] === 1).map(({ name }) => name).join(", ");
  }

  const testCases = [
    { it: "when he has picked nothing, then there is one of each kind: the nearest open one, the nearest shut one where all are shut, and a place that is the only one of its kind even while it is shut", selected: null, shown: "near stop, open pizza, nearer shut store, The Pit, Police" },
    { it: "when he has picked the farthest bus stop, then it is shown beside the nearest", selected: "far stop", shown: "far stop, near stop, open pizza, nearer shut store, The Pit, Police" },
  ];
  for (const testCase of testCases) it(testCase.it, () => expect(sensed(0, testCase.selected)).toBe(testCase.shown));

  it("when he has gone to the other end of town, then the bus stop there is the one shown", () => {
    expect(sensed(95, null)).toBe("far stop, open pizza, shut deli, The Pit, Police");
  });
});

describe("given a player who holds the senses and looks north", () => {
  it("when one shop is up the street and another twice as far, then each label stands over its own shop and the nearer one is the larger", () => {
    const [near, far] = labelsOf([{ x: -10, z: -60 }, { x: 30, z: -120 }]);
    expect([near!.shown, far!.shown], "both shown").toEqual([true, true]);
    expect((near!.left + near!.right) / 2, "the near one, left of the middle").toBeLessThan(PAGE.width / 2);
    expect((far!.left + far!.right) / 2, "the far one, right of it").toBeGreaterThan(PAGE.width / 2);
    expect(near!.size, "the near one is larger").toBeGreaterThan(far!.size);
    expect([near!.beyond, far!.beyond], "neither is at a side").toEqual([0, 0]);
  });

  it("when five shops stand one behind the other, then no label lies on another and the nearest keeps the place over its shop", () => {
    const row = [100, 60, 80, 120, 140].map((away) => ({ x: 0, z: -away }));
    const labels = labelsOf(row);
    expect(labels.filter(({ shown }) => shown), "shown").toHaveLength(row.length);
    expect(overlaps(labels), "on each other").toBe(0);
    expect(labels[1]!.top, "the nearest where it stands alone").toBeCloseTo(labelsOf([row[1]!])[0]!.top, 3);
  });

  it("when a place in front of another is passed over, then it is not shown and the other keeps the place it has alone", () => {
    const [passed, kept] = labelsOf([{ x: 0, z: -60, unwanted: true }, { x: 0, z: -80 }]);
    expect(passed!.shown, "the one passed over").toBe(false);
    expect(kept!.shown, "the other").toBe(true);
    expect(kept!.top, "where it stands alone").toBe(labelsOf([{ x: 0, z: -80 }])[0]!.top);
  });

  it("when the minimap lies where a shop's label would stand, then the label stands under the minimap; with a minimap elsewhere it does not move", () => {
    const shop = { x: 60, z: -80 };
    const [alone] = labelsOf([shop]);
    const minimap = { left: alone!.left - 40, top: 16, right: PAGE.width - 16, bottom: alone!.top + 30 };
    const [moved] = labelsOf([shop], [minimap]);
    expect(moved!.shown, "still shown").toBe(true);
    expect(moved!.top, "under the minimap").toBeGreaterThan(minimap.bottom);
    expect(labelsOf([shop], [{ left: 0, top: 0, right: 100, bottom: 100 }])[0]!.top, "a minimap elsewhere").toBe(alone!.top);
  });

  it("when a button on the screen leaves no room at his side, then the place behind him there is not shown rather than laid on the button", () => {
    const buttons = [{ left: PAGE.width - 200, top: 0, right: PAGE.width, bottom: PAGE.height }];
    const [right, left] = labelsOf([{ x: 40, z: 60 }, { x: -40, z: 60 }], buttons);
    expect([right!.shown, left!.shown]).toEqual([false, true]);
  });

  it("when a place is behind him, then its label is at the side he has to turn to, whole and on the page", () => {
    const [right, left] = labelsOf([{ x: 40, z: 60 }, { x: -40, z: 60 }]);
    expect([right!.beyond, left!.beyond], "the sides").toEqual([1, -1]);
    expect(PAGE.width - right!.right, "at the right side").toBeCloseTo(12, 3);
    expect(left!.left, "at the left side").toBeCloseTo(12, 3);
    expect(Math.min(right!.top, left!.top), "under the compass").toBeGreaterThan(80);
  });

  it("when there is far more than fits at one side, then what is shown lies apart and on the page, and what he picked is shown though it is the farthest", () => {
    const things = Array.from({ length: SENSES_MOST }, (_, at): Thing => ({ x: 20 + at, z: 50 + at }));
    things[SENSES_MOST - 1] = { x: 200, z: 150, first: true };
    const labels = labelsOf(things);
    expect(overlaps(labels), "on each other").toBe(0);
    expect(labels[SENSES_MOST - 1]!.shown, "the one he picked").toBe(true);
    expect(labels.filter(({ shown }) => shown).length, "others beside it").toBeGreaterThan(5);
    expect(labels.filter(({ shown, top, bottom }) => shown && (top < 0 || bottom > PAGE.height)), "off the page").toHaveLength(0);
  });
});
