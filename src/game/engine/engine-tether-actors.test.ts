import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { LookRay, type Meeting } from "../ai/civilians/civilian-look.ts";
import { FRAME_HZ, MAX_TETHERS } from "../kernel/constants.ts";
import { RAPIER, TetherSet } from "../contact/tether.ts";
import { launch, makeCar } from "../contact/crash-scenarios.test-util.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { BOXES_MESH_NAME } from "../present/minigame-art.ts";
import { ROPE_FLOATS, type RopeEnd } from "../present/ragdoll-wire.ts";
import { TetherDirector } from "./engine-tether.ts";

const FRAME = 1 / FRAME_HZ;
const EYE_Y = 1.1;
/** Where the civilian and the two boxes stand (m ahead along -z), and the wall behind them. */
const AHEAD = 10;
const WALL_AHEAD = 30;
const BESIDE = 5;
const PERSON = 9;
const PERSON_SLOT = 5;
const HOST = 0;
const GUEST = 3;
/** The walker slot the room gives the guest while he is on foot. */
const GUEST_SLOT = 23;

const EYE = new THREE.Vector3(0, EYE_Y, 0);
const WALL_POINT = new THREE.Vector3(BESIDE, EYE_Y, -WALL_AHEAD);
const BOX_A = new THREE.Vector3(-3, EYE_Y, -AHEAD);
const BOX_B = new THREE.Vector3(3, EYE_Y, -AHEAD);
const PERSON_POINT = new THREE.Vector3(0, EYE_Y, -AHEAD);

type Sent = { kind: number; arg: number; eye: number[]; dir: number[] };

/** A ray from the eye through `point`. */
function rayTo(point: THREE.Vector3): LookRay {
  const dir = point.clone().sub(EYE).normalize();
  return Object.assign(new LookRay(), { eyeX: EYE.x, eyeY: EYE.y, eyeZ: EYE.z, dirX: dir.x, dirY: dir.y, dirZ: dir.z });
}

/** The dummies' world as the tether sees it: it records the ropes, cuts and winches it is told. */
function fakeRopes(dollsOut: number[]) {
  const attached: { slot: number; a: RopeEnd; b: RopeEnd }[] = [];
  return {
    attached,
    cut: [] as number[],
    reeled: [] as { on: boolean; slot: number }[],
    ropeAttach: (slot: number, a: RopeEnd, b: RopeEnd): number => attached.push({ slot, a, b }),
    ropeCut(slot: number): void {
      this.cut.push(slot);
    },
    ropeReel(on: boolean, slot = -1): void {
      this.reeled.push({ on, slot });
    },
    ropeDrawnAt: (_slot: number, p: THREE.Vector3): THREE.Vector3 => p,
    dollOut: (slot: number) => dollsOut.includes(slot),
    torso: (slot: number, out: THREE.Vector3): boolean => dollsOut.includes(slot) && out.copy(PERSON_POINT) === out,
    ropeReport: { command: 0, floats: new Float32Array(MAX_TETHERS * ROPE_FLOATS) },
  };
}

/** A wall `WALL_AHEAD` m ahead and two boxes `AHEAD` m ahead, side by side. */
function furnish(scene: THREE.Scene): void {
  const wall = new THREE.Mesh(new THREE.BoxGeometry(200, 100, 0.4), new THREE.MeshBasicMaterial());
  wall.position.set(0, 0, -WALL_AHEAD);
  const boxes = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial(), 2);
  boxes.name = BOXES_MESH_NAME;
  boxes.setMatrixAt(0, new THREE.Matrix4().makeTranslation(BOX_A.x, BOX_A.y, BOX_A.z));
  boxes.setMatrixAt(1, new THREE.Matrix4().makeTranslation(BOX_B.x, BOX_B.y, BOX_B.z));
  scene.add(wall, boxes);
  scene.updateMatrixWorld(true);
}

