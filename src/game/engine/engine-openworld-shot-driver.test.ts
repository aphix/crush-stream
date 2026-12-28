import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EVENT_KIND, EVENT_TRIPLE } from "../ai/civilians/civilian-constants.ts";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { SHOT } from "../ai/openworld-traffic/shot-seats.ts";
import { MANNER } from "../ai/openworld-traffic/traffic-constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { JOINTS } from "../present/ragdoll-body.ts";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { HEAD } from "../vehicle/interior.ts";
import { glRendererOfEngine } from "./engine-headless.test-util.ts";
import { WEAPONS } from "./engine-onfoot-arms.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";
import { doorSpot } from "./onfoot-doors.ts";
import { freshCity, somebodies, tripCar } from "./openworld-street.test-util.ts";
import { CALM } from "./openworld-wheel.test-util.ts";

/** How far (m) ahead of the player's own car, in its lane, the driven one is stood. */
const AHEAD_M = 14;
/** The gun is this far (m) from the car's side. */
const GUN_M = 6;
const PLAYER = 0;
const HEAD_PART = 1;
/** The middle of a standing dummy's head. */
const HEAD_AT = new THREE.Vector3(0, JOINTS[5]![3] + HEAD.up, 0);

let rig: OnFootRig;
const world = () => rig.engine["openWorld"];
const crowd = () => world()["crowd"]!;

beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  // A long Draw distance, which the quality governor leaves alone: a car cut for its distance is drawn with nobody in it.
  rig.engine["detail"].setReach(100);
});
beforeEach(() => {
  Reflect.deleteProperty(world(), "driverNerve");
  freshCity(rig);
});
afterAll(() => rig.dispose());

/** A free grown-up nobody sees at the wheel of a traffic car on a trip, stood ahead of the player's own. */
function drivenCar(): { id: number; driver: number } {
  const [driver] = somebodies(rig, 1) as [number];
  const id = tripCar(rig, [driver], AHEAD_M);
  rig.run(0.1);
  return { id, driver };
}

/** Where the driver of car `id` is drawn: his head, after the render pass's sync (the stand-in renderer never fires it). */
function drawnHead(id: number): THREE.Vector3 {
  const { scene, seated } = { scene: rig.engine["scene"], seated: rig.engine["seated"] };
  scene.updateMatrixWorld(true);
  scene.onBeforeRender(glRendererOfEngine(rig.engine), scene, rig.engine["camera"], new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), new THREE.Group());
  const slot = seated["keyOf"].indexOf(id);
  expect(slot, "control: he is drawn at the wheel").toBeGreaterThanOrEqual(0);
  const head = new THREE.Vector3();
  seated.mesh.partPoint(slot, HEAD_PART, HEAD_AT, head);
  return head;
}

/** How far (m) ahead in the car's own frame his drawn head is. */
const headAhead = (id: number): number => drawnHead(id).applyMatrix4(rig.cars()[id]!.interior.matrixWorld.clone().invert()).z;

/** A pistol shot at the world point `to`, from `GUN_M` out along the car's own direction (x: its left, z: ahead) `out`. */
function shootAt(id: number, to: THREE.Vector3, out: THREE.Vector3): void {
  const from = out.clone().applyQuaternion(rig.cars()[id]!.group.quaternion).multiplyScalar(GUN_M).add(to);
  const way = to.clone().sub(from).normalize();
  world().shoot(PLAYER, Object.assign(new LookRay(), { eyeX: from.x, eyeY: from.y, eyeZ: from.z, dirX: way.x, dirY: way.y, dirZ: way.z }), WEAPONS.pistol);
}

const LEFT = new THREE.Vector3(1, 0, 0);
const BEHIND = new THREE.Vector3(0, 0, -1);

function knocksOf(resident: number): number {
  const log = crowd().eventLog();
  let knocks = 0;
  for (let at = 0; at < log.length; at += EVENT_TRIPLE) if (log[at] === EVENT_KIND.knock && log[at + 1] === resident) knocks++;
  return knocks;
}

const stateOf = (id: number): number => world()["shotSeats"].stateOf(id, SEAT_DRIVER);

