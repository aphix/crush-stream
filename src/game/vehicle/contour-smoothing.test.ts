import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import * as THREE from "three";
import { runWall } from "../contact/crash-scenarios.test-util.ts";
import { computeNormalsFast } from "../deform/fast-normals.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { PoseBlend } from "../present/pose-blend.ts";
import { DeformableCar } from "./car.ts";
import { bakeRestNormals, CONTOUR_SMOOTHING, DEFAULT_CONTOUR_STRENGTH, passesFor, SMOOTHING_TIER, smoothNormals } from "./normal-smooth.ts";
import { takeTierWork, timeTierWork } from "../kernel/tier-work.ts";
import { freshGeometry, ownGeometry, restNormalsOf, type StyleProduct } from "./car-templates.ts";
import { CAR_STYLE_IDS, CAR_STYLES, type CarStyleId } from "./car-variants.ts";
import { paint } from "./test-support.ts";

const CRUSH_SPEED_KPH = 64;
/** Degrees. A soft edge is a facet step the pass is meant to round (between these), a hard edge one it must leave. */
const SOFT_FROM = 10;
const SOFT_TO = 55;
const HARD_FROM = 70;

/** The angle (degrees) between the two vertex normals of every distinct edge of an indexed mesh, in first-seen order. */
function edgeAngles(geometry: THREE.BufferGeometry): number[] {
  const index = geometry.index!.array;
  const nor = geometry.getAttribute("normal").array;
  const count = geometry.getAttribute("normal").count;
  const seen = new Set<number>();
  const angles: number[] = [];
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = index[t + k]!;
      const b = index[t + ((k + 1) % 3)]!;
      const key = Math.min(a, b) * count + Math.max(a, b);
      if (seen.has(key)) continue;
      seen.add(key);
      const dot = nor[a * 3]! * nor[b * 3]! + nor[a * 3 + 1]! * nor[b * 3 + 1]! + nor[a * 3 + 2]! * nor[b * 3 + 2]!;
      angles.push((Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI);
    }
  }
  return angles;
}

/** The mean angle after, over the edges whose angle before lies in [from, to). */
function meanOver(before: number[], after: number[], from: number, to: number): { edges: number; before: number; after: number } {
  let edges = 0;
  let sumBefore = 0;
  let sumAfter = 0;
  for (let i = 0; i < before.length; i++) {
    if (before[i]! < from || before[i]! >= to) continue;
    edges++;
    sumBefore += before[i]!;
    sumAfter += after[i]!;
  }
  return { edges, before: sumBefore / edges, after: sumAfter / edges };
}

function crushedSedan(strength: number): DeformableCar {
  CONTOUR_SMOOTHING.value = strength;
  SMOOTHING_TIER.value = 1;
  const car = new DeformableCar(paint(), new THREE.Scene(), null, "sedan");
  car.deform.setMode("shape");
  runWall(CRUSH_SPEED_KPH, 1, "front", { car });
  car.flushDeferredSkin();
  car.updateSkin();
  return car;
}

const simHash = (car: DeformableCar): string => createHash("sha256").update(JSON.stringify(car.deform.snapshot())).digest("hex");

