import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { DriverLook } from "./driver-look.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { SITE } from "./dummy-rig.ts";
import { CAPPED, HEAD, isDrawn, KINDS_ATTRIBUTE, ORBS_AT, ROLE, SHAPE_WOMAN_ATTRIBUTE } from "./dummy-rig.ts";
import { dummyGeometry, streetGeometry } from "./dummy-skin.ts";
import { standingVertices } from "./dummy-vertex.test-util.ts";
import { PARTS } from "./ragdoll-body.ts";

const PLAIN: DriverLook = { woman: false, shirt: 1, pants: 1, hair: 1, hat: null, mustache: false, who: 77 };
const PEOPLE: readonly (readonly [string, Partial<DriverLook>])[] = [
  ...[3, 5, 8, 11, 14, 17].flatMap((age) => [[`a boy of ${age}`, { age }], [`a girl of ${age}`, { woman: true, age }]] as const),
  ["a man", {}],
  ["a woman", { woman: true }],
  ["a stout man", { portly: true }],
];
const HATS = { "nothing on the head": { hat: null }, "a cap": { hat: 0x8c423b }, "a knitted cap": { hat: 0x8c423b, knitted: true } } as const;
const BODIES = { "near body": dummyGeometry().index!.array, "street body": streetGeometry().index!.array } as const;
/** A neck bends about this place (m, at rest). */
const NECK = new THREE.Vector3(0, 1.47, 0);
const BOWED = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.5, 0.4, 0));
/** How each stands: still, her hair flying up and aside (m), and her head bowed and turned. */
const STANCES = { still: { lag: [0, 0, 0], head: new THREE.Quaternion() }, "hair swinging": { lag: [0.04, 0.05, -0.05], head: new THREE.Quaternion() }, "head bowed": { lag: [0, 0, 0], head: BOWED } } as const;
/** Lines are looked along this far apart (rad), from this much over the level of the hat's edge or, bare-headed, of the hair over the brow. */
const APART = 0.17;
const OVER_EDGE = 0.12;
const BARE_LEVEL = 0.075;
const FACE_TOP = 0.75;

/** The most (m) that what lies under a hat, or with none on the scalp under the hair, is drawn outside it on whoever wears `look`, by lines out from the middle of the head, and how many lines meet it. */
function outOfCover(look: DriverLook, index: ArrayLike<number>, { lag, head }: (typeof STANCES)[keyof typeof STANCES]): { out: number; lines: number } {
  const { mesh, read } = standingVertices(look);
  mesh.pose(0, HEAD, new THREE.Vector3(...PARTS[HEAD]!.c).sub(NECK).applyQuaternion(head).add(NECK), head);
  for (const [lane, by] of lag.entries()) mesh["rows"][(ORBS_AT + SITE.HAIR) * 4 + lane] = by;
  const [rest, kinds] = [mesh.geometry.getAttribute("position"), mesh.geometry.getAttribute(KINDS_ATTRIBUTE)];
  const flags = mesh["flagsOf"](0);
  const back = head.clone().invert();
  const places = new Map<number, THREE.Vector3>();
  const drawn = (vertex: number): THREE.Vector3 => {
    const known = places.get(vertex);
    if (known !== undefined) return known;
    const at = new THREE.Vector3().fromArray(read(vertex)("transformed") as number[]).sub(NECK).applyQuaternion(back).add(NECK);
    places.set(vertex, at);
    return at;
  };
  const [cover, under]: [THREE.Vector3[][], THREE.Vector3[][]] = [[], []];
  for (let t = 0; t < index.length; t += 3) {
    const vertex = index[t]!;
    if (rest.getY(vertex) < 1.6) continue;
    const isSkin = vertex < BODY_VERTICES;
    const isHair = !isSkin && (kinds.getX(vertex) === ROLE.HAIR || kinds.getX(vertex) === ROLE.LOCKS);
    if ((!isSkin && !isHair) || (!isSkin && !isDrawn(kinds.getY(vertex), flags))) continue;
    const isCover = look.hat === null ? isHair : isHair && kinds.getX(vertex) === ROLE.HAIR && (kinds.getY(vertex) & CAPPED) !== 0;
    (isCover ? cover : under).push([vertex, index[t + 1]!, index[t + 2]!].map(drawn));
  }
  const box = new THREE.Box3().setFromPoints(cover.flat());
  const ray = new THREE.Ray(new THREE.Vector3(0, look.hat === null ? box.max.y - BARE_LEVEL : box.min.y, look.hat === null ? 0.01 : box.getCenter(new THREE.Vector3()).z));
  const hit = new THREE.Vector3();
  const farthest = (triangles: readonly THREE.Vector3[][]): number => triangles.reduce((far, [a, b, c]) => (ray.intersectTriangle(a!, b!, c!, false, hit) ? Math.max(far, hit.distanceTo(ray.origin)) : far), -Infinity);
  let [out, lines] = [0, 0];
  for (let up = OVER_EDGE; up < Math.PI / 2; up += APART) {
    for (let round = 0; round < 2 * Math.PI; round += APART) {
      // Bare-headed, the forehead is no scalp.
      if (look.hat === null && Math.cos(round) > 0.3 && up < FACE_TOP) continue;
      ray.direction.set(Math.cos(up) * Math.sin(round), Math.sin(up), Math.cos(up) * Math.cos(round));
      const covered = farthest(cover);
      if (covered === -Infinity) continue;
      lines++;
      out = Math.max(out, farthest(under) - covered);
    }
  }
  return { out, lines };
}

