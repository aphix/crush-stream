import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { launch, makeWorld, tickWorld, type CrashWorld } from "../contact/crash-scenarios.test-util.ts";
import { BARRIER_HALF } from "../contact/sat.ts";
import { stepWorld } from "../engine/world-step.ts";
import { armedCar } from "../world/solid-parity.test-util.ts";
import { setGround } from "../world/ground.ts";
import { MU_TYRE } from "../world/surfaces.ts";
import { bleedAfterSlide, type DeformableCar } from "./car.ts";
import { ACC, bindBody, GRIP, HELD, N, R, TYRE, _x } from "./car-air-body.ts";
import { ROW_WHEEL } from "./car-air-points.ts";
import { applyDrive, COAST, idleDrive, type DriveInput } from "./car-drive.ts";
import { FINE_HZ, FRAME_HZ, GRAVITY, QUIET_HZ } from "../kernel/constants.ts";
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

type Crossing = { world: CrashWorld; sedan: DeformableCar; truck: DeformableCar; stepsAFrame: number; step: number; at: number };

/** The game's two step lengths: the fine one, and one a device that cannot keep up takes, cut in up to three slices in a hit. */
const STEPS = [
  { it: `1/${FINE_HZ} s`, stepsAFrame: FINE_HZ / FRAME_HZ, step: SLICE },
  { it: `1/${QUIET_HZ} s`, stepsAFrame: 1, step: 1 / QUIET_HZ },
];
/** A truck can hang against the sedan's side for up to 3 s before its tyres have it up. */
const OVER_S = 4;
/** A crashed car's slide is bled from this long (s) into a run. */
const SLIDE_AFTER_S = 0.6;

afterEach(() => setGround(null));

/** A monster truck 7 m from a parked sedan's flank, coming at it square at `speed` m/s, the sedan `aside` m along its own length. */
function crossing(speed: number, aside = 0, { stepsAFrame, step } = STEPS[0]!): Crossing {
  const sedan = armedCar("sedan");
  launch(sedan, aside, 0, Math.PI / 2, 0, 0);
  sedan.parked = true;
  const truck = armedCar("monster");
  launch(truck, 0, -7, 0, 0, speed);
  const world = makeWorld([sedan, truck], false, false);
  world.world.beforeSlice = null;
  world.world.fine = SLICE;
  return { world, sedan, truck, stepsAFrame, step, at: 0 };
}

/** One frame as the game takes it: the drive once a step, however many slices the step is cut in (`tickWorld` gives it every slice). */
function frameOf(run: Crossing, pedals: DriveInput): void {
  const { world, sedan, truck, step } = run;
  for (let k = 0; k < run.stepsAFrame; k++, run.at += step) {
    applyDrive(truck, pedals, step);
    stepWorld(world.world, step);
    for (const car of [sedan, truck]) {
      if (car.deform.massActive && !car.deform.drivetrainAlive) car.deform.cutDrive(step);
      if (car.crashed && run.at > SLIDE_AFTER_S) bleedAfterSlide(car, step);
      car.stepBreakage(step);
    }
  }
  sedan.updateSkin();
  truck.updateSkin();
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

/** Runs `run` until `until` s: the most (J) the two cars' energy rose in one frame past what the truck's engine gave in it. */
function mostGained(run: Crossing, pedals: DriveInput, until: number): number {
  const { sedan, truck } = run;
  let most = 0;
  let held = energyOf(truck) + energyOf(sedan);
  while (run.at < until) {
    const before = truck.velocity.length();
    frameOf(run, pedals);
    const speed = Math.max(before, truck.velocity.length());
    const engine = pedals.throttle * enginePull(CLASSES.monster, speed, HANDLING.realism) * truck.deform.totalMass * speed * run.step * run.stepsAFrame;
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
      const run = crossing(speed);
      while (run.at < RUN_S) frameOf(run, GAS);
      expect(lastHubPast(run), "the last hub past the sedan's middle (m)").toBeGreaterThan(1);
    });

    it(`when it comes at ${speed} m/s and coasts, then it does not climb: it stops against the sedan with its wheels on the road (guard)`, () => {
      const run = crossing(speed);
      let highest = 0;
      while (run.at < RUN_S) {
        frameOf(run, COASTING);
        highest = Math.max(highest, run.truck.group.position.y);
      }
      expect(highest, "the truck's rise (m)").toBeLessThan(0.1);
      expect(lastHubPast(run), "the last hub past the sedan's middle (m)").toBeLessThan(-1);
    });
  }

  for (const steps of STEPS) {
    // mutation: sed -i 's/^  return !hubsUnderBody(car) \&\& car.wheelHit/  return car.wheelHit/' src/game/vehicle/car-air-points.ts
    // mutation: sed -i 's/^  const { drive, treadPull } = car;/&\n  car.treadPull = 0;/' src/game/vehicle/wheel-face.ts
    it(`when it comes at 9 to 15 m/s in steps of ${steps.it} with its foot down, the sedan 0.6 m to either side or none, then at least 11 of the 12 runs get over, and in no frame do the cars gain 2 kJ more than the engine gives`, () => {
      let over = 0;
      for (const speed of [9, 11, 13, 15]) {
        for (const aside of [-0.6, 0, 0.6]) {
          const run = crossing(speed, aside, steps);
          expect(mostGained(run, GAS, OVER_S), `${speed} m/s, ${aside} m aside: the most a frame gained past the engine (J)`).toBeLessThan(2000);
          if (lastHubPast(run) > 1) over++;
        }
      }
      expect(over, "runs over the sedan").toBeGreaterThanOrEqual(11);
    });
  }

  const letGo = [
    { it: "its driver is thrown out", speed: 5, aside: 0.6, after: 0.9, pedals: COAST },
    { it: "its driver lifts off", speed: 11, aside: -0.2, after: 0.9, pedals: idleDrive() },
  ];
  for (const { it: when, speed, aside, after, pedals } of letGo) {
    it(`when ${when} on its way over, then for 4 s in no frame do the two cars gain 2 kJ (guard)`, () => {
      const run = crossing(speed, aside);
      while (run.at < after) frameOf(run, GAS);
      expect(mostGained(run, pedals, after + 4), "the most a frame gained (J)").toBeLessThan(2000);
    });
  }
});

