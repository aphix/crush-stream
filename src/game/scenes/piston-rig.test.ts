import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { todoRow } from "../kernel/todo-row.test-util.ts";
import { makeCar } from "../contact/crash-scenarios.test-util.ts";
import { PISTON, PISTON_IDS, PistonRig, type PistonId } from "./piston-rig.ts";
import { regionCrushBands } from "../kernel/physics-core.js";
import { firePiston, pistonLocality, PISTON_FAR, PISTON_STRUCK, type PistonShot, type PistonShotResult } from "./piston-rig.test-util.ts";
import type { DeformMode } from "../deform/deform-rig.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { mass } from "../vehicle/test-support.ts";
import { QUIET_HZ } from "../kernel/constants.ts";
import { must } from "../kernel/must.test-util.ts";

/**
 * Piston rig: eight impactors around a parked car (docs/PISTON_RIG.md).
 *
 * Standard shot: 1500 kg at 40 km/h, rigid face, car free to be shoved (no
 * hold). The rig car is 858 kg, so the car takes ½·μ·v² = 33.7 kJ: an
 * equivalent barrier speed (EBS) of 31.9 km/h. Damage is read in the car frame
 * with the rigid motion fitted out on the particles beyond 1.2 m, 1.5 s after
 * contact. Locality is the extra travel over a 3 km/h tap of the same piston
 * (0.2 kJ), because arming the crash already moves the skin.
 *
 * Real-world anchors (NCAP full-frontal and IIHS side tests): frontal
 * crush at 56 km/h is 350–550 mm dynamic, 250–450 mm static; crush scales
 * with speed (linear spring), so at 32 km/h EBS 0.14–0.26 m static, ≤ 0.31 m
 * dynamic. IIHS side test (1500 kg MDB, 50 km/h): good-rated cars keep 18–43 cm
 * of maximum crush (`IIHS_SIDE_CRUSH`). Footwell / A-pillar Good < 5 cm.
 *
 * `todo` entries are hand-offs to the crash-realism lane: the expectation
 * stays; the measured value is what the current rig does.
 */

const STANDARD: PistonShot = { speedKph: 40, massKg: 1500, hardness: 1, holdCar: false };
const TAP: PistonShot = { ...STANDARD, speedKph: 3 };
const LOCAL_TOL = 0.03;
/** Cabin intrusion target, the same figure the barrier tests use (IIHS rates footwell / A-pillar intrusion under 5 cm Good). */
const CABIN_TOL = 0.06;
/** IIHS side test (1500 kg MDB at 50 km/h): good-rated cars' maximum residual crush, 18–43 cm, median 31 (Brumbelow et al. 2015, doi 10.1080/15389588.2015.1020112). */
const IIHS_SIDE_CRUSH = [0.18, 0.43] as const;

const cache = new Map<string, PistonShotResult>();
const cars = new Map<string, DeformableCar>();
function shoot(id: PistonId, shot: PistonShot = STANDARD, mode: DeformMode = "shape"): PistonShotResult {
  const key = `${mode}|${id}|${JSON.stringify(shot)}`;
  let r = cache.get(key);
  if (!r) {
    const car = makeCar(mode);
    r = firePiston(car, id, shot);
    cache.set(key, r);
    cars.set(key, car);
  }
  return r;
}

/** Deepest inward travel among the particles this piston is aimed at (m). */
function crushOf(r: PistonShotResult): number {
  return Math.max(...r.struck.map((s) => s.inward));
}

const f3 = (n: number) => n.toFixed(3);
const isSide = (id: PistonId) => id === "left" || id === "right";
const isCorner = (id: PistonId) => id.length > 5;

