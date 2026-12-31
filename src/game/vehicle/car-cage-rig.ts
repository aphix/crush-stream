import * as THREE from "three";
import { StreamedDeformation } from "../deform/streamed-deform.ts";
import { cageCoeffs } from "../deform/deform-state.ts";
import { INF_K } from "../deform/deform-build.ts";
import { RES_SLOTS, SKIN_K } from "../deform/deform-rig.ts";
import type { BodyPartName } from "../kernel/rig-spec.ts";
import { CarCage, type CageLive, type CageSource, P_CAP, P_CUT_X, P_CUT_Y, P_CUT_Z, P_ROOF_CLAMP } from "./car-cage.ts";
import type { DeformableCar } from "./car.ts";
import { hingePose, INTERIOR_MASSES } from "./part-pose.ts";
import { CREASE_LINE, CREASE_STRIDE, creaseStations, ridgeHeight } from "./lid-fold.ts";
import { CAGE_DOOR_THICKNESS, doorSkinZ, makeDoorGeometry } from "./car-door-mesh.ts";
import { cageGateHold, makeBumperGeometry, makeHoodGeometry, makeTrunkGeometry } from "./car-mesh.ts";
import { bumperCorner } from "./car-bumper-corner.ts";
import { makeRearGlass, makeWindshield } from "./car-glass.ts";
import { lightBarBox, pushBarBox } from "./car-materials.ts";
import { makeChassisGeometry } from "./car-chassis-mesh.ts";
import type { DetachPart } from "./car-core.ts";
import { bodyLift } from "./car-suspension.ts";
import { CLASSES, carClass, hubRise } from "./vehicle-classes.ts";
import { LID, LIGHT_BAR } from "./constants.ts";
import { cageInterior } from "./interior-geometry.ts";
import { rockerAt } from "./car-lines.ts";
import { type BodyStyle, drawnStyle } from "./car-variants.ts";

/**
 * The bridge from a car's rig to its cage (`StreamedDeformation`'s skin tables and the inputs `skin` hands the skin kernel, read through the
 * rig's own protected fields) and the car's one cage: `CageRig` is the cage, the inputs it fits from (allocated once) and the refit.
 */

/** A mesh over the body that the rig skins from one cage's lattice (`skinPanel`): the lids, the light bar, the skinned panes, the bumpers, the doors. */
interface Panel {
  mesh: THREE.Mesh;
  rest: Float32Array;
  origin: THREE.Vector3;
  part: BodyPartName;
  /** Whether the panel is on the car now: its part not torn off, its pane not shattered (state, never the drawn mesh's parent). */
  on: () => boolean;
  /** The part whose hinge poses it (`hingePose`); null for a skinned pane or a bumper, which stands at `seat`. A door is posed by its hinge too. */
  hinged: DetachPart | null;
  seat: THREE.Vector3;
  /** Per vertex of its cage build (`cagePanelsOf`): 1 where the decimation may never collapse it (`CageSource.held`); absent, none. */
  held?: Uint8Array;
  /** A part on the body (a bumper, a door, the light bar), decimated on its own budget (`CageSource.apart`); its panels come last. */
  apart?: boolean;
  /** The push bar's box on the front bumper's own lattice cage, a part apart of its own that goes with the bumper. */
  bar?: boolean;
}

const ZERO = new THREE.Vector3();

/** The rig's own protected fields the cage reads (element access reaches them): its cages and each part's, the cluster transforms, the mass positions, the net impact row, the skin's rest positions. */
const CAGES = "cages";
const CAGE_BY_PART = "cageByPart";
const CLUSTER_XF = "clusterXf";
const MASS_POS = "massPos";
const NET_IMPACT = "netImpact";
const REST_POS = "restPos";

/** Part `part`'s shell as a panel of its own lattice cage (`part.cage`) standing at its rest seat, in the cage while `on`, decimated on its own budget. */
function partPanel(part: DetachPart, on: () => boolean): Panel {
  const mesh = part.object.children[0] as THREE.Mesh;
  return { mesh, rest: mesh.geometry.getAttribute("position").array as Float32Array, origin: part.restPos, part: part.cage, on, hinged: null, seat: part.restPos, apart: true };
}

/** How far (m) behind a bumper's face its plan ends may stand: its first corner ring (a sedan's 9.8 mm back) reaches 10 cm wider than the face's flat. */
const FACE_RING = 0.01;

