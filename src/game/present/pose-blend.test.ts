import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { PARKED, runWall } from "../contact/crash-scenarios.test-util.ts";
import { newWorld, stepWorld, type World } from "../engine/world-step.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { QUIET_HZ } from "../kernel/constants.ts";
import { applyDrive } from "../vehicle/car-drive.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { buildCar } from "../vehicle/drawn-body.test-util.ts";
import { carInFitState } from "../vehicle/fit-states.test-util.ts";
import { CRASH_BAR_HALF } from "../vehicle/interior-geometry.ts";
import { STYLE_CLASS } from "../vehicle/vehicle-classes.ts";
import { PoseBlend } from "./pose-blend.ts";

const STEP_S = 1 / QUIET_HZ;
/** Every frame is drawn this far through its step. */
const ALPHA = 0.5;
/** A wreck on its brake is asleep within this many steps. */
const ASLEEP_WITHIN = 10 * QUIET_HZ;
/** Frames after a skin's write in which the blend still draws it, and the frames counted after them. */
const DRAWN_OUT = 5;
const COUNTED = 60;
/** The second hit: how hard (m/s), and how many frames of its crush are drawn before the one read. */
const HIT_MPS = 3;
const CRUSH_FRAMES = 4;

interface Stage {
  car: DeformableCar;
  world: World;
  blend: PoseBlend;
}

/** One frame as the engine draws it: a step, the skins, the blend on show (`whileShown` runs then), the sim's own back. `written` runs once the skins are. */
function frame({ car, world, blend }: Stage, whileShown?: () => void, written?: () => void): void {
  const cars = [car];
  blend.begin(cars);
  applyDrive(car, PARKED, STEP_S);
  stepWorld(world, STEP_S);
  car.stepBreakage(STEP_S);
  blend.end(cars);
  car.updateSkin();
  written?.();
  blend.present(cars, ALPHA);
  whileShown?.();
  blend.restore();
}

/** A police car whose nose took a light hit on one side, drawn on its brake until it slept. */
function dentedAtRest(): Stage {
  const car = buildCar("police", "sedan");
  runWall(10, 0.4, "front", { car });
  const stage = { car, world: newWorld([car]), blend: new PoseBlend() };
  for (let f = 0; f < ASLEEP_WITHIN && !car.asleep; f++) frame(stage);
  expect(car.asleep && car.crashed, "the control: the dented car came to rest").toBe(true);
  return stage;
}

/** The same car struck on the nose again while no camera sees it: its skin is written on each frame, its parts wait. */
function crushedUnseen(): Stage {
  const stage = dentedAtRest();
  const { car } = stage;
  car.setPartsUnseen(true);
  car.applyImpact(car.group.position.clone().addScaledVector(car.forward, 2.05), car.forward.clone().negate(), HIT_MPS, HIT_MPS);
  for (let f = 0; f < CRUSH_FRAMES; f++) frame(stage);
  return stage;
}

const bodyOf = (car: DeformableCar): Float32Array => car.body.geometry.getAttribute("position").array as Float32Array;

/** The body's skin as written, nothing of it sunk under a panel; the mesh is left as it was. */
function ownSkin(car: DeformableCar): Float32Array {
  car["raiseSkin"]();
  const own = Float32Array.from(bodyOf(car));
  car["finishSkin"]();
  return own;
}

/** How many times the positions and normals of `meshes` have been sent to the graphics card. */
function uploads(meshes: readonly THREE.BufferGeometry[]): number {
  return meshes.reduce((sum, g) => sum + (g.getAttribute("position") as THREE.BufferAttribute).version + (g.getAttribute("normal") as THREE.BufferAttribute).version, 0);
}

describe("given a dented car at rest, drawn half way through each step", () => {
  it(`when its skin is written once more, then ${DRAWN_OUT} frames later its body, covers and lids are neither written nor sent for ${COUNTED} frames`, () => {
    const stage = dentedAtRest();
    const { car } = stage;
    const covers = car["bumperMeshes"].map((mesh) => mesh.geometry);
    const before = uploads([car.body.geometry]);
    car.deform.skinOwed = true;
    for (let f = 0; f < DRAWN_OUT; f++) frame(stage);
    expect(uploads([car.body.geometry]), "the control: the skin was written").toBeGreaterThan(before);
    expect(car["sink"]["count"], "the control: places sunk under its panels").toBeGreaterThan(0);
    expect(car["coverRides"][0]!.lamps, "the control: its front cover carries lamps").not.toBeNull();
    const [body, cover, all] = [uploads([car.body.geometry]), uploads(covers), uploads(car.skinGeometries())];
    for (let f = 0; f < COUNTED; f++) frame(stage);
    expect(uploads([car.body.geometry]) - body, "writes of its body at rest").toBe(0);
    expect(uploads(covers) - cover, "writes of its covers at rest").toBe(0);
    expect(uploads(car.skinGeometries()) - all, "writes of any of its skins at rest").toBe(0);
  });
});

