import { describe, expect, it } from "vitest";
import { meshCensus } from "../kernel/mesh-census.test-util.ts";
import { Misses } from "../kernel/misses.test-util.ts";
import { OUTFIT, type DriverLook } from "./driver-look.ts";
import { COP_LOOK, GUARD_LOOK, VIP_LOOK } from "./dummy-dress.ts";
import { restFits } from "./dummy-fit.ts";
import { headAt, measureHead } from "./dummy-head.ts";
import { loft, type Lofted } from "./dummy-loft.ts";
import { drawnRows } from "./dummy-pose.test-util.ts";
import { BUILD, CAPPED, HEAD, NORMAL_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, ROLE, SHADES, TORSO, type Shell } from "./dummy-rig.ts";
import { dummyGeometry, seamTwins } from "./dummy-skin.ts";
import { wearFor } from "./dummy-wear.ts";
import { gunModel, type GunModelId } from "./weapon-models.ts";

/** Vertices within this far (m) are one point when the drawn triangles' edges are counted. */
const WELD_M = 1e-5;
/** The baked body alone is this many triangles; a closed body of a man is about 80 litres. */
const BODY_TRIANGLES = 8000;
const BODY_LITRES_MIN = 0.07;
/** Two normals closer than this (cosine) are one. */
const SAME_NORMAL = 0.99999;
/** A cap's top is round: the fan of triangles about its highest point rises no steeper than this (rad) from the level; a pole over a wide ring rises 27 to 38 degrees. */
const CROWN_TOP_SLOPE = (20 * Math.PI) / 180;

const TEE: DriverLook = { woman: false, shirt: 0xc0392b, pants: 0x333840, hair: 0x3a2618, hat: null, mustache: false };
const LOOKS: Record<string, { cop: boolean; look: DriverLook }> = {
  "a man in a tee": { cop: false, look: TEE },
  "a capped man in dark glasses with a moustache": { cop: false, look: { ...TEE, hat: 0x224488, mustache: true, shades: true } },
  "a man in a long-sleeved shirt": { cop: false, look: { ...TEE, outfit: OUTFIT.LONG_SLEEVE } },
  "a woman in a top": { cop: false, look: { ...TEE, woman: true } },
  "a capped woman": { cop: false, look: { ...TEE, woman: true, hat: 0x224488 } },
  "a man in a suit": { cop: false, look: { ...TEE, outfit: OUTFIT.SUIT } },
  "the portly man in his suit": { cop: false, look: VIP_LOOK },
  "a cop": { cop: true, look: COP_LOOK },
  "a plain-clothes guard": { cop: false, look: GUARD_LOOK },
};

const fits = restFits();
const BUILD_FITS = { man: { build: BUILD.MAN, fit: fits.man }, woman: { build: BUILD.WOMAN, fit: fits.woman }, portly: { build: BUILD.PORTLY, fit: fits.portly } } as const;

/** The census of every triangle slot 0 draws for `look` standing: its vertices where the shader puts them, hung and welded. */
function drawnCensus(cop: boolean, look: DriverLook) {
  const { mesh, rows } = drawnRows(cop, look);
  const source = mesh.geometry.index!;
  const position = new Float32Array(mesh.geometry.getAttribute("position").count * 3);
  const shown = new Uint8Array(position.length / 3);
  for (const row of rows) {
    row.at.toArray(position, row.index * 3);
    shown[row.index] = 1;
  }
  const index: number[] = [];
  for (let t = 0; t < source.count; t += 3) {
    const [a, b, c] = [source.getX(t), source.getX(t + 1), source.getX(t + 2)];
    if (shown[a] === 1 && shown[b] === 1 && shown[c] === 1) index.push(a, b, c);
  }
  return meshCensus(position, index, WELD_M);
}

