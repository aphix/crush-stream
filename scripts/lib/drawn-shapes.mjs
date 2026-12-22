/** The drawn shapes of the cars and the people, built in node with no GL: what the mesh censuses count and `showcase-export.mjs` writes. */
import * as THREE from "three";
import { BODY_VERTICES } from "../../src/game/present/dummy-bodies.ts";
import { COP_LOOK, GUARD_LOOK, VIP_LOOK, dressRow } from "../../src/game/present/dummy-dress.ts";
import { BUILD, CUTS_AT, FLAGS_AT, isDrawn, KINDS_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, ROW_TEXELS, ROLE, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE } from "../../src/game/present/dummy-rig.ts";
import { OUTFIT } from "../../src/game/present/driver-look.ts";
import { DeformableCar } from "../../src/game/vehicle/car.ts";
import { LampBatch } from "../../src/game/vehicle/lamp-lights.ts";
import { PART_KIND, PartSeat } from "../../src/game/vehicle/part-geometry.ts";
import { assignClass, STYLE_CLASS } from "../../src/game/vehicle/vehicle-classes.ts";
import { WheelBatch } from "../../src/game/vehicle/wheel-batch.ts";

/** `geometry`'s triangles under `matrix` (9 numbers each), a mirrored matrix's winding turned back. */
export function trianglesOf(geometry, matrix) {
  const position = geometry.getAttribute("position");
  const index = geometry.index;
  const corners = index ? index.count : position.count;
  const order = matrix.determinant() < 0 ? [0, 2, 1] : [0, 1, 2];
  const out = new Float64Array(corners * 3);
  const v = new THREE.Vector3();
  for (let t = 0; t + 2 < corners; t += 3) {
    for (let c = 0; c < 3; c++) {
      const at = t + order[c];
      v.fromBufferAttribute(position, index ? index.getX(at) : at).applyMatrix4(matrix).toArray(out, (t + c) * 3);
    }
  }
  return out;
}

/** The engine's wheel and lamp batches, one pair for every car this process builds (the lamp batch builds the whole fleet's variants once). */
let seatBatches = null;
const NO_SHADOW_PASS = { shadowMap: { render() {} } };

/** Whether `seat` is drawn: on the camera's layer and visible up its parent chain, as the lamp batch asks. */
function seatShown(seat) {
  if (!seat.layers.isEnabled(0)) return false;
  for (let up = seat; up; up = up.parent) if (!up.visible) return false;
  return true;
}

/** What each unit the lamp batch draws for `car` is, in its draw's order: "head r", "boot l", "marker", "brake". */
function lampNames(car) {
  const sided = (kind, side) => `${kind} ${side > 0 ? "r" : "l"}`;
  return [
    ...car.lamps.filter((lamp) => seatShown(lamp.seat)).map((lamp) => sided(lamp.kind, lamp.side)),
    ...car.lampFittings.filter((fitting) => seatShown(fitting.seat)).map((fitting) => (fitting.share?.lamp ? sided(fitting.kind, fitting.share.lamp.side) : fitting.kind)),
  ];
}

/** The wheels and lamp units the engine's batches draw for `car`, as pieces in the car's frame: the batches' own seat matrices, never placed by hand. */
function seatedPieces(car, inverse) {
  seatBatches ??= { wheels: new WheelBatch(8, () => false), lamps: new LampBatch(16) };
  const { wheels, lamps } = seatBatches;
  wheels.sync([car], NO_SHADOW_PASS);
  lamps.sync([car]);
  const pieces = [];
  const matrix = new THREE.Matrix4();
  // The last wheel mesh is the shadow prism, drawn to the shadow pass alone.
  for (const mesh of wheels.meshes.slice(0, -1)) {
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      pieces.push({ piece: `wheel ${pieces.length + 1}`, geometry: mesh.geometry, matrix: new THREE.Matrix4().multiplyMatrices(inverse, matrix), seated: true });
    }
  }
  const names = lampNames(car);
  if (names.length !== lamps.draw.count) throw new Error(`${car.style.id}: ${names.length} lamps are shown, the batch draws ${lamps.draw.count}`);
  for (let i = 0; i < lamps.draw.count; i++) {
    pieces.push({ piece: `lamp unit ${i + 1}`, lamp: names[i], geometry: lamps.draw.variants[lamps.draw.variantAt(i)], matrix: new THREE.Matrix4().multiplyMatrices(inverse, lamps.draw.matrixAt(i, new THREE.Matrix4())), seated: true });
  }
  return pieces;
}

/**
 * One style's car, as built or in a showcase pose (`open`, `stripped`): every visible mesh and part seat under its group as { piece, geometry, matrix }, in the car's frame.
 * `dent`: what is done to the car before it is read. `seated`: also the wheels and lamp units the engine's batches draw for it (`seated: true` on each piece), where the player sees them.
 */
