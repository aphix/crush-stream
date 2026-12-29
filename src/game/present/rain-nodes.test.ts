import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { element } from "../engine/engine-headless.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { provideNodePatches } from "./node-patches.ts";
import { Rain } from "./rain.ts";
import { RainCover } from "./rain-cover.ts";
import { nodeFormOf } from "./shader-port.ts";
import { buildShader, shaderRenderer, textureReads, upscalerRenderer, vertexAttributes } from "./wgsl-build.test-util.ts";

beforeAll(provideNodePatches);

const cover = new RainCover(20, 10, [], [], []);
const rain = new Rain(cover);

function nodes() {
  const material = nodeFormOf(rain.mesh.material);
  must(material, "the rain's node material");
  return material;
}

describe("given the rain on the WebGPU path", () => {
  it("when its material is asked for, then it adds its light in one pass and writes no depth, as the WebGL one", () => {
    const material = nodes();
    expect(material.blending, "blending").toBe(THREE.AdditiveBlending);
    expect(material.depthWrite, "depth write").toBe(false);
    expect(material.forceSinglePass, "one pass").toBe(true);
    expect(material.transparent, "drawn after the city").toBe(true);
  });

  // mutation: sed -i 's/ cover.y.mul(smoothstep/ texture(picture).load(cell.add(1)).y.mul(smoothstep/' src/game/present/rain-nodes.ts
  it("when it is built for the native pass and the upscaler's, then its vertex stage reads the roofs' picture once, by the texel, and takes two attributes", () => {
    for (const renderer of [shaderRenderer(element()), upscalerRenderer()]) {
      const built = buildShader(renderer, rain.mesh, nodes());
      expect(textureReads(built.vertex), "reads of the roofs' picture").toEqual({ samplers: 0, loads: 1 });
      expect(vertexAttributes(built), "attributes: a corner and a drop").toBe(2);
    }
  });

  // mutation: sed -i 's/at.y.lessThan(roof).or(at.y.lessThan(0))/at.y.lessThan(0)/' src/game/present/rain-nodes.ts
  it("when its vertex stage is built, then a drop under the roof over it, under the ground or too near the eye is put out of the picture", () => {
    const { vertex } = buildShader(shaderRenderer(element()), rain.mesh, nodes());
    const roof = /(\w+) = \( \w+\.x \* 25\.5 \);/.exec(vertex);
    must(roof, "the roof's height read from the picture");
    expect(vertex, "a drop is held against that roof").toMatch(new RegExp(`\\w+\\.y < ${roof[1]} `));
  });
});
