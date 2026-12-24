import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { DeformableCar } from "../vehicle/car.ts";
import { PART_STATE, LOOSE_STATE_MAX } from "../vehicle/part-state.ts";
import { STROKE_BYTES } from "../vehicle/paint-scrapes.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { assertSameDigest, mass } from "../vehicle/test-support.ts";
import { FINE_HZ } from "../kernel/constants.ts";
import { fleetStyle } from "../scenes/fleet.ts";
import { makeCarFrame } from "../net/codec.ts";
import { carLayout } from "../net/car-pose.ts";
import { CarDamage, FinalDamage } from "./car-damage.ts";
import { stubBrowser } from "./engine-headless.test-util.ts";
import { hiddenTwins } from "../vehicle/hidden-twins.test-util.ts";
import { runWall } from "../contact/crash-scenarios.test-util.ts";
import { buildCar } from "../vehicle/drawn-body.test-util.ts";
import { must } from "../kernel/must.test-util.ts";

stubBrowser();

/** The crumple dress the engine's `dressCar` gives a respawned car, which is not the dress the damaged car had (the held reset's `place` re-dresses it). */
const ENGINE_DRESS = { squash: 1.7, buckle: 0.6, mode: "shape" as const };
/** Where a held reset puts the car, at rest. */
const PLACE = { x: 40, z: -12, yaw: 0.8, y: 3 };

/** A car with a crushed nose, a roof dent and (by the second impact) a part torn off: the same car every call. */
function damagedCar(scene: THREE.Scene): DeformableCar {
  const car = new DeformableCar({ body: 0x808080, accent: 0, name: "kept" }, scene, null, fleetStyle(0));
  car.spawnFacing(0, 0, 0, 0);
  car.deform.squash = 1.1;
  car.deform.buckle = 0.3;
  car.applyImpact(new THREE.Vector3(0, 0.5, 2.2), new THREE.Vector3(0, 0, -1), 22, 18);
  for (let i = 0; i < 90; i++) car.step(1 / FINE_HZ);
  car.applyImpact(new THREE.Vector3(1, 0.6, -2), new THREE.Vector3(-1, 0, 0.3).normalize(), 25, 20);
  for (let i = 0; i < 90; i++) car.step(1 / FINE_HZ);
  car.updateSkin();
  return car;
}

/** `RaceField.place` as the held reset runs it: a respawn that keeps what is torn off, on the spot, then the engine's dress. */
function place(car: DeformableCar): void {
  car.spawnFacing(PLACE.x, PLACE.z, PLACE.yaw, 0, true);
  car.group.position.y = PLACE.y;
  car.deform.squash = ENGINE_DRESS.squash;
  car.deform.buckle = ENGINE_DRESS.buckle;
  car.deform.setMode(ENGINE_DRESS.mode);
}

/**
 * `RaceField.placeKeeping` as it was before `CarDamage` took it over, kept whole as the reference the new path is held to: the damage and the crumple settings are read
 * before the respawn, and put back after it.
 */
function placeKeepingBefore(car: DeformableCar): void {
  const f = makeCarFrame(carLayout(car));
  car.deform.readNetState(f.deform);
  car.readPartNetState(f.parts);
  const { crashed } = car;
  const { squash, buckle, mode } = car.deform;
  place(car);
  car.crashed = crashed;
  if ((f.deform.flags & 1) !== 0) car.deform.armMasses(car.group, car.velocity, car.angular);
  car.writeNetState(f.deform, f.parts);
  car.deform.adoptHubPlaces();
  car.deform.squash = squash;
  car.deform.buckle = buckle;
  car.deform.setMode(mode);
}

function placeKeepingNow(car: DeformableCar): void {
  const kept = new CarDamage();
  kept.read(car);
  place(car);
  kept.lay(car);
}

/** Everything the car carries that a respawn, a replay or a draw could read: pose, crumple settings, the net state, the solver and parts' state, the loose bodies, the skin. */
function fullState(car: DeformableCar) {
  const f = makeCarFrame(carLayout(car));
  car.deform.readNetState(f.deform);
  car.readPartNetState(f.parts);
  const solver = new Float64Array(car.solverSize());
  car.solverState(solver, false);
  const part = new Float64Array(PART_STATE);
  car.partState(part, false);
  const loose = new Float64Array(LOOSE_STATE_MAX);
  const looseN = car.looseState(loose, false);
  return {
    pose: [...car.group.position.toArray(), ...car.group.quaternion.toArray(), car.yaw, car.pitch, car.roll],
    crashed: car.crashed,
    settings: [car.deform.squash, car.deform.buckle, car.deform.mode],
    deform: f.deform,
    parts: f.parts,
    solver: [...solver],
    partState: [...part],
    loose: [...loose.subarray(0, looseN)],
    skin: [...(car.lookMeshes().body.geometry.getAttribute("position").array as Float32Array)],
  };
}

