import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { NodeMaterial } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { FadeDoors } from "./fade-doors.ts";
import { provideNodePatches } from "./node-patches.ts";
import { installNodePatches } from "./webgpu-boot.ts";
import { buildShader, litScene, shaderRenderer } from "./wgsl-build.test-util.ts";

stubBrowser();
beforeAll(provideNodePatches);

const NOISE = /fract\(\s*\(?\s*52\.9829189/;

describe("given a door a thing fades behind", () => {
  const thing = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  const doors = new FadeDoors(() => [thing]);
  const material = doors.mesh.material as THREE.MeshBasicMaterial;

  // mutation: sed -i 's/colorWrite: false/colorWrite: true/' src/game/present/fade-doors.ts
  it("when it is drawn, then it writes depth and no colour, after the sky and before the thing", () => {
    doors.begin();
    doors.add(new THREE.Vector3(3, 0, 0), new THREE.Quaternion(), new THREE.Vector3(1, 2, 1), 0.5);
    doors.end();
    expect([material.colorWrite, material.depthWrite, material.transparent]).toEqual([false, true, false]);
    expect(doors.mesh.renderOrder, "after the sky").toBeGreaterThan(2e9);
    expect(thing.renderOrder, "the thing after it").toBeGreaterThan(doors.mesh.renderOrder);
    doors.begin();
    doors.end();
    expect([doors.mesh.visible, thing.renderOrder], "with nothing fading").toEqual([false, 0]);
  });

  // mutation: sed -i 's/>= vColor.r) discard;/>= 2.0) discard;/' src/game/present/fade-doors.ts
  it("when WebGL compiles it, then a pixel is let through by the noise against the instance's share", () => {
    const shader = { vertexShader: "", fragmentShader: "#include <color_fragment>", uniforms: {} };
    material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
    expect(shader.fragmentShader).toMatch(NOISE);
    expect(shader.fragmentShader).toContain(">= vColor.r) discard;");
  });

  // mutation: sed -i 's/noise.lessThan(instanceColor.r)/noise.lessThan(2)/' src/game/present/fade-nodes.ts
  it("when WebGPU builds it, then its fragment cuts by the same noise against the same share", () => {
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const node = renderer.library.fromMaterial(material);
    must(node instanceof NodeMaterial, "a node material");
    const { fragment } = buildShader(renderer, doors.mesh, node, litScene(renderer));
    expect(fragment).toMatch(/52\.9829189[^;]*< vInstanceColor\.x[^;{]*\{\s*discard;/);
  });
});
