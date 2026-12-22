import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { skinKernel } from "../deform/skin-kernel.ts";
import { mulberry32 } from "../world/placements.ts";
import type { CarFrame } from "./car-rig.ts";
import { TyreSkin } from "./car-tyre-skin.ts";
import { buildCar } from "./drawn-body.test-util.ts";
import { assertSameNumbers } from "./test-support.ts";

/** Enough loose triangles to meet each end of the sag read (its reach, the tread's edges, the tyre's arc, the liftable share) many times, at each size. */
const TRIANGLES = 6000;
/** How far across (m) a triangle's corners are strewn, in turn: under a lattice step, a body panel's, a stretched nose's, and one longer than the tyre. */
const SIZES_M = [0.03, 0.15, 0.6, 1.1] as const;
/** Every so many triangles, one has two corners on one spot: its lattice's rows are points. */
const FOLDED_EVERY = 5;
/** How far (m) off the tyre's surface a triangle's middle stands as crushed, and off its rest clearance of `REST_CLEAR_M` at rest: either side of the 1 cm the sag pass asks for. */
const OFF_SURFACE_M = 0.06;
const OFF_REST_M = 0.03;
const REST_CLEAR_M = 0.01;
/** The share of the corners that rest over the tyre: the ones the pass may lift. */
const LIFTABLE = 0.7;
/** A cambered, steered wheel drawn larger than its class's: its axle, scale and hub in the mesh's frame, and its hub when the skin rested. */
const AXLE = new THREE.Vector3(1, 0.12, -0.3).normalize();
const WHEEL_SCALE = 1.07;
const HUB = new THREE.Vector3(0.7, 0.35, 1.3);
const REST_HUB = new THREE.Vector3(0.72, 0.36, 1.28);
/** The first read, and two of the triangles whose corners the one before lifted. */
const PASSES = 3;

type Strewn = { pos: Float32Array; rest: Float32Array; liftable: Uint8Array };

function strewTriangles(frame: CarFrame): Strewn {
  const random = mulberry32(29);
  const within = (half: number): number => (random() * 2 - 1) * half;
  const r = frame.rig.tyre.r * WHEEL_SCALE;
  const halfW = frame.rig.tyre.halfW * WHEEL_SCALE;
  const road = new THREE.Vector3(-AXLE.z, 0, AXLE.x).normalize();
  const up = new THREE.Vector3().crossVectors(road, AXLE);
  const strewn = { pos: new Float32Array(TRIANGLES * 9), rest: new Float32Array(TRIANGLES * 9), liftable: new Uint8Array(TRIANGLES * 3) };
  const middle = new THREE.Vector3();
  const off = new THREE.Vector3();
  for (let v = 0; v < TRIANGLES * 3; v++) {
    const t = Math.floor(v / 3);
    if (v % 3 === 0) middle.set(within(1.6 * halfW), 0, within(1.2 * r));
    const surface = Math.sqrt(Math.max(0, r * r - middle.z * middle.z));
    if (v % 3 === 0) middle.y = surface + within(OFF_SURFACE_M);
    const half = SIZES_M[t % SIZES_M.length]! / 2;
    if (v % 3 !== 2 || t % FOLDED_EVERY !== 0) off.set(within(half), within(half), within(half));
    const held = HUB.clone().addScaledVector(AXLE, middle.x).addScaledVector(up, middle.y).addScaledVector(road, middle.z).add(off);
    strewn.pos.set(held.toArray(), v * 3);
    strewn.rest.set([REST_HUB.x + middle.x + off.x, REST_HUB.y + surface + REST_CLEAR_M + within(OFF_REST_M), REST_HUB.z + middle.z + off.z], v * 3);
    strewn.liftable[v] = random() < LIFTABLE ? 1 : 0;
  }
  return strewn;
}

/** A skin of the strewn triangles with its first wheel's tables as a hold leaves them for the sag passes, read in the kernel or, with `inKernel` false, in JS. */
function strewnSkin(frame: CarFrame, strewn: Strewn, pushSide: boolean, inKernel: boolean): TyreSkin {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(strewn.pos, 3));
  const skin = new TyreSkin(frame, new THREE.Mesh(geometry), strewn.rest, pushSide);
  if (!inKernel) Object.defineProperty(skin, "kernel", { get: () => null });
  const vertices = strewn.liftable.length;
  skin["over"][0] = Float32Array.from(strewn.liftable, (liftable) => (liftable === 1 ? 0 : NaN));
  skin["liftable"].set(strewn.liftable);
  skin["overTris"][0] = Int32Array.from(strewn.liftable, (_, v) => v);
  skin["overTrisN"][0] = vertices;
  skin["sagRead"][0] = new Float32Array(vertices);
  skin["heldAt"].set([...AXLE.clone().multiplyScalar(WHEEL_SCALE).toArray(), ...HUB.toArray()]);
  skin["restHub"].set(REST_HUB.toArray());
  skin["overFor"][2] = 1;
  skin["sagSkin"].serial++;
  return skin;
}

describe(`given ${TRIANGLES} loose skin triangles strewn over and round a cambered, steered wheel's tyre`, () => {
  let frame: CarFrame;
  let strewn: Strewn;
  beforeAll(() => {
    frame = buildCar("sedan", "sedan").frame;
    strewn = strewTriangles(frame);
  });

  for (const { label, pushSide } of [
    { label: "body", pushSide: true },
    { label: "bonnet", pushSide: false },
  ] as const) {
    it(`when a ${label}'s sag passes read them in JS and in the kernel, then each pass answers alike and leaves every corner the same lift bit for bit`, () => {
      expect(skinKernel(), "the test preload loaded the kernel").toBeTruthy();
      const js = strewnSkin(frame, strewn, pushSide, false);
      const kernel = strewnSkin(frame, strewn, pushSide, true);
      for (let pass = 0; pass < PASSES; pass++) {
        const asked = js["liftSaggingTriangles"](strewn.pos, 0, pass > 0);
        expect(kernel["liftSaggingTriangles"](strewn.pos, 0, pass > 0), `pass ${pass}: whether the kernel's lifted any corner`).toBe(asked);
        assertSameNumbers(kernel["lift"], js["lift"], `pass ${pass} lift`);
        assertSameNumbers(kernel["dirty"], js["dirty"], `pass ${pass} marks`);
        assertSameNumbers(kernel["sagRead"][0]!, js["sagRead"][0]!, `pass ${pass} lifts read`);
      }
      const lifted = js["lift"].reduce((n, lift) => (lift > 0 ? n + 1 : n), 0);
      expect(lifted, "corners the passes lifted: the row compares lifts that were asked").toBeGreaterThan(TRIANGLES / 10);
    });
  }
});
