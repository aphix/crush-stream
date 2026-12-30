import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ADULT_AGE, OLDEST_DRAWN } from "../ai/civilians/civilian-ages.ts";
import { LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { MARK, WEAR } from "../ai/civilians/civilian-marks.ts";
import { HOUSE_CLOTHES, WINTER_WEAR } from "../ai/civilians/winter-wear.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { CivilianArt } from "./civilian-art.ts";
import { emptyPoses, FRAME_SECONDS, IN_SIGHT } from "./civilian-art.test-util.ts";
import { dressOfPerson } from "./civilian-dress.ts";
import { FRONT, OUTFIT, type DriverLook } from "./driver-look.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { dressRow } from "./dummy-dress.ts";
import { CREW_NECK } from "./dummy-garments.ts";
import { writePerson } from "./dummy-person.ts";
import { BONES_ATTRIBUTE, BUILD, CUTS_AT, EVERY_BUILD, FACE_AT, FLAGS_AT, HEELS, KINDS_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, ORBS_AT, PERSON_AT, PRINT_ATTRIBUTE, ROLE, ROW_TEXELS, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE, SNEAKERS, SUITED, UNIFORM } from "./dummy-rig.ts";
import { applyDolls } from "./dummy-shader.ts";
import { type GlslValue, glslProgram } from "./glsl-run.test-util.ts";
import { PARTS } from "./ragdoll-body.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";

const PLAIN: DriverLook = { woman: false, shirt: 0xc0392b, pants: 0x333840, hair: 0x3a2618, hat: null, mustache: false, who: 77 };
/** The heaviest and strongest build a marks word can say, and its three bands under 18 (the band is stored exclusive-or 3). */
const HEAVY_STRONG = 7 | (7 << 4);
const YOUNG_BANDS = [0, 1, 2].map((band) => (band ^ 3) << 11);
const OUTFITS = [undefined, ...Object.values(OUTFIT)];
const YOUNG_AGES = Array.from({ length: ADULT_AGE }, (_, age) => age);
const GROWN_AGES = Array.from({ length: OLDEST_DRAWN + 1 - ADULT_AGE }, (_, k) => ADULT_AGE + k);

/** The pose row `look` is drawn from. */
function rowOf(look: DriverLook): Float32Array {
  const row = new Float32Array(ROW_TEXELS * 4);
  dressRow(row, 0, false, look);
  writePerson(row, 0, look);
  return row;
}

/** What is not a child's about `row`, dressed from a look that is a `woman`'s or not; none is the plain body in plain clothes. */
function grownAbout(row: Float32Array, woman: boolean): string[] {
  const flags = row[FLAGS_AT * 4]!;
  const cuts = CUTS_AT * 4;
  const faults: [string, boolean][] = [
    ["a grown build", (flags & EVERY_BUILD) !== (woman ? BUILD.GIRL : BUILD.MAN)],
    ["heels, a suit or a uniform", (flags & (HEELS | SUITED | UNIFORM)) !== 0],
    ["no sneakers", (flags & SNEAKERS) === 0],
    ["a neckline that is no crew neck", CREW_NECK.some((value, k) => row[cuts + 4 + k] !== Math.fround(value))],
    ["bare legs", row[cuts + 1] !== 0],
    ["a belly", row[PERSON_AT * 4]! > 0.5],
    ["a broad chest", row[PERSON_AT * 4 + 1] !== 0],
    ["a beard", row[FACE_AT * 4 + 3] !== 0],
    ["make-up", row[FACE_AT * 4 + 11] !== 0],
  ];
  return faults.filter(([, is]) => is).map(([name]) => name);
}

/** Every look with the sexes, builds and outfits a look can name, `over` on each. */
const everyLook = (over: Partial<DriverLook>): DriverLook[] => [false, true].flatMap((woman) => [false, true].flatMap((portly) => OUTFITS.map((outfit) => ({ ...PLAIN, woman, portly, outfit, marks: HEAVY_STRONG, ...over }))));

describe("given looks of every sex, build and outfit", () => {
  // mutation: sed -i 's/^  return (look.age !== undefined \&\& look.age < ADULT_AGE) ||/  return/' src/game/present/dummy-person.ts
  it("when whoever wears one is 0 to 17, then she is drawn with the plain body in a tee or long sleeves, jeans and sneakers, with no beard or make-up", () => {
    const grown = YOUNG_AGES.flatMap((age) => everyLook({ age }).flatMap((look) => grownAbout(rowOf(look), look.woman).map((fault) => `${age}, outfit ${look.outfit}, woman ${look.woman}: ${fault}`)));
    expect(grown.join("\n"), "what is not a child's").toBe("");
    expect(grownAbout(rowOf({ ...PLAIN, woman: true, age: ADULT_AGE }), true).length, "control: a woman of 18 is not drawn so").toBeGreaterThan(3);
  });

  // mutation: sed -i 's/ || ((((look.marks ?? 0) >>> AGE_SHIFT) \& AGE_MASK) ^ ADULT_BAND) < ADULT_BAND;/;/' src/game/present/dummy-person.ts
  it("when a look has lost its age but its marks say a child, then she is drawn as a child all the same", () => {
    const grown = YOUNG_BANDS.flatMap((band) => everyLook({ marks: HEAVY_STRONG | band }).flatMap((look) => grownAbout(rowOf(look), look.woman)));
    expect(grown.join(), "what is not a child's").toBe("");
  });

  // mutation: sed -i 's/look.age < ADULT_AGE) ||/look.age <= ADULT_AGE) ||/' src/game/present/dummy-person.ts
  it("when she is 18 or older, then every number she is drawn from is what it is for a look that says no age", () => {
    for (const look of everyLook({})) {
      const row = rowOf(look);
      for (const age of GROWN_AGES) expect(firstMismatch(Array.from(rowOf({ ...look, age })), Array.from(row)), `${age}, outfit ${look.outfit}, woman ${look.woman}`).toBeUndefined();
    }
  });
});

/** So many people of the crowd, every other one a woman by her look word. */
const PEOPLE = 400;
/** Every day's clothes the marks word can ask for: her own, winter's, at home, a mourner's, to a funeral, the medics'. */
const DAYS = { "her own clothes": 0, winter: WINTER_WEAR, "at home": HOUSE_CLOTHES, mourning: MARK.mourning, "winter, mourning": WINTER_WEAR | MARK.mourning, "a funeral": WEAR.funeral, "a medic's": WEAR.crew };

/** What is not a child's about each person of the crowd at `age`, as her look word and the day dress her. */
function grownInCrowd(age: number): string[] {
  return Object.entries(DAYS).flatMap(([day, marks]) =>
    Array.from({ length: PEOPLE }, (_, person) => {
      const word = (((person % 2) << LOOK.womanShift) | (Math.imul(person + 1, 0x9e3779b1) & LOOK.hashMask)) >>> 0;
      const look: DriverLook = { ...PLAIN };
      dressOfPerson(word, 0, marks, age, look);
      const faults = grownAbout(rowOf(look), look.woman);
      if (look.front === FRONT.OPEN) faults.push("an open jacket");
      return faults.map((fault) => `${age}, person ${person}, ${day}: ${fault}`);
    }).flat(),
  );
}

describe("given four hundred people of the crowd, dressed by their looks for every kind of day", () => {
  // mutation: sed -i 's/^  const outfit = cop ? OUTFIT.UNIFORM : young ? youngOutfit : drawnOutfit;/  const outfit = cop ? OUTFIT.UNIFORM : drawnOutfit;/' src/game/present/dummy-dress.ts
  it("when each is 0 to 17, then none has a low neckline, an open jacket, bare legs, heels or a suit; at 30 the same people have all of them", () => {
    const grown = YOUNG_AGES.flatMap(grownInCrowd);
    expect(grown.slice(0, 5).join("\n"), `${grown.length} things that are not a child's`).toBe("");
    const adults = grownInCrowd(30).join();
    for (const fault of ["a neckline that is no crew neck", "an open jacket", "bare legs", "heels, a suit or a uniform"]) expect(adults, "control: at 30").toContain(fault);
  });
});

/** Slot 0 of `mesh` stood upright, `drop` m under where its body stands. */
function stand(mesh: DummyMesh, drop = 0): void {
  for (const [k, { c }] of PARTS.entries()) mesh.pose(0, k, new THREE.Vector3(c[0], c[1] - drop, c[2]), new THREE.Quaternion());
}

/** A girl or woman of `age` in the top her look drew, as she stands: how far (m) her chest stands out over her belly, and how far her chest moves on her torso a frame after a fall of 10 cm. */
function chestOf(age: number, look: DriverLook = { ...PLAIN, woman: true }): { out: number; bounce: number; mesh: DummyMesh } {
  const mesh = new DummyMesh(1);
  mesh.dress(0, false, { ...look, age });
  stand(mesh);
  for (let frame = 0; frame < 2; frame++) mesh.jiggle(1 / FRAME_HZ);
  const at = new THREE.Vector3();
  const front = (from: number, to: number): number => {
    let most = -Infinity;
    for (let v = 0; v < BODY_VERTICES; v++) if (mesh.posed(0, v, at) && at.y > from && at.y < to && Math.abs(at.x) < 0.15) most = Math.max(most, at.z);
    return most;
  };
  const out = front(1.2, 1.3) - front(1.05, 1.12);
  stand(mesh, 0.1);
  mesh.jiggle(1 / FRAME_HZ);
  return { out, bounce: Math.hypot(...mesh["rows"].subarray(ORBS_AT * 4, ORBS_AT * 4 + 3)), mesh };
}

describe("given a girl of 9, one of 17 and a woman of 18 with the same look", () => {
  // mutation: sed -i 's/^  const build = young ? (look.woman ? BUILD.GIRL : BUILD.MAN) : grownBuild;/  const build = grownBuild;/' src/game/present/dummy-dress.ts
  it("when they stand and then drop, then the girls' chests are flat and still, on the same body a boy has; the woman's is neither", () => {
    const boy = chestOf(17, PLAIN).mesh;
    const [ofBoy, ofGirl] = [new THREE.Vector3(), new THREE.Vector3()];
    for (const age of [9, 17]) {
      const { out, bounce, mesh } = chestOf(age);
      expect(out, `${age}: chest over belly (m)`).toBeLessThan(0.03);
      expect(bounce, `${age}: her chest's own movement (m)`).toBe(0);
      let apart = 0;
      for (let v = 0; v < BODY_VERTICES; v++) if (boy.posed(0, v, ofBoy) && mesh.posed(0, v, ofGirl)) apart = Math.max(apart, ofBoy.distanceTo(ofGirl));
      expect(apart, `${age}: her body off a boy's (m)`).toBe(0);
    }
    const grown = chestOf(18);
    expect(grown.out, "control: the woman's chest over her belly (m)").toBeGreaterThan(0.06);
    expect(grown.bounce, "control: its movement (m)").toBeGreaterThan(0.005);
  });

  // mutation: sed -i 's/^const LONG_HAIRED = BUILD.WOMAN | BUILD.GIRL;/const LONG_HAIRED = BUILD.WOMAN;/' src/game/present/dummy-hair.ts
  it("when a girl's hair is looked for, then she has a woman's long hair, as many points of it, and a boy has none of it", () => {
    const longHair = (mesh: DummyMesh): number => {
      const kinds = mesh.geometry.getAttribute(KINDS_ATTRIBUTE);
      const at = new THREE.Vector3();
      let points = 0;
      for (let v = BODY_VERTICES; v < kinds.count; v++) if (kinds.getX(v) === ROLE.LOCKS && mesh.posed(0, v, at)) points++;
      return points;
    };
    expect(longHair(chestOf(9).mesh), "hers").toBe(longHair(chestOf(18).mesh));
    expect(longHair(chestOf(18).mesh), "a woman's").toBeGreaterThan(500);
    expect(longHair(chestOf(9, PLAIN).mesh), "a boy's").toBe(0);
  });
});

describe("given somebody of the crowd close by, whose look is a woman's", () => {
  // mutation: sed -i 's/^    this.dress.age = poses.age\[civilian\]!;/    this.dress.age = 30;/' src/game/present/civilian-art.ts
  it("when her row says 12, then the figure drawn is a girl's; on the day it says 18, a woman's", () => {
    const poses = emptyPoses(1);
    poses.look[0] = (poses.look[0]! | (1 << LOOK.womanShift)) >>> 0;
    poses.x[0] = 5;
    const art = new CivilianArt(1, 1);
    const buildAt = (age: number): number => {
      poses.age[0] = age;
      art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
      return art.dummies[0]!["flagsOf"](0) & EVERY_BUILD;
    };
    expect(buildAt(12), "at 12").toBe(BUILD.GIRL);
    expect(buildAt(18), "at 18").toBe(BUILD.WOMAN);
    art.dispose();
  });
});

/** The chest is read this far (m) out from the middle and over the ground at rest, on the drawn triangles that face ahead. */
const CHEST_OUT = [0.02, 0.04, 0.06, 0.08] as const;
const CHEST_UP = Array.from({ length: 16 }, (_, k) => 1.2 + 0.01 * k);
/** On nobody under age a side of the chest stands farther than this (m) out of its middle. */
const MOST_GROOVE = 0.007;
/** Its normals are within this many degrees of the drawn skin's own: a grown man's worst is 26, by his armpit. */
const MOST_OFF = 32;
const READ = ["position", "normal", BONES_ATTRIBUTE, KINDS_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE, SHAPE_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE, PRINT_ATTRIBUTE] as const;
const IDENTITY = [0, 1, 2, 3].map((column) => [0, 1, 2, 3].map((row) => Number(row === column)));

/** The chest of whoever wears `look`, standing, by the dummies' own vertex GLSL: how far (m) its sides stand out of its middle, and how far (degrees) at most a normal is off the drawn skin's own. */
function drawnChest(look: DriverLook): { groove: number; off: number } {
  const mesh = new DummyMesh(1);
  mesh.dress(0, false, look);
  for (const [k, { c }] of PARTS.entries()) mesh.pose(0, k, new THREE.Vector3(...c), new THREE.Quaternion());
  const shader = { uniforms: {}, vertexShader: "#include <common>\nvoid main() {\n#include <beginnormal_vertex>\n#include <begin_vertex>\n}", fragmentShader: "" };
  const material = new THREE.MeshStandardMaterial();
  applyDolls(material, mesh["dolls"], true, { value: -1 });
  Reflect.apply(material.onBeforeCompile, material, [shader]);
  const row = mesh["rows"].subarray(0, ROW_TEXELS * 4);
  const run = glslProgram(shader.vertexShader, { texelFetch: (_dolls: GlslValue, at: GlslValue) => Array.from(row.subarray((at as number[])[0]! * 4, (at as number[])[0]! * 4 + 4)) });
  const { geometry } = mesh;
  const rest = geometry.getAttribute("position");
  const points = Array.from({ length: BODY_VERTICES }, (_, vertex) => {
    if (rest.getY(vertex) < 1.1 || rest.getY(vertex) > 1.42 || rest.getZ(vertex) < 0.02 || Math.abs(rest.getX(vertex)) > 0.15) return null;
    const read = run({ ...Object.fromEntries(READ.map((name) => [name, Array.from({ length: geometry.getAttribute(name).itemSize }, (_, lane) => geometry.getAttribute(name).getComponent(vertex, lane))])), dolls: 0, instanceMatrix: IDENTITY, gl_InstanceID: 0 });
    return { at: new THREE.Vector3().fromArray(read("transformed") as number[]), normal: new THREE.Vector3().fromArray(read("objectNormal") as number[]) };
  });
  const index = geometry.index!;
  const skin: THREE.Triangle[] = [];
  const own = points.map(() => new THREE.Vector3());
  const whole = points.map(() => true);
  const _area = new THREE.Vector3();
  for (let t = 0; t < index.count; t += 3) {
    const corners = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
    if (corners.some((vertex) => vertex >= BODY_VERTICES)) continue;
    const [a, b, c] = corners.map((vertex) => points[vertex]!);
    if (!a || !b || !c) {
      for (const vertex of corners) whole[vertex] = false;
      continue;
    }
    const triangle = new THREE.Triangle(a.at, b.at, c.at);
    skin.push(triangle);
    triangle.getNormal(_area).multiplyScalar(triangle.getArea());
    for (const vertex of corners) own[vertex]!.add(_area);
  }
  const ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, 0, -1));
  const hit = new THREE.Vector3();
  const depth = (x: number, y: number): number => {
    ray.origin.set(x, y, 1);
    return Math.max(...skin.flatMap(({ a, b, c }) => (ray.intersectTriangle(a, b, c, true, hit) ? [hit.z] : [])));
  };
  const isChest = (vertex: number): boolean => Math.abs(rest.getX(vertex)) < 0.11 && rest.getY(vertex) > 1.2 && rest.getY(vertex) < 1.37;
  let [groove, off] = [0, 0];
  for (const y of CHEST_UP) {
    for (const x of CHEST_OUT) groove = Math.max(groove, depth(x, y) - depth(1e-4, y));
  }
  for (const [vertex, point] of points.entries()) if (point && whole[vertex] && isChest(vertex)) off = Math.max(off, THREE.MathUtils.radToDeg(point.normal.angleTo(own[vertex]!)));
  return { groove, off };
}

