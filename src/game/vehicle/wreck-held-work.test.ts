import { createHash } from "node:crypto";
import * as THREE from "three";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { runWall } from "../contact/crash-scenarios.test-util.ts";
import { epicenterValues, loadEpicenter } from "../deform/epicenter.ts";
import { EPICENTER_AT_LOAD } from "../deform/epicenter.test-util.ts";
import { newWorld, stepWorld } from "../engine/world-step.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { QUIET_HZ } from "../kernel/constants.ts";
import { PoseBlend } from "../present/pose-blend.ts";
import { applyDrive, type DriveInput } from "./car-drive.ts";
import type { DeformableCar } from "./car.ts";
import { buildCar } from "./drawn-body.test-util.ts";
import { SMOOTHING_TIER } from "./normal-smooth.ts";

const STEP_S = 1 / QUIET_HZ;
const GAS: DriveInput = { throttle: 0.3, steer: 0.2, brake: 0, ebrake: false, boost: false };
/** Every frame is drawn this far through its last step. */
const ALPHA = 0.5;
const LEFT = -1;
const REAR = 1;
/** The boot lid's and the front bumper's place among the panels the skin is sunk under. */
const LID = 1;
const NOSE = 4;

/** The frames of one life of the car: driven on with nothing striking it from `QUIET_FROM` to `DOOR_AT`, then a door swung open, its tail struck, thrown over on its roof, put back whole, struck again. */
const QUIET_FROM = 60;
const DOOR_AT = 120;
const TAIL_AT = 150;
const THROWN_AT = 230;
const WHOLE_AT = 330;
const NOSE_AT = 345;
const FRAMES = 420;
/** The front wheels stand this far (m) up in their arches and work by `WORK_M` about it, so the hold lifts the fender again on most frames. */
const UP_M = 0.08;
const WORK_M = 0.03;
const STRIKE_MPS = 9;
/** Of every 20 frames the camera does not see the car on these: its parts and its hold wait, and are settled on the frame it is seen again. Its tail is struck out of view. */
const awayOn = (f: number): boolean => f % 20 >= 8 && f % 20 < 14;

const saved = { epicenter: epicenterValues(), tier: SMOOTHING_TIER.value };
afterEach(() => {
  loadEpicenter(saved.epicenter);
  SMOOTHING_TIER.value = saved.tier;
});

/** What was done from one frame up to another. */
interface Work {
  relifts: number;
  rearLays: number;
  hingeReads: number;
  paneReads: number;
  lidDepths: number;
  noseDepths: number;
}

interface Film {
  states: string[];
  pictures: string[];
  quiet: Work;
  struck: Work;
  frozen: boolean;
}

const digestOf = (blocks: readonly THREE.TypedArray[]): string => blocks.reduce((hash, block) => hash.update(block), createHash("sha256")).digest("hex").slice(0, 16);

function stateOf(car: DeformableCar): string {
  const { position, quaternion } = car.group;
  const parts = car["parts"].flatMap((p) => [p.hingeT, p.fatigue, p.folding ? 1 : 0, p.detached ? 1 : 0, p.swing?.theta ?? 0]);
  const masses = car.deform.masses.flatMap((m) => [...m.local.toArray(), ...m.world.toArray(), ...m.vel.toArray()]);
  const lamps = car.lamps.map((lamp) => (lamp.intact ? 1 : 0));
  return digestOf([Float64Array.from([...position.toArray(), ...quaternion.toArray(), ...car.velocity.toArray(), ...car.angular.toArray(), ...parts, ...masses, ...lamps, car.glassBits()])]);
}

function pictureOf(car: DeformableCar): string {
  car.group.updateMatrixWorld(true);
  const skins = car.skinGeometries().flatMap((geometry) => [geometry.getAttribute("position").array, geometry.getAttribute("normal").array]);
  const stands = [...car.partObjects(), ...car.partSeats, ...car.lamps.map((lamp) => lamp.seat)].flatMap((o) => o.matrixWorld.elements);
  return digestOf([...skins, Float64Array.from(stands)]);
}

/** Has the covers, the hinges, the panes, the sinking and the rounding find their answers afresh when next asked, as if none had been kept. */
function forget(car: DeformableCar): void {
  for (const reads of car["coverReads"]) reads[0] = NaN;
  car["hingesRested"] = false;
  car["glassReadAt"] = -1;
  for (const depths of car["sink"]["depths"]) depths.mesh = -1;
  for (const tyres of [car["bodyTyres"], car["hoodTyres"]]) if (tyres) tyres["round"]["version"] = -1;
}

/** `car`'s end that `way` (its own frame) faces is struck. */
function strike(car: DeformableCar, way: 1 | -1): void {
  const inward = car.forward.clone().multiplyScalar(-way);
  car.applyImpact(car.group.position.clone().addScaledVector(inward, -2.05), inward, STRIKE_MPS, STRIKE_MPS);
}

