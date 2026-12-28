import { describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PLACE_NAMES } from "../../world/openworld/openworld-programme.ts";
import { stressOf, workOutNeeds } from "./civilian-body.ts";
import { tickOfHour } from "./civilian-run.test-util.ts";
import { createCityState } from "./society.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { CRIME_KIND, EVENT_KIND, EVENT_LEAD_TICKS, DECISION_HZ, FLAG, JAIL_TICKS, NEED, NO_CELL, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { applyReactionEvents, queueEvents } from "./civilian-events.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { decideResident } from "./civilian-plan.ts";
import { logHistory, type CityState, isHomeless } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { cellOf, isAway, isHeld } from "./society-custody.ts";
import { diesOfWounds } from "./society-day.ts";
import { historyLines } from "./civilian-mood.ts";
import { newCast, societyMap } from "./society-scenes.test-util.ts";
import { placeIn, stageResident } from "./society.test-util.ts";

const NOON = 12;
const HOME = placeIn(societyMap, "Rowhome A1-1");

/** The first `count` generated residents of a city at noon, at one door and wanted. */
function wanted(count: number): { state: CityState; tick: number; people: number[] } {
  const { state, tick, resident } = newCast(NOON);
  const people = Array.from({ length: count }, (_, at) => resident + at);
  for (const one of people) stageResident(state, one, { place: HOME, home: HOME, tick, age: 30, flags: FLAG.criminal | FLAG.wanted, nextDecision: tick + TICKS_PER_GAME_DAY });
  return { state, tick, people };
}

/** The police take `resident` in at `tick`, and the society has heard of it. */
function takeIn(state: CityState, resident: number, tick: number): void {
  queueEvents(state, tick, [EVENT_KIND.bust, resident, tick / DECISION_HZ]);
  applyReactionEvents(state, tick + EVENT_LEAD_TICKS);
}

describe("given people taken in by the police one after another", () => {
  // mutation: sed -i 's/ || (intAt(state, resident, RESIDENT_INT.flags) \& (FLAG.custody | FLAG.hurt)) !== FLAG.custody || isAway(state, resident)) return false;/) return false;/' src/game/ai/civilians/society-custody.ts
  it("when one is asked about, then she is held from her arrest until she is let out, in a cell for as long, and nobody else is", () => {
    const { state, tick, people } = wanted(2);
    const [taken, free] = people as [number, number];
    takeIn(state, taken, tick);
    const asked = [tick - 1, tick, tick + JAIL_TICKS - 1, tick + JAIL_TICKS];
    expect(asked.map((at) => isHeld(state, taken, at)).join(), "held the tick before, at the arrest, the last tick, at the end").toBe("false,true,true,false");
    expect(asked.map((at) => cellOf(state, taken, at)).join(), "her cell at the same ticks").toBe(`${NO_CELL},0,0,${NO_CELL}`);
    expect([isHeld(state, free, tick + 1), cellOf(state, free, tick + 1)].join(), "one still at the door").toBe(`false,${NO_CELL}`);
  });

  // mutation: sed -i 's/^  ints\[base + RESIDENT_INT.cell\] = freeCell(state, struck);$/  ints[base + RESIDENT_INT.cell] = resident;/' src/game/ai/civilians/society-reactions.ts
  it("when the first is let out, then the others keep the cells they are in, and the next one taken in gets the empty one", () => {
    const { state, tick, people } = wanted(4);
    const [first, second, third, last] = people as [number, number, number, number];
    const gap = JAIL_TICKS / 4;
    // The highest number first: a cell goes by who came when, not by who they are.
    takeIn(state, third, tick);
    takeIn(state, second, tick + gap);
    takeIn(state, first, tick + 2 * gap);
    const cells = (at: number): string => [first, second, third, last].map((one) => cellOf(state, one, at)).join();
    expect(cells(tick + 3 * gap), "cells with three held").toBe(`2,1,0,${NO_CELL}`);
    expect(cells(tick + JAIL_TICKS), "once the first is out").toBe(`2,1,${NO_CELL},${NO_CELL}`);
    takeIn(state, last, tick + JAIL_TICKS);
    expect(cells(tick + JAIL_TICKS + EVENT_LEAD_TICKS), "with the next one in").toBe(`2,1,${NO_CELL},0`);
  });
});

