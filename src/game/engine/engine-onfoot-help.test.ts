import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { EVENT_KIND, EVENT_TRIPLE, SPECIES } from "../ai/civilians/civilian-constants.ts";
import { LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { residentFirstName } from "../ai/civilians/civilian-mood.ts";
import { COP_MODE } from "../ai/openworld-crime/foot-cops.ts";
import { detAtan2, detCos, detSin } from "../kernel/physics-core.js";
import { BODY_KIND } from "../net/body-codec.ts";
import { personOf } from "./people-index.ts";
import { DOWN } from "./engine-openworld-downed.ts";
import { blankStrike, felled } from "../scenes/figure-strike.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";
import { freshCity } from "./openworld-street.test-util.ts";

/** He stands this far (m) from whoever lies there: within reach. */
const BESIDE_M = 1.2;
/** The longest from the press to the hand or the call, the walk to her with it (s). */
const DONE_S = 5;

let rig: OnFootRig;
const act = () => rig.engine["onFoot"].hud()!.act?.text ?? null;
const said = () => rig.engine["onFoot"].interact.talk.said?.line ?? null;
const city = () => rig.engine["openWorld"]["crowd"]!;
const downed = () => rig.engine["openWorld"].downed!;

/** How often event `kind` names `who` in the crowd's log. */
function logged(kind: number, who: number): number {
  const log = city().eventLog();
  let times = 0;
  for (let at = 0; at < log.length; at += EVENT_TRIPLE) if (log[at] === kind && log[at + 1] === who) times++;
  return times;
}

/** A walker of species `species` out in the street, with him stood a few metres from her until she has a body. */
function walkerBeside(species: number): number {
  const { poses } = city();
  for (let who = 0; who < poses.count; who++) {
    if (poses.shown[who] === 0 || poses.activity[who] !== ACTIVITY.none || poses.look[who]! >>> LOOK.speciesShift !== species || poses.feetY[who]! > 0.05) continue;
    rig.standAt(poses.x[who]! + 2.5, poses.z[who]! + 2.5, 0);
    rig.run(0.5);
    if (rig.engine["openWorld"]["bodies"]!.has(who)) return who;
  }
  throw new Error(`nobody of species ${species} walks in the street`);
}

/** A cat or dog drawn out in the street, with him a few metres off. */
function animalInStreet(): number {
  const { poses } = city();
  for (let who = 0; who < poses.count; who++) {
    if (poses.shown[who] === 0 || poses.look[who]! >>> LOOK.speciesShift === SPECIES.person || poses.feetY[who]! > 0.05) continue;
    rig.standAt(poses.x[who]! + 2, poses.z[who]! + 2, 0);
    return who;
  }
  throw new Error("no cat or dog is out");
}

/** He stands beside where `who` lies, looking at her. */
function standBy(who: number): { x: number; y: number; z: number } {
  const at = { x: 0, y: 0, z: 0 };
  expect(downed().at(who, at), "control: she lies there").not.toBe(DOWN.no);
  for (let turn = 0; turn < 8; turn++) {
    const yaw = (turn * Math.PI) / 4;
    const x = at.x + BESIDE_M * detSin(yaw);
    const z = at.z + BESIDE_M * detCos(yaw);
    if (rig.engine["openWorld"].wallBetween(x, 1, z, at.x, 1, at.z)) continue;
    rig.standAt(x, z, detAtan2(at.x - x, at.z - z));
    if (act() !== null) return at;
  }
  throw new Error("no prompt from any side of her");
}

/** Whether `who` is seen on her feet: her body, or the crowd's figure once that has gone back to it. */
function isUp(who: number): boolean {
  const bodies = rig.engine["openWorld"]["bodies"]!;
  return bodies.has(who) ? bodies.standing(who) : city().poses.shown[who] === 1 && city().poses.lying[who] === 0;
}

/** Steps until `isDone`, at most `seconds`. */
function until(isDone: () => boolean, seconds: number): boolean {
  for (let t = 0; t < seconds && !isDone(); t += 0.1) rig.run(0.1);
  return isDone();
}

beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=beef");
});
beforeEach(() => {
  freshCity(rig);
  rig.engine["openWorld"].setHour(12);
  rig.run(1);
  rig.getOut();
});
afterAll(() => rig.dispose());