/** Counts, from here on, the readings of how deep panel `LID` and panel `NOSE` sink the skin under them. */
function countDepths(car: DeformableCar): { lid: number; nose: number } {
  const counts = { lid: 0, nose: 0 };
  const sink = car["sink"];
  const { rows: panels } = sink["ties"];
  const read = sink["readDepths"].bind(sink);
  sink["readDepths"] = (rows, at, skin, deep) => {
    if (rows === panels[LID]) counts.lid++;
    if (rows === panels[NOSE]) counts.nose++;
    read(rows, at, skin, deep);
  };
  return counts;
}

/** The writes of the rear cover's mesh so far. */
function rearLaysOf(car: DeformableCar): number {
  const position = car["bumperMeshes"][REAR]!.geometry.getAttribute("position");
  if (!(position instanceof THREE.BufferAttribute)) throw new Error("the rear cover's positions are interleaved");
  return position.version;
}

/** The frame's last look at the car, as `flushVisibleSkins` has it: what waited while it was out of view is settled. */
function settle(car: DeformableCar, away: boolean): void {
  car.setHoldDeferred(away, away);
  car.settleHold();
  car.settleParts();
}

/** Films the car's life; `afresh`: with nothing kept from one asking to the next. */
function film(afresh: boolean): Film {
  loadEpicenter(EPICENTER_AT_LOAD);
  SMOOTHING_TIER.value = 1;
  const car = buildCar("police", "sedan");
  runWall(20, 0.4, "front", { car });
  const cars = [car];
  const world = newWorld(cars);
  const blend = new PoseBlend();
  const hinges = vi.spyOn(car.deform, "partCompression");
  const panes = vi.spyOn(car.deform, "shatterDistortion");
  const depths = countDepths(car);
  const done = (): Work => ({ relifts: car.skinSerial - car.deform.skinWrites, rearLays: rearLaysOf(car), hingeReads: hinges.mock.calls.length, paneReads: panes.mock.calls.length, lidDepths: depths.lid, noseDepths: depths.nose });
  const between = (a: Work, b: Work): Work => ({ relifts: b.relifts - a.relifts, rearLays: b.rearLays - a.rearLays, hingeReads: b.hingeReads - a.hingeReads, paneReads: b.paneReads - a.paneReads, lidDepths: b.lidDepths - a.lidDepths, noseDepths: b.noseDepths - a.noseDepths });
  const [states, pictures]: [string[], string[]] = [[], []];
  const at: Work[] = [];
  let frozen = false;
  for (let f = 0; f < FRAMES; f++) {
    at.push(done());
    if (f === DOOR_AT) {
      frozen = car.deform.frozen;
      car.setDoorOpen(LEFT, 0.8);
    }
    if (f === TAIL_AT) strike(car, -1);
    if (f === THROWN_AT) {
      car.velocity.y += 4;
      car.angular.z += 5;
    }
    if (f === WHOLE_AT) car.spawnFacing(0, 0, 0, 0);
    if (f === NOSE_AT) strike(car, 1);
    for (let s = f % 3 === 0 ? 2 : 1; s > 0; s--) {
      if (afresh) forget(car);
      blend.begin(cars);
      applyDrive(car, GAS, STEP_S);
      stepWorld(world, STEP_S);
      car.stepBreakage(STEP_S);
      blend.end(cars);
    }
    if (car.crashed) for (const wheel of [0, 1]) car.wheels[wheel]!.position.y += UP_M + WORK_M * Math.sin(f / 4);
    if (afresh) forget(car);
    car.setHoldDeferred(awayOn(f - 1), awayOn(f - 1));
    car.updateSkin();
    states.push(stateOf(car));
    blend.present(cars, ALPHA);
    if (afresh) forget(car);
    settle(car, awayOn(f));
    pictures.push(pictureOf(car));
    blend.restore();
  }
  SMOOTHING_TIER.value = saved.tier;
  return { states, pictures, quiet: between(at[QUIET_FROM]!, at[DOOR_AT]!), struck: between(at[TAIL_AT]!, at[THROWN_AT]!), frozen };
}