describe("given the chest under the tee of everybody under 18", () => {
  const YOUNG = [false, true].flatMap((woman) => [6, 9, 12, 15, 17].map((age) => ({ who: `${woman ? "a girl" : "a boy"} of ${age}`, look: { ...PLAIN, woman, age } })));

  // mutation: sed -i 's/{ forward: -0.022,/{ forward: 0,/' src/game/present/dummy-person.ts
  it("when boys and girls of 6 to 17 are drawn, then a man's chest muscles do not stand out on them, as they do on a man of 18", () => {
    for (const { who, look } of YOUNG) expect(drawnChest(look).groove, `${who}: a side of the chest out of its middle (m)`).toBeLessThan(MOST_GROOVE);
    expect(drawnChest({ ...PLAIN, age: ADULT_AGE }).groove, "control: a man's of 18 (m)").toBeGreaterThan(MOST_GROOVE);
  });

  // mutation: sed -i 's/shapedNormal.z \* vec3(level.xy, 0.0)/shapedNormal.z * vec3(0.0)/' src/game/present/dummy-shader.ts
  it("when the light falls on it, then it is shaded as the level chest it is, not as the man's", () => {
    for (const { who, look } of YOUNG) expect(drawnChest(look).off, `${who}: a normal off the drawn skin's own (degrees)`).toBeLessThan(MOST_OFF);
  });
});
