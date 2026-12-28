import type * as THREE from "three";
import { describe, expect, it } from "vitest";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import { planInterior } from "../../world/openworld/interior-plan.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import type { Piece } from "../prefab-pieces.ts";
import { brick } from "./interior-brick.ts";
import { buildShell } from "./interior-build.ts";
import { buildDetail } from "./interior-fights.test-util.ts";
import { hiddenFaces, solidBoxes, withoutHidden } from "./interior-hidden.ts";

const PAINT = 0xcccccc;
const KINDS = ["rowhome", "coffee", "store", "office", "bar", "laundry", "barber", "pizza", "garage", "market"] as const;
/** A triangle faces down when its normal's y is under this. */
const DOWN = -0.9;
const FLOOR_M = 1e-4;
/** Triangles a plain box makes, and a room's furnishing is more than this many. */
const BOX_TRIANGLES = 12;
const FURNISHED_MIN = 100;

const lots = layOutLots();

/** A box of size (w, h, d) centred at (x, y, z). */
const box = (w: number, h: number, d: number, x: number, y: number, z: number): Piece => [brick(w, h, d, x, y, z), PAINT];

/** What `pieces` draw once the faces others cover are cut from them (`others`: boxes of a list under them). */
function cut(pieces: Piece[], others: Piece[] | null = null): Piece[] {
  return withoutHidden(pieces, hiddenFaces(pieces, solidBoxes(pieces), others === null ? null : solidBoxes(others)));
}

const trianglesOf = (piece: Piece): number => (piece[0].index === null ? piece[0].getAttribute("position").count : piece[0].index.count) / 3;

/** Whether every vertex of `geometry` is a corner of its own bounds: a box, whatever faces it still draws (a cylinder is not). */
function isBoxy(geometry: THREE.BufferGeometry): boolean {
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const position = geometry.getAttribute("position");
  const onBound = (value: number, low: number, high: number): boolean => Math.abs(value - low) < FLOOR_M || Math.abs(value - high) < FLOOR_M;
  for (let vertex = 0; vertex < position.count; vertex++) if (!(onBound(position.getX(vertex), min.x, max.x) && onBound(position.getY(vertex), min.y, max.y) && onBound(position.getZ(vertex), min.z, max.z))) return false;
  return true;
}

/** The positions `piece` draws, in order: its index's corners, or its vertices where it has no index. */
function drawnPositions(piece: Piece): number[] {
  const [geometry] = piece;
  const position = geometry.getAttribute("position");
  const corners = geometry.index === null ? position.count : geometry.index.count;
  const out: number[] = [];
  for (let corner = 0; corner < corners; corner++) {
    const vertex = geometry.index === null ? corner : geometry.index.getX(corner);
    out.push(position.getX(vertex), position.getY(vertex), position.getZ(vertex));
  }
  return out;
}

/** The triangles of the boxes among `pieces` that face down with all three corners at height `y`. */
function downAt(pieces: readonly Piece[], y: number): number {
  let found = 0;
  for (const [geometry] of pieces) {
    if (!isBoxy(geometry)) continue;
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    const corners = geometry.index === null ? position.count : geometry.index.count;
    for (let corner = 0; corner < corners; corner += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => (geometry.index === null ? corner + k : geometry.index.getX(corner + k)));
      if (normal.getY(a!) < DOWN && [a, b, c].every((vertex) => Math.abs(position.getY(vertex!) - y) < FLOOR_M)) found++;
    }
  }
  return found;
}

describe("given a small box standing on a larger one", () => {
  it("when what each shows is read, then the small box's underside is not drawn and its other five faces are, and the larger box keeps all six", () => {
    const shown = cut([box(2, 1, 2, 0, 0.5, 0), box(0.5, 0.5, 0.5, 0, 1.25, 0)]);
    expect(shown.length, "both boxes still draw").toBe(2);
    expect(trianglesOf(shown[0]!), "the larger box's triangles").toBe(BOX_TRIANGLES);
    expect(trianglesOf(shown[1]!), "the small box's triangles: five faces of two").toBe(BOX_TRIANGLES - 2);
    expect(downAt([shown[1]!], 1), "the small box's triangles facing down at its base").toBe(0);
    expect(downAt([box(0.5, 0.5, 0.5, 0, 1.25, 0)], 1), "control: a lone box has its underside").toBe(2);
  });
});