describe("given the mesh census", () => {
  const CUBE = Float32Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]);
  const OUTWARD = [0, 3, 2, 0, 2, 1, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 3, 0, 4, 3, 4, 7];
  const INWARD = OUTWARD.map((_, at) => {
    const corner = at % 3;
    return OUTWARD[at - corner + (corner === 0 ? 0 : 3 - corner)]!;
  });

  it("when it reads a closed cube, an open square and an inside-out cube, then it finds no open edge, four, and a negative volume", () => {
    const cube = meshCensus(CUBE, OUTWARD, WELD_M);
    const square = meshCensus(CUBE.subarray(0, 12), [0, 3, 2, 0, 2, 1], WELD_M);
    const inside = meshCensus(CUBE, INWARD, WELD_M);
    expect(cube.triangles, "the cube's triangles").toBe(12);
    expect(cube.open, "the closed cube's open edges").toBe(0);
    expect(cube.pieces[0]!.volume, "the closed cube's volume").toBeCloseTo(1, 6);
    expect(square.open, "the square's open edges").toBe(4);
    expect(inside.open, "the inside-out cube's open edges").toBe(0);
    expect(inside.pieces[0]!.volume, "the inside-out cube's volume").toBeCloseTo(-1, 6);
  });
});

describe("given each look the dummy wears, standing", () => {
  for (const [name, { cop, look }] of Object.entries(LOOKS)) {
    it(`when its drawn triangles are counted for ${name}, then no edge is shared by three faces or wound two ways, no triangle has no area, and the body is one closed piece`, () => {
      const census = drawnCensus(cop, look);
      expect(census.triangles, "drawn triangles").toBeGreaterThan(BODY_TRIANGLES);
      expect(census.nonManifold, "edges shared by three or more faces").toBe(0);
      expect(census.flipped, "edges whose two faces wind the same way").toBe(0);
      expect(census.degenerate, "triangles with no area").toBe(0);
      expect(census.pieces.filter((piece) => piece.open === 0 && piece.volume < 0).length, "closed pieces wound inside out").toBe(0);
      expect(census.pieces.filter((piece) => piece.open === 0 && piece.triangles >= BODY_TRIANGLES && piece.volume > BODY_LITRES_MIN).length, "closed body pieces").toBe(1);
    });
  }
});

describe("given a shell whose rings stand at one place", () => {
  it("when it is lofted, then the band between those rings draws no triangle and the shell is a closed manifold", () => {
    const ring = (y: number, radius: number) => [y, radius, radius, 0, ROLE.SHIRT] as const;
    const shell: Shell = { x: 0, sides: 12, kinds: BUILD.MAN, bone: TORSO, rings: [ring(0.1, 0.05), ring(0.05, 0.06), ring(0.05, 0.06), ring(0, 0.05)], top: 0, bottom: 0 };
    const lofted: Lofted = { position: [], bones: [], roleKind: [], print: [], index: [], coarse: [] };
    loft(shell, lofted);
    const census = meshCensus(lofted.position, lofted.index, WELD_M);
    expect(lofted.index.length / 3, "two bands of 24 triangles and two caps of 12").toBe(72);
    expect(census.degenerate, "triangles with no area").toBe(0);
    expect(census.nonManifold, "edges shared by three or more faces").toBe(0);
    expect(census.open, "open edges").toBe(0);
  });
});

describe("given the baked body, whose bake splits vertices along seams", () => {
  const ATTRIBUTES = ["normal", NORMAL_WOMAN_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE] as const;

  it("when the three builds' rest shapes are read, then every split vertex stands where its twin does in each", () => {
    const twin = seamTwins(fits.man.rest);
    const misses = new Misses();
    let split = 0;
    for (const { fit } of Object.values(BUILD_FITS)) {
      for (let v = 0; v < twin.length; v++) {
        if (twin[v] === v) continue;
        split++;
        const [a, b] = [v * 3, twin[v]! * 3];
        if (!(Math.abs(fit.rest[a]! - fit.rest[b]!) < 1e-6 && Math.abs(fit.rest[a + 1]! - fit.rest[b + 1]!) < 1e-6 && Math.abs(fit.rest[a + 2]! - fit.rest[b + 2]!) < 1e-6)) misses.note(`vertex ${v} and its twin ${twin[v]}`);
      }
    }
    expect(split, "split vertices over the three builds").toBeGreaterThan(1000);
    expect(misses.count, misses.report("twins at one place in every build")).toBe(0);
  });

  it("when the skin's normals are read at every split vertex, then each shades as its twin does, so no seam creases smooth skin", () => {
    const geometry = dummyGeometry();
    const twin = seamTwins(fits.man.rest);
    const misses = new Misses();
    let split = 0;
    for (const name of ATTRIBUTES) {
      const normal = geometry.getAttribute(name);
      for (let v = 0; v < twin.length; v++) {
        if (twin[v] === v) continue;
        split++;
        const cosine = normal.getX(v) * normal.getX(twin[v]!) + normal.getY(v) * normal.getY(twin[v]!) + normal.getZ(v) * normal.getZ(twin[v]!);
        if (!(cosine >= SAME_NORMAL)) misses.note(`${name} at vertex ${v}: cosine ${cosine} to its twin ${twin[v]}`);
      }
    }
    expect(split, "split vertices over the three normal sets").toBeGreaterThan(1000);
    expect(misses.count, misses.report("normals equal across a seam")).toBe(0);
  });
});

