import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { PostDrive } from "./gpu-frame.ts";
import { composeFrame } from "./post-nodes.ts";
import { sunInPicture, sunOf } from "./sun-flare.ts";
import { buildShader, halfFloats, shaderRenderer } from "./wgsl-build.test-util.ts";
import { NodeMaterial, QuadMesh } from "three/webgpu";

stubBrowser();

/** A sun 12 degrees high in the north, and a square picture, 60 degrees wide, that looks `turned` degrees off north. */
function sunset(turned: number) {
  const sun = new THREE.DirectionalLight(0xffa257, 2.5);
  sun.castShadow = true;
  sun.target.position.set(40, 0, 7);
  sun.position.set(40, 22, 7 - 22 / Math.tan(THREE.MathUtils.degToRad(12)));
  const camera = new THREE.PerspectiveCamera(60, 1);
  camera.rotation.y = THREE.MathUtils.degToRad(turned);
  camera.updateMatrixWorld();
  return { sun, camera };
}

/** The sun's place in that picture, and the flare the picture's edge leaves. */
function seen(turned: number): string {
  const { sun, camera } = sunset(turned);
  return sunInPicture(sun, camera, new THREE.Vector3()).toArray().map((value) => value.toFixed(3)).join(" ");
}

function composite(flared: ReturnType<typeof sunset> | null): string {
  const scene = halfFloats();
  const post = composeFrame({ colour: scene, scene, kind: "high", drive: new PostDrive(), flared }, THREE.ACESFilmicToneMapping, THREE.SRGBColorSpace);
  const material = new NodeMaterial();
  material.fragmentNode = post.output;
  const { fragment } = buildShader(shaderRenderer(element()), new QuadMesh(material), material);
  post.dispose();
  return fragment;
}

describe("given a low sun and a camera", () => {
  it("when it looks at the sun, then the sun stands over the picture's middle, 12 degrees of its 30 up, and flares in full", () => {
    expect(seen(0)).toBe(`0.500 ${(0.5 - Math.tan(THREE.MathUtils.degToRad(12)) / Math.tan(THREE.MathUtils.degToRad(30)) / 2).toFixed(3)} 1.000`);
  });

  it("when it turns left, then the sun stands to the right", () => {
    expect(Number(seen(15).split(" ")[0])).toBeGreaterThan(0.6);
  });

  it("when the sun is out of the picture or behind the camera, then nothing flares", () => {
    expect([45, 180].map((turned) => seen(turned).split(" ")[2]).join()).toBe("0.000,0.000");
  });
});

describe("given the high tier's composite", () => {
  it("when the sun is handed to it, then it flares, and without it nothing of the flare is in the shader", () => {
    expect(composite(sunset(0)), "with it").toContain("lensSeesSun");
    expect(/lens/.exec(composite(null)), "without it").toBeNull();
  });

  it("when a scene has a fill light beside its sun, then the sun is the one that casts a shadow", () => {
    const { sun } = sunset(0);
    expect(sunOf(new THREE.Scene().add(new THREE.DirectionalLight(), sun, new THREE.DirectionalLight()))).toBe(sun);
  });
});