/** The masses a cruiser's push bar rides: its front bumper's two, so the bar's box folds with the bumper's crush as the drawn bar does. */
const BAR_MASSES = ["bumperFL", "bumperFR"] as const;

/** A bumper's held points (`Panel.held`): its face's middle, the two ends of its face with its first corner ring (`FACE_RING`), frontmost (`front`) or rearmost, and its two bottom corners (`bumperCorner`, where `frame.hullUnder` stands). Decimated freely, the face went 1-1.5 cm back and a rolled car's corner sank into a flank. */
function bumperPoints(geometry: THREE.BufferGeometry, front: boolean): Uint8Array {
  const pos = geometry.getAttribute("position");
  const s = front ? 1 : -1;
  let face = -Infinity;
  for (let i = 0; i < pos.count; i++) face = Math.max(face, s * pos.getZ(i));
  const within = (i: number, depth: number): boolean => s * pos.getZ(i) > face - depth - 1e-4;
  let [lo, hi, middle] = [Infinity, -Infinity, Infinity];
  for (let i = 0; i < pos.count; i++) {
    if (within(i, FACE_RING)) {
      lo = Math.min(lo, pos.getX(i));
      hi = Math.max(hi, pos.getX(i));
    }
    if (within(i, 0)) middle = Math.min(middle, Math.abs(pos.getX(i)));
  }
  const corner = bumperCorner(geometry);
  const at = (x: number, target: number): boolean => Math.abs(x - target) < 1e-4;
  return Uint8Array.from({ length: pos.count }, (_, i) => {
    const onFace = (within(i, FACE_RING) && (at(pos.getX(i), lo) || at(pos.getX(i), hi))) || (within(i, 0) && at(Math.abs(pos.getX(i)), middle));
    return onFace || (at(Math.abs(pos.getX(i)), corner.x) && at(pos.getY(i), corner.y) && at(pos.getZ(i), corner.z)) ? 1 : 0;
  });
}

/** A door's slab corners (`Panel.held`): at each end of its length, its lowest and highest points on the outer and the inner face, so the decimated slab keeps its footprint. */
function doorPoints(geometry: THREE.BufferGeometry): Uint8Array {
  const pos = geometry.getAttribute("position");
  const at = (a: number, b: number): boolean => Math.abs(a - b) < 1e-4;
  const corners: [number, number][] = [];
  for (const s of [-1, 1]) {
    let z = -Infinity;
    for (let i = 0; i < pos.count; i++) z = Math.max(z, s * pos.getZ(i));
    let [lo, hi] = [Infinity, -Infinity];
    for (let i = 0; i < pos.count; i++) if (at(s * pos.getZ(i), z)) [lo, hi] = [Math.min(lo, pos.getY(i)), Math.max(hi, pos.getY(i))];
    corners.push([s * z, lo], [s * z, hi]);
  }
  return Uint8Array.from({ length: pos.count }, (_, i) => (corners.some(([z, y]) => at(pos.getZ(i), z) && at(pos.getY(i), y)) ? 1 : 0));
}

/** `car`'s panels, in the order its source lays them out. */
function panelsOf(car: DeformableCar): Panel[] {
  const parts = car["parts"];
  const lid = (mesh: THREE.Mesh, rest: Float32Array, origin: THREE.Vector3, part: BodyPartName): Panel => {
    const hinged = parts.find((p) => p.object === mesh)!;
    return { mesh, rest, origin, part, on: () => !hinged.detached, hinged, seat: ZERO };
  };
  const panels: Panel[] = [lid(car[LID.hood], car["hoodRest"], car["hoodOrigin"], "bonnet"), lid(car[LID.trunk], car["trunkRest"], car["trunkOrigin"], "boot")];
  for (const pane of car["glassPanes"]) {
    if (pane.skin === null) continue;
    // A shattered laminated windshield holds its fragments on the interlayer: it stays a body. Burst tempered glass is gone.
    const holds = pane.skin === "glassFront";
    // A hatch's pane leaves with its gate.
    const carrier = parts.find((p) => p.object === pane.mesh.parent);
    panels.push({ mesh: pane.mesh, rest: pane.restVerts, origin: ZERO, part: pane.skin, on: () => (holds || pane.state !== "shattered") && !carrier?.detached, hinged: null, seat: ZERO });
  }
  // The light bar takes none of the hull's budget: decimated with it, its boxes cost the roof's edge a vertex, and the cage read the floor pan there.
  const bar = car[LIGHT_BAR];
  if (bar !== null) panels.push({ ...lid(bar, car["lightBarRest"]!, car["lightBarOrigin"], "roof"), apart: true });
  // The bumpers stand proud of the body's nose and tail: the cage reaches the drawn face while they are on, the body's once one tears off.
  for (const part of parts) {
    if (!part.bumper) continue;
    const on = () => !part.detached;
    panels.push(partPanel(part, on));
    if (part.cage === "bumperFront" && car.style.pushBar) panels.push({ ...partPanel(part, on), bar: true });
  }
  // The doors: the cage's side stands where the drawn door does while it hangs latched, posed about its hinge (`hingePose`).
  for (const part of car["doorParts"]) panels.push({ ...partPanel(part, () => !part.detached && part.swing!.latched), hinged: part });
  return panels;
}

