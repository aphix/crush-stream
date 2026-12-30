import { describe, expect, it } from "vitest";
import * as THREE from "three";
import type { DriverLook } from "./driver-look.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { dressRow } from "./dummy-dress.ts";
import { CREW_NECK } from "./dummy-garments.ts";
import { FACE_PAINT_COMMON, PAINT_LOOK } from "./dummy-face-paint.ts";
import { restFits } from "./dummy-fit.ts";
import { measureFace } from "./dummy-head.ts";
import { surfaceZ } from "./dummy-loft.ts";
import { writePerson } from "./dummy-person.ts";
import { FACE_AT, type Fit, FLAGS_AT, isDrawn, KINDS_ATTRIBUTE, PRINT_ATTRIBUTE, ROLE, ROW_TEXELS, SHADES } from "./dummy-rig.ts";
import { DOLL_LOOK } from "./dummy-shader.ts";
import { standingVertices } from "./dummy-vertex.test-util.ts";
import { type GlslValue, glslProgram } from "./glsl-run.test-util.ts";

/** The most (m) a feature may lie off its place on the head. */
const OFF = 0.003;
/** The brows lie along the ridge itself, within this (m). */
const BROW_OFF = 0.0015;
/** A profile is read every this far (m) up the paint. */
const STEP = 0.0005;
/** How far (m) over the paint's origin the forehead over any brow ridge is, and how far under it the hollow of any chin. */
const FOREHEAD_Y = 0.03;
const CHIN_HOLLOW_Y = -0.096;
/** The nostrils' middles, out from the face's (m), and how far under the origin a nose is all over. */
const NOSTRIL_X = 0.0066;
const LIP_Y = -0.072;
/** A nose's foremost point is under this much (m) over its tip's height: higher, a child's forehead stands as far out as its snub nose. */
const OVER_TIP = 0.012;
/** Its underside has run back to the lip this far (m) under the nostrils. */
const UNDER_NOSTRIL = 0.012;
/** The middle is read this far (m) to its side: the mesh's own edge runs down it. */
const MIDDLE_X = 0.0005;
/** A forehead that lies back from the brow by more than this (m) has a ridge under it. */
const RIDGE_BAND = 0.001;
/** The ridge is where the skin turns most over this share of the way from the eye to the brow. */
const EDGE_REACH = 0.3;
/** The lips stand furthest out of the line between the face this far (m) over and under them. */
const LIPS_REACH = 0.007;
/** The upper lip is clear of its bow this far (m) out; in the middle, where its relief is highest, it may be this many times steeper. */
const BESIDE_BOW_X = 0.0058;
const MIDDLE_STEEPER = 1.2;
/** The lenses lie between these (m) out from the middle, clear of the bridge and the hinges. */
const LENS_X = [0.025, 0.05] as const;

const LOOK: DriverLook = { woman: false, shirt: 0xc0392b, pants: 0x333840, hair: 0x3a2618, hat: null, mustache: false, shades: true, who: 77 };
const PEOPLE: Readonly<Record<string, DriverLook>> = {
  man: LOOK,
  woman: { ...LOOK, woman: true },
  "portly man": { ...LOOK, portly: true },
  boy: { ...LOOK, age: 9 },
  girl: { ...LOOK, woman: true, age: 9 },
  "boy of 3": { ...LOOK, age: 3 },
  "girl of 14": { ...LOOK, woman: true, age: 14 },
};

