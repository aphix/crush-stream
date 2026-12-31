import { describe, expect, it, vi } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { ROOF_SPOT_STRIDE, SECTOR, type OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import { packCity, takeCity } from "./city-snapshot.ts";
import { ADULT_AGE, birthDayFor } from "./civilian-ages.ts";
import { PLACE_NAMES, REPO_STORY, STORIES } from "./civilian-cast.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { DECISION_HZ, EVENT_KIND, FLAG, HISTORY_FIELD, HISTORY_FIELDS, LOG_LINES, MAX_PATH_NODES, NO_PLACE, PURPOSE, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { queueEvents } from "./civilian-events.ts";
import { nearestPlaceTo } from "./civilian-map-index.ts";
import { civilianLine, historyLines, residentNameText, whimSubject } from "./civilian-mood.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { holderOf, SUCCESSIONS, tellerOf } from "./civilian-roles.ts";
import { runTicks } from "./civilian-run.test-util.ts";
import { ageOf, isHomeless, isNamed, type CityState } from "./civilian-state.ts";
import { intAt } from "./society.test-util.ts";
import { createCityState } from "./society.ts";
import { isOnTowDuty, repoDriverAt } from "./society-tow.ts";
import type { CrowdPoses } from "./crowd-poses.ts";

const map = buildOpenWorldMap(layOutLots());
/** The map as it was before its last two places, the range and the block party's street, were laid. */
const smaller: OpenWorldMap = { ...map, places: map.places.slice(0, -2) };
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
/** Those of them that are a living. */
const livings = (state: CityState): number[] => vacant(state).filter((role) => SUCCESSIONS[state.stories[role]!.member.key]!.fullTime === true);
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

describe("given the map with the two last places that only their own story goes to, and the map without them", () => {
  it.each([5, 0x575c1d])("when seed %i lives three game days on each, nobody has the one story and there is no party, then every resident's row is the same at the start and after every day", (seed) => {
    const without = castOnly(seed, smaller);
    const with_ = castOnly(seed, map);
    for (const { parties } of [without, with_]) vi.spyOn(parties, "ofWeek").mockReturnValue(null);
    expect(firstDifference(without, with_), "a new city").toBe("");
    for (let day = 1; day <= 3; day++) {
      runTicks(without, TICKS_PER_GAME_DAY);
      runTicks(with_, TICKS_PER_GAME_DAY);
      expect(firstDifference(without, with_), `after day ${day}`).toBe("");
    }
  });

  it("when the range is looked at, then it is the last place but the party's and Rita's lot, goes in at its house's own door, and has none of the household's spots on the roof", () => {
    const range = map.places.at(-3)!;
    const house = map.places.find((place) => place.x === range.x && place.z === range.z)!;
    const spotsOf = ({ roofSpots }: typeof range): string[] => Array.from({ length: roofSpots!.length / ROOF_SPOT_STRIDE }, (_, spot) => roofSpots!.subarray(spot * ROOF_SPOT_STRIDE, spot * ROOF_SPOT_STRIDE + 2).join());
    expect(range.name).toBe(PLACE_NAMES.range);
    expect(range.doorNode, "its door").toBe(house.doorNode);
    expect(spotsOf(range).length, "people who have room there").toBe(5);
    expect(spotsOf(range).filter((spot) => spotsOf(house).includes(spot)).join("; "), "shared with the household").toBe("");
  });
});

describe("given a city with one place alone to be outdoors at", () => {
  /** Every ten game minutes: no walk with a dog is shorter. */
  const LOOKS_A_DAY = 144;
  /** How many dogs' walks of three days, of others than those who live there, pass the door of `name`, the only place of the sector of parks. */
  function walksPast(name: string): number {
    const only: OpenWorldMap = { ...map, places: map.places.map((place) => (place.sector === SECTOR.recreation && place.name !== name ? { ...place, sector: SECTOR.transit } : place)) };
    const state = castOnly(5, only);
    const door = map.places.find((place) => place.name === name)!.doorNode;
    const walks = new Set<string>();
    for (let look = 0; look < LOOKS_A_DAY * 3; look++) {
      runTicks(state, TICKS_PER_GAME_DAY / LOOKS_A_DAY);
      for (const resident of everybody(state)) {
        if (intAt(state, resident, RESIDENT_INT.legPurpose) !== PURPOSE.walkDog || map.places[intAt(state, resident, RESIDENT_INT.home)]!.doorNode === door) continue;
        const from = resident * MAX_PATH_NODES;
        if (state.pathNodes.subarray(from, from + intAt(state, resident, RESIDENT_INT.pathCount)).includes(door)) walks.add(`${resident} ${intAt(state, resident, RESIDENT_INT.departTick)}`);
      }
    }
    return walks.size;
  }

  it("when it is the Okafors' deck, then dogs are walked there; when it is the driving range, then none is", () => {
    expect(walksPast(PLACE_NAMES.okaforDeck), "past the deck's door").toBeGreaterThan(0);
    expect(walksPast(PLACE_NAMES.range), "past the range's door").toBe(0);
  });
});

describe("given somebody at the house the driving range is on", () => {
  it("when the place nearest her but her own is asked for, then it is another house, not the range on her roof", () => {
    const { index } = createCityState(5, map, PEOPLE);
    const at = map.places.findIndex(({ name }) => name === PLACE_NAMES.range);
    const range = map.places[at]!;
    const house = map.places.findIndex(({ x, z }) => x === range.x && z === range.z);
    const near = nearestPlaceTo(index, range.x, range.z, house);
    expect(near).not.toBe(at);
    expect(near).toBe(nearestPlaceTo(createCityState(5, smaller, PEOPLE).index, range.x, range.z, house));
  });
});

describe("given a new city in which one of the cast suits the tow truck best", () => {
  it("when the stories have found somebody, then it is none of the cast, and all of them have their own yet", () => {
    const state = createCityState(5, map, PEOPLE);
    runTicks(state, TICKS_PER_GAME_HOUR + 1);
    for (const role of vacant(state)) expect(holderOf(state, role), state.stories[role]!.member.key).toBeGreaterThanOrEqual(state.cast.length);
    for (const [at, { member }] of state.cast.entries()) expect(isNamed(state, at), member.key).toBe(true);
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

  it("when an hour has gone by, then each story is somebody's who fits it, grown up and with no job if it is a living, who goes by its name and no other: nobody else has changed theirs", () => {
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
      if (livings(state).includes(role)) expect(intAt(state, holder, RESIDENT_INT.work), `${key}: a job`).toBe(NO_PLACE);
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
  const [rita] = vacant(state) as [number];

  it("when three weeks go by, then whoever has one that is a living never takes a job or loses the home for the rent, and is never broke", () => {
    for (let hour = 0; hour < 21 * 24; hour++) {
      runTicks(state, TICKS_PER_GAME_HOUR);
      for (const role of livings(state)) {
        const holder = holderOf(state, role);
        if (holder === NO_PLACE) continue;
        const { key } = state.stories[role]!.member;
        expect(intAt(state, holder, RESIDENT_INT.work), `${key}, hour ${hour}: a job`).toBe(NO_PLACE);
        expect(isHomeless(state, holder), `${key}, hour ${hour}: no home`).toBe(false);
        expect(intAt(state, holder, RESIDENT_INT.flags) & FLAG.broke, `${key}, hour ${hour}: broke`).toBe(0);
      }
    }
  });

  it("when two weeks of five cities go by, then Rita is at her lot most afternoons, children to fetch from school and all", () => {
    let [due, there] = [0, 0];
    for (const seed of [1, 2, 3, 4, 5]) {
      const lives = createCityState(seed, map, PEOPLE);
      runTicks(lives, TICKS_PER_GAME_HOUR + 1);
      const role = lives.cast.length + STORIES.findIndex(({ key }) => key === "rita");
      for (let hour = 0; hour < 14 * 24; hour++) {
        runTicks(lives, TICKS_PER_GAME_HOUR);
        if (hourOfDay(lives.nextTick - 1, lives.startHour) !== IN_HER_HOURS) continue;
        const holder = holderOf(lives, role);
        due++;
        if (holder !== NO_PLACE && intAt(lives, holder, RESIDENT_INT.legPurpose) === PURPOSE.repoLot) there++;
      }
    }
    expect(there / due, "share of the afternoons").toBeGreaterThan(0.6);
  });

  it("when two weeks of three cities go by, then on most mornings Rita can take her truck out, only she can, and one who comes in with it at one is at her lot at three", () => {
    let [mornings, out, there] = [0, 0, 0];
    for (const seed of [1, 2, 3]) {
      const lives = createCityState(seed, map, PEOPLE);
      const nobodyDrawn = { shown: new Uint8Array(lives.capacity), abed: new Uint8Array(lives.capacity), atWheel: new Uint8Array(lives.capacity) } as unknown as CrowdPoses;
      const role = lives.cast.length + STORIES.findIndex(({ key }) => key === REPO_STORY);
      let driver = NO_PLACE;
      for (let tick = 0; tick < 14 * TICKS_PER_GAME_DAY; tick++) {
        runTicks(lives, 1);
        const now = lives.nextTick - 1;
        const hour = hourOfDay(now, lives.startHour);
        if (now % TICKS_PER_GAME_HOUR !== 0) {
          if (driver !== NO_PLACE || hour < 8 || hour >= 11) continue;
          driver = repoDriverAt(lives, nobodyDrawn, now, () => false);
          if (driver === NO_PLACE) continue;
          out++;
          expect(driver, "who can take it out").toBe(tellerOf(lives, role));
          queueEvents(lives, now, [EVENT_KIND.repoOut, driver, now / DECISION_HZ]);
        } else if (hour === 8) mornings++;
        else if (hour === 12 && driver !== NO_PLACE) expect(isOnTowDuty(lives, driver, now, EVENT_KIND.repoOut), "out with it at noon").toBe(true);
        else if (hour === 13 && driver !== NO_PLACE) queueEvents(lives, now, [EVENT_KIND.towIn, driver, now / DECISION_HZ]);
        else if (hour === IN_HER_HOURS && driver !== NO_PLACE) {
          if (intAt(lives, driver, RESIDENT_INT.legPurpose) === PURPOSE.repoLot) there++;
          driver = NO_PLACE;
        }
      }
    }
    expect(out / mornings, "share of the mornings").toBeGreaterThan(0.5);
    expect(there / out, "share of those with an afternoon at her lot").toBeGreaterThan(0.6);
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
