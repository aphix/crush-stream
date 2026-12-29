import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { civilianFigures } from "./civilian-figure.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";
import { RIM_LIGHT, setRimNight, setRimStrength } from "./rim-light.ts";

/** Compile `material` against three's own `chunks` and return the patched shader. */
function compiled(material: THREE.Material, chunks: { vertexShader: string; fragmentShader: string }): THREE.WebGLProgramParametersWithUniforms {
  const shader = { uniforms: {}, vertexShader: chunks.vertexShader, fragmentShader: chunks.fragmentShader } as THREE.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader;
}

const mesh = new DummyMesh(1);
const CASES = [
  { it: "the lit material", then: "it shares the one rim light and adds the rim right after the lights", material: mesh.material, chunks: THREE.ShaderLib.standard, rim: true },
  // mutation: sed -i 's/^        .replace("#include <lights_fragment_end>".*$/        ;/' src/game/present/civilian-figure.ts
  { it: "the far figure's material", then: "it shares the one rim light and adds the rim right after the lights", material: civilianFigures(1).mesh.material, chunks: THREE.ShaderLib.standard, rim: true },
  { it: "the shadow's depth material", then: "it carries no rim", material: mesh.customDepthMaterial!, chunks: THREE.ShaderLib.depth, rim: false },
] as const;

describe("given the people's rim light", () => {
  // mutation: sed -i 's/^const RIM_AT_NIGHT = 0.12;/const RIM_AT_NIGHT = 0;/' src/game/present/rim-light.ts
  it("when night falls, then the edges light a little over what the slider asks, and by day they are the slider's alone, to the bit", () => {
    for (const strength of [0, 0.6]) {
      setRimStrength(strength);
      expect(RIM_LIGHT.value, `slider ${strength} by day`).toBe(strength);
      setRimNight(1);
      const night = RIM_LIGHT.value - strength;
      expect(night, `slider ${strength}: more at night`).toBeGreaterThan(0.05);
      expect(night, `slider ${strength}: a little more, nobody glows`).toBeLessThan(0.25);
      setRimNight(0.5);
      expect(RIM_LIGHT.value - strength, `slider ${strength}: half at dusk`).toBeCloseTo(night / 2, 9);
      setRimNight(0);
      expect(RIM_LIGHT.value, `slider ${strength} by day again`).toBe(strength);
    }
    setRimStrength(0);
  });
});

describe("given the dummies' and the far figure's materials patched to glow at their edges (a rim light)", () => {
  for (const c of CASES) {
    it(`when ${c.it} is compiled, then ${c.then}`, () => {
      const shader = compiled(c.material, c.chunks);
      expect(shader.uniforms.uRim === RIM_LIGHT, "the shared uniform object").toBe(c.rim);
      expect(shader.fragmentShader.includes("uniform float uRim;"), "the uniform's declaration").toBe(c.rim);
      expect(shader.fragmentShader.includes("#include <lights_fragment_end>\n\n// after shader-skills (MIT)\nfloat dollRim"), "the rim right after the lights").toBe(c.rim);
      expect(shader.fragmentShader.includes("reflectedLight.directSpecular += dollRim"), "the rim added to the light").toBe(c.rim);
    });
  }
});