/** A lid's cage mesh vertices on the ring nearest its fold's crease line (1), the rest 0: held, the decimation keeps the ridge's apex; none for a lid that does not fold. */
function creaseRing(geometry: THREE.BufferGeometry, panel: Panel): Uint8Array {
  const position = geometry.getAttribute("position");
  const held = new Uint8Array(position.count);
  const spec = panel.hinged?.swing?.spec;
  if (spec?.fold === undefined) return held;
  const stations = new Float64Array(CREASE_STRIDE);
  creaseStations(spec, panel.origin.z, stations, 0);
  let nearest = Infinity;
  for (let i = 0; i < position.count; i++) nearest = Math.min(nearest, Math.abs(position.getZ(i) + panel.origin.z - stations[CREASE_LINE]!));
  for (let i = 0; i < position.count; i++) held[i] = Math.abs(position.getZ(i) + panel.origin.z - stations[CREASE_LINE]!) < nearest + 1e-4 ? 1 : 0;
  return held;
}

/**
 * `panelsOf(car)` with the lids', light bar's, windshield's, bumpers' and doors' meshes and rest shapes the cage build draws (`makeHoodGeometry`,
 * `makeTrunkGeometry`; the style's own windshield, not its `drawn` twin; the rear glass without its `drawn` sink; each bumper's plain fascia, not its drawn add-ons;
 * the light bar's and the push bar's boxes; each door as a thick slab).
 */
function cagePanelsOf(car: DeformableCar): Panel[] {
  const cageLid = (panel: Panel, geometry: THREE.BufferGeometry, held?: Uint8Array): Panel => ({ ...panel, mesh: new THREE.Mesh(geometry), rest: Float32Array.from(geometry.getAttribute("position").array), held });
  return panelsOf(car).map((panel) => {
    if (panel.part === "bonnet") {
      const hood = makeHoodGeometry(car.style, "cage");
      return cageLid(panel, hood, creaseRing(hood, panel));
    }
    if (panel.part === "boot") {
      const gate = makeTrunkGeometry(car.style, "cage");
      const held = new Uint8Array(gate.getAttribute("position").count);
      for (const v of cageGateHold(car.style, gate)) held[v] = 1;
      return cageLid(panel, gate, held);
    }
    if (panel.mesh === car[LIGHT_BAR]) return cageLid(panel, lightBarBox());
    if (panel.part === "glassFront" && car.style.drawn !== undefined) return cageLid(panel, makeWindshield(car.style));
    // Never the car's own pane (`panel.rest`): built with the drawn twin's sink, it would be read after the twin is swapped out (a car whose style's `drawn` changed under it).
    if (panel.part === "glassRear") return cageLid(panel, makeRearGlass(drawnStyle(car.style), false));
    if (panel.bar) {
      const box = pushBarBox(makeBumperGeometry(true, car.style));
      return cageLid(panel, box, new Uint8Array(box.getAttribute("position").count).fill(1));
    }
    if (panel.part === "bumperFront" || panel.part === "bumperRear") {
      const bumper = makeBumperGeometry(panel.part === "bumperFront", car.style);
      return cageLid(panel, bumper, bumperPoints(bumper, panel.part === "bumperFront"));
    }
    if (panel.part === "doorLeft" || panel.part === "doorRight") {
      const door = makeDoorGeometry(panel.part === "doorLeft" ? -1 : 1, car.style, CAGE_DOOR_THICKNESS).translate(0, 0, doorSkinZ(car.style));
      return cageLid(panel, door, doorPoints(door));
    }
    return panel;
  });
}

