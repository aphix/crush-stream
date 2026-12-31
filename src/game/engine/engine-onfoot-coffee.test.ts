import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { DECISION_HZ, NEED, RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import { claimStand } from "../ai/civilians/society-seats.ts";
import { stageResident } from "../ai/civilians/society.test-util.ts";
import { detCos, detSin } from "../kernel/physics-core.js";
import { activeGround } from "../world/ground.ts";
import { FIST, HELD } from "../world/openworld/held-items.ts";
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
const hands = () => rig.engine["onFoot"].hands;
const hud = () => rig.engine["onFoot"].hud()!;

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
  for (let frame = 0; frame < 7 / FRAME && !(hands().held === HELD.cup && !interact().busy); frame++) {
    rig.run(FRAME);
    said = hud().said?.line ?? said;
  }
  expect(hands().held, "a cup in his hand").toBe(HELD.cup);
  expect(interact().figure(), "his own body is drawn again").toBeNull();
  return said;
}

function fire(): void {
  rig.engine["onFoot"].arms.press();
  rig.engine["onFoot"].arms.release();
}

beforeAll(async () => {
  rig = await OnFootRig.boot(LINK);
  rig.run(0.5);
  expect(rig.engine["openWorld"].setHour(OPEN_HOUR), "the clock is set").toBe(true);
  rig.run(SETTLE_S);
});
beforeEach(() => {
  rig.freshAtWheel();
  hands().clear();
});
afterAll(() => rig.dispose());

describe("given him on foot at the counter of a coffee shop", () => {
  it("when E is pressed in its hours with a clerk in, then he is handed a cup in the clerk's words and is on his feet again; five sips on it is empty, another press leaves it in his hand, and one while he aims throws it", () => {
    standServed();
    expect(getCup(), "the clerk").toBe("Here you go. On the house.");
    const swung = vi.spyOn(rig.walker(), "punch");
    for (let sip = 0; sip < SIPS; sip++) {
      expect(hud().thing?.use, `what fire does before sip ${sip + 1}`).toBe("Drink");
      fire();
      rig.run(SIP_S);
      expect(hands().held, `after sip ${sip + 1}`).toBe(HELD.cup);
    }
    expect(swung, "swings of his arm meanwhile").not.toHaveBeenCalled();
    expect(hud().thing?.use, "what fire does with an empty one").toBe(null);
    fire();
    rig.run(FIST.land + 2 * FRAME);
    expect(hands().held, "the empty cup, fire pressed once more").toBe(HELD.cup);
    rig.engine["onFoot"].arms.aim(true);
    fire();
    rig.run(FIST.land + 2 * FRAME);
    rig.engine["onFoot"].arms.aim(false);
    expect(hands().held, "the empty cup, fire pressed while he aims").toBe(HELD.none);
    expect(swung, "swings of his arm").toHaveBeenCalledTimes(1);
    swung.mockRestore();
  });

  it("when he orders three times, then whoever serves says so within a tenth of a second, in other words each time, and hands it over in the same words as ever", () => {
    standServed();
    const taken = new Set<string>();
    for (let order = 0; order < 3; order++) {
      rig.run(5);
      standServed();
      rig.press("KeyE");
      rig.run(0.1);
      const said = hud().said;
      expect(said?.line, "as he orders").toContain("One coffee");
      expect(said?.name, "who says it").not.toBe("");
      taken.add(said!.line);
      for (let frame = 0; frame < 7 / FRAME && !(hands().held === HELD.cup && !interact().busy); frame++) rig.run(FRAME);
      expect(hud().said?.line, "with the cup").toBe("Here you go. On the house.");
      hands().clear();
    }
    expect(taken.size, "wordings").toBe(3);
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

  // mutation: sed -i 's/^const COUNTER_STEP = 0.4;/const COUNTER_STEP = 40;/' src/game/engine/engine-onfoot-coffee.ts
  it("when he stands a step along the counter to either side, then it has something to eat there", () => {
    const [x, z, yaw, top] = city().state.map.places.find((place) => place.name === SHOP)!.counter!;
    standServed();
    const prompts = [-1, 1].map((way) => {
      rig.standAt(x! - 0.5 * detSin(yaw!) + way * 0.4 * detCos(yaw!), z! - 0.5 * detCos(yaw!) - way * 0.4 * detSin(yaw!), yaw!, top!);
      return prompt()?.replace(/^(Buy|Take) /, "");
    });
    expect(prompts.sort(), "what it has at his two sides").toEqual(["a bagel", "a hoagie"]);
  });

  it("when he presses G at the counter with a cup in his hand, then the cup is stood on the counter's top", () => {
    const [x, z, yaw, floor] = city().state.map.places.find((place) => place.name === SHOP)!.counter!;
    rig.standAt(x!, z!, yaw!, floor!);
    hands().take(HELD.cup);
    rig.run(1);
    const stood = vi.spyOn(rig.engine["things"], "stand");
    rig.press("KeyG");
    expect(stood, "times it was stood somewhere").toHaveBeenCalledTimes(1);
    const to = stood.mock.calls[0]![3];
    stood.mockRestore();
    const over = to.y - activeGround().heightAt(x!, z!, floor!);
    expect(over > 0.8 && over < 1.3, `it stands on the counter, ${over.toFixed(2)} m over the floor`).toBe(true);
  });

  it("when he comes with a cup in his hand, then he is not offered another", () => {
    standServed();
    hands().take(HELD.cup);
    expect(prompt(), "the prompt").not.toBe("Buy a coffee");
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
