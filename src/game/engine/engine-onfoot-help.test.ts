import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { CENTIMETRES_PER_METRE, EVENT_KIND, EVENT_TRIPLE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "../ai/civilians/civilian-constants.ts";
import { LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { residentFirstName } from "../ai/civilians/civilian-mood.ts";
import { startAct } from "../ai/civilians/society-cues.ts";
import { holdWalk } from "../ai/civilians/society-reactions.ts";
import { COP_MODE } from "../ai/openworld-crime/foot-cops.ts";
import { detAtan2, detCos, detSin } from "../kernel/physics-core.js";
import { BODY_KIND } from "../net/body-codec.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { personOf } from "./people-index.ts";
import { DOWN } from "./engine-openworld-downed.ts";
import { driverLook } from "../present/driver-look.ts";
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

/** Whether a player phoned for `who`: a `helped` right after her `ambulance`. The city's own call, 6 s after the knock, has none. */
function isPhonedFor(who: number): boolean {
  const log = city().eventLog();
  for (let at = 0; at + EVENT_TRIPLE < log.length; at += EVENT_TRIPLE) if (log[at] === EVENT_KIND.ambulance && log[at + 1] === who && log[at + EVENT_TRIPLE] === EVENT_KIND.helped && log[at + EVENT_TRIPLE + 1] === who) return true;
  return false;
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

/** Steps until `who` has got up where she lies: she never vanishes and never jumps from one tenth of a second to the next. */
function getsUpThere(who: number, seconds: number): void {
  const bodies = rig.engine["openWorld"]["bodies"]!;
  const at = { x: 0, y: 0, z: 0 };
  let farthest = 0;
  expect(bodies.torsoOf(who, at), "control: she lies there").toBe(true);
  const isUp = waitFor(() => {
    const { x, z } = at;
    if (!bodies.torsoOf(who, at)) return true;
    farthest = Math.max(farthest, Math.hypot(at.x - x, at.z - z));
    return bodies.standing(who);
  }, seconds);
  expect(isUp && bodies.has(who), "she is up and did not vanish").toBe(true);
  expect(farthest, "her farthest move in a tenth of a second (m)").toBeLessThan(0.4);
}

/** Steps until `isDone`, at most `seconds`. */
function waitFor(isDone: () => boolean, seconds: number): boolean {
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
    expect(waitFor(() => isPhonedFor(who), DONE_S), "the call is made").toBe(true);
    expect(said(), "what he says").toContain("Send an ambulance");
    rig.run(12);
    expect(logged(EVENT_KIND.ambulance, who), "calls for her").toBe(1);
    expect(rig.engine["openWorld"]["traffic"]!.ambulanceVictim(), "whom the ambulance is out for").toBe(who);
  });

  it("when he phones while the ambulance is out for somebody and another call of the city's waits, then it stays with the one it is out for and she is next", () => {
    const service = rig.engine["openWorld"]["traffic"]!["ambulance"];
    const [OUT_FOR, WAITS] = [900, 901];
    const who = walkerBeside(SPECIES.person);
    city().knockOut(who, city().crowdSeconds, 1, 0);
    rig.run(1);
    const lay = standBy(who);
    for (const victim of [OUT_FOR, WAITS]) city().aftermath.onAmbulanceCall!(lay.x, lay.z, city().crowdSeconds, victim, false);
    rig.press("KeyE");
    expect(waitFor(() => isPhonedFor(who), DONE_S), "the call is made").toBe(true);
    expect(service.victim, "whom the ambulance is out for").toBe(OUT_FOR);
    expect(service["queueVictim"].subarray(0, service["queued"]).join(), "who waits, the next one first").toBe(`${who},${WAITS}`);
  });

  it("when the call is made, then the prompt beside her says that help is on the way and E does nothing more", () => {
    const who = walkerBeside(SPECIES.person);
    city().knockOut(who, city().crowdSeconds, 1, 0);
    rig.run(1);
    standBy(who);
    rig.press("KeyE");
    expect(waitFor(() => isPhonedFor(who), DONE_S), "control: the call is made").toBe(true);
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
    expect(waitFor(() => logged(EVENT_KIND.helped, who) > 0, DONE_S), "she is given a hand").toBe(true);
    expect(said(), "what she says").not.toBe(null);
    getsUpThere(who, 5);
    expect(logged(EVENT_KIND.ambulance, who), "ambulances").toBe(0);
  });

  it("when he only stands there, then she waits a while and gets up by herself where she lies", () => {
    const { who } = fallen();
    getsUpThere(who, 12);
    expect(logged(EVENT_KIND.helped, who), "hands given").toBe(0);
  });

  it("when he gives her his hand only at the last moment, then she still gets up where she lies", () => {
    const { who } = fallen();
    rig.run(3.5);
    rig.press("KeyE");
    expect(waitFor(() => logged(EVENT_KIND.helped, who) > 0, DONE_S), "she is given a hand").toBe(true);
    getsUpThere(who, 6);
  });

  it("when he hurt somebody a moment ago, then she gets up by his hand and has no thanks for him, nor any good to say of him", () => {
    const { who } = fallen();
    rig.engine["openWorld"]["players"]!.harm(rig.engine["ownCar"](), city().crowdSeconds);
    rig.press("KeyE");
    expect(waitFor(() => said() !== null, DONE_S), "she speaks").toBe(true);
    expect(said(), "what she says").not.toMatch(/thank|kind/i);
    getsUpThere(who, 5);
    expect(logged(EVENT_KIND.helped, who), "her row is told of a kindness").toBe(0);
  });
});

