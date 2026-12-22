import { afterEach, describe, expect, it } from "vitest";
import { CRASH } from "../deform/physics-util.ts";
import { DEG, FRAME, frame, makeCar as probeCar, worldOf } from "./ground-probe.test-util.ts";
import { makeCar, makeWorld, runWall, tickWorld } from "../contact/crash-scenarios.test-util.ts";
import { Ground, setGround } from "../world/ground.ts";
import { SURFACE_IDS, SURFACES, type SurfaceId } from "../world/catalog.ts";
import { SURFACE } from "../world/constants.ts";
import { GRAVITY } from "../kernel/constants.ts";
import type { DeformableCar } from "./car.ts";

/**
 * A wreck's yaw is resisted by its tyres: each hub on the ground carries an equal share of the weight and rubs at
 * Coulomb μ (a tyre `muSlide`, a popped hub's rim `muScuff`), so spinning on the spot the torque is τ = Σ μ (M g / n) r
 * and the angular momentum L falls at τ. The spin is the rigid body's (`car.angular`), the masses riding it.
 */
type Spin = { hitAt: number; elapsed: number };

/** `w0` rad/s of rigid spin about the dynamic masses' centroid, the wreck's clock back at a fresh hit (quiet 0). */
function spinUp(car: DeformableCar, w0: number): { m: number; cx: number; cz: number; inertia: number } {
  const ms = car.deform.masses;
  const dyn = ms.filter((q) => q.dynamic);
  let m = 0;
  let cx = 0;
  let cz = 0;
  for (const q of dyn) {
    m += q.mass;
    cx += q.world.x * q.mass;
    cz += q.world.z * q.mass;
  }
  cx /= m;
  cz /= m;
  let inertia = 0;
  for (const q of dyn) inertia += q.mass * ((q.world.x - cx) ** 2 + (q.world.z - cz) ** 2);
  for (const q of ms) {
    q.vel.x = w0 * (q.world.z - cz);
    q.vel.z = -w0 * (q.world.x - cx);
  }
  car.velocity.set(0, 0, 0);
  car.angular.set(0, w0, 0);
  const clock = car.deform as unknown as Spin;
  clock.hitAt = clock.elapsed;
  return { m, cx, cz, inertia };
}

/** The masses' angular momentum about their centroid. */
function momentum(car: DeformableCar): number {
  const ms = car.deform.masses;
  let x = 0;
  let z = 0;
  let m = 0;
  for (const q of ms) {
    x += q.world.x * q.mass;
    z += q.world.z * q.mass;
    m += q.mass;
  }
  x /= m;
  z /= m;
  let l = 0;
  for (const q of ms) l += q.mass * ((q.world.z - z) * q.vel.x - (q.world.x - x) * q.vel.z);
  return l;
}

/** Coulomb yaw torque of the hubs (all on the ground) for pure spin about (cx, cz). */
function tyreTorque(car: DeformableCar, m: number, cx: number, cz: number): number {
  const hubs = car.deform.masses.filter((q) => q.dynamic && q.hub);
  let tau = 0;
  for (const h of hubs) tau += (h.popped ? CRASH.muScuff : CRASH.muSlide) * ((m * 9.81) / hubs.length) * Math.hypot(h.world.x - cx, h.world.z - cz);
  return tau;
}