/** A room with the host (actor `HOST`) and a second actor (`GUEST`) on foot, a tether on the host's machine, and what it was asked. `poolFull`: no body can be stood for the civilian, so no ray meets her. */
function room(poolFull = false) {
  const scene = new THREE.Scene();
  furnish(scene);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
  camera.position.copy(EYE);
  const dollsOut: number[] = [];
  const ropes = fakeRopes(dollsOut);
  const tethers = new TetherSet();
  const state = { onFoot: new Set([HOST, GUEST]), here: new Set([GUEST]), cables: 0, guest: false, offered: true, sent: [] as Sent[], lit: [] as number[], cars: [] as DeformableCar[], hostHold: null as THREE.Vector3 | null };
  const personMet = (ray: LookRay, reach: number, out: Meeting): Meeting => {
    const there = !poolFull && Math.abs(ray.dirX) < 0.01 && reach > AHEAD;
    return Object.assign(out, { index: there ? PERSON : -1, along: there ? AHEAD : reach });
  };
  const standPerson = (civilian: number): number => {
    if (civilian !== PERSON) return -1;
    dollsOut.push(PERSON_SLOT);
    return PERSON_SLOT;
  };
  const director = new TetherDirector({
    tethers,
    camera,
    scene,
    ropes,
    cars: () => state.cars,
    movers: () => [],
    playerCar: () => -1,
    offered: () => state.offered,
    chase: () => false,
    afoot: () => state.onFoot.has(HOST),
    self: () => -1,
    actor: () => HOST,
    actorSlot: (actor) => (state.onFoot.has(actor) ? GUEST_SLOT : -1),
    actorAfoot: (actor) => state.onFoot.has(actor),
    actorHere: (actor) => state.here.has(actor),
    guest: () => state.guest,
    hostHolds: () => state.hostHold !== null,
    hostHoldAt: (out) => {
      if (state.hostHold === null) return false;
      out.x = state.hostHold.x;
      out.y = state.hostHold.y;
      out.z = state.hostHold.z;
      return true;
    },
    hostCables: () => state.cables,
    sendAct: (kind, arg, eye, dir) => void state.sent.push({ kind, arg, eye: [eye.x, eye.y, eye.z], dir: [dir.x, dir.y, dir.z] }),
    personMet,
    standPerson,
    holdDoll: () => {},
    propTied: () => {},
    nameHook: (civilian) => void state.lit.push(civilian),
  });
  const aimAt = (point: THREE.Vector3): void => {
    camera.lookAt(point);
    camera.updateMatrixWorld(true);
  };
  /** The machine's own player fires at `point`: the fire key and a frame. */
  const fireAt = (point: THREE.Vector3): void => {
    aimAt(point);
    director.fire();
    director.frame(FRAME);
  };
  /** An actor's two fires, the first holding what is at `first` and the second tying it to `second`; his reticle lights only the civilian. */
  const tie = (actor: number, first: THREE.Vector3, second: THREE.Vector3): void => {
    director.fireFor(actor, rayTo(first), first === PERSON_POINT);
    director.fireFor(actor, rayTo(second), second === PERSON_POINT);
  };
  /** A real car 5 m ahead the car LOD has taken off the draw (`group.visible` false), with a box standing for its body, as the engine's car index 0. */
  const hideCarAhead = (): void => {
    const car = makeCar();
    launch(car, 0, -5, 0, 0, 0);
    car.group.userData.carIndex = 0;
    car.group.add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 4), new THREE.MeshBasicMaterial()));
    car.group.visible = false;
    scene.add(car.group);
    scene.updateMatrixWorld(true);
    state.cars.push(car);
  };
  return { director, tethers, ropes, state, tie, aimAt, fireAt, hideCarAhead };
}

/** Slots of the live cables `owner` fired. */
function slotsOf(tethers: TetherSet, owner: number): number[] {
  const slots: number[] = [];
  for (let slot = 0; slot < MAX_TETHERS; slot++) if (tethers.isAlive(slot) && tethers.owner(slot) === owner) slots.push(slot);
  return slots;
}

