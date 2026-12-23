import * as THREE from "three";
import { type Triangles, trianglesOf } from "../kernel/surface-faces.test-util.ts";
import { comesThrough, type Drawn, drawnIn, insideOf, type Shown, shownIn, type ThroughRule, type View, viewOver } from "../kernel/surface-view.test-util.ts";

/** A lamp's layers by the number its vertices carry (`userData.lampLayers`): 0 is no lamp. */
export const LAMP_LAYERS = ["none", "lens", "cell", "inlay", "bezel", "foot"] as const;
const [LENS, CELL, INLAY, BEZEL, FOOT] = [1, 2, 3, 4, 5] as const;
/** The panels a lamp lies on. */
export const LAMP_SKINS: ReadonlySet<string> = new Set(["body", "hood", "trunk", "bumper0", "bumper1"]);

/** The grid's step (m), and what is kept of it round a lamp. */
const GRAIN = 0.0015;
const MARGIN = 0.012;
/** What stands over 3 cm before a lamp is another part of the car seen past; under 0.1 mm it is level with it; seen edge-on (the cosine), the skin beside a flush lamp rightly hides it; over 5 mm off to the side it is a panel's step. */
const LAMP_RULE: ThroughRule = { least: 0.0001, most: 0.03, inside: 2, facing: 0.35, beside: 0.005 };
/** A lens further (m) off the skin under it floats; read where it faces the eye at least this squarely. */
const FLOAT = 0.008;
const FLOAT_FACING = 0.8;
/** The views: turns (degrees) from straight behind or ahead round to the lamp's own side, at each lift above level. */
const TURNS = [-25, 0, 25, 50, 75, 90];
const LIFTS = [-10, 10, 35];

/** A drawn piece of a car in the car's frame; `lamp`: what the lamp batch draws it as ("head r", "marker"). */
export interface Piece {
  piece: string;
  geometry: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
  lamp?: string;
}

/** One lamp in place: each layer's triangles and the skin's normals under their corners. `face`: where a boxed lamp looks. */
export interface LampUnit {
  name: string;
  end: "front" | "rear";
  side: 1 | -1;
  face: THREE.Vector3 | null;
  layers: number[][];
  normals: number[][];
}

const SKIN_FAULTS = ["skinOverLens", "skinOverCell", "skinOverInlay", "skinOverBezel"] as const;
const OWN_FAULTS = ["lensOverCell", "underOverInlay", "lensOverBezel", "hole"] as const;
const LENS_FAULTS = ["floats"] as const;
export type Fault = (typeof SKIN_FAULTS)[number] | (typeof OWN_FAULTS)[number] | (typeof LENS_FAULTS)[number];
/** What is wrong with a lamp: the skin it lies on shows through it, its own lower layers or a hole do, or its lens stands off the skin. */
export const LAMP_FAULTS = { skin: SKIN_FAULTS, own: OWN_FAULTS, lens: LENS_FAULTS } as const;

export interface LampReading {
  name: string;
  faults: Record<Fault, Shown & { toEye: THREE.Vector3 }>;
}

/** The layer of each triangle of `piece`: its vertices' own, or the lens for a boxed lamp (a marker, a high brake lamp) that names none. */
function layersOf({ geometry, lamp }: Piece): number[] {
  const { index } = geometry;
  const corners = index ? index.count : geometry.getAttribute("position").count;
  const own = geometry.userData.lampLayers as ArrayLike<number> | undefined;
  return Array.from({ length: corners / 3 }, (_, t) => (own ? own[index ? index.getX(t * 3) : t * 3]! : lamp ? LENS : 0));
}

/** The triangles of panel `piece` without the lamps drawn in its mesh (a bumper's). */
export function panelTriangles({ geometry, matrix }: Piece): number[] {
  const own = geometry.userData.lampLayers as ArrayLike<number> | undefined;
  return trianglesOf(geometry, matrix, own ? (v) => own[v] === 0 : null);
}

