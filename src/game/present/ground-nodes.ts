import * as THREE from "three";
import { cameraProjectionMatrix, diffuseColor, dot, float, floor, fract, fwidth, int, length, max, min, mix, normalGeometry, positionGeometry, positionView, positionWorld, select, sin, smoothstep, step, uv, vec2, vec3, vec4, vertexStage } from "three/tsl";
import type { Node, NodeBuilder, NodeMaterial } from "three/webgpu";
import type { MaterialId } from "../kernel/material-ids.ts";
import { GROUND_LIFT_M, GROUND_LIFT_NODE_PATCH } from "../scenes/ground-stack.ts";
import { materialProperty } from "../vehicle/node-parts.ts";
import { provideFountainNodes } from "./fountain-nodes.ts";
import { BOND_FADE, BRICK, BRICK_WANDER, GROUND_METRES, PAVING_NODE_PATCH } from "./ground-relief.ts";
import { latticeBits } from "./lattice-nodes.ts";
import { provideNatureNodes } from "./nature-nodes.ts";
import {
  BLOCK,
  MACRO_BRIGHT,
  MACRO_CELL,
  MACRO_CELL_FINE,
  MACRO_HASH_SALT,
  MACRO_HUE,
  MACRO_NODE_PATCH,
  MOTTLE_HASH_SALT,
  MOTTLE_LO,
  MOTTLE_NODE_PATCH,
  MOTTLE_SPAN,
  PAVED_MATERIALS,
  PIT_DARK,
  PIT_DEPTH,
} from "./track-mesh.ts";
import { provideWaterNodes } from "./water-nodes.ts";

/** The multipliers of the terrain hashes' two rounds (the GLSL's), and the range 32 bits span. */
const HASH_FIRST = 0x85ebca6b;
const HASH_SECOND = 0xc2b2ae35;
const HASH_RANGE = 4294967296;
const HALF_RANGE = 65536;
/** The macro tint's second octave is salted apart from the first. */
const MACRO_FINE_SALT = 4099;
/** The macro tint's two fields are shaped by this smoothstep band, and the pit's darkening is read this far under the ground. */
const MACRO_BAND_FROM = 0.25;
const MACRO_BAND_TO = 0.75;
const MACRO_COARSE_SHARE = 0.65;
const MACRO_FINE_SHARE = 0.35;
/** The brick's pseudo-random wander, `fract(sin(dot(id, WANDER_DOT)) * WANDER_SCALE)`. */
const WANDER_DOT = [12.9898, 78.233] as const;
const WANDER_SCALE = 43758.5453;
/** A paving top is a face whose object normal points up this much. */
const TOP_NORMAL_Y = 0.5;

/** `mottleHash` of the GLSL: the terrain block lattice's noise, 0 to 1. */
function mottleHash(a: Node<"int">, b: Node<"int">): Node<"float"> {
  return float(latticeBits(a, b, MOTTLE_HASH_SALT, HASH_FIRST, HASH_SECOND)).div(HASH_RANGE);
}

/** `mottle` of the GLSL: the block lattice's noise, bilinear between its points, as a colour factor. */
function mottle(xz: Node<"vec2">): Node<"float"> {
  const g = xz.div(BLOCK);
  const cell = floor(g);
  const f = g.sub(cell);
  const i = int(cell.x);
  const j = int(cell.y);
  const near = mix(mottleHash(i, j), mottleHash(i.add(1), j), f.x);
  const far = mix(mottleHash(i, j.add(1)), mottleHash(i.add(1), j.add(1)), f.x);
  return mix(near, far, f.y).mul(MOTTLE_SPAN).add(MOTTLE_LO);
}

/** `macroHash` of the GLSL: one hash makes both fields, 16 bits each. */
function macroHash(a: Node<"int">, b: Node<"int">): Node<"vec2"> {
  const bits = latticeBits(a, b, MACRO_HASH_SALT, HASH_FIRST, HASH_SECOND);
  return vec2(float(bits.shiftRight(16)), float(bits.bitAnd(0xffff))).div(HALF_RANGE);
}

/** `macroOctave` of the GLSL: smooth value noise over cells of `cell` metres. */
function macroOctave(xz: Node<"vec2">, cell: number, salt: number): Node<"vec2"> {
  const g = xz.div(cell);
  const base = floor(g);
  const local = g.sub(base);
  const f = local.mul(local).mul(float(3).sub(local.mul(2)));
  const i = int(base.x).add(salt);
  const j = int(base.y);
  const near = mix(macroHash(i, j), macroHash(i.add(1), j), f.x);
  const far = mix(macroHash(i, j.add(1)), macroHash(i.add(1), j.add(1)), f.x);
  return mix(near, far, f.y);
}

/** `macroTint` of the GLSL: the wide-scale ground tint, a brightness and a warm or cool shift. */
function macroTint(xz: Node<"vec2">): Node<"vec3"> {
  const noise = macroOctave(xz, MACRO_CELL, 0).mul(MACRO_COARSE_SHARE).add(macroOctave(xz, MACRO_CELL_FINE, MACRO_FINE_SALT).mul(MACRO_FINE_SHARE));
  const swing = smoothstep(MACRO_BAND_FROM, MACRO_BAND_TO, noise).mul(2).sub(1);
  return vec3(float(1).add(swing.y.mul(MACRO_HUE)), float(1).add(swing.y.mul(MACRO_HUE * 0.2)), float(1).sub(swing.y.mul(MACRO_HUE * 1.2))).mul(float(1).add(swing.x.mul(MACRO_BRIGHT)));
}

