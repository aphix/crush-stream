import { describe, expect, it } from "vitest";
import { makeCar, launch } from "../../contact/crash-scenarios.test-util.ts";
import { allocatedBytes, untilQuiet } from "../../kernel/alloc-sample.test-util.ts";
import { detCos, detSin } from "../../kernel/physics-core.js";
import { runsDown } from "../../scenes/figure-strike.ts";
import { STATURE_OF_AGE, birthDayFor } from "./civilian-ages.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { dayOf, tickAt } from "./civilian-clock.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, EVENT_TRIPLE, FLAG, HOSPITAL_TICKS, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { AMBULANCE_DELAY_SECONDS, CHEST_HEIGHT, LOOK } from "./civilian-crowd-constants.ts";
import { carAtWalker, FRAME_SECONDS, newCrowd, shownResident, stepUntilShown } from "./civilian-crowd.test-util.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { applyReactionEvents, applySocietyEvents, queueEvents } from "./civilian-events.ts";
import { buildFixtureMap } from "./civilian-graph.test-util.ts";
import { chestMet, LookRay } from "./civilian-look.ts";
import { historyLines } from "./civilian-mood.ts";
import type { CityState } from "./civilian-state.ts";
import { createCrowdPoses } from "./crowd-poses.ts";
import { diesOfWounds } from "./society-day.ts";
import { newCast, societyMap } from "./society-scenes.test-util.ts";
import { placeIn, stageResident } from "./society.test-util.ts";

/** What a car, a fist, a bullet and the hook meet, and what follows in the city: the same for a small child, a school child, a teenager, a grown-up and a very old person. */

const map = buildFixtureMap();
const AGES = [3, 7, 14, 30, 95] as const;
const NOON = 12;
const HOME = placeIn(societyMap, "Rowhome A1-1");

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** A host's crowd with somebody of `age` out in the street: who, and the crowd second. */
function outAt(age: number): { crowd: CivilianCrowd; resident: number; seconds: number } {
  const crowd = newCrowd(map);
  let seconds = stepUntilShown(crowd);
  const resident = shownResident(crowd);
  crowd.state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.birthDay] = birthDayFor(age, dayOf(tickAt(seconds), crowd.state.startHour));
  // She is in view, where nobody grows: her row is told.
  crowd.poses.age[resident] = age;
  seconds += FRAME_SECONDS;
  crowd.step(seconds, [], true);
  expect(crowd.poses.age[resident], "control: her age as she is drawn").toBe(age);
  return { crowd, resident, seconds };
}

/** How often event `kind` names `subject` in the crowd's log. */
function logged(crowd: CivilianCrowd, kind: number, subject: number): number {
  const log = crowd.eventLog();
  let found = 0;
  for (let at = 0; at < log.length; at += EVENT_TRIPLE) if (log[at] === kind && log[at + 1] === subject) found++;
  return found;
}

describe("given somebody of 3, 7, 14, 30 or 95 out in the street and a sedan driving at her at 14 m/s", () => {
  // mutation: sed -i 's/^        const spotY = groundUnder(this.poses, resident, spotX, spotZ);/        if (this.poses.age[resident]! < 13) continue; const spotY = groundUnder(this.poses, resident, spotX, spotZ);/' src/game/ai/civilians/civilian-crowd.ts
  it.each(AGES)("when it reaches somebody of %i, then she is thrown once, out of sight, an ambulance is called for her, and the society has her in hospital", (age) => {
    const { crowd, resident, seconds: start } = outAt(age);
    const { car, place } = carAtWalker(crowd, resident, 6, 14);
    let seconds = start;
    let thrown = 0;
    while (thrown === 0 && seconds < start + 2) {
      seconds += FRAME_SECONDS;
      place(seconds - start);
      crowd.step(seconds, [car], true);
      for (const strike of crowd.takeStrikes()) if (strike.guard === resident) thrown++;
    }
    expect(thrown, "times she was thrown").toBe(1);
    expect(crowd.poses.shown[resident], "still drawn on her feet").toBe(0);
    // Somebody to phone, whom the street has at any hour: sitting on every stoop.
    const caller = Array.from({ length: crowd.state.capacity }, (_, other) => other).find((other) => other >= crowd.state.cast.length && other !== resident && crowd.poses.look[other]! >>> LOOK.speciesShift === SPECIES.person && intAt(crowd.state, other, RESIDENT_INT.alive) === 1)!;
    const node = nearestDoor(crowd, crowd.poses.x[resident]!, crowd.poses.z[resident]!);
    stageResident(crowd.state, caller, { place: node, tick: tickAt(seconds), purpose: PURPOSE.stoopSit, nextDecision: tickAt(seconds) + 100_000 });
    crowd.step(seconds + AMBULANCE_DELAY_SECONDS, [], true);
    expect(logged(crowd, EVENT_KIND.ambulance, resident), "ambulances called for her").toBe(1);
    crowd.step(seconds + 2 * AMBULANCE_DELAY_SECONDS + EVENT_LEAD_TICKS / DECISION_HZ, [], true);
    expect(intAt(crowd.state, resident, RESIDENT_INT.flags) & FLAG.hurt, "in hospital").toBe(FLAG.hurt);
  });
});