/** The skin's normal under every corner, which a lamp's vertices carry as their own. */
function normalsOf({ geometry, matrix }: Piece): number[] {
  const bare = new THREE.BufferGeometry().setAttribute("position", geometry.getAttribute("normal")).setIndex(geometry.index);
  return trianglesOf(bare, matrix.clone().setPosition(0, 0, 0));
}

/** A triangle's `corners` and `normals` (9 numbers each), cut at the car's middle where it lies across it: a lamp that runs across a bumper is read a half at a time. */
function halvesOf(corners: number[], normals: number[]): [side: 1 | -1, corners: number[], normals: number[]][] {
  const x = [corners[0]!, corners[3]!, corners[6]!];
  if (Math.min(...x) >= 0 || Math.max(...x) <= 0) return [[x[0]! + x[1]! + x[2]! >= 0 ? 1 : -1, corners, normals]];
  const right = x.map((value) => value > 0);
  const a = [0, 1, 2].find((k) => right[k] !== right[(k + 1) % 3] && right[k] !== right[(k + 2) % 3])!;
  const [b, c] = [(a + 1) % 3, (a + 2) % 3];
  const cut = (list: number[], to: number): number[] => [0, 1, 2].map((k) => list[a * 3 + k]! + (x[a]! / (x[a]! - x[to]!)) * (list[to * 3 + k]! - list[a * 3 + k]!));
  const parts = (list: number[]): number[][] => {
    const [pa, pb, pc] = [a, b, c].map((k) => list.slice(k * 3, k * 3 + 3)) as [number[], number[], number[]];
    const [ab, ac] = [cut(list, b), cut(list, c)];
    return [[...pa, ...ab, ...ac], [...ab, ...pb, ...pc], [...ab, ...pc, ...ac]];
  };
  const cutNormals = parts(normals);
  return parts(corners).map((part, k) => [(k === 0) === right[a] ? 1 : -1, part, cutNormals[k]!]);
}

/** The lamps of a car's `pieces`, in place. A fitting that carries both sides' lamps is two. */
export function lampUnits(pieces: readonly Piece[]): LampUnit[] {
  const units = new Map<string, LampUnit>();
  for (const piece of pieces) {
    const boxed = piece.geometry.userData.lampLayers === undefined;
    if (piece.lamp === undefined && boxed) continue;
    const [triangles, normals] = [trianglesOf(piece.geometry, piece.matrix), normalsOf(piece)];
    const face = boxed ? new THREE.Vector3().setFromMatrixColumn(piece.matrix, 2).normalize() : null;
    for (const [t, layer] of layersOf(piece).entries()) {
      if (layer === 0) continue;
      const corners = triangles.slice(t * 9, t * 9 + 9);
      const end = corners[2]! >= 0 ? "front" : "rear";
      for (const [side, part, partNormals] of halvesOf(corners, normals.slice(t * 9, t * 9 + 9))) {
        const name = `${end} ${piece.lamp?.split(" ")[0] ?? "bumper"} ${side > 0 ? "r" : "l"}`;
        const unit = units.get(name) ?? { name, end, side, face, layers: LAMP_LAYERS.map(() => []), normals: LAMP_LAYERS.map(() => []) };
        units.set(name, unit);
        unit.layers[layer]!.push(...part);
        unit.normals[layer]!.push(...partNormals);
      }
    }
  }
  return [...units.values()];
}

/** The lamps' triangles of `pieces` by end and layer, both sides together. */
export function lampTriangles(pieces: readonly Piece[]): { end: string; layer: number; triangles: number[] }[] {
  const units = lampUnits(pieces);
  return ["front", "rear"].flatMap((end) => [LENS, CELL, INLAY, BEZEL, FOOT].map((layer) => ({ end, layer, triangles: units.filter((unit) => unit.end === end).flatMap((unit) => unit.layers[layer]!) })));
}

