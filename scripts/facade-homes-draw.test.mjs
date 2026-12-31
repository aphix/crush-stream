import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { FACADE_POWER_GLSL, facadeShareGlsl, texelOfShare } from "../src/game/present/facade-homes.ts";
import { loadHeadlessGl, NO_CONTEXT } from "./headless-gl.mjs";

/** Every number a texel can hold, one a pixel. */
const TEXELS = 256;
const FIXED = 0.5;

/** Referenced for the file's life: @kmamal/gl aborts the process when the garbage collector frees a context. */
let context;
const pixels = new Uint8Array(TEXELS * 4);

/** What the facades read of texel `at`: the share of its windows that light, and whether it has power. */
const read = (at) => ({ share: pixels[at * 4] / 255, power: pixels[at * 4 + 1] / 255 });

beforeAll(async () => {
  const createGL = await loadHeadlessGl();
  context = createGL(TEXELS, 1, { createWebGL2Context: true, antialias: false, alpha: false });
  if (context === null) throw new Error(`facade-homes-draw: ${NO_CONTEXT}`);
  const canvas = { width: TEXELS, height: 1, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => context };
  const renderer = new THREE.WebGLRenderer({ canvas, context });
  const texels = new THREE.DataTexture(Uint8Array.from({ length: TEXELS }, (_, at) => at), TEXELS, 1, THREE.RedFormat, THREE.UnsignedByteType);
  texels.needsUpdate = true;
  const material = new THREE.ShaderMaterial({
    uniforms: { texels: { value: texels } },
    vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: `uniform sampler2D texels;\nvoid main() { float vFacadeHome = texelFetch(texels, ivec2(gl_FragCoord.xy), 0).r;\ngl_FragColor = vec4(${facadeShareGlsl(FIXED.toFixed(1))}, ${FACADE_POWER_GLSL}, 0.0, 1.0); }`,
  });
  renderer.render(new THREE.Scene().add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)), new THREE.Camera());
  context.readPixels(0, 0, TEXELS, 1, context.RGBA, context.UNSIGNED_BYTE, pixels);
});

describe("given every number the windows' texture can hold, read by the facades' own shader code on headless GL", () => {
  it("when a building's share is stored with and without power, then the shader reads that share both times, and power only with it", () => {
    for (let step = 0; step <= 20; step++) {
      const share = step / 20;
      const [lit, dark] = [read(texelOfShare(share)), read(texelOfShare(share, true))];
      expect(lit.share, `${share} with power`).toBeCloseTo(share, 1.9);
      expect(dark.share, `${share} without`).toBe(lit.share);
      expect([lit.power, dark.power], `the power at ${share}`).toEqual([1, 0]);
    }
    expect(read(texelOfShare(0)).share, "nobody awake").toBe(0);
  });

  it("when a building has no number, then it has the style's fixed share, and power", () => {
    expect(read(0).share).toBeCloseTo(FIXED, 2);
    expect(read(0).power).toBe(1);
  });
});
