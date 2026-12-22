import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { DENT, dentBeside } from "./lib/dent-beside.mjs";
import { carPieces } from "./lib/drawn-shapes.mjs";
import { lampFaults, lampUnits } from "./lib/lamp-cover.mjs";
import { stubBrowser } from "../src/game/engine/engine-headless.test-util.ts";
import { DeformableCar } from "../src/game/vehicle/car.ts";
import { CAR_STYLE_IDS, CAR_STYLES } from "../src/game/vehicle/car-variants.ts";

/** The most (cm²) of a panel, or of a lamp's own lower layer, that may show through one lamp in any view. */
const MOST_CM2 = 0.5;
/** The same through a bumper lamp whose bumper a hit pushed in 5 cm. */
const DENTED_CM2 = 5;
const POSES = [
  { name: "as built", pose: null },
  { name: "with its doors and lids open", pose: "open" },
  { name: "stripped of its bumpers, doors and lids", pose: "stripped" },
];

const THROUGH = ["skinOverLens", "skinOverCell", "skinOverInlay", "skinOverBezel", "lensOverCell", "underOverInlay", "lensOverBezel", "hole", "floats"];

/** A flat sheet `size` (m) square facing back, its middle at x 0.5, y 0.6 and `z`, as a piece of a car. */
function sheet(piece, size, z, layer) {
  const geometry = new THREE.PlaneGeometry(size, size).rotateY(Math.PI).translate(0.5, 0.6, z);
  if (layer !== undefined) geometry.userData.lampLayers = new Array(4).fill(layer);
  return { piece, geometry, matrix: new THREE.Matrix4(), ...(layer === undefined ? {} : { lamp: "tail r" }) };
}

const faultsOn = (pieces) => lampFaults(pieces)[0].faults;

describe("given a flat lamp 10 cm square on a flat panel", () => {
  it("when a 4 cm square of the panel stands 2 mm before the lens, then its 16 cm² are read as skin over the lens, and none of them with the panel behind it", () => {
    const [body, lens] = [sheet("body", 0.4, -2), sheet("lamp unit 1", 0.1, -2.003, 1)];
    expect(faultsOn([body, lens]).skinOverLens.cm2, "the panel behind the lens (cm²)").toBe(0);
    expect(faultsOn([body, lens, sheet("trunk", 0.04, -2.005)]).skinOverLens.cm2, "the square before the lens (cm²)").toBeGreaterThan(15);
  });

  it("when its lens stands 12 mm off the panel, then its middle is read as floating", () => {
    expect(faultsOn([sheet("body", 0.4, -2), sheet("lamp unit 1", 0.1, -2.012, 1)]).floats.cm2, "floating lens (cm²)").toBeGreaterThan(80);
  });

  it("when a cell lies 2 mm behind the lens it belongs over, then it is read as hidden by the lens", () => {
    const cell = sheet("lamp unit 1", 0.05, -2.001, 2);
    expect(faultsOn([sheet("body", 0.4, -2), sheet("lamp unit 1", 0.1, -2.003, 1), cell]).lensOverCell.cm2, "the cell under the lens (cm²)").toBeGreaterThan(15);
  });
});

describe("given every car style's lamps where they sit", () => {
  beforeAll(() => stubBrowser());

  for (const id of CAR_STYLE_IDS) {
    for (const { name, pose } of POSES) {
      it(`when the ${id} is looked at ${name}, then no head or tail lamp, lid share, marker or high brake lamp shows over ${MOST_CM2} cm² of panel or of its own lower layers through it, or a hole, from any side`, () => {
        const pieces = carPieces(id, pose, true);
        const lamps = lampFaults(pieces.filter(({ piece, lamp }) => lamp !== undefined || !piece.startsWith("part ")));
        const shown = lamps.flatMap((lamp) => THROUGH.filter((fault) => !(lamp.faults[fault].cm2 <= MOST_CM2)).map((fault) => `${lamp.name}: ${fault} ${lamp.faults[fault].cm2.toFixed(2)} cm² at ${lamp.faults[fault].at}`));
        expect(lampUnits(pieces).filter(({ name: unit }) => / (head|tail) /.test(unit)).length, "head and tail lamps read").toBe(4);
        expect(shown.join("; "), `${id} ${name}`).toBe("");
      });
    }
  }
});

