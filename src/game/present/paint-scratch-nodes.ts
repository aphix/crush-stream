import * as THREE from "three";
import { abs, ceil, dFdx, dFdy, exp2, float, floor, fract, fwidth, int, ivec2, log2, max, min, mix, pow, select, sin, smoothstep, step, texture, uniform, uniformArray, vec2, vec3, vec4 } from "three/tsl";
import type { Node, NodeMaterial, TextureNode } from "three/webgpu";
import { once } from "../kernel/scalar.ts";
import { SPATTER_ROUGHNESS } from "../vehicle/bare-metal.ts";
import { asFinishOf } from "../vehicle/car-finish.ts";
import { restNormal, restPoint } from "../vehicle/car-finish-nodes.ts";
import { type CarLook, asNode, carLookOf, followed, perturbedNormal, type Rgb, type Scalar } from "../vehicle/car-look-stack.ts";
import { applyNodePatches } from "../vehicle/material-seam.ts";
import { CAR_SPRAY } from "../vehicle/spray-box.ts";
import { followDraw } from "./draw-nodes.ts";
import { SCRATCH, SCRATCH_NODE_PATCHES, SCRATCH_TIER, scratchStateOf } from "./paint-scratch.ts";
import { sprayFaceAt } from "./spray-nodes.ts";
import { sprayFaceUniforms } from "./spray.ts";

/** The WebGPU graphs of the car's wear (`paint-scratch.ts`): the dashed scratch lines, flakes, dents' creases and spatter read from the car's wear mask in the spray's face layout. */

type Vec2 = Node<"vec2">;
type Vec4 = Node<"vec4">;

const TAU = 2 * Math.PI;
const BYTE = 255;
/** The stack's memo key for the wear terms every layer of the paint shares. */
const WEAR_TERMS = "wear-terms";
/** Where the dents' relief draws: the tier past the flat wear (`SCRATCH_TIER` 2). */
const RELIEF_TIER = 1.5;

/** The `CAR_SPRAY` face mapping the strokes are made in, as constants: every car layout's normalized faces are these. */
const carFaces = once(() => {
  const uniforms = sprayFaceUniforms(CAR_SPRAY);
  const min = uniforms.sprayMin?.value;
  const span = uniforms.spraySpan?.value;
  const faces = uniforms.sprayFaces?.value;
  if (!(min instanceof THREE.Vector3) || !(span instanceof THREE.Vector3) || !Array.isArray(faces)) throw new Error("the car's spray layout has no face mapping");
  return { min: vec3(min.x, min.y, min.z), span: vec3(span.x, span.y, span.z), faces: faces.map((rect: THREE.Vector4) => vec4(rect.x, rect.y, rect.z, rect.w)) };
});

/** Each surface's spatter colour as a table: what the mask's A byte names. */
const spatterTints = once(() => uniformArray(SCRATCH.spatterColours.map((c) => new THREE.Vector4(c.r, c.g, c.b, 0)), "vec4"));

const hash = (x: Scalar): Scalar => fract(sin(x.mul(127.1)).mul(43758.5453));

function noise(p: Vec2): Scalar {
  const cell = floor(p);
  const u = fract(p);
  const eased = u.mul(u).mul(vec2(3).sub(u.mul(2)));
  const n = cell.x.add(cell.y.mul(57));
  return mix(mix(hash(n), hash(n.add(1)), eased.x), mix(hash(n.add(57)), hash(n.add(58)), eased.x), eased.y);
}

/** What the row's line is: its place across the slide, where it stands and how wide. */
type Row = { row: Scalar; along: Scalar; span: Scalar; id: Scalar; pick: Scalar; gouge: Scalar };

function lineRow(severity: Scalar): Row {
  const a = abs(restNormal);
  const top = a.y.greaterThan(a.x).and(a.y.greaterThan(a.z));
  const along = select(top.not().and(a.z.greaterThan(a.x)), restPoint.x, restPoint.z);
  const flat = select(top, restPoint.x, restPoint.y).div(SCRATCH.pitch);
  const row = flat.add(sin(along.mul(TAU / SCRATCH.waveLong).add(flat.mul(0.09))).add(sin(along.mul(TAU / SCRATCH.waveShort).sub(flat.mul(0.05))).mul(0.5)).mul(SCRATCH.waveRows));
  const width = fwidth(row);
  // Rows thinner than the sparse pitch keep the lines of every span-th row only, each at least a pixel wide.
  const span = exp2(max(float(0), ceil(log2(width.mul(SCRATCH.sparsePx)))));
  const id = floor(row.div(span)).mul(span);
  return { row, along, span, id, pick: hash(id), gouge: step(float(1).sub(severity.mul(SCRATCH.gougeShare)), hash(id.add(0.53))) };
}