/** `kind` happens to `resident` at `tick`, and the society has heard of it. */
function happens(state: CityState, kind: number, resident: number, tick: number): void {
  queueEvents(state, tick, [kind, resident, tick / DECISION_HZ]);
  applyReactionEvents(state, tick + EVENT_LEAD_TICKS);
}

describe("given somebody the police have to do with who is run down or breaks out", () => {
  // mutation: sed -i 's/ \& (FLAG.custody | FLAG.hurt)) !== FLAG.custody || isAway/ \& FLAG.custody) === 0 || isAway/' src/game/ai/civilians/society-custody.ts
  it("when she is run down on her way through the station, then she is in hospital and in nobody's cell from that tick, and the next one taken in gets hers", () => {
    const { state, tick, people } = wanted(2);
    const [first, second] = people as [number, number];
    takeIn(state, first, tick);
    expect(cellOf(state, first, tick + 20), "control: her cell").toBe(0);
    happens(state, EVENT_KIND.knock, first, tick + 20);
    expect([isHeld(state, first, tick + 20), cellOf(state, first, tick + 20)].join(), "held, her cell").toBe(`false,${NO_CELL}`);
    takeIn(state, second, tick + 40);
    expect(cellOf(state, second, tick + 40), "the next one's cell").toBe(0);
  });

  // mutation: sed -i 's/^  if (\((state.ints\[base + RESIDENT_INT.flags\]! \& FLAG.custody) !== 0) {\)$/  else if (\1/' src/game/ai/civilians/civilian-plan.ts
  it("when she comes out of hospital after that, then the police do not hold her any more either", () => {
    const { state, tick, people } = wanted(6);
    for (const one of people) {
      takeIn(state, one, tick);
      happens(state, EVENT_KIND.knock, one, tick + 20);
    }
    for (const one of people) decideResident(state, one, intAt(state, one, RESIDENT_INT.nextDecisionTick));
    const living = people.filter((one) => intAt(state, one, RESIDENT_INT.alive) === 1);
    expect(living.length, "control: some of them live").toBeGreaterThan(0);
    for (const one of living) {
      expect(intAt(state, one, RESIDENT_INT.flags) & (FLAG.custody | FLAG.hurt), `${one} held or hurt`).toBe(0);
      expect(intAt(state, one, RESIDENT_INT.cell), `the cell in ${one}'s row`).toBe(NO_CELL);
    }
  });

  // mutation: sed -i 's/ || !arrestable || (ints\[base + RESIDENT_INT.flags\]! \& (FLAG.custody | FLAG.hurt)) !== 0) return;/ || !arrestable || (ints[base + RESIDENT_INT.flags]! \& FLAG.custody) !== 0) return;/' src/game/ai/civilians/society-reactions.ts
  it("when the arrest comes just after she was run down, then she stays in hospital and is not held", () => {
    const { state, tick, people } = wanted(1);
    const [one] = people as [number];
    happens(state, EVENT_KIND.knock, one, tick);
    takeIn(state, one, tick + 1);
    expect(intAt(state, one, RESIDENT_INT.flags) & FLAG.custody, "in custody").toBe(0);
    expect(intAt(state, one, RESIDENT_INT.holds), "times held").toBe(0);
    expect(intAt(state, one, RESIDENT_INT.place), "where she is").toBe(HOME);
  });

  // mutation: sed -i 's/^  else if (kind === EVENT_KIND.brokeOut) applyBrokeOut(state, subject, seconds);$//' src/game/ai/civilians/civilian-events.ts
  it("when she climbed out of a wrecked police car, her first offence long over, and is caught again, then she is held once, in one cell, whatever is said of her arrest after that", () => {
    const { state, tick, people } = wanted(1);
    const [one] = people as [number];
    state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.flags] &= ~FLAG.wanted;
    happens(state, EVENT_KIND.brokeOut, one, tick);
    takeIn(state, one, tick + 100);
    const until = intAt(state, one, RESIDENT_INT.nextDecisionTick);
    takeIn(state, one, tick + 140);
    expect(intAt(state, one, RESIDENT_INT.holds), "times held").toBe(1);
    expect(cellOf(state, one, tick + 200), "her cell").toBe(0);
    expect(intAt(state, one, RESIDENT_INT.nextDecisionTick), "when she is let out").toBe(until);
  });
});

