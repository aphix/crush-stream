import { expect } from "vitest";
import * as THREE from "three";
import { DeformableCar } from "../vehicle/car.ts";
import { POKE } from "../vehicle/car-core.ts";
import { FLIGHT } from "../vehicle/car-flight.ts";
import { assertSameDigest, assertSameNumbers } from "../vehicle/test-support.ts";
import { CLIP_NO_CAR, INPUT_BYTES, MEMORY, type HighlightClip } from "../match/highlights.ts";
import { SQUAD_ALARM, SQUAD_DOWN, SQUAD_SHOT, SQUAD_TARGET } from "../scenes/lawn-guard.ts";
import { makeCarFrame, makeSnapshot, snapshotMaxBytes, writeSnapshot, Writer } from "./codec.ts";
import { carLayout, readCarPose } from "./car-pose.ts";
import { FINE_HZ } from "../kernel/constants.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";

/** A keyframe's knocked props (bits), and each car's course memory (`MEMORY` doubles: the road segment of its projection hint). */
const KNOCKS = [0b101, 0, 0b10000001];
const MEMORY_A = [-1];
const MEMORY_B = [392];

/** Two cars, one a wreck (a crushed nose): a clip whose first keyframe carries a wreck section, and a later one only the second car (put on a spot in its step). */
export function makeClip(): { clip: HighlightClip; car: DeformableCar } {
  const scene = new THREE.Scene();
  const a = new DeformableCar({ body: 0xff0000, accent: 0, name: "a" }, scene);
  const b = new DeformableCar({ body: 0x00ff00, accent: 0, name: "b" }, scene);
  a.spawnFacing(0, 0, 0, 0);
  b.spawnFacing(4, 2, 1.2, 9);
  a.applyImpact(new THREE.Vector3(0, 0.5, 2.2), new THREE.Vector3(0, 0, -1), 18, 14);
  for (let i = 0; i < 30; i++) a.step(1 / FINE_HZ);
  const L = carLayout(a);
  const keys = [0, 1].map((k) => {
    const here = k === 0 ? [a, b] : [b];
    const frames = here.map((car) => {
      const f = makeCarFrame(L);
      readCarPose(car, f);
      f.wreck = car.crashed;
      if (f.wreck) {
        car.deform.readNetState(f.deform);
        car.readPartNetState(f.parts);
      }
      return f;
    });
    const sim = new Float64Array(a.deform.simSize());
    const fly = new Float64Array(FLIGHT);
    const w = new Writer(snapshotMaxBytes(2, L) + 2 + KNOCKS.length + here.length * (FLIGHT * 8 + MEMORY * 8 + 2 + sim.length * 8));
    writeSnapshot(w, { ...makeSnapshot(), time: k, count: here.length, cars: frames }, L);
    // As `CrashRecorder.encodeKey`: the knocked props' bits, then each car's flight block (doubles), course memory and a wreck's solver state.
    w.u16(KNOCKS.length);
    for (const v of KNOCKS) w.u8(v);
    for (const car of here) {
      car.flight(fly, 0, false);
      w.bytes.set(new Uint8Array(fly.buffer), w.off);
      w.off += FLIGHT * 8;
      for (const m of car === a ? MEMORY_A : MEMORY_B) w.f64(m);
      const n = car.crashed ? sim.length : 0;
      if (n > 0) car.deform.simState(sim, false);
      w.u16(n);
      w.bytes.set(new Uint8Array(sim.buffer, 0, n * 8), w.off);
      w.off += n * 8;
    }
    return w.done().slice();
  });
  const steps = 600;
  const clip: HighlightClip = {
    trackId: "city",
    score: 12.5,
    impacts: 3,
    kills: 1,
    ejects: 1,
    hit: 3,
    ejections: [
      {
        own: true,
        step: 361,
        e: {
          car: 1,
          exit: "windshield",
          cop: false,
          pos: new THREE.Vector3(1.5, 1.25, -2),
          local: new THREE.Vector3(-0.25, 1.125, 0.5),
          dir: new THREE.Vector3(0, 0, 1),
          quat: new THREE.Quaternion(0.25, 0.5, 0.25, 0.75),
          rel: new THREE.Vector3(3, 3.5, -1),
          carVel: new THREE.Vector3(10, 0, 4),
          spin: new THREE.Vector3(3, 0, 0),
        },
      },
    ],
    knocks: [
      { step: 100, prop: 3 },
      { step: 100, prop: 17 },
      { step: 432, prop: 200 },
    ],
    stirs: [
      { step: 241, car: 0, slice: 0 },
      { step: 241, car: 1, slice: 3 },
      { step: 500, car: 1, slice: 7 },
    ],
    partStirs: [
      { step: 0, car: 0, body: 3, slice: 0, slices: 1500 },
      { step: 300, car: 1, body: 17, slice: 5, slices: 65535 },
    ],
    partHits: [{ step: 3, car: 0, part: 7, energy: 42.5, px: 0.5, py: -1.25, pz: 2 }],
    slick: 0.25,
    slicks: [
      { step: 9, slick: 1 / 3 },
      { step: 500, slick: 1 },
    ],
    pokes: [
      { step: 5, car: 1, kind: POKE.door, a: -1, b: 0.7331, c: 0 },
      { step: 9, car: 0, kind: POKE.shove, a: 0.1, b: -0.2, c: 1 / 3 },
    ],
    strikes: [
      { step: 120, s: { guard: 4, car: 0, x: 12.5, y: 0.25, z: -30.75, faceX: 0.5, faceZ: -0.875, vx: 9.5, vy: 1.5, vz: -4.25, wx: 0.75, wy: 0, wz: 2.125, loose: false } },
      { step: 361, s: { guard: -1, car: 1, x: -3.5, y: 0.125, z: 8, faceX: 0, faceZ: 1, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, loose: true } },
    ],
    // Three guards: one at his post aiming at clip car 1, one running out, one run down; then a hit shot at car 1, the run-down of guard 1, the target lost and the alarm lowered.
    squad: {
      state: Float32Array.of(1.5, 1, 2, 10.5, -20.25, 0.5, -0.875, 1, 11.25, -18, 0, 1, 4, 0, 0, 0, 1),
      events: [
        { step: 3, kind: SQUAD_SHOT, a: 0, b: 1, c: 1 },
        { step: 120, kind: SQUAD_DOWN, a: 1, b: 0, c: 0 },
        { step: 200, kind: SQUAD_TARGET, a: CLIP_NO_CAR, b: 0, c: 0 },
        { step: 300, kind: SQUAD_ALARM, a: 0, b: 0, c: 0 },
      ],
    },
    // The VIP out of the car at the clip's start, in clip car 1's passenger seat from step 90 until its driver's throw.
    vip: { start: CLIP_NO_CAR, events: [{ step: 90, car: 1 }, { step: 330, car: CLIP_NO_CAR }] },
    peakKph: 96,
    hitKph: 48,
    deform: 1.25,
    hits: [
      { t: 1.5, x: 3, y: 0.5, z: -7, a: 0, b: 1 },
      { t: 2, x: 5.5, y: 0.75, z: -9, a: 1, b: -1 },
    ],
    t0: 41.25,
    firstImpact: 1.5,
    lastImpact: 2.25,
    firstStep: 360,
    x: 3,
    z: -7,
    focus: 1,
    firstA: 0,
    firstB: 1,
    weather: "snow", realism: 0.35,
    bleed: false,
    squash: 0.4,
    buckle: 0.55,
    deformMode: "lattice",
    epicenter: null,
    look: 0xdeadbeef,
    cars: [
      { slot: 3, style: a.style.id, cls: "sedan", name: "Ayla" },
      { slot: 7, style: b.style.id, cls: "truck", name: "Bo" },
    ],
    h: new Float32Array(steps).fill(1 / FINE_HZ),
    shape: new Uint32Array(steps).map((_, i) => (i % 5 === 0 ? (0b100111 << 3) | 2 : 0b1 << 3)),
    lone: new Uint32Array(steps).map((_, i) => i % 4),
    inputs: new Uint8Array(steps * 2 * INPUT_BYTES).map((_, i) => (i * 37) & 255),
    keyStep: Uint32Array.of(0, 240),
    keyCars: Uint32Array.of(0b11, 0b10),
    keys,
  };
  expect(a.crashed, "car a is a wreck").toBeTruthy();
  return { clip, car: a };
}

