import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { launch, makeWorld, tickWorld, type CrashWorld } from "../contact/crash-scenarios.test-util.ts";
import { BARRIER_HALF } from "../contact/sat.ts";
import { armedCar } from "../world/solid-parity.test-util.ts";
import { setGround } from "../world/ground.ts";
import { MU_TYRE } from "../world/surfaces.ts";
import type { DeformableCar } from "./car.ts";
import { ACC, bindBody, GRIP, HELD, N, R, TYRE, _x } from "./car-air-body.ts";
import { ROW_WHEEL } from "./car-air-points.ts";
import { idleDrive, type DriveInput } from "./car-drive.ts";
import { FINE_HZ, GRAVITY } from "../kernel/constants.ts";
import { DT } from "./test-support.ts";
import { CLASSES, enginePull, HANDLING, type VehicleClassId } from "./vehicle-classes.ts";
import { climbFace, openFaces } from "./wheel-face.ts";

const GAS: DriveInput = { ...idleDrive(), throttle: 1 };
const COASTING: DriveInput = { ...idleDrive(), neutral: true };
const RUN_S = 3;

/** A slice's length (s), and what the engine pulls at the treads in it, with the share of it the road's grip leaves over (m/s of the truck's own speed). */
const SLICE = 1 / FINE_HZ;
const PULL = 15 * SLICE;
const SPARE = 5 * SLICE;

/** What a slice gives a car of class `cls` (m/s) whose front tyre is pressed by `press` (m/s) on a wall square ahead, its engine pulling `pull` with `spare` of it past the road's grip: up the wall, and along its nose. */
function atWall(press: number, pull: number, spare: number, cls: VehicleClassId = "monster"): { up: number; ahead: number } {
  const truck = armedCar(cls);
  launch(truck, 0, 0, 0, 0, 0);
  const velocity = new THREE.Vector3();
  bindBody(truck.group, velocity, new THREE.Vector3(), truck.frame.centre, truck.frame.invI, -1, false, SLICE);
  _x.set(1, 0, 0);
  N[0]!.set(0, 0, -1);
  R[0]!.set(0, 0, 0);
  TYRE[0] = true;
  HELD[0] = null;
  GRIP[0] = 1;
  ACC[0] = press;
  ROW_WHEEL[0] = 0;
  truck.treadPull = pull / SLICE;
  truck.treadSpare = spare / SLICE;
  openFaces(truck, 1);
  for (let pass = 0; pass < 40; pass++) climbFace(0);
  return { up: velocity.y, ahead: velocity.z };
}

describe("given a monster truck's driven tyre pressed on a wall square ahead", () => {
  // mutation: sed -i 's/^  state\[LEFT_TO_GIVE\] = .*/  state[LEFT_TO_GIVE] = 100;/' src/game/vehicle/wheel-face.ts
  it("when it is pressed hard, then it pulls the truck up by all the engine has and no more, and the road's push ahead is less by what was not spare", () => {
    const given = atWall(1, PULL, SPARE);
    expect(given.up, "up the wall (m/s)").toBeCloseTo(PULL, 6);
    expect(given.ahead, "along the nose (m/s)").toBeCloseTo(SPARE - PULL, 6);
  });

  // mutation: sed -i 's/^  const short = MU_TYRE \* GRIP/  const short = 9 * GRIP/' src/game/vehicle/wheel-face.ts
  it("when it is pressed lightly, then it pulls up by its friction times the press only", () => {
    const press = PULL / 10;
    expect(atWall(press, PULL, 0).up, "up the wall (m/s)").toBeCloseTo(MU_TYRE * press, 6);
  });

  // mutation: sed -i 's/^  state\[GEAR\] = .*/  state[GEAR] = 1;/' src/game/vehicle/wheel-face.ts
  it("when the engine turns it in reverse, then it pushes the truck down the wall", () => {
    expect(atWall(1, -PULL, 0).up, "up the wall (m/s)").toBeCloseTo(-PULL, 6);
  });

  // mutation: sed -i 's/^  const climbs = hubsUnderBody(car);/  const climbs = true;/' src/game/vehicle/wheel-face.ts
  it("when the car is a pickup, whose body hangs lower than its hubs, then its tyre does not pull it up", () => {
    expect(atWall(1, PULL, SPARE, "truck")).toEqual({ up: 0, ahead: 0 });
  });

  // mutation: sed -i 's/^  state\[LEFT_TO_GIVE\] = .*/  state[LEFT_TO_GIVE] = 1;/; s/^  state\[GEAR\] = .*/  state[GEAR] = 1;/' src/game/vehicle/wheel-face.ts
  it("when the engine does not pull, then it gives nothing", () => {
    expect(atWall(1, 0, 0)).toEqual({ up: 0, ahead: 0 });
  });
});

type Crossing = { world: CrashWorld; sedan: DeformableCar; truck: DeformableCar };

afterEach(() => setGround(null));

/** A monster truck 7 m from a parked sedan's flank, coming at it square at `speed` m/s, the sedan `aside` m along its own length. */
function crossing(speed: number, pedals: DriveInput, aside = 0): Crossing {
  const sedan = armedCar("sedan");
  launch(sedan, aside, 0, Math.PI / 2, 0, 0);
  sedan.parked = true;
  const truck = armedCar("monster");
  launch(truck, 0, -7, 0, 0, speed);
  const world = makeWorld([sedan, truck], false, false);
  world.pedals.set(truck, pedals);
  return { world, sedan, truck };
}