describe("given a city of 60 that lives a day with some of its people taken in", () => {
  it("when two machines are asked, then they say the same of everybody, and nobody shares a cell", () => {
    const cities = [wanted(6), wanted(6)];
    for (const { state, tick, people } of cities) for (const [at, one] of people.entries()) queueEvents(state, tick, [EVENT_KIND.bust, one, (tick + at) / DECISION_HZ]);
    const held: string[] = [];
    for (const { state, tick } of cities) {
      let shared = 0;
      let said = "";
      while (state.nextTick < tick + JAIL_TICKS + 60) {
        const now = state.nextTick;
        computeTick(state, now);
        if (now % 20 !== 0) continue;
        const cells: number[] = [];
        for (let resident = 0; resident < state.capacity; resident++) if (isHeld(state, resident, now)) cells.push(cellOf(state, resident, now));
        if (new Set(cells).size !== cells.length) shared++;
        said += `${cells.join()};`;
      }
      expect(shared, "looks at which two shared a cell").toBe(0);
      held.push(said);
    }
    expect(held[0]!.length, "control: some are held").toBeGreaterThan(20);
    expect(held[1], "the second machine").toBe(held[0]);
  });
});

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Somebody taken in at noon for `kind` who was held `before` times already: the state, who, when, and the nights she stays with the hour she is let out at. */
function heldFor(kind: number, before: number, more: { ran?: boolean; flags?: number } = {}): { nights: number; hour: number; ticks: number } {
  const { state, tick, people } = wanted(1);
  const [one] = people as [number];
  state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.crimeKind] = kind;
  state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.holds] = before;
  state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.flags] |= more.flags ?? 0;
  if (more.ran === true) logHistory(state, one, EVENT_CODE.ranFromPolice, HOME, tick - 10);
  takeIn(state, one, tick);
  const out = intAt(state, one, RESIDENT_INT.nextDecisionTick);
  return { nights: dayOf(out, state.startHour) - dayOf(tick, state.startHour), hour: hourOfDay(out, state.startHour), ticks: out - tick };
}