describe("given a sedan crushed by a 64 km/h wall hit, drawn at three Car contour strengths", () => {
  const off = crushedSedan(0);
  const normal = crushedSedan(1);
  const twice = crushedSedan(2);
  CONTOUR_SMOOTHING.value = 1;
  const angles = { off: edgeAngles(off.body.geometry), normal: edgeAngles(normal.body.geometry), twice: edgeAngles(twice.body.geometry) };

  it("when the soft facet steps are measured, then the default's mean angle across them is under 80% of the off value and strength 2's lower still", () => {
    const soft = meanOver(angles.off, angles.normal, SOFT_FROM, SOFT_TO);
    const softTwice = meanOver(angles.off, angles.twice, SOFT_FROM, SOFT_TO);
    expect(soft.edges, `the crush leaves ${soft.edges} soft edges to round`).toBeGreaterThan(500);
    expect(soft.after, `strength 1: ${soft.after.toFixed(1)} against ${soft.before.toFixed(1)} degrees`).toBeLessThan(soft.before * 0.8);
    expect(softTwice.after, `strength 2: ${softTwice.after.toFixed(1)} against ${soft.after.toFixed(1)} degrees`).toBeLessThan(soft.after);
  });

  it("when the hard edges are measured, then the default keeps at least 70% of their mean angle", () => {
    const hard = meanOver(angles.off, angles.normal, HARD_FROM, 181);
    expect(hard.edges, `the body has ${hard.edges} hard edges`).toBeGreaterThan(100);
    expect(hard.after, `hard edges ${hard.after.toFixed(1)} against ${hard.before.toFixed(1)} degrees`).toBeGreaterThan(hard.before * 0.7);
  });

  it("when every smoothed normal is read, then it is finite and unit length", () => {
    const nor = normal.body.geometry.getAttribute("normal");
    for (let v = 0; v < nor.count; v++) {
      const length = Math.hypot(nor.getX(v), nor.getY(v), nor.getZ(v));
      expect(Number.isFinite(length) && Math.abs(length - 1) < 1e-4, `vertex ${v}: length ${length}`).toBeTruthy();
    }
  });

  it("when the sim's state is hashed at each strength, then it is the same: smoothing only touches what is drawn", () => {
    expect(simHash(normal), "strength 1 against off").toBe(simHash(off));
    expect(simHash(twice), "strength 2 against off").toBe(simHash(off));
  });

  it("when the slider moves after the crash, then the crashed car's normals follow it on the next skin", () => {
    CONTOUR_SMOOTHING.value = 0;
    off.updateSkin();
    off.flushDeferredSkin();
    const flat = meanOver(angles.off, edgeAngles(off.body.geometry), SOFT_FROM, SOFT_TO);
    CONTOUR_SMOOTHING.value = 1;
    off.updateSkin();
    off.flushDeferredSkin();
    const followed = meanOver(angles.off, edgeAngles(off.body.geometry), SOFT_FROM, SOFT_TO);
    expect(followed.after, `after the slider went to 1: ${followed.after.toFixed(1)} against ${flat.after.toFixed(1)} degrees`).toBeLessThan(flat.after * 0.85);
  });
});

const UP = [0, 0, 1];
const SIDEWAYS = [0.342, 0, 0.94];

/** A flat patch of `columns` by `rows` vertices (z = 0, indexed, one open edge round it), its normals `normals` dealt out in turn; the vertices not on its border are `interior`. */
function flatPatch(columns: number, rows: number, normals: number[][]): { geometry: THREE.BufferGeometry; positions: Float32Array; interior: number[] } {
  const positions = new Float32Array(columns * rows * 3);
  const index: number[] = [];
  const interior: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const v = r * columns + c;
      positions.set([c, r, 0], v * 3);
      if (c > 0 && c < columns - 1 && r > 0 && r < rows - 1) interior.push(v);
      if (c < columns - 1 && r < rows - 1) index.push(v, v + 1, v + columns + 1, v, v + columns + 1, v + columns);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions.slice(), 3));
  geometry.setIndex(index);
  geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(Array.from({ length: columns * rows }, (_, v) => normals[v % normals.length]!).flat()), 3));
  return { geometry, positions, interior };
}