describe("given a car being crushed whose parts wait while no camera sees it", () => {
  it("when it comes into view and its parts are posed while the blend is on show, then its body is left as it was written, to the bit", () => {
    const stage = crushedUnseen();
    const { car } = stage;
    let own: Float32Array = new Float32Array(0);
    let blended: number | null = null;
    frame(stage, () => {
      const shown = bodyOf(car);
      blended = own.reduce((most, v, i) => Math.max(most, Math.abs(v - shown[i]!)), 0);
      expect(car.partsOwed, "the control: poses are owed").toBe(true);
      car.setPartsUnseen(false);
      car.settleParts();
    }, () => {
      own = ownSkin(car);
    });
    expect(blended, "the control: how far the blend draws the body off its written skin (m)").toBeGreaterThan(0);
    expect(firstMismatch(ownSkin(car), own), "the body against its written skin").toBeUndefined();
  });
});

describe("given a police car being crushed off camera with its siren lit", () => {
  it("when the siren's light is placed while the blend is on show and the hood is opened after, then the skin that was sunk under it is as it was written, to the bit", () => {
    const stage = crushedUnseen();
    const { car } = stage;
    car.setSirens(true);
    car.flashSirens(0);
    let own: Float32Array = new Float32Array(0);
    let under: number[] = [];
    frame(stage, () => {
      expect(car.partsOwed, "the control: poses are owed").toBe(true);
      expect(car.lampWorld(car.lampCount - 2, new THREE.Vector3(), new THREE.Vector3()), "the control: the siren is lit").toBe("red");
      expect(car.partsOwed, "the control: the siren had them posed").toBe(false);
    }, () => {
      own = ownSkin(car);
      under = underHoodAlone(car).filter((at) => [0, 1, 2].some((k) => bodyOf(car)[at + k] !== own[at + k]));
    });
    expect(under.length, "the control: places sunk under the hood alone").toBeGreaterThan(0);
    openHood(car);
    const wrong = under.flatMap((at) => [at, at + 1, at + 2]).filter((at) => bodyOf(car)[at] !== own[at]);
    expect(wrong, "skin numbers under the open hood that are not as written").toHaveLength(0);
  });
});

/** How hard (m/s) a car's nose is hit (50 km/h), and how many frames of that crush are drawn. */
const NOSE_HIT_MPS = 50 / 3.6;
const NOSE_FRAMES = 12;
/** The most (m) a part drawn right is off, and the least the nose must travel between two writes: half of that, by which a part drawn at the wrong one is off, is 20 times as much. */
const SAME_PLACE_M = 1e-5;
const NOSE_TRAVEL_M = 2 * 20 * SAME_PLACE_M;

/** One write of a pose on the nose (the front bumper's place before it hangs, or the crash bar's), and the frame it came on. */
interface NoseWrite {
  frame: number;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
}

function noseWrite(car: DeformableCar, frame: number): NoseWrite {
  const write = { frame, position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), scale: new THREE.Vector3() };
  car["coverPoses"][0].decompose(write.position, write.quaternion, write.scale);
  // Its grille stands out as far as the bumper went back, at most so far.
  write.position.z += Math.min(car.style.grille!.dentedOut!, Math.max(0, car["bumperParts"][0].restPos.z - write.position.z));
  return write;
}

/** The pose (car frame) `t` of the way from write `a` to write `b`. */
const between = (a: NoseWrite, b: NoseWrite, t: number): THREE.Matrix4 =>
  new THREE.Matrix4().compose(a.position.clone().lerp(b.position, t), a.quaternion.clone().slerp(b.quaternion, t), a.scale.clone().lerp(b.scale, t));

/** How far (m) `car`'s grille is drawn from where it stands `t` of the way from write `a` to write `b`. */
function grilleOff(car: DeformableCar, a: NoseWrite, b: NoseWrite, t: number): number {
  const grille = car["fittingOf"](0);
  car.group.updateMatrixWorld(true);
  const at = new THREE.Vector3().setFromMatrixPosition(between(a, b, t).premultiply(car["bumperParts"][0].object.parent!.matrixWorld).multiply(grille.matrix));
  return at.distanceTo(new THREE.Vector3().setFromMatrixPosition(grille.matrixWorld));
}

/** The same of its front crash bar, at the end of it that is further off. */
function barOff(car: DeformableCar, a: NoseWrite, b: NoseWrite, t: number): number {
  car.group.updateMatrixWorld(true);
  const stands = between(a, b, t).premultiply(car.group.matrixWorld);
  const drawn = car["cabin"].bars[0]!.matrixWorld;
  return Math.max(...[-1, 1].map((side) => {
    const end = new THREE.Vector3(side * CRASH_BAR_HALF, 0, 0);
    return end.clone().applyMatrix4(stands).distanceTo(end.applyMatrix4(drawn));
  }));
}

