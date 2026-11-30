import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { todoRow } from "../kernel/todo-row.test-util.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { paint } from "../vehicle/test-support.ts";
import { DRIVER_CARS, type DriverCar } from "../match/types.ts";
import { makeWorld } from "../contact/crash-scenarios.test-util.ts";
import { fleetClass, fleetStyle, slotType, type CarType } from "./fleet.ts";
import { armKill, assignClass, HANDLING, killClass, type VehicleClassId } from "../vehicle/vehicle-classes.ts";
import type { CarStyleId } from "../vehicle/car-variants.ts";
import { dropGap, StackRig, stackLoads, type StackConfig } from "./stack-rig.ts";
import { runStack } from "./stack-run.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";

/** One frame of the world step (s): a car's body moves this far at its speed between two `each` calls. */
export const FRAME_S = 1 / FRAME_HZ;

/** The rows read poses, masses and roof sink, never a drawn skin: no car is skinned each frame (`updateSkin` writes meshes only). */
export function skipSkinning(): void {
  const skin = DeformableCar.prototype.updateSkin;
  beforeAll(() => {
    DeformableCar.prototype.updateSkin = () => {};
  });
  afterAll(() => {
    DeformableCar.prototype.updateSkin = skin;
  });
}

/** Which cars the column is made of: one sedan body, the fleet's slot order (police base) with or without its monster truck. */
export type Bodies = "sedans" | "fleet" | "fleet without the monster" | { selected: CarType };

/** The Stack scene's cars (`buildCar` + `dressCar`), the base car on the pad and the rest parked off it until the rig drops them, and its rig at `config`. */
export function makeColumn(config: StackConfig, bodies: Bodies): { cars: DeformableCar[]; rig: StackRig } {
  HANDLING.realism = 0.25;
  const scene = new THREE.Scene();
  const cars = Array.from({ length: config.cars }, (_, i) => {
    const picked = typeof bodies === "object" ? slotType(i, bodies.selected, true) : undefined;
    const sedan = bodies === "sedans" || (bodies === "fleet without the monster" && i > 0 && fleetClass(i) === "monster");
    const cls: VehicleClassId = picked ? picked.cls : sedan ? "sedan" : i === 0 ? "police" : fleetClass(i);
    const style: CarStyleId | undefined = picked ? picked.style : bodies === "sedans" ? undefined : sedan ? "sedan" : i === 0 ? "police" : fleetStyle(i);
    const car = new DeformableCar(paint(), scene, undefined, style);
    assignClass(car, cls);
    car.deform.squash = 0.32;
    car.deform.buckle = 0.45;
    car.deform.setMode("shape");
    armKill(car.deform, killClass(car), HANDLING.realism, "default");
    car.spawnFacing(i === 0 ? 0 : 48 + i * 4, i === 0 ? 0 : 48, 0, 0);
    car.parked = true;
    car.deform.bindKinematic(car.group, car.velocity, car.angular);
    return car;
  });
  const rig = new StackRig();
  rig.config = { ...config };
  return { cars, rig };
}

/** The column, headless: `makeColumn`'s cars dropped one at a time through `StackRig` and `placeDrop` in the engine's own world step, `seconds` of sim time; `each` after every frame, with how many cars have dropped so far. */
export function column(config: StackConfig, bodies: Bodies, seconds: number, each?: (cars: DeformableCar[], dropped: number) => void): { cars: DeformableCar[]; rig: StackRig } {
  const { cars, rig } = makeColumn(config, bodies);
  runStack(cars, rig, makeWorld(cars, false, false), seconds, { each: () => each?.(cars, rig.dropped) });
  return { cars, rig };
}

/** Farthest a car stands from the base car's axis (m, plan; a car not yet dropped waits far off and is skipped) and the most any leans off vertical (deg). */
export function spread(cars: readonly DeformableCar[]): { off: number; lean: number } {
  let off = 0;
  let lean = 0;
  for (const c of cars) {
    if (c.group.position.x > 40) continue;
    off = Math.max(off, Math.hypot(c.group.position.x, c.group.position.z));
    lean = Math.max(lean, (Math.acos(Math.min(1, c.group.matrixWorld.elements[5]!)) * 180) / Math.PI);
  }
  return { off, lean };
}