/** The place whose door is nearest (x, z). */
function nearestDoor(crowd: CivilianCrowd, x: number, z: number): number {
  const { places } = crowd.state.map;
  let nearest = -1;
  let nearestGap = Infinity;
  for (const [place, { doorX, doorZ, doorNode }] of places.entries()) {
    const gap = Math.hypot(doorX - x, doorZ - z);
    if (doorNode < 0 || gap >= nearestGap) continue;
    nearest = place;
    nearestGap = gap;
  }
  return nearest;
}

describe("given a sedan at 14 m/s and somebody in its way, or under it as it flies", () => {
  const car = makeCar();
  /** The farthest before the car's middle (m) that it runs somebody down, and the highest it may fly over her feet. */
  const reachOf = (size: number): { ahead: number; over: number } => {
    let ahead = 0;
    launch(car, 0, 0, 0, 0, 14);
    while (runsDown(car, 0, ahead, 0, size)) ahead += 0.01;
    let over = 0;
    while (runsDown(car, 0, 0, car.group.position.y - over, size)) over += 0.01;
    return { ahead, over };
  };

  // mutation: sed -i 's/^  const radius = BODY_RADIUS \* size;/  const radius = BODY_RADIUS;/; s/> BODY_HEIGHT \* size)/> BODY_HEIGHT)/' src/game/scenes/figure-strike.ts
  it("when it passes a small child and a grown-up, then it reaches the child later and less far up, as much as she is smaller", () => {
    const grown = reachOf(1);
    const child = reachOf(STATURE_OF_AGE[3]!);
    expect(child.over / grown.over, "how high it still meets her, to a grown-up").toBeCloseTo(STATURE_OF_AGE[3]!, 1);
    expect(grown.ahead - child.ahead, "how much nearer its nose is as it meets her (m): what her body is thinner by").toBeCloseTo(0.3 * (1 - STATURE_OF_AGE[3]!), 1);
    expect(grown.ahead - child.ahead, "nearer (m)").toBeGreaterThan(0.1);
  });
});

describe("given somebody of 3, 7, 14, 30 or 95 a metre in front of a fist", () => {
  // mutation: sed -i 's/ || (held !== null \&\& held\[resident\] === 1)) continue;/ || (held !== null \&\& held[resident] === 1) || this.poses.age[resident]! < 13) continue;/' src/game/ai/civilians/civilian-crowd.ts
  it.each(AGES)("when somebody of %i is punched, then the blow is hers", (age) => {
    const { crowd, resident } = outAt(age);
    const { x, z, yaw, feetY } = crowd.poses;
    const dirX = detSin(yaw[resident]!);
    const dirZ = detCos(yaw[resident]!);
    expect(crowd.punchTarget(x[resident]! - dirX, feetY[resident]!, z[resident]! - dirZ, dirX, dirZ, null)).toBe(resident);
  });
});

describe("given somebody of 3, 7, 14, 30 or 95 standing 8 m down a level line of sight", () => {
  const SHOT_WITHIN = 0.35;
  /** Whom a level ray `high` m over the street meets, of one person of `age` standing there. */
  const metAt = (age: number, high: number): number => {
    const poses = createCrowdPoses(1);
    poses.shown[0] = 1;
    poses.activity[0] = ACTIVITY.none;
    poses.age[0] = age;
    poses.z[0] = 8;
    const ray = Object.assign(new LookRay(), { eyeX: 0, eyeY: high, eyeZ: 0, dirX: 0, dirY: 0, dirZ: 1 });
    return chestMet(poses, 1, null, ray, SHOT_WITHIN, 50, { index: -1, along: 0 }).index;
  };

  // mutation: sed -i 's/(poses.feetY\[figure\]! + chestOver(poses, figure))/(poses.feetY[figure]! + 1.3)/' src/game/ai/civilians/civilian-look.ts
  it.each(AGES)("when it is level with the chest of somebody of %i, then it meets her", (age) => {
    expect(metAt(age, CHEST_HEIGHT * STATURE_OF_AGE[age]!)).toBe(0);
  });

  // mutation: sed -i 's/^    const wide = radius \* sizeOf(poses, figure);/    const wide = radius * 3;/' src/game/ai/civilians/civilian-look.ts
  it.each([3, 7])("when it is level with a grown-up's chest, then it passes over the head of a child of %i", (age) => {
    expect(metAt(30, CHEST_HEIGHT), "control: a grown-up is met").toBe(0);
    expect(metAt(age, CHEST_HEIGHT)).toBe(-1);
  });

  // mutation: sed -i 's/^    const wide = radius \* sizeOf(poses, figure);/    const wide = figure % 2 === 0 ? radius * sizeOf(poses, figure) : radius;/' src/game/ai/civilians/civilian-look.ts
  it("when it is asked for 2000 times among 96 people of every age, then all of the asks together allocate under 8 KB (the sampling profiler's own cost is 4-5 KB)", () => {
    const poses = createCrowdPoses(96);
    poses.shown.fill(1);
    for (let age = 0; age < 96; age++) {
      poses.age[age] = age;
      poses.x[age] = 3;
      poses.z[age] = age;
    }
    const ray = Object.assign(new LookRay(), { eyeX: 0, eyeY: CHEST_HEIGHT, eyeZ: 0, dirX: 0, dirY: 0, dirZ: 1 });
    const met = { index: -1, along: 0 };
    const ask = (): void => {
      for (let call = 0; call < 2000; call++) chestMet(poses, 96, null, ray, SHOT_WITHIN, 50, met);
    };
    expect(untilQuiet(() => allocatedBytes(ask), 8192), "bytes").toBeLessThanOrEqual(8192);
    expect(met.index, "control: the line passes everybody").toBe(-1);
  });
});

