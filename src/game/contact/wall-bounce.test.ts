import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { FREEWHEEL, launch, makeCar, makeWorld, relaunchDamaged, runWall, tickWorld } from "./crash-scenarios.test-util.ts";
import { faceDepth, faceExit } from "./body-face.ts";
import { bodyHit, makeBox, solidFace, strikeCar, type ContactBox } from "./external-contact.ts";
import { propContact } from "./prop-contact.ts";
import { makeCar as classCar } from "../vehicle/ground-probe.test-util.ts";
import { solidsOf } from "../world/placements.ts";
import { wallBounce } from "./pair-contact.ts";
import { FINE_HZ, QUIET_HZ } from "../kernel/constants.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { wreckCentre } from "../vehicle/car-air.ts";
import { CAGE_STEP } from "../vehicle/car-cage.ts";
import { cageLift } from "../vehicle/car-cage-rig.ts";
import { JerseyBarrier } from "../scenes/engine-props.ts";
import { OUTLINE_REACH, outlineOf } from "./cage-outline.ts";
import { BARRIER_TOP } from "./sat.ts";

// A light touch of a running car on a fixed face pushes it out and, where the face and the tyres hold it, back along the face the way it
// came in: never further along the face than the car itself moved along it in the slice.

const H = 1 / FINE_HZ;
/** The wall: its face on z = 0, facing +z toward the car. */
const NX = 0;
const NZ = 1;

/** A sedan at (0, z) facing +z, moving at (vx, vz), its tyres' sideways grip `hold` left, pushed out of a `pen` deep overlap; returns how far it moved along the face (x). */
function bounce(z: number, vx: number, vz: number, hold: number, pen: number): number {
  const car = makeCar();
  launch(car, 0, z, 0, vx, vz);
  car.drive.hold = hold;
  const face = solidFace(makeBox(), NX, NZ, 0, 0, 0, z, 10, 1);
  const x0 = car.group.position.x;
  wallBounce(car, face, NX, NZ, pen, H, false);
  return car.group.position.x - x0;
}

describe("given a running sedan touching a wall face lightly, its tyres holding its sideways speed", () => {
  it("when it is all but stopped and turned a corner 1.5 cm into the face (closing 1e-5 m/s, 3e-4 m/s along it), then the push out moves it along the face no further than it moved along it in the slice", () => {
    const along = 3e-4;
    const moved = bounce(2.3, -along, -1e-5, 1, 0.015);
    // `along0 · pen / closing` put a stopped cop 0.45 m a frame along a wall into its stakeout partner (Dam Spine seed 1).
    expect(Math.abs(moved), `moved ${moved.toExponential(3)} m along the face; it moved ${(along * H).toExponential(3)} m along it in the slice`).toBeLessThanOrEqual(along * H * (1 + 1e-9));
  });

  it("when it drove into the face at 30° and 10 m/s this slice, then it is put back along the face by exactly the slice's move along it", () => {
    const vx = -10 * Math.sin(Math.PI / 3);
    const vz = -10 * Math.cos(Math.PI / 3);
    const moved = bounce(2.3, vx, vz, 20, -vz * H);
    expect(Math.abs(moved - -vx * H), `moved ${moved.toExponential(4)} m back along the face, the slice moved it ${(vx * H).toExponential(4)}`).toBeLessThan(1e-9);
  });
});

/** The solid's open end faces +x; the wreck stands beyond it and drives -x into it. */
const END_NX = 1;
const INTO_END_MPS = 15;
/** How far (m) the wreck's drawn door stands past the end plane: deeper than a wreck's skin on a face (`WALL_SKIN`), short of its masses' face spheres. */
const PAST_END = 0.04;
/** Turns a side-hit wreck's door 75° off its nose (where its drawn body stands 7.5 cm past its masses' face spheres) onto the end. */
const DOOR_ON_END = (-11 * Math.PI) / 12;
const SOLID_HALF_SPAN = 2;
const SOLID_HALF_THICK = 1;

/** The turn on the spot (rad/s) that sweeps the door into a face: the derby wreck's while its nose swept a tyre stack's face (3.6-4.5 rad/s). */
const TURN_RAD_S = 4;
/** The most of the deepest vertex's closing on the face that one slice's plastic impulse may leave: it stops the vertex dead (the centre takes the rest as recoil). */
const SWEEP_LEFT = 0.2;

