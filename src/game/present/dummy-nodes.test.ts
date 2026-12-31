import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { diffuseColor, instanceIndex, normalViewGeometry, positionView, positionViewDirection, vec3 } from "three/tsl";
import { MeshStandardNodeMaterial, type Node } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { carLookOf, type Rgb, type Scalar } from "../vehicle/car-look-stack.ts";
import { applyNodePatches } from "../vehicle/material-seam.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { type DriverLook, driverLook, FRONT, OUTFIT } from "./driver-look.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { DECAL_FLAT, FABRIC, FABRIC_MAP } from "./dummy-cloth.ts";
import { PAINT_LOOK } from "./dummy-face-paint.ts";
import { hairEdges } from "./dummy-hair.ts";
import { provideDummyNodes } from "./dummy-nodes.ts";
import { MARK } from "./dummy-person.ts";
import { ARMPIT_RAISE_TO, BONES_ATTRIBUTE, CAPPED, FLAGS_AT, isDrawn, KINDS_ATTRIBUTE, LEFT_ARM, LIDS_AT, ORBS_AT, PRINT_ATTRIBUTE, RIGHT_ARM, ROLE, ROW_TEXELS, SHAPE_WOMAN_ATTRIBUTE, SITE, TORSO } from "./dummy-rig.ts";
import { applyDolls, DOLL_LOOK, SKIN_SSS } from "./dummy-shader.ts";
import { faceReliefMap, printMap } from "./dummy-texture.ts";
import { VERTEX_ATTRIBUTES as ATTRIBUTES, youngTexelOf } from "./dummy-vertex.test-util.ts";
import { youngTexture } from "./dummy-young-shape.ts";
import { type GlslValue, glslProgram } from "./glsl-run.test-util.ts";
import { type NodeValue, valueOf } from "./node-graph.test-util.ts";
import { PARTS } from "./ragdoll-body.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";
import { RIM_LIGHT } from "./rim-light.ts";
import { buildShader, shaderRenderer } from "./wgsl-build.test-util.ts";

stubBrowser();

/** The skin's look is on, as on the high tiers with the rim light's slider up: its share of a point is read through it. */
const sssBefore = SKIN_SSS.value;
const rimBefore = RIM_LIGHT.value;
beforeAll(() => {
  provideDummyNodes();
  SKIN_SSS.value = 1;
  RIM_LIGHT.value = 1;
});
afterAll(() => {
  SKIN_SSS.value = sssBefore;
  RIM_LIGHT.value = rimBefore;
});

/** What a pixel spans (m): where the paint is whole, where it goes over into the picture, and down the street. */
const SPANS = { near: 0.0011, edge: 0.0033, far: 0.006 } as const;
/** Every point is a metre from the eye, straight ahead, its normal turned a little away. */
const EYE = { view: [0, 0, 1], normal: [0, 0.6, 0.8] } as const;
/** The textures by the numbers the GLSL is handed for its samplers. */
const SAMPLER = { dolls: 0, prints: 1, faceRelief: 2, fabrics: 3, decals: 4, youngs: 5 } as const;
/** A decal's flat texel that paints nothing. */
const NO_DECAL = [DECAL_FLAT / 255, DECAL_FLAT / 255, 1, 0] as const;
/** How far apart the two may be: the GLSL prints some of its numbers with five decimals. */
const OFF = { place: 2e-5, shade: 2e-3 } as const;

type Marks = { weight?: number; strength?: number; drunk?: number; band?: number; spirits?: number; bits?: number };

/** A crowd marks word (`dummy-person.ts`): weight and strength in sixteenths, 8 the usual; the age band, 3 an adult. */
const marksOf = ({ weight = 8, strength = 8, drunk = 0, band = 3, spirits = 0, bits = 0 }: Marks): number => (weight ^ 8) | ((strength ^ 8) << 4) | (drunk << 8) | ((band ^ 3) << 11) | (spirits << 14) | bits;

const person = (who: number, over: Partial<DriverLook>, marks: Marks): DriverLook => ({ ...driverLook(1, 0), woman: false, who, ...over, marks: marksOf(marks) });