/** Expectations the current rig misses: measured vs expected, and why. Keyed `${piston}:${metric}`. */
const TODO: Partial<Record<string, string>> = {
  // Stage 4 items 1-4 (rigs and strikers) (lever yaw reaches every mass, plan Step 5 item 2): a corner shot spins the car ~1.6 rad/s, the struck nose
  // recedes and the stroke ends early, so a corner grades and loads the cabin differently; closes in Stage 4 item 6 (wreck split) (the rigid
  // chassis owns the yaw, the crush layer takes the normal impulse).
  "frontLeft:cabin": "door 0.066 m vs < 0.06 m (+0.006): lever yaw on the masses; Stage 4 item 6 (wreck split)",
  "frontRight:cabin": "door 0.066 m vs < 0.06 m (+0.006): lever yaw on the masses; Stage 4 item 6 (wreck split)",
  "rearLeft:cabin": "door 0.062 m vs < 0.06 m (+0.002): lever yaw on the masses; Stage 4 item 6 (wreck split)",
  "rearRight:cabin": "door 0.062 m vs < 0.06 m (+0.002): lever yaw on the masses; Stage 4 item 6 (wreck split)",
  "right:cabin": "door 0.082 m vs < 0.06 m (+0.022): the far door closes on the cell as the cabin is shoved sideways; after the plan: hold the far door's rest gap under a sideways shove",
  "left:cabin": "door 0.082 m vs < 0.06 m (+0.022): the far door closes on the cell as the cabin is shoved sideways; after the plan: hold the far door's rest gap under a sideways shove",
  "frontLeft:far-particles": "0.074 m (doorR) vs ≤ 0.03 m: the shove's inertia leaves a permanent set across the whole car; after the plan: take the shove's rigid part out of the masses so the far half keeps its rest shape",
  "front:far-particles": "0.067 m (roof) vs ≤ 0.03 m: the cabin takes a set from the 7 m/s shove; after the plan: take the shove's rigid part out of the masses so the far half keeps its rest shape",
  "frontRight:far-particles": "0.074 m (doorL) vs ≤ 0.03 m: the shove's inertia leaves a permanent set across the whole car; after the plan: take the shove's rigid part out of the masses so the far half keeps its rest shape",
  "right:far-particles": "0.156 m (bumperFR) vs ≤ 0.03 m: a door hit bends the same-side nose; after the plan: take the shove's rigid part out of the masses so the far half keeps its rest shape",
  "rearRight:far-particles": "0.141 m (bumperFL) vs ≤ 0.03 m: a rear-corner hit bends the far front corner; after the plan: take the shove's rigid part out of the masses so the far half keeps its rest shape",
  "rear:far-particles": "0.100 m (tank) vs ≤ 0.03 m: the tank / axle pair moves with the rear crush; after the plan: take the shove's rigid part out of the masses so the far half keeps its rest shape",
  "rearLeft:far-particles": "0.141 m (bumperFR) vs ≤ 0.03 m: a rear-corner hit bends the far front corner; after the plan: take the shove's rigid part out of the masses so the far half keeps its rest shape",
  "left:far-particles": "0.159 m (bumperFL) vs ≤ 0.03 m: a door hit bends the same-side nose; after the plan: take the shove's rigid part out of the masses so the far half keeps its rest shape",
  "frontLeft:far-skin": "0.122 m vs ≤ 0.03 m: follows the far particles; after the plan: take the shove's rigid part out of the masses (the skin follows them)",
  "front:far-skin": "0.082 m vs ≤ 0.03 m: follows the far particles; after the plan: take the shove's rigid part out of the masses (the skin follows them)",
  "frontRight:far-skin": "0.122 m vs ≤ 0.03 m: follows the far particles; after the plan: take the shove's rigid part out of the masses (the skin follows them)",
  "right:far-skin": "0.137 m vs ≤ 0.03 m: the bent nose carries its panels; after the plan: take the shove's rigid part out of the masses (the skin follows them)",
  "rearRight:far-skin": "0.184 m vs ≤ 0.03 m: follows the far particles; after the plan: take the shove's rigid part out of the masses (the skin follows them)",
  "rear:far-skin": "0.119 m vs ≤ 0.03 m: follows the far particles; after the plan: take the shove's rigid part out of the masses (the skin follows them)",
  "rearLeft:far-skin": "0.184 m vs ≤ 0.03 m: follows the far particles; after the plan: take the shove's rigid part out of the masses (the skin follows them)",
  "left:far-skin": "0.137 m vs ≤ 0.03 m: the bent nose carries its panels; after the plan: take the shove's rigid part out of the masses (the skin follows them)",
  "frontLeft:opposite-half": "0.074 m particle / 0.088 m skin vs ≤ 0.03 m; after the plan: take the shove's rigid part out of the masses (the far half keeps its rest shape)",
  "front:opposite-half": "0.065 m particle / 0.082 m skin vs ≤ 0.03 m; after the plan: take the shove's rigid part out of the masses (the far half keeps its rest shape)",
  "frontRight:opposite-half": "0.074 m particle / 0.088 m skin vs ≤ 0.03 m; after the plan: take the shove's rigid part out of the masses (the far half keeps its rest shape)",
  "right:opposite-half": "0.092 m particle / 0.132 m skin vs ≤ 0.03 m; after the plan: take the shove's rigid part out of the masses (the far half keeps its rest shape)",
  "rearRight:opposite-half": "0.141 m particle / 0.125 m skin vs ≤ 0.03 m; after the plan: take the shove's rigid part out of the masses (the far half keeps its rest shape)",
  "rear:opposite-half": "0.064 m particle / 0.074 m skin vs ≤ 0.03 m; after the plan: take the shove's rigid part out of the masses (the far half keeps its rest shape)",
  "rearLeft:opposite-half": "0.141 m particle / 0.125 m skin vs ≤ 0.03 m; after the plan: take the shove's rigid part out of the masses (the far half keeps its rest shape)",
  "left:opposite-half": "0.095 m particle / 0.132 m skin vs ≤ 0.03 m; after the plan: take the shove's rigid part out of the masses (the far half keeps its rest shape)",
  "right:tap-particles": "doorL 0.033 m vs ≤ 0.03 m: arming the masses sags them; after the plan: arm the masses without the sag",
  "left:tap-particles": "doorR 0.033 m vs ≤ 0.03 m: arming the masses sags them; after the plan: arm the masses without the sag",
  "rearRight:tap-particles": "bumperRL 0.074 m vs ≤ 0.03 m: a 0.2 kJ rear-corner tap moves the other rear corner; after the plan: arm the masses without the sag",
  "rearLeft:tap-particles": "bumperRR 0.074 m vs ≤ 0.03 m: a 0.2 kJ rear-corner tap moves the other rear corner; after the plan: arm the masses without the sag",
  "frontLeft:tap-skin": "0.088 m vs ≤ 0.03 m: the nose skin follows the front clusters' fitted pitch from particle noise; after the plan: filter tap particle noise before the cluster fit",
  "front:tap-skin": "0.057 m vs ≤ 0.03 m: cluster-fit rotations from tap particle noise, extrapolated to the bumper skin; after the plan: filter tap particle noise before the cluster fit",
  "frontRight:tap-skin": "0.088 m vs ≤ 0.03 m: cluster-fit rotations from tap particle noise, extrapolated to the bumper skin; after the plan: filter tap particle noise before the cluster fit",
  "right:tap-skin": "0.080 m vs ≤ 0.03 m: cluster-fit rotations from tap particle noise, extrapolated to the bumper skin; after the plan: filter tap particle noise before the cluster fit",
  "rearRight:tap-skin": "0.136 m vs ≤ 0.03 m: the 3-particle rear cluster fits a tilt from the moved rear bumper particles (tap-particles); after the plan: filter tap particle noise before the cluster fit",
  "rear:tap-skin": "0.094 m vs ≤ 0.03 m: cluster-fit rotations from tap particle noise, extrapolated to the bumper skin; after the plan: filter tap particle noise before the cluster fit",
  "rearLeft:tap-skin": "0.136 m vs ≤ 0.03 m: the 3-particle rear cluster fits a tilt from the moved rear bumper particles (tap-particles); after the plan: filter tap particle noise before the cluster fit",
  "left:tap-skin": "0.080 m vs ≤ 0.03 m: cluster-fit rotations from tap particle noise, extrapolated to the bumper skin; after the plan: filter tap particle noise before the cluster fit",
  "front:kill-ebs": "kills at 70 km/h = EBS 55.8 km/h vs (56, 64] km/h: the piston path kills the block at a lower EBS than the barrier path; after the plan: set the piston path's kill speed by the barrier path's",
  "frontLeft:lattice-tap-skin": "0.083 m vs ≤ 0.03 m: the cages follow the tap's particle noise; after the plan: filter tap particle noise before the cage fit",
  "front:lattice-tap-skin": "0.049 m vs ≤ 0.03 m: the cages follow the tap's particle noise; after the plan: filter tap particle noise before the cage fit",
  "frontRight:lattice-tap-skin": "0.083 m vs ≤ 0.03 m: the cages follow the tap's particle noise; after the plan: filter tap particle noise before the cage fit",
  "right:lattice-tap-skin": "0.107 m vs ≤ 0.03 m: the cages follow the tap's particle noise; after the plan: filter tap particle noise before the cage fit",
  "rearRight:lattice-tap-skin": "0.092 m vs ≤ 0.03 m: the cages follow the tap's particle noise; after the plan: filter tap particle noise before the cage fit",
  "rear:lattice-tap-skin": "0.066 m vs ≤ 0.03 m: the cages follow the tap's particle noise; after the plan: filter tap particle noise before the cage fit",
  "rearLeft:lattice-tap-skin": "0.092 m vs ≤ 0.03 m: the cages follow the tap's particle noise; after the plan: filter tap particle noise before the cage fit",
  "left:lattice-tap-skin": "0.108 m vs ≤ 0.03 m: the cages follow the tap's particle noise; after the plan: filter tap particle noise before the cage fit",
};