/** The body's lead vertex toward -x (plan point, world axes from the car's origin), over the cage's drawn vertices. */
function doorLead(car: DeformableCar): { leadX: number; leadZ: number } {
  const { pos, panelOn } = car.cage.fields;
  const { vertexCount, vertexGroup } = car.cage.style;
  const r = car.rightFlat;
  const f = car.fwdFlat;
  let leadX = Infinity;
  let leadZ = 0;
  for (let k = 0; k < vertexCount; k++) {
    const group = vertexGroup[k]!;
    if (group > 0 && panelOn[group - 1] === 0) continue;
    const x = r.x * pos[k * 3]! + f.x * pos[k * 3 + 2]!;
    if (x >= leadX) continue;
    leadX = x;
    leadZ = r.z * pos[k * 3]! + f.z * pos[k * 3 + 2]!;
  }
  return { leadX, leadZ };
}

/** A side-hit sedan wreck at the origin moving at `vx` m/s along x, its drawn door the body's lead toward -x: the wreck and the door's plan point. */
function sideHitWreck(vx: number): { car: DeformableCar; leadX: number; leadZ: number } {
  const car = makeCar();
  runWall(30, 1, "side", { car });
  relaunchDamaged(car, 0, 0, DOOR_ON_END, vx, 0);
  return { car, ...doorLead(car) };
}

/** A side-hit sedan wreck at the origin driving into the open end of a solid, its drawn body `PAST_END` round the end at its middle. */
function wreckAtOpenEnd(): { car: DeformableCar; face: ContactBox } {
  const { car, leadX, leadZ } = sideHitWreck(-INTO_END_MPS * END_NX);
  const endX = leadX + PAST_END;
  const face = solidFace(makeBox(), 0, 1, endX - SOLID_HALF_SPAN, leadZ + SOLID_HALF_THICK, endX - SOLID_HALF_SPAN, 0, SOLID_HALF_SPAN, SOLID_HALF_THICK);
  face.openEnds = true;
  return { car, face };
}

/** Turns `car` on the spot at `TURN_RAD_S` about its masses' centre, toward the -x side where the lead vertex (plan z `leadZ`) stands. */
function turnOnTheSpot(car: DeformableCar, leadZ: number): void {
  const centre = wreckCentre(car).clone().applyQuaternion(car.group.quaternion).add(car.group.position);
  const turn = leadZ > centre.z ? -TURN_RAD_S : TURN_RAD_S;
  for (const m of car.deform.masses) if (m.dynamic) m.vel.set(turn * (m.world.z - centre.z), 0, -turn * (m.world.x - centre.x));
  car.angular.set(0, turn, 0);
}

/** The side-hit wreck at rest turning at `TURN_RAD_S` about its masses' centre, the turn sweeping its door into the face of a solid on its -x side that the door stands `PAST_END` through. */
function turningWreckAtFace(): { car: DeformableCar; face: ContactBox } {
  const { car, leadX, leadZ } = sideHitWreck(0);
  turnOnTheSpot(car, leadZ);
  const faceX = leadX + PAST_END;
  return { car, face: solidFace(makeBox(), END_NX, 0, faceX, 0, faceX, 0, SOLID_HALF_SPAN, SOLID_HALF_THICK) };
}

/** How far (m) the lead mass's face sphere stands inside the face of `turningSedanOnFace`. */
const MASS_IN = 0.02;
/** A quiet step's: the 1/80 s step a car at 55 m/s crosses a panel's thickness in. */
const BIG_STEP = 1 / QUIET_HZ;

/** An undamaged armed sedan at rest, its door toward -x, turning at `TURN_RAD_S`; the face on its -x side has its lead mass `MASS_IN` m inside it, so the drawn door stands through it by more. */
function turningSedanOnFace(): { car: DeformableCar; face: ContactBox } {
  const car = makeCar();
  launch(car, 0, 0, DOOR_ON_END, 0, 0);
  car.deform.armMasses(car.group, car.velocity, car.angular);
  car.crashed = true;
  turnOnTheSpot(car, doorLead(car).leadZ);
  const massLead = Math.min(...car.deform.masses.filter((m) => m.dynamic).map((m) => m.world.x - m.radius * 0.5));
  const faceX = massLead + MASS_IN;
  return { car, face: solidFace(makeBox(), END_NX, 0, faceX, 0, faceX, 0, SOLID_HALF_SPAN, SOLID_HALF_THICK) };
}

