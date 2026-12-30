import { describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { ROOF_SPOT_STRIDE, type OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import { packCity, takeCity } from "./city-snapshot.ts";
import { ADULT_AGE, birthDayFor } from "./civilian-ages.ts";
import { PLACE_NAMES, STORIES } from "./civilian-cast.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { HISTORY_FIELD, HISTORY_FIELDS, LOG_LINES, NO_PLACE, PURPOSE, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { civilianLine, historyLines, residentNameText, whimSubject } from "./civilian-mood.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { holderOf, SUCCESSIONS } from "./civilian-roles.ts";
import { runTicks } from "./civilian-run.test-util.ts";
import { ageOf, isHomeless, type CityState } from "./civilian-state.ts";
import { intAt } from "./society.test-util.ts";
import { createCityState } from "./society.ts";

const map = buildOpenWorldMap(layOutLots());
/** The map as it was before its last place, the range, was laid. */
const smaller: OpenWorldMap = { ...map, places: map.places.slice(0, -1) };
const NO_LOG = new Float64Array(0);
const PEOPLE = 150;
/** Nobody lives as long: whoever is this old is gone the next morning. */
const PAST_ALL_YEARS = 130;

/** Rita is at her lot from 14:30 to 16:30. */
const IN_HER_HOURS = 15;

/** A new city of seed `seed` on the map `of` in which only the cast's own stories are told. */
function castOnly(seed: number, of: OpenWorldMap): CityState {
  const state = createCityState(seed, of, PEOPLE);
  return Object.assign(state, { stories: state.cast });
}

/** The numbers of the stories with nobody of their own in the cast. */
const vacant = (state: CityState): number[] => STORIES.map((_, at) => state.cast.length + at);
const everybody = (state: CityState): number[] => Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => intAt(state, resident, RESIDENT_INT.alive) === 1);
const lineAt = (resident: number, line: number): number => resident * RESIDENT_INT_STRIDE + RESIDENT_INT.history + line * HISTORY_FIELDS;

/** Everybody's name, home, job, years and life log in words. */
function whoIsWho(state: CityState): string[] {
  const day = dayOf(state.nextTick, state.startHour);
  const nameOf = (place: number): string => state.map.places[place]?.name ?? "none";
  return everybody(state).map((resident) => [residentNameText(state, resident), nameOf(intAt(state, resident, RESIDENT_INT.home)), nameOf(intAt(state, resident, RESIDENT_INT.work)), ageOf(state, resident, day), ...historyLines(state, resident)].join(" | "));
}

/** The first row of `one` that `other` has otherwise, with its field; "" for none. The lines that count by places are compared in words. */
function firstDifference(one: CityState, other: CityState): string {
  const counted = new Set<number>([EVENT_CODE.arrested, EVENT_CODE.onWhim]);
  for (let resident = 0; resident < one.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    const skipped = new Set(Array.from({ length: LOG_LINES }, (_, line) => lineAt(resident, line)).flatMap((at) => (counted.has(one.ints[at + HISTORY_FIELD.code]!) ? [at + HISTORY_FIELD.subject] : [])));
    for (let at = base; at < base + RESIDENT_INT_STRIDE; at++) if (one.ints[at] !== other.ints[at] && !skipped.has(at)) return `${residentNameText(one, resident)}, number ${at - base}: ${one.ints[at]} and ${other.ints[at]}`;
    for (let at = resident * RESIDENT_FLOAT_STRIDE; at < (resident + 1) * RESIDENT_FLOAT_STRIDE; at++) if (!Object.is(one.floats[at], other.floats[at])) return `${residentNameText(one, resident)}, float ${at % RESIDENT_FLOAT_STRIDE}`;
    if (historyLines(one, resident).join() !== historyLines(other, resident).join()) return `${residentNameText(one, resident)}'s life log`;
  }
  return "";
}

describe("given the map with a last place that only its own story goes to, and the map without it", () => {
  it.each([5, 0x575c1d])("when seed %i lives three game days on each and nobody has that story, then every resident's row is the same at the start and after every day", (seed) => {
    const without = castOnly(seed, smaller);
    const with_ = castOnly(seed, map);
    expect(firstDifference(without, with_), "a new city").toBe("");
    for (let day = 1; day <= 3; day++) {
      runTicks(without, TICKS_PER_GAME_DAY);
      runTicks(with_, TICKS_PER_GAME_DAY);
      expect(firstDifference(without, with_), `after day ${day}`).toBe("");
    }
  });

  it("when the range is looked at, then it is the last place, goes in at its house's own door, and has none of the household's spots on the roof", () => {
    const range = map.places.at(-1)!;
    const house = map.places.find((place) => place.x === range.x && place.z === range.z)!;
    const spotsOf = ({ roofSpots }: typeof range): string[] => Array.from({ length: roofSpots!.length / ROOF_SPOT_STRIDE }, (_, spot) => roofSpots!.subarray(spot * ROOF_SPOT_STRIDE, spot * ROOF_SPOT_STRIDE + 2).join());
    expect(range.name).toBe(PLACE_NAMES.range);
    expect(range.doorNode, "its door").toBe(house.doorNode);
    expect(spotsOf(range).length, "people who have room there").toBe(5);
    expect(spotsOf(range).filter((spot) => spotsOf(house).includes(spot)).join("; "), "shared with the household").toBe("");
  });
});

describe("given a city saved on its fifth day by a game that had neither the last place nor the stories", () => {
  const saved = castOnly(5, smaller);
  runTicks(saved, 5 * TICKS_PER_GAME_DAY);
  // One line of each kind that counts by places.
  const [first, second] = everybody(saved).filter((resident) => resident >= saved.cast.length) as [number, number];
  const write = (resident: number, code: number, subject: number): void => {
    saved.ints[lineAt(resident, 0) + HISTORY_FIELD.code] = code;
    saved.ints[lineAt(resident, 0) + HISTORY_FIELD.subject] = subject;
  };
  write(first, EVENT_CODE.onWhim, whimSubject(saved, 40, PURPOSE.coffee));
  write(second, EVENT_CODE.arrested, 69 + saved.index.placeCount * 2);
  const before = whoIsWho(saved);
  const loaded = (): CityState => {
    const state = createCityState(5, map, PEOPLE);
    expect(typeof takeCity(state, packCity(saved, NO_LOG))).toBe("object");
    return state;
  };

  it("when it is loaded, then everybody is who they were, and every line of their lives reads as it did", () => {
    const after = whoIsWho(loaded());
    expect(before.filter((who) => who.includes("on a whim")).length, "control: a line that counts by places").toBeGreaterThan(0);
    expect(before.filter((who, at) => who !== after[at]).join("\n")).toBe("");
  });

  it("when an hour has gone by, then each story is somebody's who fits it, grown up and with no job, who goes by its name and no other: nobody else has changed theirs", () => {
    const state = loaded();
    runTicks(state, TICKS_PER_GAME_HOUR + 1);
    const names = new Set(before.map((who) => who.split(" | ")[0]!));
    for (const role of vacant(state)) {
      const { key } = state.stories[role]!.member;
      const holder = holderOf(state, role);
      const { stageName, gender, from } = SUCCESSIONS[key]!;
      expect(holder, `${key}: whose it is`).not.toBe(NO_PLACE);
      expect(intAt(state, holder, RESIDENT_INT.species)).toBe(SPECIES.person);
      expect(intAt(state, holder, RESIDENT_INT.gender), `${key}: a woman or a man`).toBe(gender);
      expect(ageOf(state, holder, dayOf(state.nextTick, state.startHour)), `${key}: years`).toBeGreaterThanOrEqual(Math.max(from, ADULT_AGE));
      expect(intAt(state, holder, RESIDENT_INT.work), `${key}: a job`).toBe(NO_PLACE);
      expect(names.has(residentNameText(state, holder)), `${key}: somebody who lived there`).toBe(true);
      expect(civilianLine(state, holder, state.nextTick - 1)).toContain(`${stageName} (${residentNameText(state, holder)}), `);
    }
  });

  it("when its signs are those of fewer places than the rest of it says, then it is not taken", () => {
    const torn: CityState = { ...saved, signOf: saved.signOf.slice(0, saved.signOf.length / saved.index.placeCount) };
    expect(String(takeCity(createCityState(5, map, PEOPLE), packCity(torn, NO_LOG)))).toMatch(/^signs of /);
  });
});

describe("given a city whose stories have somebody each", () => {
  const state = createCityState(5, map, PEOPLE);
  runTicks(state, TICKS_PER_GAME_HOUR + 1);
  const [rita, gus] = vacant(state) as [number, number];

  it("when three weeks go by, then whoever has one never takes a job or loses the home for the rent, and is mostly where the story is told in its hours", () => {
    let [due, there] = [0, 0];
    for (let hour = 0; hour < 21 * 24; hour++) {
      runTicks(state, TICKS_PER_GAME_HOUR);
      for (const role of [rita, gus]) {
        const holder = holderOf(state, role);
        if (holder === NO_PLACE) continue;
        const { key } = state.stories[role]!.member;
        expect(intAt(state, holder, RESIDENT_INT.work), `${key}, hour ${hour}: a job`).toBe(NO_PLACE);
        expect(isHomeless(state, holder), `${key}, hour ${hour}: no home`).toBe(false);
        if (role !== rita || hourOfDay(state.nextTick - 1, state.startHour) !== IN_HER_HOURS) continue;
        due++;
        if (intAt(state, holder, RESIDENT_INT.legPurpose) === PURPOSE.repoLot) there++;
      }
    }
    expect(there / due, "share of the afternoons Rita is at her lot").toBeGreaterThan(0.6);
  });

  it("when whoever has one dies, then somebody else has it by the evening", () => {
    const was = holderOf(state, rita);
    state.ints[was * RESIDENT_INT_STRIDE + RESIDENT_INT.birthDay] = birthDayFor(PAST_ALL_YEARS, dayOf(state.nextTick, state.startHour));
    const name = residentNameText(state, was);
    runTicks(state, 2 * TICKS_PER_GAME_DAY);
    const now = holderOf(state, rita);
    expect(now, "whose it is").not.toBe(NO_PLACE);
    expect(residentNameText(state, now), "not hers any more").not.toBe(name);
  });
});
