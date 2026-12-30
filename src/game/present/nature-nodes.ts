import * as THREE from "three";
import { abs, diffuseColor, faceDirection, float, floor, fract, If, int, ivec2, max, min, mix, normalWorld, positionGeometry, positionWorld, pow, select, smoothstep, texture, vec2, vec3, vec4 } from "three/tsl";
import type { Node, NodeMaterial } from "three/webgpu";
import { MAT } from "../kernel/material-ids.ts";
import { asNode } from "../vehicle/car-look-stack.ts";
import { vertexClass } from "../vehicle/material-class-nodes.ts";
import { materialProperty } from "../vehicle/node-parts.ts";
import { followNumber, latticeBits, unitHash } from "./lattice-nodes.ts";
import {
  AO_FLOOR,
  AO_FROM,
  AO_TO,
  BARK_FLAKE,
  COVER_BREAKUP,
  COVER_FROM,
  COVER_LEAF,
  COVER_STONE,
  COVER_TO,
  DUST,
  GRAIN_BRIGHT,
  GRAIN_CELL,
  LEAF_ALPHA_TEST,
  LEAF_BRIGHT,
  LEAF_CELL,
  LEAF_DARK,
  LEAF_DEPTH_NODE_PATCH,
  LEAF_NODE_PATCH,
  MOSS,
  NATURE_HASH_SECOND,
  NATURE_LOOK,
  NATURE_NODE_PATCH,
  PATCH_CELL,
  PATCH_HUE,
} from "./nature-look.ts";

/** The hash's salt, that of the GLSL `natureHash`. */
const HASH_SALT = 2654435769;
/** A vertex's class id is stored as a float: half a unit added before the cast rounds it to the integer it stands for. */
const CLASS_ROUNDING = 0.5;
/** The GLSL's chroma band (a leaf's green against a stone's grey) over which dust gives way to moss, and the noise's two offsets in the leaf clumps (the second also in the bark's flakes). */
const CHROMA_FROM = 0.04;
const CHROMA_TO = 0.16;
const LEAF_SKEW = 0.71;
const LEAF_SECOND_SCALE = 1.9;
const LEAF_SECOND_OFFSET = 3.1;

const look = followNumber(NATURE_LOOK);

/** Value noise on the integer lattice, `natureNoise` of the GLSL. */
function natureNoise(p: Node<"vec2">): Node<"float"> {
  const local = fract(p);
  const f = local.mul(local).mul(float(3).sub(local.mul(2)));
  const cell = ivec2(floor(p));
  const corner = (dx: number, dy: number) => unitHash(latticeBits(cell.x.add(dx), cell.y.add(dy), HASH_SALT, NATURE_HASH_SECOND));
  return mix(mix(corner(0, 0), corner(1, 0), f.x), mix(corner(0, 1), corner(1, 1), f.x), f.y);
}

const isLeafFragment = int(vertexClass.add(CLASS_ROUNDING)).equal(MAT.CONIFER_FOLIAGE);
const isBarkFragment = int(vertexClass.add(CLASS_ROUNDING)).equal(MAT.TREE_BARK);
const isSoilFragment = int(vertexClass.add(CLASS_ROUNDING)).equal(MAT.HAY);

/** The nature look's colour: tint noise, dust and moss on upward faces, then the foot's shade; the first two only where the tier draws them. */
function shadeNature(): void {
  const world = positionWorld;
  // Taken before the branch: the lighting reads the same normal, and its derivatives stay out of the tier's branch.
  const up = normalWorld.normalize().toVar();
  If(look.greaterThan(0.5), () => {
    const axes = pow(abs(up), vec3(4));
    const weights = axes.div(axes.x.add(axes.y).add(axes.z));
    const grain = weights.x.mul(natureNoise(world.zy.div(GRAIN_CELL))).add(weights.y.mul(natureNoise(world.xz.div(GRAIN_CELL)))).add(weights.z.mul(natureNoise(world.xy.div(GRAIN_CELL)))).toVar();
    const patch = natureNoise(world.xz.div(PATCH_CELL)).toVar();
    const swing = patch.sub(0.5).mul(PATCH_HUE);
    diffuseColor.rgb.mulAssign(float(1).add(grain.sub(0.5).mul(GRAIN_BRIGHT)).mul(vec3(float(1).add(swing), 1, float(1).sub(swing))));
    const chroma = max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b).sub(min(min(diffuseColor.r, diffuseColor.g), diffuseColor.b));
    const cover = smoothstep(COVER_FROM, COVER_TO, up.y.add(grain.sub(0.5).mul(COVER_BREAKUP))).mul(mix(float(COVER_STONE), float(COVER_LEAF), smoothstep(CHROMA_FROM, CHROMA_TO, chroma)));
    const covering = mix(vec3(...DUST), vec3(...MOSS), smoothstep(0.4, 0.6, patch)).mul(float(0.7).add(grain.mul(0.6)));
    diffuseColor.rgb.assign(mix(diffuseColor.rgb, covering, select(isLeafFragment.or(isSoilFragment), float(0), cover)));
  });
  diffuseColor.rgb.mulAssign(mix(float(AO_FLOOR), float(1), smoothstep(AO_FROM, AO_TO, positionGeometry.y)));
}