/** The speed (m/s) of the drawn body's deepest vertex (the last `faceDepth`'s, `faceExit`) along the unit (nx, nz): the centre's and the whole spin's. Negative closes on the face. */
function vertexAlong(car: DeformableCar, nx: number, nz: number): number {
  const centre = wreckCentre(car).clone().applyQuaternion(car.group.quaternion);
  const arm = new THREE.Vector3(faceExit.offX - centre.x, faceExit.offY - centre.y, faceExit.offZ - centre.z);
  const point = new THREE.Vector3().crossVectors(car.angular, arm).add(car.velocity);
  return point.x * nx + point.z * nz;
}

describe("given a side-hit sedan wreck driving at 15 m/s into the open end of a 2 m thick solid (a monument's arm), its drawn door 4 cm round the end and no mass on the solid", () => {
  it("when the slice shoves it out round the end, then neither its body nor any of its masses keeps speed into the end", () => {
    const { car, face } = wreckAtOpenEnd();
    const endX = face.x + SOLID_HALF_SPAN;
    const massLead = Math.min(...car.deform.masses.filter((m) => m.dynamic).map((m) => m.world.x - m.radius * 0.5));
    expect(massLead, `a mass's face sphere reaches ${(endX - massLead).toFixed(3)} m past the end`).toBeGreaterThan(endX);
    const depth = faceDepth(car, face);
    expect(Math.abs(depth - PAST_END) < 1e-6 && Math.abs(faceExit.nx - END_NX) < 1e-9, `drawn body ${depth.toFixed(3)} m in, out along (${faceExit.nx.toFixed(2)}, ${faceExit.nz.toFixed(2)})`).toBeTruthy();
    const x0 = car.group.position.x;
    wallBounce(car, face, END_NX, 0, PAST_END, H, false);
    expect(car.deform.faceContacts, "a mass met the solid: its exchange held the wreck").toBe(0);
    expect(car.group.position.x, "the slice shoved the wreck out round the end").toBeGreaterThan(x0);
    // `strikeCar` reads no closing on the end (square to the face's normal): the shove alone holds the wreck.
    const worstMass = Math.min(...car.deform.masses.filter((m) => m.dynamic).map((m) => m.vel.x * END_NX));
    expect(car.velocity.x * END_NX, `body ${car.velocity.x.toFixed(2)} m/s into the end`).toBeGreaterThanOrEqual(-1e-9);
    expect(worstMass, `a mass ${worstMass.toFixed(2)} m/s into the end`).toBeGreaterThanOrEqual(-1e-9);
  });
});

describe(`given a side-hit sedan wreck turning on the spot at ${TURN_RAD_S} rad/s, the turn sweeping its drawn door 4 cm through a solid's face (a tyre stack) with no mass on the solid`, () => {
  it("when the slice shoves it out through the face, then the face takes the turn's sweep of the door into it", () => {
    const { car, face } = turningWreckAtFace();
    const massLead = Math.min(...car.deform.masses.filter((m) => m.dynamic).map((m) => m.world.x - m.radius * 0.5));
    expect(massLead, `a mass's face sphere reaches ${(face.x + SOLID_HALF_THICK - massLead).toFixed(3)} m into the solid`).toBeGreaterThan(face.x + SOLID_HALF_THICK);
    const depth = faceDepth(car, face);
    expect(Math.abs(depth - PAST_END) < 1e-6 && !faceExit.atEnd, `drawn body ${depth.toFixed(3)} m in, ${faceExit.atEnd ? "round the end" : "through the face"}`).toBeTruthy();
    const closingBefore = vertexAlong(car, END_NX, 0);
    expect(closingBefore, `the turn moves the door out of the face at ${closingBefore.toFixed(2)} m/s`).toBeLessThan(0);
    const x0 = car.group.position.x;
    wallBounce(car, face, END_NX, 0, PAST_END, H, false);
    expect(car.deform.faceContacts, "a mass met the solid: its exchange held the wreck").toBe(0);
    expect(car.group.position.x, "the slice shoved the wreck out through the face").toBeGreaterThan(x0);
    const closingAfter = vertexAlong(car, END_NX, 0);
    expect(closingAfter, `the door's deepest vertex still closes on the face at ${(-closingAfter).toFixed(2)} m/s (${(-closingBefore).toFixed(2)} before the slice)`).toBeGreaterThanOrEqual(SWEEP_LEFT * closingBefore);
  });
});

