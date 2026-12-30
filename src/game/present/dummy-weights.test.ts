import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { DriverLook } from "./driver-look.ts";
import { BODY_VERTICES, bodyIndex } from "./dummy-bodies.ts";
import { posture } from "./dummy-pose.test-util.ts";
import { figureAs, posedOf } from "./dummy-posed.test-util.ts";
import { restFits } from "./dummy-fit.ts";
import { seamTwins } from "./dummy-weights.ts";

const MAN: DriverLook = { woman: false, shirt: 0x3a63c9, pants: 0x26303f, hair: 0x3a2618, hat: null, mustache: false };
const PEOPLE = { man: MAN, woman: { ...MAN, woman: true }, "portly man": { ...MAN, portly: true }, "nine-year-old": { ...MAN, age: 9 } } as const;

const turn = (x: number, y: number, z: number): THREE.Quaternion => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z));
/** Each pose bends one kind of joint far: both arms up, both ahead, both elbows, both knees. */
const BENT = {
  "arms up": { joint: "shoulder", swings: { 2: turn(0, 0, -2.6), 4: turn(0, 0, 2.6) } },
  "arms ahead": { joint: "shoulder", swings: { 2: turn(-1.65, 0, 0), 4: turn(-1.65, 0, 0) } },
  "elbows bent": { joint: "elbow", swings: { 3: turn(-1.6, 0, 0), 5: turn(-1.6, 0, 0) } },
  "knees bent": { joint: "knee", swings: { 7: turn(1.6, 0, 0), 9: turn(1.6, 0, 0) } },
} as const;
/** Two neighbouring triangles meet sharper than this (degrees): a fold, not a curve. */
const FOLD = 60;
/** The most edges folded in each pose over the four people together; with the shares cut straight across the limbs they were the second number. */
const MOST = { "arms up": [125, 265], "arms ahead": [205, 325], "elbows bent": [75, 108], "knees bent": [90, 143] } as const;

/** Whether the man's resting vertex `v` is at `joint`. */
function isAt(joint: "shoulder" | "elbow" | "knee", rest: Float32Array, v: number): boolean {
  const [x, y] = [Math.abs(rest[v * 3]!), rest[v * 3 + 1]!];
  return joint === "shoulder" ? x > 0.11 && x < 0.33 && y > 1.2 && y < 1.53 : joint === "elbow" ? x > 0.17 && y > 1 && y < 1.14 : x < 0.3 && y > 0.34 && y < 0.52;
}

/** How many edges of the skin at `joint` are folded over `FOLD` in `position`. */
function foldsAt(joint: "shoulder" | "elbow" | "knee", position: Float32Array): number {
  const rest = restFits().man.rest;
  const [index, twin] = [bodyIndex(), seamTwins(rest)];
  const normals = new Map<string, THREE.Vector3>();
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let folds = 0;
  for (let t = 0; t < index.length; t += 3) {
    const corners = [index[t]!, index[t + 1]!, index[t + 2]!];
    if (!corners.some((v) => v < BODY_VERTICES && isAt(joint, rest, v))) continue;
    const normal = new THREE.Triangle(a.fromArray(position, corners[0]! * 3), b.fromArray(position, corners[1]! * 3), c.fromArray(position, corners[2]! * 3)).getNormal(new THREE.Vector3());
    for (let k = 0; k < 3; k++) {
      const [from, to] = [twin[corners[k]!]!, twin[corners[(k + 1) % 3]!]!];
      const key = `${Math.min(from, to)},${Math.max(from, to)}`;
      const other = normals.get(key);
      if (other === undefined) normals.set(key, normal);
      else if (isAt(joint, rest, from) && THREE.MathUtils.radToDeg(other.angleTo(normal)) > FOLD) folds++;
    }
  }
  return folds;
}

describe("given people of each build and a child", () => {
  // mutation: sed -i 's/^const ARM_PASSES = 8;/const ARM_PASSES = 0;/; s/^const ELBOW_PASSES = 6;/const ELBOW_PASSES = 0;/; s/^const KNEE_PASSES = 4;/const KNEE_PASSES = 0;/' src/game/present/dummy-weights.ts
  it("when their arms go up and ahead and their elbows and knees bend, then their skin folds sharply at far fewer edges than with shares cut straight across the limb", () => {
    for (const [pose, { joint, swings }] of Object.entries(BENT)) {
      let folds = 0;
      for (const look of Object.values(PEOPLE)) {
        const figure = figureAs({}, false, look);
        for (const [k, part] of posture(swings).entries()) figure.mesh.pose(0, k, part.p, part.q);
        folds += foldsAt(joint, posedOf(figure).position);
      }
      const [most, before] = MOST[pose as keyof typeof MOST];
      expect(folds, `${pose}: edges folded over ${FOLD} degrees (${before} before)`).toBeLessThanOrEqual(most);
    }
  });
});