describe("given two flat faces meeting at a right angle with noisy normals", () => {
  it("when the normals are smoothed, then the noise on a face is pulled together and the edge between the faces keeps its step", () => {
    const columns = 6;
    const { geometry, positions } = flatPatch(columns, 3, [UP]);
    const normals = geometry.getAttribute("normal") as THREE.BufferAttribute;
    const row = columns;
    const tilted = [0.342, 0, 0.94];
    for (let r = 0; r < 3; r++) {
      normals.setXYZ(r * columns + 2, tilted[0]!, tilted[1]!, tilted[2]!);
      for (const c of [3, 4, 5]) normals.setXYZ(r * columns + c, 1, 0, 0);
    }
    const before = normals.array.slice();
    smoothNormals(geometry, positions.map((value) => value + 1), 1);
    const after = normals.array;
    const dot = (a: ArrayLike<number>, i: number, j: number) => a[i * 3]! * a[j * 3]! + a[i * 3 + 1]! * a[j * 3 + 1]! + a[i * 3 + 2]! * a[j * 3 + 2]!;
    const [flat, bent, step, face] = [row + 1, row + 2, row + 3, row + 4];
    expect(dot(after, bent, flat), "the tilted vertex moves toward its flat neighbour").toBeGreaterThan(dot(before, bent, flat));
    expect(dot(after, bent, step), "the step across the 70 degree edge never closes").toBeLessThanOrEqual(dot(before, bent, step) + 1e-6);
    expect(Math.abs(after[face * 3]! - 1) < 1e-6 && Math.abs(after[face * 3 + 2]!) < 1e-6, "the side face's normal, with no neighbour inside the angle but its own face, is untouched").toBeTruthy();
  });

  it("when a moved patch is smoothed, then the relax's time is booked as tier work (the FX governors read it as render, which a tier changes); at strength 0, or with nothing moved, none is", () => {
    const { geometry, positions } = flatPatch(40, 40, [UP]);
    // The engine turns the clock on while the Auto FX tier reads the work.
    timeTierWork(true);
    try {
      takeTierWork();
      smoothNormals(geometry, positions, 1);
      expect(takeTierWork(), "nothing moved").toBe(0);
      smoothNormals(geometry, positions.map((value) => value + 1), 0);
      expect(takeTierWork(), "strength 0").toBe(0);
      smoothNormals(geometry, positions.map((value) => value + 1), 2);
      expect(takeTierWork(), "the relax at strength 2").toBeGreaterThan(0);
    } finally {
      timeTierWork(false);
    }
  });
});

/** A designed step (degrees) a door's edge roll or a bed's rail chamfer has: between the default's 30 and strength 1's 65 degree creases. */
const DESIGNED_STEP_DEG = 45;

/** The angle (degrees) between the normals either side of a `DESIGNED_STEP_DEG` step, after a patch with every vertex moved (crushed) is smoothed at `strength`. */
function crushedStepAfter(strength: number): number {
  const [columns, rows] = [8, 4];
  const { geometry, positions } = flatPatch(columns, rows, [UP]);
  const normals = geometry.getAttribute("normal") as THREE.BufferAttribute;
  const tilt = (DESIGNED_STEP_DEG * Math.PI) / 180;
  for (let r = 0; r < rows; r++) for (let c = columns / 2; c < columns; c++) normals.setXYZ(r * columns + c, Math.sin(tilt), 0, Math.cos(tilt));
  smoothNormals(geometry, positions.map((value) => value + 1), strength);
  const [a, b] = [columns + columns / 2 - 1, columns + columns / 2];
  const dot = normals.getX(a) * normals.getX(b) + normals.getY(a) * normals.getY(b) + normals.getZ(a) * normals.getZ(b);
  return (Math.acos(Math.min(1, dot)) * 180) / Math.PI;
}

describe("given a crushed skin with a designed 45 degree step across it", () => {
  it("when it is smoothed at the default, then the step stays as designed, and at strength 1 it is rounded", () => {
    expect(crushedStepAfter(DEFAULT_CONTOUR_STRENGTH), "the default's single pass at 30 degrees leaves the step").toBeGreaterThan(DESIGNED_STEP_DEG - 0.1);
    expect(crushedStepAfter(1), "strength 1's three passes at 65 degrees round it").toBeLessThan(DESIGNED_STEP_DEG - 5);
  });
});

/** The sedan and the muscle car (`coupe`): the two bodies the owner looks at. */
const INTACT_STYLES: readonly CarStyleId[] = ["sedan", "coupe"];
/** The body, bonnet, boot lid and the two door skins: the meshes a car draws round. */
const SHELL_COUNT = 5;

function intactCar(style: CarStyleId, strength: number): DeformableCar {
  CONTOUR_SMOOTHING.value = strength;
  SMOOTHING_TIER.value = 1;
  const car = new DeformableCar(paint(), new THREE.Scene(), null, style);
  CONTOUR_SMOOTHING.value = 1;
  return car;
}

const shellsOf = (car: DeformableCar): THREE.BufferGeometry[] => car.skinGeometries().slice(0, SHELL_COUNT);
const normalsOf = (geometry: THREE.BufferGeometry): Float32Array => (geometry.getAttribute("normal").array as Float32Array).slice();