describe("given somebody taken in by the police at noon", () => {
  // mutation: sed -i 's/ + before \* Math.max(1, first)//' src/game/ai/civilians/society-custody.ts
  it("when what she did and how often she was held before are read, then the first theft or fight costs her some hours, and each thing worse or more often costs more days, up to a week", () => {
    const { none, theft, breakIn, mugging } = CRIME_KIND;
    const cases: readonly [name: string, kind: number, before: number, nights: number][] = [
      ["a fight", none, 0, 0],
      ["a theft", theft, 0, 0],
      ["a second theft", theft, 1, 1],
      ["a third theft", theft, 2, 2],
      ["a car broken into", breakIn, 0, 1],
      ["a mugging", mugging, 0, 3],
      ["a second mugging", mugging, 1, 6],
      ["a third mugging", mugging, 2, 7],
    ];
    for (const [name, kind, before, nights] of cases) {
      const held = heldFor(kind, before);
      expect(held.nights, `nights for ${name}`).toBe(nights);
      if (nights === 0) expect(held.ticks, `ticks for ${name}`).toBe(JAIL_TICKS);
      else expect(held.hour, `the hour she is let out at after ${name}`).toBe(9);
    }
  });

  // mutation: sed -i 's/^const RAN_DAYS = 1;/const RAN_DAYS = 0;/' src/game/ai/civilians/society-custody.ts
  it("when she had run from the police just before, then she is held a day longer for it", () => {
    expect(heldFor(CRIME_KIND.breakIn, 0, { ran: true }).nights, "nights for a car broken into and running").toBe(2);
  });

  // mutation: sed -i 's/^  if ((intAt(state, resident, RESIDENT_INT.flags) & FLAG.cast) !== 0) return JAIL_TICKS;$//' src/game/ai/civilians/society-custody.ts
  it("when she is one of the named residents, then she is held for some hours whatever she did, and misses no day of her story", () => {
    expect(heldFor(CRIME_KIND.mugging, 2, { flags: FLAG.cast }).ticks, "ticks held").toBe(JAIL_TICKS);
  });

  // mutation: sed -i 's/^  for (let need = 0; need < NEED_COUNT; need++) out\[need\] = Math.min(out\[need\]!, CELL_NEEDS\[need\]!);$//' src/game/ai/civilians/civilian-body.ts
  it("when she is held for some days, then she sleeps and eats there, is held no more when she comes out, and the hold is counted", () => {
    const { state, tick, people } = wanted(1);
    const [one] = people as [number];
    state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.crimeKind] = CRIME_KIND.mugging;
    for (const need of [NEED.food, NEED.rest]) state.floats[one * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.needs + need] = 1;
    takeIn(state, one, tick);
    const out = intAt(state, one, RESIDENT_INT.nextDecisionTick);
    for (let at = tick + JAIL_TICKS; at < out; at += JAIL_TICKS / 2) {
      workOutNeeds(state, one, at);
      expect(state.scratchNeeds[NEED.food], `hunger ${at - tick} ticks into it`).toBeLessThanOrEqual(0.36);
    }
    decideResident(state, one, out);
    const need = (which: number): number => state.floats[one * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.needs + which]!;
    expect(need(NEED.food), "hunger as she leaves").toBeLessThanOrEqual(0.36);
    expect(need(NEED.rest), "tiredness as she leaves").toBeLessThanOrEqual(0.31);
    expect(intAt(state, one, RESIDENT_INT.holds), "times held").toBe(1);
    expect(isHeld(state, one, out), "held after").toBe(false);
  });
});

describe("given a mother alone with two children who is held for some days", () => {
  /** She, a boy of eight and a girl of six at one home, a household next door with room, and she is taken in at noon for a mugging. */
  function motherHeld(room: boolean) {
    const { state, tick, people } = wanted(4);
    const [mother, boy, girl, neighbour] = people as [number, number, number, number];
    const next = placeIn(societyMap, "Rowhome A1-2");
    for (let other = state.cast.length; other < state.capacity; other++) if (!people.includes(other) && intAt(state, other, RESIDENT_INT.home) === HOME) stageResident(state, other, { place: next, home: next, tick, age: room ? 40 : 10, nextDecision: tick + TICKS_PER_GAME_DAY });
    for (const [child, age] of [[boy, 8], [girl, 6]] as const) {
      stageResident(state, child, { place: HOME, home: HOME, tick, age, nextDecision: tick + TICKS_PER_GAME_DAY });
      state.ints[child * RESIDENT_INT_STRIDE + RESIDENT_INT.parent] = mother;
    }
    stageResident(state, neighbour, { place: next, home: next, tick, age: 40, nextDecision: tick + TICKS_PER_GAME_DAY });
    state.occupants[HOME] = 3;
    if (!room) state.occupants.fill(99);
    state.ints[mother * RESIDENT_INT_STRIDE + RESIDENT_INT.crimeKind] = CRIME_KIND.mugging;
    takeIn(state, mother, tick);
    return { state, tick, mother, children: [boy, girl], out: intAt(state, mother, RESIDENT_INT.nextDecisionTick) };
  }
  const homesOf = (state: CityState, people: readonly number[]): number[] => people.map((one) => intAt(state, one, RESIDENT_INT.home));

  // mutation: sed -i 's/^  leaveChildren(state, resident, tickAt(seconds));$//' src/game/ai/civilians/society-reactions.ts
  it("when she is taken in, then both live with a household that has a grown-up meanwhile, and when she is let out they are home with her again", () => {
    const { state, mother, children, out } = motherHeld(true);
    const away = homesOf(state, children);
    expect(away.every((home) => home !== HOME), "the children live elsewhere").toBe(true);
    for (const home of away) {
      let grownUps = 0;
      for (let other = 0; other < state.capacity; other++) if (intAt(state, other, RESIDENT_INT.alive) === 1 && intAt(state, other, RESIDENT_INT.home) === home && !children.includes(other)) grownUps++;
      expect(grownUps, "somebody lives there with them").toBeGreaterThan(0);
    }
    decideResident(state, mother, out);
    expect(homesOf(state, children).join(), "their home once she is out").toBe(`${HOME},${HOME}`);
    expect(historyLines(state, children[0]!)[0], "the boy's newest line").toContain("is home again with");
  });

  // mutation: sed -i 's/ || (isNeededAtHome(state, resident, day) \&\& foster(state, intAt(state, resident, RESIDENT_INT.home), day, resident) === -1)//' src/game/ai/civilians/society-custody.ts
  it("when nobody has room for them, then she is let out the same day", () => {
    const { tick, out } = motherHeld(false);
    expect(out - tick, "ticks held").toBe(JAIL_TICKS);
  });
});

