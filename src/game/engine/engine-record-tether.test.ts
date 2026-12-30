import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { DeformableCar } from "../vehicle/car.ts";
import { applyDrive, type DriveInput } from "../vehicle/car-drive.ts";
import { assignClass, HANDLING } from "../vehicle/vehicle-classes.ts";
import { fleetClass, fleetStyle } from "../scenes/fleet.ts";
import { makeWorld } from "../world/race-world.test-util.ts";
import { newWorld, settleStep, stepWorld } from "./world-step.ts";
import { CrashRecorder } from "./engine-record.ts";
import type { HighlightClip } from "../match/highlights.ts";
import { FINE_HZ } from "../kernel/constants.ts";

const H = Math.fround(1 / FINE_HZ);
const IMPACT_X = 30;
/** The head-on meets about 1.6 s in: the clip's post-roll closes it well inside this. */
const STEPS = 7 * FINE_HZ;

/** A flat-field head-on, recorded; `tetherFrom` is the step from which a tether is out and `snowFrom` the one it lies under snow from (-1: never). Clips filed. */
function clipsOf(tetherFrom: number, snowFrom = -1): readonly HighlightClip[] {
  const { dress } = makeWorld();
  const scene = new THREE.Scene();
  const cars = [0, 1].map((i) => {
    const car = new DeformableCar({ body: 0x808080, accent: 0, name: `c${i}` }, scene, null, fleetStyle(i));
    assignClass(car, fleetClass(i));
    dress(car);
    return car;
  });
  cars[0]!.spawnFacing(0, 0, Math.PI / 2, 15);
  cars[1]!.spawnFacing(2 * IMPACT_X, 0, -Math.PI / 2, 15);
  const rec = new CrashRecorder({ recall: (_i, out) => out.set([-1]), knocks: () => new Uint8Array(16) });
  rec.begin("flat", HANDLING.realism, false, cars.length, (i) => `c${i}`, 1);
  const world = newWorld(cars);
  world.pairHit = (a, b, hit) => rec.pairHit(a, b, hit);
  const input: DriveInput = { throttle: 1, steer: 0, brake: 0, ebrake: false, boost: false };
  for (let s = 0; s < STEPS; s++) {
    rec.startStep(cars);
    if (tetherFrom >= 0 && s >= tetherFrom) rec.tethered();
    if (s === snowFrom) rec.weatherTurned("snow");
    for (const car of cars) applyDrive(car, input, H);
    stepWorld(world, H);
    rec.endStep(cars, H, world.shape, world.loners);
    settleStep(cars, H, false);
  }
  rec.end();
  return rec.ledger.kept;
}

describe("given a head-on recorded in a flat field", () => {
  it("when no tether is out, then the crash is filed as a highlight", () => {
    expect(clipsOf(-1).length >= 1, "the head-on did not rank as a highlight").toBeTruthy();
  });

  it("when a tether is out from before the crash on, then no clip of it is filed", () => {
    expect(clipsOf(0), "clips filed").toHaveLength(0);
  });

  it("when a tether first comes out after the crash's clip is already filed, then the clip stays filed", () => {
    expect(clipsOf(STEPS - 1).length >= 1, "a later tether took the clip").toBeTruthy();
  });

  // mutation: sed -i 's/ || this.weatherStep > start) return;/) return;/' src/game/engine/engine-record.ts
  // mutation: sed -i 's/^      weather: this.weather,/      weather: "auto",/' src/game/engine/engine-record.ts
  it("when it snows from the start, then its clip says so; when the snow comes as they meet, no clip of it is filed", () => {
    expect(clipsOf(-1, 0).map((clip) => clip.weather), "the filed clips' weather").toContain("snow");
    const meeting = Math.round(1.6 * FINE_HZ);
    expect(clipsOf(-1, meeting), "clips of two weathers").toHaveLength(0);
  });
});