export function carPieces(id, pose = null, seated = false, dent = null) {
  const car = new DeformableCar({ name: "census", body: 0xffffff, accent: 0x444444 }, new THREE.Scene(), null, id);
  assignClass(car, STYLE_CLASS[id]);
  if (pose !== null) car.showPose(pose);
  dent?.(car);
  car.flushDeferredSkin();
  car.updateSkin();
  car.group.updateMatrixWorld(true);
  const look = car.lookMeshes();
  const names = new Map([[look.body, "body"], [look.hood, "hood"], [look.trunk, "trunk"]]);
  for (const [i, door] of look.doors.entries()) names.set(door, `door${i}`);
  for (const [i, bumper] of look.bumpers.entries()) names.set(bumper, `bumper${i}`);
  for (const pane of car.glassPanes) names.set(pane.mesh, `glass ${pane.name}`);
  const kinds = Object.fromEntries(Object.entries(PART_KIND).map(([name, kind]) => [kind, name]));
  const inverse = car.group.matrixWorld.clone().invert();
  const seen = new Map();
  const pieces = [];
  car.group.traverse((o) => {
    const geometry = o instanceof PartSeat ? (o.showIf === null || o.showIf() ? o.drawn : null) : o instanceof THREE.Mesh ? o.geometry : null;
    if (geometry === null) return;
    for (let up = o; up; up = up.parent) if (up.name === "deform-rig" || !up.visible) return;
    const base = names.get(o) ?? (o instanceof PartSeat ? `part ${kinds[o.kind]}` : "trim");
    const nth = (seen.get(base) ?? 0) + 1;
    seen.set(base, nth);
    pieces.push({ piece: nth > 1 ? `${base} ${nth}` : base, geometry, matrix: new THREE.Matrix4().multiplyMatrices(inverse, o.matrixWorld) });
  });
  if (seated) pieces.push(...seatedPieces(car, inverse));
  return pieces;
}

const TEE = { woman: false, shirt: 0xc0392b, pants: 0x333840, hair: 0x3a2618, hat: null, mustache: false };
/** A look for each thing the dummy wears. */
export const LOOKS = [
  { name: "man tee", cop: false, look: TEE },
  { name: "man tee cap+tache", cop: false, look: { ...TEE, hat: 0x224488, mustache: true, shades: true } },
  { name: "man long sleeve", cop: false, look: { ...TEE, outfit: OUTFIT.LONG_SLEEVE } },
  { name: "woman top", cop: false, look: { ...TEE, woman: true } },
  { name: "woman top cap", cop: false, look: { ...TEE, woman: true, hat: 0x224488 } },
  { name: "man suit", cop: false, look: { ...TEE, outfit: OUTFIT.SUIT } },
  { name: "portly suit", cop: false, look: VIP_LOOK },
  { name: "cop", cop: true, look: COP_LOOK },
  { name: "guard", cop: false, look: GUARD_LOOK },
];

/** The dress row a slot wearing `look` reads. */
export function rowOf({ cop, look }) {
  const row = new Float32Array(ROW_TEXELS * 4);
  dressRow(row, 0, cop, look);
  return row;
}

const HANG_ATTRIBUTES = { man: [SHAPE_WOMAN_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE], woman: [SHAPE_WOMAN_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE], portly: [SHAPE_PORTLY_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE] };

/** The rest positions the vertex shader draws a slot dressed by `row` at: its build's shape, the body hung out where its cuts put cloth. */
export function drawnPositions(geometry, row) {
  const flags = row[FLAGS_AT * 4];
  const build = (flags & BUILD.WOMAN) !== 0 ? "woman" : (flags & BUILD.PORTLY) !== 0 ? "portly" : "man";
  const shape = geometry.getAttribute(build === "man" ? "position" : HANG_ATTRIBUTES[build][0]);
  const [hangShape, hangNormal] = HANG_ATTRIBUTES[build].map((name) => geometry.getAttribute(name));
  const kinds = geometry.getAttribute(KINDS_ATTRIBUTE);
  const [torsoHang, legHang] = [row[FLAGS_AT * 4 + 2], row[FLAGS_AT * 4 + 3]];
  const [sleeveCut, legCut] = [row[CUTS_AT * 4], row[CUTS_AT * 4 + 1]];
  const out = new Float32Array(shape.count * 3);
  for (let v = 0; v < shape.count; v++) {
    const y = geometry.getAttribute("position").getY(v);
    const role = kinds.array[v * 4];
    const hangs = v >= BODY_VERTICES ? 0 : role === ROLE.ARM ? torsoHang * (y >= sleeveCut ? 1 : 0) : role === ROLE.LEGS ? legHang * (y >= legCut ? 1 : 0) : torsoHang;
    out[v * 3] = shape.array[v * shape.itemSize] + hangs * hangShape.array[v * 4 + 3];
    out[v * 3 + 1] = shape.array[v * shape.itemSize + 1];
    out[v * 3 + 2] = shape.array[v * shape.itemSize + 2] + hangs * hangNormal.array[v * 4 + 3];
  }
  return out;
}

/** The triangles of `geometry` whose three corners are drawn on a slot with `flags`. */
export function drawnTriangles(geometry, flags) {
  const kinds = geometry.getAttribute(KINDS_ATTRIBUTE);
  const index = geometry.index.array;
  const out = [];
  for (let t = 0; t < index.length; t += 3) {
    if (isDrawn(kinds.array[index[t] * 4 + 1], flags) && isDrawn(kinds.array[index[t + 1] * 4 + 1], flags) && isDrawn(kinds.array[index[t + 2] * 4 + 1], flags)) out.push(index[t], index[t + 1], index[t + 2]);
  }
  return out;
}
