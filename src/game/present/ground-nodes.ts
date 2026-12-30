import * as THREE from "three";
import { cameraProjectionMatrix, diffuseColor, dot, float, floor, fract, fwidth, int, length, max, min, mix, normalGeometry, normalView, positionGeometry, positionView, positionWorld, select, sin, smoothstep, step, texture, uv, vec2, vec3, vec4, vertexStage } from "three/tsl";
import { MeshStandardNodeMaterial, type Node, type NodeBuilder, type NodeMaterial } from "three/webgpu";
import type { MaterialId } from "../kernel/material-ids.ts";
import { GROUND_LIFT_M, GROUND_LIFT_NODE_PATCH } from "../scenes/ground-stack.ts";
import { layMapColour, layMapNormal } from "../vehicle/material-class-nodes.ts";
import { materialProperty } from "../vehicle/node-parts.ts";
import { followDraw, mapNormal } from "./draw-nodes.ts";
import { isDressed, ULTRA_REPEAT } from "./ultra/ultra-patch.ts";
import { provideFountainNodes } from "./fountain-nodes.ts";
import { BOND_FADE, BRICK, BRICK_WANDER, GROUND_METRES, PAVING_NODE_PATCH } from "./ground-relief.ts";
import { latticeBits, unitHash } from "./lattice-nodes.ts";
import { provideNatureNodes } from "./nature-nodes.ts";
import {
  BLOCK,
  MACRO_BRIGHT,
  MACRO_CELL,
  MACRO_CELL_FINE,
  MACRO_HASH_SALT,
  MACRO_BLUE_HUE,
  MACRO_GREEN_HUE,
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

/** The macro hash's two fields are 16 bits each. */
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
  return unitHash(latticeBits(a, b, MOTTLE_HASH_SALT));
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
  const bits = latticeBits(a, b, MACRO_HASH_SALT);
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
  return vec3(float(1).add(swing.y.mul(MACRO_HUE)), float(1).add(swing.y.mul(MACRO_GREEN_HUE)), float(1).sub(swing.y.mul(MACRO_BLUE_HUE))).mul(float(1).add(swing.x.mul(MACRO_BRIGHT)));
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

/** The brick bond's colour on the ground point, `PAVING_BRICK_FRAGMENT` of the GLSL. The pixel's spread is a variable taken here, before the caller's select becomes a branch, so the derivative stays out of it. */
function brickColour(ground: Node<"vec2">): Node<"vec3"> {
  const size = vec2(BRICK.length, BRICK.height);
  const row = ground.div(size);
  const bond = vec2(row.x.add(floor(row.y).mul(0.5)), row.y);
  const within = fract(bond);
  const toEdge = min(within, float(1).sub(within)).mul(size);
  const joint = float(1).sub(step(BRICK.joint / 2, min(toEdge.x, toEdge.y)));
  const wander = fract(sin(dot(floor(bond), vec2(...WANDER_DOT))).mul(WANDER_SCALE));
  const brick = vec3(...BRICK.colour).mul(float(1 - BRICK_WANDER).add(wander.mul(2 * BRICK_WANDER)));
  const spread = fwidth(bond).toVar();
  const blur = smoothstep(BOND_FADE[0], BOND_FADE[1], max(spread.x, spread.y)).toVar();
  return mix(mix(brick, vec3(...BRICK.mortar), joint), vec3(...BRICK.mean), blur);
}

/** three's typings leave a builder's context unknown; the context is the plain object the nodes read `getUV` and the like from. */
function hasPlainContext(builder: NodeBuilder): builder is NodeBuilder & { context: Record<string, unknown> } {
  return typeof builder.context === "object" && builder.context !== null;
}

/**
 * A sidewalk slab: the top's maps read the ground point it covers (one varying carries the uv and whether the face is a top, shared by every map), and a brick course
 * (`userData.pavingBrick`) replaces the top's colour with the bond. The relief's tangent frame is taken from that same uv: three's own frame reads the mesh's uv, which a
 * slab's box stretches to its own size and turns with its yaw, so its bumps would be lit from another side than the ground's.
 */
function pavingNodes(node: NodeMaterial, source: THREE.Material): void {
  const top = normalGeometry.y.greaterThan(TOP_NORMAL_Y);
  const slab: Node<"vec3"> = vertexStage(vec3(select(top, positionWorld.xz.div(GROUND_METRES.slab), uv(0)), select(top, float(1), float(0))));
  const stockSetup = node.setup.bind(node);
  node.setup = (builder: NodeBuilder) => {
    if (hasPlainContext(builder)) builder.context.getUV = () => slab.xy;
    stockSetup(builder);
  };
  if (node instanceof MeshStandardNodeMaterial && source instanceof THREE.MeshStandardMaterial && source.normalMap !== null) {
    // The slab's map repeats once over its uv (`specOf(SLAB, ...)`), so the uv is the map's own; a photograph of Ultra's tiles over it, which the context the other maps have it from does not say here.
    const tiled = isDressed(source) ? slab.xy.mul(materialProperty(`userData.${ULTRA_REPEAT}`, "float")) : slab.xy;
    const texel = followDraw(texture(source.normalMap).sample(tiled), (material) => (material instanceof THREE.MeshStandardMaterial ? (material.normalMap ?? undefined) : undefined));
    node.normalMap = null;
    layMapNormal(node, mapNormal(texel, materialProperty("normalScale.x", "float"), slab.xy, normalView));
  }
  layMapColour(node, () => {
    const bond = brickColour(positionWorld.xz);
    const laid = materialProperty("userData.pavingBrick", "float").greaterThan(0.5).and(slab.z.greaterThan(0.5));
    diffuseColor.rgb.assign(select(laid, bond, diffuseColor.rgb));
  });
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
