import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { skinKernel } from "../deform/skin-kernel.ts";
import { mulberry32 } from "../world/placements.ts";
import type { CarFrame } from "./car-rig.ts";
import { TyreSkin } from "./car-tyre-skin.ts";
import { buildCar } from "./drawn-body.test-util.ts";
import { assertSameNumbers } from "./test-support.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";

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
/** Where the wheel goes under the standing skin: this many poses, up to this far (m) off where it stood and turned up to this much (of a unit axle), inside the room its list of triangles stands for; then this far (m) up, past it. */
const POSES = 12;
const RIDES_M = 0.025;
const TURNS = 0.03;
const PAST_ROOM_M = 0.08;
/** How far (m) each point of the skin is written off where it stood, this many times: inside the room its list stands for; then one point this far, past it. */
const CREEPS_M = 0.0035;
const WRITES = 6;
const ONE_POINT_M = 0.006;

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
  skin["sagFirst"][0] = skin["overTris"][0]!.slice();
  skin["sagFirstN"][0] = vertices;
  skin["heldAt"].set([...AXLE.clone().multiplyScalar(WHEEL_SCALE).toArray(), ...HUB.toArray()]);
  skin["restHub"].set(REST_HUB.toArray());
  skin["overFor"][2] = 1;
  return skin;
}

/** Has the wheel under `skin` stand at `hub` on `axle` with no corner lifted yet. */
function seatWheel(skin: TyreSkin, hub: THREE.Vector3, axle: THREE.Vector3): void {
  skin["heldAt"].set([...axle.clone().normalize().multiplyScalar(WHEEL_SCALE).toArray(), ...hub.toArray()]);
  skin["lift"].fill(0);
  skin["dirty"].fill(0);
}

/** The lifts `skin` has after a hold's sag passes over `pos`. */
function sagLifts(skin: TyreSkin, pos: Float32Array): Float32Array {
  for (let pass = 0; pass < PASSES; pass++) skin["liftSaggingTriangles"](pos, 0, pass > 0);
  return skin["lift"];
}

