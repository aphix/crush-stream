import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { HITS, stage, type HitFrom, type Struck } from "./ejection-direction.test-util.ts";
import type { VehicleClassId } from "./vehicle-classes.ts";

/** The somersault's size (rad/s) a throw carries (`TUMBLE`). */
const TUMBLE = 3;
const DEG = 180 / Math.PI;
const CLASSES: readonly VehicleClassId[] = ["sedan", "truck"];
const UP = new THREE.Vector3(0, 1, 0);
/** The pane each staged hit throws him out of, and the pane's outward normal in the car's frame: the direction is the pane's, as it always was. */
const PANES: Record<string, { exit: string; normal: readonly [number, number, number] }> = {
  front: { exit: "windshield", normal: [0, 0, 1] },
  "front-left": { exit: "doorL", normal: [-1, 0, 0] },
  left: { exit: "doorL", normal: [-1, 0, 0] },
  "rear-left": { exit: "doorL", normal: [-1, 0, 0] },
  "rear-right": { exit: "doorR", normal: [1, 0, 0] },
  right: { exit: "doorR", normal: [1, 0, 0] },
  "front-right": { exit: "doorR", normal: [1, 0, 0] },
  "tbone-front-left": { exit: "doorL", normal: [-1, 0, 0] },
  "tbone-front-right": { exit: "doorR", normal: [1, 0, 0] },
};

/** How the throw of one staged hit reads in the struck car's own frame (x right, z nose, y up). */
type Reading = { exit: string; dir: THREE.Vector3; upY: number; spin: THREE.Vector3 };

const readings = new Map<string, Reading>();

/** The staged hit's throw read in the car's frame, played once for all the rows. */
function read(hit: HitFrom, cls: VehicleClassId): Reading {
  const key = `${cls} ${hit.name}`;
  let r = readings.get(key);
  if (r) return r;
  const s: Struck | null = stage(hit, cls);
  if (s === null) throw new Error(`${key}: nobody was thrown`);
  const inv = s.turn.clone().invert();
  const body = inv.clone().multiply(s.e.quat);
  r = { exit: s.e.exit, dir: s.e.dir.clone().applyQuaternion(inv), upY: UP.clone().applyQuaternion(body).y, spin: s.e.spin.clone().applyQuaternion(inv) };
  readings.set(key, r);
  return r;
}

const hit = (name: string): HitFrom => HITS.find((h) => h.name === name)!;

describe("given a parked car hit hard enough to throw its driver, from each side", () => {
  for (const cls of CLASSES) {
    it(`when a ${cls} is hit from each staged direction, then he leaves by the same pane as ever and along its normal`, () => {
      for (const h of HITS) {
        const r = read(h, cls);
        const want = PANES[h.name]!;
        expect(r.exit, `${h.name}: the pane`).toBe(want.exit);
        expect(r.dir.distanceTo(new THREE.Vector3(...want.normal)), `${h.name}: the way out`).toBeLessThan(1e-3);
      }
    });
  }
});

describe("given a parked sedan hit hard enough to throw its driver", () => {
  const tilt = (name: string): number => Math.acos(read(hit(name), "sedan").upY) * DEG;

  it("when he goes out of a door, then he starts seated and tipped 17 degrees toward the way out, not laid flat like the windshield's, and turns about the car's length", () => {
    for (const name of ["left", "right", "front-left", "front-right", "rear-left", "rear-right", "tbone-front-left"]) {
      expect(tilt(name), `${name}: tilt from upright (deg)`).toBeCloseTo(17.2, 0);
      expect(Math.abs(read(hit(name), "sedan").spin.z), `${name}: turn about the car's length`).toBeCloseTo(TUMBLE, 3);
    }
  });

  it("when he goes out of the windshield, then he leaves as ever: head first, 80 degrees from upright toward the exit, and somersaults over his shoulders", () => {
    expect(tilt("front"), "tilt from upright (deg)").toBeCloseTo(80, 0);
    expect(read(hit("front"), "sedan").spin.x, "somersault over his shoulder line").toBeCloseTo(TUMBLE, 3);
  });
});
