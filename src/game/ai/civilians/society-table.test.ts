import { describe, expect, it } from "vitest";
import { ACTIVITY } from "./civilian-activity.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { dayOf } from "./civilian-clock.ts";
import { DRIVE_MIN_METRES, DRIVE_SPEED, FLAG, FRIDAY, NEED, NEWS, NO_PLACE, NO_SEAT, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { weekdayOf } from "./civilian-story.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { keepsLateHours } from "./society-awake.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { putNews } from "./society-rumors.ts";
import { INTERACTIONS } from "./society-table.ts";
import { isHourIn } from "./society-venues.ts";
import { SCENES, decideScene, newCast, societyMap, type Cast, type Outcome, type Scene } from "./society-scenes.test-util.ts";
import { COFFEE_SHOP, SUPERMARKET, decideAs, farthestWorkplace, intAt, needsWith, placeIn, stageResident } from "./society.test-util.ts";

const HOUR_TICKS = TICKS_PER_GAME_HOUR;
/** Decisions a certain row is asked for, and a crime row (which fires in a share of them). */
const DECISIONS = 10;
const GATED_DECISIONS = 60;
/** The crime gate is 0.3 of the decisions that allow it: the share seen over `GATED_DECISIONS` falls in this band. */
const GATED_SHARE: readonly [number, number] = [0.08, 0.55];

function outcomesOf(scene: Scene, hour: number): Outcome[] {
  const cast = newCast(hour, scene.map?.());
  const counts = scene.gated ? GATED_DECISIONS : DECISIONS;
  return Array.from({ length: counts }, (_, count) => decideScene(scene, cast, count));
}

function isAtItsPlace(scene: Scene, outcome: Outcome): boolean {
  const entry = outcome.cast.state.map.places[outcome.place]!;
  return scene.place === undefined ? scene.placeKind === undefined || entry.kind === scene.placeKind : entry.name === scene.place;
}

function expectScene(scene: Scene): void {
  const outcomes = outcomesOf(scene, scene.hour);
  const hits = outcomes.filter((outcome) => outcome.purpose === scene.purpose);
  if (scene.gated) {
    expect(hits.length / outcomes.length, "share of decisions a crime row fires in").toBeGreaterThan(GATED_SHARE[0]);
    expect(hits.length / outcomes.length, "share of decisions a crime row fires in").toBeLessThan(GATED_SHARE[1]);
  } else expect(hits.length, "decisions that chose the row").toBe(outcomes.length);
  for (const hit of hits) {
    expect(isAtItsPlace(scene, hit), `place ${hit.cast.state.map.places[hit.place]!.name}`).toBe(true);
    expect(hit.code, "activity after arriving").toBe(scene.activity);
    expect(hit.placed, "the brain gives the position").toBe(scene.activity !== ACTIVITY.none);
    if (scene.activity === ACTIVITY.talk) expect(hit.partner, "who they talk with").toBe(hit.cast.neighbour);
  }
}

function expectNotOutsideItsHours(name: string, scene: Scene): void {
  const row = INTERACTIONS.find((candidate) => candidate.name === name)!;
  const outside = outcomesOf(scene, row.hours[1] % 24);
  expect(outside.filter((outcome) => outcome.purpose === scene.purpose).length, `decisions at hour ${row.hours[1] % 24} that chose a row for hours ${row.hours[0]}-${row.hours[1]}`).toBe(0);
}

/** The rows of those with no home need the city's shelter, which the scenes' small map has not: `society-hunger.test.ts` stages them. */
const STAGED_ELSEWHERE = ["what a kitchen has left at closing", "food out of the trash", "food from a shop without paying"];

describe("given the interaction table and a scene staged for each of its rows", () => {
  it("when the scenes and the rows are listed, then every row has one and no scene is for a row that is not there", () => {
    expect([...Object.keys(SCENES), ...STAGED_ELSEWHERE].sort().join(" | "), "scenes").toBe(INTERACTIONS.map((row) => row.name).sort().join(" | "));
  });

  for (const [name, scene] of Object.entries(SCENES)) {
    it(`when ${name} is staged at hour ${scene.hour}, then they go where the row says and do what it says there`, () => {
      expectScene(scene);
    });

    const row = INTERACTIONS.find((candidate) => candidate.name === name)!;
    if (row.hours[0] === 0 && row.hours[1] === 24) continue;
    it(`when ${name} is staged at hour ${row.hours[1] % 24}, where its hours have ended, then the row is not chosen`, () => {
      expectNotOutsideItsHours(name, scene);
    });
  }
});

describe("given nine others on the books of the card room on an evening it is open", () => {
  /** What the caller of the scene sets out for with nine others last seen at the table, living or dead. */
  function purposeWithNine(alive: number): number {
    const scene = SCENES["a game of cards for money"]!;
    const cast = newCast(scene.hour, scene.map?.());
    const { state } = cast;
    scene.stage(cast);
    const room = placeIn(state.map, scene.place!);
    let there = 0;
    for (let other = state.cast.length; there < 9; other++) {
      if (other === cast.resident || intAt(state, other, RESIDENT_INT.alive) === 0) continue;
      stageResident(state, other, { place: room, home: intAt(state, other, RESIDENT_INT.home), tick: cast.tick });
      state.ints[other * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] = alive;
      there++;
    }
    decideAs(state, cast.resident, cast.tick, 0);
    return intAt(state, cast.resident, RESIDENT_INT.legPurpose);
  }

  // mutation: sed -i 's/if (intAt(state, resident, RESIDENT_INT.alive) === 1 \&\& intAt(state, resident, RESIDENT_INT.place) === room) there++;/if (intAt(state, resident, RESIDENT_INT.place) === room) there++;/' src/game/ai/civilians/society-table.ts
  it("when they are alive, then there is no place left for one more, and when they have died, there is", () => {
    expect(purposeWithNine(1), "with nine at the table").not.toBe(PURPOSE.knock);
    expect(purposeWithNine(0), "with nine dead").toBe(PURPOSE.knock);
  });
});

/** A jobless coffee fan at home who also wants company, with the bar as their favourite hangout. */
function coffeeFanWantingCompany(hour: number): Cast {
  const cast = newCast(hour);
  stageResident(cast.state, cast.resident, { place: placeIn(societyMap, "Rowhome B2-1"), tick: cast.tick, flags: FLAG.coffeeFan, needs: needsWith({ [NEED.social]: 0.9 }) });
  cast.state.ints[cast.resident * RESIDENT_INT_STRIDE + RESIDENT_INT.favouriteHangout] = placeIn(societyMap, PLACE_NAMES.bar);
  return cast;
}

describe("given the time of day choosing between a coffee shop and a bar", () => {
  it("when it is eight in the morning, then they go for coffee, never to the bar", () => {
    const cast = coffeeFanWantingCompany(8);
    for (let count = 0; count < DECISIONS; count++) {
      decideAs(cast.state, cast.resident, cast.tick, count);
      expect(societyMap.places[intAt(cast.state, cast.resident, RESIDENT_INT.place)]!.name, `place chosen in decision ${count}`).toBe(COFFEE_SHOP);
      stageResident(cast.state, cast.resident, { place: placeIn(societyMap, "Rowhome B2-1"), tick: cast.tick, flags: FLAG.coffeeFan, needs: needsWith({ [NEED.social]: 0.9 }) });
    }
  });

  it("when it is eleven on a night they stay out late, after the stoops have emptied, then they go to the bar, never for coffee", () => {
    const cast = coffeeFanWantingCompany(23);
    // Not a Friday: that has the rooftop party.
    while (!keepsLateHours(cast.state, cast.resident, cast.tick) || weekdayOf(cast.state, dayOf(cast.tick, cast.state.startHour)) === FRIDAY) cast.tick += TICKS_PER_GAME_DAY;
    for (let count = 0; count < DECISIONS; count++) {
      // Of this very evening, or she would have had nothing to eat for days.
      stageResident(cast.state, cast.resident, { place: placeIn(societyMap, "Rowhome B2-1"), tick: cast.tick, flags: FLAG.coffeeFan, needs: needsWith({ [NEED.social]: 0.9 }) });
      cast.state.ints[cast.resident * RESIDENT_INT_STRIDE + RESIDENT_INT.favouriteHangout] = placeIn(societyMap, PLACE_NAMES.bar);
      decideAs(cast.state, cast.resident, cast.tick, count);
      expect(societyMap.places[intAt(cast.state, cast.resident, RESIDENT_INT.place)]!.name, `place chosen in decision ${count}`).toBe(PLACE_NAMES.bar);
    }
  });
});

describe("given an errand on someone's mind and the hour of the day", () => {
  function errandAt(hour: number): number {
    const cast = newCast(hour);
    stageResident(cast.state, cast.resident, { place: placeIn(societyMap, "Rowhome B2-1"), tick: cast.tick, needs: needsWith({ [NEED.errand]: 0.9 }) });
    decideAs(cast.state, cast.resident, cast.tick, 0);
    return intAt(cast.state, cast.resident, RESIDENT_INT.place);
  }

  it("when it is noon, then they go to a shop that is open, and in the small hours there is no shop they set out for", () => {
    const noon = societyMap.places[errandAt(12)]!;
    expect([PLACE_NAMES.bodega, SUPERMARKET, "Tasker Barber", "Spin Cycle Laundry", "Mifflin Mini Mart", PLACE_NAMES.busStop], "place chosen at noon: a shop, or the bus out").toContain(noon.name);
    expect(errandAt(2), "place they are at after deciding at 2:00").toBe(placeIn(societyMap, "Rowhome B2-1"));
  });
});

describe("given the mugging row's hours and the evening stoop row's", () => {
  it("when every hour a mugging may start is looked at, then a stoop-sitting row was open the hour before, so a mugger has someone out on a stoop to find", () => {
    const mugging = INTERACTIONS.find((row) => row.name === "mugging someone on their stoop")!;
    const evening = INTERACTIONS.find((row) => row.name === "sitting out on the stoop in the evening")!;
    const hours = Array.from({ length: 24 }, (_, hour) => hour).filter((hour) => isHourIn(hour, mugging.hours[0], mugging.hours[1]));
    expect(hours.length, "hours a mugging may start in").toBeGreaterThan(0);
    for (const hour of hours) expect(isHourIn((hour + 23) % 24, evening.hours[0], evening.hours[1]), `stoop sitting open the hour before ${hour}:00`).toBe(true);
  });
});

describe("given a tired employed resident who drinks, at the end of a shift", () => {
  const scene = SCENES["a drink after work"]!;
  const cast = newCast(scene.hour);
  decideScene(scene, cast, 0);
  const { state, resident } = cast;
  const work = placeIn(societyMap, "Mifflin Mini Mart");
  const home = placeIn(societyMap, "Rowhome B2-1");

  it("when they decide, then they set out from work for the bar", () => {
    expect(intAt(state, resident, RESIDENT_INT.fromPlace), "where they set out from").toBe(work);
    expect(societyMap.places[intAt(state, resident, RESIDENT_INT.place)]!.name, "where they are going").toBe(PLACE_NAMES.bar);
    expect(intAt(state, resident, RESIDENT_INT.legPurpose), "what the walk is for").toBe(PURPOSE.drink);
  });

  it("when they have had their drink and decide again, then they go home", () => {
    const leaving = intAt(state, resident, RESIDENT_INT.nextDecisionTick);
    decideAs(state, resident, leaving, 1);
    expect(intAt(state, resident, RESIDENT_INT.fromPlace), "where they set out from").toBe(placeIn(societyMap, PLACE_NAMES.bar));
    expect(intAt(state, resident, RESIDENT_INT.place), "where they are going").toBe(home);
  });
});

describe("given customers at the coffee shop, which has three seats", () => {
  const cast = newCast(8);
  const { state } = cast;
  const coffee = placeIn(societyMap, COFFEE_SHOP);
  const customers = [0, 1, 2, 3, 4].map((offset) => cast.resident + offset);
  for (const customer of customers) {
    stageResident(state, customer, { place: placeIn(societyMap, "Rowhome B2-1"), tick: cast.tick, flags: FLAG.coffeeFan });
    decideAs(state, customer, cast.tick, 0);
  }
  const seatCount = state.venues.seatCount[coffee]!;
  const held = customers.filter((customer) => intAt(state, customer, RESIDENT_INT.seat) !== NO_SEAT && intAt(state, customer, RESIDENT_INT.seat) < seatCount);
  const standing = customers.filter((customer) => intAt(state, customer, RESIDENT_INT.seat) >= seatCount);

  it("when they have all come in, then three sit, each in a seat of their own, and the other two stand, each on a spot of their own", () => {
    expect(customers.every((customer) => intAt(state, customer, RESIDENT_INT.place) === coffee), "everyone went to the coffee shop").toBe(true);
    expect(held.length, "customers who hold a seat").toBe(3);
    expect(standing.length, "customers who hold a standing spot").toBe(2);
    expect(new Set(standing.map((customer) => intAt(state, customer, RESIDENT_INT.seat))).size, "different standing spots held").toBe(2);
    expect(new Set(held.map((customer) => intAt(state, customer, RESIDENT_INT.seat))).size, "different seats held").toBe(3);
    for (const customer of held) expect(state.seatOwner[state.venues.seatBase[coffee]! + intAt(state, customer, RESIDENT_INT.seat)], "who the seat's owner is").toBe(customer);
  });

  it("when someone who holds a seat leaves for work, then the seat is free and the next customer takes it", () => {
    const leaver = held[0]!;
    const seat = intAt(state, leaver, RESIDENT_INT.seat);
    const later = cast.tick + HOUR_TICKS;
    stageResident(state, leaver, { place: coffee, tick: later, work: placeIn(societyMap, "Moore Street Pizza"), shiftStart: 9, needs: needsWith({ [NEED.work]: 0.9 }) });
    state.ints[leaver * RESIDENT_INT_STRIDE + RESIDENT_INT.seat] = seat;
    state.seatOwner[state.venues.seatBase[coffee]! + seat] = leaver;
    decideAs(state, leaver, later, 1);
    expect(intAt(state, leaver, RESIDENT_INT.seat), "the leaver's seat after they go").toBe(NO_SEAT);
    expect(state.seatOwner[state.venues.seatBase[coffee]! + seat], "who holds the seat they left").toBe(NO_PLACE);
    const waiting = standing[0]!;
    stageResident(state, waiting, { place: placeIn(societyMap, "Rowhome B2-1"), tick: later, flags: FLAG.coffeeFan });
    decideAs(state, waiting, later, 1);
    expect(intAt(state, waiting, RESIDENT_INT.seat), "the seat the next customer takes").toBe(seat);
  });
});

describe("given a car owner at home whose shift is starting at a workplace far across the city, and one whose car is left where they are not", () => {
  const probe = newCast(8);
  const home = placeIn(societyMap, "Rowhome A1-1");
  const far = farthestWorkplace(probe.state, home, 8);
  const bar = placeIn(societyMap, PLACE_NAMES.bar);

  function driverAt(hour: number, place: number, carPlace: number, needs: Readonly<Record<number, number>>, work: number): Cast {
    const cast = newCast(hour);
    // Nobody else at home has a car she could take instead.
    for (let other = 0; other < cast.state.capacity; other++) if (intAt(cast.state, other, RESIDENT_INT.home) === home) cast.state.ints[other * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! &= ~FLAG.hasCar;
    stageResident(cast.state, cast.resident, { place, home, work, shiftStart: hour, tick: cast.tick, flags: FLAG.hasCar, carPlace, needs: needsWith(needs) });
    decideAs(cast.state, cast.resident, cast.tick, 0);
    return cast;
  }

  it("when the walk to work is at least three blocks, then they walk to the car, get in, and the car is theirs to park at work: a leg by car, not a drive of nobody", () => {
    expect(far.metres, "metres of the longest walk from home in the fixture city").toBeGreaterThanOrEqual(DRIVE_MIN_METRES);
    const { state, resident } = driverAt(8, home, home, { [NEED.work]: 0.9 }, far.place);
    expect(intAt(state, resident, RESIDENT_INT.legPurpose), "what the leg is for").toBe(NEED.work);
    expect(intAt(state, resident, RESIDENT_INT.carOwner), "whose car").toBe(resident);
    expect(intAt(state, resident, RESIDENT_INT.carTo), "where the car will stand").toBe(far.place);
    expect(intAt(state, resident, RESIDENT_INT.carPlace), "where the car stood").toBe(home);
    const reading = new ActivityReading();
    readActivity(state, resident, (intAt(state, resident, RESIDENT_INT.driveLeaveTick) + intAt(state, resident, RESIDENT_INT.driveParkTick)) / 4, reading);
    expect(reading.code, "what the drawing is told while they drive").toBe(ACTIVITY.none);
    expect(reading.placed, "the brain places nobody in a car").toBe(false);
  });

  it("when their car stands too far from them to walk to, then they walk the whole way", () => {
    const { state, resident } = driverAt(8, home, bar, { [NEED.work]: 0.9 }, far.place);
    expect(intAt(state, resident, RESIDENT_INT.legPurpose), "what the leg is for").toBe(NEED.work);
    expect(intAt(state, resident, RESIDENT_INT.carOwner), "whose car they take").toBe(NO_PLACE);
    expect(intAt(state, resident, RESIDENT_INT.carPlace), "where the car stands").toBe(bar);
    expect(state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed], "speed of the leg").toBeLessThan(DRIVE_SPEED);
  });
});

describe("given a neighbor somebody has heard bad things of", () => {
  // mutation: sed -i 's/ \&\& (call === SIGN_CALL.anger || opinionOf(state, resident, other, tick) !== "bad")//' src/game/ai/civilians/society-table.ts
  it("when she would like a chat, then she does not ring there; with nothing heard, or with something good, she does", () => {
    const rings = (news: number | null): number => {
      const cast = newCast(SCENES["a chat with a neighbor"]!.hour);
      if (news !== null) putNews(cast.state, news, cast.neighbour, NO_PLACE, cast.tick, cast.resident);
      return Array.from({ length: DECISIONS }, (_, count) => decideScene(SCENES["a chat with a neighbor"]!, cast, count)).filter(({ purpose }) => purpose === PURPOSE.stoopTalk).length;
    };
    expect(rings(null), "nothing heard").toBe(DECISIONS);
    expect(rings(NEWS.married), "something good").toBe(DECISIONS);
    expect(rings(NEWS.shoplifted), "something bad").toBe(0);
  });
});

describe("given a neighbor who sits on the same steps on her own", () => {
  // mutation: sed -i 's/ || opinionOf(state, resident, other, tick) === "bad" || opinionOf(state, other, resident, tick) === "bad")) continue;/)) continue;/' src/game/ai/civilians/civilian-plan.ts
  // mutation: sed -i 's/ || opinionOf(state, other, resident, tick) === "bad")) continue;/)) continue;/' src/game/ai/civilians/civilian-plan.ts
  it("when somebody sits down there too, then the two talk, unless one of them has heard something bad of the other", () => {
    const scene = SCENES["sitting out on the stoop in the evening"]!;
    const talk = (hears: (cast: Cast) => void): boolean => {
      const cast = newCast(scene.hour);
      // Two who talk to anybody.
      const everybody = Array.from({ length: cast.state.capacity - cast.state.cast.length }, (_, at) => cast.state.cast.length + at);
      [cast.resident, cast.neighbour] = everybody.sort((a, b) => traitOf(cast.state, b, TRAIT.sociability) - traitOf(cast.state, a, TRAIT.sociability)) as [number, number];
      stageResident(cast.state, cast.neighbour, { place: placeIn(societyMap, scene.place!), home: placeIn(societyMap, "Rowhome A1-2"), tick: cast.tick, nextDecision: cast.tick + 1000, purpose: PURPOSE.stoopSit });
      hears(cast);
      expect(decideScene(scene, cast, 0).purpose, "control: she sits out").toBe(PURPOSE.stoopSit);
      return intAt(cast.state, cast.resident, RESIDENT_INT.companion) === cast.neighbour;
    };
    expect(talk(() => {}), "nothing heard").toBe(true);
    expect(talk(({ state, tick, resident, neighbour }) => putNews(state, NEWS.shoplifted, neighbour, NO_PLACE, tick, resident)), "she has heard of the neighbor").toBe(false);
    expect(talk(({ state, tick, resident, neighbour }) => putNews(state, NEWS.shoplifted, resident, NO_PLACE, tick, neighbour)), "the neighbor has heard of her").toBe(false);
  });
});