describe("given a box wholly inside another", () => {
  it("when what is drawn is read, then only the outer box draws, with every face", () => {
    const shown = cut([box(2, 2, 2, 0, 1, 0), box(0.5, 0.5, 0.5, 0, 1, 0)]);
    expect(shown.length, "pieces drawn").toBe(1);
    expect(trianglesOf(shown[0]!), "the outer box's triangles").toBe(BOX_TRIANGLES);
  });
});

describe("given two boxes of one size side by side with their tops at one height", () => {
  it("when what each shows is read, then each loses the face against the other and keeps its top", () => {
    const shown = cut([box(1, 1, 1, 0, 0.5, 0), box(1, 1, 1, 1, 0.5, 0)]);
    expect(shown.length, "both boxes still draw").toBe(2);
    for (const [at, piece] of shown.entries()) {
      expect(trianglesOf(piece), `box ${at}'s triangles: five faces of two`).toBe(BOX_TRIANGLES - 2);
      const tops = [...Array(trianglesOf(piece)).keys()].filter((t) => piece[0].getAttribute("normal").getY(piece[0].index!.getX(t * 3)) > 0.9).length;
      expect(tops, `box ${at}'s triangles facing up`).toBe(2);
    }
  });
});

describe("given a plate under two centimetres thick lying on a box, and a box a hair away from another", () => {
  it("when what each shows is read, then nothing is cut: a plate hides nothing under it and a gap is not contact", () => {
    const plated = cut([box(2, 1, 2, 0, 0.5, 0), box(1, 0.01, 1, 0, 1.005, 0)]);
    expect(plated.map(trianglesOf).join(), "triangles of the box and its plate").toBe(`${BOX_TRIANGLES},${BOX_TRIANGLES}`);
    const apart = cut([box(1, 1, 1, 0, 0.5, 0), box(1, 1, 1, 0, 1.505, 0)]);
    expect(apart.map(trianglesOf).join(), "triangles of two boxes 5 mm apart").toBe(`${BOX_TRIANGLES},${BOX_TRIANGLES}`);
  });
});

describe("given each kind of room built over three storeys", () => {
  for (const kind of KINDS) {
    const place = lots.places.slice(0, lots.backdropStart).find((candidate) => candidate.interior === kind)!;
    const standing = { ...place, x: 0, z: 0, yaw: 0 };
    const plan = planInterior({ ...standing, storeys: 3 });

    it(`when the ${kind}'s furnishing is read at the ground floor, then no box of it draws an underside there: what stands on the floor is hidden against it`, () => {
      const detail = buildDetail(plan).solid;
      expect(plan.furnishings.length, `${kind}: furnishings`).toBeGreaterThan(0);
      expect(detail.reduce((sum, piece) => sum + trianglesOf(piece), 0), `${kind}: triangles of the detail`).toBeGreaterThan(FURNISHED_MIN);
      expect(downAt(detail, plan.floors[0]!), `${kind}: box undersides at the floor`).toBe(0);
    });

    it(`when the ${kind} is built from its cached plan and from a fresh plan that finds its own hidden faces, then both draw the same positions, piece for piece`, () => {
      buildShell(plan);
      buildDetail(plan);
      const fresh = planInterior({ ...standing, storeys: 3 });
      for (const [what, cached, own] of [
        ["shell", buildShell(plan).solid, buildShell(fresh).solid],
        ["detail", buildDetail(plan).solid, buildDetail(fresh).solid],
      ] as const) {
        expect(cached.length, `${kind} ${what}: pieces`).toBe(own.length);
        expect(cached.length, `${kind} ${what}: pieces drawn`).toBeGreaterThan(0);
        for (const [at, piece] of cached.entries()) expect(firstMismatch(drawnPositions(piece), drawnPositions(own[at]!), 0), `${kind} ${what} piece ${at}: positions drawn, cached against fresh`).toBeUndefined();
      }
    });
  }
});