/** Eyes look up at a cap from beside it to steeply below it (rad over the level), from this many sides, at these shares of a triangle's three corners. */
const LOOKS_UP = [0.15, 0.5, 0.9];
const SIDES = 8;
const ON_TRIANGLE = [[1 / 3, 1 / 3, 1 / 3], [0.9, 0.05, 0.05], [0.05, 0.9, 0.05], [0.05, 0.05, 0.9]] as const;
/** A child's peak folds over by 2 mm at its root: cloth this near (m) behind a spot shows there. */
const RIGHT_BEHIND = 0.01;
/** None of these looks passes the body under here (m, at rest). */
const WAIST = 1;

/** A drawn triangle and the sphere round it. */
type Piece = { triangle: THREE.Triangle; round: THREE.Sphere };

/** How many lines of sight that meet the inside of the cap on whoever wears `look`, which is not drawn, have nothing drawn before it or right behind: there one sees through the cap; and how many meet it. */
function throughCap(look: DriverLook): { open: number; lines: number } {
  const { mesh, read } = standingVertices(look);
  const { geometry } = mesh;
  const [rest, kinds, index] = [geometry.getAttribute("position"), geometry.getAttribute(KINDS_ATTRIBUTE), geometry.index!.array];
  const flags = mesh["flagsOf"](0);
  const places = new Map<number, THREE.Vector3>();
  const drawn = (vertex: number): THREE.Vector3 => {
    const known = places.get(vertex) ?? new THREE.Vector3().fromArray(read(vertex)("transformed") as number[]);
    places.set(vertex, known);
    return known;
  };
  const [cap, all]: [Piece[], Piece[]] = [[], []];
  for (let t = 0; t < index.length; t += 3) {
    const vertex = index[t]!;
    if (rest.getY(vertex) < WAIST || (vertex >= BODY_VERTICES && !isDrawn(kinds.getY(vertex), flags))) continue;
    const corners = [drawn(vertex), drawn(index[t + 1]!), drawn(index[t + 2]!)] as const;
    const piece = { triangle: new THREE.Triangle(...corners), round: new THREE.Sphere().setFromPoints([...corners]) };
    all.push(piece);
    const isCap = vertex >= BODY_VERTICES && (kinds.getY(vertex) & CAPPED) !== 0 && (kinds.getX(vertex) === ROLE.HAIR || kinds.getX(vertex) === ROLE.BRIM);
    if (isCap) cap.push(piece);
  }
  const [ray, toEye, normal, hit] = [new THREE.Ray(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let [open, lines] = [0, 0];
  for (const up of LOOKS_UP) {
    for (let side = 0; side < SIDES; side++) {
      const turn = (side * 2 * Math.PI) / SIDES;
      toEye.set(Math.cos(up) * Math.sin(turn), -Math.sin(up), Math.cos(up) * Math.cos(turn));
      const facing = all.filter(({ triangle }) => triangle.getNormal(normal).dot(toEye) > 0);
      for (const { triangle, round: { center, radius } } of cap) {
        if (triangle.getNormal(normal).dot(toEye) > -0.05) continue;
        ray.set(center, toEye);
        const near = facing.filter(({ round: other }) => ray.distanceToPoint(other.center) <= other.radius + radius + RIGHT_BEHIND);
        for (const [a, b, c] of ON_TRIANGLE) {
          ray.direction.copy(toEye);
          ray.origin.set(0, 0, 0).addScaledVector(triangle.a, a).addScaledVector(triangle.b, b).addScaledVector(triangle.c, c).addScaledVector(toEye, -RIGHT_BEHIND);
          lines++;
          if (!near.some(({ triangle: before }) => ray.intersectTriangle(before.a, before.b, before.c, false, hit) !== null)) open++;
        }
      }
    }
  }
  return { open, lines };
}

describe("given everybody from 3 years up in a cap, seen from beside it to steeply below it", () => {
  const { "a cap": peaked, "a knitted cap": knitted } = HATS;
  it.each(Object.entries({ "a cap with a peak": peaked, "a knitted cap": knitted }))("when each wears %s, then nobody sees through it between its edge and the head", (_, worn) => {
    for (const [who, person] of PEOPLE) {
      const { open, lines } = throughCap({ ...PLAIN, ...person, ...worn });
      expect(lines, `${who}: lines that meet the inside of the cap`).toBeGreaterThan(1000);
      expect(open, `${who}: lines of ${lines} that go through it`).toBe(0);
    }
  });
});

describe("given a woman's and a girl's long hair, a crown and a fall that meet in one ring at rest", () => {
  it.each(Object.entries(HATS))("when she has %s, then the two are drawn joined", (_, worn) => {
    for (const [who, person] of Object.entries({ "a woman": {}, "a girl of 11": { age: 11 }, "a girl of 5": { age: 5 } })) {
      const { mesh, read } = standingVertices({ ...PLAIN, woman: true, ...person, ...worn });
      const { geometry } = mesh;
      const kinds = geometry.getAttribute(KINDS_ATTRIBUTE);
      const rest = geometry.getAttribute(who === "a woman" ? SHAPE_WOMAN_ATTRIBUTE : "position");
      const flags = mesh["flagsOf"](0);
      const places = new Map<string, number[]>();
      for (const vertex of new Set(geometry.index!.array)) {
        if (vertex < BODY_VERTICES || kinds.getX(vertex) !== ROLE.LOCKS || !isDrawn(kinds.getY(vertex), flags)) continue;
        const place = [rest.getX(vertex), rest.getY(vertex), rest.getZ(vertex)].map((metres) => metres.toFixed(5)).join();
        places.set(place, [...(places.get(place) ?? []), vertex]);
      }
      const seam = [...places.values()].filter((met) => new Set(met.map((vertex) => kinds.getY(vertex))).size > 1);
      expect(seam.length, `${who}: places where the two meet`).toBeGreaterThan(16);
      const drawn = (vertex: number): THREE.Vector3 => new THREE.Vector3().fromArray(read(vertex)("transformed") as number[]);
      const apart = Math.max(...seam.map(([one, other]) => drawn(one!).distanceTo(drawn(other!))));
      expect(apart, `${who}: the farthest they are drawn apart (m)`).toBeLessThan(0.0005);
    }
  });
});

describe.each(Object.entries(BODIES))("given everybody from 3 years up drawn with the %s", (_, index) => {
  it.each(Object.entries(HATS))("when each has %s, standing still, with the hair swinging and with the head bowed, then no hair and no skin is drawn above the hat, and with none no scalp through the hair", (_hat, worn) => {
    for (const [who, person] of PEOPLE) {
      for (const [stance, how] of Object.entries(STANCES)) {
        const { out, lines } = outOfCover({ ...PLAIN, ...person, ...worn }, index, how);
        expect(lines, `${who}, ${stance}: lines that meet the cover`).toBeGreaterThan(100);
        expect(out, `${who}, ${stance}: how far it comes through (m)`).toBeLessThan(0.0005);
      }
    }
  });
});