/**
 * Share of a sill sample's parent weights (half their L1 distance) that the straight blend along its row of the weights of the samples
 * either side may miss: a lattice bend of 0.2 m between those parents (a wreck's door mass 11 cm down, its tank 11 cm up) then leaves
 * the drawn sill within 2 cm of the samples.
 */
const SILL_SHARE = 0.1;

/**
 * The body mesh's underside rows under the style's rocker line between the axles (`axleR`, `axleF`), off the arch plants: welded vertex ids
 * by row, each by z. A loft vertex's row is its place on the ring (`ring` points a ring), so a sill that rises along the body stays one row;
 * the other parts' vertices row by height.
 */
function sillRows(rest: Float32Array, skinHub: Int32Array, count: number, axleR: number, axleF: number, style: BodyStyle, ring: number, loft: number): number[][] {
  const rows = new Map<string, number[]>();
  const welded = new Set<string>();
  for (let i = 0; i < count; i++) {
    const x = Math.round(rest[i * 3]! * 1e4);
    const y = Math.round(rest[i * 3 + 1]! * 1e4);
    const z = rest[i * 3 + 2]!;
    if (y >= rockerAt(z, style) * 1e4 || z <= axleR || z >= axleF || skinHub[i]! >= 0) continue;
    const at = `${x},${y},${Math.round(z * 1e4)}`;
    if (welded.has(at)) continue;
    welded.add(at);
    const key = i < loft ? `r${i % ring}:${Math.sign(x)}` : `${y}:${Math.sign(x)}`;
    const row = rows.get(key) ?? [];
    if (row.length === 0) rows.set(key, row);
    row.push(i);
  }
  const out = [...rows.values()];
  for (const row of out) row.sort((a, b) => rest[a * 3 + 2]! - rest[b * 3 + 2]!);
  return out;
}

/** Vertex `i`'s parent weights as one per mass (`resJ` holds offsets into `massPos`, 3 a mass). */
function parentWeights(resJ: Int32Array, resW: Float64Array, i: number, massCount: number): Float64Array {
  const w = new Float64Array(massCount);
  for (let k = i * RES_SLOTS; k < (i + 1) * RES_SLOTS; k++) {
    const j = resJ[k]! / 3;
    w[j] = w[j]! + resW[k]!;
  }
  return w;
}

/** Whether a vertex of `row` between its `from`th and `to`th has parent weights (`w`, by place in the row) past `SILL_SHARE` off the straight blend along z of theirs. */
function strays(rest: Float32Array, row: readonly number[], w: readonly Float64Array[], from: number, to: number): boolean {
  const z0 = rest[row[from]! * 3 + 2]!;
  const span = rest[row[to]! * 3 + 2]! - z0;
  const a = w[from]!;
  const b = w[to]!;
  for (let m = from + 1; m < to; m++) {
    const s = (rest[row[m]! * 3 + 2]! - z0) / span;
    const wm = w[m]!;
    let off = 0;
    for (let j = 0; j < wm.length; j++) off += Math.abs(wm[j]! - a[j]! * (1 - s) - b[j]! * s);
    if (off / 2 > SILL_SHARE) return true;
  }
  return false;
}

/**
 * `CageSource.sill` of a body mesh's skin tables (`count` vertices): on each underside row under the style's rocker between the axles,
 * off the arch plants, its two ends and, walking along z, the last vertex before one past which a straight blend from the previous sample
 * no longer holds the weights between them within `SILL_SHARE`. The parents that move a sill (a door mass, the tank) change along it:
 * the hull draws it as one span from arch to arch, so a crush that moves those parents apart bends the drawn sill under the hull.
 */
function sillSamples(tables: StreamedDeformation, count: number, masses: readonly { readonly hub: boolean; readonly rest: THREE.Vector3 }[], style: BodyStyle, loft: { ring: number; slices: number }): Int32Array {
  const rest = tables[REST_POS];
  const hubZ = masses.flatMap((m) => (m.hub ? [m.rest.z] : []));
  const out: number[] = [];
  for (const row of sillRows(rest, tables["skinHub"], count, Math.min(...hubZ), Math.max(...hubZ), style, loft.ring, loft.ring * loft.slices)) {
    const w = row.map((i) => parentWeights(tables["resJ"], tables["resW"], i, masses.length));
    out.push(row[0]!);
    let from = 0;
    for (let to = 2; to < row.length; to++) {
      if (!strays(rest, row, w, from, to)) continue;
      out.push(row[to - 1]!);
      from = to - 1;
    }
    if (row.length > 1) out.push(row[row.length - 1]!);
  }
  return Int32Array.from(out);
}