describe("given the piston rig attached to a parked car (eight impactors, one at each side and corner)", () => {
  it("when the rig is set up, then every piston face rests clear of the paint by its rest gap and its contact plane sits within 0.1 m of the paint", () => {
    const car = makeCar("shape");
    car.spawnFacing(0, 0, 0, 0);
    const rig = new PistonRig(STANDARD);
    rig.attach(car);
    for (const h of rig.heads) {
      expect(Math.abs(h.skinS - h.face(rig.honey) - PISTON.restGap), `${h.id} rest gap`).toBeLessThan(1e-9);
      expect(Math.abs(h.pad), `${h.id} particles sit ${f3(h.pad)} m off the paint`).toBeLessThan(0.1);
    }
  });

  it("when the pistons' directions are read, then corner pistons hit at 45° and the other pistons square on to their side of the car", () => {
    const rig = new PistonRig();
    for (const h of rig.heads) {
      const deg = (Math.atan2(Math.abs(h.nx), Math.abs(h.nz)) * 180) / Math.PI;
      const want = isCorner(h.id) ? 45 : isSide(h.id) ? 90 : 0;
      expect(Math.abs(deg - want), `${h.id} at ${deg.toFixed(1)}°`).toBeLessThan(1e-6);
    }
  });

  it("when the front piston fires a soft honeycomb face (hardness 0.5), then the honeycomb crushes by over 5 cm and the car receives half the energy of a rigid shot, within 1 J", () => {
    const soft = shoot("front", { ...STANDARD, hardness: 0.5 });
    expect(soft.faceSet, `honeycomb crushed ${f3(soft.faceSet)} m`).toBeGreaterThan(0.05);
    expect(Math.abs(soft.energy - shoot("front").energy * 0.5), `car energy ${soft.energy.toFixed(0)} J`).toBeLessThan(1);
  });

  it("when the car is held in the rig instead of free to be shoved, then it slides under 0.5 m and under a fifth of the free slide, takes over twice the energy and crushes deeper", () => {
    const held = shoot("front", { ...STANDARD, holdCar: true });
    const free = shoot("front");
    expect(held.shove, `held car slid ${f3(held.shove)} m`).toBeLessThan(0.5);
    expect(free.shove, `free car slid ${f3(free.shove)} m vs held ${f3(held.shove)} m`).toBeGreaterThan(held.shove * 5);
    expect(held.energy, `held ${held.energy.toFixed(0)} J vs free ${free.energy.toFixed(0)} J`).toBeGreaterThan(free.energy * 2);
    expect(crushOf(held), `held crush ${f3(crushOf(held))} vs free ${f3(crushOf(free))}`).toBeGreaterThan(crushOf(free));
  });
});