/** The triangles of `skins` whose bounds meet `box`. */
function skinNear(skins: readonly Triangles[], box: THREE.Box3): number[] {
  const near: number[] = [];
  const [low, high] = [box.min.toArray(), box.max.toArray()];
  for (const triangles of skins) {
    for (let at = 0; at < triangles.length; at += 9) {
      const meets = [0, 1, 2].every((axis) => {
        const [a, b, c] = [triangles[at + axis]!, triangles[at + 3 + axis]!, triangles[at + 6 + axis]!];
        return Math.max(a, b, c) >= low[axis]! && Math.min(a, b, c) <= high[axis]!;
      });
      if (meets) for (let k = at; k < at + 9; k++) near.push(triangles[k]!);
    }
  }
  return near;
}

/** The fan of eyes on a lamp at `end` of side `side`. */
function eyesOn({ end, side }: LampUnit): THREE.Vector3[] {
  const back = end === "front" ? 1 : -1;
  return LIFTS.flatMap((lift) =>
    TURNS.map((turn) => {
      const [t, l] = [THREE.MathUtils.degToRad(turn), THREE.MathUtils.degToRad(lift)];
      return new THREE.Vector3(side * Math.sin(t) * Math.cos(l), Math.sin(l), back * Math.cos(t) * Math.cos(l));
    }),
  );
}

/** Points of the grid that `drawn` wholly rings: holes in it. */
function holesIn({ depth }: Drawn, { width, height }: View): Uint8Array {
  const state = Uint8Array.from(depth, (z) => (z > -Infinity ? 1 : 0));
  const queue = new Int32Array(state.length);
  state[0] = 2;
  let left = 1;
  const reach = (next: number): void => {
    if (state[next] !== 0) return;
    state[next] = 2;
    queue[left++] = next;
  };
  while (left > 0) {
    const point = queue[--left]!;
    const x = point % width;
    if (x > 0) reach(point - 1);
    if (x < width - 1) reach(point + 1);
    if (point >= width) reach(point - width);
    if (point < width * (height - 1)) reach(point + width);
  }
  return state.map((one) => (one === 0 ? 1 : 0));
}

/** `depth` with every point raised to the nearest surface within `LAMP_RULE.beside` of it: at a panel's step a lens lies on the step's edge, not on the skin past it. */
function besideOf(depth: Float64Array, { width, height }: View): Float64Array {
  const reach = Math.floor(LAMP_RULE.beside / GRAIN);
  const along = (from: Float64Array, step: number, count: number, stride: number, lines: number): Float64Array => {
    const out = new Float64Array(from.length);
    for (let line = 0; line < lines; line++) {
      for (let i = 0; i < count; i++) {
        let most = -Infinity;
        for (let k = Math.max(0, i - reach); k <= Math.min(count - 1, i + reach); k++) most = Math.max(most, from[line * stride + k * step]!);
        out[line * stride + i * step] = most;
      }
    }
    return out;
  };
  return along(along(depth, 1, width, width, height), width, height, 1, width);
}

/** Whether a fault shows at a pixel, and how far (m) what shows stands before what it hides, or the lens off the skin. */
interface FaultAt {
  shows: (pixel: number) => boolean;
  by: (pixel: number) => number;
}

/** What one eye sees of a lamp and the skin round it: how near it the nearest of them stands at a pixel, and each fault there. */
interface Seen {
  view: View;
  depthAt: (pixel: number) => number;
  faults: Record<Fault, FaultAt>;
}