/** The largest difference between two lists of equally long arrays: 0 when they are equal to the bit, Infinity when their shapes differ. */
function largestGap(a: readonly ArrayLike<number>[], b: readonly ArrayLike<number>[]): number {
  if (a.length !== b.length) return Infinity;
  let gap = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.length !== b[i]!.length) return Infinity;
    for (let k = 0; k < a[i]!.length; k++) gap = Math.max(gap, Math.abs(a[i]![k]! - b[i]![k]!));
  }
  return gap;
}

for (const style of INTACT_STYLES) {
  describe(`given an intact ${style} built at three Car contour strengths`, () => {
    const off = intactCar(style, 0);
    const builtNormals = shellsOf(off).map(normalsOf);
    const normal = intactCar(style, 1);
    const twice = intactCar(style, 2);
    const laterOff = intactCar(style, 0);
    const angles = { off: shellsOf(off).map(edgeAngles), normal: shellsOf(normal).map(edgeAngles), twice: shellsOf(twice).map(edgeAngles) };

    it("when the body's soft facet steps are measured, then strength 1's mean angle across them is under 80% of off's and strength 2's lower still", () => {
      const soft = meanOver(angles.off[0]!, angles.normal[0]!, SOFT_FROM, SOFT_TO);
      const softTwice = meanOver(angles.off[0]!, angles.twice[0]!, SOFT_FROM, SOFT_TO);
      expect(soft.edges, `the body has ${soft.edges} soft edges to round`).toBeGreaterThan(1000);
      expect(soft.after, `strength 1: ${soft.after.toFixed(1)} against ${soft.before.toFixed(1)} degrees`).toBeLessThan(soft.before * 0.8);
      expect(softTwice.after, `strength 2: ${softTwice.after.toFixed(1)} against ${soft.after.toFixed(1)} degrees`).toBeLessThan(soft.after * 0.95);
    });

    it("when each shell's soft facet steps are measured, then strength 1 rounds every one of them", () => {
      for (let shell = 0; shell < SHELL_COUNT; shell++) {
        const soft = meanOver(angles.off[shell]!, angles.normal[shell]!, SOFT_FROM, SOFT_TO);
        expect(soft.edges > 0 && soft.after < soft.before * 0.95, `shell ${shell}: ${soft.after.toFixed(1)} against ${soft.before.toFixed(1)} degrees over ${soft.edges} edges`).toBeTruthy();
      }
    });

    it("when the body's hard edges are measured, then strength 1 keeps at least 70% of their mean angle", () => {
      const hard = meanOver(angles.off[0]!, angles.normal[0]!, HARD_FROM, 181);
      expect(hard.edges, `the body has ${hard.edges} hard edges`).toBeGreaterThan(100);
      expect(hard.after, `hard edges ${hard.after.toFixed(1)} against ${hard.before.toFixed(1)} degrees`).toBeGreaterThan(hard.before * 0.7);
    });

    it("when every drawn normal is read, then it is finite and unit length", () => {
      for (const geometry of shellsOf(twice)) {
        const nor = geometry.getAttribute("normal");
        for (let v = 0; v < nor.count; v++) {
          const length = Math.hypot(nor.getX(v), nor.getY(v), nor.getZ(v));
          expect(Number.isFinite(length) && Math.abs(length - 1) < 1e-4, `vertex ${v}: length ${length}`).toBeTruthy();
        }
      }
    });

    it("when the sim's state is hashed at each strength, then it is the same", () => {
      expect(simHash(normal)).toBe(simHash(off));
      expect(simHash(twice)).toBe(simHash(off));
    });

    it("when a car is built after smoothed ones, then its normals are the built ones to the bit: the baked arrays are never written through", () => {
      expect(largestGap(shellsOf(laterOff).map(normalsOf), builtNormals)).toBe(0);
    });

    it("when the slider goes up and back to 0 on the built car, then the normals follow it and return to the built ones", () => {
      CONTOUR_SMOOTHING.value = 1;
      off.updateSkin();
      const rounded = meanOver(angles.off[0]!, edgeAngles(off.body.geometry), SOFT_FROM, SOFT_TO);
      expect(rounded.after, `after the slider went to 1: ${rounded.after.toFixed(1)} against ${rounded.before.toFixed(1)} degrees`).toBeLessThan(rounded.before * 0.8);
      CONTOUR_SMOOTHING.value = 0;
      off.updateSkin();
      CONTOUR_SMOOTHING.value = 1;
      expect(largestGap(shellsOf(off).map(normalsOf), builtNormals)).toBe(0);
    });
  });
}

