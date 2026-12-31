import { hypot2 } from "../../kernel/physics-core.js";
import { describe, expect, it } from "vitest";
import { ACTIVITY } from "./civilian-activity.ts";
import { ADULT_AGE } from "./civilian-ages.ts";
import { dayOf } from "./civilian-clock.ts";
import { DECISION_HZ, MAX_PATH_NODES, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { LOOK } from "./civilian-crowd-constants.ts";
import { buildFixtureMap } from "./civilian-graph.test-util.ts";
import { legPositionAt } from "./civilian-leg.test-util.ts";
import { LegPose } from "./civilian-leg.ts";
import { drawnAgeOf } from "./civilian-state.ts";
import { SIZE_OF_SPECIES, sizeOf } from "./crowd-poses.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";

const map = buildFixtureMap();

describe("given a crowd one frame old", () => {
  // mutation: sed -i '/^      poses.age\[resident\] = age;/d' src/game/ai/civilians/crowd-placing.ts
  it("when nobody has seen most of its people yet, then every row has its person's own age, a hidden child's too", () => {
    const crowd = newCrowd(map);
    crowd.step(0.25, [], true);
    const { state, poses } = crowd;
    const people = Array.from({ length: poses.count }, (_, resident) => resident).filter((resident) => state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.species] === SPECIES.person);
    const wrong = people.filter((resident) => poses.age[resident] !== drawnAgeOf(state, resident, dayOf(0, state.startHour)));
    expect(wrong.join(), "people whose row has another age").toBe("");
    expect(people.filter((resident) => poses.shown[resident] === 0 && poses.abed[resident] === 0 && poses.age[resident]! < ADULT_AGE).length, "control: hidden children").toBeGreaterThan(0);
  });
});

describe("given a street with children on it as the day turns", () => {
  it("when midnight comes, then nobody who is in view grows a year in it, and those who are not do", () => {
    const crowd = newCrowd(map);
    const { state, poses } = crowd;
    const people = Array.from({ length: poses.count }, (_, resident) => resident).filter((resident) => state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.species] === SPECIES.person);
    let [seen, aged, days] = [0, 0, 0];
    let day = dayOf(0, state.startHour);
    const before = { shown: poses.shown.slice(), age: poses.age.slice() };
    for (let seconds = STEP_SECONDS; days < 4; seconds += STEP_SECONDS) {
      crowd.step(seconds, [], true);
      const now = dayOf(Math.floor(seconds * DECISION_HZ), state.startHour);
      if (now !== day) {
        days++;
        for (const resident of people) {
          if (poses.age[resident] !== before.age[resident]) aged++;
          if (before.shown[resident] === 0 || before.age[resident]! >= ADULT_AGE) continue;
          seen++;
          expect(poses.age[resident], `resident ${resident}, in view as day ${now} began`).toBe(before.age[resident]);
        }
      }
      day = now;
      before.shown.set(poses.shown);
      before.age.set(poses.age);
    }
    expect(aged, "control: birthdays out of view").toBeGreaterThan(0);
    expect(seen, "control: children in view at midnight").toBeGreaterThan(0);
  });
});

describe("given a crowd whose cat was born today", () => {
  // mutation: sed -i 's/^      poses.age\[resident\] = age;/      if (ints[intBase + RESIDENT_INT.species] === SPECIES.person) poses.age[resident] = age;/' src/game/ai/civilians/crowd-placing.ts
  it("when it is placed, then its row has its own age, which it is drawn as small by", () => {
    const crowd = newCrowd(map);
    const { state, poses } = crowd;
    const cat = state.cast.findIndex(({ member }) => member.species === SPECIES.cat);
    state.ints[cat * RESIDENT_INT_STRIDE + RESIDENT_INT.birthDay] = dayOf(0, state.startHour);
    crowd.step(0.25, [], true);
    expect(poses.age[cat]).toBe(0);
    expect(sizeOf(poses, cat)).toBeLessThan(0.6 * SIZE_OF_SPECIES[SPECIES.cat]!);
  });
});

