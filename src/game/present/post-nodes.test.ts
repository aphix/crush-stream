import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { NodeFrame, NodeMaterial, QuadMesh } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { POST_LOOK } from "./engine-post.ts";
import { PostDrive, type PostKind } from "./gpu-frame.ts";
import type { SceneMotion } from "./motion-blur.ts";
import { composeFrame, postStrengths } from "./post-nodes.ts";
import { SENSES_TAPS } from "./senses-look.ts";
import { buildShader, halfFloats, shaderRenderer, uniformBuffers } from "./wgsl-build.test-util.ts";

stubBrowser();

/** The WebGPU allowance of uniform buffers a shader stage binds by default. */
const UNIFORM_BUFFER_LIMIT = 12;
/** ACES's first matrix constant, and the sRGB transfer's linear-segment slope: what the renderer's tone mapping and output encoding write. */
const ACES_CONSTANT = "0.59719";
const SRGB_BREAK = "0.0031308";

/** What the motion blur reads of a scene. */
const sceneMotion = (): SceneMotion => ({ velocity: halfFloats(), camera: new THREE.PerspectiveCamera() });

/** The composite for `kind` built as a full-screen material over one stand-in scene texture, its fragment WGSL. */
function compositeFragment(kind: Exclude<PostKind, "none">, toneMapping: THREE.ToneMapping = THREE.ACESFilmicToneMapping, motion: SceneMotion | null = null): { fragment: string; vertex: string } {
  const scene = halfFloats();
  const post = composeFrame({ colour: scene, scene, kind, drive: new PostDrive(), motion }, toneMapping, THREE.SRGBColorSpace);
  const material = new NodeMaterial();
  material.fragmentNode = post.output;
  const built = buildShader(shaderRenderer(element()), new QuadMesh(material), material);
  post.dispose();
  return built;
}

/** The lines that add one of the boost's taps to the blur. */
const zoomTapsIn = (fragment: string): number => fragment.match(/zoomSum = \( zoomSum \+/g)?.length ?? 0;

describe("given the post chain's strengths", () => {
  it("when each of the drive's numbers is written and the pipeline updates the nodes, then every node holds its own number", () => {
    const drive = new PostDrive();
    const written = { bloom: 0.11, vignette: 0.23, saturation: 0.37, contrast: 0.41, grade: 0.53, grain: 0.67, flash: 0.71, punch: 0.83, radial: 0.97, senses: 0.79, letterbox: 0.13, phase: 0.29 };
    Object.assign(drive, written);
    const strengths = postStrengths(drive);
    const frame = new NodeFrame();
    const read = (name: keyof typeof written): number => {
      strengths[name].update(frame);
      return strengths[name].value;
    };
    for (const name of Object.keys(written) as (keyof typeof written)[]) expect(read(name), name).toBe(written[name]);
  });

  it("when a number changes after the pipeline was built, then the next update reads the new number", () => {
    const drive = new PostDrive();
    const strengths = postStrengths(drive);
    const frame = new NodeFrame();
    drive.vignette = 0.2;
    strengths.vignette.update(frame);
    drive.vignette = 0.55;
    strengths.vignette.update(frame);
    expect(strengths.vignette.value).toBe(0.55);
  });
});

describe("given the composite built for each post tier", () => {
  it("when the high tier's is written, then it takes the boost's zoom taps from the scene, one fewer than its tap count, and the low tier's takes none", () => {
    expect(POST_LOOK.zoomTaps.high, "control: the high tier has a zoom").toBeGreaterThan(1);
    expect(zoomTapsIn(compositeFragment("high").fragment), "high").toBe(POST_LOOK.zoomTaps.high - 1);
    expect(zoomTapsIn(compositeFragment("low").fragment), "low").toBe(0);
  });

  it("when the high tier's is written, with the motion blur or without, then the senses soften it by as many taps as the WebGL composite takes, and the low tier's takes none", () => {
    const softTapsIn = (fragment: string): number => fragment.match(/softSum = \( softSum \+/g)?.length ?? 0;
    expect(softTapsIn(compositeFragment("high").fragment), "high").toBe(SENSES_TAPS);
    expect(softTapsIn(compositeFragment("high", THREE.ACESFilmicToneMapping, sceneMotion()).fragment), "high, smeared").toBe(SENSES_TAPS);
    expect(softTapsIn(compositeFragment("low").fragment), "low").toBe(0);
  });

  it("when it is written for ACES, then the tone mapping is in the shader, and with none it is not", () => {
    expect(compositeFragment("high").fragment, "ACES").toContain(ACES_CONSTANT);
    expect(compositeFragment("high", THREE.NoToneMapping).fragment, "control: no tone mapping").not.toContain(ACES_CONSTANT);
  });

  it("when it is written for sRGB output, then the output encoding is in the shader before the grade", () => {
    expect(compositeFragment("low").fragment).toContain(SRGB_BREAK);
  });

  it("when the scene's motion is handed to it, then it is smeared along it, and without it nothing of the smear is in the shader", () => {
    const smeared = compositeFragment("high", THREE.ACESFilmicToneMapping, sceneMotion()).fragment;
    expect(smeared, "at most ten taps, three at least, as many as the smear is long").toMatch(/smearTaps = clamp\( ceil\( .+ \), 3\.0, 10\.0 \)/);
    expect(/smear|ownMove/.exec(compositeFragment("high").fragment), "the smear without it").toBeNull();
  });

  it("when the scene's motion is handed to it, then the boost's zoom is not drawn over the smear, which has the boost in it", () => {
    expect(zoomTapsIn(compositeFragment("high", THREE.ACESFilmicToneMapping, sceneMotion()).fragment)).toBe(0);
  });

  it("when its uniform buffers are counted, then each stage stays within what WebGPU allows by default, on both tiers", () => {
    for (const kind of ["low", "high"] as const) {
      const built = compositeFragment(kind, THREE.ACESFilmicToneMapping, sceneMotion());
      expect(uniformBuffers(built.fragment), `${kind}: fragment`).toBeLessThanOrEqual(UNIFORM_BUFFER_LIMIT);
      expect(uniformBuffers(built.vertex), `${kind}: vertex`).toBeLessThanOrEqual(UNIFORM_BUFFER_LIMIT);
    }
  });
});
