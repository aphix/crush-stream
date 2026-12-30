import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { MeshStandardNodeMaterial } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { MAT } from "../kernel/material-ids.ts";
import { provideNodePatches } from "../present/node-patches.ts";
import { branchedImplicitReads, buildShader, shaderRenderer } from "../present/wgsl-build.test-util.ts";
import { tagMaterial } from "./material-class.ts";
import { applyNodePatches } from "./material-seam.ts";
import { STREET_LAMP, StreetLampLight } from "./street-lamps.ts";

stubBrowser();
beforeAll(provideNodePatches);

/** The fragment stage of a paved box in a scene with the sky's light and the sun, and the street lamps' if `lamps`. */
function fragmentOf(lamps: boolean): string {
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(), new THREE.DirectionalLight());
  if (lamps) scene.add(new StreetLampLight());
  const source = tagMaterial(new THREE.MeshStandardMaterial(), MAT.CONCRETE);
  const node = new MeshStandardNodeMaterial();
  applyNodePatches(source, node);
  return buildShader(shaderRenderer(element()), new THREE.Mesh(new THREE.BoxGeometry(), source), node, scene).fragment;
}

describe("given a WebGPU scene lit by the sky, the sun and the street lamps", () => {
  // mutation: sed -i 's/^        builder.lightsNode.setupDirectLight(.*$//' src/game/vehicle/street-lamps-nodes.ts
  it("when a surface's shader is built, then it loads one texel of the lamps' grid and gives the surface one more light", () => {
    const [with_, without] = [fragmentOf(true), fragmentOf(false)];
    const count = (wgsl: string, what: RegExp): number => wgsl.match(what)?.length ?? 0;
    expect(count(with_, /textureLoad\(/g) - count(without, /textureLoad\(/g), "texels loaded for the lamps").toBe(1);
    expect(count(with_, /directDiffuse = /g) - count(without, /directDiffuse = /g), "lights the surface takes from them").toBe(1);
    expect(with_, "their strength").toContain(`${STREET_LAMP.candela}.0`);
  });

  it("when it is built, then no texture is read at an implicit level, and no screen step taken, inside the lamps' branch", () => {
    expect(branchedImplicitReads(fragmentOf(true))).toHaveLength(branchedImplicitReads(fragmentOf(false)).length);
  });
});