describe("given a room with the host and a second actor on foot, a civilian 10 m ahead and a wall 30 m ahead", () => {
  it("when the second actor fires at the civilian and then at the wall, then the host holds her on a cable the second actor owns", () => {
    const { director, tethers, ropes } = room();
    expect(director.fireFor(GUEST, rayTo(PERSON_POINT), true), "the first fire holds her").toBe(true);
    expect(director.fireFor(GUEST, rayTo(WALL_POINT), false), "the second ties her to the wall").toBe(true);
    expect(tethers.count, "cables out").toBe(1);
    expect(tethers.owner(0), "the cable's owner").toBe(GUEST);
    expect(tethers.endCar(0, 0), "the first end is in the dummies' world").toBe(RAPIER);
    expect(ropes.attached[0]!.a.kind === "doll" && ropes.attached[0]!.a.id, "the first end is her body's dummy").toBe(PERSON_SLOT);
    expect(ropes.attached[0]!.b.kind, "the second end").toBe("world");
  });

  it("when the host fires the same two fires with his own hook, then the cable is the host's, through the same functions", () => {
    const { tethers, ropes, fireAt } = room();
    fireAt(PERSON_POINT);
    fireAt(WALL_POINT);
    expect(tethers.count, "cables out").toBe(1);
    expect(tethers.owner(0), "the cable's owner").toBe(HOST);
    expect(ropes.attached[0]!.a.kind === "doll" && ropes.attached[0]!.a.id, "the first end is her body's dummy").toBe(PERSON_SLOT);
  });

  it("when the host holds one box and the second actor another, then each ties his own first end to the other box: one cable each", () => {
    const { director, tethers } = room();
    director.fireFor(HOST, rayTo(BOX_A), false);
    director.fireFor(GUEST, rayTo(BOX_B), false);
    director.fireFor(HOST, rayTo(BOX_B), false);
    director.fireFor(GUEST, rayTo(BOX_A), false);
    expect(slotsOf(tethers, HOST), "the host's cable").toHaveLength(1);
    expect(slotsOf(tethers, GUEST), "the second actor's cable").toHaveLength(1);
    expect(tethers.thing(slotsOf(tethers, HOST)[0]!, 0), "the host's first end is the box he held").not.toBe(tethers.thing(slotsOf(tethers, GUEST)[0]!, 0));
  });

  it("when the second actor is not on foot, then his fire holds nothing and attaches nothing; on foot, the same ray holds her", () => {
    const { director, tethers, ropes, state } = room();
    state.onFoot.delete(GUEST);
    expect(director.fireFor(GUEST, rayTo(PERSON_POINT), true), "not on foot").toBe(false);
    expect(director.fireFor(GUEST, rayTo(WALL_POINT), false), "not on foot").toBe(false);
    expect([tethers.count, ropes.attached.length], "cables and ropes").toEqual([0, 0]);
    state.onFoot.add(GUEST);
    director.fireFor(GUEST, rayTo(PERSON_POINT), true);
    director.fireFor(GUEST, rayTo(WALL_POINT), false);
    expect(tethers.count, "on foot: the cable is out").toBe(1);
  });

  it("when the host is not on foot, then his own fire does nothing", () => {
    const { tethers, state, fireAt } = room();
    state.onFoot.delete(HOST);
    fireAt(PERSON_POINT);
    fireAt(WALL_POINT);
    expect(tethers.count).toBe(0);
  });
});

