import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACTIVITY, ACTIVITY_SECONDS } from "../ai/civilians/civilian-activity.ts";
import { FINE_HZ, FRAME_HZ, WINCH_SPEED } from "../kernel/constants.ts";
import { blankStrike, felled, stood } from "../scenes/figure-strike.ts";
import { PoseSmoothing } from "./civilian-anim-smoothing.ts";
import { emptyPoses } from "./civilian-art.test-util.ts";
import { poseCivilian } from "./civilian-pose.ts";
import { type DriverLook, driverLook } from "./driver-look.ts";
import { BUILD, EVERY_BUILD } from "./dummy-rig.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import { JOINTS } from "./ragdoll-body.ts";
import { STEP } from "./ragdoll-config.ts";
import { partAt } from "./ragdoll-hit.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";
import { WALKER_SLOT } from "./ragdoll-pool.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";
import { ROPE_A, ROPE_JOINED, ROPE_STATE } from "./ragdoll-wire.ts";

/** A person is as tall as she is by her age, whatever she is drawn as: a figure of the crowd, the body that takes over near a player, the ragdoll thrown where she stood. */

const FRAME = 1 / FRAME_HZ;
const HEAD = 1;
/** Two drawn heights or places this close (m) are the same one: nobody sees the step. */
const CLOSE_M = 0.01;
/** The front of the chest of the standing body (m). */
const CHEST = new THREE.Vector3(0, 1.25, 0.1);
const look = (age: number): DriverLook => ({ ...driverLook(1, 0), age });

let sys: RagdollSystem;
beforeAll(async () => {
  sys = await flatSystem();
});
beforeEach(() => {
  sys.stopWalker();
  sys.reset();
});
afterAll(() => sys.dispose());

function run(seconds: number): void {
  for (let frame = 0; frame < Math.round(seconds * FRAME_HZ); frame++) sys.update(FRAME, [], true, true, null);
}

/** The body of somebody `age` years old, stood at the origin facing +z. */
function standBody(age: number): void {
  sys.startWalker(new THREE.Vector3(0, 0, 0), 0, { cop: false, look: look(age) });
  run(1);
}

/** The lowest and the highest vertex slot `slot` draws, through its instance matrix as the card does it. */
function span(mesh: DummyMesh, slot: number): { soles: number; crown: number } {
  const matrix = new THREE.Matrix4();
  const at = new THREE.Vector3();
  mesh.getMatrixAt(slot, matrix);
  const out = { soles: Infinity, crown: -Infinity };
  for (let vertex = 0; vertex < mesh.geometry.getAttribute("position").count; vertex++) {
    if (!mesh.posed(slot, vertex, at)) continue;
    at.applyMatrix4(matrix);
    out.soles = Math.min(out.soles, at.y);
    out.crown = Math.max(out.crown, at.y);
  }
  return out;
}

/** The crowd's near figure of somebody `age` years old, `clock` s into `activity`, by a car seat 0.45 m high. */
function figure(age: number, activity: number = ACTIVITY.none, clock = 0): DummyMesh {
  const mesh = new DummyMesh(1);
  const poses = emptyPoses(1);
  poses.shown[0] = 1;
  poses.activity[0] = activity;
  poses.activityClock[0] = clock;
  poses.surfaceY[0] = 0.45;
  poses.floorY[0] = 0.25;
  const smoothing = new PoseSmoothing(1);
  smoothing.begin(1, FRAME);
  mesh.dress(0, false, look(age));
  poseCivilian(mesh, 0, poses, 0, smoothing, null);
  return mesh;
}

