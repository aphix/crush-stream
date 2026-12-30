import { describe, expect, it } from "vitest";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PLACE_NAMES } from "../../world/openworld/openworld-programme.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { hourOfDay } from "./civilian-clock.ts";
import { GENDER, HISTORY_FIELD, HISTORY_FIELDS, LOG_LINES, NEED, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { noteEvent } from "./civilian-body.ts";
import type { CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { applyAnswer } from "./civilian-wire.ts";
import { LOG_SHOWN, SIGN, WALK_SHOWN, type Shown } from "./feed-shown.ts";
import { raiseSign, SIGN_SPOT_COUNT, signAt, signsSeen, signWords } from "./feed-signs.ts";
import { LOG_EVENTS, NEEDS, PURPOSES } from "./resident-spine.ts";
import { createCityState } from "./society.ts";
import { keepNeighboursUp } from "./society-awake.ts";
import { newCast, societyMap } from "./society-scenes.test-util.ts";
import { decideAs, intAt, needsWith, placeIn, stageResident } from "./society.test-util.ts";

const city = buildOpenWorldMap(layOutLots());
const SEED = 5;
const PEOPLE = 60;
const HOME = placeIn(societyMap, "Rowhome A1-1");
const NEXT_DOOR = placeIn(societyMap, "Rowhome A1-2");

/** What the signs seen at `place` are, in words. */
function signLines(state: CityState, place: number, tick: number, hour: number): string[] {
  return signsSeen(state, place, tick, hour).map((slot) => signWords(state, slot));
}

/** Every place where `sign` is seen at `tick`. */
function placesWith(state: CityState, sign: number, tick: number): number[] {
  const hour = hourOfDay(tick, state.startHour);
  const seen: number[] = [];
  for (let slot = 0; slot < state.signOf.length; slot++) if (signAt(state, slot, tick, hour) === sign) seen.push(Math.floor(slot / SIGN_SPOT_COUNT));
  return seen;
}

/** The log codes of `resident`, newest first. */
function logOf(state: CityState, resident: number): number[] {
  const base = resident * RESIDENT_INT_STRIDE;
  const head = state.ints[base + RESIDENT_INT.historyHead]!;
  return Array.from({ length: Math.min(head, LOG_LINES) }, (_, back) => state.ints[base + RESIDENT_INT.history + ((head - 1 - back) % LOG_LINES) * HISTORY_FIELDS + HISTORY_FIELD.code]!);
}

describe("given everything a person's feed can say", () => {
  // mutation: sed -i 's/^  tabbyPlay: { signs: .*/  tabbyPlay: act("none"),/' src/game/ai/civilians/feed-shown.ts
  it("when each entry is looked up, then it leaves a sign in the street, a mark on the body or an act to be seen", () => {
    const shown: Readonly<Record<string, Shown | undefined>> = { ...LOG_SHOWN, ...WALK_SHOWN };
    const entries = [...Object.keys(LOG_EVENTS).filter((id) => id !== "none"), ...Object.keys(NEEDS), ...Object.keys(PURPOSES)];
    const unseen = entries.filter((id) => {
      const row = shown[id];
      return row === undefined || ((row.signs ?? []).length === 0 && row.mark === undefined && (row.act === undefined || row.act === "none"));
    });
    expect(unseen.join(", "), "entries nobody can see").toBe("");
  });

  it("when the entries a sign stands for are counted, then no sign is drawn for nothing: each is raised by an entry, stands for good, marks an empty home, or is seen to by the studio, a night of games and a story's hand-over", () => {
    const raised = new Set([...Object.values(LOG_SHOWN), ...Object.values(WALK_SHOWN)].flatMap((row: Shown) => (row.signs ?? []).map((raise) => raise.sign)));
    const forGood = ["mast", "coop", "clubSign", "rope", "redLamp", "shelterBoard", "studioDark"];
    const seenTo = ["forRent", "studioLit", "openStudio", "blueFlicker", "newHands"];
    const idle = Object.entries(SIGN).filter(([id, code]) => !raised.has(code) && !["none", ...forGood, ...seenTo].includes(id));
    expect(idle.map(([id]) => id).join(", ")).toBe("");
  });
});

describe("given a daughter born to a family", () => {
  // mutation: sed -i 's/hours === 0 ? NEVER_TICK : tick + hours \* TICKS_PER_GAME_HOUR/NEVER_TICK/' src/game/ai/civilians/feed-signs.ts
  it("when the days pass, then a banner for a girl hangs on her home alone, from her birth to two days later", () => {
    const { state, resident, tick } = newCast(12);
    stageResident(state, resident, { place: HOME, tick });
    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.gender] = GENDER.female;
    expect(placesWith(state, SIGN.girlBanner, tick), "before").toHaveLength(0);
    noteEvent(state, resident, EVENT_CODE.born, 0, tick);
    const last = tick + 2 * TICKS_PER_GAME_DAY - 1;
    for (const at of [tick, last]) {
      const places = placesWith(state, SIGN.girlBanner, at);
      expect(places, `tick ${at - tick} after`).toHaveLength(1);
      expect(places[0], "her own home").toBe(HOME);
    }
    expect(placesWith(state, SIGN.boyBanner, tick), "no banner for a boy").toHaveLength(0);
    expect(placesWith(state, SIGN.girlBanner, last + 1), "two days on").toHaveLength(0);
    expect(signLines(state, HOME, tick, 12), "what the panel says of the house").toContain("a banner: IT'S A GIRL");
  });
});

describe("given the boards that stand for good in the shops' buildings", () => {
  // mutation: sed -i 's/^  if (hours !== 0 \&\& state.signUntil\[slot\] === NEVER_TICK) return;$//' src/game/ai/civilians/feed-signs.ts
  it("when somebody with no home is let out, and a flat's tenant is behind with the rent and in mourning, then the notice hangs at the flat, and days later the shelter's board is there and nothing at the flat, whose door is a real one", () => {
    const state = createCityState(SEED, city, PEOPLE);
    const tick = 2 * TICKS_PER_GAME_DAY;
    const [homeless, tenant] = [state.cast.length, state.cast.length + 1];
    const shelter = placeIn(city, PLACE_NAMES.shelter);
    const flat = city.places.findIndex(({ host, kind }, place) => host !== undefined && kind === PLACE_KIND.home && place !== shelter);
    stageResident(state, homeless, { place: shelter, tick });
    stageResident(state, tenant, { place: flat, tick });
    noteEvent(state, homeless, EVENT_CODE.released, shelter, tick);
    noteEvent(state, tenant, EVENT_CODE.rentWarning, flat, tick);
    expect(signLines(state, flat, tick + 1, 12).join(), "at the flat that evening").toContain("THE RENT IS LATE");
    noteEvent(state, tenant, EVENT_CODE.lostSomeone, flat, tick + 1);
    const later = tick + 9 * TICKS_PER_GAME_DAY;
    expect(signLines(state, shelter, later, 12).join(), "at the shelter").toContain("A BED AND SOUP");
    expect(signLines(state, flat, later, 12).join(), "at the flat").toBe("");
  });
});

describe("given a clerk let go by a shop", () => {
  // mutation: sed -i 's/^  gotJob: .*/  gotJob: { signs: [raise("balloons")] },/' src/game/ai/civilians/feed-shown.ts
  it("when somebody takes the job, then the shop's HELP WANTED sign comes down and balloons go up at the new clerk's home", () => {
    const { state, resident, neighbour, tick } = newCast(12);
    const shop = state.index.workplaces[0]!;
    stageResident(state, resident, { place: HOME, tick });
    stageResident(state, neighbour, { place: NEXT_DOOR, tick });
    noteEvent(state, resident, EVENT_CODE.fired, shop, tick);
    expect(placesWith(state, SIGN.helpWanted, tick)[0], "the sign is at the shop").toBe(shop);
    noteEvent(state, neighbour, EVENT_CODE.gotJob, shop, tick + 1);
    expect(placesWith(state, SIGN.helpWanted, tick + 1), "taken down").toHaveLength(0);
    expect(placesWith(state, SIGN.balloons, tick + 1)[0]).toBe(NEXT_DOOR);
  });
});

describe("given two machines in one room, one stepping the city and one applying its answers", () => {
  // mutation: sed -i 's/    signs: packSigns(state),/    signs: new Int32Array(0),/' src/game/ai/civilians/civilian-wire.ts
  it("when two days have passed, then both have the same signs up, and more than the two that stand for good", () => {
    const brain = createCityState(SEED, societyMap, PEOPLE);
    const mirror = createCityState(SEED, societyMap, PEOPLE);
    for (let tick = 0; tick < 2 * TICKS_PER_GAME_DAY; tick++) applyAnswer(mirror, computeTick(brain, tick));
    expect(firstMismatch(mirror.signOf, brain.signOf), "signs by slot").toBeUndefined();
    expect(firstMismatch(mirror.signUntil, brain.signUntil), "the ticks they come down").toBeUndefined();
    expect(brain.signOf.reduce((sum, sign) => sum + (sign === 0 ? 0 : 1), 0), "signs put up").toBeGreaterThan(5);
  });
});

describe("given a neighbour who wants company or a row, and three homes in reach", () => {
  /** Where she goes at hour 18 in mood `event`, with `sign` up at a home that is not the nearest; every home's people are in. */
  function choice(event: number, sign: number): { place: number; purpose: number; nearest: number; signed: number } {
    const cast = newCast(18);
    const { state, resident, neighbour, victim, tick } = cast;
    for (let other = 0; other < state.capacity; other++) state.ints[other * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] = 0;
    const far = placeIn(societyMap, "Rowhome A2-2");
    stageResident(state, resident, { place: HOME, tick, needs: needsWith({ [NEED.social]: 0.9 }), moodEvent: event });
    stageResident(state, neighbour, { place: NEXT_DOOR, tick, nextDecision: tick + 1000 });
    stageResident(state, victim, { place: far, tick, nextDecision: tick + 1000 });
    if (sign !== SIGN.none) raiseSign(state, far, sign, tick);
    decideAs(state, resident, tick, 0);
    return { place: intAt(state, resident, RESIDENT_INT.place), purpose: intAt(state, resident, RESIDENT_INT.legPurpose), nearest: NEXT_DOOR, signed: far };
  }

  it("when nothing is up anywhere, then an angry one has it out next door (control)", () => {
    const chosen = choice(EVENT_CODE.stoopWrecked, SIGN.none);
    expect(chosen.purpose).toBe(PURPOSE.argue);
    expect(chosen.place).toBe(chosen.nearest);
  });

  // mutation: sed -i 's/const neighbour = called !== -1 ? called : nearestDweller/const neighbour = nearestDweller/' src/game/ai/civilians/society-table.ts
  it("when a party is on farther down the street, then the angry one goes to that door", () => {
    const chosen = choice(EVENT_CODE.keptAwake, SIGN.party);
    expect(chosen.purpose).toBe(PURPOSE.argue);
    expect(chosen.place).toBe(chosen.signed);
  });
});

describe("given a house with a party on", () => {
  // mutation: sed -i '/^  if (call === SIGN_CALL.none \&\& SIGN_ROWS/d' src/game/ai/civilians/feed-signs.ts
  it("when somebody there hangs the washing out, then the lights stay up; the next evening the washing goes up", () => {
    const { state, tick } = newCast(19);
    raiseSign(state, HOME, SIGN.party, tick);
    raiseSign(state, HOME, SIGN.laundry, tick + 1);
    expect(placesWith(state, SIGN.party, tick + 1)[0], "the party goes on").toBe(HOME);
    const later = tick + 2 * TICKS_PER_GAME_DAY;
    raiseSign(state, HOME, SIGN.laundry, later);
    expect(state.signOf.includes(SIGN.party), "the party's sign is gone").toBe(false);
  });
});

describe("given a party at eleven at night", () => {
  // mutation: sed -i 's/^const MUSIC_REACH = 25;/const MUSIC_REACH = 2500;/' src/game/ai/civilians/society-awake.ts
  it("when the hour strikes, then those at home close by are kept up and say so in the window, and those down the street sleep", () => {
    const { state, resident, neighbour, victim, tick } = newCast(23);
    const { placeX, placeZ } = state.index;
    const away = (place: number): number => Math.hypot(placeX[place]! - placeX[HOME]!, placeZ[place]! - placeZ[HOME]!);
    const homes = societyMap.places.flatMap((place, index) => (place.name.startsWith("Rowhome") && index !== HOME ? [index] : [])).sort((a, b) => away(a) - away(b));
    const near = homes[0]!;
    const far = homes[homes.length - 1]!;
    // The fixture's lots stand farther apart than the city's: the party goes up next door to the near home.
    expect(away(far), "control: out of earshot (m)").toBeGreaterThan(100);
    placeX[near] = placeX[HOME]! + 6;
    placeZ[near] = placeZ[HOME]!;
    stageResident(state, resident, { place: HOME, tick, dwell: 100 });
    stageResident(state, neighbour, { place: near, tick, dwell: 100 });
    stageResident(state, victim, { place: far, tick, dwell: 100 });
    raiseSign(state, HOME, SIGN.party, tick - TICKS_PER_GAME_HOUR);
    keepNeighboursUp(state, tick);
    expect(logOf(state, neighbour)[0], "next door").toBe(EVENT_CODE.keptAwake);
    expect(logOf(state, victim), "down the street").not.toContain(EVENT_CODE.keptAwake);
    expect(logOf(state, resident), "the hosts").not.toContain(EVENT_CODE.keptAwake);
    expect(placesWith(state, SIGN.turnItDown, tick), "the sign in the window").toContain(near);
  });
});