describe("given a driver at the wheel of a car on the road near the player", () => {
  // mutation: sed -i 's/^      const barrier = car === seated.car ? .*/      const barrier = BARRIER.solid;/' src/game/engine/engine-openworld.ts
  it("when he is shot twice in the head as he is drawn, from beside the car, then he slumps where he is drawn, the car comes to rest without him, and he falls out of it a casualty, once, and it is free to take", () => {
    const { id, driver } = drivenCar();
    const upright = drawnHead(id);
    const sat = headAhead(id);
    // Twice: a window's pillar may stand before him, and what comes through it is half a wound.
    for (let shot = 0; shot < 2; shot++) shootAt(id, upright, LEFT);
    expect(stateOf(id)).toBe(SHOT.slumped);
    rig.run(0.6);
    const { x, z } = rig.cars()[id]!.group.position;
    expect(headAhead(id) - sat, "his head has dropped forward on the wheel (m)").toBeGreaterThan(0.4);
    expect(knocksOf(driver), "not out yet").toBe(0);
    for (let second = 0; second < 40 && knocksOf(driver) === 0; second++) rig.run(1);
    expect(knocksOf(driver), "one knock").toBe(1);
    const at = rig.cars()[id]!;
    expect(hypot2(at.velocity.x, at.velocity.z), "the car stands or creeps (m/s)").toBeLessThan(3);
    expect(hypot2(crowd().poses.x[driver]! - x, crowd().poses.z[driver]! - z), "he lies no farther than the car rolled (m)").toBeLessThan(120);
    rig.run(5);
    expect(knocksOf(driver), "once").toBe(1);
    expect(stateOf(id), "his seat, for the next one in it").toBe(SHOT.well);
    expect(world().canEnter(id), "the car is free to take").toBe(true);
  });

  // mutation: sed -i 's/^    const how = this.shotSeats.stateOf(carIndex, seat) === SHOT.slumped ? OUT_HOW.fell : asked;/    const how = asked;/' src/game/engine/engine-openworld.ts
  it.each([
    ["empty hands", null],
    ["a pistol in his hand", "Digit2"],
  ])("when he has slumped and the player, with %s, has him out at the first press, then he falls out a casualty and does not walk away", (_what, key) => {
    const { id, driver } = drivenCar();
    world()["traffic"]!.behave(id, MANNER.stands, 60);
    // Calm while the player comes up, or he would lock his door.
    world().driverNerve = (_car, out) => void Object.assign(out, CALM);
    rig.getOut();
    const door = doorSpot(rig.cars()[id]!, new THREE.Vector3(), DRIVER_SIDE);
    rig.standAt(door.x, door.z, 0, door.y);
    rig.run(0.2);
    Reflect.deleteProperty(world(), "driverNerve");
    const head = drawnHead(id);
    for (let shot = 0; shot < 2; shot++) shootAt(id, head, LEFT);
    expect(stateOf(id), "control: he has slumped").toBe(SHOT.slumped);
    if (key !== null) rig.press(key);
    rig.press("Enter");
    rig.run(0.3);
    expect(world().people.occupantAt(id, SEAT_DRIVER), "who is at the wheel").toBe(-1);
    expect(knocksOf(driver), "knocked down, for the ambulance").toBe(1);
    rig.run(5);
    expect(crowd().poses.shown[driver], "drawn on his feet").toBe(0);
  });

  // mutation: sed -i 's/ ? BARRIER.sheet : BARRIER.solid;/ ? BARRIER.sheet : BARRIER.sheet;/' src/game/engine/engine-openworld-shot-seats.ts
  it("when the car is shot low in the boot from behind, on the line to him, then he is not hurt and drives on", () => {
    const { id } = drivenCar();
    const low = drawnHead(id);
    low.y -= 0.55;
    shootAt(id, low, BEHIND);
    expect(world().seatsShotAt.met.car, "control: he is on the line of the shot").toBe(id);
    expect(stateOf(id)).toBe(SHOT.well);
  });

  it("when the shot goes over the roof, then neither he nor the car is hit", () => {
    const { id } = drivenCar();
    const over = drawnHead(id);
    over.y += 0.8;
    const { x, z } = rig.cars()[id]!.velocity;
    shootAt(id, over, LEFT);
    expect(stateOf(id)).toBe(SHOT.well);
    expect(rig.cars()[id]!.velocity.x, "no push, x").toBe(x);
    expect(rig.cars()[id]!.velocity.z, "no push, z").toBe(z);
  });
});

describe("given the player at the wheel of his own car", () => {
  // mutation: sed -i 's/^    if (car === undefined || car.stored || heldByHuman(this.context, id)) return false;/    if (car === undefined || car.stored) return false;/' src/game/ai/openworld-traffic/openworld-traffic.ts
  it("when a shot passes through his seat, then it strikes the car and meets none of the city's own in it", () => {
    const own = rig.cars()[0]!;
    own.group.updateMatrixWorld(true);
    shootAt(0, new THREE.Vector3(0.36, 0.75, -0.15).applyMatrix4(own.interior.matrixWorld), LEFT);
    expect(world()["pickedCar"].car, "control: the car is struck").toBe(0);
    expect(world().seatsShotAt.met.car, "whose seat it met").toBe(-1);
  });
});