/** The scene's defaults (`STACK_DEFAULTS`), 4 s after the last drop. */
export const DEFAULTS: StackConfig = { cars: 4, drop: 0.02, gap: 8 };
export const DEFAULTS_S = 1 + 3 * 8 + 4;
/** How far (m) a drop may start off its height: well under the 25 mm a wagon's front tyres started inside the roof when set by its keel. */
const DROP_SLACK = 1e-3;

/** How far (m) each drop's start is raised for the repeat rows: the owner's three starts, 0, 0.5 and 1 mm higher. */
const REPEAT_LIFTS = [0, 0.0005, 0.001] as const;

/**
 * The most (mm) a roof's crush may differ across `REPEAT_LIFTS`, per `DRIVER_CARS` id, with the worst roof spread over five starts (those
 * three and 0.25, 0.75 mm) it was set from: one rule for all seven, 1.5 x the five-start spread, rounded up. The bottom roof's crush is the
 * plastic history of the drop, so a millimetre of start moves it by a slice of landing and coast. Truck and monster read far above the rest:
 * their column keeps creeping down after the landing with a roof yielding, then halts within one frame, and where it halts decides the bottom
 * roof: open defects, their bars pin today's spread and a todoRow holds each to `REPEAT_TODO_MM`. Re-stage a bar only with its five-start number re-measured.
 */
const REPEAT_BARS: Record<string, { barMm: number; fiveStartMm: number }> = {
  sedan: { barMm: 12, fiveStartMm: 8.0 },
  muscle: { barMm: 15, fiveStartMm: 9.6 },
  truck: { barMm: 23, fiveStartMm: 15.3 },
  monster: { barMm: 31, fiveStartMm: 20.4 },
  police: { barMm: 9, fiveStartMm: 5.9 },
  hatch: { barMm: 10, fiveStartMm: 6.6 },
  // SUV's five-start spread rose from 9.8 to 15.9 mm with the hood fold.
  suv: { barMm: 24, fiveStartMm: 15.9 },
};

/** The worst roof's spread (mm) across `runs`' crushes. */
function worstSpread(runs: readonly number[][]): number {
  return Math.max(...runs[0]!.map((_, k) => Math.max(...runs.map((r) => r[k]!)) - Math.min(...runs.map((r) => r[k]!))));
}

/** The repeat bar (mm) the truck and monster rows hold them to: the one the classes that stand still keep. */
const REPEAT_TODO_MM = 7;
/** Seconds after its set-down a car is watched for a slide, and how far (m, plan) its top three cars may slide in it. */
const SLIDE_S = 0.4;
const SLIDE_MAX_M = 0.07;

/** A falling car has met a roof once a frame adds under this share of the free fall's speed (the roof's strength, or the keel on it, takes the rest). */
const FREE_FALL_SHARE = 0.9;
/** A car falling `DEFAULTS.drop` has gone this far (m) in its last frame before it lands: it may be found that much short of the drop (a car started in the roof is found at 3 mm). */
const LAST_FRAME_TRAVEL_M = Math.sqrt(2 * 9.81 * DEFAULTS.drop) * FRAME_S;
/** Its speed gain shows the landing one frame later: it may be found two such frames past the drop. */
const LANDING_TRAVEL_M = 2 * LAST_FRAME_TRAVEL_M;
/** The types whose drops land hard enough to read: the others land on springs that give most of a free fall's speed away over 3-13 cm. */
const HARD_LANDERS = ["suv", "truck"];

/** What one defaults column's drops are read for, frame by frame: each drop's gap to the roofs under it, its fall to the first landing, and how far each set-down car slides. */
class DropWatch {
  readonly gaps: number[] = [];
  slide = 0;
  private readonly cars: readonly DeformableCar[];
  private readonly rig: StackRig;
  private readonly placedY: number[] = [];
  private readonly lastVy: number[] = [];
  private readonly touchY: number[] = [];
  private readonly setDown: THREE.Vector3[] = [];
  private readonly left: number[] = [];

  constructor(cars: readonly DeformableCar[], rig: StackRig) {
    this.cars = cars;
    this.rig = rig;
  }

  /** Just after a drop's car is placed. */
  placed(): void {
    const k = this.rig.dropped - 1;
    this.placedY[k] = this.cars[k]!.group.position.y;
    this.gaps.push(dropGap(this.cars, k));
  }

  /** After every stepped frame. */
  frame(): void {
    for (let k = 1; k < this.rig.dropped; k++) {
      this.watchFall(k);
      this.watchSlide(k);
    }
  }

