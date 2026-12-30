import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { askSubject, EVENT_KIND, EVENT_TRIPLE, NEWS, RESIDENT_INT_STRIDE, SPECIES } from "../ai/civilians/civilian-constants.ts";
import { LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { residentFirstName } from "../ai/civilians/civilian-mood.ts";
import { forgetRumor } from "../ai/civilians/rumor-memory.ts";
import { NO_NEWS, RUMOR, RUMOR_SLOTS } from "../ai/civilians/rumor-table.ts";
import { putNews } from "../ai/civilians/society-rumors.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import type { AnimalArt } from "../present/animal-art.ts";
import { wrapAngle } from "../present/walker-math.ts";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { activeGround } from "../world/ground.ts";
import { HELD } from "../world/openworld/held-items.ts";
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
/** To the side of her he is this far (m) off the way she faces and this far ahead of her. */
const ASIDE_M = 1.1;
const BEFORE_M = 1.2;
/** The thing on her other side is this far (rad) off the way she faces. */
const OTHER_SIDE_RAD = 1;
/** A look is on a thing within this (rad), 5 degrees. */
const ON_IT_RAD = 0.09;
/** Longer (s) than somebody spoken to looks at him. */
const LOOK_OVER_S = 4;
/** Farther from her than anybody notices him (m). */
const UNSEEN_M = 14;

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;

const city = () => rig.engine["openWorld"].city!;
const hud = () => rig.engine["onFoot"].hud()!;
const said = () => `${hud().said?.name}: ${hud().said?.line}`;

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

/** He stands ahead of `she`, wherever she is by now. */
function standBySomebodyAt(she: number): void {
  const { x, z, yaw } = city().poses;
  rig.standAt(x[she]! + AHEAD_M * detSin(yaw[she]!), z[she]! + AHEAD_M * detCos(yaw[she]!), yaw[she]! + Math.PI);
}

/** With the city held still (its `step` does nothing), he stands to the side of somebody who stands alone in it, facing her, and is offered to talk to her: her row in the crowd, and which side of her he is on (1: her +x). */
function standBeside(): { she: number; side: number } {
  const { poses } = city();
  // Whoever he spoke to in the row before still looks at him.
  rig.run(LOOK_OVER_S);
  for (const she of peopleOut()) {
    if (poses.partner[she]! >= 0) continue;
    poses.shown.fill(0);
    poses.shown[she] = 1;
    poses.speed[she] = 0;
    for (const side of [1, -1]) {
      const yaw = poses.yaw[she]!;
      const x = poses.x[she]! + BEFORE_M * detSin(yaw) + side * ASIDE_M * detCos(yaw);
      const z = poses.z[she]! + BEFORE_M * detCos(yaw) - side * ASIDE_M * detSin(yaw);
      rig.standAt(x, z, yaw + Math.PI + side * Math.atan2(ASIDE_M, BEFORE_M));
      const now = offered();
      if (now.verb === "Talk" && now.index === she) return { she, side };
    }
  }
  throw new Error("nobody in the street could be stood beside");
}

/** Where she looks, off the way she faces (rad): the turns of her torso, head and eyes as they are drawn. */
function lookTurn(she: number): number {
  const { torsoTwist, headYaw, eyeYaw } = rig.engine["openWorld"].gaze!.gaze;
  return torsoTwist[she]! + headYaw[she]! + eyeYaw[she]!;
}

/** The way from her to (x, z), off the way she faces (rad). */
function bearingFrom(she: number, x: number, z: number): number {
  const { poses } = city();
  return wrapAngle(Math.atan2(x - poses.x[she]!, z - poses.z[she]!) - poses.yaw[she]!);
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
  it("when E is pressed, then the prompt named her, she speaks by name, and the city's own record of her does not change", () => {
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
  });

  it("when he speaks to somebody who is looking at something on her other side, then she turns her head from it to him, and faces ahead again when the look is over and he has gone", () => {
    const world = rig.engine["openWorld"];
    const { minds } = world;
    // Her own passing thoughts turn her head too.
    world.minds = null;
    // Walking, she could go in at a door or past him before he speaks.
    const still = vi.spyOn(city(), "step").mockImplementation(() => {});
    try {
      const { she, side } = standBeside();
      const { poses } = city();
      const { gaze } = world.gaze!;
      const away = poses.yaw[she]! - side * OTHER_SIDE_RAD;
      gaze.attend(she, poses.x[she]! + 8 * detSin(away), poses.feetY[she]! + 1.5, poses.z[she]! + 8 * detCos(away), 20, 0.9);
      rig.run(1);
      expect(lookTurn(she) * side, "control: she looks the other way, though he stands there (rad)").toBeLessThan(-0.4);
      expect(offered().index, "control: still the one offered").toBe(she);
      rig.press("KeyE");
      rig.run(1);
      const { x, z } = rig.torso();
      expect(Math.abs(wrapAngle(lookTurn(she) - bearingFrom(she, x, z))), "her look off him (rad)").toBeLessThan(ON_IT_RAD);
      expect((gaze.headYaw[she]! + gaze.torsoTwist[she]!) * side, "her head's own turn to his side, not her eyes' alone (rad)").toBeGreaterThan(0.3);
      const behind = poses.yaw[she]! + Math.PI;
      rig.standAt(poses.x[she]! + UNSEEN_M * detSin(behind), poses.z[she]! + UNSEEN_M * detCos(behind), behind);
      let ahead = Infinity;
      for (let frame = 0; frame < 4 / FRAME; frame++) {
        rig.run(FRAME);
        ahead = Math.min(ahead, Math.abs(lookTurn(she)));
      }
      expect(ahead, "the nearest her look came to straight ahead (rad)").toBeLessThan(ON_IT_RAD);
    } finally {
      still.mockRestore();
      world.minds = minds;
    }
  });

  // mutation: sed -i 's/, LOOK_URGENCY, STIMULUS.player);/, LOOK_URGENCY);/' src/game/engine/engine-onfoot-talk.ts
  it("when he goes round to her other side while she looks at him, then her look goes with him", () => {
    const world = rig.engine["openWorld"];
    const { minds } = world;
    world.minds = null;
    const still = vi.spyOn(city(), "step").mockImplementation(() => {});
    try {
      const { she, side } = standBeside();
      const { poses } = city();
      const offHim = (): number => {
        const { x, z } = rig.torso();
        return Math.abs(wrapAngle(lookTurn(she) - bearingFrom(she, x, z)));
      };
      rig.press("KeyE");
      rig.run(1);
      expect(lookTurn(she) * side, "control: she looks to the side he spoke from (rad)").toBeGreaterThan(0.3);
      const yaw = poses.yaw[she]!;
      rig.standAt(poses.x[she]! + BEFORE_M * detSin(yaw) - side * ASIDE_M * detCos(yaw), poses.z[she]! + BEFORE_M * detCos(yaw) + side * ASIDE_M * detSin(yaw), yaw + Math.PI - side * Math.atan2(ASIDE_M, BEFORE_M));
      rig.run(1);
      const { x, z } = rig.torso();
      expect(bearingFrom(she, x, z) * side, "control: he stands on her other side (rad)").toBeLessThan(-0.3);
      expect(offHim(), "her look off him (rad)").toBeLessThan(ON_IT_RAD);
    } finally {
      still.mockRestore();
      world.minds = minds;
    }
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
    world["players"]!["harmUntil"].fill(-Infinity);
    runSomebodyDown(0);
    expect(world.didHarm, "blamed for what his empty car did").toBe(false);
    runSomebodyDown(taken);
    expect(world.didHarm, "blamed for what the car he drives did").toBe(true);
  });

  it("when the car another player drives runs somebody down, then it is that player's doing and not his", () => {
    const FRIEND = 5;
    const world = rig.engine["openWorld"];
    const players = world["players"]!;
    players["harmUntil"].fill(-Infinity);
    const his = rig.cars().findIndex((car, index) => index > 0 && car.group.visible && world.canEnter(index));
    expect(his, "an empty car in the street").toBeGreaterThan(0);
    const driver = vi.spyOn(rig.engine["desk"].table, "driverOf").mockImplementation((car) => (car === his ? FRIEND : -1));
    try {
      runSomebodyDown(his);
      expect(players.didHarm(FRIEND, world.crowdTime(), false, null), "the friend blamed").toBe(true);
      expect(world.didHarm, "he himself blamed").toBe(false);
    } finally {
      driver.mockRestore();
    }
  });

  /** She has seen him do `news`, and nobody else knows of anything. */
  function letHerKnow(she: number, news: number): void {
    const { state } = city();
    const tick = state.nextTick;
    for (let slot = 0; slot < RUMOR_SLOTS; slot++) {
      forgetRumor(state, slot);
      state.rumors.set(slot, RUMOR.news, NO_NEWS);
    }
    putNews(state, news, rig.engine["openWorld"].ownPlayer, 0, tick, she);
    rig.engine["openWorld"]["players"]!["harmUntil"].fill(-Infinity);
  }

  // mutation: sed -i 's/^      this.rumor = tellPlayer(.*$//' src/game/engine/engine-onfoot-talk.ts
  // mutation: sed -i 's/^      this.shuns = .*$//' src/game/engine/engine-onfoot-talk.ts
  it("when he speaks to somebody who has heard what he did, then she says so and wants no more of him", () => {
    const she = standBySomebody();
    letHerKnow(she, NEWS.stoleCar);
    rig.press("KeyE");
    expect(said()).toBe(`${residentFirstName(city().state, she)}: You're the one who stole a car.`);
    rig.press("KeyE");
    expect(["I don't want any trouble.", "Just leave me alone."]).toContain(hud().said?.line);
  });

  // mutation: sed -i 's/this.talk.notice(this.host.people(), /void (this.host.people(), /' src/game/engine/engine-onfoot-interact.ts
  // mutation: sed -i 's/ || this.sinceRemark < REMARK_EVERY_S) return;/) return;/' src/game/engine/engine-onfoot-talk.ts
  it("when somebody near him has heard of a good deed of his, then she says so of herself, once", () => {
    const she = standBySomebody();
    rig.run(LOOK_OVER_S);
    letHerKnow(she, NEWS.fedStray);
    rig.engine["onFoot"].interact.talk["sinceRemark"] = Infinity;
    standBySomebodyAt(she);
    rig.run(1.1);
    expect(said()).toBe(`${residentFirstName(city().state, she)}: You're the one who fed a stray.`);
    rig.run(LOOK_OVER_S);
    standBySomebodyAt(she);
    rig.run(1.1);
    expect(hud().said, "a few seconds later").toBe(null);
  });

  // mutation: sed -i 's/ || !wouldTalk(crowd, resident)) continue;/) continue;/' src/game/engine/engine-onfoot-talk.ts
  // mutation: sed -i 's/if (metres >= least || people.wallBetween(.*$/if (metres >= least) continue;/' src/game/engine/engine-onfoot-talk.ts
  it("when somebody near him who has heard of him is asleep, in handcuffs or behind a wall, then she says nothing to him; awake and in the open she does", () => {
    const { she } = standBeside();
    letHerKnow(she, NEWS.fedStray);
    const still = vi.spyOn(city(), "step").mockImplementation(() => {});
    const wall = vi.spyOn(rig.engine["openWorld"], "wallBetween").mockReturnValue(false);
    const { interact } = rig.engine["onFoot"];
    const { poses } = city();
    const saysWhile = (activity: number, isWalled: boolean): boolean => {
      poses.activity[she] = activity;
      wall.mockReturnValue(isWalled);
      interact.talk.hush();
      interact.talk["sinceRemark"] = Infinity;
      interact.talk["sinceStare"] = Infinity;
      rig.run(FRAME);
      return hud().said !== null;
    };
    try {
      expect([saysWhile(ACTIVITY.asleep, false), saysWhile(ACTIVITY.cuffed, false), saysWhile(ACTIVITY.idle, true), saysWhile(ACTIVITY.idle, false)], "asleep, cuffed, walled off, there").toEqual([false, false, false, true]);
    } finally {
      still.mockRestore();
      wall.mockRestore();
    }
  });

  // mutation: sed -i 's/ this.raiseDeed(crowd, NEWS.fedStray, .*$/;/' src/game/engine/engine-openworld.ts
  // mutation: sed -i '/^      if (this.crowd !== null \&\& body !== undefined) this.raiseDeed(this.crowd, NEWS.stoleCar/d' src/game/engine/engine-openworld.ts
  // mutation: sed -i 's/^    if (this.players?.harm(actor, crowd.crowdSeconds) === true) /    /' src/game/engine/engine-openworld.ts
  it("when he feeds a dog, takes a car and runs two people down one after the other, then each is news once", () => {
    const world = rig.engine["openWorld"];
    const news = () => Array.from(city().eventLog()).filter((_, at, log) => at % EVENT_TRIPLE === 1 && log[at - 1] === EVENT_KIND.news).map((subject) => subject % 256);
    const before = news().length;
    world["players"]!["harmUntil"].fill(-Infinity);
    world.feedAnimal(city().poses.count, HELD.sandwich);
    world.carCrime(0, 1, SEAT_DRIVER);
    for (let blow = 0; blow < 2; blow++) world["noteHarm"](city(), 0, 0, 0);
    expect(news().slice(before).join()).toBe([NEWS.fedStray, NEWS.stoleCar, NEWS.hurtSomebody].join());
  });

  // mutation: sed -i 's/ \&\& (this.onFoot.active || (this.audioOn \&\& this.musicVolume > 0));/;/' src/game/engine/engine.ts
  it("when the radio is listened for, then he hears it on foot, and at the wheel only with the music up", () => {
    const heard: boolean[] = [];
    const listen = vi.spyOn(rig.engine["radioCaption"], "frame").mockImplementation((_crowd, _x, _z, hears) => void heard.push(hears));
    const volume = rig.engine["musicVolume"];
    const on = rig.engine["audioOn"];
    try {
      const hears = (audioOn: boolean, music: number): boolean | undefined => {
        rig.engine["audioOn"] = audioOn;
        rig.engine["musicVolume"] = music;
        rig.run(FRAME);
        return heard.at(-1);
      };
      rig.getOut();
      expect(hears(false, 0), "on foot").toBe(true);
      rig.getIn();
      expect(hears(true, 0), "at the wheel, music down").toBe(false);
      expect(hears(false, 0.5), "at the wheel, sound off").toBe(false);
      expect(hears(true, 0.5), "at the wheel, music up").toBe(true);
    } finally {
      listen.mockRestore();
      rig.engine["musicVolume"] = volume;
      rig.engine["audioOn"] = on;
    }
  });

  // mutation: sed -i 's/^    if (word !== null) this.shouts.say(word.name, word.line);//' src/game/engine/engine-onfoot.ts
  // mutation: sed -i 's/ \&\& actorOfAsk(log\[at + 1\]!) === this.scene.ownActor()) {/) {/' src/game/engine/engine-openworld-law.ts
  it("when a cop has a word with him over a stolen car somebody called about, then he reads the officer's name and what is said of him, once; a word with another player he does not read", () => {
    rig.getOut();
    rig.run(LOOK_OVER_S);
    const crowd = city();
    const { state } = crowd;
    const me = rig.engine["openWorld"].ownPlayer;
    const actor = rig.engine["seat"].carIndex;
    putNews(state, NEWS.stoleCar, me, 3, state.nextTick, state.cast.length + 1);
    const slot = Array.from({ length: RUMOR_SLOTS }, (_, at) => at).find((at) => state.rumors.get(at, RUMOR.about) === me && state.rumors.get(at, RUMOR.news) === NEWS.stoleCar)!;
    state.rumors.set(slot, RUMOR.called, 1);
    const isOfficers = (): boolean => /^Officer /.test(hud().said?.name ?? "");
    crowd.raiseEvent(EVENT_KIND.askedPlayer, askSubject(actor + 1, 0), crowd.crowdSeconds);
    rig.run(3 * FRAME);
    expect(isOfficers(), "said to another").toBe(false);
    crowd.raiseEvent(EVENT_KIND.askedPlayer, askSubject(actor, 0), crowd.crowdSeconds + 0.01);
    rig.run(3 * FRAME);
    expect(said()).toMatch(/^Officer .+: People tell me you stole a car\. I'll be watching you\.$/);
    rig.run(6);
    expect(isOfficers(), "six seconds later").toBe(false);
  });
});