const PEOPLE: Readonly<Record<string, DriverLook>> = {
  "a drunk woman with a black eye and a bandage": person(11, { woman: true }, { drunk: 6, spirits: 1, bits: MARK.blackEye | MARK.bandage }),
  "a strong bearded man with his arm in plaster": person(23, {}, { strength: 15, weight: 5, spirits: 2, bits: MARK.plaster }),
  "an old heavy woman": person(38, { woman: true }, { weight: 15, band: 6 }),
  "a child": person(52, {}, { band: 1, weight: 4 }),
  "a girl of nine": person(58, { woman: true, age: 9 }, { band: 1 }),
  "an old portly man with a black eye": person(67, { portly: true }, { band: 5, bits: MARK.blackEye }),
  "a woman who is expecting": person(74, { woman: true }, { bits: MARK.expecting }),
  "a painter in splashed clothes": person(81, {}, { bits: MARK.paint }),
};

/** A texel of a texture that is only read: smooth, and other for each texture, layer and level. */
const picture = (sampler: number, [u, v]: readonly number[], layer: number, level: number): readonly number[] => [1, 2, 3, 4].map((lane) => 0.5 + 0.5 * Math.sin(u! * 3.1 * lane + v! * 5.7 + layer * 1.3 + level * 0.4 + sampler * lane));

type Lanes = readonly number[];
const lanes = (value: GlslValue | NodeValue): Lanes => (typeof value === "object" ? (value as Lanes) : [Number(value)]);
/** The furthest two lanes are apart; a lane that is no number in both (the normal of a corner that has none, made a unit long) is alike. */
const apart = (a: Lanes, b: Lanes): number => Math.max(...a.map((lane, at) => (Object.is(lane, b[at]) ? 0 : Math.abs(lane - b[at]!))));

/** How far his arms are raised (rad): past where the armpit's corrective has all its share. */
const RAISED = 1.3;

/** `look` with his arms raised and every other part turned a little, so that blended skin is, his holding hand round a thing whose axis leans. */
function standing(look: DriverLook, mesh = new DummyMesh(1), slot = 0): DummyMesh {
  mesh.dress(slot, false, look);
  const [centre, turn] = [new THREE.Vector3(), new THREE.Quaternion()];
  for (const [k, { c }] of PARTS.entries()) {
    const raised = k === LEFT_ARM ? -RAISED : k === RIGHT_ARM ? RAISED : -0.04 * (k % 5);
    mesh.pose(slot, k, centre.fromArray(c), turn.setFromEuler(new THREE.Euler(0.06 * (k % 3), 0.05 * (k % 4), raised)));
  }
  mesh.closeHand(slot, HELD.cup, new THREE.Vector3(0.25, 0.2, 1).normalize());
  mesh.eyes(slot, 0.25, 0.1);
  return mesh;
}

/** The dummies' lit patch alone on a material that reads `mesh`'s pose texture. */
function patchedMaterial(mesh: DummyMesh): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial();
  applyDolls(material, mesh["dolls"], true, { value: -1 });
  return material;
}

const texelOf = (mesh: DummyMesh, texel: number, row: number): Lanes => Array.from(mesh["rows"].subarray((row * ROW_TEXELS + texel) * 4, (row * ROW_TEXELS + texel + 1) * 4));

/** How a value changes over a pixel `span` m wide, along the screen (`axis` 0) or up it (1): a place's slope is made of the place itself, so two shaders that disagree on the place disagree on its slope. */
function slopeOf(value: Lanes, span: number, axis: 0 | 1): Lanes {
  if (value.length < 3) return axis === 0 ? [span, 0] : [0, span];
  const lean = 0.5 * Math.sin(20 * value[axis]! + 9 * value[2]!);
  return axis === 0 ? [span, 0, lean * span] : [0, span, lean * span];
}