describe("given the wreck of a 64 km/h, 40 % overlap wall hit (a popped front hub scraping, three tyres on) with its drivetrain dead and its masses set spinning", () => {
  // The 64 km/h 40 % wall wreck: a popped front hub scraping, three tyres on. Spin set at quiet 0, as a hit leaves it.
  for (const w0 of [2, 4, 6, 9, 12]) {
    it(`when it is spun at ${w0} rad/s, then its angular momentum halves within ±30 % of 0.5 L0/τ and is gone within ×0.5 to ×1.6 of 0.95 L0/τ, as the tyres' Coulomb friction model gives (L0 is the starting momentum, τ the tyres' friction torque)`, () => {
      const car = makeCar();
      runWall(64, 0.4, "front", { car, after: 2.5 });
      car.deform.drivetrainAlive = false;
      const { m, cx, cz } = spinUp(car, w0);
      const tau = tyreTorque(car, m, cx, cz);
      const l0 = momentum(car);
      const w = makeWorld([car], false, false);
      let t = 0;
      let t50 = Infinity;
      let t95 = Infinity;
      for (let f = 0; f < 60 * 4; f++) {
        tickWorld(w, FRAME);
        t += FRAME;
        const l = Math.abs(momentum(car));
        if (t50 === Infinity && l < 0.5 * l0) t50 = t;
        if (t95 === Infinity && l < 0.05 * l0) t95 = t;
      }
      const model50 = (0.5 * l0) / tau;
      const model95 = (0.95 * l0) / tau;
      expect(t50 >= 0.7 * model50 - FRAME && t50 <= 1.3 * model50 + FRAME, `L halved at ${t50.toFixed(2)} s, model ${model50.toFixed(2)} s (τ ${tau.toFixed(0)} N·m)`).toBeTruthy();
      expect(t95 >= 0.5 * model95 - FRAME && t95 <= 1.6 * model95 + FRAME, `L gone at ${t95.toFixed(2)} s, model ${model95.toFixed(2)} s (τ ${tau.toFixed(0)} N·m)`).toBeTruthy();
    });
  }

  it("when it is spun at 9 rad/s and 0.45 s pass, then it still turns, with more than a fifth of its momentum", () => {
    const car = makeCar();
    runWall(64, 0.4, "front", { car, after: 2.5 });
    car.deform.drivetrainAlive = false;
    spinUp(car, 9);
    const l0 = momentum(car);
    const w = makeWorld([car], false, false);
    for (let f = 0; f < 27; f++) tickWorld(w, FRAME);
    expect(car.deform.quietTime(), `quiet ${car.deform.quietTime().toFixed(2)} s: the setup no longer passes the quiet rule`).toBeGreaterThan(0.4);
    expect(Math.abs(momentum(car)), `L ${momentum(car).toFixed(0)} of ${l0.toFixed(0)} after the quiet rule`).toBeGreaterThan(0.2 * l0);
  });
});

/** Level ground of one surface. */
class Plain extends Ground {
  constructor(surface: SurfaceId) {
    super();
    const e = 1e4;
    this.addGrid({ nu: 2, nv: 2, step: 2 * e, stepV: 2 * e, u0: -e, v0: -e, heights: new Float32Array(4), ox: 0, oy: 0, oz: 0, reach: Infinity, surface: SURFACE_IDS.indexOf(surface) });
  }
}

/** The speed (m/s) a dead wreck is sent sliding at, its spin (rad/s) in the spinning cases, and the seconds it is given to stop on grass. */
const SLIDE_MPS = 15;
const SLIDE_SPIN = 3;
const SLIDE_SECONDS = 9;
/** How far a slide's measure may stand off the ratio of the grips (a share of it): the turn a car makes on the way, and its crushed nose's reach to the ground. */
const RATIO_SLACK = 0.15;

/** The wreck of a 30 km/h wall hit, its four tyres on and its drivetrain dead, sent off at `SLIDE_MPS` turning at `spin` on level `surface`: how far (m) it slides to rest and the seconds until half its turn is gone. */
function slideOn(surface: SurfaceId, spin: number): { metres: number; halfTurn: number } {
  const car = makeCar();
  runWall(30, 1, "front", { car, after: 2.5 });
  expect(car.deform.massActive && car.deform.masses.every((m) => !m.popped), "fixture: a wreck on its four tyres").toBe(true);
  car.deform.drivetrainAlive = false;
  setGround(new Plain(surface));
  spinUp(car, spin);
  for (const m of car.deform.masses) m.vel.z += SLIDE_MPS;
  car.velocity.z = SLIDE_MPS;
  car.wake();
  const l0 = momentum(car);
  const from = car.group.position.clone();
  const w = makeWorld([car], false, false);
  let halfTurn = Infinity;
  for (let f = 1; f <= SLIDE_SECONDS / FRAME; f++) {
    tickWorld(w, FRAME);
    if (halfTurn === Infinity && Math.abs(momentum(car)) < 0.5 * Math.abs(l0)) halfTurn = f * FRAME;
  }
  expect(car.velocity.length(), `${surface}: it has stopped (m/s)`).toBeLessThan(0.1);
  return { metres: car.group.position.distanceTo(from), halfTurn };
}