describe(`given an undamaged sedan turning on the spot at ${TURN_RAD_S} rad/s, its lead mass ${MASS_IN * 100} cm inside a solid's face and the turn swinging its drawn door through that face, at a 1/80 s step`, () => {
  it("when the slice shoves it out, then the face takes the turn's sweep of the door whole, the masses on the face notwithstanding", () => {
    const { car, face } = turningSedanOnFace();
    const depth = faceDepth(car, face);
    const closingBefore = vertexAlong(car, END_NX, 0);
    wallBounce(car, face, END_NX, 0, depth, BIG_STEP, false);
    expect(car.deform.faceContacts, "no mass met the solid: the staging has none on the face").toBeGreaterThan(0);
    const closingAfter = vertexAlong(car, END_NX, 0);
    expect(depth > MASS_IN && closingBefore < 0 && !faceExit.atEnd, `the door is ${depth.toFixed(3)} m through the face, closing at ${(-closingBefore).toFixed(2)} m/s`).toBeTruthy();
    expect(closingAfter, `the door's deepest vertex still closes on the face at ${(-closingAfter).toFixed(2)} m/s (${(-closingBefore).toFixed(2)} before the slice)`).toBeGreaterThanOrEqual(SWEEP_LEFT * closingBefore);
  });
});

/** Pitches and rolls `car` (rad) where it stands. */
function tip(car: DeformableCar, pitch: number, roll: number): void {
  car.group.rotation.set(pitch, 0, roll, "YXZ");
  car.group.updateMatrixWorld(true);
  car.refreshBasis();
}

/** Where `car`'s drawn cage vertices stand (world, m). */
function drawnPoints(car: DeformableCar): THREE.Vector3[] {
  const { pos } = car.cage.fields;
  const lift = cageLift(car);
  return Array.from({ length: car.cage.style.vertexCount }, (_, k) => new THREE.Vector3(pos[k * 3]!, pos[k * 3 + 1]! + lift, pos[k * 3 + 2]!).applyMatrix4(car.group.matrixWorld));
}

/** The grade (rad) a car stands on, past the lean (2.9°) at which its strike is read off its drawn body. */
const GRADE = (4 * Math.PI) / 180;
/** The most (m) the grade may change the depth read: the drawn body stands up to a lattice step past the outline's nodes, and the grade moves a point at belt height (0.8 m) this far. */
const GRADE_SLACK = CAGE_STEP + 0.8 * Math.sin(GRADE);
/** How deep (m) a level car's outline stands in the solid, and the speed (m/s) it drives in at. */
const LEVEL_IN = 0.1;
const DRIVES_IN_MPS = 10;
const LAMP_POST_HALF = 0.085;
const TRUNK_HALF = 0.24;

/**
 * A sedan pitched and rolled (rad) driving at `DRIVES_IN_MPS` against a solid `halfWidth` m wide either side of `at` (m along the body's face) with the plan normal (`nx`, `nz`) toward the car, where a level
 * car's outline stands `LEVEL_IN` m in it: the depth the strike reads and whether it starts the crash.
 */
function struckBy(nx: number, nz: number, at: number, halfWidth: number, pitch: number, roll: number): { depth: number; crashed: boolean } {
  const car = makeCar();
  launch(car, 0, 0, 0, -DRIVES_IN_MPS * nx, -DRIVES_IN_MPS * nz);
  const { xs, zs, count } = outlineOf(car);
  let reach = -Infinity;
  for (let n = 0; n < count; n++) if (Math.abs((nx === 0 ? xs[n]! : zs[n]!) - at) <= halfWidth) reach = Math.max(reach, -(nx * xs[n]! + nz * zs[n]!));
  const fx = -nx * (reach - LEVEL_IN);
  const fz = -nz * (reach - LEVEL_IN);
  const face = solidFace(makeBox(), nx, nz, fx, fz, nx === 0 ? at : fx, nx === 0 ? fz : at, halfWidth, 0.3);
  tip(car, pitch, roll);
  strikeCar(car, face, H, true);
  return { depth: bodyHit.depth, crashed: car.crashed };
}