/** The patch's two GLSL stages without three's own, run for one vertex and for the point of the skin at it. */
function glslOf(mesh: DummyMesh, span: () => number) {
  const shader = { uniforms: {}, vertexShader: "#include <common>\nvoid main() {\n#include <beginnormal_vertex>\n#include <begin_vertex>\n}", fragmentShader: "#include <common>\nvoid main() {\n#include <map_fragment>\nvec3 normal = vNormal;\nfloat faceDirection = 1.0;\n#include <normal_fragment_maps>\n}" };
  const material = patchedMaterial(mesh);
  Reflect.apply(material.onBeforeCompile, material, [shader]);
  const read = (sampler: GlslValue, at: GlslValue, level: GlslValue = 0): GlslValue => (sampler === SAMPLER.decals ? NO_DECAL : picture(Number(sampler), lanes(at), lanes(at)[2] ?? 0, Number(level)));
  const builtins = {
    texelFetch: (sampler: GlslValue, at: GlslValue) => (sampler === SAMPLER.dolls ? texelOf(mesh, lanes(at)[0]!, lanes(at)[1]!) : sampler === SAMPLER.youngs ? youngTexelOf(lanes(at)) : NO_DECAL),
    texture: read,
    texture2D: read,
    textureLod: read,
    fwidth: (value: GlslValue) => (typeof value === "object" ? lanes(value).map(span) : span()),
    dFdx: (value: GlslValue) => slopeOf(lanes(value), span(), 0),
    dFdy: (value: GlslValue) => slopeOf(lanes(value), span(), 1),
  };
  return { vertex: glslProgram(shader.vertexShader, builtins), fragment: glslProgram(shader.fragmentShader, builtins) };
}

/** What the fragment is handed that is the same at every point. */
const HANDED = { ...SAMPLER, vViewPosition: EYE.view, vNormal: EYE.normal, diffuseColor: [1, 1, 1, 1], uSkinSss: 1, uRim: 1, uViewHidden: -1 };
const VARYINGS = ["vPrint", "vDollRole", "vDollRegion", "vDollOwn", "vDollColour", "vDollSlot", "vDollWord", "vDollNeckP"] as const;
const IDENTITY = [0, 1, 2, 3].map((column) => [0, 1, 2, 3].map((row) => Number(row === column)));

type Shading = { height: Scalar; roughness: Scalar; env: Scalar };
type Skin = { position: Rgb; normal: Rgb };

/** The dummies' node graphs as a build of the material leaves them: the skinned vertex, the colour over the map, and the finish. */
function graphsOf(mesh: DummyMesh): { place: Node; normal: Node; colour: Node; finish: Node; facing: Node } {
  const material = patchedMaterial(mesh);
  const node = new MeshStandardNodeMaterial();
  applyNodePatches(material, node);
  const look = carLookOf(node);
  const missing = (): never => {
    throw new Error("the dummies' patch made no graph");
  };
  let [colour, facing]: [Rgb | null, Rgb | null] = [null, null];
  // Layers run from the highest rank down: this one is last.
  look.add(look.mapColours, -1, (value) => (colour = value));
  look.add(look.normals, -1, (value) => (facing = value));
  buildShader(shaderRenderer(element()), new THREE.InstancedMesh(mesh.geometry, material, 1), node);
  const [skin, shading] = [look.once<Skin>("doll-skin", missing), look.once<Shading>("doll-shading", missing)];
  return { place: skin.position, normal: skin.normal, colour: colour ?? missing(), finish: vec3(shading.roughness, shading.env, shading.height), facing: facing ?? missing() };
}

/** Works the graphs out at a vertex whose attributes are `held`, a pixel spanning `span` m. */
function readAt(graph: Node, mesh: DummyMesh, held: Readonly<Record<string, Lanes>>, span: number, facing: Lanes = EYE.normal): Lanes {
  const samplers = new Map<unknown, number>([[printMap(), SAMPLER.prints], [faceReliefMap(), SAMPLER.faceRelief], [FABRIC_MAP, SAMPLER.fabrics]]);
  const given = new Map<Node, NodeValue>([[diffuseColor, [1, 1, 1, 1]], [instanceIndex, 0], [positionView, EYE.view.map((lane) => -lane)], [positionViewDirection, EYE.view], [normalViewGeometry, facing]]);
  const value = valueOf(graph, (node, work) => {
    const known = given.get(node);
    if (known !== undefined) return known;
    if (node.type === "MaterialNode" && Reflect.get(node, "scope") === "normal") return facing;
    // Only front faces are drawn.
    if (node.type === "FrontFacingNode") return true;
    if (node.type === "AttributeNode") return held[String(Reflect.get(node, "_attributeName"))];
    const slope = node.type === "MathNode" ? ["dFdx", "dFdy"].indexOf(String(Reflect.get(node, "method"))) : -1;
    if (slope >= 0) return slopeOf(lanes(work(Reflect.get(node, "aNode") as Node)), span, slope === 0 ? 0 : 1);
    if (node.type === "MathNode" && Reflect.get(node, "method") === "fwidth") {
      const of = work(Reflect.get(node, "aNode") as Node);
      return typeof of === "object" ? of.map(() => span) : span;
    }
    if (node.type !== "TextureNode") return undefined;
    const map: unknown = Reflect.get(node, "value");
    if (map === DOLL_LOOK.decals) return NO_DECAL;
    const [at, layer, level] = ["uvNode", "depthNode", "levelNode"].map((key) => Reflect.get(node, key) as Node | null).map((input) => (input === null ? [0] : lanes(work(input))));
    if (map === mesh["dolls"]) return texelOf(mesh, at![0]!, at![1]!);
    if (map === youngTexture()) return youngTexelOf(at!);
    const sampler = samplers.get(map);
    must(sampler !== undefined, "a texture both shaders read");
    return picture(sampler, at!, layer![0]!, level![0]!);
  });
  return lanes(value);
}

