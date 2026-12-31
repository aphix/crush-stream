import { describe, expect, it } from "vitest";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { FLAG, MAX_PATH_NODES, NEED, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { holderOf, STAGE } from "./civilian-roles.ts";
import { runTicks, tickOfHour } from "./civilian-run.test-util.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { newAppointmentSlot } from "./civilian-story.ts";
import { isRadioDark, radioHome, radioRole } from "./feed-signs.ts";
import { nextAppointment } from "./society-appointments.ts";
import { hostOnAir } from "./society-awake.ts";
import { leaveStory } from "./society-heirs.ts";
import { isFreePerson } from "./society-reactions.ts";
import { computeTick } from "./civilian-tick.ts";
import { createCityState } from "./society.ts";
import { intAt, stageResident } from "./society.test-util.ts";
import { walkMetres } from "./society-cars.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";

const map = buildOpenWorldMap(layOutLots());
const SEED = 5;
const RESIDENTS = 150;
/** Dee is visiting the home farthest on foot from the bodega (a walk of game hours: a crowd second is a game minute) with a decision due at 17:00, six hours before her 23:00 coffee there. */
const DAY = 1;
const DECIDE_HOUR = 17;
/** Fear a wreck leaves at its middle (the most `raiseFear` gives). */
const FULL_FEAR = 1;

/** Minutes Dee reaches the bodega after her 23:00 appointment (negative: early), with the corners of her usual way there (the shortest, nobody afraid) feared or not. */
function deeLateness(feared: boolean): number {
  const state = createCityState(SEED, map, RESIDENTS);
  const start = tickOfHour(state, DAY, DECIDE_HOUR);
  for (let tick = 0; tick < start; tick++) computeTick(state, tick);
  const dee = state.cast.findIndex((resolved) => resolved.member.key === "dee");
  const slot = newAppointmentSlot();
  nextAppointment(state, dee, start, slot);
  const homes = map.places.flatMap((place, index) => (place.kind === PLACE_KIND.home && place.doorNode >= 0 ? [index] : []));
  const visited = homes.reduce((far, home) => (walkMetres(state, home, slot.place) > walkMetres(state, far, slot.place) ? home : far));
  stageResident(state, dee, { place: visited, home: intAt(state, dee, RESIDENT_INT.home), tick: start, flags: FLAG.cast });
  const count = state.finder.find(state.index.doorNode[visited]!, state.index.doorNode[slot.place]!, state.noFear, 1, state.scratchPath, 0, MAX_PATH_NODES);
  if (feared) for (let step = 1; step + 1 < count; step++) state.fear[state.scratchPath[step]!] = FULL_FEAR;
  for (let tick = start; tick < slot.arriveTick + TICKS_PER_GAME_HOUR; tick++) {
    computeTick(state, tick);
    if (intAt(state, dee, RESIDENT_INT.place) === slot.place && intAt(state, dee, RESIDENT_INT.storyTick) === slot.arriveTick) return (intAt(state, dee, RESIDENT_INT.arriveTick) - slot.arriveTick) / TICKS_PER_GAME_MINUTE;
  }
  throw new Error("Dee never set out for her coffee");
}

/** A city whose radio an ordinary neighbor has, who lives in the home farthest on foot from its mast. */
function neighbourHosts(): { state: CityState; host: number; mast: number; home: number } {
  const state = createCityState(SEED, map, RESIDENTS);
  const role = radioRole(state);
  const dee = holderOf(state, role);
  const mast = radioHome(state);
  const homes = map.places.flatMap((place, index) => (place.kind === PLACE_KIND.home && place.doorNode >= 0 ? [index] : []));
  const home = homes.reduce((far, other) => (walkMetres(state, other, mast) > walkMetres(state, far, mast) ? other : far));
  const host = Array.from({ length: state.capacity }, (_, resident) => resident).find((resident) => isFreePerson(state, resident) && ageOf(state, resident, 0) > 30 && ageOf(state, resident, 0) < 40)!;
  leaveStory(state, dee);
  state.ints[host * RESIDENT_INT_STRIDE + RESIDENT_INT.role] = role + 1;
  state.ints[host * RESIDENT_INT_STRIDE + RESIDENT_INT.home] = home;
  return { state, host, mast, home };
}

describe("given a radio host with a life of her own, who lives far from the mast", () => {
  // mutation: sed -i 's/^  const waitsThere = missesStory(.*$/  const waitsThere = false;/' src/game/ai/civilians/civilian-plan.ts
  it("when she is done with her coffee an hour before the show, then she goes straight to the mast and stays till three, and does not walk home first", () => {
    const { state, host, mast, home } = neighbourHosts();
    const tick = tickOfHour(state, DAY, 23);
    for (let at = 0; at < tick; at++) computeTick(state, at);
    stageResident(state, host, { place: map.places.findIndex((place) => place.name === PLACE_NAMES.bodega), home, tick });
    state.ints[host * RESIDENT_INT_STRIDE + RESIDENT_INT.storyTick] = tick;
    computeTick(state, tick);
    expect(intAt(state, host, RESIDENT_INT.place), "where she goes").toBe(mast);
    expect(intAt(state, host, RESIDENT_INT.arriveTick), "there before midnight").toBeLessThan(tick + TICKS_PER_GAME_HOUR);
    expect(intAt(state, host, RESIDENT_INT.nextDecisionTick), "until").toBe(tick + 4 * TICKS_PER_GAME_HOUR);
  });

  it("when her pupil, on a long shift at a bar far from the mast, is told at noon that the show tonight is his alone, then he leaves the bar in time and is on the air at one", () => {
    const { state, host } = neighbourHosts();
    const noon = tickOfHour(state, DAY, 12);
    runTicks(state, noon - state.nextTick);
    const bar = map.places.findIndex((place) => place.name === "Mifflin Bar");
    const pupil = Array.from({ length: state.capacity }, (_, resident) => resident).find((resident) => resident !== host && isFreePerson(state, resident) && ageOf(state, resident, DAY) > 25 && ageOf(state, resident, DAY) < 40)!;
    const base = pupil * RESIDENT_INT_STRIDE;
    state.ints[base + RESIDENT_INT.learns] = radioRole(state) + 1;
    state.ints[base + RESIDENT_INT.stage] = STAGE.learning;
    state.ints[base + RESIDENT_INT.lessons] = 100;
    stageResident(state, pupil, { place: bar, home: intAt(state, host, RESIDENT_INT.home), tick: noon });
    state.ints[base + RESIDENT_INT.work] = bar;
    state.ints[base + RESIDENT_INT.legPurpose] = NEED.work;
    state.ints[base + RESIDENT_INT.nextDecisionTick] = noon + 10 * TICKS_PER_GAME_HOUR;
    runTicks(state, 13 * TICKS_PER_GAME_HOUR + 1);
    expect(intAt(state, pupil, RESIDENT_INT.stage), "control: the night is his alone").toBe(STAGE.alone);
    expect(hostOnAir(state, state.nextTick - 1), "on the air at one").toBe(pupil);
  });

  // mutation: sed -i 's/^const STORY_CLEAR_TICKS = 8 \* TICKS_PER_GAME_HOUR;/const STORY_CLEAR_TICKS = 0;/' src/game/ai/civilians/society-appointments.ts
  it("when thirty nights go by, then she is on the air an hour after midnight on every one that nobody has silenced", () => {
    const { state, host } = neighbourHosts();
    const missed: string[] = [];
    let nights = 0;
    for (let day = 1; day <= 30 && holderOf(state, radioRole(state)) === host; day++) {
      runTicks(state, tickOfHour(state, day, 0) + 1 - state.nextTick);
      const isSilenced = isRadioDark(state, state.nextTick - 1);
      runTicks(state, TICKS_PER_GAME_HOUR);
      const tick = state.nextTick - 1;
      if (isSilenced || isRadioDark(state, tick)) continue;
      nights++;
      if (hostOnAir(state, tick) === NO_PLACE) missed.push(`night ${day}: ${intAt(state, host, RESIDENT_INT.legPurpose)}`);
    }
    expect(nights, "control: nights that nobody silenced").toBeGreaterThan(15);
    expect(missed.join(", "), "nights without her").toBe("");
  });
});

describe("given Dee's 23:00 coffee at the bodega and a night when her usual way there is feared (a wreck on it), so her walk goes round", () => {
  it("when she sets out from a friend's at the far end of the neighbourhood, then she is there by the appointed time, as on a night with no fear", () => {
    expect(deeLateness(false), "control: minutes late with no fear").toBeLessThanOrEqual(0);
    expect(deeLateness(true), "minutes late with her way feared").toBeLessThanOrEqual(0);
  });
});