describe("given somebody drawn as a figure of the crowd, as the body near a player and as a ragdoll", () => {
  // mutation: sed -i 's/^    this.mesh.sizeAbout(s, cur\[0\]!, cur\[1\]!, cur\[2\]!);/    void d;/' src/game/present/ragdoll-pool.ts
  it.each([3, 7, 13, 14, 16, 30, 90])("when she is %i, then she is as tall in all three", (age) => {
    const drawn = span(figure(age), 0);
    standBody(age);
    const body = span(sys.pickMesh, WALKER_SLOT);
    sys.stopWalker();
    const slot = sys.throwFigure(stood(-1, -1, 0, 0, 0, 0, 1, blankStrike()), [], look(age), 5);
    sys.update(1 / FINE_HZ, [], true, true, null);
    const thrown = span(sys.pickMesh, slot);
    expect(Math.abs(body.crown - body.soles - (drawn.crown - drawn.soles)), "the body's height off the figure's (m)").toBeLessThan(CLOSE_M);
    expect(Math.abs(thrown.crown - drawn.crown), "the ragdoll's crown off the figure's (m)").toBeLessThan(CLOSE_M);
    expect(Math.abs(thrown.soles), "the ragdoll's soles off the street (m)").toBeLessThan(CLOSE_M);
  });

  // mutation: sed -i 's/^  const build = young ? (look.woman ? BUILD.GIRL : BUILD.MAN) : grownBuild;/  const build = grownBuild;/' src/game/present/dummy-dress.ts
  it("when a woman's look is worn at 13 and 17, then the body near a player and the ragdoll thrown are a girl's; at 18 both are a woman's", () => {
    for (const { age, build } of [{ age: 13, build: BUILD.GIRL }, { age: 17, build: BUILD.GIRL }, { age: 18, build: BUILD.WOMAN }]) {
      const her = { ...look(age), woman: true };
      sys.startWalker(new THREE.Vector3(0, 0, 0), 0, { cop: false, look: her });
      expect(sys.pickMesh["flagsOf"](WALKER_SLOT) & EVERY_BUILD, `${age}: the body's build`).toBe(build);
      sys.stopWalker();
      const slot = sys.throwFigure(stood(-1, -1, 0, 0, 0, 0, 1, blankStrike()), [], her, 5);
      sys.update(1 / FINE_HZ, [], true, true, null);
      expect(sys.pickMesh["flagsOf"](slot) & EVERY_BUILD, `${age}: the ragdoll's build`).toBe(build);
    }
  });

  it("when a 13-year-old's heights are read, then they are under nine tenths of a grown-up's (control)", () => {
    expect(span(figure(13), 0).crown / span(figure(30), 0).crown).toBeLessThan(0.9);
  });

  // mutation: sed -i '/^      this.draw(s, d);/d' src/game/present/ragdoll-step.ts
  it("when a 13-year-old's body walks for three seconds, then she is drawn where it is, her soles as high over the street as a grown-up's", () => {
    const walk = (age: number): { torso: number; drawn: number; soles: number } => {
      sys.stopWalker();
      standBody(age);
      sys.walker.heading = 0;
      sys.walker.command = 1.4;
      for (let frame = 0; frame < 3 * FRAME_HZ; frame++) {
        sys.walker.ask();
        run(FRAME);
      }
      const middle = sys.pickMesh.partPoint(WALKER_SLOT, 0, new THREE.Vector3(0, 1.18, 0), new THREE.Vector3());
      return { torso: sys["dolls"][WALKER_SLOT]!.cur[2]!, drawn: middle.z, soles: span(sys.pickMesh, WALKER_SLOT).soles };
    };
    const grown = walk(30);
    const teen = walk(13);
    expect(teen.torso, "control: how far she walked (m)").toBeGreaterThan(3);
    expect(Math.abs(teen.drawn - teen.torso), "her drawn torso off her body's (m)").toBeLessThan(CLOSE_M);
    expect(Math.abs(teen.soles - grown.soles), "her soles off a grown-up's height over the street (m)").toBeLessThan(CLOSE_M);
  });

  // mutation: sed -i 's/^    if (d.size !== size || d.rig !== rig) resize(d, size, rig);/    d.size = size;/' src/game/present/ragdoll-pool.ts
  it("when a 13-year-old is felled, then she lies on the street, neither over it nor in it", () => {
    const slot = sys.throwFigure(felled(-1, 0, 0, 0, 0, 1, blankStrike()), [], look(13), 60);
    run(4);
    const lying = span(sys.pickMesh, slot);
    expect(lying.crown, "control: she lies (m)").toBeLessThan(0.5);
    expect(Math.abs(lying.soles + 0.02), "her lowest point against a grown-up's, 2 cm into the street (m)").toBeLessThan(CLOSE_M);
  });
});