describe("given the host and a second actor, each on a cable between the two boxes", () => {
  function twoCables() {
    const r = room();
    r.tie(HOST, BOX_A, BOX_B);
    r.tie(GUEST, BOX_B, BOX_A);
    return { ...r, hostSlot: slotsOf(r.tethers, HOST)[0]!, guestSlot: slotsOf(r.tethers, GUEST)[0]! };
  }

  it("when the second actor's winch is on, then only his rope is told to reel and the host's cable does not reel", () => {
    const { director, tethers, ropes, hostSlot, guestSlot } = twoCables();
    director.reelFor(GUEST, true);
    director.frame(FRAME);
    expect(tethers.reels(guestSlot), "his cable reels").toBe(true);
    expect(tethers.reels(hostSlot), "the host's cable").toBe(false);
    expect(ropes.reeled, "winch commands").toHaveLength(1);
    expect(ropes.reeled[0]!.slot, "his rope reels").toBe(guestSlot);
    expect(ropes.reeled[0]!.on, "on").toBe(true);
  });

  it("when the host's own winch is held and the second actor's is off, then only the host's rope reels", () => {
    const { director, ropes, hostSlot } = twoCables();
    director.holdReel(true);
    director.frame(FRAME);
    expect(ropes.reeled, "winch commands").toHaveLength(1);
    expect(ropes.reeled[0]!.slot, "the host's rope reels").toBe(hostSlot);
    expect(ropes.reeled[0]!.on, "on").toBe(true);
  });

  it("when the second actor cuts, then only his cable and rope go and the host's stays", () => {
    const { director, tethers, ropes, hostSlot, guestSlot } = twoCables();
    director.cutFor(GUEST);
    expect(tethers.isAlive(guestSlot), "his cable").toBe(false);
    expect(tethers.isAlive(hostSlot), "the host's cable").toBe(true);
    expect(ropes.cut, "the ropes cut").toHaveLength(1);
    expect(ropes.cut[0], "the second actor's rope").toBe(guestSlot);
  });

  it("when the host cuts with his own key, then only the host's cable goes", () => {
    const { director, tethers, hostSlot, guestSlot } = twoCables();
    director.cut();
    expect(tethers.isAlive(hostSlot), "the host's cable").toBe(false);
    expect(tethers.isAlive(guestSlot), "the second actor's cable").toBe(true);
  });

  it("when each of them gets into a car, then both cables stay; when the second actor has left the room, then only his is cut", () => {
    const { director, tethers, state, hostSlot, guestSlot } = twoCables();
    state.onFoot.clear();
    state.offered = false;
    director.frame(FRAME);
    expect([tethers.isAlive(hostSlot), tethers.isAlive(guestSlot)], "both in cars: the host's, the second actor's").toEqual([true, true]);
    state.here.delete(GUEST);
    director.frame(FRAME);
    expect([tethers.isAlive(hostSlot), tethers.isAlive(guestSlot)], "the second actor gone").toEqual([true, false]);
  });

  it("when the host is at the wheel, then his winch reels and his cut key cuts, and the HUD counts his cables until none is out", () => {
    const { director, tethers, state, hostSlot, guestSlot } = twoCables();
    state.onFoot.delete(HOST);
    state.offered = false;
    director.holdReel(true);
    director.frame(FRAME);
    expect([tethers.reels(hostSlot), tethers.reels(guestSlot)], "reels: his, the other's").toEqual([true, false]);
    expect(director.hud()?.count, "his cables on the HUD").toBe(1);
    director.cut();
    expect([tethers.isAlive(hostSlot), tethers.isAlive(guestSlot)], "after the cut: his, the other's").toEqual([false, true]);
    expect(director.hud(), "the HUD with none out").toBe(null);
  });

  it("when he holds a first end and calls it off, then the marker is gone and every cable stays, and a second try finds nothing to call off", () => {
    const { director, tethers, fireAt } = twoCables();
    fireAt(BOX_A);
    expect(director.hud()?.pending, "control: a first end is held").toBe(true);
    expect(director.letGo(), "called off").toBe(true);
    expect(director.hud()?.pending, "held after it").toBe(false);
    expect(tethers.count, "cables").toBe(2);
    expect(director.letGo(), "again").toBe(false);
  });

  it("when he takes another weapon with a first end held, then it is called off and every cable stays", () => {
    const { director, tethers, state, fireAt } = twoCables();
    fireAt(BOX_A);
    state.offered = false;
    director.frame(FRAME);
    state.offered = true;
    director.frame(FRAME);
    expect(director.hud()?.pending, "held").toBe(false);
    expect(tethers.count, "cables").toBe(2);
  });

  it("when the scene is emptied, then every cable goes and the ropes in the dummies' world with them", () => {
    const { director, tethers, ropes } = twoCables();
    director.clear();
    expect(tethers.count, "cables").toBe(0);
    expect(ropes.cut, "ropes").toHaveLength(2);
  });

  it("when the second actor's winch is on and he fires a new cable, then the new cable reels too", () => {
    const { director, tethers, tie } = twoCables();
    director.reelFor(GUEST, true);
    director.cutFor(GUEST);
    director.reelFor(GUEST, true);
    tie(GUEST, BOX_A, BOX_B);
    expect(tethers.reels(slotsOf(tethers, GUEST)[0]!)).toBe(true);
  });
});

describe("given the room's cables are full", () => {
  it("when the host and the second actor fire seven cables in turn, then six remain, three of each, the oldest gone", () => {
    const { tethers, tie } = room();
    for (let k = 0; k < MAX_TETHERS + 1; k++) tie(k % 2 === 0 ? HOST : GUEST, BOX_A, BOX_B);
    expect(tethers.count, "cables").toBe(MAX_TETHERS);
    expect([slotsOf(tethers, HOST).length, slotsOf(tethers, GUEST).length], "cables of the host and of the second actor").toEqual([3, 3]);
  });
});

