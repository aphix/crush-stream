import { describe, expect, it } from "vitest";
import { FLAG, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "../ai/civilians/civilian-constants.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { noteEvent } from "../ai/civilians/civilian-body.ts";
import { EVENT_CODE } from "../ai/civilians/civilian-names.ts";
import { computeTick } from "../ai/civilians/civilian-tick.ts";
import { societyMap } from "../ai/civilians/society-scenes.test-util.ts";
import { createCityState } from "../ai/civilians/society.ts";
import { societyReport, type SocietyHud } from "./society-report.ts";

const SEED = 5;
const PEOPLE = 60;
const DAYS = 3;

const total = (report: SocietyHud): number => report.whereabouts.reduce((sum, { count }) => sum + count, 0);
const countOf = (report: SocietyHud, label: string): number => report.whereabouts.find((where) => where.label === label)!.count;

function runTo(state: CityState, tick: number): void {
  while (state.nextTick < tick) computeTick(state, state.nextTick);
}

/** A report at every hour of `DAYS` days, with how many people the brain itself counts alive then. */
function hourlyReports(): { report: SocietyHud; alive: number }[] {
  const state = createCityState(SEED, societyMap, PEOPLE);
  return Array.from({ length: (DAYS * TICKS_PER_GAME_DAY) / TICKS_PER_GAME_HOUR }, (_, hour) => {
    runTo(state, (hour + 1) * TICKS_PER_GAME_HOUR);
    return { report: societyReport(state, state.nextTick - 1, null), alive: state.alive };
  });
}

describe("given the society panel's numbers", () => {
  // mutation: sed -i 's/{ label: "out", holds: () => true }/{ label: "out", holds: (state, resident, tick) => !isInside(state, resident, RESIDENT_INT.place, tick) }/' src/game/hud/society-report.ts
  it("when they are read every hour for three days, then where people are adds up to the people alive, and some are asleep, at home, at work, on the way and out in turn", () => {
    const reports = hourlyReports();
    const wrong = reports.filter(({ report, alive }) => report.alive !== alive || total(report) !== alive);
    expect(wrong.length, "hours whose counts do not add up").toBe(0);
    for (const label of ["asleep", "at home", "at work", "on the way", "out"]) expect(Math.max(...reports.map(({ report }) => countOf(report, label))), `most people ${label}`).toBeGreaterThan(0);
  });

  // mutation: sed -i 's/, also: EVENT_CODE.sackedAway }/ }/' src/game/hud/society-report.ts
  it("when one is fired and one loses the job for a shift she missed in a cell, then the day's news count two who lost a job", () => {
    const state = createCityState(SEED, societyMap, PEOPLE);
    runTo(state, TICKS_PER_GAME_HOUR);
    const lost = (): number => societyReport(state, state.nextTick, null).today.find(({ label }) => label === "lost a job")!.count;
    const before = lost();
    const first = state.cast.length;
    noteEvent(state, first, EVENT_CODE.fired, 0, state.nextTick);
    noteEvent(state, first + 1, EVENT_CODE.sackedAway, 0, state.nextTick);
    expect(lost() - before, "more who lost a job today").toBe(2);
  });

  it("when one person is in hospital and one in custody, then each is counted there and nowhere else", () => {
    const state = createCityState(SEED, societyMap, PEOPLE);
    runTo(state, TICKS_PER_GAME_HOUR);
    const first = state.cast.length;
    state.ints[first * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! |= FLAG.hurt;
    state.ints[(first + 1) * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! |= FLAG.custody;
    const report = societyReport(state, state.nextTick, null);
    expect(countOf(report, "in the hospital"), "in hospital").toBe(1);
    expect(countOf(report, "in the cells"), "in the cells").toBe(1);
    expect(total(report), "everybody counted once").toBe(state.alive);
  });

  it("when one is in a cell, one was sent to the regional jail and one is wanted, and the day saw an arrest and a fine, then the panel counts each where it belongs", () => {
    const state = createCityState(SEED, societyMap, PEOPLE);
    runTo(state, TICKS_PER_GAME_HOUR);
    const [held, away, wanted] = [state.cast.length, state.cast.length + 1, state.cast.length + 2];
    const set = (resident: number, field: number, value: number): void => void (state.ints[resident * RESIDENT_INT_STRIDE + field] = value);
    const count = (counts: SocietyHud["law"], label: string): number => counts.find((entry) => entry.label === label)!.count;
    const before = societyReport(state, state.nextTick, null);
    for (const resident of [held, away]) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! |= FLAG.custody;
    for (const resident of [held, away]) set(resident, RESIDENT_INT.holds, 1);
    set(away, RESIDENT_INT.legPurpose, PURPOSE.sentAway);
    state.ints[wanted * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! |= FLAG.wanted;
    set(wanted, RESIDENT_INT.wantedUntilTick, state.nextTick + TICKS_PER_GAME_HOUR);
    noteEvent(state, held, EVENT_CODE.arrested, 0, state.nextTick);
    noteEvent(state, wanted, EVENT_CODE.jaywalkFined, 0, state.nextTick);
    const report = societyReport(state, state.nextTick, null);
    expect([countOf(report, "in the cells"), countOf(report, "in regional jail")].join(), "in the cells, in the regional jail").toBe("1,1");
    expect(count(report.law, "wanted by the police") - count(before.law, "wanted by the police"), "more who are wanted").toBe(1);
    expect(count(report.law, "with a record") - count(before.law, "with a record"), "more with a record").toBe(2);
    expect(count(report.today, "arrested") - count(before.today, "arrested"), "more arrests today").toBe(1);
    expect(count(report.today, "fined") - count(before.today, "fined"), "more fines today").toBe(1);
  });
});