/** Whether a vertex blends the torso with an upper arm, by its `bones`. */
const isArmpit = ([a, b, w]: Lanes): boolean => a === TORSO && (b === LEFT_ARM || b === RIGHT_ARM) && w! > 0 && w! < 1;

/** Whether a face's vertex, by its `print`, lies on an eye or the mouth. */
function isFeature([u, v]: Lanes): boolean {
  const { metres, originV, eyeX, eyeY, mouthY } = PAINT_LOOK;
  const [x, y] = [Math.abs(u! - 0.5) * metres[0]!, (v! - originV) * metres[1]!];
  return (x < 0.025 && Math.abs(y - mouthY) < 0.009) || (Math.abs(x - eyeX) < 0.016 && Math.abs(y - eyeY) < 0.008);
}

/** The vertices of `mesh`'s slot that are read: every one of the eyes and the mouth, one in so many of the rest of the face, of the armpits, of the forearms a wrap goes on, of the rest of the body and of what is worn. */
function sampled(mesh: DummyMesh): { held: Record<string, Lanes> }[] {
  const { geometry } = mesh;
  const flags = mesh["rows"][FLAGS_AT * 4]!;
  /** A cap's crown is a small shell: read closer. */
  const everyWorn = (vertex: number): number => ((kinds.getY(vertex) & CAPPED) !== 0 ? 7 : 307);
  const [print, kinds, bones] = [geometry.getAttribute(PRINT_ATTRIBUTE), geometry.getAttribute(KINDS_ATTRIBUTE), geometry.getAttribute(BONES_ATTRIBUTE)];
  const out: { held: Record<string, Lanes> }[] = [];
  for (let vertex = 0, seen = 0; vertex < print.count; vertex++) {
    if (!isDrawn(kinds.getY(vertex), flags)) continue;
    const every = print.getW(vertex) > 0 ? (isFeature([print.getX(vertex), print.getY(vertex)]) ? 1 : 11) : print.getW(vertex) < 0 ? 47 : isArmpit([bones.getX(vertex), bones.getY(vertex), bones.getZ(vertex)]) ? 13 : vertex < BODY_VERTICES ? 101 : everyWorn(vertex);
    if (seen++ % every !== 0) continue;
    out.push({ held: Object.fromEntries(ATTRIBUTES.map((name) => [name, Array.from({ length: geometry.getAttribute(name).itemSize }, (_, lane) => geometry.getAttribute(name).getComponent(vertex, lane))])) });
  }
  return out;
}

/** What of the GLSL's `face` is wet at a face's point: under the eyes a lip, else an open eye. */
function wetAt(face: GlslValue | undefined, [, v]: Lanes): "lip" | "eye" | null {
  if (typeof face !== "object" || !("wet" in face)) return null;
  if (v! < PAINT_LOOK.originV + (PAINT_LOOK.eyeY - 0.02) / PAINT_LOOK.metres[1]!) return Number(face.wet) > 0.2 ? "lip" : null;
  return Number(face.wet) > 0.3 ? "eye" : null;
}

