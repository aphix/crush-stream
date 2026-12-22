import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { EVENT_KIND, EVENT_TRIPLE, RESIDENT_INT_STRIDE, SPECIES } from "../ai/civilians/civilian-constants.ts";
import { LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { residentFirstName } from "../ai/civilians/civilian-mood.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import type { AnimalArt } from "../present/animal-art.ts";
import { STIMULUS } from "../present/civilian-gaze.ts";
import { activeGround } from "../world/ground.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

const LINK = "#scene=openworld&seed=beef";
/** Noon, when the pavements are busiest, and the seconds the crowd then needs to have people out and the traffic its first cars. */
const HOUR = 12;
const SETTLE_S = 3;
/** Seconds the street is given, a try at a time, to bring somebody he can speak to. */
const TRIES = 5;
const TRY_S = 2;
/** How far (m) ahead of somebody he is put, facing her: she may walk up to a metre nearer before he presses. */
const AHEAD_M = 1.6;

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;

const city = () => rig.engine["openWorld"].city!;
const hud = () => rig.engine["onFoot"].hud()!;

/** The people out in the street, on their feet: standing about or walking. */
function peopleOut(): number[] {
  const { poses } = city();
  const out: number[] = [];
  for (let civilian = 0; civilian < poses.count; civilian++) {
    if (poses.shown[civilian] === 0 || poses.look[civilian]! >>> LOOK.speciesShift !== SPECIES.person) continue;
    if (poses.activity[civilian] !== ACTIVITY.none && poses.activity[civilian] !== ACTIVITY.idle) continue;
    if (Math.abs(poses.feetY[civilian]! - activeGround().heightAt(poses.x[civilian]!, poses.z[civilian]!)) < 0.05) out.push(civilian);
  }
  return out;
}

/** What the prompt offers this instant, not at the last look a fifth of a second ago: its word and the row in the crowd. */
function offered(): { verb: string | undefined; index: number } {
  const { interact } = rig.engine["onFoot"];
  interact["look"]();
  return { verb: hud().act?.verb, index: interact["index"] };
}

/** He stands in somebody's way, facing her, and is offered to talk to her: her row in the crowd. */
function standBySomebody(): number {
  const { poses } = city();
  for (let tried = 0; tried < TRIES; tried++) {
    for (const civilian of peopleOut()) {
      const yaw = poses.yaw[civilian]!;
      rig.standAt(poses.x[civilian]! + AHEAD_M * detSin(yaw), poses.z[civilian]! + AHEAD_M * detCos(yaw), yaw + Math.PI);
      const now = offered();
      if (now.verb === "Talk") return now.index;
    }
    rig.run(TRY_S);
  }
  throw new Error("nobody in the street could be spoken to");
}

/** The first cat or dog at rest out on the street's own level, a metre ahead of him as he faces it; its row in the crowd. */
function standByAnimal(): number {
  const { poses } = city();
  for (let civilian = 0; civilian < poses.count; civilian++) {
    if (poses.shown[civilian] === 0 || poses.look[civilian]! >>> LOOK.speciesShift === SPECIES.person || poses.speed[civilian] !== 0) continue;
    const yaw = poses.yaw[civilian]!;
    rig.standAt(poses.x[civilian]! + detSin(yaw), poses.z[civilian]! + detCos(yaw), yaw + Math.PI);
    const now = offered();
    if (now.verb === "Pet" && now.index === civilian) return civilian;
  }
  throw new Error("no cat or dog at rest could be petted");
}

/** How many have been knocked down so far, by the city's log. */
function knocks(): number {
  const log = city().eventLog();
  let count = 0;
  for (let at = 0; at < log.length; at += EVENT_TRIPLE) if (log[at] === EVENT_KIND.knock) count++;
  return count;
}

/** Car `index` is sent at people until it runs one down, and stands where it began again. */
function runSomebodyDown(index: number): void {
  const { poses } = city();
  const car = rig.cars()[index]!;
  const before = knocks();
  const { x, z } = car.group.position;
  for (const civilian of peopleOut()) {
    const yaw = poses.yaw[civilian]!;
    car.spawnFacing(poses.x[civilian]! - 4 * detSin(yaw), poses.z[civilian]! - 4 * detCos(yaw), yaw, 16);
    rig.run(0.6);
    if (knocks() === before) continue;
    rig.place(index, x, z);
    rig.run(0.5);
    return;
  }
  throw new Error(`car ${index} hit nobody`);
}

beforeAll(async () => {
  rig = await OnFootRig.boot(LINK);
  rig.run(0.5);
  expect(rig.engine["openWorld"].setHour(HOUR), "the clock is set").toBe(true);
  rig.run(SETTLE_S);
});
beforeEach(() => rig.freshAtWheel());
afterAll(() => rig.dispose());

describe("given him on foot before a cat or dog at rest", () => {
  const drawn = () => rig.engine["onFoot"].interact.figure();

  it("when E is pressed, then he is drawn kneeling within reach of it for two seconds or more, and on his feet again within five", () => {
    const animal = standByAnimal();
    rig.press("KeyE");
    const art = rig.engine["openWorld"]["animals"] as AnimalArt;
    let kneeling = 0;
    let nearest = Infinity;
    let sitting = 0;
    for (let frame = 0; frame < 5 / FRAME; frame++) {
      rig.run(FRAME);
      const figure = drawn();
      if (figure?.activity !== ACTIVITY.kneel) continue;
      kneeling += FRAME;
      if (kneeling <= 0.5) sitting = art["sit"][animal]!;
      nearest = Math.min(nearest, hypot2(figure.x - city().poses.x[animal]!, figure.z - city().poses.z[animal]!));
    }
    expect(kneeling, "seconds drawn kneeling").toBeGreaterThan(2);
    expect(sitting, "how far up it sits half a second into it (0 to 1)").toBeGreaterThan(0.85);
    expect(nearest, "how far from its middle he kneels (m)").toBeLessThan(0.95);
    expect(drawn(), "his figure 5 s on").toBeNull();
    expect(rig.walker().state, "his walker").toBe("stand");
  });

  it("when he walks while he kneels, then he is up and walking within a second", () => {
    standByAnimal();
    rig.press("KeyE");
    for (let frame = 0; frame < 3 / FRAME && drawn()?.activity !== ACTIVITY.kneel; frame++) rig.run(FRAME);
    expect(drawn()?.activity, "control: kneeling").toBe(ACTIVITY.kneel);
    rig.hold("KeyS", 1);
    expect(drawn(), "his figure a second after S").toBeNull();
    expect(rig.walker().loco.speed, "his speed (m/s)").toBeGreaterThan(0.5);
  });

  it("when another animal is nearer to him but to the side of the one he looks at, then the one he looks at is offered", () => {
    const animal = standByAnimal();
    const { interact } = rig.engine["onFoot"];
    const { poses } = city();
    const at = rig.torso();
    const other = Array.from({ length: poses.count }, (_, civilian) => civilian).find((civilian) => civilian !== animal && poses.look[civilian]! >>> LOOK.speciesShift !== SPECIES.person)!;
    const aside = rig.walker().facing + 0.6;
    poses.shown[other] = 1;
    poses.speed[other] = 0;
    poses.feetY[other] = poses.feetY[animal]!;
    poses.x[other] = at.x + 0.5 * detSin(aside);
    poses.z[other] = at.z + 0.5 * detCos(aside);
    interact["kind"] = "none";
    expect(offered().index, "the one he looks at, a metre off").toBe(animal);
    poses.speed[animal] = 1;
    expect(offered().index, "control: the nearer one can be petted").toBe(other);
  });

  it("when it walks, then it is not offered", () => {
    const animal = standByAnimal();
    expect(offered().index, "control: it is the one offered").toBe(animal);
    city().poses.speed[animal] = 1;
    expect(offered().index, "what is offered once it walks").not.toBe(animal);
  });
});

describe("given him on foot face to face with somebody in the street", () => {
  it("when E is pressed, then the prompt named her, she speaks by name and turns to him, and the city's own record of her does not change", () => {
    const she = standBySomebody();
    const { state } = city();
    const name = residentFirstName(state, she);
    expect(hud().act?.text, "the prompt").toBe(`Talk to ${name}`);
    const row = () => state.ints.slice(she * RESIDENT_INT_STRIDE, (she + 1) * RESIDENT_INT_STRIDE);
    const before = row();
    const log = city().eventLog().slice();
    rig.press("KeyE");
    expect(hud().said?.name, "who speaks").toBe(name);
    expect(hud().said?.line.length, "her line's length").toBeGreaterThan(0);
    expect(firstMismatch(row(), before), "her row in the city").toBeUndefined();
    expect(firstMismatch(city().eventLog(), log), "the city's log").toBeUndefined();
    rig.run(0.6);
    expect(rig.engine["openWorld"].gaze!.gaze.lookKind[she], "she looks at what the talk asked of her").toBe(STIMULUS.attend);
  });

  it("when E is pressed again, then she says her next line; left alone the words go", () => {
    standBySomebody();
    rig.press("KeyE");
    const first = hud().said?.line;
    rig.press("KeyE");
    expect(hud().said?.line, "her second line").not.toBe(first);
    rig.run(4);
    expect(hud().said, "words up 4 s later").toBeNull();
  });

  it("when he walks off while she speaks, then he is walking within half a second", () => {
    standBySomebody();
    rig.press("KeyE");
    rig.run(0.1);
    expect(rig.engine["onFoot"].interact.busy, "control: he faces her").toBe(true);
    rig.hold("KeyS", 0.5);
    expect(rig.engine["onFoot"].interact.busy, "still held to the talk").toBe(false);
    expect(rig.walker().command, "the pace asked of him (m/s)").toBeGreaterThan(1);
  });

  it("when fire is pressed while she speaks, then he punches as ever", () => {
    standBySomebody();
    rig.press("KeyE");
    const punched = vi.spyOn(rig.walker(), "punch");
    rig.engine["onFoot"].arms.press();
    rig.engine["onFoot"].arms.release();
    expect(punched, "punches").toHaveBeenCalledTimes(1);
    punched.mockRestore();
  });

  it("when he has a pistol in his hand, then she speaks of it", () => {
    standBySomebody();
    rig.press("Digit2");
    rig.press("KeyE");
    expect(["Whoa. Put that away.", "Please, just take what you want."]).toContain(hud().said?.line);
  });

  it("when his car has just run somebody down, then the next person he speaks to says so", () => {
    runSomebodyDown(0);
    standBySomebody();
    rig.press("KeyE");
    expect(["I saw what you did.", "Stay away from me."]).toContain(hud().said?.line);
  });

  it("when he has taken another car, then somebody it runs down is his doing, and somebody his own empty car rolls into is not", () => {
    const world = rig.engine["openWorld"];
    const taken = rig.cars().findIndex((car, index) => index > 0 && car.group.visible && world.canEnter(index));
    expect(taken, "an empty car in the street").toBeGreaterThan(0);
    rig.engine["onFoot"]["host"].adopt(taken);
    rig.sit(taken);
    world["hurtAt"] = -Infinity;
    runSomebodyDown(0);
    expect(world.sinceHurt, "seconds since he hurt somebody, after his empty car did").toBe(Infinity);
    runSomebodyDown(taken);
    expect(world.sinceHurt, "seconds since he hurt somebody, after the car he drives did").toBeLessThan(5);
  });
});