/** The rear bumper cover's end on the `side` (+1 right, -1 left) as posed, car frame: its mesh's widest point that way. */
function coverEnd(car: DeformableCar, side: 1 | -1): THREE.Vector3 {
  const group: THREE.Object3D = car["bumperR"];
  const mesh = group.children.find((o): o is THREE.Mesh => o instanceof THREE.Mesh);
  must(mesh, "the rear bumper's drawn mesh");
  mesh.geometry.computeBoundingBox();
  const box = mesh.geometry.boundingBox;
  must(box, "its bounds");
  group.updateMatrix();
  return new THREE.Vector3(side > 0 ? box.max.x : box.min.x, 0, 0).applyMatrix4(group.matrix);
}

/** A rear-corner shot the cover survives (1500 kg steel at 35 km/h: the standard 40 km/h tears it off). */
const COVER_SHOT: PistonShot = { ...STANDARD, speedKph: 35 };

/** The car `shoot` kept for piston `id`'s `shot`. */
function shotCar(id: PistonId, shot: PistonShot): DeformableCar {
  shoot(id, shot);
  const car = cars.get(`shape|${id}|${JSON.stringify(shot)}`);
  must(car, `${id}'s car`);
  return car;
}

/** How far (m) the rear cover's `side` end and the `corner` particle went in along the car under `id`'s cover shot, over its 3 km/h tap (both posed alike). */
function coverAndCorner(id: PistonId, side: 1 | -1, corner: string): { end: number; corner: number; car: DeformableCar } {
  const car = shotCar(id, COVER_SHOT);
  const tap = shotCar(id, TAP);
  const z = (c: DeformableCar): number => {
    const m = c.deform.masses.find((q) => q.name === corner);
    must(m, corner);
    return m.local.z;
  };
  return { end: coverEnd(car, side).z - coverEnd(tap, side).z, corner: z(car) - z(tap), car };
}

