import * as THREE from "three";
import { abs, normalGeometry, select, texture, uniform, uv, vec4, vertexStage } from "three/tsl";
import type { NodeMaterial } from "three/webgpu";
import { instanceScale } from "../vehicle/node-parts.ts";
import { CARDBOARD_TILE_METRES, CARDBOARD_TILE_NODE_PATCH } from "./cardboard-art.ts";

const HALF = 0.5;

/** The map's uv with each face's metres counted: the texture repeats once per `CARDBOARD_TILE_METRES`, centred on the face (the GLSL's `vMapUv`). Cardboard is only ever drawn instanced. */
function tiledMapUv() {
  const box = instanceScale();
  const faceAxis = abs(normalGeometry);
  const faceMetres = select(faceAxis.x.greaterThan(HALF), box.zy, select(faceAxis.y.greaterThan(HALF), box.xz, box.xy));
  return vertexStage(uv().sub(HALF).mul(faceMetres).div(CARDBOARD_TILE_METRES).add(HALF));
}

function tileMapPerMetre(node: NodeMaterial, source: THREE.Material): void {
  if (!(source instanceof THREE.MeshStandardMaterial) || source.map === null) return;
  const sample = texture(source.map, tiledMapUv());
  node.colorNode = vec4(sample.rgb.mul(uniform(source.color)), sample.a);
}

/** Gives the cardboard patch its node graph; called when the WebGPU path boots. */
export function provideCardboardNodes(): void {
  CARDBOARD_TILE_NODE_PATCH.provide(tileMapPerMetre);
}
