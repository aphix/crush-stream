import { createHash } from "node:crypto";
import * as THREE from "three";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { runWall } from "../contact/crash-scenarios.test-util.ts";
import { EPICENTER, epicenterValues, loadEpicenter } from "../deform/epicenter.ts";
import { EPICENTER_AT_LOAD } from "../deform/epicenter.test-util.ts";
import { newWorld, stepWorld } from "../engine/world-step.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { QUIET_HZ } from "../kernel/constants.ts";
import { PoseBlend } from "../present/pose-blend.ts";
import { Ground, setGround } from "../world/ground.ts";
import { applyDrive, type DriveInput } from "./car-drive.ts";
import type { DeformableCar } from "./car.ts";
import { buildCar } from "./drawn-body.test-util.ts";
import { PART_KIND } from "./part-geometry.ts";

const STEP_S = 1 / QUIET_HZ;
const GAS: DriveInput = { throttle: 0.3, steer: 0.2, brake: 0, ebrake: false, boost: false };
/** Every frame is drawn this far through its last step. */
const ALPHA = 0.5;
const LEFT = -1;
const REAR = 1;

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

const saved = epicenterValues();
afterEach(() => {
  loadEpicenter(saved);
  setGround(null);
});

/** What was done from one frame up to another. */
interface Work {
  relifts: number;
  rearLays: number;
  hingeReads: number;
  paneReads: number;
}

interface Film {
  states: string[];
  pictures: string[];
  quiet: Work;
  struck: Work;
  frozen: boolean;
}

const digestOf = (blocks: readonly ArrayBufferView[]): string => blocks.reduce((hash, block) => hash.update(block), createHash("sha256")).digest("hex").slice(0, 16);

function stateOf(car: DeformableCar): string {
  const { position, quaternion } = car.group;
  const parts = car["parts"].flatMap((p) => [p.hingeT, p.fatigue, p.folding ? 1 : 0, p.detached ? 1 : 0, p.swing?.theta ?? 0]);
  const masses = car.deform.masses.flatMap((m) => [...m.local.toArray(), ...m.world.toArray(), ...m.vel.toArray()]);
  const lamps = car.lamps.map((lamp) => (lamp.intact ? 1 : 0));
  return digestOf([Float64Array.from([...position.toArray(), ...quaternion.toArray(), ...car.velocity.toArray(), ...car.angular.toArray(), ...parts, ...masses, ...lamps, car.glassBits()])]);
}

function pictureOf(car: DeformableCar): string {
  car.group.updateMatrixWorld(true);
  const skins = car.skinGeometries().flatMap((geometry) => [geometry.getAttribute("position").array as Float32Array, geometry.getAttribute("normal").array as Float32Array]);
  const stands = [...car.partObjects(), ...car.partSeats, ...car.lamps.map((lamp) => lamp.seat)].flatMap((o) => o.matrixWorld.elements);
  return digestOf([...skins, Float64Array.from(stands)]);
}

/** Has the covers, the hinges and the panes find their answers afresh when next asked, as if none had been kept. */
function forget(car: DeformableCar): void {
  for (const reads of car["coverReads"]) reads[0] = NaN;
  car["hingesRested"] = false;
  car["glassReadAt"] = -1;
}

/** `car`'s end that `way` (its own frame) faces is struck. */
function strike(car: DeformableCar, way: 1 | -1): void {
  const inward = car.forward.clone().multiplyScalar(-way);
  car.applyImpact(car.group.position.clone().addScaledVector(inward, -2.05), inward, STRIKE_MPS, STRIKE_MPS);
}

/** Films the car's life; `afresh`: with nothing kept from one asking to the next. */
function film(afresh: boolean): Film {
  loadEpicenter(EPICENTER_AT_LOAD);
  const car = buildCar("police", "sedan");
  runWall(20, 0.4, "front", { car });
  const cars = [car];
  const world = newWorld(cars);
  const blend = new PoseBlend();
  const hinges = vi.spyOn(car.deform, "partCompression");
  const panes = vi.spyOn(car.deform, "shatterDistortion");
  const rear = car["bumperMeshes"][REAR]!.geometry.getAttribute("position") as THREE.BufferAttribute;
  const done = (): Work => ({ relifts: car.skinSerial - car.deform.skinWrites, rearLays: rear.version, hingeReads: hinges.mock.calls.length, paneReads: panes.mock.calls.length });
  const between = (a: Work, b: Work): Work => ({ relifts: b.relifts - a.relifts, rearLays: b.rearLays - a.rearLays, hingeReads: b.hingeReads - a.hingeReads, paneReads: b.paneReads - a.paneReads });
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
    car.updateSkin();
    states.push(stateOf(car));
    blend.present(cars, ALPHA);
    pictures.push(pictureOf(car));
    blend.restore();
  }
  return { states, pictures, quiet: between(at[QUIET_FROM]!, at[DOOR_AT]!), struck: between(at[TAIL_AT]!, at[THROWN_AT]!), frozen };
}