/** The place (m along the car) on a sedan's +x flank where a solid `halfWidth` m wide either side has the least of the drawn body's vertices in front of it. */
function bareFlank(halfWidth: number): number {
  const car = makeCar();
  launch(car, 0, 0, 0, 0, 0);
  const points = drawnPoints(car);
  let bare = 0;
  let least = Infinity;
  for (let z = -0.8; z <= 0.8; z += CAGE_STEP) {
    const reach = Math.max(...points.filter((p) => Math.abs(p.z - z) <= halfWidth).map((p) => p.x));
    if (reach >= least) continue;
    least = reach;
    bare = z;
  }
  return bare;
}

describe("given a sedan driving at 10 m/s into a solid narrower than the gaps between its drawn body's vertices", () => {
  const testCases = [
    { it: "when a lamp post meets its nose 0.35 m off the middle, level and pitched 4 degrees either way, then each strike starts the crash as deep as on the flat", nx: 0, nz: -1, at: 0.35, halfWidth: LAMP_POST_HALF, tilts: [[GRADE, 0], [-GRADE, 0]] },
    { it: "when a tree trunk meets its flank between them, level and rolled 4 degrees either way, then each strike starts the crash as deep as on the flat", nx: -1, nz: 0, at: bareFlank(TRUNK_HALF), halfWidth: TRUNK_HALF, tilts: [[0, GRADE], [0, -GRADE]] },
  ] as const;
  for (const testCase of testCases) {
    it(testCase.it, () => {
      const { nx, nz, at, halfWidth } = testCase;
      const flat = struckBy(nx, nz, at, halfWidth, 0, 0);
      expect(flat.crashed, "control: on the flat it starts the crash").toBe(true);
      expect(flat.depth, "control: the depth on the flat (m)").toBeCloseTo(LEVEL_IN, 6);
      for (const [pitch, roll] of testCase.tilts) {
        const tilted = struckBy(nx, nz, at, halfWidth, pitch, roll);
        expect(tilted.crashed, `pitch ${pitch.toFixed(2)}, roll ${roll.toFixed(2)}: the strike reads ${tilted.depth.toFixed(3)} m`).toBe(true);
        expect(Math.abs(tilted.depth - flat.depth), `pitch ${pitch.toFixed(2)}, roll ${roll.toFixed(2)}: the strike reads ${tilted.depth.toFixed(3)} m, on the flat ${flat.depth.toFixed(3)} m`).toBeLessThan(GRADE_SLACK);
      }
    });
  }
});

/** A rolling car's lean (rad), roof toward -x: its roof's edge is its lead that way, over a metre up. */
const ROLLED = 0.7;
/** How far (m) the roof's edge stands past the block's near face (deeper than the strike's own margin), and the speed (m/s) the car moves at it. */
const ROOF_OVER = OUTLINE_REACH + 0.01;
const ROLL_SPEED = 2;
const BLOCK_TOP = 0.55;

/** A sedan rolling at -x, its lowest point on the road, and the plan x of a block's face its roof's edge is `ROOF_OVER` past; no drawn point under `top` m reaches the face. */
function roofOver(top: number): { car: DeformableCar; faceX: number } {
  const car = makeCar();
  launch(car, 0, 0, 0, -ROLL_SPEED, 0);
  tip(car, 0, ROLLED);
  car.group.position.y -= Math.min(...drawnPoints(car).map((p) => p.y));
  car.group.updateMatrixWorld(true);
  const points = drawnPoints(car);
  const faceX = Math.min(...points.map((p) => p.x)) + ROOF_OVER;
  const under = Math.min(...points.filter((p) => p.y < top).map((p) => p.x));
  expect(under - faceX, `control: how far the body under ${top} m stands off the face (m)`).toBeGreaterThan(ROLL_SPEED * H);
  return { car, faceX };
}

describe("given a sedan rolling beside a jersey block with its roof's edge over the block", () => {
  it("when a block 0.55 m high is met, then it does not strike the car; one with no top there does", () => {
    for (const [top, struck] of [[Infinity, true], [BLOCK_TOP, false]] as const) {
      const { car, faceX } = roofOver(BLOCK_TOP);
      strikeCar(car, solidFace(makeBox(), 1, 0, faceX, 0, faceX, 0, 2, 0.3), H, true, true, false, top);
      expect(bodyHit.touching, `a solid ${top} m high strikes it`).toBe(struck);
      if (!struck) expect(car.crashed, "the car crashed on a block it passes over").toBe(false);
    }
  });

  it("when the block is the fleet's slab, then it does not strike the car", () => {
    const { car, faceX } = roofOver(BARRIER_TOP);
    const slab = new JerseyBarrier(new THREE.Scene(), new THREE.Group());
    slab.group.position.x = faceX - slab.hx();
    expect(slab.resolve(car, true, true, H), "the slab's hit").toBe(null);
    expect(car.crashed, "the car crashed on a slab it passes over").toBe(false);
  });
});

