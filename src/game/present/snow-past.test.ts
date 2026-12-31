import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { SNOW_RELIEF } from "../vehicle/snow-relief.ts";
import { lensAt, type WatchedMarks, watchedMarks } from "./snow-lens.test-util.ts";
import { FOOTPRINT, KIND, SHOE, SNOW_EDGE, SNOW_MAP_UNIFORMS } from "./snow-tracks.ts";

const FRAME = 0.001;
const FADE_DUE = 1;
/** A lens 2 m up at (0, 0) that looks along +x, and the same 60 m on. */
const HERE = lensAt([0, 2, 0], [10, 1, 0]);
const THERE = lensAt([60, 2, 0], [70, 1, 0]);

let watched: WatchedMarks;

beforeEach(() => {
  MATERIAL_SNOW.value = 1;
  MATERIAL_SNOW.falls = true;
  SNOW_RELIEF.value = 2;
  watched = watchedMarks();
  look(HERE);
});
afterEach(() => {
  watched.marks.dispose();
  MATERIAL_SNOW.value = 0;
  MATERIAL_SNOW.falls = false;
  SNOW_RELIEF.value = 0;
});

/** `frames` frames drawn through `lens`, a fade due in each where `dt` says so; the quads the fine window took in them. */
function look(lens: THREE.Camera, frames = 1, dt = FRAME) {
  watched.seen.quads.length = 0;
  for (let frame = 0; frame < frames; frame++) watched.marks.flush(watched.renderer, dt, lens.position.x, lens.position.z, lens);
  return watched.seen.quads;
}

function stepAt(x: number, z: number): void {
  FOOTPRINT.set([x, z, 1, 0, SHOE.wide, SHOE.long, 1, 1]);
  watched.marks.print(KIND.shoe);
}

const near = (x: number) => (quad: { x: number }): boolean => Math.abs(quad.x - x) < 0.5;

/** How far (m) the ground point (x, z) is inside the fine window; less than 0 outside. */
function inside(x: number, z: number): number {
  const rect = SNOW_MAP_UNIFORMS.uSnowRect.value;
  const reach = 1 / rect.z;
  return Math.min(x - rect.x, rect.x + reach - x, z - rect.y, rect.y + reach - z);
}

describe("given two prints made at once in falling snow, one before the camera and one 66 m from it", () => {
  beforeEach(() => {
    stepAt(6, 0);
    stepAt(66, 0);
    look(HERE, 8);
  });

  for (const relief of [1, 2]) {
    it(`when the camera comes to the far one after 40 fades, then it is drawn sharp in the frame the camera arrives, as shallow as the near one has become (relief ${relief})`, () => {
      SNOW_RELIEF.value = relief;
      look(HERE, 1);
      watched.seen.fades = 0;
      look(HERE, 40, FADE_DUE);
      expect(watched.seen.fades, "steps the near one has lost in the map").toBe(40);
      const drawn = look(THERE).filter(near(66));
      expect(drawn, "the far print").toHaveLength(1);
      expect(drawn[0]!.left, "how deep it is drawn").toBeCloseTo(1 - watched.seen.fades / 255, 6);
    });
  }

  it("when the snow has filled both up before the camera goes there, then none comes back; a few fades sooner it still did", () => {
    look(HERE, 250, FADE_DUE);
    expect(look(THERE).filter(near(66)), "nearly filled").toHaveLength(1);
    look(HERE);
    look(HERE, 10, FADE_DUE);
    expect(look(THERE), "filled").toHaveLength(0);
  });

  it("when the scene is reset, then the new one's snow has none of them", () => {
    watched.marks.clear();
    look(HERE);
    expect(look(THERE)).toHaveLength(0);
    stepAt(66, 0);
    look(HERE);
    expect(look(THERE).filter(near(66)).length, "control: one made since").toBeGreaterThan(0);
  });
});