  private watchFall(k: number): void {
    if (this.touchY[k] !== undefined || this.placedY[k] === undefined) return;
    const vy = this.cars[k]!.velocity.y;
    if (this.lastVy[k] !== undefined && this.lastVy[k]! - vy < FREE_FALL_SHARE * 9.81 * FRAME_S) this.touchY[k] = this.cars[k]!.group.position.y;
    this.lastVy[k] = vy;
  }

  private watchSlide(k: number): void {
    const at = this.cars[k]!.group.position;
    if (this.setDown[k] === undefined) {
      this.setDown[k] = at.clone();
      this.left[k] = Math.round(SLIDE_S * FRAME_HZ);
    } else if (this.left[k]! > 0) {
      this.left[k]!--;
      this.slide = Math.max(this.slide, Math.hypot(at.x - this.setDown[k]!.x, at.z - this.setDown[k]!.z));
    }
  }

  /** Drops 1-3: placement to the first frame the car gained under `FREE_FALL_SHARE` of a free fall's speed (m); NaN for a drop never read. */
  falls(): number[] {
    return [1, 2, 3].map((k) => (this.placedY[k] ?? NaN) - (this.touchY[k] ?? NaN));
  }
}

/** What the rows read of one column of `DRIVER_CARS` type at the defaults, each drop started `lift` m higher. */
type DefaultsRun = { crushMm: number[]; gaps: number[]; falls: number[]; slideM: number };

const defaultsRuns = new Map<string, DefaultsRun>();

/**
 * The column run once per (type, lift) in a file, whichever row asks first: the rows that read the same run share it. The drops, falls and
 * slides are watched on the unlifted run only; the watch reads poses and `dropGap` leaves the run bit for bit as it was without it.
 */
function defaultsRun(type: DriverCar, lift: number): DefaultsRun {
  const key = `${type.id}/${lift}`;
  const known = defaultsRuns.get(key);
  if (known) return known;
  const { cars, rig } = makeColumn({ ...DEFAULTS, drop: DEFAULTS.drop + lift }, { selected: type });
  const watch = lift === 0 ? new DropWatch(cars, rig) : null;
  runStack(cars, rig, makeWorld(cars, false, false), DEFAULTS_S, { placed: () => watch?.placed(), each: () => watch?.frame() });
  const run = { crushMm: stackLoads(cars, rig.dropped).crushMm, gaps: watch?.gaps ?? [], falls: watch?.falls() ?? [], slideM: watch?.slide ?? 0 };
  defaultsRuns.set(key, run);
  return run;
}

/** Each roof's crush (mm, bottom first) across `REPEAT_LIFTS` of one type's column. */
function liftedCrushes(type: DriverCar): number[][] {
  return REPEAT_LIFTS.map((lift) => defaultsRun(type, lift).crushMm);
}

/** Which `DRIVER_CARS` ids each of the defaults column files runs: the files split the work, each type is in exactly one. */
export const STACK_TYPE_GROUPS = {
  suv: ["suv"],
  monster: ["monster"],
  sedan: ["sedan", "truck", "muscle"],
  police: ["police", "hatch"],
} as const;

function repeatRow(type: DriverCar): void {
  const bar = REPEAT_BARS[type.id];
  it(`when the ${type.label} column settles, then each roof's crush is the same within its bar (${bar?.barMm} mm)`, () => {
    expect(bar, `${type.id} has no repeat bar`).toBeDefined();
    const runs = liftedCrushes(type);
    const said = runs.map((r) => r.map((m) => m.toFixed(1)).join("/")).join(" | ");
    expect(Math.min(...runs.map((r) => r[0]!)), `the bottom roof was crushed (${said})`).toBeGreaterThan(100);
    expect(worstSpread(runs), `${said} (the bar was set from ${bar!.fiveStartMm} mm over five starts)`).toBeLessThan(bar!.barMm);
  });
}