/** Slow enough that the crush leaves the rear half of the body where it stood (about 40% of its vertices move at this speed). */
const GENTLE_KPH = 10;

describe(`given a sedan built round and then crushed by a ${GENTLE_KPH} km/h wall hit`, () => {
  const intact = intactCar("sedan", 1);
  const crushed = intactCar("sedan", 1);
  crushed.deform.setMode("shape");
  runWall(GENTLE_KPH, 1, "front", { car: crushed });
  crushed.flushDeferredSkin();
  crushed.updateSkin();
  const rest = crushed.deform.restSkin;
  const unmoved = (v: number) => Math.hypot(...[0, 1, 2].map((k) => crushed.body.geometry.getAttribute("position").array[v * 3 + k]! - rest[v * 3 + k]!)) < 1e-3;

  it("when the vertices the crush left in place are read, then they keep the normals the intact car was drawn with", () => {
    const crushedNormals = crushed.body.geometry.getAttribute("normal").array;
    const intactNormals = intact.body.geometry.getAttribute("normal").array;
    let still = 0;
    for (let v = 0; v < crushed.body.geometry.getAttribute("normal").count; v++) {
      if (!unmoved(v)) continue;
      still++;
      for (let k = 0; k < 3; k++) expect(Math.abs(crushedNormals[v * 3 + k]! - intactNormals[v * 3 + k]!), `vertex ${v} component ${k}`).toBeLessThan(1e-6);
    }
    expect(still > 500 && still < crushed.body.geometry.getAttribute("normal").count - 500, `${still} vertices stayed in place`).toBeTruthy();
  });

  // A wheel that moves re-lifts the skin over it on frames no skin is written (the tyre hold), and the lifted shells are drawn round again.
  // Rounding the already rounded normals moved them by 0.70 on the first such frame and 1.12 by the fourth; from raw normals they come back
  // within 0.001 of the written frame's each time the wheel is back where it was (the hold's local and the whole recompute differ that much).
  it("when a front wheel bobs 4 mm up and back down twice with no skin written, then with the wheel back in place the body is drawn with the written frame's normals, within 0.005", () => {
    const normals = crushed.body.geometry.getAttribute("normal").array;
    const drawn = Float32Array.from(normals);
    const wheel = crushed.wheels[0]!;
    let worst = 0;
    let lifted = 0;
    for (let k = 0; k < 4; k++) {
      crushed.deform.skinnedThisFrame = false;
      wheel.position.y += k % 2 === 0 ? 0.004 : -0.004;
      crushed.group.updateMatrixWorld(true);
      crushed.updateSkin();
      let gap = 0;
      for (let i = 0; i < drawn.length; i++) gap = Math.max(gap, Math.abs(normals[i]! - drawn[i]!));
      if (k % 2 === 0) lifted = Math.max(lifted, gap);
      else worst = Math.max(worst, gap);
    }
    expect(lifted, "the control: the raised wheel's hold redrew normals").toBeGreaterThan(0.01);
    expect(worst, "the most a drawn normal's component is off with the wheel back in place").toBeLessThan(0.005);
  });

  it("when the crashed car is reset, then it is drawn with the intact car's normals again", () => {
    crushed.resetVisual();
    expect(largestGap(shellsOf(crushed).map(normalsOf), shellsOf(intact).map(normalsOf))).toBe(0);
  });
});