describe("given a parked car whose rear corner a piston shoots hard but not hard enough to tear the bumper cover off", () => {
  it("when the rearRight and rearLeft pistons fire, then the cover's struck end goes in as far as the struck corner, within 15 %", () => {
    for (const [id, side, corner] of [["rearRight", 1, "bumperRR"], ["rearLeft", -1, "bumperRL"]] as const) {
      const { end, corner: cornerIn, car } = coverAndCorner(id, side, corner);
      expect(car["parts"].find((p) => p.name === "bumperR")?.detached, `${id}: the cover came off`).toBe(false);
      expect(Math.abs(end - cornerIn), `${id}: cover end in ${f3(end)} m, ${corner} in ${f3(cornerIn)} m`).toBeLessThanOrEqual(0.15 * cornerIn);
    }
  });

  it("when the rearRight and rearLeft pistons fire, then the two covers are drawn as mirror images: the same squash and the struck ends equally far in, to 5 mm", () => {
    const right = coverAndCorner("rearRight", 1, "bumperRR");
    const left = coverAndCorner("rearLeft", -1, "bumperRL");
    const r: THREE.Object3D = right.car["bumperR"];
    const l: THREE.Object3D = left.car["bumperR"];
    expect(Math.abs(r.scale.z - l.scale.z), `squash right ${f3(r.scale.z)} left ${f3(l.scale.z)}`).toBeLessThanOrEqual(0.005);
    expect(Math.abs(right.end - left.end), `struck end in: right ${f3(right.end)} m, left ${f3(left.end)} m`).toBeLessThanOrEqual(0.005);
  });
});

describe("given a parked car and any one piston firing the standard shot (1500 kg, 40 km/h, rigid face, car free to be shoved)", () => {
  for (const id of PISTON_IDS) {
    todoRow(`when the ${id} piston fires, then the struck particles go in by the depth expected for that piston (corner bumper at least 0.12 m and the wing behind it neither pushed out nor deeper, doors at least 0.12 m, front and rear even left to right)`, TODO[`${id}:struck`], () => {
      const r = shoot(id);
      expect(r.contacted, "never touched").toBeTruthy();
      const got = r.struck.map((s) => `${s.name}=${f3(s.inward)}`).join(" ");
      if (isCorner(id)) {
        // A flat face crushes a point d behind the struck tip by max(0, travel − d); the wing sits 0.44 m back along the hit, past
        // this shot's travel, so it is neither pushed out (beyond the fit frame's LOCAL_TOL) nor in deeper. Rear corners have no wing.
        const [bumper, wing] = r.struck;
        expect(bumper!.inward, `${got}: corner bumper < 0.12 m`).toBeGreaterThanOrEqual(0.12);
        if (wing) expect(wing.inward > -LOCAL_TOL && wing.inward < bumper!.inward, `${got}: wing pushed out or in deeper than the bumper`).toBeTruthy();
      } else if (isSide(id)) {
        expect(r.struck[0]!.inward, `${got}: door < 0.12 m (IIHS band scaled to 40 km/h)`).toBeGreaterThanOrEqual(0.12);
      } else {
        const [l, rr] = r.struck;
        const min = id === "front" ? 0.14 : 0.11;
        expect(l!.inward >= min && rr!.inward >= min, `${got}: < ${min} m`).toBeTruthy();
        expect(l!.inward <= 0.31 && rr!.inward <= 0.31, `${got}: past the 0.31 m dynamic bound`).toBeTruthy();
        expect(Math.abs(l!.inward - rr!.inward), `${got}: L/R lopsided`).toBeLessThanOrEqual(0.03);
      }
    });

    it(`when the ${id} piston fires, then the paint at the struck point dents with the particles (by at least 5 cm, at least 4 cm at the corners)`, () => {
      const l = pistonLocality(shoot(id), shoot(id, TAP));
      // Corner floor re-pinned to 0.04 after the yaw-frame fix (0.046 measured; 0.05 was set on the ratcheting frame).
      const floor = isCorner(id) ? 0.04 : 0.05;
      expect(l.dent, `paint within 0.3 m went in ${f3(l.dent)} m`).toBeGreaterThanOrEqual(floor);
    });
  }

  it("when the mirrored pistons fire (frontLeft and frontRight, rearLeft and rearRight, left and right), then each pair crushes the car by the same depth within 5 mm", () => {
    const pairs = [
      { a: "frontLeft", b: "frontRight" },
      { a: "rearLeft", b: "rearRight" },
      { a: "left", b: "right" },
    ] as const;
    for (const { a, b } of pairs) {
      expect(Math.abs(crushOf(shoot(a)) - crushOf(shoot(b))), `${a} ${f3(crushOf(shoot(a)))} vs ${b} ${f3(crushOf(shoot(b)))}`).toBeLessThan(0.005);
    }
  });

  it(`when the frontLeft piston fires, then the tank, the rear axle and the far rear bumper move along the hit, in the car's own frame, by no more than the ${LOCAL_TOL} m allowed what stays put, while the struck bumper goes in by at least 0.12 m`, () => {
    const struck = shoot("frontLeft").struck[0]!;
    const car = cars.get(`shape|frontLeft|${JSON.stringify(STANDARD)}`);
    must(car, "the shot car");
    const head = new PistonRig().head("frontLeft");
    const moved = ["tank", "axleR", "bumperRR"].map((name) => {
      const m = mass(car.deform, name);
      return { name, along: (m.local.x - m.rest.x) * head.nx + (m.local.z - m.rest.z) * head.nz };
    });
    expect(struck.inward, `${struck.name} went in ${f3(struck.inward)} m`).toBeGreaterThanOrEqual(0.12);
    for (const m of moved) expect(m.along, `${moved.map((each) => `${each.name} ${f3(each.along)}`).join(" ")} m along the hit: ${m.name}`).toBeLessThanOrEqual(LOCAL_TOL);
  });

  it(`when the left and right pistons fire 1500 kg at 50 km/h (the IIHS side-impact test), then each dents the door by ${IIHS_SIDE_CRUSH[0]}–${IIHS_SIDE_CRUSH[1]} m`, () => {
    for (const id of ["left", "right"] as const) {
      const door = shoot(id, { ...STANDARD, speedKph: 50 }).struck[0]!.inward;
      expect(door >= IIHS_SIDE_CRUSH[0] && door <= IIHS_SIDE_CRUSH[1], `${id} door ${f3(door)} m`).toBeTruthy();
    }
  });
});

