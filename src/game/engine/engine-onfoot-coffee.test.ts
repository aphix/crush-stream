import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { DECISION_HZ, NEED, RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import { claimStand } from "../ai/civilians/society-seats.ts";
import { stageResident } from "../ai/civilians/society.test-util.ts";
import { detCos, detSin } from "../kernel/physics-core.js";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { CUP_SLOT } from "../net/body-codec.ts";
import { activeGround } from "../world/ground.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

const LINK = "#scene=openworld&seed=beef";
const SHOP = "Daily Grind Coffee";
/** In its hours (6 to 15), and after them. */
const OPEN_HOUR = 9;
const SHUT_HOUR = 20;
/** Seconds the crowd is given after the clock is set. */
const SETTLE_S = 3;
/** Ticks the staged clerk has been in, long enough to be at the spot, and stays. */
const CLERK_SINCE = 60 * DECISION_HZ;
const CLERK_STAYS = 600 * DECISION_HZ;
/** Longer than a sip takes (s). */
const SIP_S = 1.3;
const SIPS = 5;

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;

const city = () => rig.engine["openWorld"].city!;
const interact = () => rig.engine["onFoot"].interact;
const hud = () => rig.engine["onFoot"].hud()!;
const cups = () => rig.engine["cups"];

/** What the prompt says this instant. */
function prompt(): string | undefined {
  interact()["look"]();
  return hud().act?.text;
}

/** He stands half a metre back from the middle of the shop's customers' line, facing the counter. */
function standAtCounter(): void {
  const { places } = city().state.map;
  const [x, z, yaw, top] = places.find((place) => place.name === SHOP)!.counter!;
  rig.standAt(x! - 0.5 * detSin(yaw!), z! - 0.5 * detCos(yaw!), yaw!, top!);
}

/** Someone who works at the shop has been in it for a minute, at a clerk's spot. A clerk is in for about a third of its hours (the brain's staff come and go), so none is waited for. */
function clerkIn(): void {
  const { state, crowdSeconds } = city();
  const shop = state.map.places.findIndex((place) => place.name === SHOP);
  const tick = tickAt(crowdSeconds);
  const clerk = state.cast.length;
  stageResident(state, clerk, { place: shop, home: state.ints[clerk * RESIDENT_INT_STRIDE + RESIDENT_INT.home]!, work: shop, tick, dwell: CLERK_SINCE, nextDecision: tick + CLERK_STAYS, purpose: NEED.work });
  expect(claimStand(state, clerk, shop, true), "a clerk's spot is free").toBe(true);
}

/** The shop is open, a clerk is in and he stands at the counter. */
function standServed(): void {
  standAtCounter();
  if (prompt() !== "Buy a coffee") {
    clerkIn();
    rig.run(0.5);
    standAtCounter();
  }
  expect(prompt(), `at the counter of ${SHOP}`).toBe("Buy a coffee");
}

/** He presses E at the counter and is given 7 s to have a cup in his hand and be on his feet again; what was said to him meanwhile. */
function getCup(): string | undefined {
  rig.press("KeyE");
  let said: string | undefined;
  for (let frame = 0; frame < 7 / FRAME && !(interact().coffee.held && !interact().busy); frame++) {
    rig.run(FRAME);
    said = hud().said?.line ?? said;
  }
  expect(interact().coffee.held, "a cup in his hand").toBe(true);
  expect(interact().figure(), "his own body is drawn again").toBeNull();
  return said;
}

function fire(): void {
  rig.engine["onFoot"].arms.press();
  rig.engine["onFoot"].arms.release();
}

/** He stands by his car with a full cup, his hand closed on it. */
function withCup(): void {
  rig.getOut();
  interact().coffee.take();
  rig.run(1);
}

beforeAll(async () => {
  rig = await OnFootRig.boot(LINK);
  rig.run(0.5);
  expect(rig.engine["openWorld"].setHour(OPEN_HOUR), "the clock is set").toBe(true);
  rig.run(SETTLE_S);
});
beforeEach(() => {
  rig.freshAtWheel();
  interact().coffee.drop();
});
afterAll(() => rig.dispose());

describe("given him on foot at the counter of a coffee shop", () => {
  it("when E is pressed in its hours with a clerk in, then he is handed a cup in the clerk's words and is on his feet again; five sips on it is empty and the next press drops it", () => {
    standServed();
    expect(getCup(), "the clerk").toBe("Here you go. On the house.");
    const punched = vi.spyOn(rig.walker(), "punch");
    for (let sip = 0; sip < SIPS; sip++) {
      fire();
      rig.run(SIP_S);
      expect(interact().coffee.held, `after sip ${sip + 1}`).toBe(true);
    }
    fire();
    expect(interact().coffee.held, "the empty cup, fire pressed once more").toBe(false);
    expect(punched, "punches meanwhile").not.toHaveBeenCalled();
    punched.mockRestore();
  });

  // mutation: sed -i 's/if (coffee.service === "shut") return;/if (coffee.service !== "open") return;/' src/game/engine/engine-onfoot-interact.ts
  it("when E is pressed in its hours with nobody at the clerks' spots, then he takes a cup himself, nobody says a word, and he is on his feet again", () => {
    standServed();
    city().poses.shown.fill(0);
    expect(prompt(), "the prompt").toBe("Take a coffee");
    // Who serves is settled at the press: the next step shows the clerk again, and she says nothing.
    city().poses.shown.fill(0);
    expect(getCup(), "what was said to him").toBeUndefined();
  });
});

describe("given him on foot with a full cup in his hand", () => {
  it("when he stands, then the cup is drawn ahead of him at his waist or over it; when he sips, it goes up to his face and down again", () => {
    withCup();
    const cup = cups().held;
    const floor = activeGround().heightAt(rig.torso().x, rig.torso().z, rig.torso().y);
    const { x, z } = rig.torso();
    const { facing } = rig.walker();
    expect(cup.visible, "drawn").toBe(true);
    const held = cup.position.y - floor;
    expect(held, "how high he holds it (m)").toBeGreaterThan(0.9);
    expect(held, "how high he holds it (m)").toBeLessThan(1.3);
    expect((cup.position.x - x) * detSin(facing) + (cup.position.z - z) * detCos(facing), "how far ahead of him (m)").toBeGreaterThan(0.2);
    fire();
    let highest = 0;
    for (let frame = 0; frame < SIP_S / FRAME; frame++) {
      rig.run(FRAME);
      highest = Math.max(highest, cup.position.y - floor);
    }
    expect(highest, "how high the sip takes it (m)").toBeGreaterThan(1.4);
    rig.run(0.5);
    expect(cup.position.y - floor, "back down (m)").toBeCloseTo(held, 1);
  });

  it("when he presses fire twice within one sip, then his record says he holds a cup and counts one sip", () => {
    withCup();
    const players = rig.engine["openWorld"].playerArms!;
    const before = players["ownShots"];
    fire();
    rig.run(2 * FRAME);
    fire();
    rig.run(2 * FRAME);
    expect(players["ownWeapon"], "the slot in his hand").toBe(CUP_SLOT);
    expect((players["ownShots"] - before) & 31, "sips counted").toBe(1);
  });

  it("when he sips on his feet, then the rim comes within 6 cm of his lips", () => {
    withCup();
    const mouth = new THREE.Vector3();
    let nearest = Infinity;
    fire();
    for (let frame = 0; frame < SIP_S / FRAME; frame++) {
      rig.run(FRAME);
      cups().held.updateMatrixWorld();
      rig.engine["ragdolls"].pickMesh.partPoint(WALKER_SLOT, 1, new THREE.Vector3(0, 1.51, 0.12), mouth);
      nearest = Math.min(nearest, cups().held.localToWorld(new THREE.Vector3(0, 0.067, -0.042)).distanceTo(mouth));
    }
    expect(nearest, "the rim from his mouth at its nearest (m)").toBeLessThan(0.06);
  });

  it("when he comes to the counter with it, then he is not offered another", () => {
    standServed();
    interact().coffee.take();
    expect(prompt(), "the prompt").not.toBe("Buy a coffee");
  });

  it("when nothing else is in reach, then E drops it and it lies on the ground", () => {
    withCup();
    city().poses.shown.fill(0);
    expect(prompt(), "the prompt").toBe("Drop the cup");
    city().poses.shown.fill(0);
    const dropped = cups()["next"];
    rig.press("KeyE");
    expect(interact().coffee.held, "in his hand").toBe(false);
    rig.run(1);
    expect(cups()["next"] - dropped, "cups on the ground more").toBe(1);
    expect(cups().held.visible, "drawn in his hand").toBe(false);
  });

  it("when he takes the pistol, then the cup falls and the pistol is in his hand", () => {
    withCup();
    const dropped = cups()["next"];
    rig.press("Digit2");
    rig.run(0.1);
    expect(interact().coffee.held, "the cup").toBe(false);
    expect(cups()["next"] - dropped, "cups on the ground more").toBe(1);
    expect(rig.engine["onFoot"].arms.weapon, "his weapon").toBe("pistol");
  });

  it("when he drives and gets out again, then it is not seen at the wheel and is in his hand again after", () => {
    withCup();
    rig.getIn();
    rig.run(0.5);
    expect(cups().held.visible, "drawn at the wheel").toBe(false);
    rig.getOut();
    rig.run(0.5);
    expect(cups().held.visible, "drawn in his hand").toBe(true);
  });

  it("when a car knocks him down, then it falls out of his hand", () => {
    withCup();
    rig.walker().struck();
    rig.run(2 * FRAME);
    expect(interact().coffee.held, "in his hand").toBe(false);
  });
});

describe("given him at the counter after the shop's hours", () => {
  it("when he looks at it, then the prompt says it is closed and a press gives nothing", () => {
    expect(rig.engine["openWorld"].setHour(SHUT_HOUR), "the clock is set").toBe(true);
    rig.run(1);
    standAtCounter();
    expect(prompt(), "the prompt").toBe("Closed");
    rig.press("KeyE");
    expect(interact().busy, "he does something").toBe(false);
  });
});
