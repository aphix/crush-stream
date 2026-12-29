import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { MATERIAL_ICE, MATERIAL_SNOW, MATERIAL_WET, tagMaterial } from "../vehicle/material-class.ts";
import { MAT, MATERIALS, type MaterialId } from "../kernel/material-ids.ts";
import { SURFACE_IDS } from "../world/catalog.ts";
import { cellMaterial } from "./track-mesh.ts";
import { applyMarkMap } from "./engine-marks.ts";
import { WorldStage } from "./engine-world.ts";
import { makePrefabMaterials, raceTextures } from "./prefabs.ts";
import { assetParts } from "./scenery-assets-art.ts";
import { PREFAB } from "../world/constants.ts";
import { GarageArt } from "./garage-art.ts";
import { ShowcaseArt } from "./showcase-art.ts";
import { must } from "../kernel/must.test-util.ts";
import { newWeather } from "../world/openworld/weather.ts";

/** The program build's input for `material`: three's physical template, patched by the material's compile hook. */
function compile(material: THREE.Material) {
  const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  Reflect.apply(material.onBeforeCompile, material, [shader]);
  return shader;
}

const tableOf = (fragment: string, name: string): number[] => {
  const match = new RegExp(`float ${name}\\[\\d+\\] = float\\[\\d+\\]\\(([^)]*)\\)`).exec(fragment);
  must(match, `the ${name} table`);
  return match[1]!.split(",").map(Number);
};

const constantOf = (fragment: string, name: string): number => {
  const match = new RegExp(`const float ${name} = ([\\d.]+);`).exec(fragment);
  must(match, `the ${name} constant`);
  return Number(match[1]);
};

/** `worldEnvShare`'s two thresholds, read off its own text. */
function glossLine(fragment: string): { from: number; to: number } {
  const match = /smoothstep\(([\d.]+), ([\d.]+), roughness\)/.exec(fragment);
  must(match, "the gloss line");
  return { from: Number(match[1]), to: Number(match[2]) };
}

