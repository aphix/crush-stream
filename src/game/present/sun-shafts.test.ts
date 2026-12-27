import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { QuadMesh, NodeMaterial, RTTNode } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { drawNextFrame, standInRenderer } from "./gpu-device.test-util.ts";
import { PostDrive } from "./gpu-frame.ts";
import { composeFrame } from "./post-nodes.ts";
import { SunShafts } from "./sun-shafts.ts";
import { buildShader, halfFloats, sceneDepth, shaderRenderer } from "./wgsl-build.test-util.ts";

stubBrowser();

/** The sun's shafts over a course lit from 12 degrees in the north, seen by a camera that looks north. */
function sunset() {
  const sun = new THREE.DirectionalLight(0xffa257, 2.5);
  sun.position.set(0, 22, -103);
  sun.castShadow = true;
  const scene = new THREE.Scene().add(sun, sun.target);
  const camera = new THREE.PerspectiveCamera();
  const drive = new PostDrive();
  const shafts = new SunShafts(scene, camera, sceneDepth(), drive);
  return { shafts, camera, drive };
}

/** `node` built as a full-screen material, its fragment WGSL. */
function fragmentOf(node: NodeMaterial["fragmentNode"]): string {
  const material = new NodeMaterial();
  material.fragmentNode = node;
  return buildShader(shaderRenderer(element()), new QuadMesh(material), material).fragment;
}

/** The composite of the high tier with `shafts` or none. */
function composite(shafts: SunShafts | null): string {
  const scene = halfFloats();
  const post = composeFrame({ colour: scene, scene, kind: "high", drive: new PostDrive(), shafts }, THREE.ACESFilmicToneMapping, THREE.SRGBColorSpace);
  const fragment = fragmentOf(post.output);
  post.dispose();
  return fragment;
}

describe("given the shafts of a low sun ahead of the camera", () => {
  it("when their march is written, then it asks the sun's shadow map once a step, and reads the scene's own depth", () => {
    const { shafts } = sunset();
    const marched: RTTNode = Reflect.get(shafts, "marched");
    const fragment = fragmentOf(marched.node as NodeMaterial["fragmentNode"]);
    expect(fragment.match(/textureSampleCompare\(/g)?.length, "looks at the shadow map in the loop").toBe(1);
    expect(fragment, "the scene's depth, drawn with 4 samples").toContain("texture_depth_multisampled_2d");
  });

  it("when the composite is written with them, then it adds them, and without them nothing of them is in the shader", () => {
    expect(composite(sunset().shafts), "with them").toContain("shaftAmount");
    expect(/shaft/.exec(composite(null)), "without them").toBeNull();
  });

  it("when the camera turns its back to the sun, then no frame marches the haze, and when it turns back, each does", async () => {
    const { renderer } = await standInRenderer();
    const { shafts, camera } = sunset();
    const marched: RTTNode = Reflect.get(shafts, "marched");
    const drawn: string[] = [];
    vi.spyOn(Reflect.get(marched, "_quadMesh"), "render").mockImplementation(() => void drawn.push("march"));
    const material = new NodeMaterial();
    material.fragmentNode = marched;
    const quad = new QuadMesh(material);
    const scene = new THREE.Scene().add(quad);
    for (const turned of [0, 0, 180, 180, 0]) {
      camera.rotation.y = THREE.MathUtils.degToRad(turned);
      camera.updateMatrixWorld();
      shafts.follow();
      drawNextFrame(renderer, scene, quad.camera);
      drawn.push(String(turned));
    }
    expect(drawn.join()).toBe("march,0,march,0,180,180,march,0");
  });
});
