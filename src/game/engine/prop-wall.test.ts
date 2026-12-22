import { afterEach, describe, expect, it } from "vitest";
import { setGround } from "../world/ground.ts";
import { makeWorld, type World } from "../world/race-world.test-util.ts";
import { applyDrive, type DriveInput } from "../vehicle/car-drive.ts";
import { bodyPoints } from "../vehicle/body-points.test-util.ts";
import { makeCar, pooled } from "../vehicle/ground-probe.test-util.ts";
import { propContact } from "../contact/prop-contact.ts";
import { physicsSlice, sliceSpeed } from "../contact/sat.ts";
import { VEHICLE_CLASS_IDS, type VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { newWorld, settleStep, stepWorld } from "./world-step.ts";
import { UPRIGHT_UP_Y } from "../vehicle/car-suspension.ts";
import { FRAME_HZ, QUIET_HZ } from "../kernel/constants.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { COARSE, FINE, parkedPair } from "./world-step-lone.test-util.ts";

/**
 * A car never ends up through a thin solid prop (Havana's alley wall: 0.44 m thick panels at a car's height, in a row), and never stays hooked
 * on one. The owner drove a truck into one with the handbrake and boost on and its tail ended up out of the far side. The
 * contact reads the car's whole footprint and pushes it to the side its centre is on (`footprintOverlap`); before it, six
 * probes each picked the NEAREST face, so a corner past the panel's middle plane was pushed on out through the far face.
 */

const FRAME = 1 / FRAME_HZ;
/** Seconds the driver backs out after the hit, and how far he turns the wheel in a car that has lost one of its own. */
const RECOVER = 3;
const LIMP_STEER = 0.5;
/**
 * How far (m) off the near face a car must stand when its recovery ends to be out of the wall: seven times the 7 cm a slice carries a
 * car at most, so nothing of the wall reaches it. Read off the wall rather than the road driven: a car can end its recovery cornered
 * by the alley's cross wall at z = -12, free of this one.
 */
const OFF_WALL = 0.5;
const D = Math.PI / 180;
/** The alley wall: five 10 m panels in a row across x = −40.25 (0.22 m either side at a car's height: the 0.44 m footing; the 0.6 m cap is 3 m up) from z = −13 to 37, joined at z = −3, 7, 17 and 27; the approach is from +x. */
const PANEL = { x: -40.25, z: 12, hx: 0.22 };
const WALL_Z = [-13, 37] as const;
const NEAR = PANEL.x + PANEL.hx;
const FAR = PANEL.x - PANEL.hx;

afterEach(() => setGround(null));

function alley() {
  const w = makeWorld();
  w.race.showLobby("havana");
  const panels = w.race["colliders"].filter((c) => c.prefab === "wall" && c.top - c.base > 1 && Math.abs(c.x - PANEL.x) < 1e-3);
  expect(panels.length, "the alley wall is five panels in a row").toBe(5);
  return w;
}

/** How far the body reaches past the wall's far face (m), how deep inside the slab (m), and how far off the near face its nearest point stands (m; negative in or past it), along the wall. */
function reach(car: DeformableCar): { past: number; inside: number; off: number } {
  let past = 0;
  let inside = 0;
  let off = Infinity;
  for (const [x, z] of bodyPoints(car)) {
    if (z < WALL_Z[0] || z > WALL_Z[1]) continue;
    past = Math.max(past, FAR - x);
    off = Math.min(off, x - NEAR);
    if (x < NEAR && x > FAR) inside = Math.max(inside, Math.min(NEAR - x, x - FAR));
  }
  return { past, inside, off };
}

describe("given a panel of the Havana alley wall (0.44 m thick) and a car with one corner 0.2 m past the panel's middle plane", () => {
  for (const cls of ["sedan", "truck"] as const) {
    it(`when a ${cls}'s tail corner is 0.2 m past the middle plane, then it is pushed out by the face it came in at, with no corner past the far face and under 2 cm left in the slab`, () => {
      const w = alley();
      const car = makeCar(cls);
      // Nose to +x, tail toward the wall, the tail at x = −40.45: 0.5 m into the panel, 0.2 m past its middle plane.
      const x0 = -40.45 - car.cage.fields.planBox[2]!;
      car.spawnFacing(x0, PANEL.z, 90 * D, 0);
      propContact(car, 0, w.race["solids"], w.race["knocked"], w.race["propHits"], 1 / QUIET_HZ);
      expect(car.group.position.x, `pushed east, to x=${car.group.position.x.toFixed(3)}`).toBeGreaterThan(x0);
      const { past, inside } = reach(car);
      expect(past, "no corner past the far face").toBe(0);
      expect(inside, `${inside.toFixed(3)} m left in the slab`).toBeLessThan(0.02);
    });

    it(`when a ${cls}'s flank corner is 0.2 m past the middle plane, then it is pushed out the near face too, with no corner past the far face`, () => {
      const w = alley();
      const car = makeCar(cls);
      const x0 = -40.45 + Math.max(-car.cage.fields.planBox[0]!, car.cage.fields.planBox[1]!);
      car.spawnFacing(x0, PANEL.z, 0, 0);
      propContact(car, 0, w.race["solids"], w.race["knocked"], w.race["propHits"], 1 / QUIET_HZ);
      expect(car.group.position.x, `pushed east, to x=${car.group.position.x.toFixed(3)}`).toBeGreaterThan(x0);
      expect(reach(car).past).toBe(0);
    });
  }
});

/** The way out of the wall the nose does not point: gas if the nose is off the wall (+x), reverse if it is on it. A car on three wheels or fewer pulls to one side, so its driver turns the nose off the wall as he goes. */
function backOut(car: DeformableCar): DriveInput {
  return { throttle: car.fwdFlat.x > 0 ? 1 : -1, steer: car.deform.wheelsOn < 4 ? Math.sign(car.fwdFlat.z) * LIMP_STEER : 0, brake: 0, ebrake: false, boost: false };
}

/**
 * One scripted hit: the car `dist` m off the wall's near face at `speed`, its heading `alpha` off the wall and its path `vdir` off it, `steer`, handbrake and boost held for `secs`.
 * `hz` > 0 steps the sim at that fixed rate (else the engine's `physicsSlice`).
 */
function hit(w: World, cls: VehicleClassId, o: { dw: number; alpha: number; vdir: number; speed: number; steer: number; ebrake: boolean }, pinned: boolean, hz = 0) {
  const car = pooled(cls);
  const cop = pinned ? pooled("police", 1) : null;
  const cars = cop ? [car, cop] : [car];
  const world = newWorld(cars);
  world.collide = (c, i, h) => w.race.courseHit(c, i, h);
  // Toward the wall is −x: yaw −90° has the nose there.
  const toward = -Math.PI / 2;
  car.spawnFacing(NEAR + 5, PANEL.z + o.dw, toward + o.alpha, o.speed);
  car.velocity.set(Math.sin(toward + o.vdir) * o.speed, 0, Math.cos(toward + o.vdir) * o.speed);
  if (cop) {
    cop.spawnFacing(NEAR + 12, PANEL.z + o.dw, toward, 22);
    cop.velocity.set(Math.sin(toward) * 22, 0, Math.cos(toward) * 22);
  }
  const drive: DriveInput = { throttle: 1, steer: o.steer, brake: 0, ebrake: o.ebrake, boost: true };
  const push: DriveInput = { throttle: 1, steer: 0, brake: 0, ebrake: false, boost: true };
  let acc = 0;
  let past = 0;
  const SECS = 2;
  for (let f = 0; f < (SECS + RECOVER) / FRAME; f++) {
    const t = f * FRAME;
    acc = Math.min(0.05, acc + FRAME);
    const out = backOut(car);
    while (acc > 1e-5) {
      const h = hz > 0 ? Math.min(acc, 1 / hz) : Math.fround(physicsSlice(acc, sliceSpeed(world.cars)));
      applyDrive(car, t < SECS ? drive : out, h);
      if (cop) applyDrive(cop, t < SECS ? push : { ...out, throttle: 0 }, h);
      stepWorld(world, h);
      settleStep(world.cars, h, false);
      acc -= h;
    }
    past = Math.max(past, reach(car).past);
  }
  const end = reach(car);
  car.group.updateWorldMatrix(true, false);
  return { car, past, inside: end.inside, off: end.off, alive: car.deform.drivetrainAlive, upY: car.group.matrixWorld.elements[5]! };
}

describe("given the Havana alley wall and a car swung into it with the handbrake and boost on, in each of nine ways (at a seam between panels, and at a panel's middle)", () => {
  // Seam cases (dw 5: z = 17, the joint of two panels) are the ones that went through by up to 4 m before; the rest are the swing at a panel's middle.
  const CASES = [
    { dw: 5, alpha: 45 * D, vdir: -30 * D, speed: 24, steer: 1, ebrake: false },
    { dw: 5, alpha: 45 * D, vdir: 0, speed: 12, steer: 1, ebrake: true },
    { dw: 5, alpha: 90 * D, vdir: -30 * D, speed: 24, steer: -1, ebrake: false },
    { dw: 5, alpha: 0, vdir: 0, speed: 12, steer: 1, ebrake: true },
    { dw: 5, alpha: 315 * D, vdir: 30 * D, speed: 24, steer: -1, ebrake: false },
    { dw: 0, alpha: 180 * D, vdir: 0, speed: 12, steer: 1, ebrake: false },
    { dw: 0, alpha: 90 * D, vdir: 0, speed: 10, steer: -1, ebrake: false },
    { dw: 0, alpha: 270 * D, vdir: 0, speed: 10, steer: 1, ebrake: false },
    { dw: 0, alpha: 150 * D, vdir: 0, speed: 10, steer: -1, ebrake: false },
  ];
  for (const cls of VEHICLE_CLASS_IDS) {
    for (const pinned of [false, true]) {
      it(`when ${pinned ? `a ${cls} pinned by a cop ramming from behind` : `a ${cls}`} is swung in each of the nine ways, then no corner ends more than 2 cm past the far face, under 5 cm of it is left in the wall, and a car that survives alone drives out of the wall, steering off it if it has lost a wheel`, () => {
        const w = alley();
        for (const c of CASES) {
          const r = hit(w, cls, c, pinned);
          expect(r.past, `${JSON.stringify(c)}: ${r.past.toFixed(2)} m past the far face`).toBeLessThan(0.02);
          expect(r.inside, `${JSON.stringify(c)}: left ${r.inside.toFixed(2)} m inside the slab`).toBeLessThan(0.05);
          // Alone, a car that lived through the hit and stands on its wheels drives out of the wall. (A pinned car can lose its wheel hubs to the cop; that is the pair contact's, not the wall's. A truck that rolled onto its side has no tyre to drive on: under `UPRIGHT_UP_Y` the sim itself takes its springs off.)
          if (!pinned && r.alive && r.upY >= UPRIGHT_UP_Y) expect(r.off, `${JSON.stringify(c)}: stuck, ${r.off.toFixed(2)} m off the wall's face ${RECOVER} s after the hit`).toBeGreaterThanOrEqual(OFF_WALL);
        }
      });
    }
  }
});

describe("given the Havana alley wall and a physics step of 1/80 s (69 cm a step at 55 m/s, more than a panel's thickness)", () => {
  const CASES = [
    { dw: 5, alpha: 45 * D, vdir: -30 * D, speed: 55, steer: 1, ebrake: false },
    { dw: 0, alpha: 60 * D, vdir: 0, speed: 55, steer: -1, ebrake: true },
    { dw: 5, alpha: 0, vdir: 30 * D, speed: 55, steer: 1, ebrake: true },
  ];
  for (const cls of VEHICLE_CLASS_IDS) {
    for (const pinned of [false, true]) {
      it(`when ${pinned ? `a ${cls} pinned by a cop` : `a ${cls}`} drives into the panels at 55 m/s in each of three ways, then no corner ends more than 2 cm past the far face or more than 5 cm inside the slab`, () => {
        const w = alley();
        for (const c of CASES) {
          const r = hit(w, cls, c, pinned, QUIET_HZ);
          expect(r.past, `${JSON.stringify(c)}: ${r.past.toFixed(2)} m past the far face`).toBeLessThan(0.02);
          expect(r.inside, `${JSON.stringify(c)}: left ${r.inside.toFixed(2)} m inside the slab`).toBeLessThan(0.05);
        }
      });
    }
  }
});

/** The start's gap (m) to the near face: on the flat at the wall's foot (level from x = -28). */
const FOOT_GAP = 11;

/**
 * A sedan driven at 40 m/s into the alley wall from `FOOT_GAP`, 3 s in 1/80 s steps (lone cars on or off; a pair parked far off cuts every
 * step to slices): after each course pass, the deepest its masses' face spheres (`faceHits`: half radius; a planted hub is the world pin)
 * stand past the near face (m), and the passes that left one there.
 */
function wreckOnWall(lone: boolean): { deepest: number; passes: number } {
  const w = makeWorld();
  w.race.showLobby("havana");
  const car = makeCar("sedan");
  const cars = [car, ...parkedPair()];
  const world = newWorld(cars);
  world.fine = FINE;
  world.lone = lone;
  const out = { deepest: 0, passes: 0 };
  world.collide = (c, i, h) => {
    w.race.courseHit(c, i, h);
    if (i !== 0 || !car.deform.massActive) return;
    let pen = 0;
    for (const m of car.deform.masses) if (m.dynamic && !(m.hub && !m.popped)) pen = Math.max(pen, NEAR - (m.world.x - m.radius * 0.5));
    if (pen > 0) out.passes++;
    out.deepest = Math.max(out.deepest, pen);
  };
  car.spawnFacing(NEAR + FOOT_GAP, 12, -Math.PI / 2, 40);
  car.velocity.set(-40, 0, 0);
  const input: DriveInput = { throttle: 1, steer: 0, brake: 0, ebrake: false, boost: false };
  for (let s = 0; s < 3 * QUIET_HZ; s++) {
    applyDrive(car, input, COARSE);
    stepWorld(world, COARSE);
    settleStep(cars, COARSE, false);
  }
  for (const c of cars) c.dispose();
  return out;
}

describe("given the Havana alley wall and a sedan driven into it at 40 m/s from the flat at its foot, its wreck left resting on the face", () => {
  it("when it runs lone and when it runs sliced, then every course pass leaves its masses' face spheres out of the wall: the wall meets the wreck's masses, not only its drawn body", () => {
    const left: string[] = [];
    for (const lone of [true, false]) {
      const r = wreckOnWall(lone);
      if (r.passes > 0) left.push(`${lone ? "lone" : "sliced"}: ${r.passes} passes, deepest ${r.deepest.toExponential(3)} m`);
    }
    expect(left, "spheres left in the face").toHaveLength(0);
  });
});

/** The swipe's speed (m/s): it crashes the sedan and leaves its engine running (at 30 m/s and 15° the engine dies, and no gas reaches the wheels). */
const SWIPE_MPS = 28;

/** A sedan at `SWIPE_MPS` on full gas glancing into the alley wall at `angle` (rad) off its face, on `after` from the crash on: its along-nose speed and whether its engine runs, per frame, and the crash's frame. */
function sideswipe(angle: number, after: DriveInput): { speeds: number[]; running: boolean[]; contact: number } {
  const w = alley();
  const car = pooled("sedan");
  const world = newWorld([car]);
  world.collide = (c, i, h) => w.race.courseHit(c, i, h);
  // Running +z along the wall, the nose turned `angle` toward it (−x).
  const yaw = -angle;
  car.spawnFacing(NEAR + 3, WALL_Z[0] + 3, yaw, SWIPE_MPS);
  car.velocity.set(Math.sin(yaw) * SWIPE_MPS, 0, Math.cos(yaw) * SWIPE_MPS);
  const gas: DriveInput = { throttle: 1, steer: 0, brake: 0, ebrake: false, boost: false };
  const speeds: number[] = [];
  const running: boolean[] = [];
  let contact = -1;
  let acc = 0;
  for (let f = 0; f < 2 / FRAME; f++) {
    acc = Math.min(0.05, acc + FRAME);
    while (acc > 1e-5) {
      const h = Math.fround(physicsSlice(acc, sliceSpeed(world.cars)));
      applyDrive(car, contact < 0 ? gas : after, h);
      stepWorld(world, h);
      settleStep(world.cars, h, false);
      acc -= h;
    }
    if (contact < 0 && car.crashed) contact = f;
    speeds.push(car.velocity.x * car.fwdFlat.x + car.velocity.z * car.fwdFlat.z);
    running.push(car.deform.drivetrainAlive);
  }
  return { speeds, running, contact };
}

describe("given the Havana alley wall and a sedan at 28 m/s on full gas sideswiping it at 15°, hard enough to crash it but not to kill its engine", () => {
  it("when the gas stays down through the contact, then within 0.3 s it pulls ahead of the same swipe with the gas lifted", () => {
    const gas = sideswipe(15 * D, { throttle: 1, steer: 0, brake: 0, ebrake: false, boost: false });
    const lifted = sideswipe(15 * D, { throttle: 0, steer: 0, brake: 0, ebrake: false, boost: false });
    expect(gas.contact, "the sedan crashed on the wall").toBeGreaterThanOrEqual(0);
    expect(lifted.contact, "the same frame of crash").toBe(gas.contact);
    const k = gas.contact + Math.round(0.3 / FRAME);
    expect(gas.running[k]! && lifted.running[k]!, "control: the engine still runs 0.3 s after the crash, on the gas and lifted").toBe(true);
    expect(gas.speeds[k]! - lifted.speeds[k]!, `${gas.speeds[k]!.toFixed(2)} m/s on the gas vs ${lifted.speeds[k]!.toFixed(2)} m/s lifted, 0.3 s after the crash`).toBeGreaterThan(0.1);
  });
});