/** Both shaders at every sampled point of `look`: the furthest their places, normals, colours and finishes are apart, and how many points the GLSL painted, haired and wrapped near the eye. */
function compared(look: DriverLook, shut = 0) {
  const mesh = standing(look);
  mesh["rows"][LIDS_AT * 4 + 3] = shut;
  let span = 0;
  const [glsl, graphs] = [glslOf(mesh, () => span), graphsOf(mesh)];
  const worst = { place: 0, normal: 0, colour: 0, finish: 0 };
  const seen = { points: 0, armpits: 0, painted: 0, openEyes: 0, wetLips: 0, haired: 0, wrapped: 0, splashed: 0, gloved: 0, knitted: 0 };
  for (const { held } of sampled(mesh)) {
    const placed = glsl.vertex({ ...held, ...SAMPLER, instanceMatrix: IDENTITY, gl_InstanceID: 0 });
    worst.place = Math.max(worst.place, apart(lanes(placed("transformed")!), readAt(graphs.place, mesh, held, 0)));
    worst.normal = Math.max(worst.normal, apart(lanes(placed("objectNormal")!), readAt(graphs.normal, mesh, held, 0)));
    const handed = { ...HANDED, vSprayP: held.position!, vSprayN: held.normal!, ...Object.fromEntries(VARYINGS.map((name) => [name, placed(name)!])) };
    seen.points++;
    seen.armpits += Number(isArmpit(held[BONES_ATTRIBUTE]!));
    for (const [where, across] of Object.entries(SPANS)) {
      span = across;
      const drawn = glsl.fragment(handed);
      worst.colour = Math.max(worst.colour, apart(lanes(drawn("diffuseColor")!).slice(0, 3), readAt(graphs.colour, mesh, held, across)));
      worst.finish = Math.max(worst.finish, apart(["dollRoughness", "dollEnv", "dollHeight"].map((name) => Number(drawn(name))), readAt(graphs.finish, mesh, held, across)));
      if (where !== "near") continue;
      const role = Math.round(held[KINDS_ATTRIBUTE]![0]!);
      seen.gloved += Number(role === ROLE.SKIN && Number(drawn("dollFabric")) === FABRIC.LEATHER);
      seen.knitted += Number(role === ROLE.HAIR && Number(drawn("dollFabric")) === FABRIC.JERSEY);
      seen.painted += Number(Number(drawn("faceNearness") ?? 0) > 0);
      const wet = wetAt(drawn("face"), held[PRINT_ATTRIBUTE]!);
      seen.openEyes += Number(wet === "eye");
      seen.wetLips += Number(wet === "lip");
      seen.haired += Number(Number(drawn("hairOn") ?? 0) > 0.1);
      seen.wrapped += Number(Number(drawn("wrapOn") ?? 0) > 0.1);
      seen.splashed += Number(Number(drawn("paintBlot") ?? 0) > 0.1 && lanes(drawn("paintDraw")!)[2]! > 0.45);
    }
  }
  return { worst, seen };
}

describe("given a drunk woman with a black eye, her dummy's GLSL run beside its node graph", () => {
  // mutation: sed -i 's/  const upper = mix(lifted, lower, shut);/  const upper = lifted;/' src/game/present/dummy-paint-nodes.ts
  it("when her lids are half shut and shut, then both draw her in one colour and finish, and nothing of a shut eye shows", () => {
    const look = PEOPLE["a drunk woman with a black eye and a bandage"]!;
    expect(compared(look).seen.openEyes, "control: points of her open eyes").toBeGreaterThan(0);
    for (const shut of [0.5, 1]) {
      const { worst, seen } = compared(look, shut);
      expect(worst.colour, `${shut} shut: the furthest a colour is off`).toBeLessThan(OFF.shade);
      expect(worst.finish, `${shut} shut: the furthest a roughness, a sheen or a relief is off`).toBeLessThan(OFF.shade);
      if (shut === 1) expect(seen.openEyes, "points of her shut eyes that show the eye").toBe(0);
    }
  });
});