describe("given him on foot beside somebody who was knocked out", () => {
  it("when he presses E, then an ambulance is called for her within seconds, once, he says so on the phone, and the prompt says it is on its way", () => {
    const who = walkerBeside(SPECIES.person);
    city().knockOut(who, city().crowdSeconds, 1, 0);
    rig.run(1);
    standBy(who);
    expect(act(), "the prompt").toBe("Call an ambulance");
    const before = logged(EVENT_KIND.ambulance, who);
    expect(before, "control: nobody has called yet").toBe(0);
    rig.press("KeyE");
    expect(until(() => logged(EVENT_KIND.ambulance, who) > 0, DONE_S), "the call is made").toBe(true);
    expect(said(), "what he says").toContain("Send an ambulance");
    rig.run(12);
    expect(logged(EVENT_KIND.ambulance, who), "calls for her").toBe(1);
    expect(rig.engine["openWorld"]["traffic"]!.ambulanceVictim(), "whom the ambulance is out for").toBe(who);
  });

  it("when the call is made, then the prompt beside her says that help is on the way and E does nothing more", () => {
    const who = walkerBeside(SPECIES.person);
    city().knockOut(who, city().crowdSeconds, 1, 0);
    rig.run(1);
    standBy(who);
    rig.press("KeyE");
    expect(until(() => logged(EVENT_KIND.ambulance, who) > 0, DONE_S), "control: the call is made").toBe(true);
    rig.run(2.5);
    standBy(who);
    expect(act(), "the prompt").toBe("Help is on the way");
    rig.press("KeyE");
    rig.run(DONE_S);
    expect(logged(EVENT_KIND.ambulance, who), "calls for her").toBe(1);
  });
});

describe("given him on foot beside somebody who only fell", () => {
  /** She has been pushed over with nothing broken, and he stands by her. */
  function fallen(): { who: number; name: string } {
    const who = walkerBeside(SPECIES.person);
    const bodies = rig.engine["openWorld"]["bodies"]!;
    const { poses } = city();
    const x = poses.x[who]!;
    const z = poses.z[who]!;
    bodies.tumble(poses, who, x, z, felled(who, x, 0, z, 1, 0, blankStrike()));
    rig.run(0.6);
    expect(bodies.has(who) && !bodies.standing(who), "control: she is off her feet").toBe(true);
    standBy(who);
    return { who, name: residentFirstName(city().state, who) };
  }

  it("when he presses E, then she is told of the hand, is on her feet soon and thanks him; no ambulance is called", () => {
    const { who, name } = fallen();
    expect(act(), "the prompt").toBe(`Help ${name} up`);
    rig.press("KeyE");
    expect(until(() => logged(EVENT_KIND.helped, who) > 0, DONE_S), "she is given a hand").toBe(true);
    expect(said(), "what she says").not.toBe(null);
    expect(until(() => isUp(who), 5), "she is up").toBe(true);
    expect(logged(EVENT_KIND.ambulance, who), "ambulances").toBe(0);
  });

  it("when he hurt somebody a moment ago, then she gets up by his hand and has no thanks for him, nor any good to say of him", () => {
    const { who } = fallen();
    rig.engine["openWorld"]["players"]!.harm(rig.engine["ownCar"](), city().crowdSeconds);
    rig.press("KeyE");
    expect(until(() => said() !== null, DONE_S), "she speaks").toBe(true);
    expect(said(), "what she says").not.toMatch(/thank|kind/i);
    expect(until(() => isUp(who), 5), "she is up").toBe(true);
    expect(logged(EVENT_KIND.helped, who), "her row is told of a kindness").toBe(0);
  });
});

describe("given him on foot beside a foot cop who was knocked down", () => {
  it("when he presses E, then the cop is up where he lay long before he would have come back, his dummy gone, and back on his beat", () => {
    const law = rig.engine["openWorld"]["law"]!;
    const { cops, walkers } = law["scene"].foot;
    const cop = cops.mode.indexOf(COP_MODE.patrol);
    rig.standAt(walkers.x[cop]! + 2, walkers.z[cop]! + 2, 0);
    law["scene"]["beatCop"](cop, 1, 0);
    rig.run(1.5);
    const who = personOf(BODY_KIND.cop, cop, city().poses.bodies);
    const lay = standBy(who);
    expect(act(), "the prompt").toBe("Help the officer up");
    rig.press("KeyE");
    expect(until(() => cops.mode[cop] !== COP_MODE.down, DONE_S), "he is given a hand").toBe(true);
    expect(law.copPoses.shown[cop], "he is drawn").toBe(1);
    expect(Math.hypot(law.copPoses.x[cop]! - lay.x, law.copPoses.z[cop]! - lay.z), "from where he lay (m)").toBeLessThan(1);
    expect(rig.engine["openWorld"]["shared"]!.dummy(who), "the dummy that lay for him").toBe(-1);
    rig.run(1.5);
    expect(cops.mode[cop], "on his beat").toBe(COP_MODE.patrol);
  });
});

describe("given him on foot beside a dog or a cat that was run down", () => {
  it("when he presses E, then the vet is called for it", () => {
    const who = animalInStreet();
    city().knockOut(who, city().crowdSeconds, 1, 0);
    rig.run(1);
    standBy(who);
    expect(act(), "the prompt").toBe("Call the vet");
    rig.press("KeyE");
    expect(until(() => logged(EVENT_KIND.ambulance, who) > 0, DONE_S), "the call is made").toBe(true);
  });
});