const NEXT = placeIn(societyMap, "Rowhome A1-2");
const FARTHER = placeIn(societyMap, "Rowhome B2-1");

/** A city at noon where only these live, each at a home with an age, and with the parent named by her number in the list: nobody's child else. Whoever is grown up is wanted for a mugging. */
function households(...people: readonly (readonly [home: number, age: number, parent?: number])[]): { state: CityState; tick: number; who: number[] } {
  const { state, tick, people: who } = wanted(people.length);
  for (let other = state.cast.length; other < state.capacity; other++) if (!who.includes(other)) state.ints[other * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] = 0;
  state.occupants.fill(0);
  for (const [at, [home, age, parent]] of people.entries()) {
    const row = who[at]! * RESIDENT_INT_STRIDE;
    stageResident(state, who[at]!, { place: home, home, tick, age, flags: age >= 18 ? FLAG.wanted : 0, nextDecision: tick + 30 * TICKS_PER_GAME_DAY });
    state.ints[row + RESIDENT_INT.crimeKind] = CRIME_KIND.mugging;
    state.ints[row + RESIDENT_INT.partner] = NO_PLACE;
    state.ints[row + RESIDENT_INT.parent] = parent === undefined ? NO_PLACE : who[parent]!;
    state.occupants[home]!++;
  }
  return { state, tick, who };
}

/** `resident` is let out when her hold ends. */
function letOut(state: CityState, resident: number): void {
  decideResident(state, resident, intAt(state, resident, RESIDENT_INT.nextDecisionTick));
}

describe("given a girl of eight, her mother and her father at one home, and a neighbour", () => {
  const homeOf = (state: CityState, resident: number): number => intAt(state, resident, RESIDENT_INT.home);

  // mutation: sed -i 's/if (((intAt(state, other, RESIDENT_INT.flags) \& FLAG.custody) !== 0) === held \&\& ageOf/if (ageOf/' src/game/ai/civilians/society-family.ts
  it("when her father is held and then her mother too, then she lives next door as long as neither is out", () => {
    const { state, tick, who } = households([HOME, 40], [HOME, 38], [HOME, 8, 1], [NEXT, 45]);
    const [father, mother, girl] = who as [number, number, number];
    takeIn(state, father, tick);
    expect(homeOf(state, girl), "with her mother at home").toBe(HOME);
    takeIn(state, mother, tick + 20);
    expect(homeOf(state, girl), "with both held").toBe(NEXT);
  });

  // mutation: sed -i 's/ || intAt(state, parent, RESIDENT_INT.home) !== intAt(state, resident, RESIDENT_INT.home) || / || parent !== resident || /' src/game/ai/civilians/society-custody.ts
  it("when her father comes out first, then she is home with him though it is her mother she goes by, who is still held", () => {
    const { state, tick, who } = households([HOME, 40], [HOME, 38], [HOME, 8, 1], [NEXT, 45]);
    const [father, mother, girl] = who as [number, number, number];
    takeIn(state, father, tick);
    takeIn(state, mother, tick + 20);
    expect(isHeld(state, mother, intAt(state, father, RESIDENT_INT.nextDecisionTick)), "control: her mother is held then").toBe(true);
    letOut(state, father);
    expect(homeOf(state, girl), "where she lives").toBe(HOME);
  });

  // mutation: sed -i 's/^    adopt(state, child, held === -1 ? parent : held);$/    adopt(state, child, parent);/' src/game/ai/civilians/society-day.ts
  it("when her mother dies while her father is held, then she lives next door until he is out, and with him after", () => {
    const { state, tick, who } = households([HOME, 40], [HOME, 38], [HOME, 8, 1], [NEXT, 45]);
    const [father, mother, girl] = who as [number, number, number];
    takeIn(state, father, tick);
    let died = false;
    for (let at = 0; at < 400 && !died; at++) {
      state.ints[mother * RESIDENT_INT_STRIDE + RESIDENT_INT.knockTick] = at;
      died = diesOfWounds(state, mother, tick + 30);
    }
    expect(died, "control: her mother is dead").toBe(true);
    expect(homeOf(state, girl), "while he is held").toBe(NEXT);
    letOut(state, father);
    expect(homeOf(state, girl), "once he is out").toBe(HOME);
  });
});