describe("given a damaged car put back on the road keeping its damage (a held reset, a campaign round's carry)", () => {
  const scene = new THREE.Scene();
  const before = damagedCar(scene);
  const now = damagedCar(scene);

  it("when the two cars are made the same way, then their full state is identical (the control)", () => {
    expect(before.crashed, "a wreck").toBe(true);
    expect(before.hasLoosePart(), "with a part torn off").toBeTruthy();
    assertSameDigest(fullState(before), fullState(now), "twins");
  });

  it("when one car is put back the old way and the other the way that carries its damage along, then every number of their state is identical", () => {
    placeKeepingBefore(before);
    placeKeepingNow(now);
    assertSameDigest(fullState(before), fullState(now), "after the held reset");
  });

  it("when the state after is compared with the engine's default crumple settings, then the car kept the crumple settings it had (the respawn's re-dress did not stand)", () => {
    expect(now.deform.squash).toBe(1.1);
    expect(now.deform.buckle).toBe(0.3);
    expect(now.deform.squash, "the control: the dress differs from the car's own").not.toBe(ENGINE_DRESS.squash);
  });
});

describe("given a car whose paint a slide scratched", () => {
  const scratched = (): DeformableCar => {
    const car = new DeformableCar({ body: 0x808080, accent: 0, name: "kept" }, new THREE.Scene(), null, fleetStyle(0));
    car.spawnFacing(0, 0, 0, 0);
    car.scrape(new THREE.Vector3(-0.85, 0.5, -0.5), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 8), 0.3, 3, 1);
    car.scratches.slice(0.25);
    car.scratches.slice(0.25);
    return car;
  };

  it("when a held reset puts it back keeping its damage, then its strokes are kept byte for byte; when it respawns repaired, they are gone", () => {
    const held = scratched();
    const strokes = Array.from(held.scratches.list.subarray(0, held.scratches.count * STROKE_BYTES));
    expect(strokes.length, "the control: scratched").toBeGreaterThan(0);
    placeKeepingNow(held);
    expect(firstMismatch(held.scratches.list.subarray(0, held.scratches.count * STROKE_BYTES), strokes), "kept through the held reset").toBeUndefined();
    const tapped = scratched();
    tapped.spawnFacing(PLACE.x, PLACE.z, PLACE.yaw, 0);
    expect(tapped.scratches.count, "a tap respawn repairs the paint").toBe(0);
  });
});

/** `car`'s body as it is, nothing of it sunk under a panel: what the podium takes of it. */
function ownBody(car: DeformableCar): Float32Array {
  let own: Float32Array = new Float32Array(0);
  car.readSkins((body) => {
    own = Float32Array.from(body.geometry.getAttribute("position").array);
  });
  return own;
}

describe("given a racer that crosses the finish line dented and is hit again after it", () => {
  it("when the race ends and its final damage is read, then it is the car as it crossed the line, not as it stood at the end", () => {
    const scene = new THREE.Scene();
    const car = damagedCar(scene);
    const final = new FinalDamage();
    final.finish(0, car);
    const atLine = ownBody(car);
    car.applyImpact(new THREE.Vector3(-1, 0.6, 0), new THREE.Vector3(1, 0, 0), 25, 20);
    for (let i = 0; i < 90; i++) car.step(1 / FINE_HZ);
    car.updateSkin();
    final.take([car], 1);
    const shown = new DeformableCar({ body: 0x808080, accent: 0, name: "podium" }, scene, null, fleetStyle(0));
    shown.spawnFacing(0, 0, 0, 0);
    final.of(0)!.drawOn(shown);
    const drawn = shown.lookMeshes().body.geometry.getAttribute("position").array;
    const atEnd = ownBody(car);
    let fromLine = 0;
    let dentAfter = 0;
    for (let k = 0; k < drawn.length; k++) {
      fromLine = Math.max(fromLine, Math.abs(drawn[k]! - atLine[k]!));
      dentAfter = Math.max(dentAfter, Math.abs(atEnd[k]! - atLine[k]!));
    }
    expect(dentAfter, `the control: the hit after the line dents it ${dentAfter.toFixed(3)} m`).toBeGreaterThan(0.01);
    expect(fromLine, `the podium's car is ${fromLine.toFixed(4)} m from the car at the line`).toBeLessThan(1e-6);
  });
});