describe("given a sedan leaning 17 degrees, on either side and, one side crushed, on its roof, a wall's face through its middle", () => {
  const poses = [
    { name: "leaning 17 degrees", roll: 0.3 },
    { name: "on one side", roll: Math.PI / 2 },
    { name: "on its other side", roll: -Math.PI / 2 },
    // Flat on its roof its outline is mirrored: the crushed side read as the whole one.
    { name: "on its roof with one side crushed", roll: Math.PI, crushed: true },
  ];
  for (const { name, roll, crushed } of poses) {
    it(`when the wall strikes it ${name} from the left and from the right, then the strike reads it as deep in the wall as its drawn body is, less the half lattice step an outline's node stands inside its edge`, () => {
      const car = makeCar();
      if (crushed) {
        runWall(30, 1, "side", { car });
        relaunchDamaged(car, 0, 0, 0, 0, 0);
      } else launch(car, 0, 0, 0, 0, 0);
      tip(car, 0, roll);
      for (const nx of [1, -1]) {
        const face = solidFace(makeBox(), nx, 0, 0, 0, 0, 0, 5, 3);
        const drawn = faceDepth(car, face);
        strikeCar(car, face, H, false);
        expect(bodyHit.depth, `wall facing ${nx > 0 ? "+x" : "-x"}: the drawn body is ${drawn.toFixed(3)} m in, the strike reads ${bodyHit.depth.toFixed(3)} m`).toBeCloseTo(drawn - OUTLINE_REACH, 9);
      }
    });
  }
});

/** How far (rad) off square a sedan meets the wall, how far (m) its drawn body starts from it and off the road, and the frames the hit is given. */
const OFF_SQUARE = (20 * Math.PI) / 180;
const RUN_UP = 0.1;
const OFF_ROAD = 0.15;
const HIT_FRAMES = 30;

/** How far (m) a sedan's engine block is driven back by one hit on a long wall at `mps`, `OFF_SQUARE`, pitched and rolled (rad) as it meets it. */
function blockTravel(mps: number, pitch: number, roll: number): number {
  const car = classCar("sedan");
  launch(car, 0, 0, OFF_SQUARE, 0, mps);
  car.group.rotation.set(pitch, OFF_SQUARE, roll, "YXZ");
  car.group.position.y = OFF_ROAD;
  car.group.updateMatrixWorld(true);
  car.group.position.z = -RUN_UP - Math.max(...drawnPoints(car).map((p) => p.z));
  car.group.updateMatrixWorld(true);
  car.pitch = pitch;
  car.roll = roll;
  car.refreshBasis();
  car.deform.bindKinematic(car.group, car.velocity, car.angular);
  const wall = solidsOf([], [{ index: 0, prefab: null, body: "solid", x: 0, z: 0.5, yaw: 0, kind: "box", r: 8.1, hx: 8, hz: 0.5, mass: 0, base: -3, top: 8, ends: 3 }]);
  const world = makeWorld([car], false, false, FREEWHEEL);
  world.world.collide = (c, _i, h) => propContact(c, 0, wall, new Uint8Array(1), { knock() {}, fx() {}, wall() {} }, h);
  for (let f = 0; f < HIT_FRAMES; f++) tickWorld(world);
  return car.deform.engineTravel;
}

describe("given a sedan that meets a wall 20 degrees off square, level, rolled 11 degrees or nose up 6 degrees", () => {
  it("when it closes at 14 and at 18 m/s, then the leaning hit drives its engine block back within a third of what the level one does", () => {
    for (const mps of [14, 18]) {
      const level = blockTravel(mps, 0, 0);
      expect(level, `control: at ${mps} m/s the level hit moves the block (m)`).toBeGreaterThan(0.05);
      for (const [pitch, roll] of [[0, 0.2], [-0.1, 0]] as const) {
        const leaning = blockTravel(mps, pitch, roll);
        expect(Math.abs(leaning - level), `${mps} m/s, pitch ${pitch}, roll ${roll}: the block goes ${leaning.toFixed(3)} m, on the level ${level.toFixed(3)} m`).toBeLessThan(level / 3);
      }
    }
  });
});

