import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { OUTFIT, type DriverLook } from "./driver-look.ts";
import { BODY_VERTICES, bodyIndex } from "./dummy-bodies.ts";
import { DRESS_DECALS, dressRow, VIP_LOOK } from "./dummy-dress.ts";
import { LAPEL_EDGE_SHADE } from "./dummy-uniform.ts";
import { BUILD, CUTS_AT, KINDS_ATTRIBUTE, ROLE, ROW_TEXELS, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE, SUITED } from "./dummy-rig.ts";
import { dummyGeometry } from "./dummy-skin.ts";
import { layersThrough, suitedIn } from "./dummy-suit-layers.test-util.ts";

const SUIT: DriverLook = { woman: false, shirt: 0x262a35, pants: 0x262a35, hair: 0x3a2618, hat: null, mustache: false, outfit: OUTFIT.SUIT };
/** The crowd's marks of the lightest and weakest and of the heaviest and strongest. */
const [LIGHT, HEAVY] = [8 | (8 << 4), 7 | (7 << 4)];
const SUITED_PEOPLE = {
  "a man": SUIT,
  "a slight man": { ...SUIT, marks: LIGHT },
  "a heavy man": { ...SUIT, marks: HEAVY },
  "a woman": { ...SUIT, woman: true },
  "a heavy woman": { ...SUIT, woman: true, marks: HEAVY },
  "the president": VIP_LOOK,
} as const;
const POSES = ["rest", "walk-a", "run-b", "sit", "arms-up", "head-left", "head-right", "head-up", "head-down", "phone", "thrown"] as const;
/** The shade along a lapel lies within this (m) of the lapel; the stout man's, painted on the man's lines, ran 2 to 3 cm outside his. */
const SHADE_OFF = 0.012;

/** Where the mark at (x, y) on the resting man's front falls on the body whose places are `shape`. */
function markOn(position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, shape: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, x: number, y: number): THREE.Vector3 {
  const index = bodyIndex();
  const [a, b, c, at, share] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(x, y, 0), new THREE.Vector3()];
  for (let t = 0; t < index.length; t += 3) {
    const corners = [index[t]!, index[t + 1]!, index[t + 2]!] as const;
    if (corners.some((v) => position.getZ(v) < 0 || position.getY(v) < 1)) continue;
    for (const [k, corner] of [a, b, c].entries()) corner.fromBufferAttribute(position, corners[k]!).setZ(0);
    if (THREE.Triangle.getBarycoord(at, a, b, c, share) === null || Math.min(share.x, share.y, share.z) < 0) continue;
    for (const [k, corner] of [a, b, c].entries()) corner.fromBufferAttribute(shape, corners[k]!);
    return a.multiplyScalar(share.x).addScaledVector(b, share.y).addScaledVector(c, share.z);
  }
  throw new Error(`no front at (${x}, ${y})`);
}

/** What eight eyes together may see of one layer through the next (cm²), about two an eye; of the shirt through the tie, one at most. */
const ALLOWED = 17;

describe("given people in suits", () => {
  // mutation: sed -i 's/for (const \[i, by\] of raised.entries()) offs\[i\]! += by;/void raised;/' src/game/present/dummy-clear.ts
  it("when they stand, walk, run, sit, raise their arms, turn and tip their heads and are thrown, then eight eyes see no shirt through the blazer, no neck through a collar, no blazer through the shirt and no shirt through the tie", () => {
    const faults: string[] = [];
    let shirt = 0;
    for (const [who, look] of Object.entries(SUITED_PEOPLE)) {
      for (const pose of POSES) {
        const seen = layersThrough(suitedIn(pose, look));
        shirt += seen.shirt;
        for (const what of ["shirtOut", "skinOut", "clothOut", "tieUnder"] as const) if (seen[what] > (what === "tieUnder" ? 1 : ALLOWED)) faults.push(`${who}, ${pose}: ${what} ${seen[what].toFixed(0)} cm²`);
      }
    }
    expect(shirt, "control: the shirt the eyes see (cm²)").toBeGreaterThan(20000);
    expect(faults.join("\n"), "layers out of order").toBe("");
  });
});