const DAY_SECONDS = TICKS_PER_GAME_DAY / DECISION_HZ;
/** A power of two, so the clock sums exactly; a sample for the stuck check every this many steps (one second). */
const STEP_SECONDS = 0.25;
const SAMPLE_EVERY = 4;
/** A walker covers over a metre a second, but a path that turns back on itself at a corner nets almost none for a moment: stuck is moving less than this in two looks in a row on one leg (standing at a car to get in or out is the clip's own, and so is standing at a door between legs or in a fight that holds her walk: only a civilian on a leg can be stuck, and one is who does not walk on when the fight is over). */
const STUCK_METRES = 0.2;
const STUCK_LOOKS = 2;
/** Whoever stands this near the node her car stands at is at it. */
const AT_CAR_METRES = 3;
const MIN_LEGS = 100;
const MIN_ANIMAL_METRES = 50;

type DayReport = { legs: number; badLegs: string[]; stuck: string[]; metres: Map<number, number>; species: Map<number, number>; animalsShown: number; animalsLookedAsPersons: number };

/** Where the crowd has resident `resident` at `seconds`, into `out`: where it shows her, else where an animal walks in the brain; false when they are not out. */
function whereAt(crowd: CivilianCrowd, resident: number, seconds: number, out: LegPose): boolean {
  if (crowd.poses.shown[resident] === 1) {
    out.x = crowd.poses.x[resident]!;
    out.z = crowd.poses.z[resident]!;
    return true;
  }
  return crowd.state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.species] !== SPECIES.person && legPositionAt(crowd.state, resident, seconds, out);
}

/** Whether the leg resident `resident` was just given starts at a door or portal and ends at the door of the place it is going to. */
function legProblem(crowd: CivilianCrowd, resident: number, doorsAndPortals: ReadonlySet<number>): string | null {
  const { state } = crowd;
  const base = resident * RESIDENT_INT_STRIDE;
  const first = resident * MAX_PATH_NODES;
  const count = state.ints[base + RESIDENT_INT.pathCount]!;
  const start = state.pathNodes[first]!;
  const end = state.pathNodes[first + count - 1]!;
  const place = state.ints[base + RESIDENT_INT.place]!;
  if (!doorsAndPortals.has(start)) return `resident ${resident} starts at node ${start}, no door`;
  return end === state.index.doorNode[place] ? null : `resident ${resident} ends at node ${end}, not the door ${state.index.doorNode[place]} of ${map.places[place]!.name}`;
}