const step = (from: number, to: number, x: number): number => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/** The up component range the wet drop fades in over, read off the shader's own text. */
function upLine(fragment: string): { from: number; to: number } {
  const match = /smoothstep\(([\d.]+), ([\d.]+), dot\(normalize\(normal\)/.exec(fragment);
  must(match, "the up-facing line");
  return { from: Number(match[1]), to: Number(match[2]) };
}

/** What the shader's own text draws a `materialClass` surface of `roughness` with at wetness `wet` (0-1), its normal's up component `up`: the roughness it ends on and the share of the specular IBL it keeps. The tables are read at the id's shading family. */
function effective(fragment: string, materialClass: MaterialId, roughness: number, wet: number, up = 1): { roughness: number; share: number } {
  const family = MATERIALS[materialClass][1];
  const facing = step(upLine(fragment).from, upLine(fragment).to, up);
  const wetK = wet * tableOf(fragment, "MATERIAL_WET")[family]! * facing;
  const final = roughness + (Math.min(roughness, constantOf(fragment, "WET_ROUGHNESS")) - roughness) * wetK;
  const share = tableOf(fragment, "MATERIAL_ENV")[family]!;
  const { from, to } = glossLine(fragment);
  const glossy = share + (1 - share) * (1 - step(from, to, final));
  return { roughness: final, share: glossy + (1 - glossy) * wetK };
}

/** Two evaluated surfaces draw the same: roughness and reflection share each equal. */
function assertSame(actual: { roughness: number; share: number }, expected: { roughness: number; share: number }, label: string): void {
  expect(actual.roughness, `${label}: roughness`).toBe(expected.roughness);
  expect(actual.share, `${label}: share`).toBe(expected.share);
}

/** A class's fragment program at a typical dry road roughness. */
const programOf = (materialClass: MaterialId): string => compile(tagMaterial(new THREE.MeshStandardMaterial({ roughness: 0.9 }), materialClass)).fragmentShader;

const DRY_ROAD_ROUGHNESS = 0.9;
/** The dry roughness a class's share is tuned at: no lift from here up. */
const TUNED_FROM = 0.8;
const FAMILY_COUNT = 14;

describe("given a world surface shaded by its material kind (asphalt, soil, wood...) when the Wet setting is on", () => {
  it("when the surface is drawn, then it reads the one shared wetness every world surface follows", () => {
    const shader = compile(tagMaterial(new THREE.MeshStandardMaterial(), MAT.ASPHALT));
    expect(shader.uniforms.materialWet, "the shared uniform object").toBe(MATERIAL_WET);
  });

  it("when every surface a terrain paints is read wet, then the class its cell is drawn in wets, a lawn as soil on a paved terrain", () => {
    const fragment = programOf(MAT.CONCRETE);
    for (let index = 0; index < SURFACE_IDS.length; index++) {
      const cell = MATERIALS[cellMaterial(index, index)]![1];
      expect(tableOf(fragment, "MATERIAL_WET")[cell]!, `${SURFACE_IDS[index]} is drawn in class ${cell}`).toBeGreaterThan(0);
    }
  });

  it("when wet soil and a lawn are read, then they keep a fifth of the sun's specular and only the sky's reflection comes back with the wetness", () => {
    const fragment = programOf(MAT.SOIL);
    expect(tableOf(fragment, "MATERIAL_DIRECT")[MAT.SOIL]!, "soil's direct share").toBeLessThanOrEqual(0.25);
    expect(effective(fragment, MAT.SOIL, 1, 1).share, "the sky's reflection is back").toBeGreaterThan(0.8);
  });

  it("when the classes that stay dry are read wet, then their roughness and reflection do not change", () => {
    for (const materialClass of [MAT.RUBBER, MAT.WOOD, MAT.FOLIAGE, MAT.INTERIOR]) {
      const fragment = programOf(materialClass);
      assertSame(effective(fragment, materialClass, DRY_ROAD_ROUGHNESS, 1), effective(fragment, materialClass, DRY_ROAD_ROUGHNESS, 0), `class ${materialClass}`);
    }
  });

  it("when a class is dry and rough, then it keeps exactly its tuned share", () => {
    for (const materialClass of MATERIALS.slice(0, FAMILY_COUNT).map((_, id) => id)) {
      const fragment = programOf(materialClass);
      expect(effective(fragment, materialClass, TUNED_FROM, 0).share, `class ${materialClass}`).toBe(tableOf(fragment, "MATERIAL_ENV")[materialClass]);
    }
  });

  it("when a cut class is glossy and dry, then it keeps more of the reflection than the same class rough", () => {
    const fragment = programOf(MAT.PLASTIC);
    const rough = effective(fragment, MAT.PLASTIC, DRY_ROAD_ROUGHNESS, 0).share;
    expect(effective(fragment, MAT.PLASTIC, 0.25, 0).share, `rough ${rough}`).toBeGreaterThan(rough + 0.3);
  });

  it("when the albedo darkening is read, then wet soil, asphalt and concrete all lose some, asphalt more than concrete", () => {
    const dark = tableOf(programOf(MAT.SOIL), "MATERIAL_DARK");
    expect(dark[MAT.SOIL]!, "soil").toBeGreaterThan(0.2);
    expect(dark[MAT.ASPHALT], "asphalt").toBe(0.25);
    expect(dark[MAT.CONCRETE], "concrete").toBe(0.15);
  });

  const pavements = [
    { it: "asphalt", materialClass: MAT.ASPHALT, expectedMinShare: 0.99 },
    { it: "concrete", materialClass: MAT.CONCRETE, expectedMinShare: 0.8 },
    { it: "stone", materialClass: MAT.STONE, expectedMinShare: 0.8 },
    { it: "soil", materialClass: MAT.SOIL, expectedMinShare: 0.8 },
  ] as const;

  it("when a wall faces sideways, then Wet leaves it dry whatever its class", () => {
    for (const materialClass of [MAT.ASPHALT, MAT.CONCRETE, MAT.STONE]) {
      const fragment = programOf(materialClass);
      assertSame(effective(fragment, materialClass, DRY_ROAD_ROUGHNESS, 1, 0), effective(fragment, materialClass, DRY_ROAD_ROUGHNESS, 0, 0), `class ${materialClass}`);
    }
  });

  for (const testCase of pavements) {
    it(`when ${testCase.it} goes from dry to wet, then its roughness drops and it keeps at least ${testCase.expectedMinShare} of the reflection`, () => {
      const fragment = programOf(testCase.materialClass);
      const dry = effective(fragment, testCase.materialClass, DRY_ROAD_ROUGHNESS, 0);
      const wet = effective(fragment, testCase.materialClass, DRY_ROAD_ROUGHNESS, 1);
      expect(wet.roughness, `roughness ${dry.roughness} -> ${wet.roughness}`).toBeLessThan(dry.roughness - 0.2);
      expect(wet.share >= testCase.expectedMinShare && wet.share > dry.share + 0.15, `share ${dry.share} -> ${wet.share}`).toBeTruthy();
    });
  }
});

describe("given a world surface shaded by its material kind when snow lies", () => {
  /** The snow a surface of `materialClass` holds (0 to 1) under `snow`, its own normal's up component `up`, where the drifts lie by `noise`: by the shader's own text. */
  const whiteness = (materialClass: MaterialId, snow: number, up: number, noise: number): number => whitenessOf(tagMaterial(new THREE.MeshStandardMaterial(), materialClass), snow, up, noise);

  function whitenessOf(material: THREE.MeshStandardMaterial, snow: number, up: number, noise: number): number {
    const shader = compile(material);
    expect(shader.uniforms.materialSnow, "the shared uniform object").toBe(MATERIAL_SNOW);
    const { fragmentShader } = shader;
    must(fragmentShader.includes("if (materialSnow > 0.0) {"), "the branch a clear frame does not take");
    must(fragmentShader.includes("dot(normalize(nonPerturbedNormal)"), "the surface's own normal, not its relief's");
    must(fragmentShader.includes("float materialLevel = materialSnow * materialWetShare * MATERIAL_SNOW[materialSnowClass] * materialUp;"), "how deep it lies");
    const edge = /materialSnowK = smoothstep\(materialDrift, materialDrift \+ ([\d.]+), materialLevel\);/.exec(fragmentShader);
    must(edge, "the drifts' edge");
    const { from, to } = upLine(fragmentShader);
    const snowClass = fragmentShader.includes("#define SNOW_OF_ROAD") ? MAT.ROAD_ASPHALT : (material.userData.materialClass as MaterialId);
    const held = tableOf(fragmentShader, "MATERIAL_SNOW")[MATERIALS[snowClass][1]]! * Number(shader.uniforms.materialWetShare?.value);
    const drift = (1 - Number(edge[1])) * noise;
    return step(drift, drift + Number(edge[1]), snow * held * step(from, to, up));
  }

  // mutation: sed -i 's/dark: 0.15, snow: 1 }/dark: 0.15, snow: 0 }/' src/game/vehicle/material-class.ts
  // mutation: sed -i 's/ id === MAT.GUN_STEEL ? 0 : 1): T {/ 1): T {/' src/game/vehicle/material-class.ts
  it("when it is deep, then roofs, lawns, sidewalks and benches are white all over and the road all but bare patches; walls, rooms, glass and a gun in a hand are not", () => {
    for (const materialClass of [MAT.BUILDING_ROOF, MAT.WINDOW_SILL, MAT.PATCH_GRASS, MAT.CONCRETE, MAT.BENCH_MAPLE]) expect(whiteness(materialClass, 1, 1, 1), MATERIALS[materialClass][0]).toBe(1);
    expect(whiteness(MAT.ROAD_ASPHALT, 1, 1, 0.3), "the road in a drift").toBe(1);
    expect(whiteness(MAT.ROAD_ASPHALT, 1, 1, 1), "the road where it blew clear").toBe(0);
    for (const materialClass of [MAT.BUILDING_WALL, MAT.PATCH_GRASS]) expect(whiteness(materialClass, 1, 0, 0.3), `${MATERIALS[materialClass][0]} upright`).toBe(0);
    for (const materialClass of [MAT.INDOOR_CONCRETE, MAT.WINDOW_PANE, MAT.GUN_STEEL]) expect(whiteness(materialClass, 1, 1, 0.3), MATERIALS[materialClass][0]).toBe(0);
  });

  // mutation: sed -i 's/^  materialSnowK \*= 1.0 - .*snowTrodden(materialWorld.xz);/  materialSnowK *= 1.0;/' src/game/vehicle/material-class.ts
  // mutation: sed -i '/^  applySnowTracks(material);/d' src/game/present/prefabs.ts
  it("when it is trodden, then a street and a sidewalk's slabs ask the mark map for it, inside the snow's own branch; a roof does not", () => {
    stubBrowser();
    const road = tagMaterial(new THREE.MeshStandardMaterial(), MAT.ROAD_ASPHALT);
    applyMarkMap(road);
    const slab = makePrefabMaterials(raceTextures(), true).paving;
    must(slab instanceof THREE.MeshStandardMaterial, "the slabs' material");
    const asks = (material: THREE.MeshStandardMaterial): boolean => {
      const { fragmentShader } = compile(material);
      const branch = fragmentShader.slice(fragmentShader.indexOf("if (materialSnow > 0.0) {"));
      return fragmentShader.includes("#define SNOW_TRACKS") && /materialSnowK \*= 1\.0 - [\d.]+ \* snowTrodden\(materialWorld\.xz\);/.test(branch);
    };
    expect(asks(road), "the street").toBe(true);
    expect(asks(slab), "the slabs").toBe(true);
    expect(asks(tagMaterial(new THREE.MeshStandardMaterial(), MAT.BUILDING_ROOF)), "a roof").toBe(false);
  });

  // mutation: remove `  applyRoadSnow(material);` from makeMaterial in src/game/present/scenery-assets-art.ts
  it("when it lies on a crossing, then its stripes hold what the road under them holds, drift by drift, and are trodden with it", () => {
    stubBrowser();
    const [stripes] = assetParts(PREFAB.assetDecal, "ground", makePrefabMaterials(raceTextures(), true));
    must(stripes?.material instanceof THREE.MeshStandardMaterial, "the stripes' material");
    for (const snow of [0.3, 0.6, 1]) for (let noise = 0; noise <= 1; noise += 0.1) expect(whitenessOf(stripes.material, snow, 1, noise), `snow ${snow}, noise ${noise.toFixed(1)}`).toBe(whiteness(MAT.ROAD_ASPHALT, snow, 1, noise));
    expect(compile(stripes.material).fragmentShader, "asks what is pressed into it").toContain("#define SNOW_TRACKS");
  });

  it("when half of it has melted, then a sidewalk is white in the drifts and bare between them; when none lies, then nothing is white", () => {
    expect(whiteness(MAT.CONCRETE, 0.5, 1, 0.2), "in a drift").toBe(1);
    expect(whiteness(MAT.CONCRETE, 0.5, 1, 0.8), "between them").toBe(0);
    expect(whiteness(MAT.CONCRETE, 0, 1, 0), "with none").toBe(0);
  });
});

/** A lit world material's effective dry and wet state, off the program its compile hook builds. */
function dryAndWet(material: THREE.MeshStandardMaterial) {
  const shader = compile(material);
  expect(shader.uniforms.materialWet, "reads the shared wet object").toBe(MATERIAL_WET);
  const materialClass = material.userData.materialClass as MaterialId;
  const wetShare = Number(shader.uniforms.materialWetShare?.value);
  const dark = tableOf(shader.fragmentShader, "MATERIAL_DARK")[MATERIALS[materialClass][1]]!;
  return { dark, dry: effective(shader.fragmentShader, materialClass, material.roughness, 0), wet: effective(shader.fragmentShader, materialClass, material.roughness, wetShare) };
}

function assertWetter(state: ReturnType<typeof dryAndWet>): void {
  const { dry, wet, dark } = state;
  expect(dark, "a wet surface loses albedo, so the road darkens as it glosses").toBeGreaterThan(0);
  expect(wet.roughness < dry.roughness - 0.3 && wet.share > dry.share, `roughness ${dry.roughness} -> ${wet.roughness}, share ${dry.share} -> ${wet.share}`).toBeTruthy();
}

describe("given the stage's ground and the showcase's floor", () => {
  it("when Wet is turned on and off, then the one wet uniform follows it and the ground reads wetter", () => {
    stubBrowser();
    const stage = new WorldStage(new THREE.Scene());
    stage.setWet(true);
    expect(MATERIAL_WET.value, "wet").toBe(1);
    assertWetter(dryAndWet(stage.ground.material as THREE.MeshStandardMaterial));
    stage.setWet(false);
    expect(MATERIAL_WET.value, "dry again").toBe(0);
  });

  // mutation: sed -i 's/^    MATERIAL_WET.value = this.wet ? 1 : (this.weather?.wet ?? 0);/    MATERIAL_WET.value = (this.weather?.wet ?? 0) > 0 || this.wet ? 1 : 0;/' src/game/present/engine-world.ts
  it("when the weather wets the ground, then it is as wet as the weather says; Wet on makes it wet through, and off again gives it back to the weather, until the course is left", () => {
    stubBrowser();
    const stage = new WorldStage(new THREE.Scene());
    const now = { ...newWeather(), wet: 0.4 };
    stage.setWeather(now);
    expect(MATERIAL_WET.value, "four tenths wet").toBe(0.4);
    stage.setWet(true);
    expect(MATERIAL_WET.value, "Wet on").toBe(1);
    stage.setWet(false);
    expect(MATERIAL_WET.value, "Wet off").toBe(0.4);
    stage.setWeather(null);
    expect(MATERIAL_WET.value, "the course left").toBe(0);
  });

  // mutation: sed -i 's/ this.weather.ice \/ this.weather.wet;/ 0;/' src/game/present/engine-world.ts
  it("when half of the water on the ground is frozen, then the ground is told so, a smoother and paler gloss than water's, until the course is left", () => {
    stubBrowser();
    const stage = new WorldStage(new THREE.Scene());
    const shader = compile(tagMaterial(new THREE.MeshStandardMaterial(), MAT.ASPHALT));
    expect(shader.uniforms.materialIce, "the shared uniform object").toBe(MATERIAL_ICE);
    const smoothest = /min\(roughnessFactor, mix\(WET_ROUGHNESS, ([\d.]+), materialIce\)\)/.exec(shader.fragmentShader);
    must(smoothest, "the roughness of ice");
    expect(Number(smoothest[1]), "the roughness of ice").toBeLessThan(constantOf(shader.fragmentShader, "WET_ROUGHNESS"));
    stage.setWeather({ ...newWeather(), wet: 0.8, ice: 0.4 });
    expect(MATERIAL_ICE.value, "the frozen share").toBe(0.5);
    stage.setWeather({ ...newWeather(), wet: 0.8 });
    expect(MATERIAL_ICE.value, "a mild rain").toBe(0);
    stage.setWeather({ ...newWeather(), wet: 0.8, ice: 0.4 });
    stage.setWeather(null);
    expect(MATERIAL_ICE.value, "the course left").toBe(0);
  });

  it("when the showcase's floor is compiled, then it is a lit wet-prone surface that Wet changes as it does the ground", () => {
    stubBrowser();
    const floor = new ShowcaseArt().group.children.find((child): child is THREE.Mesh => child instanceof THREE.Mesh && child.geometry instanceof THREE.CircleGeometry);
    must(floor, "the floor");
    must(floor.material instanceof THREE.MeshStandardMaterial, "a lit material");
    const state = dryAndWet(floor.material);
    assertWetter(state);
    expect(state.wet.roughness, `the floor stays too rough for the back light's hot spot: ${state.wet.roughness}`).toBeGreaterThan(0.5);
  });

  it("when the garage's floor is compiled, then it is interior and Wet leaves it as it was", () => {
    stubBrowser();
    const floor = new GarageArt().group.children.find((child): child is THREE.Mesh => child instanceof THREE.Mesh && child.geometry instanceof THREE.PlaneGeometry && child.position.y === 0);
    must(floor?.material instanceof THREE.MeshStandardMaterial, "a lit floor");
    const { dry, wet } = dryAndWet(floor.material);
    assertSame(wet, dry, "garage floor");
  });
});