function barWrite(car: DeformableCar, frame: number): NoseWrite {
  const { position, quaternion, scale } = car["cabin"].bars[0]!;
  return { frame, position: position.clone(), quaternion: quaternion.clone(), scale: scale.clone() };
}

/** `car` drawn once as it stands (a new blend looks at every part then), struck on the nose and drawn half way through each step: every frame `off` of what `write` reads must be nothing, between its last two writes while drawn and at the last after. Returns how far (m) it went between two writes at most. */
function drawCrush(car: DeformableCar, what: string, write: typeof noseWrite, off: typeof grilleOff): number {
  const stage = { car, world: newWorld([car]), blend: new PoseBlend() };
  let [last, now] = [write(car, 0), write(car, 0)];
  let [travel, offDrawn, offAfter] = [0, 0, 0];
  for (let f = 1; f <= NOSE_FRAMES; f++) {
    if (f === 2) car.applyImpact(car.group.position.clone().addScaledVector(car.forward, 2.05), car.forward.clone().negate(), NOSE_HIT_MPS, NOSE_HIT_MPS);
    frame(stage, () => {
      // A frame that wrote nothing draws the last write.
      const t = now.frame === f ? (f - ALPHA - last.frame) / (f - last.frame) : 1;
      offDrawn = Math.max(offDrawn, off(car, last, now, t));
    }, () => {
      const wrote = write(car, f);
      if (wrote.position.equals(now.position) && wrote.quaternion.equals(now.quaternion) && wrote.scale.equals(now.scale)) return;
      [last, now] = [now, wrote];
      travel = Math.max(travel, last.position.distanceTo(now.position));
    });
    offAfter = Math.max(offAfter, off(car, last, now, 1));
  }
  expect(offDrawn, `at its worst, the drawn ${what} off its place between the two writes (m)`).toBeLessThan(SAME_PLACE_M);
  expect(offAfter, `at its worst after a draw, the ${what} off the last write (m)`).toBeLessThan(SAME_PLACE_M);
  return travel;
}

describe("given an undented hatchback whose nose is struck, its grille held on that nose", () => {
  it("when each frame of the crush is drawn half way through its step, from the first dent on, then the grille is drawn as far between the nose's last two places as the bumper is, and after the draw it stands at the last", () => {
    const car = buildCar("hatchback", STYLE_CLASS.hatchback);
    car.spawnFacing(0, 0, 0, 0);
    car.group.updateMatrixWorld(true);
    car.updateSkin();
    const travel = drawCrush(car, "grille", noseWrite, grilleOff);
    expect(car["bumperParts"][0].detached, "the control: the bumper is on the car").toBe(false);
    expect(car["fittingOf"](0)["stand"], "the control: the grille stands on the nose").not.toBeNull();
    expect(travel, "the control: how far the nose went between two writes (m)").toBeGreaterThan(NOSE_TRAVEL_M);
  });
});

describe("given a hatchback whose front bumper hangs after four hits, its crash bar in view", () => {
  it("when its nose is struck again and each frame of that is drawn half way through its step, then the bar is drawn as far between its last two places, and after the draw it stands at the last", () => {
    const car = carInFitState("hatchback", "beaten");
    car.updateSkin();
    const [bar] = car["cabin"].bars;
    expect(bar!.showIf!(), "the control: the bar is in view").toBe(true);
    expect(drawCrush(car, "bar", barWrite, barOff), "the control: how far the bar went between two writes (m)").toBeGreaterThan(NOSE_TRAVEL_M);
  });
});

describe("given a hatchback with every part torn off, its crash bars bare", () => {
  it("when its nose is struck and each frame of that is drawn half way through its step, then the bar is drawn between its last two places though no part is posed", () => {
    const car = carInFitState("hatchback", "torn");
    // The peeled panels too, which that state leaves on.
    for (const part of car["parts"]) car["detachPart"](part, 0, new THREE.Vector3());
    car.updateSkin();
    expect(car["parts"].every((part) => part.detached), "the control: no part is left to pose").toBe(true);
    expect(drawCrush(car, "bar", barWrite, barOff), "the control: how far the bar went between two writes (m)").toBeGreaterThan(NOSE_TRAVEL_M);
  });
});

/** Where in the skin the places are that the hood hides and no other panel does. */
function underHoodAlone(car: DeformableCar): number[] {
  const [hood, ...others] = car["ties"].rows;
  const elsewhere = new Set(others.flatMap((rows) => [...rows.hidden]));
  return [...hood!.hidden].filter((at) => !elsewhere.has(at));
}

/** The hood swung up, and the car drawn with it. */
function openHood(car: DeformableCar): void {
  car.setPartsUnseen(false);
  const hood = car["hoodPart"];
  expect(hood.detached, "the control: the hood is on").toBe(false);
  hood.swing!.theta = 0.6;
  hood.swing!.latched = false;
  car["posePart"](hood);
  car.updateSkin();
}