describe("given an old heavy woman in the third slot, and somebody who has just left the first", () => {
  it("when the one instance is drawn, then both shaders draw her: her places are those of the first slot's when she stands in that alone, and her colours alike in both", () => {
    const look = PEOPLE["an old heavy woman"]!;
    const alone = standing(look);
    const mesh = standing(look, standing(PEOPLE["a drunk woman with a black eye and a bandage"]!, new DummyMesh(3)), 2);
    mesh.hide(0);
    expect(mesh.count, "one instance").toBe(1);
    const near = SPANS.near;
    const [glsl, graphs, glslAlone] = [glslOf(mesh, () => near), graphsOf(mesh), glslOf(alone, () => near)];
    const worst = { glsl: 0, nodes: 0, colour: 0 };
    let points = 0;
    for (const [at, { held }] of sampled(alone).entries()) {
      if (at % 2 !== 0) continue;
      points++;
      const given = { ...held, ...SAMPLER, instanceMatrix: IDENTITY, gl_InstanceID: 0 };
      const [placed, first] = [glsl.vertex(given), lanes(glslAlone.vertex(given)("transformed")!)];
      worst.glsl = Math.max(worst.glsl, apart(lanes(placed("transformed")!), first));
      worst.nodes = Math.max(worst.nodes, apart(readAt(graphs.place, mesh, held, 0), first));
      const drawn = glsl.fragment({ ...HANDED, vSprayP: held.position!, vSprayN: held.normal!, ...Object.fromEntries(VARYINGS.map((name) => [name, placed(name)!])) });
      worst.colour = Math.max(worst.colour, apart(lanes(drawn("diffuseColor")!).slice(0, 3), readAt(graphs.colour, mesh, held, near)));
    }
    expect(points, "points read").toBeGreaterThan(50);
    expect(worst.glsl, "the GLSL's places (m)").toBeLessThan(OFF.place);
    expect(worst.nodes, "the node graph's places (m)").toBeLessThan(OFF.place);
    expect(worst.colour, "the colours").toBeLessThan(OFF.shade);
  });
});

describe("given a woman's lofted hair, its GLSL run beside its node graph", () => {
  // mutation: sed -i 's/const parted = select(v.role.equal(ROLE.LOCKS), partingAt(v.own, pixel.facing), 0);/const parted = float(0);/' src/game/present/dummy-nodes.ts
  it("when points on her parting and 4 mm beside it are drawn, then both show scalp on it and hair beside it, in one colour", () => {
    const mesh = standing(PEOPLE["an old heavy woman"]!);
    const near = SPANS.near;
    const [glsl, graphs] = [glslOf(mesh, () => near), graphsOf(mesh)];
    const { part, top } = hairEdges().hers;
    const { geometry } = mesh;
    const role = geometry.getAttribute(KINDS_ATTRIBUTE);
    const flags = mesh["rows"][FLAGS_AT * 4]!;
    const vertex = Array.from({ length: role.count }, (_, v) => v).find((v) => v >= BODY_VERTICES && role.getX(v) === ROLE.LOCKS && isDrawn(role.getY(v), flags))!;
    const shades = [0, 0.004].map((off) => {
      const at = [part + off, top + 0.02, 0.02];
      const held = Object.fromEntries(ATTRIBUTES.map((name) => [name, Array.from({ length: geometry.getAttribute(name).itemSize }, (_, lane) => geometry.getAttribute(name).getComponent(vertex, lane))]));
      for (const name of ["position", SHAPE_WOMAN_ATTRIBUTE]) held[name] = held[name]!.map((lane, k) => at[k] ?? lane);
      const placed = glsl.vertex({ ...held, ...SAMPLER, instanceMatrix: IDENTITY, gl_InstanceID: 0 });
      const drawn = glsl.fragment({ ...HANDED, vSprayP: held.position!, vSprayN: held.normal!, ...Object.fromEntries(VARYINGS.map((name) => [name, placed(name)!])) });
      expect(apart(lanes(drawn("diffuseColor")!).slice(0, 3), readAt(graphs.colour, mesh, held, near)), `${off} m off the parting: how far the colours are apart`).toBeLessThan(OFF.shade);
      return Number(drawn("parted"));
    });
    expect(shades[0], "scalp on the parting").toBeGreaterThan(0.9);
    expect(shades[1], "scalp beside it").toBe(0);
  });
});

