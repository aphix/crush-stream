import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { DriverLook } from "./driver-look.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { SITE } from "./dummy-rig.ts";
import { CAPPED, HEAD, isDrawn, KINDS_ATTRIBUTE, ORBS_AT, ROLE } from "./dummy-rig.ts";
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