/** A car's drawn body and bonnet positions, copied. */
const drawnOf = (car: DeformableCar): Float32Array[] => [car.lookMeshes().body, car.lookMeshes().hood].map((m) => Float32Array.from(m.geometry.getAttribute("position").array));

describe("given two identical racers crashed in a slalom, one that no camera sees, whose tyre hold is still owed when the race ends", () => {
  it("when the podium copies each car as it finished, then the hidden one is drawn as its twin held every frame, bit for bit", () => {
    const twins = hiddenTwins((lazy, every) => lazy.holdOwed && firstMismatch(drawnOf(lazy)[0], drawnOf(every)[0]!) !== undefined);
    must(twins, "a frame came with the hidden car's hold owed and its body skin behind the twin's");
    const [hidden, held] = [twins.lazy.car, twins.every.car].map((car) => {
      const damage = new CarDamage();
      damage.readDrawn(car);
      const shown = buildCar("sedan", "sedan");
      damage.drawOn(shown);
      return drawnOf(shown);
    });
    for (const [i, part] of ["body", "bonnet"].entries()) expect(firstMismatch(hidden![i], held![i]!), `the hidden finisher's podium ${part} against its twin's`).toBeUndefined();
  });
});

describe("given a car whose dented front bumper was drawn, then put back whole, as a clip's jump does", () => {
  it("when the same damage is laid on it again, over the very same skin, then its bumper is drawn dented again, bit for bit", () => {
    const car = buildCar("sedan", "sedan");
    runWall(30, 0.4, "front", { car });
    const kept = new CarDamage();
    kept.read(car);
    const drawn = (): Float32Array => Float32Array.from(car["bumperMeshes"][0]!.geometry.getAttribute("position").array);
    kept.lay(car);
    const dented = drawn();
    car.spawnFacing(0, 0, 0, 0);
    expect(firstMismatch(drawn(), dented), "the control: put back whole it stands as built").toBeDefined();
    kept.lay(car);
    expect(firstMismatch(drawn(), dented), "the first number of the cover that differs").toBeUndefined();
  });
});

/** How far (m) a squeeze's deep crush carried a car's front-left hub inboard (the host's shove records it). */
const HUB_IN_M = 0.15;
/** `DeformNetState.flags` bit 4: the host's last bake ran with a deep crush on. */
const DEEP_FLAG = 4;

/** A car whose front-left hub stands `HUB_IN_M` inboard on its pin, as a host's clamp leaves it once the crush is over. */
function carriedHubCar(scene: THREE.Scene): DeformableCar {
  const car = new DeformableCar({ body: 0x808080, accent: 0, name: "carried" }, scene, null, fleetStyle(0));
  car.spawnFacing(0, 0, 0, 0);
  const hub = mass(car.deform, "hubFL");
  hub.shoveX = -HUB_IN_M;
  hub.local.x = hub.rest.x - HUB_IN_M;
  return car;
}

/** Where (m, along x) the car's front-left wheel stands off its rest seat. */
function wheelTravelX(car: DeformableCar): number {
  const out = new Float64Array(2);
  car.deform.hubTravel("hubFL", out, 0);
  return out[0]!;
}

describe("given a front hub a deep crush carried 0.15 m inboard, as the host's net state holds it", () => {
  it("when a guest car is written from it, then its wheel stands where the host's does, with the deep-crush flag on and again once the flag clears", () => {
    const scene = new THREE.Scene();
    const host = carriedHubCar(scene);
    const f = makeCarFrame(carLayout(host));
    host.deform.readNetState(f.deform);
    host.readPartNetState(f.parts);
    const guest = new DeformableCar({ body: 0x808080, accent: 0, name: "guest" }, scene, null, fleetStyle(0));
    guest.spawnFacing(0, 0, 0, 0);
    f.deform.flags |= DEEP_FLAG;
    guest.writeNetState(f.deform, f.parts);
    guest.deform.adoptHubPlaces();
    expect(wheelTravelX(guest), "the wheel's place with the flag on (m)").toBeCloseTo(-HUB_IN_M, 6);
    f.deform.flags &= ~DEEP_FLAG;
    guest.writeNetState(f.deform, f.parts);
    guest.deform.adoptHubPlaces();
    expect(wheelTravelX(guest), "the wheel's place once the flag clears (m)").toBeCloseTo(-HUB_IN_M, 6);
  });

  it("when the car's damage is read and laid on it again after a respawn (a held reset, the podium), then its wheel stands where it stood", () => {
    const car = carriedHubCar(new THREE.Scene());
    placeKeepingNow(car);
    expect(wheelTravelX(car), "the wheel's place after the lay (m)").toBeCloseTo(-HUB_IN_M, 6);
  });
});
