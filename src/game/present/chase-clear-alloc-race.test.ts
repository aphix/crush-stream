import * as THREE from "three";
import { afterAll, describe, expect, it } from "vitest";
import { allocatedBytes, COMPILE_WAIT_S, untilQuiet, type Within } from "../kernel/alloc-sample.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { detSin } from "../kernel/physics-core.js";
import { DeformableCar } from "../vehicle/car.ts";
import { paint } from "../vehicle/test-support.ts";
import { setGround } from "../world/ground.ts";
import { placeProps } from "../world/placements.ts";
import { blankPoint, Track } from "../world/track.ts";
import city from "../world/tracks/city.json" with { type: "json" };
import figure8 from "../world/tracks/figure-8.json" with { type: "json" };
import { ChaseSolids } from "./chase-solids.ts";
import { DriveCam } from "./drive-cam.ts";
import { raceSight, type Sight } from "./spectate-cam.ts";
import { sampleAt } from "./track-mesh.ts";

const DT = 1 / FRAME_HZ;
const SPEED_MPS = 20;
/** The car swings across the road, this far (m) off each wall at its widest, one radian of its swing every so many metres driven. */
const OFF_WALL_M = 1.5;
const SWING_M = 12;
/** Frames before the first read (past V8's tier-up), the frames a read spans (over half a lap), and the bar (B a frame). */
const WARM_FRAMES = 6000;
const WINDOW_FRAMES = 2000;
const BOUND_B = 24;
const CAMERA: Within = { fn: "update", file: "drive-cam.ts" };

afterAll(() => setGround(null));

/** One frame of a car driven round `track`, swinging from wall to wall, and its chase camera; how far (m) the camera stands from it. */
function chaseRound(track: Track, course: Sight): () => number {
  const car = new DeformableCar(paint(), new THREE.Scene());
  const cars = [car];
  const cam = new DriveCam();
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 400);
  const solids = new ChaseSolids(() => {});
  const point = blankPoint();
  const { path } = track;
  let driven = 0;
  return () => {
    driven += SPEED_MPS * DT;
    track.pointAt(driven, point);
    const k = sampleAt(path, driven % track.length);
    const across = (path.half[k]! + Math.min(path.runL[k]!, path.runR[k]!) - OFF_WALL_M) * detSin(driven / SWING_M);
    car.group.position.set(point.x + point.tz * across, point.y, point.z - point.tx * across);
    car.fwdFlat.set(point.tx, 0, point.tz);
    car.velocity.set(point.tx * SPEED_MPS, 0, point.tz * SPEED_MPS);
    cam.update(camera, car, "third", DT, 0, 0, false, solids.frame(course, false, cars, car));
    return camera.position.distanceTo(car.group.position);
  };
}

describe("given the chase camera on a car swinging from wall to wall round a walled course", () => {
  // Figure-8 first: after the city, V8 has already optimised the road-height call and this course would pass without the cure.
  for (const { course, json } of [{ course: "figure-8", json: figure8 }, { course: "city", json: city }] as const) {
    it(`when a window of frames is driven on ${course}, then the camera and its clearance from the walls allocate no more than ${BOUND_B} bytes a frame`, () => {
      const track = new Track(json);
      setGround(track.ground());
      const frame = chaseRound(track, raceSight(track, placeProps(track)));
      let farthest = 0;
      for (let f = 0; f < WARM_FRAMES; f++) farthest = Math.max(farthest, frame());
      expect(farthest, "control: the camera follows the car (m off it at most)").toBeGreaterThan(4);
      expect(farthest, "control: the camera follows the car (m off it at most)").toBeLessThan(15);
      const perFrame = untilQuiet(
        () =>
          allocatedBytes(() => {
            for (let f = 0; f < WINDOW_FRAMES; f++) frame();
          }, CAMERA) / WINDOW_FRAMES,
        BOUND_B,
      );
      if (process.env.ALLOC_PRINT) console.log(`chase-clear-alloc-race ${course}: ${perFrame.toFixed(2)} B/frame`);
      expect(perFrame, `${perFrame.toFixed(1)} B a frame > ${BOUND_B} in every window for ${COMPILE_WAIT_S} s: the clearance allocates again`).toBeLessThanOrEqual(BOUND_B);
    });
  }
});
