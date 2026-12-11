import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { NodeFrame, type NodeBuilder } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { makeSirenMaterial } from "../vehicle/car-materials.ts";
import { installNodePatches } from "./webgpu-boot.ts";
import { bindingProblems, buildAcrossYields, buildAsDrawn, shaderRenderer } from "./wgsl-build.test-util.ts";

stubBrowser();

function emissiveTexel(filter: THREE.MagnificationTextureFilter): THREE.DataTexture {
  const texture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  texture.minFilter = texture.magFilter = filter;
  texture.needsUpdate = true;
  return texture;
}

describe("given a nearest emissive mask (the light bar) and a filtered emissive picture, drawn by one renderer", () => {
  // mutation: sed -i 's/readWithoutSampler(builder, Reflect.get(builder.material, property)) ? DATA : FILTERED/FILTERED/' src/game/present/slot-nodes.ts
  it("when the picture's material is built across yields while the mask's and the picture's own draws run between them, then every sampled texture has its sampler declared and every binding is the layout's kind", async () => {
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const mask = makeSirenMaterial();
    mask.vertexColors = false;
    const picture = new THREE.MeshStandardMaterial({ emissive: 0xffffff, emissiveMap: emissiveTexel(THREE.LinearFilter) });
    const maskMesh = new THREE.Mesh(new THREE.PlaneGeometry(), mask);
    const pictureMesh = new THREE.Mesh(new THREE.PlaneGeometry(), picture);
    const drawn = [buildAsDrawn(renderer, maskMesh, mask), buildAsDrawn(renderer, pictureMesh, picture)];
    const frame = new NodeFrame();
    const drawBetween = (yielded: number): void => {
      const which = yielded % 2;
      const mesh = which === 0 ? maskMesh : pictureMesh;
      Object.assign(frame, { renderer, object: mesh, material: mesh.material, camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene(), renderId: 100 + yielded, frameId: 100 + yielded });
      const nodes: unknown = Reflect.get(drawn[which]!, "updateNodes");
      if (!Array.isArray(nodes)) throw new Error("the node builder lists no update nodes");
      for (const node of nodes) frame.updateNode(node);
    };
    const built: NodeBuilder = await buildAcrossYields(renderer, new THREE.Mesh(new THREE.PlaneGeometry(), picture), picture, drawBetween);
    expect(bindingProblems(built)).toHaveLength(0);
    expect(Reflect.get(built, "fragmentShader"), "the picture is read through a sampler").toMatch(/textureSample\( \w+, \w+_sampler,/);
  });
});