describe("given a cap on each build", () => {
  for (const key of ["man", "woman"] as const) {
    it(`when the ${key}'s crown is lofted, then its top is round: the triangles about its highest point rise under 20 degrees from the level`, () => {
      const { build, fit } = BUILD_FITS[key];
      const crown = wearFor(build, fit).find((shell) => (shell.kinds & CAPPED) !== 0 && shell.top !== undefined && shell.frontPower === undefined)!;
      const lofted: Lofted = { position: [], bones: [], roleKind: [], print: [], index: [], coarse: [] };
      loft(crown, lofted);
      let pole = 0;
      for (let v = 0; v < lofted.position.length / 3; v++) if (lofted.position[v * 3 + 1]! > lofted.position[pole * 3 + 1]!) pole = v;
      let steepest = 0;
      let fan = 0;
      for (let t = 0; t < lofted.index.length; t += 3) {
        const corners = [lofted.index[t]!, lofted.index[t + 1]!, lofted.index[t + 2]!];
        if (!corners.includes(pole)) continue;
        const [a, b, c] = corners.map((v) => lofted.position.slice(v * 3, v * 3 + 3));
        const [ux, uy, uz, vx, vy, vz] = [b![0]! - a![0]!, b![1]! - a![1]!, b![2]! - a![2]!, c![0]! - a![0]!, c![1]! - a![1]!, c![2]! - a![2]!];
        const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        steepest = Math.max(steepest, Math.acos(Math.abs(ny) / Math.sqrt(nx * nx + ny * ny + nz * nz)));
        fan++;
      }
      expect(fan, "triangles about the crown's highest point").toBeGreaterThan(6);
      expect(steepest, `steepest rise of the crown's top (rad) over its ${fan} triangles`).toBeLessThan(CROWN_TOP_SLOPE);
    });
  }
});

describe("given dark glasses on each build", () => {
  /** The bounding box (x, y, z lows then highs) of `shell` lofted. */
  function boxOf(shell: Shell): number[] {
    const lofted: Lofted = { position: [], bones: [], roleKind: [], print: [], index: [], coarse: [] };
    loft(shell, lofted);
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let v = 0; v < lofted.position.length; v += 3) {
      for (let axis = 0; axis < 3; axis++) {
        box[axis] = Math.min(box[axis]!, lofted.position[v + axis]!);
        box[axis + 3] = Math.max(box[axis + 3]!, lofted.position[v + axis]!);
      }
    }
    return box;
  }
  const touch = (a: number[], b: number[]): boolean => [0, 1, 2].every((axis) => a[axis]! <= b[axis + 3]! && b[axis]! <= a[axis + 3]!);

  for (const key of ["man", "portly"] as const) {
    it(`when the ${key}'s lenses, bridge and arms are lofted, then they form one piece and each arm reaches an ear`, () => {
      const { build, fit } = BUILD_FITS[key];
      const shells = wearFor(build, fit);
      const glasses = shells.filter((shell) => (shell.kinds & SHADES) !== 0 && shell.rings[0]![4] === ROLE.EYES).map(boxOf);
      const ears = shells.filter((shell) => shell.bone === HEAD && shell.sides === 8).map(boxOf);
      const joined = new Set([0]);
      for (let grown = true; grown; ) {
        grown = false;
        for (let at = 0; at < glasses.length; at++) {
          if (joined.has(at) || ![...joined].some((member) => touch(glasses[member]!, glasses[at]!))) continue;
          joined.add(at);
          grown = true;
        }
      }
      expect(glasses.length, "pieces of the glasses (two lenses, a bridge, two arms, two hinges)").toBe(7);
      expect(joined.size, "pieces joined to the first through touching boxes").toBe(glasses.length);
      expect(ears.length, "ears").toBe(2);
      expect(ears.filter((ear) => glasses.some((glass) => touch(glass, ear))).length, "ears an arm reaches").toBe(2);
    });
  }
});