/**
 * The rest-only tables of `car`'s cage build (what `CarCage.shared` reads once per style): the plain body mesh (`BodySource` `cage`, not the
 * smoothed one the car draws, so smoothing cannot move the contact shape) with the skin tables a rig builds for it, then each panel's mesh
 * with the single cage influence `skinPanel` gives its vertices (its place in the cage's box, weight 1).
 */
export function cageSourceOf(car: DeformableCar): CageSource {
  const rig = car.deform;
  const cageBody = makeChassisGeometry(car.style, "cage");
  const bodyTables = new StreamedDeformation(cageBody, car.frame.rig);
  const bodyIndex = cageBody.index;
  if (bodyIndex === null) throw new Error("the body mesh has no index");
  const panels = cagePanelsOf(car);
  const bodyCount = bodyTables["vertexCount"];
  let total = bodyCount;
  let triangles = bodyIndex.count;
  for (const panel of panels) {
    total += panel.rest.length / 3;
    triangles += panel.mesh.geometry.index!.count;
  }
  const rest = new Float32Array(total * 3);
  const index = new Uint32Array(triangles);
  const group = new Uint8Array(total);
  const held = new Uint8Array(total);
  for (const v of cageBody.userData.hold as number[]) held[v] = 1;
  const apart: { from: number; count: number }[] = [];
  const skinN = new Uint8Array(total);
  const skinXf = new Int32Array(total * SKIN_K);
  const skinW = new Float64Array(total * SKIN_K);
  const resJ = new Int32Array(total * RES_SLOTS);
  const resW = new Float64Array(total * RES_SLOTS);
  const resC = new Float64Array(total * 3);
  const skinHub = new Int32Array(total).fill(-1);
  const infN = new Uint8Array(total);
  const infCo = new Int32Array(total * INF_K);
  const infUvw = new Float64Array(total * INF_K * 4);
  rest.set(bodyTables[REST_POS].subarray(0, bodyCount * 3));
  skinN.set(bodyTables["skinN"].subarray(0, bodyCount));
  skinXf.set(bodyTables["skinXf"].subarray(0, bodyCount * SKIN_K));
  skinW.set(bodyTables["skinW"].subarray(0, bodyCount * SKIN_K));
  resJ.set(bodyTables["resJ"].subarray(0, bodyCount * RES_SLOTS));
  resW.set(bodyTables["resW"].subarray(0, bodyCount * RES_SLOTS));
  resC.set(bodyTables["resC"].subarray(0, bodyCount * 3));
  skinHub.set(bodyTables["skinHub"].subarray(0, bodyCount));
  infN.set(bodyTables["infN"].subarray(0, bodyCount));
  infCo.set(bodyTables["infCo"].subarray(0, bodyCount * INF_K));
  infUvw.set(bodyTables["infUvw"].subarray(0, bodyCount * INF_K * 4));
  index.set(bodyIndex.array);
  let vertex = bodyCount;
  let at = bodyIndex.count;
  for (const [k, panel] of panels.entries()) {
    const cage = rig[CAGE_BY_PART].get(panel.part)!;
    const cageIndex = rig[CAGES].indexOf(cage);
    const inverse = new THREE.Vector3(1 / (cage.size.x || 1), 1 / (cage.size.y || 1), 1 / (cage.size.z || 1));
    const into = new THREE.Vector3().copy(panel.origin).sub(cage.min);
    const count = panel.rest.length / 3;
    // The bar's box stands outside its bumper's lattice cell, past what the uvw clamp reaches: it rides the bumper's two masses, as the drawn bar does.
    const bound = panel.bar ? rig.bindPoints(panel.rest, panel.origin, BAR_MASSES) : null;
    for (let i = 0; i < count; i++) {
      const v = vertex + i;
      group[v] = k + 1;
      rest[v * 3] = panel.rest[i * 3]! + panel.origin.x;
      rest[v * 3 + 1] = panel.rest[i * 3 + 1]! + panel.origin.y;
      rest[v * 3 + 2] = panel.rest[i * 3 + 2]! + panel.origin.z;
      if (bound) {
        skinN[v] = bound.sN[i]!;
        skinXf.set(bound.sXf.subarray(i * SKIN_K, (i + 1) * SKIN_K), v * SKIN_K);
        skinW.set(bound.sW.subarray(i * SKIN_K, (i + 1) * SKIN_K), v * SKIN_K);
        resJ.set(bound.rJ.subarray(i * RES_SLOTS, (i + 1) * RES_SLOTS), v * RES_SLOTS);
        resW.set(bound.rW.subarray(i * RES_SLOTS, (i + 1) * RES_SLOTS), v * RES_SLOTS);
        resC.set(bound.rC.subarray(i * 3, i * 3 + 3), v * 3);
        continue;
      }
      infN[v] = 1;
      infCo[v * INF_K] = cageIndex * 24;
      infUvw[v * INF_K * 4] = THREE.MathUtils.clamp((panel.rest[i * 3]! + into.x) * inverse.x, -0.15, 1.15);
      infUvw[v * INF_K * 4 + 1] = THREE.MathUtils.clamp((panel.rest[i * 3 + 1]! + into.y) * inverse.y, -0.15, 1.15);
      infUvw[v * INF_K * 4 + 2] = THREE.MathUtils.clamp((panel.rest[i * 3 + 2]! + into.z) * inverse.z, -0.15, 1.15);
      infUvw[v * INF_K * 4 + 3] = 1;
    }
    if (panel.held) held.set(panel.held, vertex);
    if (panel.apart) apart.push({ from: vertex, count });
    const panelIndex = panel.mesh.geometry.index!;
    for (let i = 0; i < panelIndex.count; i++) index[at + i] = panelIndex.getX(i) + vertex;
    vertex += count;
    at += panelIndex.count;
  }
  const panelOrigin = new Float64Array(panels.length * 3);
  for (const [k, panel] of panels.entries()) panel.origin.toArray(panelOrigin, k * 3);
  const panelCrease = new Float64Array(panels.length * CREASE_STRIDE);
  for (const [k, panel] of panels.entries()) {
    const spec = panel.hinged?.swing?.spec;
    if (spec !== undefined) creaseStations(spec, panel.origin.z, panelCrease, k * CREASE_STRIDE);
  }
  const massRest = new Float64Array(rig.masses.length * 3);
  for (let j = 0; j < rig.masses.length; j++) {
    const massAt = rig.masses[j]!.rest;
    massRest[j * 3] = massAt.x;
    massRest[j * 3 + 1] = massAt.y;
    massRest[j * 3 + 2] = massAt.z;
  }
  const restCo = new Float64Array(rig[CAGES].length * 24);
  for (let p = 0; p < rig[CAGES].length; p++) cageCoeffs(rig[CAGES][p]!.restCorners, restCo, p * 24);
  const panelGlass = Uint8Array.from(panels, (p) => (rig[CAGE_BY_PART].get(p.part)!.glass ? 1 : 0));
  const interior = cageInterior();
  const interiorIndex = interior.index;
  if (interiorIndex === null) throw new Error("the interior mesh has no index");
  const interiorMass = Int32Array.from(INTERIOR_MASSES, (name) => rig.masses.findIndex((m) => m.name === name) * 3);
  const loft = cageBody.userData.loft as { ring: number; slices: number };
  const sill = sillSamples(bodyTables, bodyCount, rig.masses, car.style, loft);
  const bar = panels.findIndex((p) => p.bar === true);
  // The box's back face stands on its bumper's face (`pushBarBox`).
  let barFace = 0;
  if (bar >= 0) barFace = panels[bar]!.origin.z + Math.min(...panels[bar]!.rest.filter((_, k) => k % 3 === 2));
  return { rest, index, skinN, skinXf, skinW, resJ, resW, resC, skinHub, massRest, clusterCount: rig["clusters"].length, restCo, infN, infCo, infUvw, group, held, apart, panelCount: panels.length, panelOrigin, panelCrease, panelGlass, interiorRest: Float32Array.from(interior.getAttribute("position").array), interiorIndex: interiorIndex.array, interiorMass, sill, lattice: car.frame.lattice, roofClampY: car.frame.rig.roofClampY, tubs: cageBody.userData.tubs as CageSource["tubs"], loft: loft.ring * loft.slices, barGroup: bar + 1, barFace };
}