function seenFrom(unit: LampUnit, all: number[], skin: number[], toEye: THREE.Vector3): Seen {
  const view = viewOver(all, toEye, GRAIN, MARGIN);
  const layers = unit.layers.map((triangles, layer) => drawnIn(triangles, view, true, unit.normals[layer]!));
  const [lens, cell, inlay, bezel] = [layers[LENS]!, layers[CELL]!, layers[INLAY]!, layers[BEZEL]!];
  const panels = drawnIn(skin, view, false);
  const [inLens, inCell] = [insideOf(lens, view, LAMP_RULE.inside), insideOf(cell, view, LAMP_RULE.inside)];
  const holes = holesIn(drawnIn(all, view, false), view);
  const beside = besideOf(panels.depth, view);
  const hides = (over: Drawn, under: Drawn, inside: Uint8Array | null = null): FaultAt => ({
    shows: (pixel) => (inside === null || inside[pixel] === 1) && comesThrough(under, over, pixel, LAMP_RULE),
    by: (pixel) => over.depth[pixel]! - under.depth[pixel]!,
  });
  const [lensOver, cellOver] = [hides(lens, inlay), hides(cell, inlay)];
  const offSkin = (pixel: number): number => (lens.depth[pixel]! - beside[pixel]!) * lens.facing[pixel]!;
  return {
    view,
    depthAt: (pixel) => layers.reduce((most, { depth }) => Math.max(most, depth[pixel]!), panels.depth[pixel]!),
    faults: {
      skinOverLens: hides(panels, lens, inLens),
      skinOverCell: hides(panels, cell, inCell),
      skinOverInlay: hides(panels, inlay),
      skinOverBezel: hides(panels, bezel),
      lensOverCell: hides(lens, cell, inCell),
      underOverInlay: { shows: (pixel) => lensOver.shows(pixel) || cellOver.shows(pixel), by: (pixel) => Math.max(lensOver.by(pixel), cellOver.by(pixel)) },
      lensOverBezel: hides(lens, bezel),
      hole: { shows: (pixel) => holes[pixel] === 1 && panels.facing[pixel]! >= LAMP_RULE.facing, by: () => 0 },
      floats: { shows: (pixel) => unit.face === null && inLens[pixel] === 1 && lens.facing[pixel]! >= FLOAT_FACING && offSkin(pixel) > FLOAT, by: offSkin },
    },
  };
}

/** `unit` as it is read: a boxed lamp by its face alone, its sides standing in the skin by design. */
function readable(unit: LampUnit): LampUnit {
  const { face } = unit;
  if (face === null) return unit;
  const kept = unit.normals.map((normals) => Array.from({ length: normals.length / 9 }, (_, t) => t).filter((t) => new THREE.Vector3().fromArray(normals, t * 9).normalize().dot(face) > 0.9));
  const only = (lists: number[][]): number[][] => lists.map((list, layer) => kept[layer]!.flatMap((t) => list.slice(t * 9, t * 9 + 9)));
  return { ...unit, layers: only(unit.layers), normals: only(unit.normals) };
}

/** Each lamp of a car's `pieces` over the panels among them (or `skins`), with every fault's worst view. */
export function lampFaults(pieces: readonly Piece[], skins: readonly Triangles[] = pieces.filter(({ piece }) => LAMP_SKINS.has(piece)).map(panelTriangles)): LampReading[] {
  return lampUnits(pieces).map(readable).map((unit) => {
    const all = unit.layers.flat();
    const skin = skinNear(skins, new THREE.Box3().setFromArray(all).expandByScalar(2 * LAMP_RULE.most));
    const worst: Partial<LampReading["faults"]> = {};
    for (const toEye of eyesOn(unit)) {
      const { view, depthAt, faults } = seenFrom(unit, all, skin, toEye);
      for (const fault of [...SKIN_FAULTS, ...OWN_FAULTS, ...LENS_FAULTS]) {
        const shown = shownIn(view, depthAt, faults[fault].shows, null, faults[fault].by);
        const known = worst[fault];
        if (known === undefined || shown.cm2 > known.cm2) worst[fault] = { ...shown, toEye };
      }
    }
    return { name: unit.name, faults: worst as LampReading["faults"] };
  });
}