type GunTriangle = { corners: number[][]; normal: number[]; offset: number; colour: string };

/** A held gun's triangles: corners, flat normal, its plane's distance from the origin along that normal, and its slab's colour. */
function gunTriangles(id: GunModelId): GunTriangle[] {
  const geometry = gunModel(id).geometry;
  const [position, normal, colour] = ["position", "normal", "color"].map((name) => geometry.getAttribute(name).array);
  return Array.from({ length: position!.length / 9 }, (_, t) => {
    const corners = [0, 1, 2].map((k) => [position![t * 9 + k * 3]!, position![t * 9 + k * 3 + 1]!, position![t * 9 + k * 3 + 2]!]);
    const facing = [normal![t * 9]!, normal![t * 9 + 1]!, normal![t * 9 + 2]!];
    return { corners, normal: facing, offset: corners[0]![0]! * facing[0]! + corners[0]![1]! * facing[1]! + corners[0]![2]! * facing[2]!, colour: `${colour![t * 9]},${colour![t * 9 + 1]},${colour![t * 9 + 2]}` };
  });
}

/** Whether `point` lies inside `triangle` seen along `axis`. */
function insideAlong(triangle: GunTriangle, point: number[], axis: number): boolean {
  const [u, v] = [0, 1, 2].filter((k) => k !== axis) as [number, number];
  const side = (a: number[], b: number[]) => (a[u]! - point[u]!) * (b[v]! - point[v]!) - (b[u]! - point[u]!) * (a[v]! - point[v]!);
  const [first, second, third] = [side(triangle.corners[0]!, triangle.corners[1]!), side(triangle.corners[1]!, triangle.corners[2]!), side(triangle.corners[2]!, triangle.corners[0]!)];
  return !((first < -1e-9 || second < -1e-9 || third < -1e-9) && (first > 1e-9 || second > 1e-9 || third > 1e-9));
}

/** Pairs of triangles of different colours that lie in one plane facing one way with one's middle inside the other: where the two slabs share a face they flicker. */
function flickeringPairs(triangles: GunTriangle[]): number {
  const middleOf = (triangle: GunTriangle) => [0, 1, 2].map((k) => (triangle.corners[0]![k]! + triangle.corners[1]![k]! + triangle.corners[2]![k]!) / 3);
  let pairs = 0;
  for (let a = 0; a < triangles.length; a++) {
    for (let b = a + 1; b < triangles.length; b++) {
      const [first, second] = [triangles[a]!, triangles[b]!];
      if (first.colour === second.colour || Math.abs(first.offset - second.offset) > 1e-6 || first.normal[0]! * second.normal[0]! + first.normal[1]! * second.normal[1]! + first.normal[2]! * second.normal[2]! < 0.9999) continue;
      const axis = [0, 1, 2].reduce((widest, k) => (Math.abs(first.normal[k]!) > Math.abs(first.normal[widest]!) ? k : widest), 0);
      if (insideAlong(second, middleOf(first), axis) || insideAlong(first, middleOf(second), axis)) pairs++;
    }
  }
  return pairs;
}

describe("given each gun a person holds, its slabs traced from a side view", () => {
  for (const id of ["pistol", "shotgun", "rifle", "hook"] as const) {
    it(`when the ${id}'s triangles are compared, then no two faces of different colours lie in one plane over each other`, () => {
      const triangles = gunTriangles(id);
      expect(triangles.length, "triangles").toBeGreaterThan(100);
      expect(flickeringPairs(triangles), "pairs of faces that flicker where they share a plane").toBe(0);
    });
  }
});

/** The ear's middle is at this share of the head's height over the chin. */
const EAR_HEIGHT = 0.47;
/** The ear's middle ring: rings run 8 sides each, the third is the ear's widest. */
const EAR_SIDES = 8;
const EAR_MIDDLE_RING = 2;

