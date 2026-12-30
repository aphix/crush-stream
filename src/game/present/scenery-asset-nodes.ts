import * as THREE from "three";
import { attribute, cross, dFdx, dFdy, diffuseColor, faceDirection, Fn, float, normalize, normalView, normalViewGeometry, positionGeometry, positionLocal, positionView, reflect, select, smoothstep, texture, uniform, uv, varying, vec2, vec4, vertexStage } from "three/tsl";
import { MeshStandardNodeMaterial, type Node, type NodeBuilder, type NodeMaterial } from "three/webgpu";
import { followDraw, layered, mapNormal } from "./draw-nodes.ts";
import { ASSET_FIT, ASSET_LAYER, ASSET_RECT, ASSET_REPEAT, SPRITE_NODE_PATCH, TILE_FEATHER, TILE_NODE_PATCH, TILE_SOURCES } from "./scenery-assets-art.ts";
import { layMapNormal } from "../vehicle/material-class-nodes.ts";
import { instanceMatrix, materialProperty } from "../vehicle/node-parts.ts";
import { carryToPrevious } from "./velocity-nodes.ts";

const FLAT = THREE.InterpolationSamplingType.FLAT;

/** The map of the standard material being drawn (the atlas replaces the stand-in once it loads). */
const mapOf = (material: THREE.Material): THREE.Texture | undefined => (material instanceof THREE.MeshStandardMaterial ? (material.map ?? undefined) : undefined);
const normalMapOf = (material: THREE.Material): THREE.Texture | undefined => (material instanceof THREE.MeshStandardMaterial ? (material.normalMap ?? undefined) : undefined);
const normalScaleOf = (material: THREE.Material): number | undefined => (material instanceof THREE.MeshStandardMaterial ? material.normalScale.x : undefined);

/** A direction along the instance's own axis `axis` of an instanced mesh, else the plain axis. */
const instanceAxis = (builder: NodeBuilder, axis: Node<"vec4">): Node<"vec3"> => (builder.object instanceof THREE.InstancedMesh ? instanceMatrix().mul(axis).xyz : axis.xyz);

/**
 * A sprite family's graph: the cell's rect replaces the whole-picture uv, the colour is the atlas's, the quad is widened before the instance matrix scales it, and the relief normal is read
 * at the cell with a back face reflected about the quad's plane (three would negate the bent normal whole, which turns its upward lean down).
 */
function spriteNodes(node: NodeMaterial, source: THREE.Material): void {
  if (!(source instanceof THREE.MeshStandardMaterial) || source.map === null || !(node instanceof MeshStandardNodeMaterial)) return;
  const rect = attribute(ASSET_RECT, "vec4");
  const fit = attribute(ASSET_FIT, "vec2");
  const cellUv = vertexStage(rect.xy.add(uv(0).mul(rect.zw)));
  const atlas = followDraw(texture(source.map, cellUv), mapOf);
  node.colorNode = vec4(atlas.rgb.mul(materialProperty("color", "color")), atlas.a);
  // The GLSL widens before the instance matrix: after it, the widening is carried along the matrix's own x and z axes.
  node.positionNode = Fn((builder) => {
    const widening = instanceAxis(builder, vec4(1, 0, 0, 0))
      .mul(fit.x.sub(1).mul(positionGeometry.x))
      .add(instanceAxis(builder, vec4(0, 0, 1, 0)).mul(fit.y.sub(1).mul(positionGeometry.z)));
    carryToPrevious(builder, widening);
    return positionLocal.add(widening);
  })();
  if (source.normalMap === null) return;
  node.normalMap = null;
  const quad = normalize(cross(dFdx(positionView), dFdy(positionView)));
  const surface = select(faceDirection.lessThan(0), reflect(normalViewGeometry, quad), normalViewGeometry);
  const relief = followDraw(texture(source.normalMap, cellUv), normalMapOf);
  const scale = followDraw(uniform(source.normalScale.x), normalScaleOf);
  // The picture's tangents turn with the face, as three's do on a two-sided surface.
  layMapNormal(node, mapNormal(relief, scale.mul(faceDirection), cellUv, surface));
}

/** A tile patch's graph: the family's layered colour on the patch's repeats, feathered at its edge, and the layered relief normal. */
function tileNodes(node: NodeMaterial, source: THREE.Material): void {
  const info = TILE_SOURCES.get(source);
  if (info === undefined || !(node instanceof MeshStandardNodeMaterial)) return;
  const layer = varying(attribute(ASSET_LAYER, "float")).setInterpolation(FLAT);
  const layerIndex = layer.add(0.5).toInt();
  const repeatUv = vertexStage(uv(0).mul(attribute(ASSET_REPEAT, "vec2")));
  const colour = layered(info.colour.value, (material) => TILE_SOURCES.get(material)?.colour.value);
  const relief = layered(info.normal.value, (material) => TILE_SOURCES.get(material)?.normal.value);
  node.map = null;
  const stockDiffuse = node.setupDiffuseColor.bind(node);
  node.setupDiffuseColor = (builder) => {
    stockDiffuse(builder);
    const edge = smoothstep(vec2(0), vec2(TILE_FEATHER), uv(0).min(float(1).sub(uv(0))));
    const texel = colour(repeatUv, layerIndex).toVar();
    diffuseColor.assign(diffuseColor.mul(vec4(texel.rgb, texel.a.mul(edge.x).mul(edge.y))));
  };
  if (!(source instanceof THREE.MeshStandardMaterial) || source.normalMap === null) return;
  node.normalMap = null;
  const scale = followDraw(uniform(info.normalScale.x), (material) => TILE_SOURCES.get(material)?.normalScale.x);
  layMapNormal(node, mapNormal(relief(repeatUv, layerIndex), scale, repeatUv, normalView));
}

/** Gives the scenery sprite and tile patches their node graphs; called with the facades'. */
export function provideSceneryAssetNodes(): void {
  SPRITE_NODE_PATCH.provide(spriteNodes);
  TILE_NODE_PATCH.provide(tileNodes);
}