/** A wrecked monster truck square across a wrecked sedan, its front and rear tyres pressed on the sedan's two sides, both at rest, the truck lifted by `up` m: the most (J) the two move with over eight slices. */
function movedAstride(up: number, pedals: DriveInput): number {
  const run = crossing(0);
  const { sedan, truck, world } = run;
  truck.group.position.set(0, up, 0);
  truck.group.updateMatrixWorld(true);
  for (const car of [sedan, truck]) car.deform.armMasses(car.group, car.velocity, car.angular);
  let most = 0;
  for (let slice = 0; slice < 8; slice++) {
    applyDrive(truck, pedals, SLICE);
    stepWorld(world.world, SLICE);
    for (const car of [sedan, truck]) car.stepBreakage(SLICE);
    most = Math.max(most, (sedan.deform.totalMass * sedan.velocity.lengthSq() + truck.deform.totalMass * truck.velocity.lengthSq()) / 2);
  }
  return most;
}

describe("given a wrecked monster truck at rest astride a wrecked sedan, its front and rear tyres pressed on the sedan's two sides", () => {
  for (const { it: when, pedals } of [{ it: "its driver is thrown out", pedals: COAST }, { it: "its driver has his foot off", pedals: idleDrive() }]) {
    // mutation: sed -i 's/^  const parting = flank ? 0 : GROUND_LIFT_V;/  const parting = GROUND_LIFT_V;/' src/game/vehicle/car-air-points.ts
    it(`when ${when}, then the two sides do not throw the cars apart: eight slices give them under 500 J`, () => {
      for (const up of [0, 0.1, 0.2]) expect(movedAstride(up, pedals), `the truck ${up} m up (J)`).toBeLessThan(500);
    });
  }
});

/** The fastest (m/s) a monster truck goes up in the tenth of a second after it hits a jersey barrier's end with one side's wheels. */
function climbRate(speed: number, pedals: DriveInput): number {
  const truck = armedCar("monster");
  launch(truck, BARRIER_HALF.x + 6, BARRIER_HALF.z + 0.1, -Math.PI / 2, -speed, 0);
  const world = makeWorld([truck], true, false);
  world.pedals.set(truck, pedals);
  let fastest = 0;
  let frames = 0;
  for (let frame = 0; frame < RUN_S / DT && frames < 6; frame++) {
    tickWorld(world, DT);
    if (!truck.deform.massActive) continue;
    frames++;
    fastest = Math.max(fastest, truck.velocity.y);
  }
  expect(frames, "frames after the hit").toBe(6);
  return fastest;
}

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
  // mutation: sed -i '/^      climbFace(c);/d' src/game/vehicle/car-air.ts
  it("when a monster truck hits it with one side's wheels at 4, 5 and 6 m/s, then with its foot down it goes up at once, and coasting it does not", () => {
    for (const speed of [4, 5, 6]) {
      expect(climbRate(speed, GAS), `${speed} m/s, foot down (m/s up)`).toBeGreaterThan(0.4);
      expect(climbRate(speed, COASTING), `${speed} m/s, coasting (m/s up)`).toBeLessThan(0.1);
    }
  });

  it("when a monster truck meets it with one side's wheels, then its foot down lifts it more than coasting does (guard)", () => {
    const oneSide = BARRIER_HALF.z + 0.1;
    expect(riseAtBarrier("monster", oneSide, GAS)).toBeGreaterThan(riseAtBarrier("monster", oneSide, COASTING) + 0.1);
  });

  it("when a sedan drives into it with its foot down, then it does not climb: its bumper is there before its tyres (guard)", () => {
    expect(riseAtBarrier("sedan", 0, GAS), "the sedan's rise (m)").toBeLessThan(0.05);
  });
});
