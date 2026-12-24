import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { vec3, vec4 } from "three/tsl";
import { MeshBasicNodeMaterial, RenderPipeline } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { TIME_OF_DAY } from "../match/types.ts";
import { drawNextFrame, standInRenderer } from "./gpu-device.test-util.ts";
import { valueOf } from "./node-graph.test-util.ts";
import { SKY_LOOKS } from "./sky-dome.ts";
import { renderUntoned, skipToneMapping } from "./untoned-nodes.ts";
import { installNodePatches } from "./webgpu-boot.ts";
import { buildShader, shaderRenderer } from "./wgsl-build.test-util.ts";

stubBrowser();

const EXPOSURE = 1.45;
/** Half of an 8-bit step at the canvas's darkest, where its steps are finest in linear light. */
const TOLERANCE = 0.5 / 255 / 12.92;
/** A number only the inverse writes into a shader: its curve's. */
const INVERSE_CONSTANT = "0.983729";
const DAY_HORIZON = SKY_LOOKS[TIME_OF_DAY.day].horizon;
const SHOWN = { "the day's horizon": DAY_HORIZON, "the day's zenith": SKY_LOOKS[TIME_OF_DAY.day].zenith, "sunset's horizon": SKY_LOOKS[TIME_OF_DAY.sunset].horizon, "the night's zenith": SKY_LOOKS[TIME_OF_DAY.night].zenith, "the sandbox's backdrop": "#12141a", black: "#000000" };
const WHITE = new THREE.Color("#ffffff");

/** One of the two colour matrices of three's ACES, read from the GLSL it gives WebGL. */
function acesMatrix(name: string): THREE.Matrix3 {
  const written = new RegExp(`const mat3 ${name} = mat3\\(([^;]*)\\);`).exec(THREE.ShaderChunk.tonemapping_pars_fragment)?.[1];
  must(written, `three's ${name}`);
  return new THREE.Matrix3().fromArray((written.match(/-?\d+\.\d+/g) ?? []).map(Number));
}
const ACES_INPUT = acesMatrix("ACESInputMat");
const ACES_OUTPUT = acesMatrix("ACESOutputMat");

/** `colour` as three's ACES tone maps it at the game's exposure. */
function toned(colour: THREE.Color): THREE.Color {
  const curve = (v: number): number => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
  const bent = colour.clone().multiplyScalar(EXPOSURE / 0.6).applyMatrix3(ACES_INPUT);
  return bent.setRGB(curve(bent.r), curve(bent.g), curve(bent.b)).applyMatrix3(ACES_OUTPUT);
}

/** How far apart two colours are in their farthest channel. */
const apart = (a: THREE.Color, b: THREE.Color): number => Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b));

/** `colour`'s green as an 8-bit canvas shows it. */
const greenOf = (colour: THREE.Color): number => (colour.getHex() >> 8) & 255;

/** Runs `look` where the frame is drawn, by a chain that tone maps it whole. */
function whileDrawing(scene: THREE.Scene, look: () => void): void {
  let drawn = 0;
  const chain = Object.assign(new RenderPipeline(shaderRenderer(element())), {
    render: () => {
      drawn++;
      look();
    },
  });
  renderUntoned(chain, scene, EXPOSURE);
  expect(drawn, "frames drawn").toBe(1);
}

/** What a material that skips tone mapping writes to the scene pass for `colour`. */
function writtenFor(colour: THREE.Color): THREE.Color {
  const material = new MeshBasicNodeMaterial();
  skipToneMapping(material);
  const written = valueOf(Reflect.apply(material.setupOutput, material, [{}, vec4(vec3(colour.r, colour.g, colour.b), 1)]), () => undefined);
  must(typeof written === "object", "a colour");
  return new THREE.Color(written[0], written[1], written[2]);
}