/** The standing head of whoever wears `look` by the dummies' own vertex GLSL: the skin under a point of the face paint (m, as the paint has it), and the heights of the lenses' lowest and highest points. */
function headOf(look: DriverLook): { at: (x: number, y: number) => THREE.Vector3; lenses: readonly [number, number] } {
  const { mesh, read: readOf } = standingVertices(look);
  const row = mesh["rows"].subarray(0, ROW_TEXELS * 4);
  const { geometry } = mesh;
  const [kinds, print] = [geometry.getAttribute(KINDS_ATTRIBUTE), geometry.getAttribute(PRINT_ATTRIBUTE)];
  const drawn = (vertex: number): { skin: THREE.Vector3; paint: THREE.Vector3 } => {
    const read = readOf(vertex);
    const [u, v] = read("vPrint") as number[];
    const { metres, originV } = PAINT_LOOK;
    return { skin: new THREE.Vector3().fromArray(read("transformed") as number[]), paint: new THREE.Vector3((u! - 0.5) * metres[0]!, (v! - originV) * metres[1]!, 0) };
  };
  const points = Array.from({ length: kinds.count }, (_, vertex) => (vertex < BODY_VERTICES && print.getW(vertex) > 0 ? drawn(vertex) : null));
  const index = geometry.index!;
  const skin: { flat: THREE.Triangle; corners: [THREE.Vector3, THREE.Vector3, THREE.Vector3] }[] = [];
  for (let t = 0; t < index.count; t += 3) {
    const [a, b, c] = [points[index.getX(t)], points[index.getX(t + 1)], points[index.getX(t + 2)]];
    if (a && b && c) skin.push({ flat: new THREE.Triangle(a.paint, b.paint, c.paint), corners: [a.skin, b.skin, c.skin] });
  }
  const at = (x: number, y: number): THREE.Vector3 => {
    const point = new THREE.Vector3(x, y, 0);
    const under = skin.filter(({ flat }) => flat.containsPoint(point)).map(({ flat, corners }) => flat.getInterpolation(point, ...corners, new THREE.Vector3())!);
    return foremost(under);
  };
  const lens = Array.from({ length: kinds.count - BODY_VERTICES }, (_, k) => BODY_VERTICES + k)
    .filter((vertex) => kinds.getX(vertex) === ROLE.EYES && (kinds.getY(vertex) & SHADES) !== 0 && isDrawn(kinds.getY(vertex), row[FLAGS_AT * 4]!))
    .map((vertex) => drawn(vertex).skin)
    .filter(({ x }) => x > LENS_X[0] && x < LENS_X[1])
    .map(({ y }) => y);
  return { at, lenses: [Math.min(...lens), Math.max(...lens)] };
}