describe(`given a parked car and any one piston firing the standard shot, judged on the parts of the car more than ${PISTON_FAR} m away by their extra movement over a 3 km/h tap of the same piston (allowed ${LOCAL_TOL} m)`, () => {
  for (const id of PISTON_IDS) {
    const loc = () => pistonLocality(shoot(id), shoot(id, TAP));
    todoRow(`when the ${id} piston fires, then the far particles stay put`, TODO[`${id}:far-particles`], () => {
      const l = loc();
      expect(l.farParticle, `${l.farParticleName} moved ${f3(l.farParticle)} m`).toBeLessThanOrEqual(LOCAL_TOL);
    });
    todoRow(`when the ${id} piston fires, then the far skin stays put`, TODO[`${id}:far-skin`], () => {
      expect(loc().farSkin, `far skin moved ${f3(loc().farSkin)} m`).toBeLessThanOrEqual(LOCAL_TOL);
    });
    todoRow(`when the ${id} piston fires, then the half of the car opposite the piston stays put`, TODO[`${id}:opposite-half`], () => {
      const l = loc();
      expect(l.oppositeParticle <= LOCAL_TOL && l.oppositeSkin <= LOCAL_TOL, `particle ${f3(l.oppositeParticle)} skin ${f3(l.oppositeSkin)}`).toBeTruthy();
    });
    todoRow(`when the ${id} piston fires, then cabin intrusion stays under ${CABIN_TOL} m, except at the struck door`, TODO[`${id}:cabin`], () => {
      const r = shoot(id);
      const doors = id === "left" ? [r.doorR] : id === "right" ? [r.doorL] : [r.doorL, r.doorR];
      for (const d of doors) expect(d, `door ${f3(d)} m (target < ${CABIN_TOL} m)`).toBeLessThanOrEqual(CABIN_TOL);
      expect(r.roof, `roof ${f3(r.roof)} m (target < ${CABIN_TOL} m)`).toBeLessThanOrEqual(CABIN_TOL);
    });
  }
});

describe("given a parked car and any one piston fired as a 3 km/h tap (0.2 kJ) that only arms the crash", () => {
  for (const id of PISTON_IDS) {
    todoRow(`when the ${id} piston taps, then no body particle moves`, TODO[`${id}:tap-particles`], () => {
      const r = shoot(id, TAP);
      expect(r.farParticle, `${r.farParticleName} moved ${f3(r.farParticle)} m`).toBeLessThanOrEqual(LOCAL_TOL);
      for (const s of r.struck) expect(Math.abs(s.inward), `${s.name} ${f3(s.inward)} m`).toBeLessThanOrEqual(LOCAL_TOL);
    });
    todoRow(`when the ${id} piston taps, then no skin moves`, TODO[`${id}:tap-skin`], () => {
      const r = shoot(id, TAP);
      expect(r.farSkin, `far skin moved ${f3(r.farSkin)} m (panels ${f3(r.farBodySkin)} m)`).toBeLessThanOrEqual(LOCAL_TOL);
      expect(Math.abs(r.skinInward), `struck paint moved ${f3(r.skinInward)} m`).toBeLessThanOrEqual(LOCAL_TOL);
    });
  }
});