describe(`given a sedan crushed by a ${GENTLE_KPH} km/h wall hit and drawn round, its front wheel then riding up and down with no skin written`, () => {
  const RIDE_M = [0.004, 0.003, -0.005, 0.002] as const;
  /** A frame in which the front left wheel has moved up by `rise` m and the crash writes no skin. */
  function rideFrame(car: DeformableCar, rise: number): void {
    car.deform.skinnedThisFrame = false;
    car.wheels[0]!.position.y += rise;
    car.group.updateMatrixWorld(true);
    car.updateSkin();
  }
  function gentlyCrushed(strength: number): DeformableCar {
    const car = intactCar("sedan", strength);
    CONTOUR_SMOOTHING.value = strength;
    car.deform.setMode("shape");
    runWall(GENTLE_KPH, 1, "front", { car });
    car.flushDeferredSkin();
    car.updateSkin();
    return car;
  }
  afterEach(() => {
    CONTOUR_SMOOTHING.value = 1;
  });

  for (const strength of [DEFAULT_CONTOUR_STRENGTH, 1]) {
    it(`when four such frames are drawn at Car contour ${strength}, then on each the body's normals are those of its whole skin, nothing sunk under a panel, drawn round from its raw normals, to the bit`, () => {
      const car = gentlyCrushed(strength);
      const normals = car.body.geometry.getAttribute("normal") as THREE.BufferAttribute;
      const drawnFrames: number[] = [];
      for (const [frame, rise] of RIDE_M.entries()) {
        const versionBefore = normals.version;
        rideFrame(car, rise);
        if (normals.version !== versionBefore) drawnFrames.push(frame);
        // What a panel hides is sunk with the dent's own normals kept: the skin beside it in view is shaded as the dent, not as the sinking.
        car["sink"].raise();
        const whole = car.body.geometry.clone();
        car["sink"].lay(false);
        computeNormalsFast(whole);
        smoothNormals(whole, car.deform.restSkin, strength, car["drawnRest"]("body"));
        expect(firstMismatch(normals.array, whole.getAttribute("normal").array), `frame ${frame}`).toBeUndefined();
      }
      expect(drawnFrames, "the control: every frame's hold redrew normals").toEqual([0, 1, 2, 3]);
    });
  }

  for (const strength of [DEFAULT_CONTOUR_STRENGTH, 1]) {
    it(`when the first such frame has been drawn at Car contour ${strength} (relax passes: ${passesFor(strength)}), then the next ones leave the normals at the far end of the body alone`, () => {
      const car = gentlyCrushed(strength);
      rideFrame(car, RIDE_M[0]);
      const position = car.body.geometry.getAttribute("position");
      const normals = car.body.geometry.getAttribute("normal").array;
      let rearmost = 0;
      for (let v = 1; v < position.count; v++) if (position.getZ(v) < position.getZ(rearmost)) rearmost = v;
      expect(car.wheels[0]!.position.z, "the control: the wheel that rides is a front one").toBeGreaterThan(0);
      const MARK = 9;
      normals[rearmost * 3] = MARK;
      const before = Float32Array.from(normals);
      rideFrame(car, RIDE_M[1]);
      expect(firstMismatch(normals, before), "the control: normals round the wheel were redrawn").toBeDefined();
      expect(normals[rearmost * 3], "the rearmost point's normal, marked").toBe(MARK);
    });
  }

  it("when a blend between two frames is shown and put back after each such frame, then the next one still leaves the normals at the far end of the body alone, and another writer's has the whole body drawn round", () => {
    const car = gentlyCrushed(DEFAULT_CONTOUR_STRENGTH);
    const blend = new PoseBlend();
    const attr = car.body.geometry.getAttribute("normal");
    if (!(attr instanceof THREE.BufferAttribute)) throw new Error("the body's normals are interleaved");
    /** One step, one such frame, and its picture between the two writes. */
    const drawnFrame = (rise: number): void => {
      blend.begin([car]);
      blend.end([car]);
      rideFrame(car, rise);
      const written = attr.version;
      blend.present([car], 0.5);
      expect(attr.version, "the control: a blend is on show").toBeGreaterThan(written);
      blend.restore();
    };
    drawnFrame(RIDE_M[0]);
    const position = car.body.geometry.getAttribute("position");
    let rearmost = 0;
    for (let v = 1; v < position.count; v++) if (position.getZ(v) < position.getZ(rearmost)) rearmost = v;
    const MARK = 9;
    attr.array[rearmost * 3] = MARK;
    const before = Float32Array.from(attr.array);
    drawnFrame(RIDE_M[1]);
    expect(firstMismatch(attr.array, before), "the control: normals round the wheel were redrawn").toBeDefined();
    expect(attr.array[rearmost * 3], "the rearmost point's normal, marked").toBe(MARK);
    attr.needsUpdate = true;
    drawnFrame(RIDE_M[2]);
    expect(attr.array[rearmost * 3], "the rearmost point's normal after another writer").toBeLessThanOrEqual(1);
  });
});