describe("given the ears on each man's head", () => {
  /** The +x ear's vertices (x, z) at its middle ring, with the head's half width at the ear's height, and every ear vertex's x. */
  function earOf(key: "man" | "portly") {
    const { build, fit } = BUILD_FITS[key];
    const head = measureHead(fit);
    const xs: number[] = [];
    let ring: [number, number][] = [];
    for (const shell of wearFor(build, fit).filter((one) => one.bone === HEAD && (one.sides === EAR_SIDES || one.sides === 6) && one.x > 0)) {
      const lofted: Lofted = { position: [], bones: [], roleKind: [], print: [], index: [], coarse: [] };
      loft(shell, lofted);
      for (let v = 0; v < lofted.position.length; v += 3) xs.push(lofted.position[v]!);
      if (shell.sides === EAR_SIDES) ring = Array.from({ length: EAR_SIDES }, (_, k): [number, number] => [lofted.position[(EAR_MIDDLE_RING * EAR_SIDES + k) * 3]!, lofted.position[(EAR_MIDDLE_RING * EAR_SIDES + k) * 3 + 2]!]);
    }
    return { xs, ring, halfWidth: headAt(head, head.chin + EAR_HEIGHT * (head.top - head.chin))[0] };
  }

  for (const key of ["man", "portly"] as const) {
    // mutation: sed -i 's/^const EAR_SWEEP = Math.PI \/ 8;/const EAR_SWEEP = 0;/' src/game/present/dummy-wear.ts
    it(`when the ${key}'s ear is lofted, then it lies back from the skull at 15 to 25 degrees with its rear edge 12 to 20 mm off the skull, its front edge in the skull`, () => {
      const { ring, halfWidth } = earOf(key);
      let [from, to, far] = [0, 1, 0];
      for (let i = 0; i < ring.length; i++) for (let j = i + 1; j < ring.length; j++) if (Math.hypot(ring[i]![0] - ring[j]![0], ring[i]![1] - ring[j]![1]) > far) [from, to, far] = [i, j, Math.hypot(ring[i]![0] - ring[j]![0], ring[i]![1] - ring[j]![1])];
      const [a, b] = [ring[from]!, ring[to]!];
      const [rear, front] = a[1] < b[1] ? [a, b] : [b, a];
      const sweep = (Math.atan2(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) * 180) / Math.PI;
      expect(sweep, "the angle between the ear's blade and the skull's tangent (degrees)").toBeGreaterThanOrEqual(15);
      expect(sweep, "the angle between the ear's blade and the skull's tangent (degrees)").toBeLessThanOrEqual(25);
      expect(rear[0] - halfWidth, "the rear edge's stand-off from the skull (m)").toBeGreaterThanOrEqual(0.012);
      expect(rear[0] - halfWidth, "the rear edge's stand-off from the skull (m)").toBeLessThanOrEqual(0.02);
      expect(front[0], "the front edge's x against the skull's half width (m)").toBeLessThan(halfWidth);
    });

    // mutation: sed -i 's/^const EAR_ROOT_IN = 0.009;/const EAR_ROOT_IN = -0.02;/' src/game/present/dummy-wear.ts
    it(`when the ${key}'s ear is lofted, then its root lies at least 8 mm inside the head's widest `, () => {
      const { xs, halfWidth } = earOf(key);
      expect(halfWidth - Math.min(...xs), "how far inside the head's half width the root reaches (m)").toBeGreaterThanOrEqual(0.008);
    });

    // mutation: sed -i 's/radius - dish : radius/radius : radius/' src/game/present/dummy-wear.ts
    it(`when the ${key}'s ear is lofted, then its outer face is dished: the vertex at the middle of the face lies at least 2 mm behind its neighbours' plane`, () => {
      const { ring } = earOf(key);
      let [from, to, far] = [0, 1, 0];
      for (let i = 0; i < ring.length; i++) for (let j = i + 1; j < ring.length; j++) if (Math.hypot(ring[i]![0] - ring[j]![0], ring[i]![1] - ring[j]![1]) > far) [from, to, far] = [i, j, Math.hypot(ring[i]![0] - ring[j]![0], ring[i]![1] - ring[j]![1])];
      const [ax, az] = [(ring[to]![0] - ring[from]![0]) / far, (ring[to]![1] - ring[from]![1]) / far];
      const [nx, nz] = [az, -ax];
      const side = nx > 0 ? 1 : -1;
      const across = ring.map((v) => side * (v[0] * nx + v[1] * nz)).sort((x, y) => y - x);
      expect((across[0]! + across[1]!) / 2 - across[2]!, "how far the outer face's middle is pulled back from its two edges (m)").toBeGreaterThanOrEqual(0.002);
    });
  }
});