/** Front/rear/corner rows every 10 km/h; the side rows every 5 (their fit row is re-expressed below). */
const SPEEDS = [20, 30, 40, 50, 60, 70, 80];
const SIDE_SPEEDS = [20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80];
/** Float floor (m) on the door's crush comparisons: 10 µm. The door's local position round-trips through the group's world matrix; the readings differ by ≤ 3 µm. */
const EXACT = 1e-5;
/** The door's crush against the cell (m) once its stroke is spent: its crush band's cap (`regionCrushBands`), measured from the cell it rides on. */
const DOOR_CAP = regionCrushBands("doorL").max;

/**
 * Inward crush (m) of a side piston's door against the passenger cell, no rigid fit. The drawn car is skinned from the masses, so
 * the cloud's offset from the body's origin (the seat the body follows the cell with) is invisible: the crush the player sees is
 * the door's travel from where it sits against the cell at rest.
 */
function doorCrush(id: "left" | "right", kph: number): number {
  const shot = { ...STANDARD, speedKph: kph };
  shoot(id, shot);
  const car = cars.get(`shape|${id}|${JSON.stringify(shot)}`)!;
  const door = car.deform.masses.find((m) => m.name === (id === "left" ? "doorL" : "doorR"))!;
  const cell = car.deform.masses.find((m) => m.name === "cell")!;
  return -Math.sign(door.rest.x) * (door.local.x - cell.local.x - (door.rest.x - cell.rest.x));
}

describe("given a parked car and pistons firing 1500 kg rigid shots of growing severity, to see how crush and the drivetrain kill respond", () => {
  for (const id of PISTON_IDS) {
    const side = id === "left" || id === "right";
    const speeds = side ? SIDE_SPEEDS : SPEEDS;
    todoRow(`when the ${id} piston fires at ${speeds.join("/")} km/h, then crush never shrinks as the energy grows`, TODO[`${id}:monotonic`], () => {
      const row = speeds.map((kph) => crushOf(shoot(id, { ...STANDARD, speedKph: kph })));
      const msg = `crush by speed ${row.map(f3).join(" ")}`;
      let strictEnd = row.length;
      if (side) {
        const doors = speeds.map((kph) => doorCrush(id, kph));
        const dmsg = `door crush against the cell by speed ${doors.map((d) => d.toFixed(4)).join(" ")} (never shrinks, caps at ${DOOR_CAP.toFixed(4)})`;
        for (let i = 1; i < doors.length; i++) expect(doors[i]!, dmsg).toBeGreaterThanOrEqual(doors[i - 1]! - EXACT);
        // Once the door has spent its stroke it sits at its cap; the fit row is a rigid-fit reading over the far particles, so
        // it is held to IIHS side intrusion (≥ 0.20 m) there and not asserted monotonic.
        const plateauAt = doors.findIndex((d) => d >= DOOR_CAP - EXACT);
        if (plateauAt >= 0) {
          strictEnd = plateauAt + 1;
          for (let i = plateauAt; i < doors.length; i++) {
            expect(Math.abs(doors[i]! - DOOR_CAP), dmsg).toBeLessThanOrEqual(EXACT);
            expect(row[i]!, msg).toBeGreaterThanOrEqual(0.2);
          }
        }
        expect(plateauAt, dmsg).toBeGreaterThanOrEqual(0);
      }
      for (let i = 1; i < strictEnd; i++) expect(row[i]!, msg).toBeGreaterThanOrEqual(row[i - 1]! - 0.005);
    });
  }

  for (const id of ["front", "left", "frontLeft"] as const) {
    it(`when the ${id} piston fires a honeycomb face (hardness 0.5) instead of steel at the same speed, then it crushes the car at least 2 cm less`, () => {
      const steel = crushOf(shoot(id));
      const soft = crushOf(shoot(id, { ...STANDARD, hardness: 0.5 }));
      expect(soft, `soft ${f3(soft)} vs steel ${f3(steel)}`).toBeLessThan(steel - 0.02);
    });
  }

  /** Lowest speed (2 km/h resolution, 1500 kg rigid) that kills the drivetrain, or null up to 150 km/h. */
  function killSpeed(id: PistonId): number | null {
    for (let kph = 30; kph <= 150; kph += 10) {
      if (shoot(id, { ...STANDARD, speedKph: kph }).drivetrainAlive) continue;
      for (let k = kph - 8; k < kph; k += 2) if (!shoot(id, { ...STANDARD, speedKph: k }).drivetrainAlive) return k;
      return kph;
    }
    return null;
  }

  it("when the front piston's speed is raised in steps up to 150 km/h, then a hard enough shot kills the drivetrain", () => {
    const k = killSpeed("front");
    expect(k != null, "front-middle never killed it up to 150 km/h").toBeTruthy();
  });

  todoRow("when the front piston's kill speed is found, then it sits at the barrier path's kill equivalent speed (alive at 56 km/h, dead at 64 km/h)", TODO["front:kill-ebs"], () => {
    const k = killSpeed("front")!;
    const ebsKph = shoot("front", { ...STANDARD, speedKph: k }).ebs * 3.6;
    expect(ebsKph > 56 && ebsKph <= 64, `kills at ${k} km/h = EBS ${ebsKph.toFixed(1)} km/h`).toBeTruthy();
  });

  for (const id of ["rear", "left", "right", "rearLeft", "rearRight"] as const) {
    it(`when the ${id} piston fires at the front piston's kill speed, then the drivetrain is still alive`, () => {
      const k = killSpeed("front")!;
      expect(shoot(id, { ...STANDARD, speedKph: k }).drivetrainAlive, `dead at ${k} km/h`).toBe(true);
    });
  }

  for (const id of ["frontLeft", "frontRight"] as const) {
    todoRow(`when the ${id} piston's kill speed is found, then a corner needs at least the front piston's kill speed to kill the drivetrain`, TODO[`${id}:corner-kill`], () => {
      const front = killSpeed("front")!;
      const corner = killSpeed(id);
      expect(corner == null || corner >= front, `corner kills at ${corner} km/h, front-middle at ${front} km/h`).toBeTruthy();
    });
  }
});