/** How deep (m) the push-out leaves the drawn body in a face it rests on (`WALL_SKIN`), and the speeds (m/s) a car slides along the face at and still presses into it with. */
const LEFT_IN = 0.015;
const SLIDES_MPS = 20;
const PRESSES_MPS = 1;

describe("given a sedan leaning on a wall it slides along at 20 m/s, its drawn body as deep in it as the push-out leaves a resting one (1.5 cm)", () => {
  it("when it still presses into the wall at 1 m/s, then the strike is no new hit: nothing touches, no crash starts and it keeps its speed", () => {
    for (const roll of [0.3, -0.3]) {
      const car = makeCar();
      launch(car, 0, 0, 0, -PRESSES_MPS, SLIDES_MPS);
      tip(car, 0, roll);
      const at = LEFT_IN - faceDepth(car, solidFace(makeBox(), 1, 0, 0, 0, 0, 0, 5, 3));
      const face = solidFace(makeBox(), 1, 0, at, 0, at, 0, 5, 3);
      expect(faceDepth(car, face), "control: how deep the drawn body stands (m)").toBeCloseTo(LEFT_IN, 9);
      strikeCar(car, face, H, true);
      expect(bodyHit.touching, `roll ${roll}: the strike reads ${bodyHit.depth.toFixed(4)} m`).toBe(false);
      expect(car.crashed, `roll ${roll}: a crash started`).toBe(false);
      expect(car.velocity.z, `roll ${roll}: its speed along the wall`).toBe(SLIDES_MPS);
    }
  });
});

describe("given a sedan struck on its tail at bumper height on roads 0 m, 10 m and -2 m high", () => {
  /** The upward speed (m/s) of each of its masses once the hit has armed. */
  function rises(road: number): number[] {
    const car = makeCar();
    launch(car, 0, 0, 0, 0, 0);
    car.group.position.y = road;
    car.group.updateMatrixWorld(true);
    car.deform.bindKinematic(car.group, car.velocity, car.angular);
    car.applyImpact(new THREE.Vector3(0, road + 0.48, -2.2), new THREE.Vector3(0, 0, 1), 15, 15);
    return car.deform.masses.map((m) => m.vel.y);
  }

  it("when the hit arms, then its parts leave upward at the same speeds on all three", () => {
    const level = rises(0);
    expect(Math.max(...level), "control: the hit lifts a part of the tail (m/s)").toBeGreaterThan(0.01);
    for (const road of [10, -2]) {
      const worst = Math.max(...rises(road).map((v, k) => Math.abs(v - level[k]!)));
      expect(worst, `on the road at ${road} m a part leaves ${worst.toFixed(4)} m/s off the one at 0 m`).toBeLessThan(1e-9);
    }
  });
});

/** How far (m) the one body point a ramp's side meets stands in it: a tail a few cm in the back face, under the ramp's top. */
const SIDE_POINT_IN = 0.02;

/** How far (m) the slice shoves the turning wreck of `turningWreckAtFace` out of the face, the shove counting the drawn body at most `sunkCap` m in it. */
function shovedBy(sunkCap: number): number {
  const { car, face } = turningWreckAtFace();
  const x0 = car.group.position.x;
  wallBounce(car, face, END_NX, 0, PAST_END, H, false, false, Infinity, sunkCap);
  return car.group.position.x - x0;
}

describe(`given the side-hit wreck turning at ${TURN_RAD_S} rad/s with its drawn door ${PAST_END * 100} cm through a solid's face, where the solid's side meets only a body point ${SIDE_POINT_IN * 100} cm in it (a ramp's back face: its plan box counts the whole drawn body, though the ramp's top is under the rest of it)`, () => {
  it("when the slice shoves it out, then it moves no further than that point is in, where the plan box's whole depth moves it further", () => {
    const whole = shovedBy(Infinity);
    const capped = shovedBy(SIDE_POINT_IN);
    expect(whole, `the plan box's depth shoves it only ${whole.toFixed(4)} m: the staging cannot tell the cap from none`).toBeGreaterThan(SIDE_POINT_IN);
    expect(capped > 0 && capped <= SIDE_POINT_IN, `shoved ${capped.toFixed(4)} m for a point ${SIDE_POINT_IN} m in the face`).toBeTruthy();
  });
});