describe("given somebody in a coat, gloves, boots and a knitted cap, the dummy's GLSL run beside its node graph", () => {
  // mutation: sed -i 's/select(isGloved(scoop), int(pick.SHOES), int(pick.BARE))/int(pick.BARE)/' src/game/present/dummy-nodes.ts
  it("when a hand and the cap are drawn, then both draw the hand in the boots' leather and the cap knitted, in one colour, roughness, sheen and relief, and with no gloves on and a peaked cap neither", () => {
    const dressed = person(23, { outfit: OUTFIT.LONG_SLEEVE, front: FRONT.COAT, accent: 0xd9cdb0, hat: 0x6e1f36, knitted: true, gloves: true, boots: 0x33241b }, {});
    const { worst, seen } = compared(dressed);
    expect(seen.gloved, "points of the hands in leather").toBeGreaterThan(3);
    expect(seen.knitted, "points of the cap in jersey").toBeGreaterThan(3);
    expect(worst.place, "the furthest a vertex is off (m)").toBeLessThan(OFF.place);
    expect(worst.colour, "the furthest a colour is off").toBeLessThan(OFF.shade);
    expect(worst.finish, "the furthest a roughness, a sheen or a relief is off").toBeLessThan(OFF.shade);
    const warm = compared({ ...dressed, gloves: false, knitted: false }).seen;
    expect([warm.gloved, warm.knitted], "without them").toEqual([0, 0]);
  });
});

describe("given people of every kind the crowd draws, their dummies' GLSL run beside their node graph", () => {
  for (const [who, look] of Object.entries(PEOPLE)) {
    it(`when ${who} holds something up, then both put each point of the skin and clothes at one place and draw it in one colour, roughness, sheen and relief, near the eye and far`, () => {
      const { worst, seen } = compared(look);
      expect(seen.points, "control: points read").toBeGreaterThan(60);
      expect(1 - Math.cos(RAISED), "control: the arms' raise").toBeGreaterThan(ARMPIT_RAISE_TO);
      expect(seen.armpits, "control: points of the armpits").toBeGreaterThan(3);
      expect(seen.painted, "control: points of a painted face").toBeGreaterThan(15);
      expect(seen.wetLips, "control: points of the lips").toBeGreaterThan(0);
      expect(seen.haired, "control: points under painted hair").toBeGreaterThan(0);
      expect(seen.wrapped > 0, "control: a wrap is drawn on those who wear one").toBe((look.marks! & (MARK.bandage | MARK.plaster)) !== 0);
      expect(seen.splashed > 0, "control: paint is on a painter's clothes").toBe((look.marks! & MARK.paint) !== 0);
      expect(worst.place, "the furthest a vertex is off (m)").toBeLessThan(OFF.place);
      expect(worst.normal, "the furthest a normal is off").toBeLessThan(OFF.shade);
      expect(worst.colour, "the furthest a colour is off").toBeLessThan(OFF.shade);
      expect(worst.finish, "the furthest a roughness, a sheen or a relief is off").toBeLessThan(OFF.shade);
    });
  }
});

/** What each part trails by (m, torso's frame): hair and skirt rise and swing aside, so on one side they press into the body and flare. */
const LAGS: Readonly<Record<keyof typeof SITE, Lanes>> = { LEFT_BUST: [0.01, -0.02, 0.004], RIGHT_BUST: [-0.008, 0.02, 0.003], HAIR: [0.07, 0.12, -0.05], HEM: [-0.06, 0.05, 0.04], BELLY: [0.012, -0.03, 0.006] };
/** One in this many of the vertices that sway is read. */
const SWAYING_EACH = 23;