describe("given a car in lattice deform mode and any one piston firing the standard shot or a 3 km/h tap", () => {
  for (const id of PISTON_IDS) {
    it(`when the ${id} piston fires the standard shot, then the struck particles go in by at least 0.11 m`, () => {
      const r = shoot(id, STANDARD, "lattice");
      for (const s of r.struck.slice(0, isCorner(id) ? 1 : 2)) expect(s.inward, `${s.name} ${f3(s.inward)} m`).toBeGreaterThanOrEqual(0.11);
    });
    todoRow(`when the ${id} piston fires a 3 km/h tap, then no skin moves`, TODO[`${id}:lattice-tap-skin`], () => {
      const r = shoot(id, TAP, "lattice");
      expect(r.farSkin, `far skin moved ${f3(r.farSkin)} m (panels ${f3(r.farBodySkin)} m)`).toBeLessThanOrEqual(LOCAL_TOL);
    });
  }
});

describe("given the piston rig's table of which particles each piston strikes", () => {
  it("when it is checked against the particle names of a front shot, then every particle it names for every piston is a real particle of the car", () => {
    const names = new Set(shoot("front").names);
    for (const id of PISTON_IDS) for (const n of PISTON_STRUCK[id]) expect(names.has(n), `${id}: ${n}`).toBeTruthy();
  });
});

describe("given a shape-deform-mode car at squash setting 0.32 and at 0.4, struck by all the pistons at once", () => {
  // ContactParity cleared `bidirectional` / `deepCrush` 0.25 s after an end stopped being struck, and
  // clampLocal then clamped the squeezed shape back to one-ended limits: after fire("all") the bumpers
  // sprang 0.2–0.8 m back out within a second.
  it("when every piston head has left, then no particle's crush shrinks by more than the 0.08 m springback", () => {
    for (const squash of [0.32, 0.4]) {
      const car = makeCar("shape", squash);
      car.spawnFacing(0, 0, 0, 0);
      const rig = new PistonRig();
      rig.attach(car);
      rig.fire("all");
      const d = car.deform;
      const cell = d.masses.find((m) => m.name === "cell")!;
      // Crush = change of the particle's distance to the cell: free of the group frame, which a squeeze
      // pins at the origin and whose pitch snaps level when the wreck plants.
      const rel = (m: (typeof d.masses)[number]) => Math.abs(m.local.distanceTo(cell.local) - m.rest.distanceTo(cell.rest));
      let at: number[] | null = null;
      let touched = false;
      let worst = "";
      let drop = 0;
      for (let f = 0; f < 60 * 4; f++) {
        for (let s = 0; s < 2; s++) {
          rig.step(1 / QUIET_HZ);
          car.afterContacts(1 / QUIET_HZ);
          car.stepBreakage(1 / QUIET_HZ);
        }
        car.updateSkin();
        const touching = rig.heads.some((h) => h.touching);
        touched ||= touching;
        const crush = d.masses.map((m) => (m.hub ? 0 : rel(m)));
        if (!at) {
          if (touched && !touching) at = crush;
          continue;
        }
        for (const [i, c] of crush.entries()) {
          if (at![i]! - c > drop) {
            drop = at![i]! - c;
            worst = `${d.masses[i]!.name} ${(at![i]! * 1000).toFixed(0)} → ${(c * 1000).toFixed(0)} mm`;
          }
        }
      }
      expect(at, `squash ${squash}: the heads never ${touched ? "left" : "touched"}`).toBeTruthy();
      expect(drop, `squash ${squash}: ${worst} after the heads left`).toBeLessThanOrEqual(0.08);
    }
  });
});