describe("given the body of a 13-year-old and a grown-up's", () => {
  /** What a level ray `height` m up meets of the body, by the bullet's pick and by the raycaster's. */
  function pick(height: number): { bullet: number; press: number; at: THREE.Vector3 } {
    const ray = new THREE.Ray(new THREE.Vector3(0, height, 5), new THREE.Vector3(0, 0, -1));
    const hit = { slot: -1, x: 0, y: 0, z: 0, along: Infinity };
    sys.pickMesh.nearestHit(ray, 0, 50, -1, hit);
    return { bullet: hit.slot, press: new THREE.Raycaster(ray.origin, ray.direction).intersectObject(sys.pickMesh)[0]?.instanceId ?? -1, at: new THREE.Vector3(hit.x, hit.y, hit.z) };
  }

  // mutation: sed -i 's/^    this.posedAt(s, _own.origin.copy(_local.origin));/    _own.origin.copy(_local.origin);/' src/game/present/ragdoll-mesh.ts
  it("when a level shot passes 5 cm over a 13-year-old's crown, then it misses her and meets the grown-up; 5 cm under it, it meets her", () => {
    standBody(13);
    const { crown } = span(sys.pickMesh, WALKER_SLOT);
    const over = pick(crown + 0.05);
    const under = pick(crown - 0.05);
    sys.stopWalker();
    standBody(30);
    const grown = pick(crown + 0.05);
    for (const pickedBy of ["bullet", "press"] as const) {
      expect(over[pickedBy], `${pickedBy}: over her crown`).toBe(-1);
      expect(under[pickedBy], `${pickedBy}: under her crown`).toBe(WALKER_SLOT);
      expect(grown[pickedBy], `${pickedBy}: the grown-up at the same height`).toBe(WALKER_SLOT);
    }
  });

  // mutation: sed -i 's/^    if (d.size !== size || d.rig !== rig) resize(d, size, rig);/    void size;/' src/game/present/ragdoll-pool.ts
  it.each([3, 7, 13])("when a shot meets somebody of %i in the face, then it lands on the head of her body, where a grown-up's body has none", (age) => {
    standBody(age);
    const { soles, crown } = span(sys.pickMesh, WALKER_SLOT);
    const { at } = pick(crown - 0.12 * (crown - soles));
    expect(partAt(sys["dolls"][WALKER_SLOT]!.bodies, at), "the part it strikes").toBe(HEAD);
    sys.stopWalker();
    standBody(30);
    expect(partAt(sys["dolls"][WALKER_SLOT]!.bodies, at), "control: the grown-up's part at that point").not.toBe(HEAD);
  });

  // mutation: sed -i 's/^    if (d.size !== size || d.rig !== rig) resize(d, size, rig);/    void size;/' src/game/present/ragdoll-pool.ts
  it.each([3, 7, 14, 30, 95])("when a cable is hooked to the drawn chest of somebody of %i, then its end is on her chest, on the street and towed along it", (age) => {
    standBody(age);
    const chest = (): THREE.Vector3 => sys.pickMesh.partPoint(WALKER_SLOT, 0, CHEST, new THREE.Vector3());
    const { x, y, z } = chest();
    sys.ropeAttach(0, { kind: "doll", id: WALKER_SLOT, at: [x, y, z] }, { kind: "world", at: [0, 1.2, 14] });
    run(0.1);
    const { floats } = sys.ropeReport;
    const held = (): number => new THREE.Vector3().fromArray(floats, ROPE_A).distanceTo(chest());
    expect(floats[ROPE_STATE], "control: the rope holds her").toBe(ROPE_JOINED);
    expect(held(), "the end off her chest (m)").toBeLessThan(CLOSE_M);
    sys.strikeWalker(WALKER_SLOT, chest(), new THREE.Vector3(0, 0, 1), 1);
    sys.ropeReel(true);
    run(0.3);
    expect(chest().z, "how far it has towed her (m)").toBeGreaterThan(3);
    // She is drawn up to one step of the world behind it.
    expect(held(), "the end off her chest as she is towed (m)").toBeLessThan(CLOSE_M + WINCH_SPEED * STEP);
    sys.ropeReel(false);
    sys.ropeCut(-1);
  });
});

describe("given a grown-up, a 13-year-old and a 7-year-old getting into a car and out of it", () => {
  const hips = [JOINTS[5]!, JOINTS[7]!].map(([, , x, y, z]) => new THREE.Vector3(x, y, z));
  /** The middle between the hip joints as drawn. */
  const hipOf = (mesh: DummyMesh): THREE.Vector3 => hips.reduce((sum, hip) => sum.addScaledVector(mesh.partPoint(0, 0, hip, new THREE.Vector3()), 0.5), new THREE.Vector3());

  // mutation: sed -i 's/^  if (isAtCarDoor(pose.activity)) readCarried/  if (pose.activity < 0) readCarried/' src/game/present/civilian-pose.ts
  it.each([["carIn", ACTIVITY_SECONDS.carIn], ["carOut", 0]] as const)("when they sit in it (%s), then all three sit on the same place of the seat, a child's hip a little lower on the cushion", (name, clock) => {
    const grown = hipOf(figure(30, ACTIVITY[name], clock));
    expect(grown.z, "control: the seat is a metre from where he stood (m)").toBeGreaterThan(1);
    for (const age of [13, 7]) {
      const child = hipOf(figure(age, ACTIVITY[name], clock));
      expect(Math.hypot(child.x - grown.x, child.z - grown.z), `${age}: off his place (m)`).toBeLessThan(0.02);
      expect(grown.y - child.y, `${age}: lower (m)`).toBeGreaterThan(0);
      expect(grown.y - child.y, `${age}: lower (m)`).toBeLessThan(0.05);
    }
  });
});