/** Counts, from here on, how often `skin`'s triangles near its first wheel are listed; `stale`: they never are again. */
function countLists(skin: TyreSkin, stale = false): { lists: number } {
  const counted = { lists: 0 };
  const near = skin["sagNear"][0]!;
  const list = near["list"].bind(near);
  near["list"] = (...read) => {
    counted.lists++;
    if (!stale) list(...read);
  };
  return counted;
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
      }
      expect(kernel["sagNear"][0]!.corners, "corners the kernel read: triangles that can ask nothing are left out").toBeLessThan(TRIANGLES * 3);
      const lifted = js["lift"].reduce((n, lift) => (lift > 0 ? n + 1 : n), 0);
      expect(lifted, "corners the passes lifted: the row compares lifts that were asked").toBeGreaterThan(TRIANGLES / 10);
    });

    it(`when the wheel then rides and turns under a ${label} that stands, then every pose lifts it as the JS does bit for bit, its triangles listed again only once the wheel is out of their room`, () => {
      const js = strewnSkin(frame, strewn, pushSide, false);
      const kernel = strewnSkin(frame, strewn, pushSide, true);
      sagLifts(kernel, strewn.pos);
      const counted = countLists(kernel);
      const random = mulberry32(31);
      const within = (half: number): number => (random() * 2 - 1) * half;
      const both = (hub: THREE.Vector3, axle: THREE.Vector3, what: string): void => {
        for (const skin of [js, kernel]) seatWheel(skin, hub, axle);
        assertSameNumbers(sagLifts(kernel, strewn.pos), sagLifts(js, strewn.pos), what);
      };
      for (let pose = 0; pose < POSES; pose++) {
        const ride = new THREE.Vector3(within(1), within(1), within(1)).setLength(RIDES_M);
        const turn = new THREE.Vector3(within(1), within(1), within(1)).setLength(TURNS);
        both(HUB.clone().add(ride), AXLE.clone().add(turn), `pose ${pose} lift`);
      }
      expect(counted.lists, "lists made while it stayed in their room").toBe(0);
      both(HUB.clone().setY(HUB.y + PAST_ROOM_M), AXLE, "lift past the room");
      expect(counted.lists, "lists made once it left it").toBe(1);
    });

    // mutation: sed -i 's/^const SKIN_ROOM = 0.004;/const SKIN_ROOM = 0;/' src/game/vehicle/tyre-sag-near.ts
    // mutation: sed -i '/^      for (let n = 0; n < this.corners; n++) this.place(pos, n, this.vertices\[n\]!);$/d' src/game/vehicle/tyre-sag-near.ts
    it(`when a ${label}'s points are written a few millimetres off where they stood, time and again, then every write is lifted as the JS lifts it bit for bit, its triangles listed again only once a point has left their room`, () => {
      const js = strewnSkin(frame, strewn, pushSide, false);
      const kernel = strewnSkin(frame, strewn, pushSide, true);
      sagLifts(kernel, strewn.pos);
      const counted = countLists(kernel);
      const random = mulberry32(37);
      const both = (pos: Float32Array, what: string): Float32Array => {
        kernel["writes"]++;
        for (const skin of [js, kernel]) seatWheel(skin, HUB, AXLE);
        const lifts = sagLifts(js, pos).slice();
        assertSameNumbers(sagLifts(kernel, pos), lifts, what);
        return lifts;
      };
      const stood = both(strewn.pos, "lift of the skin as it stood");
      const pos = strewn.pos.slice();
      const step = new THREE.Vector3();
      for (let write = 0; write < WRITES; write++) {
        for (let v = 0; v < pos.length; v += 3) {
          step.set(random() - 0.5, random() - 0.5, random() - 0.5).setLength(CREEPS_M);
          for (let c = 0; c < 3; c++) pos[v + c] = strewn.pos[v + c]! + step.getComponent(c);
        }
        expect(firstMismatch(both(pos, `write ${write} lift`), stood), "control: the written skin is lifted otherwise").toBeDefined();
      }
      expect(counted.lists, "lists made while every point stayed in their room").toBe(0);
      pos[pos.length - 1] = strewn.pos[pos.length - 1]! + ONE_POINT_M;
      both(pos, "lift past the room");
      expect(counted.lists, "lists made once one point left it").toBe(1);
    });

    // mutation: sed -i '/^    this.sagNear\[w\]!.forget();$/d' src/game/vehicle/car-tyre-skin.ts
    it(`when more of a ${label}'s points come to rest over the tyre while the skin and the wheel stand, then the next hold lifts them as the JS does bit for bit`, () => {
      const fewer = strewn.liftable.map((liftable, v) => (v < strewn.liftable.length / 2 ? liftable : 0));
      const [js, kernel] = [false, true].map((inKernel) => {
        const skin = strewnSkin(frame, { ...strewn, liftable: fewer }, pushSide, inKernel);
        const before = sagLifts(skin, strewn.pos).slice();
        skin["over"][0]!.set(Float32Array.from(strewn.liftable, (liftable) => (liftable === 1 ? 0 : NaN)));
        skin["overAt"][0] = new Int32Array(strewn.liftable.length);
        skin["liftable"].set(strewn.liftable);
        skin["indexOver"](0);
        seatWheel(skin, HUB, AXLE);
        return { before, after: sagLifts(skin, strewn.pos) };
      });
      assertSameNumbers(kernel!.after, js!.after, "lift");
      expect(firstMismatch(js!.after, js!.before), "the control: the points that came lift otherwise").toBeDefined();
    });

    it(`when the wheel leaves the room of a ${label}'s listed triangles and they are not listed again, then the lifts are not the JS's: the rows above can fail`, () => {
      const js = strewnSkin(frame, strewn, pushSide, false);
      const kernel = strewnSkin(frame, strewn, pushSide, true);
      sagLifts(kernel, strewn.pos);
      countLists(kernel, true);
      for (const skin of [js, kernel]) seatWheel(skin, HUB.clone().setY(HUB.y + PAST_ROOM_M), AXLE);
      expect(firstMismatch(sagLifts(kernel, strewn.pos), sagLifts(js, strewn.pos)), "the first corner lifted otherwise").toBeDefined();
    });
  }
});