describe("given a guest's machine, the hook in hand and a civilian 10 m ahead", () => {
  function guestRoom() {
    const r = room();
    r.state.guest = true;
    return r;
  }

  it("when he fires, then one act of kind 2 goes to the host along his sight line and no cable or rope is made here", () => {
    const { tethers, ropes, state, fireAt } = guestRoom();
    fireAt(PERSON_POINT);
    expect(state.sent, "acts sent").toHaveLength(1);
    const act = state.sent[0]!;
    expect(act.kind, "the act's kind").toBe(2);
    expect(act.eye[1], "the eye's height").toBe(EYE_Y);
    expect(act.eye[0]! + act.eye[2]!, "the eye's x and z").toBe(0);
    expect(act.dir[0]!, "the direction's x").toBeCloseTo(0, 5);
    expect(act.dir[2]!, "the direction's z").toBeCloseTo(-1, 5);
    expect([tethers.count, ropes.attached.length], "cables and ropes here").toEqual([0, 0]);
  });

  it("when the hook is not on offer, then a fire sends nothing", () => {
    const { state, fireAt } = guestRoom();
    state.offered = false;
    fireAt(PERSON_POINT);
    expect(state.sent).toHaveLength(0);
  });

  it("when he holds the retract and lets go, then one act of kind 4 goes and then one of kind 5; held across frames sends no more", () => {
    const { director, state } = guestRoom();
    director.holdReel(true);
    director.frame(FRAME);
    director.frame(FRAME);
    director.holdReel(false);
    director.frame(FRAME);
    expect(state.sent.map((act) => act.kind)).toEqual([4, 5]);
  });

  it("when he cuts on foot, then one act of kind 3 goes; the host's own cut sends none", () => {
    const g = guestRoom();
    g.director.cut();
    expect(g.state.sent.map((act) => act.kind), "a guest's cut").toEqual([3]);
    const h = room();
    h.director.cut();
    expect(h.state.sent, "the host's cut").toHaveLength(0);
  });

  it("when he calls a first end off, or takes another weapon, then one cut of the held end alone goes to the host, and none while the host has him holding nothing", () => {
    const { director, state } = guestRoom();
    expect(director.letGo(), "nothing held").toBe(false);
    state.hostHold = new THREE.Vector3();
    expect(director.letGo(), "held").toBe(true);
    state.offered = false;
    for (let f = 0; f < 5; f++) director.frame(FRAME);
    expect(state.sent.map((act) => [act.kind, act.arg]), "acts: called off, then the other weapon").toEqual([[3, 1], [3, 1]]);
  });

  it("when he is at the wheel, then the winch and the cut go to the host while a cable of his is out, and not without one", () => {
    const { director, state } = guestRoom();
    state.onFoot.delete(HOST);
    state.offered = false;
    const press = (): number[] => {
      state.sent.length = 0;
      director.holdReel(true);
      director.frame(FRAME);
      director.cut();
      director.holdReel(false);
      director.frame(FRAME);
      return state.sent.map((act) => act.kind);
    };
    expect(press(), "no cable out").toEqual([]);
    state.cables = 1;
    expect(press(), "one out: reel, cut, reel let go").toEqual([4, 3, 5]);
  });

  it("when he asks the host's functions to carry out a fire for an actor, then nothing is held here", () => {
    const { director, tethers } = guestRoom();
    expect(director.fireFor(GUEST, rayTo(BOX_A), false)).toBe(false);
    expect(tethers.count).toBe(0);
  });
});

describe("given a kerb car the car LOD has taken off the draw, 5 m ahead of a second actor and of the host, a wall 30 m behind it", () => {
  const CAR_POINT = new THREE.Vector3(0, 1, -5);

  it("when the second actor fires at the car and then at the wall, then the host ties his cable to that car, as his reticle lit it", () => {
    const { director, tethers, hideCarAhead } = room();
    hideCarAhead();
    expect(director.fireFor(GUEST, rayTo(CAR_POINT), false), "the first fire holds the car").toBe(true);
    expect(director.fireFor(GUEST, rayTo(WALL_POINT), false), "the second ties it to the wall").toBe(true);
    expect(tethers.endCar(0, 0), "the first end is car 0").toBe(0);
    expect(tethers.owner(0), "his cable").toBe(GUEST);
  });

  it("when the host fires the same two fires with his own hook, then the hidden car is passed as before: his cable is tied to the civilian behind it, not to the car", () => {
    const { tethers, state, fireAt, hideCarAhead } = room();
    hideCarAhead();
    fireAt(CAR_POINT);
    fireAt(WALL_POINT);
    expect(state.cars.length, "control: the car stands").toBe(1);
    expect(tethers.count, "cables out").toBe(1);
    expect(tethers.endCar(0, 0), "the first end is in the dummies' world, not car 0").toBe(RAPIER);
  });
});

describe("given a second actor who holds a first end", () => {
  it("when he stops being on foot, is on foot again and fires twice, then his cable joins the two new things only", () => {
    const { director, tethers, state } = room();
    director.fireFor(GUEST, rayTo(BOX_A), false);
    state.onFoot.delete(GUEST);
    director.frame(FRAME);
    state.onFoot.add(GUEST);
    expect(director.fireFor(GUEST, rayTo(BOX_B), false), "the first fire after the trip holds").toBe(true);
    expect(tethers.count, "nothing is tied to the stale box").toBe(0);
    expect(director.fireFor(GUEST, rayTo(WALL_POINT), false), "the second fire ties").toBe(true);
    expect(tethers.count, "one cable").toBe(1);
    expect(tethers.endCar(0, 1), "its second end is the wall").toBe(-1);
  });
});