describe("given a police car with a struck corner that drives on in and out of view, its front wheels working in their arches, and is then opened, struck, thrown over, put back whole and struck again", () => {
  let kept: Film;
  let afresh: Film;
  beforeAll(() => {
    kept = film(false);
    afresh = film(true);
  });

  it("when everything it keeps is found afresh each time instead, then it stands the same after every frame, to the bit", () => {
    expect(new Set(kept.states).size, "the control: it moves on every frame").toBeGreaterThan(FRAMES / 2);
    expect(firstMismatch(kept.states, afresh.states), "the first frame that differs").toBeUndefined();
  });

  it("when everything it keeps is found afresh each time instead, then every frame draws the same picture between two writes, to the bit", () => {
    expect(firstMismatch(kept.pictures, afresh.pictures), "the first frame that differs").toBeUndefined();
  });

  it("when nothing strikes it for a second while the hold lifts its fender again and again, then its rear cover is not laid, no hinge asks its crush, no pane its frame and the boot lid's skin is not read, and the nose's is", () => {
    expect(kept.frozen, "the control: its masses are frozen").toBe(true);
    expect(kept.quiet.relifts, "the control: how often the skin was lifted again").toBeGreaterThan((DOOR_AT - QUIET_FROM) / 3);
    expect(afresh.quiet.rearLays, "the control: laid afresh, the rear cover is written").toBeGreaterThan(0);
    expect(afresh.quiet.lidDepths, "the control: found afresh, the skin under the lid is read").toBeGreaterThan(0);
    expect(kept.quiet.rearLays, "writes of the rear cover").toBe(0);
    expect(kept.quiet.hingeReads, "crush asked by the hinges").toBe(0);
    expect(kept.quiet.paneReads, "frames asked by the panes").toBe(0);
    expect(kept.quiet.lidDepths, "readings of the skin under the boot lid").toBe(0);
    expect(kept.quiet.noseDepths, "readings of the skin under the front bumper, beside the arches").toBeGreaterThan(0);
  });

  it("when its tail is struck, then the rear cover is laid again, the hinges and panes ask again and the skin under the lid is read again", () => {
    expect(kept.struck.rearLays, "writes of the rear cover").toBeGreaterThan(0);
    expect(kept.struck.hingeReads, "crush asked by the hinges").toBeGreaterThan(0);
    expect(kept.struck.paneReads, "frames asked by the panes").toBeGreaterThan(0);
    expect(kept.struck.lidDepths, "readings of the skin under the boot lid").toBeGreaterThan(0);
  });
});

/** Of `SEEN_LATER_FRAMES` frames, one step each: the skin is written again as it stood on the first of the two the camera does not see the car on, and its tail is struck two after it is seen again. */
const SEEN_LATER_FRAMES = 7;
const OWED_AT = 1;
const SEEN_AT = 3;
const STRUCK_AT = 5;

/** The pictures of a dented car standing still, seen again after its skin was written out of view; `afresh`: with nothing kept from one asking to the next. */
function seenLater(afresh: boolean): string[] {
  const car = buildCar("sedan", "sedan");
  runWall(20, 0.4, "front", { car });
  car.updateSkin();
  const cars = [car];
  const world = newWorld(cars);
  const blend = new PoseBlend();
  const pictures: string[] = [];
  for (let f = 0; f < SEEN_LATER_FRAMES; f++) {
    const away = f >= OWED_AT && f < SEEN_AT;
    if (f === OWED_AT) car.deform.skinOwed = true;
    if (f === STRUCK_AT) strike(car, -1);
    blend.begin(cars);
    if (f >= STRUCK_AT) stepWorld(world, STEP_S);
    blend.end(cars);
    if (afresh) forget(car);
    car.setHoldDeferred(away, away);
    car.updateSkin();
    blend.present(cars, ALPHA);
    if (afresh) forget(car);
    settle(car, away);
    pictures.push(pictureOf(car));
    blend.restore();
  }
  return pictures;
}

describe("given a dented car standing still whose skin is written again as it stood while no camera sees it", () => {
  it("when it is seen again and then struck, then every frame draws the picture of one that kept nothing, to the bit", () => {
    const kept = seenLater(false);
    expect(kept[STRUCK_AT], "the control: the strike shows").not.toBe(kept[STRUCK_AT - 1]);
    expect(firstMismatch(kept, seenLater(true)), "the first frame that differs").toBeUndefined();
  });
});

describe("given a dented car standing still", () => {
  it("when the boot lid's mesh alone is written, as a dent of its own cage does, then the skin under the lid is read again and the skin under the front bumper is not", () => {
    const car = buildCar("sedan", "sedan");
    runWall(20, 0.4, "front", { car });
    car.updateSkin();
    const depths = countDepths(car);
    car.deform.skinWrites++;
    car.updateSkin();
    expect(depths, "the control: a skin written again as it stood has neither read").toEqual({ lid: 0, nose: 0 });
    const lid = car["sink"]["panels"][LID]!.mesh.geometry.getAttribute("position");
    if (!(lid instanceof THREE.BufferAttribute)) throw new Error("the boot lid's positions are interleaved");
    lid.needsUpdate = true;
    car.deform.skinWrites++;
    car.updateSkin();
    expect(depths, "readings after the lid's write").toEqual({ lid: 1, nose: 0 });
  });
});

describe("given a dented car whose bumper covers are laid a second time", () => {
  it("when their boxes are read, then they are the ones three finds round the same points, to the bit", () => {
    const car = buildCar("sedan", "sedan");
    runWall(20, 0.4, "front", { car });
    car.updateSkin();
    const covers = car["bumperMeshes"].map((mesh) => mesh.geometry);
    for (const cover of covers) {
      cover.computeBoundingBox();
      cover.boundingBox!.max.setScalar(9);
    }
    for (const wheel of [0, 1]) car.wheels[wheel]!.position.y += UP_M;
    forget(car);
    car.deform.skinOwed = true;
    car.updateSkin();
    for (const cover of covers) {
      const { min, max } = new THREE.Box3().setFromBufferAttribute(new THREE.BufferAttribute(cover.getAttribute("position").array, 3));
      expect(firstMismatch([...cover.boundingBox!.min.toArray(), ...cover.boundingBox!.max.toArray()], [...min.toArray(), ...max.toArray()]), "box corners").toBeUndefined();
    }
  });
});