describe("given a frame of the tiers with no post chain, which WebGPU's pipeline tone maps whole", () => {
  for (const [name, hex] of Object.entries(SHOWN)) {
    it(`when ${name} (${hex}) is drawn by a material, as the clear colour and as the fog, then the tone mapping brings each back to that colour, as WebGL's canvas shows it`, () => {
      const own = new THREE.Color(hex);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(hex);
      scene.fog = new THREE.FogExp2(hex, 0.002);
      const { background, fog } = scene;
      whileDrawing(scene, () => {
        expect(apart(toned(writtenFor(own)), own), "a material's").toBeLessThan(TOLERANCE);
        expect(apart(toned(background as THREE.Color), own), "the clear colour").toBeLessThan(TOLERANCE);
        expect(apart(toned(fog!.color), own), "the fog").toBeLessThan(TOLERANCE);
      });
      expect(apart(background as THREE.Color, own), "the clear colour after the frame").toBe(0);
      expect(apart(fog!.color, own), "the fog after the frame").toBe(0);
    });
  }

  it("when nothing is done about it, then the day's horizon comes out over 30 of 255 too bright in red (control: the tone mapping does move a sky)", () => {
    const own = new THREE.Color(DAY_HORIZON);
    const redOf = (colour: THREE.Color): number => colour.getHex() >> 16;
    expect(redOf(toned(own)) - redOf(own)).toBeGreaterThan(30);
  });

  it("when white is drawn by a material, as the clear colour and as the fog, then each comes out at 243 of 255: whiter would drown what it is averaged with", () => {
    const scene = new THREE.Scene();
    scene.background = WHITE.clone();
    scene.fog = new THREE.FogExp2(WHITE.getHex(), 0.002);
    const shown: number[] = [];
    whileDrawing(scene, () => {
      for (const written of [writtenFor(WHITE), scene.background as THREE.Color, scene.fog!.color]) shown.push(greenOf(toned(written)));
    });
    expect(shown.join()).toBe("243,243,243");
  });

  // `webgl` is what the canvas shows: it averages the shown colours, where the scene pass averages linear light.
  const mixtures = [
    { it: "a white sign covers one of a pixel's four samples before a dark wall", share: 0.25, behind: "#20242c", atMost: 205, webgl: 91 },
    { it: "a white lamp is half lost in the night's haze", share: 0.5, behind: SKY_LOOKS[TIME_OF_DAY.night].mid, atMost: 230, webgl: 137 },
  ] as const;
  for (const testCase of mixtures) {
    it(`when ${testCase.it}, then the pixel is at most ${testCase.atMost} of 255, darker than the white alone (WebGL: ${testCase.webgl})`, () => {
      let mixed = 0;
      whileDrawing(new THREE.Scene(), () => {
        mixed = greenOf(toned(writtenFor(new THREE.Color(testCase.behind)).lerp(writtenFor(WHITE), testCase.share)));
      });
      expect(mixed, "the mixture").toBeLessThanOrEqual(testCase.atMost);
      expect(mixed, "no darker than WebGL's").toBeGreaterThanOrEqual(testCase.webgl);
    });
  }
});

describe("given a frame of a tier with a post chain, which tone maps the sky as WebGL's composite does", () => {
  it("when a material that skips tone mapping is drawn, then it writes its own colour", () => {
    const own = new THREE.Color(DAY_HORIZON);
    expect(apart(writtenFor(own), own)).toBeLessThan(TOLERANCE);
  });
});

describe("given a shop's sign that WebGPU draws frame after frame with nothing about it changing", () => {
  it("when the FX tier goes from one with a post chain to one without and back, then the draw reads the inverse's scale in that frame alone, and no shader is built after the first", async () => {
    const { renderer, gpu } = await standInRenderer();
    installNodePatches(renderer.library);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ toneMapped: false }));
    sign.frustumCulled = false;
    const scene = new THREE.Scene().add(sign);
    const camera = new THREE.PerspectiveCamera();
    const builds = vi.spyOn(Object(renderer.backend), "createNodeBuilder");
    const chain = Object.assign(new RenderPipeline(renderer), { render: () => drawNextFrame(renderer, scene, camera) });
    const scale = Math.fround(0.6 / EXPOSURE);
    const readsScale = (): boolean => gpu.drawn.at(-1)!.split("|").some((held) => new Float32Array(Uint8Array.from(Buffer.from(held, "base64")).buffer).includes(scale));
    const seen: boolean[] = [];
    for (const plain of [false, false, true, false]) {
      if (plain) renderUntoned(chain, scene, EXPOSURE);
      else chain.render();
      seen.push(readsScale());
    }
    expect(seen.join(), "the scale in each frame's draw").toBe("false,false,true,false");
    expect(builds.mock.calls.length, "shaders built").toBe(1);
  });
});

describe("given the game's materials as the WebGPU renderer builds them", () => {
  const renderer = shaderRenderer(element());
  installNodePatches(renderer.library);
  const fragmentOf = (toneMapped: boolean): string => {
    const material = new THREE.MeshBasicMaterial({ toneMapped });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(), material);
    const built: unknown = Reflect.apply(Reflect.get(renderer.library, "fromMaterial"), renderer.library, [material]);
    must(built instanceof MeshBasicNodeMaterial, "a basic node material");
    return buildShader(renderer, mesh, built).fragment;
  };

  it("when one has tone mapping off (a shop's sign, a room's lamps), then its shader can undo the frame's, and one with it on carries none of that", () => {
    expect(fragmentOf(false), "tone mapping off").toContain(INVERSE_CONSTANT);
    expect(fragmentOf(true), "tone mapping on").not.toContain(INVERSE_CONSTANT);
  });
});