/** A game day of crowd time in steps, checking each new leg and, once a second, that every civilian drawn, and every animal, has moved. */
function runDay(): DayReport {
  const crowd = newCrowd(map);
  const { state, poses } = crowd;
  const doorsAndPortals = new Set<number>([...state.index.doorNode].filter((node) => node >= 0).concat([...map.portals]));
  const lastDepart = new Int32Array(poses.count).fill(-1);
  const sampled = { x: new Float32Array(poses.count), z: new Float32Array(poses.count), shown: new Uint8Array(poses.count), depart: new Int32Array(poses.count), slow: new Uint8Array(poses.count) };
  const report: DayReport = { legs: 0, badLegs: [], stuck: [], metres: new Map(), species: new Map(), animalsShown: 0, animalsLookedAsPersons: 0 };
  const probe = new LegPose();
  for (let step = 1; step * STEP_SECONDS <= DAY_SECONDS; step++) {
    crowd.step(step * STEP_SECONDS, [], true);
    for (let resident = 0; resident < poses.count; resident++) {
      const base = resident * RESIDENT_INT_STRIDE;
      const depart = state.ints[base + RESIDENT_INT.departTick]!;
      if (state.ints[base + RESIDENT_INT.pathCount]! > 0 && depart !== lastDepart[resident]) {
        lastDepart[resident] = depart;
        report.legs++;
        const problem = legProblem(crowd, resident, doorsAndPortals);
        if (problem !== null) report.badLegs.push(problem);
      }
      const species = state.ints[base + RESIDENT_INT.species]!;
      if (species !== SPECIES.person && poses.shown[resident] === 1) {
        report.animalsShown++;
        if (poses.look[resident]! >>> LOOK.speciesShift !== species) report.animalsLookedAsPersons++;
      }
      if (step % SAMPLE_EVERY !== 0) continue;
      const out = whereAt(crowd, resident, step * STEP_SECONDS, probe);
      if (out && sampled.shown[resident] === 1 && sampled.depart[resident] === depart) {
        const moved = hypot2(probe.x - sampled.x[resident]!, probe.z - sampled.z[resident]!);
        const seconds = step * STEP_SECONDS;
        const onLeg = state.ints[base + RESIDENT_INT.pathCount]! > 0 && seconds >= depart / DECISION_HZ && seconds < state.ints[base + RESIDENT_INT.arriveTick]! / DECISION_HZ;
        const atCar = poses.activity[resident] === ACTIVITY.carIn || poses.activity[resident] === ACTIVITY.carOut;
        const inFight = seconds <= state.ints[base + RESIDENT_INT.asideTick]! / DECISION_HZ;
        // Whoever rides along stands at the car until everybody is there.
        const getsIn = state.ints[base + RESIDENT_INT.driveFirst]!;
        const node = getsIn < 0 ? -1 : state.pathNodes[resident * MAX_PATH_NODES + getsIn]!;
        const waitsAtCar = node >= 0 && seconds < state.ints[base + RESIDENT_INT.driveLeaveTick]! / DECISION_HZ && hypot2(probe.x - map.graph.nodeX[node]!, probe.z - map.graph.nodeZ[node]!) < AT_CAR_METRES;
        sampled.slow[resident] = moved < STUCK_METRES && onLeg && !atCar && !inFight && !waitsAtCar ? sampled.slow[resident]! + 1 : 0;
        if (sampled.slow[resident] === STUCK_LOOKS) report.stuck.push(`resident ${resident} moved ${moved.toFixed(2)} m at ${step * STEP_SECONDS} s`);
        report.metres.set(species, (report.metres.get(species) ?? 0) + moved);
      }
      sampled.shown[resident] = out ? 1 : 0;
      sampled.depart[resident] = depart;
      sampled.x[resident] = probe.x;
      sampled.z[resident] = probe.z;
    }
  }
  for (let resident = 0; resident < poses.count; resident++) report.species.set(state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.species]!, (report.species.get(state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.species]!) ?? 0) + 1);
  return report;
}

describe("given the fixture neighbourhood's crowd stepped through one game day", () => {
  const day = runDay();

  it("when the day is over, then every leg began at a door or the bus stop's portal and ended at the door of the place it went to", () => {
    expect(day.legs, "legs walked").toBeGreaterThan(MIN_LEGS);
    expect(day.badLegs, "legs that began or ended off a door").toEqual([]);
  });

  // mutation: sed -i 's/^  if (seconds >= asideSeconds) {/  if (asideSeconds <= 0) {/' src/game/ai/civilians/civilian-leg.ts
  it("when the day is over, then no civilian shown on a leg stood still between two looks a second apart", () => {
    expect(day.stuck, "stuck samples").toEqual([]);
  });

  it("when the day is over, then there are cats and dogs among the residents, each kind walked in the brain, and shown every frame in its own species' look, never a person's", () => {
    expect(day.animalsShown, "frames an animal was shown").toBeGreaterThan(0);
    expect(day.animalsLookedAsPersons, "frames an animal was shown in another species' look").toBe(0);
    for (const species of [SPECIES.cat, SPECIES.dog]) {
      expect(day.species.get(species) ?? 0, `residents of species ${species}`).toBeGreaterThan(0);
      expect(day.metres.get(species) ?? 0, `metres walked by species ${species}`).toBeGreaterThan(MIN_ANIMAL_METRES);
    }
  });
});
