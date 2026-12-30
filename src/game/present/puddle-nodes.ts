import type * as THREE from "three";
import { cameraViewMatrix, diffuseColor, float, Fn, If, int, materialRoughness, mix, mx_noise_float, normalize, normalWorldGeometry, positionWorld, select, smoothstep, vec3 } from "three/tsl";
import { MeshStandardNodeMaterial, type NodeMaterial } from "three/webgpu";
import type { MaterialId } from "../kernel/material-ids.ts";
import { asNode, followed, normalBeforeLayers } from "../vehicle/car-look-stack.ts";
import { MATERIAL_WET } from "../vehicle/material-class.ts";
import { vertexClass } from "../vehicle/material-class-nodes.ts";
import { isOneOf } from "../vehicle/node-parts.ts";
import { SURFACES } from "../world/catalog.ts";
import { PUDDLES } from "./puddles.ts";
import { PAVED_MATERIALS } from "./track-mesh.ts";

/** Pools per metre across, and the finer wave that frays their edges, with its share. */
const POOL_FREQUENCY = 0.16;
const FRAY = { frequency: 0.9, share: 0.05 } as const;
/** Water stands where the noise (0..1) is over the first, and covers the ground from the second: about a sixth of it. */
const SHORE = [0.56, 0.66] as const;
/** On ground not wet through the shore stands this much higher at the driest, so pools begin in the lowest places and grow as it rains. */
const DRY_SHORE = 0.2;
/** The ground holds water from this level (its normal's upward part) to this: not on a bank. */
const LEVEL = [0.97, 0.995] as const;
const WATER_ROUGHNESS = 0.03;
/** What water takes off the colour of the ground under it. */
const WATER_DARK = 0.45;
/** The unpaved patches painted into a paved terrain (a lawn, a bed): rain soaks in there. */
const SOAKS = Object.values(SURFACES).filter((surface) => !surface.paved).map((surface) => surface.patch);
/** A vertex's registry id is stored as a float: half a unit added before the cast rounds it. */
const ID_ROUNDING = 0.5;

/**
 * Standing water on wet pavement: smooth, dead flat and dark, so it mirrors what the ground's environment shows (the street, `STREET.onRoad`). Over what the surface's own look has set
 * (its patches come first). Dry, or with `PUDDLES` 0, no noise is read.
 */
export function puddleNodes(node: NodeMaterial, source: THREE.Material): void {
  if (!(node instanceof MeshStandardNodeMaterial) || !PAVED_MATERIALS.includes(source.userData.materialClass as MaterialId)) return;
  const wet = followed(MATERIAL_WET);
  const holds = select(isOneOf(int(vertexClass.add(ID_ROUNDING)), SOAKS), float(0), float(1));
  const standing = wet.mul(followed(PUDDLES)).mul(smoothstep(LEVEL[0], LEVEL[1], normalWorldGeometry.y)).mul(holds);
  const pool = Fn(() => {
    const water = float(0).toVar();
    If(standing.greaterThan(0), () => {
      const at = positionWorld.xz;
      const lie = mx_noise_float(at.mul(POOL_FREQUENCY)).mul(0.5).add(0.5).add(mx_noise_float(at.mul(FRAY.frequency)).mul(FRAY.share));
      const shore = float(1).sub(wet).mul(DRY_SHORE);
      water.assign(smoothstep(SHORE[0], SHORE[1], lie.sub(shore)).mul(standing));
    });
    return water;
  })();
  node.roughnessNode = mix(asNode(node.roughnessNode ?? materialRoughness, "float"), float(WATER_ROUGHNESS), pool);
  node.normalNode = normalize(mix(asNode(node.normalNode ?? normalBeforeLayers(), "vec3"), cameraViewMatrix.transformDirection(vec3(0, 1, 0)), pool));
  const stockDiffuse = node.setupDiffuseColor.bind(node);
  node.setupDiffuseColor = (builder) => {
    stockDiffuse(builder);
    diffuseColor.rgb.mulAssign(float(1).sub(pool.mul(WATER_DARK)));
  };
}