describe("given a skin with its border at rest and its interior moved, and rest normals to give", () => {
  it("when the normals are smoothed, then the vertices at rest take the rest normals to the bit and the moved ones are relaxed toward them", () => {
    const { geometry, positions, interior } = flatPatch(6, 3, [SIDEWAYS]);
    const restNormals = new Float32Array(Array.from({ length: 18 }, () => UP).flat());
    smoothNormals(geometry, positions.map((value, i) => (interior.includes(Math.floor(i / 3)) ? value + 1 : value)), 1, restNormals);
    const after = geometry.getAttribute("normal").array;
    const [first, second] = [interior[0]!, interior[1]!];
    expect(largestGap([after.slice(0, 3)], [UP]), "vertex 0 stayed: its rest normal").toBe(0);
    expect(after[first * 3]! < SIDEWAYS[0] && after[first * 3 + 2]! > SIDEWAYS[2], "an interior vertex moved: relaxed toward the rest normals around it").toBeTruthy();
    expect(after[second * 3]!, "and so did the next").toBeLessThan(SIDEWAYS[0]);
  });
});

describe("given a patch whose border is an open edge and noisy normals everywhere", () => {
  it("when every vertex has moved and the normals are smoothed, then the interior is pulled together and the border vertices keep their own normals to the bit", () => {
    const noisy = [[0, 0, 1], [0.2, 0, 0.98], [0, 0.2, 0.98], [-0.2, 0, 0.98], [0, -0.2, 0.98]];
    const { geometry, positions, interior } = flatPatch(5, 5, noisy);
    const before = geometry.getAttribute("normal").array.slice();
    smoothNormals(geometry, positions.map((value) => value + 1), 1);
    const after = geometry.getAttribute("normal").array;
    const border = Array.from({ length: 25 }, (_, v) => v).filter((v) => !interior.includes(v));
    expect(largestGap(border.map((v) => after.slice(v * 3, v * 3 + 3)), border.map((v) => before.slice(v * 3, v * 3 + 3))), `${border.length} border vertices untouched`).toBe(0);
    const spread = (a: ArrayLike<number>) => Math.max(...interior.map((v) => Math.hypot(a[v * 3]!, a[v * 3 + 1]!)));
    expect(spread(after), `the interior's tilt fell from ${spread(before).toFixed(3)} to ${spread(after).toFixed(3)}`).toBeLessThan(spread(before) * 0.7);
  });
});

/** The vertices of an indexed mesh on an edge only one face has, places within 0.1 mm taken as one (a crease copy beside its twin is no open edge): read independently of the pass. */
function openEdgeVertices(geometry: THREE.BufferGeometry): number[] {
  const pos = geometry.getAttribute("position").array;
  const index = geometry.index!.array;
  const place = (v: number) => [0, 1, 2].map((k) => Math.round(pos[v * 3 + k]! * 1e4)).join(",");
  const faces = new Map<string, number>();
  const edge = (a: number, b: number) => [place(a), place(b)].sort().join("|");
  const sides: [number, number][] = [];
  for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k++) sides.push([index[t + k]!, index[t + ((k + 1) % 3)]!]);
  for (const [a, b] of sides) faces.set(edge(a, b), (faces.get(edge(a, b)) ?? 0) + 1);
  const open = new Set<number>();
  for (const [a, b] of sides) if (faces.get(edge(a, b)) === 1) open.add(a).add(b);
  return [...open];
}

const SHELL_PRODUCTS: readonly StyleProduct[] = ["body", "hood", "trunkLid", "doorLeft", "doorRight"];

describe("given each style's body, bonnet, boot lid and door skins baked at the most Car contour", () => {
  const twice = 2;
  for (const id of CAR_STYLE_IDS) {
    it(`when the ${id}'s vertices on an open edge (the door and arch cuts, a window opening's lip) are read, then their baked normals are the built ones to the bit and others' are not`, () => {
      let opened = 0;
      let rounded = 0;
      for (const product of SHELL_PRODUCTS) {
        const built = freshGeometry(CAR_STYLES[id], product);
        const baked = bakeRestNormals(built, twice)!;
        const builtNormals = built.getAttribute("normal").array as Float32Array;
        const open = new Set(openEdgeVertices(built));
        for (let v = 0; v < builtNormals.length / 3; v++) {
          const gap = largestGap([baked.subarray(v * 3, v * 3 + 3)], [builtNormals.subarray(v * 3, v * 3 + 3)]);
          if (open.has(v)) expect(gap, `${product} vertex ${v} on an open edge moved ${gap}`).toBe(0);
          else if (gap > 1e-3) rounded++;
        }
        opened += open.size;
      }
      expect(opened > 0 && rounded > 500, `${opened} open-edge vertices held and ${rounded} others rounded`).toBeTruthy();
    });
  }
});