/** A car's cage on the lattice (or `step`), its style's build shared by every car of the style. */
export function cageOf(car: DeformableCar, step?: number): CarCage {
  return CarCage.shared(car.style, () => cageSourceOf(car), step);
}

/** Into `live`: what the sim's last bake left of `car` (the masses baked, the cluster maps and cages solved) and the panels' poses from the parts' state now (`hingePose`), as `StreamedDeformation.skin` hands the kernel. */
function readCageLive(car: DeformableCar, panels: readonly Panel[], live: CageLive): void {
  const rig = car.deform;
  for (let p = 0; p < rig[CAGES].length; p++) cageCoeffs(rig[CAGES][p]!.corners, live.co, p * 24);
  rig["fillKernelHubs"](live.hubs);
  live.params[P_CAP] = rig.mode === "shape" ? 1.35 : 2.2;
  live.params[P_ROOF_CLAMP] = !rig.deepCrush && rig["roofHolds"]() ? 1 : 0;
  live.params[P_CUT_Y] = rig[NET_IMPACT][9]!;
  live.params[P_CUT_X] = rig[NET_IMPACT][10]!;
  live.params[P_CUT_Z] = rig[NET_IMPACT][11]!;
  for (let k = 0; k < panels.length; k++) {
    const panel = panels[k]!;
    live.panelOn[k] = panel.on() ? 1 : 0;
    const hinged = panel.hinged;
    const spec = hinged?.swing?.spec;
    live.panelRidge[k] = hinged !== null && spec !== undefined && car.panelsFollow ? ridgeHeight(spec, hinged.hingeT) : 0;
    if (panel.hinged !== null) hingePose(panel.hinged, rig, live.panelPose, k * 7, false);
    else {
      panel.seat.toArray(live.panelPose, k * 7);
      live.panelPose.fill(0, k * 7 + 3, k * 7 + 6);
      live.panelPose[k * 7 + 6] = 1;
    }
  }
  live.panelsFollow = car.panelsFollow ? 1 : 0;
}