describe("given a boy of eight whose mother is held, and two neighbours who take him in one after the other", () => {
  // mutation: sed -i 's/^  if (own !== NO_PLACE \&\& intAt(state, own, RESIDENT_INT.alive) === 1) return;$//' src/game/ai/civilians/society-family.ts
  it("when the first of them is held as well, then he moves on to the second, and his own mother has him home when she is out", () => {
    const { state, tick, who } = households([HOME, 40], [NEXT, 41], [FARTHER, 42], [HOME, 8, 0]);
    const [mother, first, second, boy] = who as [number, number, number, number];
    takeIn(state, mother, tick);
    const with1 = intAt(state, boy, RESIDENT_INT.home) === NEXT ? first : second;
    takeIn(state, with1, tick + 20);
    const with2 = with1 === first ? second : first;
    expect(intAt(state, boy, RESIDENT_INT.home), "his second stay").toBe(intAt(state, with2, RESIDENT_INT.home));
    letOut(state, mother);
    expect(intAt(state, boy, RESIDENT_INT.home), "where he lives once she is out").toBe(HOME);
  });
});

describe("given somebody of average nerves held for three days", () => {
  // mutation: sed -i 's/ || (intAt(state, resident, RESIDENT_INT.flags) \& FLAG.custody) !== 0 ? 0 :/ ? 0 :/' src/game/ai/civilians/civilian-body.ts
  it("when she comes out, then the days have not worn her down: she slept and was fed", () => {
    const { state, tick, who } = households([HOME, 40]);
    const [one] = who as [number];
    // She longs for company as she is taken in, and there is little of it in a cell.
    state.floats[one * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.needs + NEED.social] = 1;
    takeIn(state, one, tick);
    const before = stressOf(state, one, tick);
    letOut(state, one);
    expect(stressOf(state, one, intAt(state, one, RESIDENT_INT.departTick)), `stress as she leaves, ${before.toFixed(2)} at the arrest`).toBeLessThan(before + 0.1);
  });
});

const city = buildOpenWorldMap(layOutLots());

