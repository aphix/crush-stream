import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import type { DeformableCar } from "../vehicle/car.ts";
import { cageLift } from "../vehicle/car-cage-rig.ts";
import { makeCar } from "../vehicle/ground-probe.test-util.ts";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { SNOW_HEIGHT } from "../vehicle/snow-relief.ts";
import { CLASSES, type VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { FLAT_GROUND, setGround } from "../world/ground.ts";
import { FOOTPRINT, FP } from "./snow-tracks.ts";
import { SnowWrecks } from "./snow-wrecks.ts";

type Print = { x: number; z: number; dirX: number; dirZ: number; wide: number; long: number; deep: number };

const CLASS_IDS = Object.keys(CLASSES) as VehicleClassId[];
const ON_ITS_ROOF = Math.PI;
const ON_ITS_FLANK = Math.PI / 2;

beforeEach(() => {
  setGround(FLAT_GROUND);
  MATERIAL_SNOW.value = 1;
});
afterEach(() => {
  MATERIAL_SNOW.value = 0;
});

/** The car's body as it stands: every point still on it, in the world. */
function bodyOf(car: DeformableCar): THREE.Vector3[] {
  const { pos, panelOn } = car.cage.fields;
  const { vertexCount, vertexGroup } = car.cage.style;
  const lift = cageLift(car);
  const points: THREE.Vector3[] = [];
  for (let k = 0; k < vertexCount; k++) {
    const group = vertexGroup[k]!;
    if (group > 0 && panelOn[group - 1] === 0) continue;
    points.push(new THREE.Vector3(pos[k * 3]!, pos[k * 3 + 1]! + lift, pos[k * 3 + 2]!).applyQuaternion(car.group.quaternion).add(car.group.position));
  }
  return points;
}

/** A car in the snow whose body lies `over` m above the ground, rolled by `roll` and pitched by `pitch` (rad); what it presses. */
class Wreck {
  readonly prints: Print[] = [];
  readonly wrecks: SnowWrecks;
  readonly car: DeformableCar;

  constructor(id: VehicleClassId = "sedan") {
    this.car = makeCar(id);
    this.wrecks = new SnowWrecks(1, {
      print: () => {
        const f = FOOTPRINT;
        this.prints.push({ x: f[FP.x]!, z: f[FP.z]!, dirX: f[FP.dirX]!, dirZ: f[FP.dirZ]!, wide: f[FP.wide]!, long: f[FP.long]!, deep: f[FP.deep]! });
      },
    });
  }

  put(x: number, z: number, { roll = 0, pitch = 0, over = 0 } = {}): void {
    const { group } = this.car;
    group.quaternion.setFromEuler(new THREE.Euler(pitch, 0, roll, "YXZ"));
    group.position.set(x, 0, z);
    group.position.y = over - Math.min(...bodyOf(this.car).map((point) => point.y));
    this.wrecks.lie(0, this.car);
  }

  /** Whether some print reaches as far as (x, z). */
  covers(x: number, z: number): boolean {
    return this.prints.some((print) => {
      const along = (x - print.x) * print.dirX + (z - print.z) * print.dirZ;
      const across = (x - print.x) * print.dirZ - (z - print.z) * print.dirX;
      return Math.abs(along) <= print.long + 0.01 && Math.abs(across) <= print.wide + 0.01;
    });
  }

  /** How wide (m) across z the prints reach over the line z = `z`. */
  widthAt(z: number): number {
    const reached: number[] = [];
    for (let x = -4; x <= 4; x += 0.02) if (this.covers(x, z)) reached.push(x);
    return reached.length === 0 ? 0 : reached[reached.length - 1]! - reached[0]!;
  }
}

/** How wide (m) of `car` is under the snow's top, by its points alone. */
function widthDown(car: DeformableCar): number {
  const down = bodyOf(car).filter((point) => point.y < SNOW_HEIGHT.usual);
  return Math.max(...down.map((point) => point.x)) - Math.min(...down.map((point) => point.x));
}

describe("given a car of every class there is, in as much snow as falls", () => {
  // mutation: sed -i 's/SNOW_HEIGHT.usual \* MATERIAL_SNOW.value;/1;/' src/game/present/snow-wrecks.ts
  it("when it stands on its wheels, then its body leaves nothing", () => {
    for (const id of CLASS_IDS) {
      const wreck = new Wreck(id);
      wreck.car.spawnFacing(0, 0, 0, 0);
      wreck.wrecks.lie(0, wreck.car);
      const lowest = Math.min(...bodyOf(wreck.car).map((point) => point.y));
      expect(wreck.prints.length, `${id}: prints, its body ${lowest.toFixed(3)} m over the ground`).toBe(0);
      expect(lowest, `${id}: with room to dive on its springs (m)`).toBeGreaterThan(SNOW_HEIGHT.usual + 0.03);
    }
  });

  // mutation: sed -i 's/^    this.press.leave(key, KIND.box);/    void key;/' src/game/present/snow-wrecks.ts
  it("when it lies on its roof, then it presses the snow all the way down under its own roof, no wider than what of it is in the snow", () => {
    for (const id of CLASS_IDS) {
      const wreck = new Wreck(id);
      wreck.put(0, 0, { roll: ON_ITS_ROOF });
      expect(Math.max(0, ...wreck.prints.map((print) => print.deep)), `${id}: how deep`).toBeCloseTo(1, 5);
      const widest = 2 * Math.max(...wreck.prints.map((print) => print.wide));
      expect(widest, `${id}: the print's width (m)`).toBeGreaterThan(0.5);
      // Between two points of it an edge comes out of the snow further out than either.
      expect(widest, `${id}: against ${widthDown(wreck.car).toFixed(2)} m of it in the snow`).toBeLessThan(widthDown(wreck.car) + 0.4);
    }
  });
});

describe("given a wreck off its wheels", () => {
  // mutation: sed -i 's/^    this.press.leave(key, KIND.box);/    if (key === 1) this.press.leave(key, KIND.box);/' src/game/present/snow-wrecks.ts
  it("when it is dragged 10 m on its roof, then it leaves one unbroken trough of the roof's width, not of the whole car's", () => {
    const wreck = new Wreck();
    for (let z = 0; z <= 10; z += 0.12) wreck.put(0, z, { roll: ON_ITS_ROOF });
    const plan = wreck.car.cage.fields.planBox;
    for (let z = 0; z <= 10; z += 0.1) {
      const width = wreck.widthAt(z);
      expect(width, `at ${z.toFixed(1)} m (m)`).toBeGreaterThan(0.5);
      expect(width, `at ${z.toFixed(1)} m (m)`).toBeLessThan(plan[1]! - plan[0]!);
    }
  });

  // mutation: sed -i 's/^    const isLong = hypot2(R\[2\]!, R\[8\]!) > LEVEL;/    const isLong = false;/' src/game/present/snow-wrecks.ts
  it("when it slides 6 m on its flank, sideways, then the trough is as wide as the flank is long, with no gap", () => {
    const wreck = new Wreck();
    for (let x = 0; x <= 6; x += 0.12) wreck.put(x, 0, { roll: ON_ITS_FLANK });
    const middle = bodyOf(wreck.car).filter((point) => point.y < 0.05);
    const z0 = Math.min(...middle.map((point) => point.z));
    const z1 = Math.max(...middle.map((point) => point.z));
    expect(z1 - z0, "control: the flank's length on the ground (m)").toBeGreaterThan(1);
    const from = wreck.prints[0]!.x;
    for (let x = from; x <= from + 6; x += 0.25) for (let z = z0; z <= z1; z += 0.25) expect(wreck.covers(x, z), `at x ${x.toFixed(2)}, z ${z.toFixed(2)}`).toBe(true);
  });

  // mutation: sed -i 's/^      this.rise(c);/      void c;/' src/game/present/snow-wrecks.ts
  it("when it tumbles, bouncing 1 m high, then it leaves prints only where it comes down, and no trough between them", () => {
    const wreck = new Wreck();
    const landings: number[] = [];
    for (let frame = 0; frame <= 240; frame++) {
      const z = frame * 0.08;
      const over = Math.abs(Math.sin((frame / 60) * Math.PI));
      const before = wreck.prints.length;
      wreck.put(0, z, { roll: 0.4 + frame * 0.09, over });
      if (over < SNOW_HEIGHT.usual) landings.push(z);
      if (wreck.prints.length > before) expect(over, `a print at ${z.toFixed(2)} m from this high (m)`).toBeLessThan(SNOW_HEIGHT.usual);
    }
    expect(landings.length, "control: frames on the ground").toBeGreaterThan(10);
    expect(wreck.prints.length, "prints").toBeGreaterThan(4);
    const halfway = 30 * 0.08;
    expect(wreck.prints.filter((print) => Math.abs(print.z - halfway) + print.long < 1).length, "prints at the top of its first bounce").toBe(0);
  });

  // mutation: sed -i 's/ \&\& grown < STIRRED.moved//' src/game/present/snow-press.ts
  // mutation: sed -i 's/^    const isRefit = seen\[at + SEEN.serial\] !== serial;/    const isRefit = Number.isNaN(seen[at + SEEN.serial]!);/' src/game/present/snow-wrecks.ts
  it("when something lands on it where it lies and squashes its roof wide, then its print is the wider roof's though it has not moved", () => {
    const wreck = new Wreck();
    wreck.put(0, 0, { roll: ON_ITS_ROOF });
    const lain = wreck.prints.length;
    const widestOf = (prints: Print[]): number => 2 * Math.max(...prints.map((print) => print.wide));
    const { cage } = wreck.car;
    const pos = Float64Array.from(cage.fields.pos);
    const wider = 1.4;
    for (let x = 0; x < pos.length; x += 3) pos[x] = pos[x]! * wider;
    cage.fields = { ...cage.fields, pos };
    cage.serial++;
    wreck.wrecks.lie(0, wreck.car);
    const after = wreck.prints.slice(lain);
    expect(after.length, "it presses anew").toBeGreaterThan(0);
    expect(widestOf(after), "its width (m)").toBeCloseTo(wider * widestOf(wreck.prints.slice(0, lain)), 2);
  });

  // mutation: sed -i 's/^    if (car === undefined || car.stored) {/    if (car === undefined) {/' src/game/present/snow-wrecks.ts
  it("when it is put away, or is gone, then nothing of it is pressed any more; while it lies there its print is laid again when the map lost it", () => {
    const wreck = new Wreck();
    wreck.put(0, 0, { roll: ON_ITS_ROOF });
    const lain = wreck.prints.length;
    wreck.wrecks.again();
    expect(wreck.prints.length, "laid again").toBe(2 * lain);
    wreck.car.stored = true;
    wreck.wrecks.lie(0, wreck.car);
    wreck.wrecks.again();
    expect(wreck.prints.length, "put away").toBe(2 * lain);
    wreck.car.stored = false;
    wreck.wrecks.lie(0, wreck.car);
    expect(wreck.prints.length, "and back").toBe(3 * lain);
    wreck.wrecks.lie(0, undefined);
    wreck.wrecks.again();
    expect(wreck.prints.length, "gone").toBe(3 * lain);
  });
});