const foremost = (points: readonly THREE.Vector3[]): THREE.Vector3 => points.reduce((best, point) => (point.z > best.z ? point : best));
const level = (a: THREE.Vector3, b: THREE.Vector3): number => Math.abs(a.y - b.y);
/** How far (m) `point` lies behind the straight line from `a` to `b`. */
const behind = (point: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number => a.z + ((b.z - a.z) * (point.y - a.y)) / (b.y - a.y) - point.z;

/** The paint of whoever wears `look`, his beard as full as `beard` (0 to 1) if given: its relief (m) and its green (on skin of 0.4) at a point of the face. */
function paintOf(look: DriverLook, beard?: number): (x: number, y: number) => { relief: number; green: number } {
  const row = new Float32Array(ROW_TEXELS * 4);
  dressRow(row, 0, false, look);
  writePerson(row, 0, look);
  if (beard !== undefined) row[FACE_AT * 4 + 3] = beard;
  const flat = [0.5, 0.5, 0.5, 0.5];
  const source = `vec4 dollRow(int x, int slot) { return texelFetch(dolls, ivec2(x, slot), 0); }${FACE_PAINT_COMMON}
void main() { FacePaint face = paintFace(vec3(0.4), at, 0.0004, 0, 0); float relief = face.relief; float green = face.colour.y; }`;
  const run = glslProgram(source, { texelFetch: (_dolls: GlslValue, at: GlslValue) => Array.from(row.subarray((at as number[])[0]! * 4, (at as number[])[0]! * 4 + 4)), textureLod: () => flat });
  return (x, y) => {
    const read = run({ dolls: 0, fabrics: 0, at: [x, y] });
    return { relief: Number(read("relief")), green: Number(read("green")) };
  };
}

/** How steeply (rise over run) the paint of whoever wears `look` slants up the face at a point `x` out from the middle and `over` the mouth's line (m). */
function reliefSlope(look: DriverLook, x: number, over: number): number {
  const paint = paintOf(look);
  const [under, above] = [-STEP / 2, STEP / 2].map((off) => paint(x, PAINT_LOOK.mouthY + over + off).relief);
  return Math.abs(above! - under!) / STEP;
}

/** Points of a face (m on the paint, out and up): where a beard grows, and where none does. */
const BEARDED = { "his chin": [0, -0.11], "beside his mouth": [0.034, -0.082], "his jaw": [0.052, -0.09] } as const;
const BARE_OF_BEARD = { "his cheekbone": [0.06, -0.03], "the hollow of his cheek": [0.06, -0.038], "his throat": [0, -0.14], "his neck under the jaw": [0.05, -0.122] } as const;

describe("given a man with a full beard", () => {
  // mutation: sed -i 's/ \* smoothstep(jaw - 0.0120, jaw + 0.0040, q.y + ragged);/;/; s/+ 0.35 \* max(0.0, q.x - 0.038);/+ 0.95 * max(0.0, q.x - 0.038);/' src/game/present/dummy-face-paint.ts
  it("when his face is held beside the same one shaved, then the beard lies along his jaw and round his mouth, and neither his cheekbones nor his neck are hairy", () => {
    const dark = { ...PEOPLE.man!, hair: 0x120d0a };
    const [bearded, shaved] = [paintOf(dark, 1), paintOf(dark, 0)];
    /** The share of the shaved skin's green the beard takes. */
    const taken = ([x, y]: readonly [number, number]): number => 1 - bearded(x, y).green / shaved(x, y).green;
    for (const [where, point] of Object.entries(BEARDED)) expect(taken(point), `${where}: how much darker`).toBeGreaterThan(0.5);
    for (const [where, point] of Object.entries(BARE_OF_BEARD)) expect(taken(point), `${where}: how much darker`).toBeLessThan(0.03);
  });
});

describe("given the mouth painted on a woman's face", () => {
  // mutation: sed -i 's/vec2(0.7 \* corner, 0.8 \* fullTop + 0.0005)/vec2(0.7 * corner, 0.8 * top + 0.0005)/' src/game/present/dummy-face-paint.ts
  it("when its relief is read up from the lips' parting, then it is no steeper in the upper lip's bow than beside it: a slope of its own there shines as a pale spot", () => {
    const steepest = (x: number): number => Math.max(...Array.from({ length: 20 }, (_, k) => reliefSlope(PEOPLE.woman!, x, k * STEP)));
    expect(steepest(BESIDE_BOW_X), "control: the lip's relief beside the bow").toBeGreaterThan(0.1);
    expect(steepest(0), "in the bow against beside it").toBeLessThan(MIDDLE_STEEPER * steepest(BESIDE_BOW_X));
  });
});

/** The skin under the nose and the groove under the lips lie this far (m) over and under the mouth's line; the neck's side under the ear lies ahead of this z (m). */
const LIPS_OVER = 0.017;
const UNDER_EAR_Z = -0.03;
/** The man's chin and all over it lie above this (m), the shirt's collar under it. */
const CHIN_FROM_Y = 1.505;

/** The outer edge of a nose's wing on the paint, and the inner corner of an eye (m out from the middle). */
const WING = { x: 0.0165, y: -0.0455 } as const;
const EYE_CORNER_X = PAINT_LOOK.eyeX - 0.0152;

/** The nose of whoever wears `look`, read off his head (m): how far the skin sinks between brow and nose, how far the tip stands off the lip, how steeply the underside runs back at the nostrils, half its width at the wings, and how far out his eyes are. */
function noseOf(look: DriverLook): { sunk: number; proud: number; under: number; half: number; eyes: number } {
  const { at } = headOf(look);
  const { browY, tipY, nostrilY, eyeX, eyeY } = PAINT_LOOK;
  const [brow, tip, lip] = [at(MIDDLE_X, browY), at(MIDDLE_X, tipY), at(MIDDLE_X, LIP_Y + LIPS_REACH)];
  const bridge = Array.from({ length: Math.round((browY - tipY) / STEP) }, (_, k) => at(MIDDLE_X, tipY + k * STEP).z);
  const [low, high] = [at(NOSTRIL_X, nostrilY - 4 * STEP), at(NOSTRIL_X, nostrilY + 4 * STEP)];
  return { sunk: brow.z - Math.min(...bridge), proud: tip.z - lip.z, under: (high.z - low.z) / (high.y - low.y), half: at(WING.x, WING.y).x, eyes: at(eyeX, eyeY).x };
}

describe("given the nose on a head", () => {
  // mutation: sed -i 's/tall: 0.014, forward: 0.0022/tall: 0.014, forward: -0.002/' scripts/lib/face-form.mjs && node scripts/bake-dummy-bodies.mjs
  it("when a man's or a portly man's is read up from its tip, then its bridge runs into the brow with no more of a dip than the sculptor's own 2.6 mm", () => {
    for (const who of ["man", "portly man"]) expect(noseOf(PEOPLE[who]!).sunk, `${who}: how far the bridge sinks behind the brow (m)`).toBeLessThan(0.0026);
  });

  // mutation: sed -i 's/\[0.026, 0.0148\]/[0.026, 0.0048]/' scripts/lib/face-form.mjs && node scripts/bake-dummy-bodies.mjs
  it("when a man's or a woman's is read from the side, then its tip is neither cut off nor a beak and the nostrils are on its underside, not its front", () => {
    for (const who of ["man", "woman"]) {
      const { proud, under } = noseOf(PEOPLE[who]!);
      expect(proud, `${who}: how far the tip stands off the lip (m)`).toBeGreaterThan(0.012);
      expect(proud, `${who}: how far the tip stands off the lip (m)`).toBeLessThan(0.0165);
      expect(under, `${who}: how far back the skin runs for each metre down at a nostril`).toBeGreaterThan(0.7);
    }
  });

  // mutation: sed -i 's/up: 0.017, breadth: 0.21,/up: 0.017, breadth: 0,/' src/game/present/dummy-person.ts
  it("when many people's are measured, then some are wider than others, none is pinched and every one lies between the eyes", () => {
    for (const who of ["man", "woman"]) {
      const halves = Array.from({ length: 12 }, (_, k) => noseOf({ ...PEOPLE[who]!, who: 100 + 37 * k }).half);
      expect(Math.max(...halves) - Math.min(...halves), `${who}: widest less narrowest (m)`).toBeGreaterThan(0.002);
      expect(Math.min(...halves), `${who}: the narrowest, half (m)`).toBeGreaterThan(0.011);
      expect(Math.max(...halves), `${who}: the widest, half (m)`).toBeLessThan(EYE_CORNER_X);
    }
  });

  // mutation: sed -i 's/deep: 1.1, wide: 1.33, snub: 0.0014/deep: 1.4, wide: 1.33, snub: 0/' scripts/lib/human-shapes.mjs && node scripts/bake-dummy-bodies.mjs
  it("when a boy's is measured beside that of a man with the same draws, then for the size of his face it is narrower and stands out less", () => {
    const [man, boy] = [noseOf(PEOPLE.man!), noseOf({ ...PEOPLE.boy!, who: PEOPLE.man!.who })];
    expect(boy.half / boy.eyes, "a boy's width against his eyes'").toBeLessThan((0.93 * man.half) / man.eyes);
    expect(boy.proud / boy.eyes, "how far a boy's tip stands off, against his eyes'").toBeLessThan((0.93 * man.proud) / man.eyes);
  });
});

/** How far (m) the skin down the middle of `fit`'s face at height `y` stands ahead of the line between `reach` over it and `reach` under it. */
function stands(fit: Fit, y: number, reach: number): number {
  return surfaceZ(fit, 0, y) - (surfaceZ(fit, 0, y - reach) + surfaceZ(fit, 0, y + reach)) / 2;
}

describe("given the lower half of a face", () => {
  // mutation: sed -i 's/\[0.038, 0.0132\]/[0.038, 0.0172]/' scripts/lib/face-form.mjs && node scripts/bake-dummy-bodies.mjs
  it("when it is read down its middle, then the lips stand out and a groove lies under them", () => {
    for (const [who, fit] of Object.entries(restFits())) {
      const mouth = measureFace(fit).mouth.own;
      expect(stands(fit, mouth, LIPS_OVER), `${who}: how far the lips stand ahead of the skin over and under them (m)`).toBeGreaterThan(0.002);
      // The stout man's chin falls away into his neck: no groove shows over it.
      if (who !== "portly") expect(stands(fit, mouth - LIPS_OVER, LIPS_OVER), `${who}: how far the groove under them lies behind lips and chin (m)`).toBeLessThan(-0.001);
    }
  });

  // mutation: sed -i 's/\[0.068, 0.0278\]/[0.068, 0.0178]/' scripts/lib/face-form.mjs && node scripts/bake-dummy-bodies.mjs
  it("when the man's is held against the cone every crew neck is cut by, then his chin is clear of it: a chin inside it is drawn as shirt", () => {
    const { rest, neckWeight } = restFits().man;
    let least = Infinity;
    for (let i = 0; i < neckWeight.length; i++) {
      const [x, y, z] = [rest[i * 3]!, rest[i * 3 + 1]!, rest[i * 3 + 2]!];
      if (neckWeight[i] === 1 && y > CHIN_FROM_Y) least = Math.min(least, y - CREW_NECK[0] - Math.sqrt(x * x + (z - DOLL_LOOK.neckAxisZ) ** 2));
    }
    expect(least, "the nearest his head comes to it (m)").toBeGreaterThan(0.0005);
  });

  // mutation: sed -i 's/"head\/head-fat-incr": 0.15/"head\/head-fat-incr": 1/' scripts/lib/human-shapes.mjs && node scripts/bake-dummy-bodies.mjs
  it("when a slender man's is measured under his ears, then he is narrower there than at his cheekbones by an eighth or more", () => {
    const { rest, neckWeight } = restFits().man;
    const widest = (from: number, to: number): number => {
      let most = 0;
      for (let i = 0; i < neckWeight.length; i++) if (neckWeight[i] === 1 && rest[i * 3 + 1]! > from && rest[i * 3 + 1]! < to && rest[i * 3 + 2]! > UNDER_EAR_Z) most = Math.max(most, Math.abs(rest[i * 3]!));
      return most;
    };
    expect(widest(1.52, 1.55), "half width under the ears (m)").toBeLessThan(0.875 * widest(1.575, 1.59));
  });
});

describe("given the face painted on a head", () => {
  const his = headOf(PEOPLE.man!);
  for (const [who, look] of Object.entries(PEOPLE)) {
    const { eyeX, eyeY, browY, nostrilY, mouthY, tipY } = PAINT_LOOK;
    const { at, lenses } = headOf(look);
    /** At 3 a face is this much larger than a man's on the mesh, which stands as tall as he does. */
    const off = look.age === 3 ? 1.6 * OFF : OFF;
    /** The skin up the paint at `x` from its height `from` to `to`. */
    const profile = (x: number, from: number, to: number): THREE.Vector3[] => Array.from({ length: Math.round((to - from) / STEP) + 1 }, (_, k) => at(x, from + k * STEP));

    // mutation: sed -i 's/^const EYE_Y = face.eyes.print - ORIGIN;/const EYE_Y = 0;/' src/game/present/dummy-face-paint.ts
    it(`when a ${who}'s head is measured, then the eyes are painted where the sockets are deepest`, () => {
      const column = profile(eyeX, tipY, FOREHEAD_Y);
      const ridge = foremost(column);
      const socket = column.slice(0, column.indexOf(ridge)).reduce((best, point) => (behind(point, column[0]!, ridge) > behind(best, column[0]!, ridge) ? point : best));
      expect(behind(socket, column[0]!, ridge), "control: how deep the socket is (m)").toBeGreaterThan(OFF);
      expect(level(at(eyeX, eyeY), socket), "the eye's height off the socket's (m)").toBeLessThan(off);
    });

    if (look.age === undefined) {
      // mutation: sed -i 's/^const BROW_Y = face.brows.print - ORIGIN;/const BROW_Y = 0.0128;/' src/game/present/dummy-face-paint.ts
      it(`when a ${who}'s head is measured, then the brows are painted along the ridge over the sockets`, () => {
        const column = profile(eyeX, eyeY, FOREHEAD_Y);
        const reach = Math.round((EDGE_REACH * (at(eyeX, browY).y - at(eyeX, eyeY).y)) / STEP);
        const edge = (k: number): number => -behind(column[k]!, column[k - reach]!, column[k + reach]!);
        let sharpest = reach;
        for (let k = reach; k < column.length - reach; k++) if (edge(k) > edge(sharpest)) sharpest = k;
        const ridge = column[sharpest]!;
        expect(level(at(eyeX, browY), ridge), "the brow's height off the ridge's (m)").toBeLessThan(BROW_OFF);
      });
    } else {
      // mutation: sed -i 's/^const BROW_Y = face.brows.print - ORIGIN;/const BROW_Y = 0.0128;/' src/game/present/dummy-face-paint.ts
      it(`when a ${who}'s head is measured, then the brows are painted as high over the eyes, for the size of the face, as a man's, on a smooth forehead with no ridge`, () => {
        const [eye, brow] = [at(eyeX, eyeY), at(eyeX, browY)];
        const [hisEye, hisBrow] = [his.at(eyeX, eyeY), his.at(eyeX, browY)];
        expect(Math.abs((brow.y - eye.y) / eye.x / ((hisBrow.y - hisEye.y) / hisEye.x) - 1), "how much higher or lower than a man's").toBeLessThan(0.2);
        expect(brow.z - at(eyeX, FOREHEAD_Y).z, "how far the forehead lies back from the brow (m)").toBeLessThan(RIDGE_BAND);
        expect(hisBrow.z - his.at(eyeX, FOREHEAD_Y).z, "control: how far a man's does (m)").toBeGreaterThan(2 * RIDGE_BAND);
      });
    }

    // mutation: sed -i 's/NO_PRINT\[2\] - printV(printedAs(herFace, y))/NO_PRINT[2] - printV(y)/' src/game/present/dummy-skin.ts
    it(`when a ${who}'s head is measured, then the nostrils are painted half way back along the nose's underside`, () => {
      const column = profile(NOSTRIL_X, nostrilY - UNDER_NOSTRIL, tipY + OVER_TIP);
      const tip = foremost(column);
      const underside = column.slice(0, column.indexOf(tip));
      const lipZ = Math.min(...underside.map((point) => point.z));
      const half = underside.reduce((best, point) => (Math.abs(point.z - (tip.z + lipZ) / 2) < Math.abs(best.z - (tip.z + lipZ) / 2) ? point : best));
      expect(tip.z - lipZ, "control: how far the nose stands out (m)").toBeGreaterThan(OFF);
      expect(at(NOSTRIL_X, nostrilY).distanceTo(half), "the nostril off the underside's middle (m)").toBeLessThan(off);
    });

    // mutation: sed -i 's/^const MOUTH_Y = face.mouth.print - ORIGIN;/const MOUTH_Y = -0.0755;/' src/game/present/dummy-face-paint.ts
    it(`when a ${who}'s head is measured, then the mouth's line is painted where the lips are fullest`, () => {
      const column = profile(MIDDLE_X, CHIN_HOLLOW_Y, LIP_Y + LIPS_REACH);
      const reach = LIPS_REACH / STEP;
      const fullness = (k: number): number => -behind(column[k]!, column[k - reach]!, column[k + reach]!);
      let fullest = reach;
      for (let k = reach; k < column.length - reach; k++) if (fullness(k) > fullness(fullest)) fullest = k;
      expect(level(at(MIDDLE_X, mouthY), column[fullest]!), "the mouth's height off the lips' (m)").toBeLessThan(off);
    });

    // mutation: sed -i 's/shades(fit, head, face.eyes.own, build | SHADES)/shades(fit, head, face.brows.own, build | SHADES)/' src/game/present/dummy-wear.ts
    it(`when a ${who} wears dark glasses, then each lens lies about an eye`, () => {
      expect(Math.abs((lenses[0] + lenses[1]) / 2 - at(eyeX, eyeY).y), "the lens's middle off the eye's (m)").toBeLessThan(off);
    });
  }

  // mutation: sed -i 's/^const EYE_V = printV(hisFace().eyes.print);/const EYE_V = printV(hisFace().brows.print);/' src/game/present/dummy-shader.ts
  it("when eyes turn in a face's picture, then what moves there is where the paint has the eyes", () => {
    const { metres, originV, eyeY } = PAINT_LOOK;
    expect(Math.abs((DOLL_LOOK.eyes.v - originV) * metres[1]! - eyeY), "the picture's irises off the paint's (m)").toBeLessThan(STEP);
  });
});