/** The line itself across the slide (`line`) and its dashes along it (`dash`). */
function lineShape(r: Row, severity: Scalar): { line: Scalar; dash: Scalar } {
  const width = fwidth(r.row);
  const half = mix(float(SCRATCH.lineMin), float(SCRATCH.lineMax), hash(r.id.add(0.37))).mul(float(1).add(r.gouge.mul(SCRATCH.gougeWiden - 1)));
  const centre = float(0.5).add(hash(r.id.add(0.13)).sub(0.5).mul(SCRATCH.jitter));
  const reach = width.div(r.span);
  const edge = max(half.div(r.span), reach.mul(0.5));
  const line = float(1).sub(smoothstep(edge.sub(reach), edge.add(reach), abs(fract(r.row.div(r.span)).sub(centre.div(r.span)))));
  const length = r.span.mul(SCRATCH.dash).mul(mix(float(SCRATCH.dashShort), float(SCRATCH.dashLong), hash(r.id.add(0.29)))).mul(float(1).add(r.gouge));
  const alongDash = r.along.div(length).add(r.pick.mul(7));
  const cell = floor(alongDash).add(r.id.mul(0.01));
  const t = fract(alongDash);
  const gap = mix(float(SCRATCH.dashGap), float(SCRATCH.dashGapDeep), severity);
  const dash = step(gap, hash(cell)).mul(step(hash(cell.add(0.41)).mul(SCRATCH.dashFray), t)).mul(step(t, float(1).sub(hash(cell.add(0.83)).mul(SCRATCH.dashFray))));
  return { line, dash };
}

/** `scratchLines` of the GLSL: dashed lines along the slide in wavy bundles whose density sways, mostly abraded paint, some cut to steel, and past the flake severity primer flakes: the shares (abraded, primer, steel). */
function scratchLines(severity: Scalar): Rgb {
  const r = lineRow(severity);
  const { line, dash } = lineShape(r, severity);
  const sway = float(0.5).add(sin(r.along.mul(4.1).add(r.row.mul(0.03))).mul(sin(r.along.mul(9.7).add(1.3))).mul(0.5));
  const density = min(float(1), severity.mul(SCRATCH.density).mul(float(1).sub(sway.mul(SCRATCH.densitySway))));
  // A kept row stands for its span rows: it carries a line where any of them would.
  const hair = line.mul(dash).mul(step(r.pick, float(1).sub(pow(float(1).sub(density), r.span))));
  const steel = hair.mul(max(r.gouge, step(hash(r.id.add(0.71)), severity.mul(SCRATCH.steelShare))));
  const q = vec2(r.along, r.row.mul(SCRATCH.pitch));
  const flaky = noise(q.div(SCRATCH.flakeCell)).mul(0.65).add(noise(q.div(SCRATCH.flakeFine).add(31)).mul(0.35));
  const flake = step(float(1).sub(smoothstep(SCRATCH.flakeFrom, 1, severity).mul(SCRATCH.flakeShare)), flaky).mul(float(1).sub(steel));
  return vec3(hair.sub(steel).mul(float(1).sub(flake)), flake, steel);
}

/** The dents' G read as a cubic B-spline (four bilinear fetches: bilinear G kinks at every texel, which the relief's slope draws as blocky steps): the dulled share and the crease. */
function dentRead(map: TextureNode, st: Vec2): Vec2 {
  const side = SCRATCH.side;
  const t = st.mul(side).sub(0.5);
  const i = floor(t);
  const u = t.sub(i);
  const v = vec2(1).sub(u);
  const w0 = v.mul(v).mul(v).div(6);
  const w1 = vec2(4).sub(u.mul(u).mul(6)).add(u.mul(u).mul(u).mul(3)).div(6);
  const w3 = u.mul(u).mul(u).div(6);
  const lo = w0.add(w1);
  const at0 = i.sub(0.5).add(w1.div(lo)).div(side);
  const at1 = i.add(1.5).add(w3.div(vec2(1).sub(lo))).div(side);
  const g = (at: Vec2): Scalar => map.sample(at).g;
  const g0 = lo.x.mul(g(at0)).add(float(1).sub(lo.x).mul(g(vec2(at1.x, at0.y))));
  const g1 = lo.x.mul(g(vec2(at0.x, at1.y))).add(float(1).sub(lo.x).mul(g(at1)));
  const blurred = lo.y.mul(g0).add(float(1).sub(lo.y).mul(g1));
  return vec2(min(float(1), blurred.div(SCRATCH.dentFloor)), smoothstep(SCRATCH.dentFloor, 1, blurred));
}

type WearInputs = { map: TextureNode; tier: Scalar };
type WearTerms = { lines: Rgb; spatter: Vec4; dent: Scalar; crease: Scalar };

/** The wear texture and tier a shader is built with; `wearTerms` reads the drawn car's own. */
function wearInputs(source: THREE.Material): WearInputs {
  const state = scratchStateOf(source);
  if (state === undefined) throw new Error("a scratch material without its wear");
  return { map: texture(state.wearMap.value), tier: followed(SCRATCH_TIER) };
}

