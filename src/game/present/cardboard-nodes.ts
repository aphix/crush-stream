import * as THREE from "three";
import { abs, Fn, normalGeometry, select, texture, uv, vec3, vec4, vertexStage } from "three/tsl";
import type { Node, NodeMaterial } from "three/webgpu";
import { instanceScale, materialProperty } from "../vehicle/node-parts.ts";
import { CARDBOARD_TILE_METRES, CARDBOARD_TILE_NODE_PATCH } from "./cardboard-art.ts";

const HALF = 0.5;

/** The uv of the instanced face with each face's metres counted: the texture repeats once per `CARDBOARD_TILE_METRES`, centred on the face. */
function tiled(mapUv: Node<"vec2">): Node<"vec2"> {
  const box = instanceScale();
  const faceAxis = abs(normalGeometry);
  const faceMetres = select(faceAxis.x.greaterThan(HALF), box.zy, select(faceAxis.y.greaterThan(HALF), box.xz, box.xy));
  return mapUv.sub(HALF).mul(faceMetres).div(CARDBOARD_TILE_METRES).add(HALF);
}

/** A material's map uv (`vMapUv` of the GLSL: its channel's uv through the map's matrix), tiled per metre when the object is instanced. */
function mapUvOf(channel: number) {
  const mapMatrix = materialProperty("map.matrix", "mat3");
  return Fn((builder) => {
    const own = mapMatrix.mul(vec3(uv(channel), 1)).xy;
    return vertexStage(builder.object instanceof THREE.InstancedMesh ? tiled(own) : own);
  })();
}

function tileMapPerMetre(node: NodeMaterial, source: THREE.Material): void {
  if (!(source instanceof THREE.MeshStandardMaterial) || source.map === null) return;
  const sample = texture(source.map, mapUvOf(source.map.channel));
  // Materials of one cache key share this graph, so the texture and colour are those of the material being drawn.
  sample.onObjectUpdate(({ material }) => {
    if (material instanceof THREE.MeshStandardMaterial && material.map !== null) sample.value = material.map;
  });
  node.colorNode = vec4(sample.rgb.mul(materialProperty("color", "color")), sample.a);
}

/** Gives the cardboard patch its node graph; called when the WebGPU path boots. */
export function provideCardboardNodes(): void {
  CARDBOARD_TILE_NODE_PATCH.provide(tileMapPerMetre);
}