/**
 * A car's one cage, with the inputs it fits from allocated once (a refit allocates nothing): the car's contact shape, the drawn body as
 * its masses, cluster maps and panels stand after the skin's last solve (`DeformableCar.cage` makes it on first use).
 */
export class CageRig {
  readonly cage: CarCage;
  private readonly car: DeformableCar;
  private readonly panels: Panel[];
  /** The inputs the cage fits from, as of the last `refit` (its tests read them). */
  readonly live: CageLive;

  constructor(car: DeformableCar) {
    const rig = car.deform;
    this.car = car;
    this.cage = cageOf(car);
    this.panels = panelsOf(car);
    this.live = {
      X: rig[CLUSTER_XF],
      pos: rig[MASS_POS],
      hubs: new Float64Array(rig.masses.length * 5),
      params: new Float64Array(P_CUT_Z + 1),
      co: new Float64Array(rig[CAGES].length * 24),
      panelOn: new Uint8Array(this.panels.length),
      panelsFollow: 0,
      panelPose: new Float64Array(this.panels.length * 7),
      panelRidge: new Float64Array(this.panels.length),
    };
  }

  /** Fits the cage to the car as its skin last solved (true when the fields changed: `CarCage.refit`); `exact` refits even under the move threshold. */
  refit(exact = false): boolean {
    readCageLive(this.car, this.panels, this.live);
    return this.cage.refit(this.live, exact);
  }
}

/** How far (m) up `car`'s drawn body stands over its frame: its class's lift while upright, none once on its side (`bodyLift`), read off the pose, never off the drawn body (drawn only: heave and pitch). */
export function cageLift(car: Pick<DeformableCar, "group" | "style">): number {
  const q = car.group.quaternion;
  return bodyLift(CLASSES[carClass(car)].lift, 1 - 2 * (q.x * q.x + q.z * q.z));
}

/**
 * The share of a lifted car's mass that rises with its body (`centreLift`): the sprung mass (frame, engine, cab, bed) rises the class's
 * whole lift, the unsprung (wheels, tyres, axles) only as far as its bigger tyres raise its hubs. An estimate for the one lifted class, a
 * 2.9 t monster truck: four 44" wheel-and-tyre sets of about 110 kg and two solid axles of about 175 kg are 27 % of it.
 */
const SPRUNG_SHARE = 0.73;