/** `paintWear` of the GLSL: R draws the lines, B's cover in A's surface colour the spatter, G the dent's dulled share and its crease. */
function wearTerms(inputs: WearInputs): WearTerms {
  const faces = carFaces();
  const face = sprayFaceAt(restPoint, restNormal, faces.min, faces.span, faces.faces);
  // three shares one shader between the cars whose paint agrees on its key: the mask is the drawn car's, asked for by a sample the shader reads (three updates no other node).
  const w = followDraw(inputs.map.sample(face.xy), (material) => scratchStateOf(material)?.wearMap.value);
  const active = inputs.tier.notEqual(0).and(face.x.greaterThanEqual(0));
  const lines = select(active.and(w.r.greaterThan(0)), scratchLines(w.r), vec3(0)).toVar();
  // A is a surface's index: read at the texel, never blended between two.
  const at = ivec2(min(face.xy.mul(SCRATCH.side), vec2(SCRATCH.side - 1)));
  const surface = int(floor(inputs.map.load(at).a.mul(BYTE).add(0.5)));
  const tint = asNode(spatterTints().element(surface), "vec4");
  const spatter = select(active.and(w.b.notEqual(0)), vec4(tint.rgb, w.b), vec4(0)).toVar();
  const dent = select(active.and(w.g.notEqual(0)), dentRead(inputs.map, face.xy), vec2(0)).toVar();
  return { lines, spatter, dent: dent.x, crease: dent.y };
}

/** A paint's dents tilt its normals into each crease's trough where the relief draws (`DENT_NORMALS`). */
function creaseNormal(look: CarLook, tier: Scalar): (normal: Rgb) => Rgb {
  return (normal) => {
    const crease = look.shared.primer?.().creaseW ?? float(0);
    const slope = vec2(dFdx(crease), dFdy(crease)).mul(-SCRATCH.dentCrease);
    return select(tier.greaterThan(RELIEF_TIER), perturbedNormal(normal, slope), normal);
  };
}

function paintScratchNodes(node: NodeMaterial, source: THREE.Material): void {
  const look = carLookOf(node);
  const rank = look.beginPatch();
  const inputs = wearInputs(source);
  look.shared.wear = () => look.once(WEAR_TERMS, () => wearTerms(inputs));
  look.add(look.normals, rank, creaseNormal(look, inputs.tier));
  look.add(look.coatNormals, rank, creaseNormal(look, inputs.tier));
}

/** A trim's scuff, which differs by finish: the colours its abraded lines and flakes turn, how far over the trim, and the scuff's roughness. */
type Scuff = { colour: Rgb; lift: Scalar; deep: Rgb; rough: Scalar };

function scuffInputs(): Scuff {
  const colour = uniform(new THREE.Vector3());
  const lift = uniform(0);
  const deep = uniform(new THREE.Vector3());
  const rough = uniform(0);
  lift.onObjectUpdate(({ material }) => {
    const scuff = scratchStateOf(material)?.scuff;
    if (scuff === undefined || scuff === null) return;
    colour.value.copy(scuff.scratchScuff.value);
    deep.value.copy(scuff.scratchDeep.value);
    lift.value = scuff.scratchLift.value;
    rough.value = scuff.scratchRough.value;
  });
  return { colour, lift, deep, rough };
}

function trimScratchNodes(node: NodeMaterial, source: THREE.Material): void {
  const look = carLookOf(node);
  const rank = look.beginPatch();
  const inputs = wearInputs(source);
  const scuff = scuffInputs();
  const terms = (): WearTerms => look.once(WEAR_TERMS, () => wearTerms(inputs));
  look.shared.wear = terms;
  look.add(look.colours, rank, (colour) => {
    const { lines, spatter } = terms();
    const scuffed = mix(colour, scuff.colour, max(lines.x, lines.y).mul(scuff.lift));
    return mix(mix(scuffed, scuff.deep, lines.z), spatter.rgb, spatter.a);
  });
  look.add(look.roughnesses, rank, (value) => {
    const { lines, spatter } = terms();
    return mix(mix(value, scuff.rough, max(lines.x, max(lines.y, lines.z))), float(SPATTER_ROUGHNESS), spatter.a);
  });
  look.add(look.metalnesses, rank, (value) => value.mul(float(1).sub(terms().spatter.a)));
}

/** A car's own copy of a shared trim draws what the trim draws, in the finish state and over the wear it was copied for. */
function ownTrimNodes(node: NodeMaterial, source: THREE.Material): void {
  const trim: unknown = source.userData.sharedTrim;
  if (!(trim instanceof THREE.Material)) throw new Error("an own trim copy without the trim it was copied from");
  asFinishOf(source, trim, () => applyNodePatches(trim, node));
}

/** Gives the wear patches their node graphs; called when the WebGPU path boots. */
export function providePaintScratchNodes(): void {
  SCRATCH_NODE_PATCHES.paint.provide(paintScratchNodes);
  SCRATCH_NODE_PATCHES.trim.provide(trimScratchNodes);
  SCRATCH_NODE_PATCHES.ownTrim.provide(ownTrimNodes);
}