describe("given a wreck with a dead drivetrain, its four tyres on, sent sliding at 15 m/s", () => {
  afterEach(() => setGround(null));

  /** How much less grass holds a tyre than asphalt. */
  const ratio = SURFACES[SURFACE.asphalt].grip / SURFACES[SURFACE.grass].grip;

  it("when it slides straight, then on asphalt it stops in the locked tyres' distance v² / 2μg, and on grass it goes as much farther as the grass grips less", () => {
    const asphalt = slideOn(SURFACE.asphalt, 0).metres;
    const grass = slideOn(SURFACE.grass, 0).metres;
    const locked = SLIDE_MPS ** 2 / (2 * CRASH.muSlide * GRAVITY);
    expect(Math.abs(asphalt / locked - 1), `asphalt: ${asphalt.toFixed(1)} m, locked tyres ${locked.toFixed(1)} m`).toBeLessThan(RATIO_SLACK);
    expect(Math.abs(grass / asphalt / ratio - 1), `grass ${grass.toFixed(1)} m, asphalt ${asphalt.toFixed(1)} m; the grips say ${ratio} times`).toBeLessThan(RATIO_SLACK);
  });

  it("when it slides spinning at 3 rad/s, then on grass it goes farther and takes longer to lose half its turn than on asphalt, both by about the ratio of the grips", () => {
    const asphalt = slideOn(SURFACE.asphalt, SLIDE_SPIN);
    const grass = slideOn(SURFACE.grass, SLIDE_SPIN);
    expect(Math.abs(grass.metres / asphalt.metres / ratio - 1), `grass ${grass.metres.toFixed(1)} m, asphalt ${asphalt.metres.toFixed(1)} m; the grips say ${ratio} times`).toBeLessThan(RATIO_SLACK);
    expect(Math.abs(grass.halfTurn / asphalt.halfTurn / ratio - 1), `half the turn gone in ${grass.halfTurn.toFixed(2)} s on grass, ${asphalt.halfTurn.toFixed(2)} s on asphalt; the grips say ${ratio} times`).toBeLessThan(2 * RATIO_SLACK);
  });
});

/** The plane `heightAt` = x·tan(pitch) (degrees), as wreck-slope.test.ts builds it. */
class Slope extends Ground {
  constructor(pitchDeg: number) {
    super();
    const tp = Math.tan(pitchDeg / DEG);
    const e = 1e4;
    this.addGrid({ nu: 2, nv: 2, step: 2 * e, stepV: 2 * e, u0: -e, v0: -e, heights: new Float32Array([-e * tp, e * tp, -e * tp, e * tp]), ox: 0, oy: 0, oz: 0, reach: Infinity });
  }
}

describe("given a sedan wreck, spun at 6 rad/s after a hit, on flat ground and on a 6.8° slope", () => {
  afterEach(() => setGround(null));

  const sites = [
    { name: "flat ground", pitch: 0 },
    { name: "a 6.8° slope", pitch: 6.8 },
  ] as const;
  for (const { name, pitch } of sites) {
    it(`when it is spun on ${name}, then 5 s on it has no spin (under 1 % of its angular momentum) and no creep (under 1 cm in the last second)`, () => {
      const ground = new Slope(pitch);
      setGround(ground);
      const car = probeCar("sedan");
      car.spawnFacing(0, 0, Math.PI / 2, 0);
      car.group.position.y = ground.heightAt(0, 0, 0);
      const w = worldOf(car);
      const st = { acc: 0 };
      for (let n = 0; n < 30; n++) frame(w, null, st);
      const fw = car.forward;
      car.applyImpact(car.group.position.clone().addScaledVector(fw, 2).setY(car.group.position.y + 0.5), fw.clone().negate(), 20, 12);
      for (let n = 0; n < 60; n++) frame(w, null, st);
      expect(car.crashed && car.deform.massActive, "the hit did not make a wreck").toBeTruthy();
      car.deform.drivetrainAlive = false;
      spinUp(car, 6);
      const l0 = momentum(car);
      const at = car.group.position.clone();
      for (let n = 0; n < 4 * 60; n++) frame(w, null, st);
      at.copy(car.group.position);
      for (let n = 0; n < 60; n++) frame(w, null, st);
      const creep = car.group.position.distanceTo(at);
      const l = momentum(car);
      car.dispose();
      expect(Math.abs(l), `L ${l.toFixed(0)} of ${l0.toFixed(0)} after 5 s`).toBeLessThan(0.01 * l0);
      expect(creep, `crept ${(creep * 100).toFixed(1)} cm in the last second`).toBeLessThan(0.01);
    });
  }
});