describe("given somebody held for the fourth time who lives alone and has a job", () => {
  /** She is taken in at noon in the city with its bus stops; her state is stepped by hand from then on. */
  function fourthTime() {
    const state = createCityState(5, city, 60);
    const home = state.index.homes.find((place) => state.occupants[place] === 0 && !state.castHomes.has(place))!;
    const tick = tickOfHour(state, 9, NOON);
    const one = state.cast.length;
    stageResident(state, one, { place: home, tick, work: placeIn(city, PLACE_NAMES.bodega), flags: FLAG.wanted, nextDecision: tick + TICKS_PER_GAME_DAY });
    state.occupants[home] = 1;
    state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.holds] = 3;
    takeIn(state, one, tick);
    return { state, tick, one };
  }

  // mutation: sed -i 's/ || !isDueAway(state, resident, tick)) return false;/) return false;/' src/game/ai/civilians/society-custody.ts
  it("when the father of her child is taken in while she walks to the stop, then she does not leave, and the child has her", () => {
    const { state, one } = fourthTime();
    const [father, girl] = [one + 1, one + 2];
    const home = intAt(state, one, RESIDENT_INT.home);
    const morning = intAt(state, one, RESIDENT_INT.nextDecisionTick);
    for (const [who, age] of [[father, 40], [girl, 8]] as const) {
      stageResident(state, who, { place: home, tick: morning - 100, age, flags: age >= 18 ? FLAG.wanted : 0, nextDecision: morning + 30 * TICKS_PER_GAME_DAY });
      state.ints[who * RESIDENT_INT_STRIDE + RESIDENT_INT.parent] = who === girl ? one : NO_PLACE;
    }
    state.occupants[home] = 3;
    decideResident(state, one, morning);
    expect(intAt(state, one, RESIDENT_INT.legPurpose), "control: she is sent to the stop").toBe(PURPOSE.sentAway);
    takeIn(state, father, morning + 20);
    decideResident(state, one, intAt(state, one, RESIDENT_INT.nextDecisionTick));
    expect(isAway(state, one), "away").toBe(false);
    expect([one, girl].map((who) => intAt(state, who, RESIDENT_INT.home)).join(), "where the two live").toBe(`${home},${home}`);
  });

  // mutation: sed -i 's/^const AWAY_HOLDS = 4;/const AWAY_HOLDS = 99;/' src/game/ai/civilians/society-custody.ts
  it("when she is let out the next morning, then she is taken to a bus stop and leaves for the regional jail for two weeks or more, her job and her home gone, in nobody's cell", () => {
    const { state, tick, one } = fourthTime();
    const morning = intAt(state, one, RESIDENT_INT.nextDecisionTick);
    expect(dayOf(morning, state.startHour) - dayOf(tick, state.startHour), "nights in the cell").toBe(1);
    decideResident(state, one, morning);
    expect(state.index.exitStops.includes(intAt(state, one, RESIDENT_INT.place)), "she is on her way to a stop out of the city").toBe(true);
    const leaves = intAt(state, one, RESIDENT_INT.nextDecisionTick);
    decideResident(state, one, leaves);
    expect([isAway(state, one), isHeld(state, one, leaves + 1), cellOf(state, one, leaves + 1)].join(), "away, held here, her cell").toBe(`true,false,${NO_CELL}`);
    expect((intAt(state, one, RESIDENT_INT.nextDecisionTick) - leaves) / TICKS_PER_GAME_DAY, "days away").toBeGreaterThan(13);
    expect([intAt(state, one, RESIDENT_INT.work), isHomeless(state, one)].join(), "her job, whether she has no home").toBe("-1,true");
    expect(historyLines(state, one)[0], "her newest line").toContain("regional jail");
  });

  // mutation: sed -i 's/^    const code = away ? EVENT_CODE.cameBack : EVENT_CODE.released;/    const code = EVENT_CODE.released;/' src/game/ai/civilians/civilian-plan.ts
  it("when her weeks are over, then she comes back by the stop she left from, free, and is not sent away again for the next small thing", () => {
    const { state, one } = fourthTime();
    for (let step = 0; step < 2; step++) decideResident(state, one, intAt(state, one, RESIDENT_INT.nextDecisionTick));
    const back = intAt(state, one, RESIDENT_INT.nextDecisionTick);
    const stop = intAt(state, one, RESIDENT_INT.place);
    decideResident(state, one, back);
    expect([isAway(state, one), isHeld(state, one, back)].join(), "away, held").toBe("false,false");
    expect(intAt(state, one, RESIDENT_INT.fromPlace), "where she sets out from").toBe(stop);
    expect(historyLines(state, one).join(" / "), "her log").toContain("came back from the regional jail");
    expect(intAt(state, one, RESIDENT_INT.holds), "times that count against her").toBe(1);
  });
});