function natureNodes(node: NodeMaterial): void {
  const stockDiffuse = node.setupDiffuseColor.bind(node);
  node.setupDiffuseColor = (builder) => {
    stockDiffuse(builder);
    shadeNature();
  };
}

/** The leaf clump pattern at a world point (0 to 1), `leafClumpAt` of the GLSL. */
function leafClump(world: Node<"vec3">): Node<"float"> {
  const p = world.div(LEAF_CELL);
  return natureNoise(p.xz.add(p.y.mul(LEAF_SKEW))).mul(0.5).add(natureNoise(p.zy.mul(LEAF_SECOND_SCALE).add(LEAF_SECOND_OFFSET)).mul(0.5));
}

/** The bark's flakes at a world point (0 to 1), `barkFlakeAt` of the GLSL. */
function barkFlake(world: Node<"vec3">): Node<"float"> {
  const p = world.div(vec3(BARK_FLAKE.across, BARK_FLAKE.tall, BARK_FLAKE.across));
  return natureNoise(vec2(p.x.add(p.z), p.y)).mul(0.5).add(natureNoise(vec2(p.x.sub(p.z), p.y.mul(LEAF_SECOND_SCALE).add(LEAF_SECOND_OFFSET))).mul(0.5));
}

/** Leaves: the atlas colours leaf-class fragments only (bark and soil keep the material's own colour), their bent normal is the same on both faces, and they clump in light and dark. */
function leafNodes(node: NodeMaterial, source: THREE.Material): void {
  if (source instanceof THREE.MeshStandardMaterial && source.map !== null) {
    const atlas = texture(source.map);
    const leafShare = select(isLeafFragment, float(1), float(0));
    node.colorNode = vec4(mix(vec3(1), atlas.rgb, leafShare).mul(materialProperty("color", "color")), mix(float(1), atlas.a, leafShare));
  }
  const stockDiffuse = node.setupDiffuseColor.bind(node);
  node.setupDiffuseColor = (builder) => {
    stockDiffuse(builder);
    If(isLeafFragment, () => {
      diffuseColor.rgb.mulAssign(mix(float(LEAF_DARK), float(LEAF_BRIGHT), leafClump(positionWorld)));
    }).ElseIf(look.greaterThan(0.5).and(isBarkFragment), () => {
      diffuseColor.rgb.mulAssign(mix(vec3(...BARK_FLAKE.dark), vec3(...BARK_FLAKE.light), smoothstep(BARK_FLAKE.from, BARK_FLAKE.to, barkFlake(positionWorld))));
    });
  };
  const stockNormal = node.setupNormal.bind(node);
  // three turned the normal to the face seen; a leaf's is turned back. The normal stays out of the select: its derivatives have no value in a branch a quad's lanes split.
  node.setupNormal = () => asNode(stockNormal(), "vec3").mul(select(isLeafFragment, faceDirection, float(1)));
}

/** The leaf shadow depth's cut: leaf-class fragments are dropped below the atlas's alpha test. */
function leafDepthNodes(node: NodeMaterial, source: THREE.Material): void {
  if (!(source instanceof THREE.MeshDepthMaterial) || source.map === null) return;
  // The atlas is read for every fragment and weighed, never branched: a read in non-uniform flow has no defined mip level.
  const kept = mix(float(1), float(texture(source.map).a.greaterThan(LEAF_ALPHA_TEST)), select(isLeafFragment, float(1), float(0)));
  node.maskNode = kept.greaterThan(0.5);
}

/** Gives the nature, leaf and leaf-depth patches their node graphs; called when the WebGPU path boots. */
export function provideNatureNodes(): void {
  NATURE_NODE_PATCH.provide(natureNodes);
  LEAF_NODE_PATCH.provide(leafNodes);
  LEAF_DEPTH_NODE_PATCH.provide(leafDepthNodes);
}