/** How far (m) past the sedan's middle the rearmost of the truck's hubs is. */
function lastHubPast({ sedan, truck }: Crossing): number {
  truck.group.updateMatrixWorld(true);
  return Math.min(...truck.wheels.map((wheel) => wheel.matrixWorld.elements[14]!)) - sedan.group.position.z;
}

/** A car's kinetic energy, spin and all, and its height's (J). */
function energyOf(car: DeformableCar): number {
  const spin = car.angular.clone().applyQuaternion(car.group.quaternion.clone().invert());
  const inverse = car.frame.invI;
  const turning = spin.x ** 2 / inverse.x + spin.y ** 2 / inverse.y + spin.z ** 2 / inverse.z;
  return car.deform.totalMass * ((car.velocity.lengthSq() + turning) / 2 + GRAVITY * car.group.position.y);
}

/** Runs `crossing` for `RUN_S`: the most (J) the two cars' energy rose in one frame past what the truck's engine gave in it. */
function mostGained({ world, sedan, truck }: Crossing): number {
  let most = 0;
  let held = energyOf(truck) + energyOf(sedan);
  for (let frame = 0; frame < RUN_S / DT; frame++) {
    const before = truck.velocity.length();
    tickWorld(world, DT);
    const speed = Math.max(before, truck.velocity.length());
    const engine = enginePull(CLASSES.monster, speed, HANDLING.realism) * truck.deform.totalMass * speed * DT;
    const now = energyOf(truck) + energyOf(sedan);
    most = Math.max(most, now - held - engine);
    held = now;
  }
  return most;
}

describe("given a monster truck coming square at a parked sedan's flank", () => {
  for (const speed of [5, 8]) {
    // mutation: sed -i '/^      climbFace(c);/d' src/game/vehicle/car-air.ts
    // mutation: sed -i '/^  if (tyreOn(b, a)) return false;/d' src/game/contact/sat.ts
    it(`when it comes at ${speed} m/s and keeps its foot down, then its tyres pull it up and over: all four hubs are past the sedan`, () => {
      const run = crossing(speed, GAS);
      for (let frame = 0; frame < RUN_S / DT; frame++) tickWorld(run.world, DT);
      expect(lastHubPast(run), "the last hub past the sedan's middle (m)").toBeGreaterThan(1);
    });

    it(`when it comes at ${speed} m/s and coasts, then it does not climb: it stops against the sedan with its wheels on the road (guard)`, () => {
      const run = crossing(speed, COASTING);
      let highest = 0;
      for (let frame = 0; frame < RUN_S / DT; frame++) {
        tickWorld(run.world, DT);
        highest = Math.max(highest, run.truck.group.position.y);
      }
      expect(highest, "the truck's rise (m)").toBeLessThan(0.1);
      expect(lastHubPast(run), "the last hub past the sedan's middle (m)").toBeLessThan(-1);
    });
  }

  // mutation: sed -i 's/^  return !hubsUnderBody(car) \&\& car.wheelHit/  return car.wheelHit/' src/game/vehicle/car-air-points.ts
  // mutation: sed -i '/^    if (own >= 0 \&\& N\[n\]!.y < CLIMB_NY \&\& hubsUnderBody(car)) N\[n\]!.copy(UP);/d' src/game/vehicle/car-air.ts
  it("when it comes at 9 to 15 m/s with its foot down, the sedan 0.6 m to either side or none, then at least 11 of the 12 runs get over, and in no frame do the cars gain 2 kJ more than the engine gives", () => {
    let over = 0;
    for (const speed of [9, 11, 13, 15]) {
      for (const aside of [-0.6, 0, 0.6]) {
        const run = crossing(speed, GAS, aside);
        expect(mostGained(run), `${speed} m/s, ${aside} m aside: the most a frame gained past the engine (J)`).toBeLessThan(2000);
        if (lastHubPast(run) > 1) over++;
      }
    }
    expect(over, "runs over the sedan").toBeGreaterThanOrEqual(11);
  });
});

/** The highest (m) a car's body rises in `RUN_S` coming at 5 m/s with its right wheels in line with the end of a jersey barrier. */
function riseAtBarrier(cls: VehicleClassId, z: number, pedals: DriveInput): number {
  const car = armedCar(cls);
  launch(car, BARRIER_HALF.x + 6, z, -Math.PI / 2, -5, 0);
  const world = makeWorld([car], true, false);
  world.pedals.set(car, pedals);
  let rise = 0;
  for (let frame = 0; frame < RUN_S / DT; frame++) {
    tickWorld(world, DT);
    rise = Math.max(rise, car.group.position.y);
  }
  return rise;
}

describe("given a jersey barrier", () => {
  it("when a monster truck meets it with one side's wheels, then its foot down lifts it more than coasting does (guard)", () => {
    const oneSide = BARRIER_HALF.z + 0.1;
    expect(riseAtBarrier("monster", oneSide, GAS)).toBeGreaterThan(riseAtBarrier("monster", oneSide, COASTING) + 0.1);
  });

  it("when a sedan drives into it with its foot down, then it does not climb: its bumper is there before its tyres (guard)", () => {
    expect(riseAtBarrier("sedan", 0, GAS), "the sedan's rise (m)").toBeLessThan(0.05);
  });
});