describe("given one lamp of two triangles that runs 20 cm across the car's middle, 3 to 1 to the right", () => {
  it("when it is split into its sides, then each side has the lamp's area on that side and nothing past the middle", () => {
    const geometry = new THREE.PlaneGeometry(0.2, 0.1).rotateY(Math.PI).translate(0.05, 0.6, -2);
    geometry.userData.lampLayers = new Array(4).fill(1);
    const units = lampUnits([{ piece: "bumper", geometry, matrix: new THREE.Matrix4() }]);
    const read = units.map(({ side, layers }) => {
      const at = layers[1];
      let [area, past] = [0, 0];
      for (let t = 0; t < at.length; t += 9) {
        area += new THREE.Triangle(...[0, 3, 6].map((k) => new THREE.Vector3().fromArray(at, t + k))).getArea();
        for (const k of [0, 3, 6]) past = Math.max(past, -side * at[t + k]);
      }
      return { side, cm2: Math.round(area * 1e4), past: past > 1e-9 };
    }).sort((p, q) => p.side - q.side);
    expect(read, "left, then right").toEqual([{ side: -1, cm2: 50, past: false }, { side: 1, cm2: 150, past: false }]);
  });
});

describe("given a car whose end a hit pushed in 5 cm beside its lamps", () => {
  beforeAll(() => stubBrowser());

  for (const id of CAR_STYLE_IDS) {
    for (const end of ["front", "rear"]) {
      if (!CAR_STYLES[id].lamps.shapes?.[end]) continue;
      it(`when the ${id}'s ${end} bumper lamps are looked at, then none has over ${DENTED_CM2} cm² of its cover or the skin through it, or floats off it: they bend with the cover`, () => {
        let moved = 0;
        const pieces = carPieces(id, null, true, (car) => {
          moved = dentBeside(car, end).moved;
        });
        const lamps = lampFaults(pieces).filter(({ name }) => name.startsWith(`${end} bumper`));
        const shown = lamps.flatMap((lamp) => THROUGH.filter((fault) => !(lamp.faults[fault].cm2 <= DENTED_CM2)).map((fault) => `${lamp.name}: ${fault} ${lamp.faults[fault].cm2.toFixed(2)} cm² at ${lamp.faults[fault].at}`));
        expect(moved, "the control: the skin was pushed in (m)").toBeGreaterThanOrEqual(DENT);
        expect(lamps.length, "bumper lamps read, one a side").toBe(2);
        expect(shown.join("; "), `${id} ${end}`).toBe("");
      });
    }
  }
});

describe("given a sedan's front bumper, its lamps drawn in its mesh", () => {
  it("when its shadow is drawn, then the draw leaves the lamps out and puts them back after; on a car cut for distance they stay out", () => {
    const car = new DeformableCar({ name: "shadow", body: 0xffffff, accent: 0x444444 }, new THREE.Scene(), null, "sedan");
    const mesh = car.lookMeshes().bumpers[0];
    const { geometry } = mesh;
    const drawn = () => Math.min(geometry.index.count, geometry.drawRange.count);
    const inShadow = () => {
      mesh.onBeforeShadow(null, null, null, null, geometry, null, null);
      const count = drawn();
      mesh.onAfterShadow(null, null, null, null, geometry, null, null);
      return count;
    };
    const { start } = geometry.userData.lamps;
    expect(start, "the control: the lamps are part of the mesh").toBeLessThan(geometry.index.count);
    expect([drawn(), inShadow(), drawn()], "indices drawn before, in and after the shadow").toEqual([geometry.index.count, start, geometry.index.count]);
    car.showBumperLamps(false);
    expect([drawn(), inShadow(), drawn()], "the same on a cut car").toEqual([start, start, start]);
  });
});