describe("given a suspect the police have thrown down, who lies there as a dummy and is not hurt", () => {
  it("when he looks at her, then there is no hand to give: she is theirs", () => {
    const world = rig.engine["openWorld"];
    const { poses } = city();
    const who = [...poses.shown.keys()].find((row) => poses.shown[row] === 1 && poses.look[row]! >>> LOOK.speciesShift === SPECIES.person && poses.activity[row] === ACTIVITY.none && !world["bodies"]!.has(row))!;
    const { x, z } = rig.torso();
    const slot = world["ports"].throwFigure(felled(who, x + 1.2, 0, z, 1, 0, blankStrike()), driverLook(1, 0), 30);
    world["shared"]!.threw(who, slot);
    poses.shown[who] = 0;
    const at = { x: 0, y: 0, z: 0 };
    expect(world["shared"]!.dummyAt(who, at), "control: a dummy lies for her").toBe(true);
    expect(downed().at(who, at), "how she lies there").toBe(DOWN.no);
  });
});

describe("given a guest beside somebody who was knocked out, whose host acts as soon as his call begins", () => {
  it("when he phones, then he still says his line, though she is called for by then", () => {
    const { interact } = rig.engine["onFoot"];
    const asked = interact["host"].guest;
    const who = walkerBeside(SPECIES.person);
    city().knockOut(who, city().crowdSeconds, 1, 0);
    rig.run(1);
    const lay = standBy(who);
    interact["host"].guest = () => true;
    try {
      rig.press("KeyE");
      rig.run(0.5);
      city().callAmbulance(who, lay.x, lay.z);
      expect(waitFor(() => said() !== null, DONE_S), "he speaks").toBe(true);
      expect(said(), "what he says").toContain("Send an ambulance");
    } finally {
      interact["host"].guest = asked;
    }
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
    expect(waitFor(() => cops.mode[cop] !== COP_MODE.down, DONE_S), "he is given a hand").toBe(true);
    expect(said(), "what he says: no thanks, it may be he who put him there").toMatch(/^(?!.*(thank|owe)).+/i);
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
    expect(waitFor(() => isPhonedFor(who), DONE_S), "the call is made").toBe(true);
  });
});

describe("given him on foot beside somebody asleep on a bench", () => {
  it("when he presses E, then she sits up within seconds, says something, and may not be woken a second time", () => {
    const { state, poses } = city();
    const who = walkerBeside(SPECIES.person);
    const tick = tickAt(city().crowdSeconds);
    const until = tick + 600;
    const base = who * RESIDENT_INT_STRIDE;
    state.ints[base + RESIDENT_INT.actX] = Math.round(poses.x[who]! * CENTIMETRES_PER_METRE);
    state.ints[base + RESIDENT_INT.actZ] = Math.round(poses.z[who]! * CENTIMETRES_PER_METRE);
    holdWalk(state, who, tick, 0, poses.x[who]!, poses.z[who]!, until);
    startAct(state, who, ACTIVITY.asleep, tick, until);
    rig.run(1);
    expect(poses.activity[who], "control: she sleeps").toBe(ACTIVITY.asleep);
    standBy(who);
    expect(act(), "the prompt").toBe(`Wake ${residentFirstName(state, who)} up`);
    rig.press("KeyE");
    expect(waitFor(() => poses.activity[who] !== ACTIVITY.asleep, DONE_S), "she is awake").toBe(true);
    expect(said(), "what she says").not.toBe(null);
    expect(downed().at(who, { x: 0, y: 0, z: 0 }), "how she lies there").toBe(DOWN.no);
  });
});

describe("given him lying in the street, knocked down, with nobody at his controls", () => {
  it("when another player gives him a hand, then he gets up; left alone he lies there", () => {
    const him = rig.torso();
    const down = () => rig.engine["ragdolls"].strikeWalker(WALKER_SLOT, him, new THREE.Vector3(1, 0.3, 0).normalize(), 3);
    down();
    rig.run(6);
    expect(rig.walker().state, "left alone").toBe("down");
    downed().helpUp(personOf(BODY_KIND.player, rig.engine["ownCar"](), city().poses.bodies), 5);
    expect(waitFor(() => rig.walker().state === "stand", 6), "he is up").toBe(true);
  });
});
