import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { HITS, stage, type HitFrom, type Struck } from "./ejection-direction.test-util.ts";
import type { VehicleClassId } from "./vehicle-classes.ts";

/** The somersault's size (rad/s) a throw carries (`TUMBLE`). */
const TUMBLE = 3;
const DEG = 180 / Math.PI;
const CLASSES: readonly VehicleClassId[] = ["sedan", "truck"];
const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, 1);

/** How the throw of one staged hit reads in the struck car's own frame (x right, z nose, y up). */
type Reading = {
  exit: string;
  /** The way he leaves, level, unit; the push the hit gave the car, level, unit. */
  dir: THREE.Vector3;
  push: THREE.Vector3;
  /** The angle (deg) between the way he leaves and the pane's normal. */
  fromPane: number;
  /** His chest's and long axis's up component, and the long axis along the way he leaves. */
  chestUp: number;
  longAlong: number;
  spin: THREE.Vector3;
};

const readings = new Map<string, Reading>();

/** The staged hit's throw read in the car's frame, played once for all the rows. */
function read(hit: HitFrom, cls: VehicleClassId): Reading {
  const key = `${cls} ${hit.name}`;
  let r = readings.get(key);
  if (r) return r;
  const s: Struck | null = stage(hit, cls);
  if (s === null) throw new Error(`${key}: nobody was thrown`);
  const inv = s.turn.clone().invert();
  const dir = s.e.dir.clone().applyQuaternion(inv);
  const pane = new THREE.Vector3(s.e.exit === "windshield" ? 0 : s.e.exit === "doorL" ? -1 : 1, 0, s.e.exit === "windshield" ? 1 : 0);
  const body = inv.clone().multiply(s.e.quat);
  r = {
    exit: s.e.exit,
    dir,
    push: new THREE.Vector3(s.push.x, 0, s.push.z).normalize(),
    fromPane: dir.angleTo(pane) * DEG,
    chestUp: FORWARD.clone().applyQuaternion(body).y,
    longAlong: UP.clone().applyQuaternion(body).dot(dir),
    spin: s.e.spin.clone().applyQuaternion(inv),
  };
  readings.set(key, r);
  return r;
}

const hit = (name: string): HitFrom => HITS.find((h) => h.name === name)!;

describe("given a parked car hit hard enough to throw its driver, from each side", () => {
  for (const cls of CLASSES) {
    it(`when a ${cls} is hit square on its left or right door, then he leaves by that door straight out along the push, level`, () => {
      for (const [name, exit, sign] of [["left", "doorL", -1], ["right", "doorR", 1]] as const) {
        const r = read(hit(name), cls);
        expect(r.exit, `${name}: the pane`).toBe(exit);
        expect(r.dir.x * sign, `${name}: out of the door`).toBeGreaterThan(0.99);
        expect(Math.abs(r.dir.y), `${name}: level`).toBeLessThan(1e-3);
      }
    });

    it(`when a ${cls} is hit on a front corner, then he leaves by the door on the hit side along minus the push: 10 to 25 degrees toward the nose, not at 90`, () => {
      for (const name of ["front-left", "front-right"]) {
        const r = read(hit(name), cls);
        expect(r.dir.dot(r.push.clone().negate()), `${name}: along minus the push`).toBeGreaterThan(0.999);
        expect(r.fromPane, `${name}: degrees off the door's normal`).toBeGreaterThan(10);
        expect(r.fromPane, `${name}: degrees off the door's normal`).toBeLessThan(25);
        expect(r.dir.z, `${name}: toward the nose`).toBeGreaterThan(0.1);
      }
    });

    it(`when a ${cls} is hit on a rear corner, then he leaves by the door on the hit side, angled toward the tail`, () => {
      for (const name of ["rear-left", "rear-right"]) {
        const r = read(hit(name), cls);
        expect(r.dir.dot(r.push.clone().negate()), `${name}: along minus the push`).toBeGreaterThan(0.999);
        expect(r.dir.z, `${name}: toward the tail`).toBeLessThan(-0.1);
      }
    });

    it(`when a ${cls} is hit square on the nose, then he leaves by the windshield straight ahead`, () => {
      const r = read(hit("front"), cls);
      expect(r.exit).toBe("windshield");
      expect(r.dir.z).toBeGreaterThan(0.99);
    });

    it(`when a ${cls} is hit on the left or the right, then the throws mirror: the same way out on the other side's x`, () => {
      for (const [a, b] of [["front-left", "front-right"], ["rear-left", "rear-right"], ["tbone-front-left", "tbone-front-right"]] as const) {
        const l = read(hit(a), cls);
        const r = read(hit(b), cls);
        expect(l.dir.x, `${a}: x`).toBeCloseTo(-r.dir.x, 2);
        expect(l.dir.z, `${a}: z`).toBeCloseTo(r.dir.z, 2);
      }
    });
  }
});

describe("given a parked sedan hit hard enough to throw its driver", () => {
  it("when he goes out of a door square, then he is side-on: chest up, his long axis across the way out (not leaning 80 degrees toward it), and he turns about the car's length", () => {
    for (const name of ["left", "right"]) {
      const r = read(hit(name), "sedan");
      expect(r.chestUp, `${name}: chest up`).toBeGreaterThan(0.5);
      expect(Math.abs(r.longAlong), `${name}: long axis along the way out`).toBeLessThan(0.1);
      expect(Math.abs(r.spin.z), `${name}: turn about the car's length`).toBeGreaterThan(0.99 * TUMBLE);
    }
  });

  it("when he goes out of the windshield, then he is head first, chest down, and somersaults over his shoulders", () => {
    const r = read(hit("front"), "sedan");
    expect(r.chestUp, "chest down").toBeLessThan(-0.5);
    expect(r.longAlong, "long axis along the way out").toBeGreaterThan(0.9);
    expect(r.spin.x, "somersault over his shoulder line").toBeCloseTo(TUMBLE, 3);
  });

  it("when he goes out of a door at a front corner, then he is between: his long axis leans toward the way out by 0.3 to 0.8 of it, and his turn stays across the way out", () => {
    for (const name of ["front-left", "front-right"]) {
      const r = read(hit(name), "sedan");
      expect(r.longAlong, `${name}: long axis along the way out`).toBeGreaterThan(0.3);
      expect(r.longAlong, `${name}: long axis along the way out`).toBeLessThan(0.8);
      expect(Math.abs(r.spin.dot(r.dir)), `${name}: the turn is across the way out`).toBeLessThan(1e-3);
      expect(r.spin.length(), `${name}: the turn's size`).toBeCloseTo(TUMBLE, 3);
    }
  });
});