describe("given a style whose door is replaced by a taller one after its first car", () => {
  it("when a second car's shells are baked, then every shell's baked normals are those of its own geometry, never the first car's", () => {
    const style = { ...CAR_STYLES.sedan };
    const first = restNormalsOf(style, "doorLeft", 1)!.slice();
    style.door = { ...style.door, halfHeight: style.door.halfHeight + 0.05 };
    for (const product of SHELL_PRODUCTS) {
      const own = ownGeometry(style, product);
      const baked = restNormalsOf(style, product, 1)!;
      expect(baked.length, `${product}: one baked normal for each vertex of its own geometry`).toBe(own.getAttribute("normal").array.length);
      expect(largestGap([baked], [bakeRestNormals(freshGeometry(style, product), 1)!]), `${product}: baked from its own geometry`).toBe(0);
    }
    const second = restNormalsOf(style, "doorLeft", 1)!;
    expect(second.length !== first.length || largestGap([second], [first]) > 1e-3, "the control: the taller door has other normals").toBeTruthy();
  });

  it("when a car is built of it, then its door skin is drawn with its own baked normals", () => {
    SMOOTHING_TIER.value = 1;
    CONTOUR_SMOOTHING.value = 1;
    const original = CAR_STYLES.sedan.door;
    try {
      new DeformableCar(paint(), new THREE.Scene(), null, "sedan");
      CAR_STYLES.sedan.door = { ...original, halfHeight: original.halfHeight + 0.05 };
      const car = new DeformableCar(paint(), new THREE.Scene(), null, "sedan");
      const expected = bakeRestNormals(freshGeometry(CAR_STYLES.sedan, "doorLeft"), 1)!;
      expect(largestGap([car["doorMeshL"].geometry.getAttribute("normal").array], [expected])).toBe(0);
    } finally {
      CAR_STYLES.sedan.door = original;
    }
  });
});

/** The most a door skin's rest normal may turn (degrees) at the default strength; strength 1 turns door skins 27, the owner's "dips between doors". */
const DEFAULT_DOOR_TURN_MAX = 20;

describe("given each style's door skins baked at the default Car contour", () => {
  it("when the default is read, then it is a quarter: one relax pass, where strength 1 runs three", () => {
    // Re-pin: was 1 (3 passes). At 1 the door skins' rest normals turned up to 27 degrees and the lower door edge and the pickup's bed rail read as dips (owner, 2026-11-01); 0.25 turns them 14-18.
    expect(DEFAULT_CONTOUR_STRENGTH).toBe(0.25);
    expect(passesFor(DEFAULT_CONTOUR_STRENGTH)).toBe(1);
    expect(passesFor(1)).toBe(3);
  });

  for (const id of CAR_STYLE_IDS) {
    it(`when the ${id}'s door skins' rest normals are read against the built ones, then none turned more than ${DEFAULT_DOOR_TURN_MAX} degrees`, () => {
      let turned = 0;
      for (const product of ["doorLeft", "doorRight"] as const) {
        const built = freshGeometry(CAR_STYLES[id], product);
        const baked = bakeRestNormals(built, DEFAULT_CONTOUR_STRENGTH)!;
        const was = built.getAttribute("normal").array as Float32Array;
        for (let v = 0; v < was.length; v += 3) {
          const dot = was[v]! * baked[v]! + was[v + 1]! * baked[v + 1]! + was[v + 2]! * baked[v + 2]!;
          turned = Math.max(turned, (Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI);
        }
      }
      expect(turned, `${id}: a door normal turned ${turned.toFixed(1)} degrees`).toBeLessThanOrEqual(DEFAULT_DOOR_TURN_MAX);
    });
  }
});