/** `got` is `want` after the wire (floats fround). */
export function sameClip(got: HighlightClip, want: HighlightClip): void {
  for (const k of ["trackId", "impacts", "kills", "ejects", "hit", "firstStep", "focus", "firstA", "firstB", "bleed", "t0", "firstImpact", "lastImpact", "realism"] as const) {
    expect(got[k], k).toBe(want[k]);
  }
  for (const k of ["score", "peakKph", "hitKph", "deform", "x", "z"] as const) expect(got[k], k).toBe(Math.fround(want[k]));
  expect(got.epicenter?.length ?? -1, "epicenter fields").toBe(want.epicenter?.length ?? -1);
  if (want.epicenter) assertSameNumbers(got.epicenter!, want.epicenter, "epicenter");
  expect(got.cars.length).toBe(want.cars.length);
  for (const [i, c] of got.cars.entries()) {
    for (const k of ["slot", "style", "cls", "name"] as const) expect(c[k], `car ${i} ${k}`).toBe(want.cars[i]![k]);
  }
  assertSameNumbers(got.h, want.h, "step dt");
  assertSameNumbers(got.shape, want.shape, "step schedule");
  assertSameNumbers(got.lone, want.lone, "step lone cars");
  assertSameNumbers(got.inputs, want.inputs, "inputs");
  assertSameNumbers(got.keyStep, want.keyStep, "keyframe steps");
  assertSameNumbers(got.keyCars, want.keyCars, "keyframe car masks");
  expect(got.keys.length).toBe(want.keys.length);
  for (const [i, k] of got.keys.entries()) assertSameNumbers(k, want.keys[i]!, `keyframe ${i} bytes`);
  expect(got.ejections.length).toBe(want.ejections.length);
  for (const [i, x] of got.ejections.entries()) {
    const w = want.ejections[i]!;
    expect(x.step, `ejection ${i} step`).toBe(w.step);
    expect(x.own, `ejection ${i} own`).toBe(w.own);
    assertSameDigest({ ...x.e, pos: x.e.pos.toArray(), local: x.e.local.toArray(), dir: x.e.dir.toArray(), quat: x.e.quat.toArray(), rel: x.e.rel.toArray(), carVel: x.e.carVel.toArray(), spin: x.e.spin.toArray() }, { ...w.e, pos: w.e.pos.toArray(), local: w.e.local.toArray(), dir: w.e.dir.toArray(), quat: w.e.quat.toArray(), rel: w.e.rel.toArray(), carVel: w.e.carVel.toArray(), spin: w.e.spin.toArray() }, `ejection ${i}`);
  }
  sameRows(got.knocks, want.knocks, ["step", "prop"], "knocked prop");
  sameRows(got.stirs, want.stirs, ["step", "car", "slice"], "stirred wreck");
  sameRows(got.partStirs, want.partStirs, ["step", "car", "body", "slice", "slices"], "stirred part");
  sameRows(got.partHits, want.partHits, ["step", "car", "part", "energy", "px", "py", "pz"], "part hit");
  expect(got.slick, "the ground's grip").toBe(want.slick);
  sameRows(got.slicks, want.slicks, ["step", "slick"], "grip change");
  sameRows(got.pokes, want.pokes, ["step", "car", "kind", "a", "b", "c"], "poke");
  expect(got.strikes.length).toBe(want.strikes.length);
  for (const [i, x] of got.strikes.entries()) {
    const w = want.strikes[i]!;
    expect(x.step, `strike ${i} step`).toBe(w.step);
    for (const k of ["guard", "car", "x", "y", "z", "faceX", "faceZ", "vx", "vy", "vz", "wx", "wy", "wz"] as const) expect(x.s[k], `strike ${i} ${k}`).toBe(w.s[k]);
  }
  expect(got.squad === null, "squad present").toBe(want.squad === null);
  if (got.squad && want.squad) {
    expect(firstMismatch(got.squad.state, want.squad.state), "squad state").toBeUndefined();
    sameRows(got.squad.events, want.squad.events, ["step", "kind", "a", "b", "c"], "squad event");
  }
  expect(got.hits.length).toBe(want.hits.length);
  for (const [i, p] of got.hits.entries()) {
    const w = want.hits[i]!;
    expect(p.t, `scope hit ${i} t`).toBe(w.t);
    for (const k of ["x", "y", "z"] as const) expect(p[k], `scope hit ${i} ${k}`).toBe(Math.fround(w[k]));
    expect(p.a, `scope hit ${i} a`).toBe(w.a);
    expect(p.b, `scope hit ${i} b`).toBe(w.b);
  }
}

/** `got` rows against `want` rows, each listed field on its own `expect`. */
function sameRows<R>(got: readonly R[], want: readonly R[], keys: readonly (keyof R & string)[], label: string): void {
  expect(got.length, `${label}s`).toBe(want.length);
  for (const [i, row] of got.entries()) {
    for (const k of keys) expect(row[k], `${label} ${i} ${k}`).toBe(want[i]?.[k]);
  }
}