/** Multiplies the diffuse colour after the stock setup has made it (`color_fragment` of the GLSL). */
function afterDiffuse(node: NodeMaterial, tint: () => Node<"vec3">): void {
  const stockDiffuse = node.setupDiffuseColor.bind(node);
  node.setupDiffuseColor = (builder) => {
    stockDiffuse(builder);
    diffuseColor.rgb.mulAssign(tint());
  };
}

/** The opaque ground layers' lift toward the camera along the view ray, so they stay where they are on screen. */
function liftNodes(node: NodeMaterial): void {
  node.setupModelViewProjection = () => cameraProjectionMatrix.mul(vec4(positionView.mul(max(float(1).sub(float(GROUND_LIFT_M).div(length(positionView))), 0)), 1));
}

/** The terrain's mottle by block, darkening in a pit, and (natural ground) the macro tint, from the mesh's own position as the GLSL reads it. */
function mottleNodes(node: NodeMaterial, source: THREE.Material): void {
  const natural = !PAVED_MATERIALS.includes(source.userData.materialClass as MaterialId);
  afterDiffuse(node, () => {
    const pit = float(1).sub(smoothstep(0, PIT_DEPTH, positionGeometry.y.negate()).mul(PIT_DARK));
    const factor = mottle(positionGeometry.xz).mul(pit);
    return natural ? macroTint(positionGeometry.xz).mul(factor) : vec3(factor);
  });
}

function macroNodes(node: NodeMaterial): void {
  afterDiffuse(node, () => macroTint(positionGeometry.xz));
}

/** What a texture node with no uv of its own is given while a paving material builds: the ground's xz in slab lengths on a slab's top, the geometry's own uv elsewhere. */
function pavingUv(texture: { value: { channel: number } }): Node<"vec2"> {
  const top = normalGeometry.y.greaterThan(TOP_NORMAL_Y);
  return vertexStage(select(top, positionWorld.xz.div(GROUND_METRES.slab), uv(texture.value.channel)));
}

/** The brick bond's colour on the ground point, `PAVING_BRICK_FRAGMENT` of the GLSL; the derivatives it needs are taken in uniform control flow, so it is a select, not a branch. */
function brickColour(ground: Node<"vec2">): Node<"vec3"> {
  const size = vec2(BRICK.length, BRICK.height);
  const row = ground.div(size);
  const bond = vec2(row.x.add(floor(row.y).mul(0.5)), row.y);
  const within = fract(bond);
  const toEdge = min(within, float(1).sub(within)).mul(size);
  const joint = float(1).sub(step(BRICK.joint / 2, min(toEdge.x, toEdge.y)));
  const wander = fract(sin(dot(floor(bond), vec2(...WANDER_DOT))).mul(WANDER_SCALE));
  const brick = vec3(...BRICK.colour).mul(float(1 - BRICK_WANDER).add(wander.mul(2 * BRICK_WANDER)));
  const spread = fwidth(bond);
  const blur = smoothstep(BOND_FADE[0], BOND_FADE[1], max(spread.x, spread.y));
  return mix(mix(brick, vec3(...BRICK.mortar), joint), vec3(...BRICK.mean), blur);
}

/** three's typings leave a builder's context unknown; the context is the plain object the nodes read `getUV` and the like from. */
function hasPlainContext(builder: NodeBuilder): builder is NodeBuilder & { context: Record<string, unknown> } {
  return typeof builder.context === "object" && builder.context !== null;
}

/** A sidewalk slab: the top's maps read the ground point it covers, and a brick course (`userData.pavingBrick`) replaces the top's colour with the bond. */
function pavingNodes(node: NodeMaterial): void {
  const stockSetup = node.setup.bind(node);
  node.setup = (builder: NodeBuilder) => {
    if (hasPlainContext(builder)) builder.context.getUV = pavingUv;
    stockSetup(builder);
  };
  const stockDiffuse = node.setupDiffuseColor.bind(node);
  node.setupDiffuseColor = (builder) => {
    stockDiffuse(builder);
    const topFace = vertexStage(select(normalGeometry.y.greaterThan(TOP_NORMAL_Y), float(1), float(0)));
    const bond = brickColour(positionWorld.xz);
    const laid = materialProperty("userData.pavingBrick", "float").greaterThan(0.5).and(topFace.greaterThan(0.5));
    diffuseColor.rgb.assign(select(laid, bond, diffuseColor.rgb));
  };
}

/** Gives the ground, nature, water and fountain patches their node graphs; called when the WebGPU path boots. */
export function provideGroundNodes(): void {
  GROUND_LIFT_NODE_PATCH.provide(liftNodes);
  MOTTLE_NODE_PATCH.provide(mottleNodes);
  MACRO_NODE_PATCH.provide(macroNodes);
  PAVING_NODE_PATCH.provide(pavingNodes);
  provideNatureNodes();
  provideWaterNodes();
  provideFountainNodes();
}