describe("given more old prints about one corner than a draw holds", () => {
  it("when the camera cuts to it, then every one of them is drawn in that frame", () => {
    const rows = 100;
    for (let print = 0; print < 100 * rows; print++) {
      stepAt(65 + (print % 100) * 0.1, (Math.floor(print / 100) - rows / 2) * 0.05);
      if (print % 500 === 0) look(HERE, 4);
    }
    look(HERE, 4);
    const drawn = look(THERE);
    expect(new Set(drawn.map(({ x, z }) => `${x.toFixed(2)},${z.toFixed(3)}`)).size, "places drawn").toBe(100 * rows);
  });
});

describe("given a camera on a snowy street", () => {
  it("when it turns once round on the spot, then its window moves at most thirty times and takes in few prints twice; when it goes on shaking its head, whichever way it looks, never", () => {
    for (let print = 0; print < 1600; print++) {
      stepAt((print % 40) - 20, Math.floor(print / 40) - 20);
      if (print % 400 === 0) look(HERE, 4);
    }
    look(HERE, 4);
    const turned = (degrees: number) => lensAt([0, 2, 0], [10 * Math.cos((degrees * Math.PI) / 180), 1, 10 * Math.sin((degrees * Math.PI) / 180)]);
    let redrawn = 0;
    let moves = 0;
    for (let degree = 0; degree < 360; degree++) {
      const quads = look(turned(degree)).length;
      redrawn += quads;
      moves += quads > 0 ? 1 : 0;
    }
    expect(moves, "frames of 360 that draw anything").toBeGreaterThan(8);
    expect(moves, "frames of 360 that draw anything").toBeLessThanOrEqual(30);
    expect(redrawn, "prints drawn again, of 1600 about it").toBeLessThan(6 * 1600);
    let shaken = 0;
    for (let way = 0; way < 360; way += 5) {
      // The first shake may take the window over a step; it is back within that ever after.
      for (const degrees of [0, 6, -6]) look(turned(way + degrees));
      for (let frame = 0; frame < 12; frame++) shaken += look(turned(way + 6 * Math.sin(frame))).length;
    }
    expect(shaken, "prints drawn while it shakes its head").toBe(0);
  });

  const lenses = [
    { name: "over a walker's shoulder", eye: [0, 2.2, 0], at: [8, 0.8, 0] },
    { name: "a man's own eyes, level", eye: [0, 1.7, 0], at: [9, 1.7, 0] },
    { name: "his eyes on his own feet", eye: [0, 1.7, 0], at: [0.4, 0, 0] },
    { name: "high up behind a car", eye: [0, 7, 0], at: [11, 0, 3] },
    { name: "an orbit 20 m up", eye: [0, 20, 0], at: [14, 0, 14] },
    { name: "straight down from 8 m", eye: [0, 8, 0], at: [0.001, 0, 0] },
  ] as const;
  for (const { name, eye, at } of lenses) {
    it(`when the lens is ${name}, then the nearest ground it shows is wholly the fine map's, on High and Ultra`, () => {
      for (const relief of [1, 2] as const) {
        SNOW_RELIEF.value = relief;
        const lens = lensAt(eye, at);
        look(lens);
        const low = new THREE.Vector3(0, -1, 0.5).unproject(lens).sub(lens.position);
        const middle = new THREE.Vector3(0, 0, 0.5).unproject(lens).sub(lens.position);
        const [shownX, shownZ] = [-eye[1] / low.y, -eye[1] / low.y].map((along, axis) => along * (axis === 0 ? low.x : low.z));
        // Where the view's lower edge leans back past the lens, its feet are the nearest.
        const isAhead = shownX! * middle.x + shownZ! * middle.z > 0;
        expect(inside(isAhead ? shownX! : 0, isAhead ? shownZ! : 0), `relief ${relief}: metres inside the window`).toBeGreaterThanOrEqual(SNOW_EDGE - 1e-6);
      }
    });
  }

  it("when it stands at (0, 0) and looks ahead, then the window reaches 16 m on High and 24 m on Ultra", () => {
    for (const [relief, metres] of [[1, 16], [2, 24]] as const) {
      SNOW_RELIEF.value = relief;
      look(lensAt([0, 2.2, 0], [8, 0.8, 0]));
      expect(inside(metres, 0), `relief ${relief}: ${metres} m ahead`).toBeGreaterThan(0);
    }
  });
});