describe("given a small child out by a grown-up's hand, and the family at home", () => {
  /** The two of them out together and one of the home in, the knock of `who` applied. */
  function knocked(who: "child" | "grownUp"): { state: CityState; child: number; grownUp: number; atHome: number; tick: number } {
    const cast = newCast(NOON);
    const { state, tick, resident: grownUp } = cast;
    const child = grownUp + 1;
    const atHome = grownUp + 2;
    stageResident(state, grownUp, { place: HOME, home: HOME, tick });
    stageResident(state, child, { place: HOME, home: HOME, tick, age: 7 });
    stageResident(state, atHome, { place: HOME, home: HOME, tick });
    state.ints[grownUp * RESIDENT_INT_STRIDE + RESIDENT_INT.charge] = child;
    state.ints[child * RESIDENT_INT_STRIDE + RESIDENT_INT.guardian] = grownUp;
    queueEvents(state, tick, [EVENT_KIND.knock, who === "child" ? child : grownUp, tick / DECISION_HZ]);
    applyReactionEvents(state, tick + EVENT_LEAD_TICKS);
    return { state, child, grownUp, atHome, tick };
  }

  // mutation: sed -i 's/^  if (grownUp !== NO_PLACE \&\& intAt(state, grownUp, RESIDENT_INT.charge) === resident) letGoOfChild(state, grownUp);$//' src/game/ai/civilians/civilian-events.ts
  it("when the child is run down, then neither has the other by the hand, the child is in hospital until her stay is over, and the one at home hears of it", () => {
    const { state, child, grownUp, atHome, tick } = knocked("child");
    expect(intAt(state, grownUp, RESIDENT_INT.charge), "whom the grown-up has by the hand").toBe(NO_PLACE);
    expect(intAt(state, child, RESIDENT_INT.guardian), "who has the child by the hand").toBe(NO_PLACE);
    expect(intAt(state, child, RESIDENT_INT.flags) & FLAG.hurt, "the child is in hospital").toBe(FLAG.hurt);
    expect(intAt(state, child, RESIDENT_INT.nextDecisionTick), "until").toBe(tick + HOSPITAL_TICKS);
    expect(intAt(state, child, RESIDENT_INT.place), "and is then at home").toBe(HOME);
    applySocietyEvents(state, tick + TICKS_PER_GAME_DAY);
    expect(historyLines(state, atHome).join("\n"), "what the one at home hears").toContain("was knocked down");
  });

  // mutation: sed -i '/^  letGoOfChild(state, resident);$/d' src/game/ai/civilians/civilian-events.ts
  it("when the grown-up is, then neither has the other by the hand and the child is not hurt", () => {
    const { state, child, grownUp } = knocked("grownUp");
    expect(intAt(state, grownUp, RESIDENT_INT.flags) & FLAG.hurt, "control: the grown-up is in hospital").toBe(FLAG.hurt);
    expect(intAt(state, grownUp, RESIDENT_INT.charge), "whom the grown-up has by the hand").toBe(NO_PLACE);
    expect(intAt(state, child, RESIDENT_INT.guardian), "who has the child by the hand").toBe(NO_PLACE);
    expect(intAt(state, child, RESIDENT_INT.flags) & FLAG.hurt, "the child").toBe(0);
  });
});

describe("given somebody whose stay in hospital is over", () => {
  /** Of two hundred such stays of somebody of `age`, how many end in death. */
  function deaths(age: number): number {
    const { state, tick, resident } = newCast(NOON);
    let died = 0;
    for (let knock = 0; knock < 200; knock++) {
      stageResident(state, resident, { place: HOME, home: HOME, tick, age, flags: FLAG.hurt });
      state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.knockTick] = knock;
      if (diesOfWounds(state, resident, tick)) died++;
    }
    return died;
  }

  // mutation: sed -i 's/^  if (intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) return false;$/  if (ageOf(state, resident, dayOf(tick, state.startHour)) < 18) return false;/' src/game/ai/civilians/society-day.ts
  it("when it ends, then the same draw decides at every age", () => {
    const grownUp = deaths(30);
    expect(grownUp, "control: of a grown-up's two hundred").toBeGreaterThan(0);
    for (const age of AGES) expect(deaths(age), `at ${age}`).toBe(grownUp);
  });
});