describe("given a second actor whose ray passes a civilian 10 m ahead with a wall 30 m behind her", () => {
  it("when his own reticle lit no one (flag 0), then his fire holds the wall behind her and stands no body for her", () => {
    const { director, tethers, ropes } = room();
    director.fireFor(GUEST, rayTo(PERSON_POINT), false);
    expect(director["holds"][GUEST]!.car, "the first end is the world").toBe(-1);
    director.fireFor(GUEST, rayTo(BOX_A), false);
    expect(tethers.endCar(0, 0), "the cable's first end is the wall").toBe(-1);
    expect(ropes.attached.every((rope) => rope.a.kind !== "doll" && rope.b.kind !== "doll"), "no rope to a body").toBe(true);
  });

  it("when his own reticle lit her (flag 1), then his fire holds her", () => {
    const { director } = room();
    director.fireFor(GUEST, rayTo(PERSON_POINT), true);
    expect(director["holds"][GUEST]!.car, "the first end is in the dummies' world").toBe(RAPIER);
  });

  it("when the host fires with his own hook at her, then she is met whatever the flag says: it judges only another actor", () => {
    const { director, state } = room();
    expect(state.onFoot.has(HOST), "control: the host is on foot").toBe(true);
    director.fireFor(HOST, rayTo(PERSON_POINT), false);
    expect(director["holds"][HOST]!.car).toBe(RAPIER);
  });
});

describe("given a civilian 10 m ahead, a wall 30 m behind her, and no body to stand for her", () => {
  it("when a second actor whose own reticle lit her fires, then the fire is a miss: nothing is held and no cable is made, the wall behind her included", () => {
    const { director, tethers, ropes } = room(true);
    expect(director.fireFor(GUEST, rayTo(PERSON_POINT), true), "the fire took hold of something").toBe(false);
    expect(director["holds"][GUEST]!.held, "a first end is held").toBe(false);
    expect(director.fireFor(GUEST, rayTo(PERSON_POINT), true), "a second fire at her took hold of something").toBe(false);
    expect(slotsOf(tethers, GUEST), "his cables").toHaveLength(0);
    expect(ropes.attached, "ropes made").toHaveLength(0);
  });

  it("when the host fires his own hook along the same line, then his reticle did not light her and his fire holds the wall behind her", () => {
    const { director } = room(true);
    expect(director.fireFor(HOST, rayTo(PERSON_POINT), false), "the fire took hold of something").toBe(true);
    expect(director["holds"][HOST]!.car, "the first end is the world").toBe(-1);
  });
});

describe("given a guest's machine with the hook in hand", () => {
  it("when he fires with his reticle on a civilian, then the act names her and its argument byte is 0; with it on a wall, the act names no one", () => {
    const { state, fireAt, director } = room();
    state.guest = true;
    fireAt(PERSON_POINT);
    director.frame(FRAME);
    fireAt(WALL_POINT);
    expect(state.sent.map((act) => act.kind), "two fires").toHaveLength(2);
    expect(state.sent[0]!.arg, "its argument byte").toBe(0);
    expect(state.lit[0], "the civilian named on the first fire").toBe(PERSON);
    expect(state.lit[1], "the civilian named on the second fire").toBe(-1);
  });

  it("when the host says he holds a first end at a point, then his machine draws the hold marker there and the cable to be made; and when the host says he holds none, then no marker", () => {
    const { state, director, fireAt } = room();
    state.guest = true;
    director.frame(FRAME);
    const marker = director.art["holdMarker"];
    expect(marker.visible, "control: no marker while the host says he holds none").toBe(false);
    state.hostHold = new THREE.Vector3(7, 1.5, -20);
    fireAt(WALL_POINT);
    expect(marker.visible, "the marker while the host says he holds one").toBe(true);
    expect(marker.position.distanceTo(state.hostHold), "metres from the host's point to the marker").toBeLessThan(1e-4);
    expect(director.art["preview"].visible, "the cable to be made, to the point his reticle is on").toBe(true);
    state.hostHold = null;
    director.frame(FRAME);
    expect(marker.visible, "no marker once the host says he holds none").toBe(false);
  });
});