/**
 * How far (m) up its frame `car`'s rigid centre stands over its stock frame's (`comY`): the sprung share of its body's lift (`cageLift`,
 * fading as it lies over) and the unsprung share of its hubs' rise, faded with it. The monster's (lift 0.87 m, hubs raised 0.26 m by its
 * 1.73× tyres) is 0.81 of its lift, 0.71 m. At the stock 0.72 m its centre stood 0.07 m over its hubs under a body lifted 0.87 m, and a
 * side hit on its tyres yawed it off with 2° of roll where it should trip.
 */
export function centreLift(car: Pick<DeformableCar, "group" | "style" | "frame">): number {
  const cls = CLASSES[carClass(car)];
  if (cls.lift === 0) return 0;
  return cageLift(car) * (SPRUNG_SHARE + ((1 - SPRUNG_SHARE) * hubRise(car.frame.rig.tyre.r, cls.wheelScale)) / cls.lift);
}

/** The height (m, car frame) of `car`'s rigid centre: its frame's stock centre (`comY`) carried up by `centreLift`. */
export function centreY(car: Pick<DeformableCar, "group" | "style" | "frame">): number {
  return car.frame.comY + centreLift(car);
}

/** The centroid of a wreck's dynamic masses (frame coordinates, no lift) into `out`; their mass (kg; under 1e-8 `out` is not written). */
export function massCentroid(car: Pick<DeformableCar, "deform">, out: THREE.Vector3): number {
  let m = 0;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const n of car.deform.masses) {
    if (!n.dynamic) continue;
    m += n.mass;
    cx += n.local.x * n.mass;
    cy += n.local.y * n.mass;
    cz += n.local.z * n.mass;
  }
  if (m >= 1e-8) out.set(cx / m, cy / m, cz / m);
  return m;
}

/**
 * The rigid centre of a car something rides or meets, in that car's frame, into `out`: what its `velocity` is the velocity of and its spin turns about. The centre `rigidCentre` returns is shared
 * scratch the stepping body holds by reference, so a reader inside another body's step asks here.
 */
export function centreInto(car: Pick<DeformableCar, "deform" | "frame" | "group" | "style">, out: THREE.Vector3): THREE.Vector3 {
  if (!car.deform.massActive) return out.set(0, centreY(car), 0);
  if (car.deform.frozenReady) return out.copy(car.deform.frozenCentre);
  if (massCentroid(car, out) < 1e-8) return out.set(0, centreY(car), 0);
  out.y += centreLift(car);
  return out;
}

const _centroid = new THREE.Vector3();
/** The inverse inertia per unit mass, about its own axes, of the body `centreInto` gives the centre of: a wreck's yaw by where its masses stand now, the rest the frame's. Into `out`, for the same readers. */
export function inverseInto(car: Pick<DeformableCar, "deform" | "frame">, out: THREE.Vector3): THREE.Vector3 {
  out.copy(car.frame.invI);
  if (!car.deform.massActive) return out;
  if (car.deform.frozenReady) return out.copy(car.deform.frozenInvI);
  const m = massCentroid(car, _centroid);
  return m < 1e-8 ? out : inverseAbout(car, m, _centroid, out);
}

/** The same for a wreck's moving masses, `m` in all, about their centroid `centre`. */
export function inverseAbout(car: Pick<DeformableCar, "deform" | "frame">, m: number, centre: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  out.copy(car.frame.invI);
  let inertia = 0;
  for (const n of car.deform.masses) {
    if (!n.dynamic) continue;
    const dx = n.local.x - centre.x;
    const dz = n.local.z - centre.z;
    inertia += n.mass * (dx * dx + dz * dz);
  }
  if (inertia > 1e-9) out.y = m / inertia;
  return out;
}

/** The highest (`high`) or lowest node of a cage field (m), the nodes with no height skipped. */
function extent(field: Float32Array, high: boolean): number {
  let best = high ? -Infinity : Infinity;
  for (let k = 0; k < field.length; k++) {
    const h = field[k]!;
    if (high ? h > best : h < best) best = h;
  }
  return best;
}

/** How high (m) over `car`'s origin its roof's crown stands now (class lift on): the body it draws, crushed as it is. */
export function crownY(car: DeformableCar): number {
  car.refitCage();
  return extent(car.cage.fields.top, true) + cageLift(car);
}

/** How high (m) over `car`'s origin its keel rides now (class lift on): a car on another's roof sits its crown less this over that car's origin. */
export function keelY(car: DeformableCar): number {
  car.refitCage();
  return extent(car.cage.fields.bottom, false) + cageLift(car);
}