describe("given a lock of long hair that lies turned over, its inside to the eye", () => {
  it("when it is lit, then both shaders light it as a face that looks at the eye, where it was all pale edge", () => {
    const mesh = standing(person(26, { woman: true }, {}));
    const span = 0.001;
    const [glsl, graphs] = [glslOf(mesh, () => span), graphsOf(mesh)];
    const kinds = mesh.geometry.getAttribute(KINDS_ATTRIBUTE);
    const vertex = Array.from({ length: kinds.count }, (_, v) => v).find((v) => kinds.getX(v) === ROLE.LOCKS && isDrawn(kinds.getY(v), mesh["rows"][FLAGS_AT * 4]!))!;
    const held = Object.fromEntries(ATTRIBUTES.map((name) => [name, Array.from({ length: mesh.geometry.getAttribute(name).itemSize }, (_, lane) => mesh.geometry.getAttribute(name).getComponent(vertex, lane))]));
    const placed = glsl.vertex({ ...held, ...SAMPLER, instanceMatrix: IDENTITY, gl_InstanceID: 0 });
    const varyings = Object.fromEntries(VARYINGS.map((name) => [name, placed(name)!]));
    for (const [how, normal] of [["turned away", [0, 0.6, -0.8]], ["facing the eye", [0, 0.6, 0.8]]] as const) {
      const drawn = lanes(glsl.fragment({ ...HANDED, vNormal: normal, vSprayP: held.position!, vSprayN: held.normal!, ...varyings })("normal")!);
      // The eye looks along z: 0 is an edge, 1 a face seen flat on.
      expect(drawn[2], `${how}: how squarely GLSL's normal faces the eye`).toBeGreaterThan(0.6);
      expect(apart(drawn, readAt(graphs.facing, mesh, held, span, normal)), `${how}: how far the two normals are apart`).toBeLessThan(OFF.shade);
    }
  });
});

describe("given a heavy woman and a man in a suit, everything on them that sways trailing, their dummies' GLSL run beside their node graph", () => {
  for (const [who, look, sites, ground] of [
    ["the woman's hair, bust and belly", person(38, { woman: true }, { weight: 15 }), ["LEFT_BUST", "RIGHT_BUST", "HAIR", "BELLY"], -1000],
    ["the woman's hair, bust and belly over ground that is up to her chin", person(38, { woman: true }, { weight: 15 }), ["HAIR"], 1.6],
    ["the man's skirt and belly", person(23, { outfit: OUTFIT.SUIT }, { weight: 15 }), ["HEM", "BELLY"], -1000],
  ] as const) {
    it(`when ${who} trail, then both move each of their points to one place, a centimetre or more from where it stands still`, () => {
      const [mesh, still] = [standing(look), standing(look)];
      for (const [name, lag] of Object.entries(LAGS)) mesh["rows"].set(lag, (ORBS_AT + SITE[name as keyof typeof SITE]) * 4);
      mesh["rows"][(ORBS_AT + SITE.HAIR) * 4 + 3] = ground;
      mesh["rows"][(ORBS_AT + SITE.HEM) * 4 + 3] = Number(ground > 0);
      const [glsl, graphs, stillGlsl] = [glslOf(mesh, () => 0), graphsOf(mesh), glslOf(still, () => 0)];
      const kinds = mesh.geometry.getAttribute(KINDS_ATTRIBUTE);
      const flags = mesh["rows"][FLAGS_AT * 4]!;
      const farthest = new Map<number, number>();
      let worst = 0;
      for (let vertex = 0, seen = 0; vertex < kinds.count; vertex++) {
        const [first, second] = [kinds.getZ(vertex), kinds.getW(vertex)];
        if (first + second === 0 || !isDrawn(kinds.getY(vertex), flags) || seen++ % SWAYING_EACH !== 0) continue;
        const held = Object.fromEntries(ATTRIBUTES.map((name) => [name, Array.from({ length: mesh.geometry.getAttribute(name).itemSize }, (_, lane) => mesh.geometry.getAttribute(name).getComponent(vertex, lane))]));
        const inputs = { ...held, ...SAMPLER, instanceMatrix: IDENTITY, gl_InstanceID: 0 };
        const drawn = lanes(glsl.vertex(inputs)("transformed")!);
        worst = Math.max(worst, apart(drawn, readAt(graphs.place, mesh, held, 0)));
        const site = first > 0 ? SITE.LEFT_BUST + Math.floor(first / 2) : SITE.RIGHT_BUST + Math.floor(second / 2);
        farthest.set(site, Math.max(farthest.get(site) ?? 0, apart(drawn, lanes(stillGlsl.vertex(inputs)("transformed")!))));
      }
      for (const site of sites) expect(farthest.get(SITE[site]) ?? 0, `control: how far ${site} went (m)`).toBeGreaterThan(0.01);
      expect(worst, "the furthest the two are apart (m)").toBeLessThan(OFF.place);
    });
  }
});
