import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { EVENT_KIND, SPECIES } from "../ai/civilians/civilian-constants.ts";
import { LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { sizeOf } from "../ai/civilians/crowd-poses.ts";
import { litterNear, takeLitter } from "../ai/civilians/society-litter.ts";
import { WORLD } from "../contact/tether.ts";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { must } from "../kernel/must.test-util.ts";
import { ACT, Act, HAND, HAND_THINGS } from "../net/act-codec.ts";
import { CivilianArt } from "../present/civilian-art.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { PAD_BUTTON } from "../vehicle/gamepad.ts";
import { activeGround } from "../world/ground.ts";
import { blowOf, FIST, HELD, heldItem } from "../world/openworld/held-items.ts";
import { homeFrontages } from "../world/openworld/openworld-facade-solids.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";
import { CITY_HEARS_S, type LyingThing } from "./engine-openworld.ts";

const LINK = "#scene=openworld&seed=beef";
/** Longer than a sip takes (s), than a throw's swing, and than a thing takes to come to rest and be the city's. */
const SIP_S = 1.3;
const SWING_S = FIST.land + 2 * FRAME;
const REST_S = 1 + CITY_HEARS_S;
/** He sets a thing down no farther (m) from him than this. */
const IN_REACH = 1;

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;

const hands = () => rig.engine["onFoot"].hands;
const hud = () => rig.engine["onFoot"].hud()!;
const groundUnder = (at: { x: number; z: number }): number => activeGround().heightAt(at.x, at.z, rig.torso().y);

function fire(): void {
  rig.engine["onFoot"].arms.press();
  rig.engine["onFoot"].arms.release();
}

/** He stands by his car with thing `id` in his hand, all of it left. */
function withThing(id: number): void {
  if (rig.phase() !== "onFoot") rig.getOut();
  hands().take(id);
  rig.run(1);
}

/** Where the one thing `id` of this frame is drawn. */
function drawnAt(id: number): THREE.Matrix4 {
  expect(rig.engine["heldArt"].drawn(id), "drawn").toBe(1);
  return rig.engine["heldArt"].matrixOf(id, 0, new THREE.Matrix4());
}

/** The city's rows have no litter, nor any on its way to them: what a row before left lying is none of this one's. */
function sweep(): void {
  const { state } = rig.engine["openWorld"].city!;
  for (let slot = litterNear(state, 0, 0, Infinity); slot >= 0; slot = litterNear(state, 0, 0, Infinity)) takeLitter(state, slot);
  const kept = state.events.filter(({ kind }) => kind !== EVENT_KIND.litterDown && kind !== EVENT_KIND.litterUp);
  state.events.splice(0, state.events.length, ...kept);
}

/** What lies nearest him within `reach` m: the city's litter or a thing this machine keeps. */
function lying(reach = IN_REACH): LyingThing | null {
  const { x, z } = rig.torso();
  const out: LyingThing = { id: HELD.none, x: 0, y: 0, z: 0 };
  const { things, openWorld } = { things: rig.engine["things"], openWorld: rig.engine["openWorld"] };
  const slot = things.near(x, z, -Infinity, Infinity, reach);
  if (slot < 0) return openWorld.litterAt(x, z, reach, out) ? out : null;
  const at = things.spotOf(slot, new THREE.Vector3());
  return { id: things.idOf(slot), x: at.x, y: at.y, z: at.z };
}

beforeAll(async () => {
  rig = await OnFootRig.boot(LINK);
  rig.run(1);
});
beforeEach(() => {
  rig.engine["onFoot"].arms.aim(false);
  rig.freshAtWheel();
  hands().clear();
  rig.engine["things"].clear();
  sweep();
});
afterAll(() => rig.dispose());

describe("given him on foot with a full cup in his hand, drawn", () => {
  it("when he stands, then the cup is drawn ahead of him at his waist or over it; when he sips, it goes up to his face and down again", () => {
    withThing(HELD.cup);
    const at = new THREE.Vector3().setFromMatrixPosition(drawnAt(HELD.cup));
    const { x, z } = rig.torso();
    const { facing } = rig.walker();
    const floor = groundUnder({ x, z });
    const held = at.y - floor;
    expect(held, "how high he holds it (m)").toBeGreaterThan(0.9);
    expect(held, "how high he holds it (m)").toBeLessThan(1.3);
    expect((at.x - x) * detSin(facing) + (at.z - z) * detCos(facing), "how far ahead of him (m)").toBeGreaterThan(0.2);
    fire();
    let highest = 0;
    for (let frame = 0; frame < SIP_S / FRAME; frame++) {
      rig.run(FRAME);
      highest = Math.max(highest, at.setFromMatrixPosition(drawnAt(HELD.cup)).y - floor);
    }
    expect(highest, "how high the sip takes it (m)").toBeGreaterThan(1.4);
    rig.run(0.5);
    expect(at.setFromMatrixPosition(drawnAt(HELD.cup)).y - floor, "back down (m)").toBeCloseTo(held, 1);
  });

  it("when he sips on his feet, then the rim comes within 6 cm of his lips", () => {
    withThing(HELD.cup);
    const mouth = new THREE.Vector3();
    let nearest = Infinity;
    fire();
    for (let frame = 0; frame < SIP_S / FRAME; frame++) {
      rig.run(FRAME);
      rig.engine["ragdolls"].pickMesh.partPoint(WALKER_SLOT, 1, new THREE.Vector3(0, 1.51, 0.12), mouth);
      nearest = Math.min(nearest, new THREE.Vector3(0, 0.067, -0.042).applyMatrix4(drawnAt(HELD.cup)).distanceTo(mouth));
    }
    expect(nearest, "the rim from his mouth at its nearest (m)").toBeLessThan(0.06);
  });
});

describe("given him on foot with a hot dog in his hand", () => {
  // mutation: sed -i 's/ \&\& heldItem(this.thing).finger === true) this.take(HELD.wrapper);/ \&\& this.thing < 0) this.take(HELD.wrapper);/' src/game/engine/engine-onfoot-hands.ts
  it("when he eats it up, then every bite leaves less of it, and after the last its wrapper is in his hand", () => {
    withThing(HELD.hotDog);
    const tall = (): number => new THREE.Vector3().setFromMatrixColumn(drawnAt(HELD.hotDog), 1).length();
    let before = tall();
    for (let bite = heldItem(HELD.hotDog).uses; bite > 0; bite--) {
      fire();
      rig.run(FRAME);
      expect(tall(), `its height with ${bite - 1} bites left`).toBeLessThan(before);
      before = tall();
      rig.run(SIP_S);
    }
    expect(hands().held, "in his hand").toBe(HELD.wrapper);
  });
});

describe("given him on foot with a cup in his hand who does something else", () => {
  it("when he drives and gets out again, then it is not seen at the wheel and is in his hand again after", () => {
    withThing(HELD.cup);
    rig.getIn();
    rig.run(0.5);
    expect(rig.engine["heldArt"].drawn(HELD.cup), "drawn at the wheel").toBe(0);
    rig.getOut();
    rig.run(0.5);
    expect(rig.engine["heldArt"].drawn(HELD.cup), "drawn in his hand").toBe(1);
  });

  it("when a car knocks him down, then it falls out of his hand and lies by him", () => {
    withThing(HELD.cup);
    rig.walker().struck();
    rig.run(2 * FRAME);
    expect(hands().held, "in his hand").toBe(HELD.none);
    rig.run(1);
    expect(lying(3)?.id, "what lies by him").toBe(HELD.cup);
  });

  it("when he takes the pistol, then the cup is set down before him and the pistol is in his hand", () => {
    withThing(HELD.cup);
    rig.press("Digit2");
    expect(rig.engine["onFoot"].arms.weapon, "his weapon").toBe("pistol");
    rig.run(1);
    const cup = lying();
    expect(cup?.id, "what stands before him").toBe(HELD.cup);
  });
});

describe("given him on foot with a full cup in his hand who presses fire", () => {
  it("when he does not aim, then he sips and keeps it, twice within one sip counts one, and his record names the cup", () => {
    withThing(HELD.cup);
    const players = rig.engine["openWorld"].playerArms!;
    const before = players["ownShots"];
    fire();
    rig.run(2 * FRAME);
    fire();
    rig.run(2 * FRAME);
    expect(players["ownWeapon"], "what his record says he holds").toBe(HELD.cup);
    expect((players["ownShots"] - before) & 31, "sips counted").toBe(1);
  });

  it("when he aims, then his arm swings and the cup flies at least 4 m the way he looks and lies on the ground as the city's litter", () => {
    withThing(HELD.cup);
    rig.engine["onFoot"].arms.aim(true);
    rig.run(0.5);
    const from = rig.torso();
    const { facing } = rig.walker();
    const swung = vi.spyOn(rig.walker(), "punch");
    fire();
    expect(swung, "swings of his arm").toHaveBeenCalledTimes(1);
    swung.mockRestore();
    rig.run(SWING_S);
    expect(hands().held, "in his hand").toBe(HELD.none);
    rig.engine["onFoot"].arms.aim(false);
    for (let second = 0; second < 2 * REST_S; second++) {
      rig.run(1);
      if (second > 2) expect(lying(40)?.id, `what is seen lying ${second + 1} s after the throw`).toBe(HELD.cup);
    }
    const cup = lying(40);
    expect(cup?.id, "what lies ahead").toBe(HELD.cup);
    expect((cup!.x - from.x) * detSin(facing) + (cup!.z - from.z) * detCos(facing), "how far ahead of him (m)").toBeGreaterThan(4);
    expect(rig.engine["things"].near(cup!.x, cup!.z, -Infinity, Infinity, 1), "kept by this machine once the city has it").toBe(-1);
  });
});

describe("given him on foot with a baseball bat in his hand", () => {
  it("when he presses fire, then he swings it once, it hits as a bat does and stays in his hand; pressed again at once, it does not", () => {
    withThing(HELD.bat);
    expect(hud().thing?.use, "what fire does").toBe("Swing");
    const struck = vi.spyOn(rig.engine["openWorld"], "punch");
    try {
      fire();
      fire();
      rig.run(blowOf(HELD.bat).land + 2 * FRAME);
      fire();
      rig.run(0.4);
      expect(struck, "blows").toHaveBeenCalledTimes(1);
      expect(struck.mock.calls[0], "the blow").toContain(blowOf(HELD.bat));
      expect(hands().held, "in his hand").toBe(HELD.bat);
      expect(rig.walker().state, "on his feet").toBe("stand");
    } finally {
      struck.mockRestore();
    }
  });

  it("when he aims and presses fire, then he throws it, it lies in the street as the city's own, and he can pick it up", () => {
    withThing(HELD.bat);
    rig.engine["onFoot"].arms.aim(true);
    rig.run(0.3);
    fire();
    rig.run(1);
    expect(hands().held, "in his hand").toBe(HELD.none);
    rig.run(REST_S + 1);
    const out: LyingThing = { id: HELD.none, x: 0, y: 0, z: 0 };
    const { x, z } = rig.torso();
    expect(rig.engine["openWorld"].litterAt(x, z, 30, out), "it lies in the city").toBe(true);
    expect(out.id, "what a hand takes up there").toBe(HELD.bat);
  });
});

describe("given him on foot with a baseball bat in his hand, the mouse captured, and a browser that tells of a second button as a move", () => {
  /** What a browser sends of a mouse button that goes down or up, `buttons` held after it. */
  const mouse = (type: "pointerdown" | "pointermove" | "pointerup", button: number, buttons: number): boolean =>
    rig.engine["canvas"].dispatchEvent(Object.assign(new Event(type), { button, buttons, pointerId: 1, pointerType: "mouse", clientX: 0, clientY: 0 }));

  it("when he holds the right button and clicks the left one, then he throws it; when he only moves the mouse or lets the right one go, he keeps it", () => {
    withThing(HELD.bat);
    const captured = vi.spyOn(rig.engine["mouseLook"], "on", "get").mockReturnValue(true);
    try {
      mouse("pointerdown", 2, 2);
      mouse("pointermove", -1, 2);
      rig.run(0.5);
      expect(rig.engine["onFoot"].arms.aiming, "he aims").toBe(true);
      expect(hands().held, "in his hand after a move").toBe(HELD.bat);
      mouse("pointermove", 0, 3);
      mouse("pointermove", 0, 2);
      rig.run(1);
      expect(hands().held, "in his hand after the click").toBe(HELD.none);
      expect(rig.engine["onFoot"].arms.aiming, "he aims still").toBe(true);
      withThing(HELD.bat);
      mouse("pointerup", 2, 0);
      rig.run(1);
      expect(rig.engine["onFoot"].arms.aiming, "he aims with the button up").toBe(false);
      expect(hands().held, "in his hand once he lets the aim go").toBe(HELD.bat);
    } finally {
      captured.mockRestore();
    }
  });

  it("when he presses both buttons at once and lets both go, or lets the right one go over a panel, then he aims no more and the next click swings", () => {
    withThing(HELD.bat);
    const { arms } = rig.engine["onFoot"];
    mouse("pointerdown", 0, 1);
    mouse("pointermove", 2, 3);
    expect(arms.aiming, "control: he aims with both down").toBe(true);
    mouse("pointermove", 2, 1);
    mouse("pointerup", 0, 0);
    expect(arms.aiming, "both up").toBe(false);
    mouse("pointerdown", 2, 2);
    expect(arms.aiming, "control: he aims").toBe(true);
    mouse("pointermove", -1, 0);
    expect(arms.aiming, "the mouse is back with no button down").toBe(false);
    fire();
    rig.run(1);
    expect(hands().held, "in his hand after a click").toBe(HELD.bat);
  });
});

describe("given him on foot with something in his hand who lets go of it", () => {
  it("when he presses G, then it stands on the ground before him; E picks it up again with what he left in it", () => {
    withThing(HELD.bottle);
    fire();
    rig.run(SIP_S);
    const left = hands()["left"];
    rig.press("KeyG");
    expect(hands().held, "in his hand").toBe(HELD.none);
    rig.run(1);
    const bottle = lying();
    expect(bottle?.id, "what stands before him").toBe(HELD.bottle);
    expect(Math.abs(bottle!.y - groundUnder(bottle!)), "its height over the ground (m), its middle or its foot").toBeLessThan(0.1);
    rig.engine["onFoot"].interact["look"]();
    expect(hud().act?.text, "the prompt").toBe("Pick up the bottle");
    rig.press("KeyE");
    expect(hands().held, "in his hand").toBe(HELD.bottle);
    expect(hands()["left"], "sips left in it").toBe(left);
    for (let second = 0; second < 2 * REST_S; second++) {
      rig.run(1);
      expect(lying(), `what lies there still ${second + 1} s later`).toBeNull();
    }
  });

  // mutation: sed -i 's/^        this.remoteHands.tell(HAND.takes, this.onFoot.hands.held, at);//' src/game/engine/engine.ts
  it("when a guest sets a can down, picks it up and throws it, then he tells the host each, with the thing and where", () => {
    withThing(HELD.can);
    const net = rig.engine["net"];
    const { role } = net;
    const told: { arg: number; eye: { x: number; y: number; z: number }; level: number }[] = [];
    const sent = vi.spyOn(net, "sendAct").mockImplementation((kind, arg, eye, dir) => {
      if (kind === ACT.hand) told.push({ arg, eye: { ...eye }, level: hypot2(dir.x, dir.z) });
    });
    let can: LyingThing | null = null;
    try {
      Object.defineProperty(net, "role", { value: "client", configurable: true, writable: true });
      rig.press("KeyG");
      rig.run(1);
      can = lying();
      rig.engine["onFoot"].interact["look"]();
      rig.press("KeyE");
      hands().fire(true);
      rig.run(SWING_S);
    } finally {
      Object.defineProperty(net, "role", { value: role, configurable: true, writable: true });
      sent.mockRestore();
    }
    expect(told.map(({ arg }) => arg).join(), "what his hand did").toBe([HAND.stands, HAND.takes, HAND.throws].map((how) => how * HAND_THINGS + HELD.can).join());
    for (const { eye } of told.slice(0, 2)) expect(hypot2(eye.x - can!.x, eye.z - can!.z), "the spot told from where it stood (m)").toBeLessThan(0.05);
    expect(told[2]!.level, "how fast he told it flew over the ground, as a share of the fastest").toBeGreaterThan(0.5);
  });

  // mutation: sed -i 's/ || this.remoteHands.hear(actor, act) ? 0/ ? 0/' src/game/engine/engine.ts
  it("when the host hears that a guest he saw beside him threw a can, then it flies here and is the city's litter", () => {
    if (rig.phase() !== "onFoot") rig.getOut();
    const { x, y, z } = rig.torso();
    rig.engine["remoteHands"]["place"][1]!.set(x, y, z);
    const act = Object.assign(new Act(), { kind: ACT.hand, arg: HAND.throws * HAND_THINGS + HELD.can, eyeX: x, eyeY: y + 0.3, eyeZ: z, dirY: 0.2 });
    rig.engine["net"]["game"].hearAct(1, act);
    rig.run(REST_S + 1);
    expect(litterNear(rig.engine["openWorld"].city!.state, x, z, 3), "the piece in the city's rows").toBeGreaterThanOrEqual(0);
  });

  it("when he presses the pad's B or the touch strip's Let go, then it is set down", () => {
    for (const button of [PAD_BUTTON.lt, PAD_BUTTON.east]) {
      withThing(HELD.can);
      const { touch } = rig.engine;
      if (button === PAD_BUTTON.lt) touch.held |= 1 << button;
      else rig.tapPad(button, 0);
      rig.run(2 * FRAME);
      touch.held = 0;
      expect(hands().held, `in his hand after button ${button}`).toBe(HELD.none);
    }
  });

  it("when a wall leaves it no room, then it falls between him and the wall", () => {
    const lots = layOutLots();
    const front = homeFrontages(lots.places.slice(0, lots.backdropStart))[0]!;
    const [outX, outZ] = [detCos(front.yaw), -detSin(front.yaw)];
    const along = -2.4;
    rig.standAt(front.x + 0.42 * outX + along * detSin(front.yaw), front.z + 0.42 * outZ + along * detCos(front.yaw), Math.atan2(-outX, -outZ));
    hands().take(HELD.cup);
    rig.run(1);
    const stood = vi.spyOn(rig.engine["things"], "stand");
    rig.press("KeyG");
    expect(stood, "times it was stood somewhere").not.toHaveBeenCalled();
    stood.mockRestore();
    rig.run(1);
    const cup = lying();
    expect(cup?.id, "what lies by him").toBe(HELD.cup);
    expect((cup!.x - front.x) * outX + (cup!.z - front.z) * outZ, "how far out from the wall (m)").toBeGreaterThan(0);
  });
});

describe("given him on foot before his car's bonnet with a cup", () => {
  /** He stands half a metre off his car's nose, facing it. */
  function standAtNose(): void {
    const { group, cage } = rig.cars()[0]!;
    const nose = new THREE.Vector3(0, 0, cage.fields.planBox[3]! + 0.45).applyQuaternion(group.quaternion).add(group.position);
    const back = new THREE.Vector3(0, 0, -1).applyQuaternion(group.quaternion);
    rig.standAt(nose.x, nose.z, Math.atan2(back.x, back.z));
  }

  it("when he lets go of it, then it stands on the bonnet; once the car has gone it is on the ground", () => {
    standAtNose();
    hands().take(HELD.cup);
    rig.run(1);
    // Nothing renders here, so nothing else brings the car's meshes to where it stands for a ray to meet.
    rig.cars()[0]!.group.updateMatrixWorld(true);
    rig.press("KeyG");
    rig.run(1);
    const cup = lying();
    expect(cup?.id, "what stands before him").toBe(HELD.cup);
    expect(cup!.y - groundUnder(cup!), "how high over the road it stands (m)").toBeGreaterThan(0.5);
    const car = rig.cars()[0]!;
    car.spawnFacing(car.group.position.x + 40 * detSin(car.yaw), car.group.position.z + 40 * detCos(car.yaw), car.yaw, 0);
    rig.run(REST_S);
    const fallen = lying(2);
    expect(fallen?.id, "what lies there").toBe(HELD.cup);
    expect(fallen!.y - groundUnder(fallen!), "how high over the road it lies (m)").toBeLessThan(0.15);
  });
});

describe("given him on foot with a first hook end held and a rope out", () => {
  it("when he presses G once, then the end is let go, the rope stays and the hook is still in his hand; pressed again, the hook is put away and the rope stays", () => {
    rig.getOut();
    rig.press("Digit0");
    const { engine } = rig;
    const actor = engine["seat"].carIndex;
    const { tethers } = engine["world"];
    const car = rig.cars()[0]!.group.position;
    const slot = tethers.open(actor);
    tethers.setEnd(slot, 0, 0, 0, 0, 0);
    tethers.setEnd(slot, 1, WORLD, car.x, car.y, car.z + 5);
    tethers.fit(slot, rig.cars());
    const hold = engine.tether["holds"][actor]!;
    hold.held = true;
    rig.press("KeyG");
    expect(hold.held, "the first end after G").toBe(false);
    expect(hands().held, "in his hand after G").toBe(HELD.hook);
    rig.press("KeyG");
    expect(hands().held, "in his hand after G again").toBe(HELD.none);
    expect(tethers.isAlive(slot), "the rope").toBe(true);
    engine.tether.cut();
  });
});

describe("given a cup in his hand and twelve glasses lying about", () => {
  it("when 600 frames of them are drawn, then they allocate under 8 KB", () => {
    withThing(HELD.cup);
    const { engine } = rig;
    const { x, y, z } = rig.torso();
    const draw = (): void => {
      for (let frame = 0; frame < 600; frame++) engine["poseThings"](FRAME);
    };
    for (let thing = 0; thing < 12; thing++) engine["things"].fly(engine["ownCar"](), HELD.glass, new THREE.Vector3(x, y + 1, z), new THREE.Vector3(detSin(thing), 4, detCos(thing)));
    for (let warm = 0; warm < 5; warm++) draw();
    const bytes = untilQuiet(() => allocatedBytes(draw), 8192);
    expect(engine["heldArt"].drawn(HELD.glass), "control: they are drawn").toBe(12);
    expect(bytes, "bytes allocated by 600 frames").toBeLessThanOrEqual(8192);
  });
});

describe("given a man standing 3 m ahead of him", () => {
  it("when he throws a can at him, then it bounces off, the man keeps his feet and it lies between them or by him", () => {
    withThing(HELD.can);
    const me = rig.torso();
    const { facing } = rig.walker();
    const resident = standSomebodyAt(me.x + 3 * detSin(facing), me.z + 3 * detCos(facing));
    const shoved = vi.spyOn(rig.engine["openWorld"].city!, "punched");
    hands().drop();
    rig.engine["things"].fly(rig.engine["ownCar"](), HELD.can, me.clone().addScaledVector(THREE.Object3D.DEFAULT_UP, 0.2), new THREE.Vector3(11 * detSin(facing), 0, 11 * detCos(facing)));
    holdStill(resident, me.x + 3 * detSin(facing), me.z + 3 * detCos(facing), 0.6);
    expect(shoved, "shoves taken").toHaveBeenCalledTimes(1);
    expect(shoved.mock.calls[0]![0], "who took it as a shove").toBe(resident);
    shoved.mockRestore();
    expect(rig.engine["openWorld"].city!.poses.shown[resident], "he is on his feet, drawn").toBe(1);
  });

  /** A grown-up no body stands for and no figure draws elsewhere yet (nothing is drawn anew here, and he is hit where he is drawn), doing nothing, stands at (x, z): who (a thing thrown passes a child). */
  function standSomebodyAt(x: number, z: number): number {
    const { poses } = rig.engine["openWorld"].city!;
    const held = rig.engine["openWorld"]["bodies"]!.held;
    const art = rig.engine["openWorld"]["art"];
    must(art instanceof CivilianArt, "the figures");
    for (let resident = 0; resident < poses.count; resident++) {
      if (held[resident] === 1 || art.slotOfCivilian(resident) >= 0 || sizeOf(poses, resident) < 1 || poses.look[resident]! >>> LOOK.speciesShift !== SPECIES.person || poses.activity[resident] !== ACTIVITY.none) continue;
      placeAt(resident, x, z);
      return resident;
    }
    return expect.fail("no grown-up of the city is free to stand there");
  }

  function placeAt(resident: number, x: number, z: number): void {
    const { poses } = rig.engine["openWorld"].city!;
    poses.shown[resident] = 1;
    poses.x[resident] = x;
    poses.z[resident] = z;
    poses.feetY[resident] = groundUnder({ x, z });
  }

  /** The things move for `seconds` while resident `resident` stays at (x, z), whatever the city does with him. */
  function holdStill(resident: number, x: number, z: number, seconds: number): void {
    const { things, heldArt } = { things: rig.engine["things"], heldArt: rig.engine["heldArt"] };
    for (let frame = 0; frame < seconds / FRAME; frame++) {
      placeAt(resident, x, z);
      things.dt = FRAME;
      heldArt.begin();
      things.frame(heldArt);
      heldArt.end();
    }
    expect(hypot2(x, z), "control: he stands somewhere").toBeGreaterThan(0);
  }
});