function repeatTodoRow(type: DriverCar): void {
  todoRow(
    `when the ${type.label} column settles, then each roof's crush is the same within ${REPEAT_TODO_MM} mm, the bar the other classes hold`,
    `after the plan: find why the ${type.label} column creeps down after the landing (truck 6-10 cm/s for 0.2 s, monster 2-17 cm/s from 0.7 s, a roof yielding on most frames) and then halts within one frame; where it halts decides the bottom roof (truck 135-150 mm, monster 176-196 mm), so its repeat bar is ${REPEAT_BARS[type.id]!.barMm} mm (docs/LOAD_CRUSH.md)`,
    () => {
      const runs = liftedCrushes(type);
      expect(worstSpread(runs), runs.map((r) => r.map((m) => m.toFixed(1)).join("/")).join(" | ")).toBeLessThan(REPEAT_TODO_MM);
    },
  );
}

function slideRow(type: DriverCar): void {
  it(`when the ${type.label} column's top three cars are each set down, then each slides under ${SLIDE_MAX_M * 100} cm from its spot in the next ${SLIDE_S} s`, () => {
    const { slideM } = defaultsRun(type, 0);
    expect(slideM, `a car slid ${(slideM * 100).toFixed(1)} cm`).toBeLessThan(SLIDE_MAX_M);
  });
}

function dropGapRow(type: DriverCar): void {
  it(`when the ${type.label} is dropped, then every car starts the drop's 0.02 m clear of the roofs under it, keel and tyres alike, and no more`, () => {
    const { gaps } = defaultsRun(type, 0);
    expect(gaps.length, `${type.label}: drops placed`).toBe(DEFAULTS.cars - 1);
    const off = gaps.some((g) => Math.abs(g - DEFAULTS.drop) > DROP_SLACK) ? `${type.label} ${gaps.map((g) => (g * 1000).toFixed(1)).join("/")}` : "";
    expect(off, `drops starting off ${DEFAULTS.drop * 1000} mm over the roofs under them (mm)`).toBe("");
  });
}

const FALLS_ROW = "then it falls 0.02 m, from a frame's travel less to two more, from its placement to the first frame it gains under 90 % of a free fall's speed";

function expectFallsInBounds(type: DriverCar): void {
  const { falls } = defaultsRun(type, 0);
  const off = falls.some((f) => !(f >= DEFAULTS.drop - LAST_FRAME_TRAVEL_M && f <= DEFAULTS.drop + LANDING_TRAVEL_M)) ? `${type.label} ${falls.map((f) => (f * 1000).toFixed(1)).join("/")}` : "";
  expect(off, `falls outside ${DEFAULTS.drop * 1000} mm less ${(LAST_FRAME_TRAVEL_M * 1000).toFixed(1)} mm to plus ${(LANDING_TRAVEL_M * 1000).toFixed(1)} mm (mm, drops 1-3)`).toBe("");
}

function fallsRow(type: DriverCar): void {
  it(`when the ${type.label} is dropped and stepped, ${FALLS_ROW}`, () => expectFallsInBounds(type));
}

/** The hatchback lands as hard, and its third drop is slowed 6.7 mm late (`vehicle/belly-ridge.test.ts` has the todo). */
function hatchFallsTodo(type: DriverCar): void {
  todoRow(
    `when the hatchback is dropped and stepped, ${FALLS_ROW}`,
    "its drops fall 33.1, 33.1 and 47.6 mm against 40.9 at most; in bounds only with the belly's mid rows resting on the roof's ridge (8c29fc177, taken out: belly-ridge.test.ts)",
    () => expectFallsInBounds(type),
  );
}

/** The 4-car stack of each type of one `STACK_TYPE_GROUPS` file: repeat across starts, slide, and each car read as it is placed. */
export function describeDefaultsColumns(group: keyof typeof STACK_TYPE_GROUPS): void {
  const ids: readonly string[] = STACK_TYPE_GROUPS[group];
  const types = DRIVER_CARS.filter((c) => ids.includes(c.id));
  skipSkinning();
  describe("given the stack scene's defaults (4 cars, 0.02 m, one every 8 s), each drop started 0, 0.5 or 1 mm higher", () => {
    for (const type of types) repeatRow(type);
    for (const type of types.filter((c) => c.id === "truck" || c.id === "monster")) repeatTodoRow(type);
    for (const type of types.filter((c) => c.id === "suv")) slideRow(type);
  });
  describe("given the stack scene's defaults (4 cars, 0.02 m, one every 8 s), each car read as it is placed", () => {
    for (const type of types) dropGapRow(type);
    for (const type of types.filter((c) => HARD_LANDERS.includes(c.id))) fallsRow(type);
    for (const type of types.filter((c) => c.id === "hatch")) hatchFallsTodo(type);
  });
}