describe("given the suit on each build", () => {
  // mutation: sed -i 's/build === BUILD.PORTLY ? LAYER.PORTLY_SUIT : LAYER.WOMAN_SUIT/build === BUILD.PORTLY ? LAYER.SUIT : LAYER.WOMAN_SUIT/' src/game/present/dummy-dress.ts
  it("when the shade painted along the lapels is laid on the body it is worn on, then every mark of it lies against that build's own lapel", () => {
    const geometry = dummyGeometry();
    const [kinds, position, index] = [geometry.getAttribute(KINDS_ATTRIBUTE), geometry.getAttribute("position"), geometry.index!.array];
    const [triangle, near] = [new THREE.Triangle(), new THREE.Vector3()];
    for (const [who, build, shapeName] of [["a man", BUILD.MAN, "position"], ["a woman", BUILD.WOMAN, SHAPE_WOMAN_ATTRIBUTE], ["the president", BUILD.PORTLY, SHAPE_PORTLY_ATTRIBUTE]] as const) {
      const shape = geometry.getAttribute(shapeName);
      const row = new Float32Array(ROW_TEXELS * 4);
      dressRow(row, 0, false, SUITED_PEOPLE[who]);
      const layer = (row[(CUTS_AT + 1) * 4 + 3]! >> 12) & 15;
      const isLapel = (v: number): boolean => v >= BODY_VERTICES && (kinds.getY(v) & SUITED) !== 0 && (kinds.getY(v) & build) !== 0 && kinds.getX(v) === ROLE.SHIRT && shape.getY(v) > 1.07 && shape.getZ(v) > 0;
      const lapels: number[] = [];
      for (let t = 0; t < index.length; t += 3) if (isLapel(index[t]!) && isLapel(index[t + 1]!) && isLapel(index[t + 2]!)) lapels.push(t);
      const marks = DRESS_DECALS[layer]!.filter((decal) => decal.shade === LAPEL_EDGE_SHADE);
      expect(marks.length, `${who}: marks along the lapels`).toBeGreaterThan(10);
      for (const { x0, x1, y0, y1 } of marks) {
        const mark = markOn(position, shape, (x0 + x1) / 2, (y0 + y1) / 2);
        let off = Infinity;
        for (const t of lapels) {
          triangle.setFromAttributeAndIndices(shape, index[t]!, index[t + 1]!, index[t + 2]!);
          off = Math.min(off, triangle.closestPointToPoint(mark, near).setZ(0).distanceTo(mark.clone().setZ(0)));
        }
        expect(off, `${who}: how far the shade at (${mark.x.toFixed(3)}, ${mark.y.toFixed(3)}) lies from the lapel (m)`).toBeLessThan(SHADE_OFF);
      }
    }
  });
  // mutation: sed -i 's/: \[aim\[0\], -aim\[1\], aim\[2\]\]);/: aim);/' src/game/present/dummy-lapel.ts
  it("when its shells are read, then the blazer's own cloth goes in one piece from the button up both sides of the shirt and round the nape, and the shirt's collar rises over it all the way round", () => {
    const geometry = dummyGeometry();
    const kinds = geometry.getAttribute(KINDS_ATTRIBUTE);
    for (const [build, shape] of [[BUILD.MAN, "position"], [BUILD.WOMAN, SHAPE_WOMAN_ATTRIBUTE], [BUILD.PORTLY, SHAPE_PORTLY_ATTRIBUTE]] as const) {
      const at = geometry.getAttribute(shape);
      // The highest each reaches in each eighth of a turn round the neck, front first.
      const tops = { [ROLE.SHIRT]: new Array<number>(8).fill(0), [ROLE.COLLAR]: new Array<number>(8).fill(0) };
      const lowest = { left: Infinity, right: Infinity };
      for (let v = 0; v < kinds.count; v++) {
        const role = kinds.getX(v);
        const [x, y, z] = [at.getX(v), at.getY(v), at.getZ(v)];
        if ((kinds.getY(v) & SUITED) === 0 || (kinds.getY(v) & build) === 0 || (role !== ROLE.SHIRT && role !== ROLE.COLLAR) || y < 1.06) continue;
        const eighth = Math.round((Math.atan2(x, z + 0.05) / (2 * Math.PI)) * 8 + 8) % 8;
        tops[role]![eighth] = Math.max(tops[role]![eighth]!, y);
        if (role === ROLE.SHIRT && z > 0 && x > 0) lowest.left = Math.min(lowest.left, y);
        if (role === ROLE.SHIRT && z > 0 && x < 0) lowest.right = Math.min(lowest.right, y);
      }
      expect(Math.max(lowest.left, lowest.right), `build ${build}: both lapels start at the button`).toBeLessThan(1.11);
      for (let eighth = 0; eighth < 8; eighth++) {
        const [blazer, shirt] = [tops[ROLE.SHIRT]![eighth]!, tops[ROLE.COLLAR]![eighth]!];
        if (eighth !== 0) expect(blazer, `build ${build}, eighth ${eighth}: the blazer's collar`).toBeGreaterThan(1.38);
        expect(shirt, `build ${build}, eighth ${eighth}: the shirt's collar over it`).toBeGreaterThan(blazer);
      }
    }
  });
});