describe("given a police car with a struck corner that drives on, its front wheels working in their arches, and is then opened, struck, thrown over, put back whole and struck again", () => {
  let kept: Film;
  let afresh: Film;
  beforeAll(() => {
    kept = film(false);
    afresh = film(true);
  });

  it("when its covers, hinges and panes are found afresh each time instead, then it stands the same after every frame, to the bit", () => {
    expect(new Set(kept.states).size, "the control: it moves on every frame").toBeGreaterThan(FRAMES / 2);
    expect(firstMismatch(kept.states, afresh.states), "the first frame that differs").toBeUndefined();
  });

  it("when its covers are laid afresh on every new skin instead, then every frame draws the same picture between two writes, to the bit", () => {
    expect(firstMismatch(kept.pictures, afresh.pictures), "the first frame that differs").toBeUndefined();
  });

  it("when nothing strikes it for a second while the hold lifts its fender again and again, then its rear cover is not laid, no hinge asks its crush and no pane its frame", () => {
    expect(kept.frozen, "the control: its masses are frozen").toBe(true);
    expect(kept.quiet.relifts, "the control: how often the skin was lifted again").toBeGreaterThan((DOOR_AT - QUIET_FROM) / 3);
    expect(afresh.quiet.rearLays, "the control: laid afresh, the rear cover is written").toBeGreaterThan(0);
    expect(kept.quiet.rearLays, "writes of the rear cover").toBe(0);
    expect(kept.quiet.hingeReads, "crush asked by the hinges").toBe(0);
    expect(kept.quiet.paneReads, "frames asked by the panes").toBe(0);
  });

  it("when its tail is struck, then the rear cover is laid again and the hinges and panes ask again", () => {
    expect(kept.struck.rearLays, "writes of the rear cover").toBeGreaterThan(0);
    expect(kept.struck.hingeReads, "crush asked by the hinges").toBeGreaterThan(0);
    expect(kept.struck.paneReads, "frames asked by the panes").toBeGreaterThan(0);
  });
});

describe("given a dented car whose bumper covers are laid a second time", () => {
  it("when their boxes and spheres are read, then they are the ones three finds round the same points, to the bit", () => {
    const car = buildCar("sedan", "sedan");
    runWall(20, 0.4, "front", { car });
    car.updateSkin();
    for (const wheel of [0, 1]) car.wheels[wheel]!.position.y += UP_M;
    forget(car);
    for (const { geometry } of car["bumperMeshes"]) geometry.boundingSphere!.radius = 0;
    car.deform.skinOwed = true;
    car.updateSkin();
    for (const { geometry } of car["bumperMeshes"]) {
      const found = geometry.clone();
      found.computeBoundingBox();
      found.computeBoundingSphere();
      const bounds = ({ boundingBox, boundingSphere }: THREE.BufferGeometry): number[] => [...boundingBox!.min.toArray(), ...boundingBox!.max.toArray(), ...boundingSphere!.center.toArray(), boundingSphere!.radius];
      expect(firstMismatch(bounds(geometry), bounds(found)), "box corners, middle and radius").toBeUndefined();
    }
  });
});

/** Ridges 1 m wide and 6 cm high across both ways, every 5 m. */
class Ridges extends Ground {
  constructor() {
    super();
    this.addPlane(0, -1e4, 1e4, -1e4, 1e4, Infinity);
    for (let k = -20; k < 20; k++) {
      this.addPlane(0.06, k * 5, k * 5 + 1, -1e4, 1e4, Infinity);
      this.addPlane(0.06, -1e4, 1e4, k * 5, k * 5 + 1, Infinity);
    }
  }
}

/** Where a dented car stands on each of 480 steps over the ridges, rolled over half way; `oneByOne`: each of its body points judged alone. */
function overRidges(oneByOne: boolean): string[] {
  loadEpicenter(EPICENTER_AT_LOAD);
  if (oneByOne) EPICENTER.preClear = 0;
  const car = buildCar("sedan", "sedan");
  runWall(35, 0.4, "front", { car });
  setGround(new Ridges());
  car.group.position.y += 0.1;
  const world = newWorld([car]);
  const states: string[] = [];
  for (let s = 0; s < 480; s++) {
    if (s === 240) {
      car.velocity.set(6, 5, 0);
      car.angular.set(0.5, 0, 5);
    }
    applyDrive(car, GAS, STEP_S);
    stepWorld(world, STEP_S);
    car.stepBreakage(STEP_S);
    states.push(stateOf(car));
  }
  return states;
}

describe("given a dented car that drives over ridges and rolls over on them", () => {
  it("when its body points are cleared a run at a time, then it stands on every step where it does with each judged alone, to the bit", () => {
    const alone = overRidges(true);
    expect(new Set(alone).size, "the control: it moves on every step").toBeGreaterThan(240);
    expect(firstMismatch(overRidges(false), alone), "the first step that differs").toBeUndefined();
  });
});

/** A flat road at height `y`, under everything, that counts how often its height is asked. */
class CountedRoad extends Ground {
  asked = 0;
  constructor(y: number) {
    super();
    this.addPlane(y, -1e4, 1e4, -1e4, 1e4, Infinity);
  }

  override heightAt(x: number, z: number, yRef?: number): number {
    this.asked++;
    return super.heightAt(x, z, yRef);
  }
}

describe("given a wreck standing on its wheels", () => {
  it("when its cabin is fitted over a road, then the road is asked at no corner of its engine bay while that stands clear, and a road raised into it lifts it 4 cm clear", () => {
    const car = buildCar("sedan", "sedan");
    runWall(35, 1, "front", { car });
    const bay = car.partSeats.find((seat) => seat.kind === PART_KIND.engineBay)!;
    const lowest = (): number => {
      bay.updateWorldMatrix(true, false);
      return new THREE.Box3().setFromBufferAttribute(bay.drawn.getAttribute("position") as THREE.BufferAttribute).applyMatrix4(bay.matrixWorld).min.y;
    };
    const road = new CountedRoad(0);
    setGround(road);
    car.cabin.fit(car.deform, car.skinSerial);
    const clear = lowest();
    expect(clear, "the control: how high the bay stands (m)").toBeGreaterThan(0.05);
    expect(road.asked, "heights asked under a bay that stands clear").toBe(0);
    setGround(new CountedRoad(clear + 0.1));
    car.cabin.fit(car.deform, car.skinSerial);
    expect(lowest() - clear - 0.1, "the bay over the raised road (m)").toBeCloseTo(0.04, 6);
  });
});
