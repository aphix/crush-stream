import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { planInterior } from "../../world/openworld/interior-plan.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PLACE_NAMES } from "../../world/openworld/openworld-programme.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { dayOf } from "./civilian-clock.ts";
import { CRIME_KIND, DECISION_HZ, FLAG, FLAT_CAPACITY, NEED, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { DJ_TITLE, EVENT_CODE } from "./civilian-names.ts";
import { planLeg, sendResidentTo, takeSeat } from "./civilian-plan.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { tickOfHour } from "./civilian-run.test-util.ts";
import type { CityState } from "./civilian-state.ts";
import { longestWalkOutTicks } from "./society-aisle.ts";
import { isAsleep } from "./society-awake.ts";
import { titleAbove } from "./club-dj.ts";
import { playerAt } from "./society-decks.ts";
import { DUTIES } from "./society-duties.ts";
import { openCrime } from "./society-reactions.ts";
import { easelStairTicks } from "./society-roof.ts";
import { staysAway } from "./society-work.ts";
import { keepNight, tendDoors } from "./society-tenants.ts";
import { intAt, placeIn, stageResident } from "./society.test-util.ts";
import { createCityState, findWorkplace, setWork, startingTitle } from "./society.ts";

const map = buildOpenWorldMap(layOutLots());
const ADULT_PLACES = [PLACE_NAMES.club, PLACE_NAMES.cardRoom, PLACE_NAMES.redLamp].map((name) => placeIn(map, name));
const HOME = placeIn(map, "740 Tasker St #2");
const SEED = 4;

function city(people = 60, seed = SEED): CityState {
  return createCityState(seed, map, people);
}

/** The home of `state`'s city whose door is nearest to `place`'s. */
function nearestHomeTo(state: CityState, place: number): number {
  const { homes, placeX, placeZ } = state.index;
  const away = (home: number): number => hypot2(placeX[home]! - placeX[place]!, placeZ[home]! - placeZ[place]!);
  return homes.filter((home) => !state.castHomes.has(home)).reduce((best, home) => (away(home) < away(best) ? home : best));
}

/** The people of a `state` nobody has a story for, set down at `HOME` at `tick`. */
function stageAtHome(state: CityState, count: number, tick: number, age: number): number[] {
  const people = Array.from({ length: count }, (_, at) => state.cast.length + at);
  for (const resident of people) stageResident(state, resident, { place: HOME, tick, age });
  return people;
}

describe("given the club, the card room and the house with the red lamp", () => {
  // mutation: sed -i '/^  if (!admits(state, resident, destination, dayOf(tick, state.startHour))) return false;/d' src/game/ai/civilians/civilian-plan.ts
  it("when somebody sets out for one of them, then nobody under 18 gets a way there and stays where she is, and at 18 she does", () => {
    const state = city();
    const tick = tickOfHour(state, 1, 22);
    for (const place of ADULT_PLACES) {
      for (const age of [4, 11, 15, 17]) {
        const [resident] = stageAtHome(state, 1, tick, age);
        expect(planLeg(state, resident!, tick, place, PURPOSE.nightOut, TICKS_PER_GAME_HOUR), `${age} years old to ${map.places[place]!.name}`).toBe(false);
        expect(intAt(state, resident!, RESIDENT_INT.place), `${age} years old: where she is`).toBe(HOME);
      }
      const [grown] = stageAtHome(state, 1, tick, 18);
      expect(planLeg(state, grown!, tick, place, PURPOSE.nightOut, TICKS_PER_GAME_HOUR), `18 years old to ${map.places[place]!.name}`).toBe(true);
    }
  });

  // mutation: sed -i 's/ || !admits(state, resident, place, day)) continue;/) continue;/' src/game/ai/civilians/society.ts
  it("when they are the only places with work, then somebody of 17 finds none and somebody of 18 finds it there", () => {
    const state = city();
    for (const place of state.index.workplaces) state.headcount[place] = ADULT_PLACES.includes(place) ? 0 : state.index.jobCapacity[place]!;
    const [young] = stageAtHome(state, 1, 0, 17);
    expect(findWorkplace(state, young!, 0, () => 0.5), "at 17").toBe(NO_PLACE);
    stageAtHome(state, 1, 0, 18);
    expect(ADULT_PLACES, "at 18").toContain(findWorkplace(state, young!, 0, () => 0.5));
  });

  // mutation: sed -i 's/ || isForAdults(state.venues.venueOf\[place\]!)//' src/game/ai/civilians/society-duties.ts
  it("when a father alone with a small child goes to one of them by day, then the child does not come along, as she does to a shop", () => {
    const state = city();
    const tick = tickOfHour(state, 1, 12);
    const [father, child] = stageAtHome(state, 2, tick, 35);
    stageResident(state, child!, { place: HOME, tick, age: 3 });
    for (let other = 0; other < state.capacity; other++) if (other !== father && other !== child && intAt(state, other, RESIDENT_INT.home) === HOME) state.ints[other * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] = 0;
    expect(DUTIES.childToTake(state, father!, placeIn(map, PLACE_NAMES.bodega), PURPOSE.coffee, tick), "to the shop").toBe(child);
    for (const place of ADULT_PLACES) expect(DUTIES.childToTake(state, father!, place, PURPOSE.nightOut, tick), `to ${map.places[place]!.name}`).toBe(NO_PLACE);
  });
});

describe("given the flats over the shops of a city of 150", () => {
  // mutation: sed -i 's/turn % HOUSE_EVERY !== 1/turn % HOUSE_EVERY === 1/' src/game/ai/civilians/civilian-map-index.ts
  it("when it begins, then nine in ten of them are lived in, none by more than its bed takes, and there are no more people than asked for", () => {
    for (const seed of [1, 2, 3]) {
      const state = city(150, seed);
      const flats = Array.from(state.index.homes).filter((home) => map.places[home]!.host !== undefined);
      expect(flats.filter((home) => state.occupants[home]! > 0).length / flats.length, `seed ${seed}: share lived in`).toBeGreaterThanOrEqual(0.9);
      expect(Math.max(...flats.map((home) => state.occupants[home]!)), `seed ${seed}: most in one`).toBeLessThanOrEqual(FLAT_CAPACITY);
      expect(state.alive, `seed ${seed}: people`).toBe(150);
    }
  });
});

describe("given the card room at the hour the police may come", () => {
  /** The first night from day 1 on, in a city of its own, on which `players` people at the table are run out of it; how many are wanted then, or -1 when they never are. */
  function raidOn(players: number): number {
    for (let day = 1; day < 40; day++) {
      const state = city();
      const tick = tickOfHour(state, day, 23);
      const people = stageAtHome(state, players, tick, 30);
      for (const resident of people) stageResident(state, resident, { place: ADULT_PLACES[1]!, home: HOME, tick, dwell: 100, nextDecision: tick + 400, purpose: PURPOSE.cards });
      tendDoors(state, tick);
      const wanted = people.filter((resident) => (intAt(state, resident, RESIDENT_INT.flags) & FLAG.wanted) !== 0);
      if (wanted.length === 0) continue;
      for (const resident of wanted) expect(intAt(state, resident, RESIDENT_INT.legPurpose), "he runs").toBe(PURPOSE.flee);
      return wanted.length;
    }
    return -1;
  }

  // mutation: sed -i 's/^const RAID_SHARE = 0.2;/const RAID_SHARE = 0;/' src/game/ai/civilians/society-tenants.ts
  it("when four are at the table, then on some night all four run for it, wanted", () => {
    expect(raidOn(4)).toBe(4);
  });

  // mutation: sed -i 's/^const RAID_LEAST = 3;/const RAID_LEAST = 1;/' src/game/ai/civilians/society-tenants.ts
  it("when only two are, then nobody comes for them on any night", () => {
    expect(raidOn(2)).toBe(-1);
  });

  /** The state after the first raid on four players who are all there is but for `more`, staged by the caller, who gets the players too. */
  function raided(more: (state: CityState, tick: number, next: number, players: number[]) => void): CityState {
    for (let day = 1; day < 40; day++) {
      const state = city();
      const tick = tickOfHour(state, day, 23);
      for (let other = state.cast.length; other < state.capacity; other++) state.ints[other * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] = 0;
      const players = stageAtHome(state, 4, tick, 30);
      for (const player of players) stageResident(state, player, { place: ADULT_PLACES[1]!, home: HOME, tick, dwell: 100, nextDecision: tick + 400, purpose: PURPOSE.cards });
      more(state, tick, state.cast.length + 4, players);
      tendDoors(state, tick);
      if (players.some((player) => intAt(state, player, RESIDENT_INT.legPurpose) === PURPOSE.flee)) return state;
    }
    throw new Error("no raid in forty nights");
  }

  // mutation: sed -i 's/ || ageOf(state, resident, day) < ADULT_AGE) continue;/) continue;/' src/game/ai/civilians/society-tenants.ts
  it("when the nearest at home are a child of three and her mother, then it is the mother who goes out and phones", () => {
    let child = -1;
    const state = raided((staged, tick, next) => {
      child = next;
      const near = nearestHomeTo(staged, ADULT_PLACES[1]!);
      for (const [who, age] of [[child, 3], [child + 1, 33]] as const) stageResident(staged, who, { place: near, tick, age, dwell: 300, nextDecision: tick + 600, purpose: NEED.rest });
    });
    expect([child, child + 1].map((who) => intAt(state, who, RESIDENT_INT.legPurpose) === PURPOSE.report).join(), "the child, her mother at the phone").toBe("false,true");
  });

  // mutation: sed -i 's/    if (intAt(state, resident, RESIDENT_INT.crimeTick) === NEVER_TICK) openCrime(/    openCrime(/' src/game/ai/civilians/society-tenants.ts
  it("when one of the players is wanted for a mugging, then he stays wanted for that, and runs like the others", () => {
    let mugger = -1;
    const state = raided((staged, tick, _next, players) => {
      mugger = players[0]!;
      openCrime(staged, mugger, CRIME_KIND.mugging, HOME, tick - 100);
    });
    expect(intAt(state, mugger, RESIDENT_INT.crimeKind), "what he is wanted for").toBe(CRIME_KIND.mugging);
    expect(intAt(state, mugger, RESIDENT_INT.legPurpose), "he runs").toBe(PURPOSE.flee);
  });
});

describe("given somebody at a door of the night", () => {
  /** `purpose` at `place` is over at 23h for one person, `count` times on different nights; what `read` says of each after. */
  function endStays(place: number, purpose: number, count: number, read: (state: CityState, resident: number, inside: boolean) => number): number[] {
    const state = city();
    const [resident] = stageAtHome(state, 1, 0, 30);
    return Array.from({ length: count }, (_, night) => {
      const tick = tickOfHour(state, 1, 23) + night * TICKS_PER_GAME_DAY;
      stageResident(state, resident!, { place, home: HOME, tick, dwell: 20, purpose });
      state.ints[resident! * RESIDENT_INT_STRIDE + RESIDENT_INT.purse] = 0;
      return read(state, resident!, keepNight(state, resident!, tick));
    });
  }

  // mutation: sed -i 's/^const REFUSED = 0.08;/const REFUSED = 1;/' src/game/ai/civilians/society-tenants.ts
  it("when she has queued at the club, then nearly always she goes in to dance, and else she is turned away", () => {
    const got = endStays(ADULT_PLACES[0]!, PURPOSE.clubQueue, 60, (state, resident, inside) => {
      if (inside) expect(intAt(state, resident, RESIDENT_INT.legPurpose), "what she does inside").toBe(PURPOSE.clubNight);
      else expect(intAt(state, resident, RESIDENT_INT.moodEvent), "turned away").toBe(EVENT_CODE.turnedAway);
      return inside ? 1 : 0;
    });
    const let_in = got.reduce((sum, one) => sum + one, 0);
    expect(let_in, "let in of 60").toBeGreaterThan(45);
    expect(let_in, "let in of 60").toBeLessThan(60);
  });

  // mutation: sed -i 's/Math.max(-CARD_DEBT_MOST, purse - stake)/purse/' src/game/ai/civilians/society-tenants.ts
  it("when he gets up from the card table, then he has won or lost, and loses the more often", () => {
    const got = endStays(ADULT_PLACES[1]!, PURPOSE.cards, 200, (state, resident) => intAt(state, resident, RESIDENT_INT.purse));
    expect(got.every((purse) => purse !== 0), "never neither").toBe(true);
    const wins = got.filter((purse) => purse > 0).length;
    expect(wins, "won of 200").toBeGreaterThan(50);
    expect(wins, "won of 200").toBeLessThan(100);
  });
});

describe("given one who works at the club and one who works at a shop, both at home at rest", () => {
  // mutation: sed -i 's/^const NIGHT_SHIFT_HOURS = 7;/const NIGHT_SHIFT_HOURS = 0;/' src/game/ai/civilians/society-awake.ts
  it("when it is one at night and when it is ten in the morning, then the shop's sleeps the night and the club's the morning", () => {
    const state = city();
    const asleepAt = (work: number, hour: number): boolean => {
      const tick = tickOfHour(state, 1, hour);
      const [resident] = stageAtHome(state, 1, tick, 30);
      stageResident(state, resident!, { place: HOME, tick, work, purpose: NEED.rest });
      return isAsleep(state, resident!, tick);
    };
    const shop = placeIn(map, PLACE_NAMES.bodega);
    expect([asleepAt(shop, 1), asleepAt(shop, 10)], "the shop's").toEqual([true, false]);
    expect([asleepAt(ADULT_PLACES[0]!, 1), asleepAt(ADULT_PLACES[0]!, 10)], "the club's").toEqual([false, true]);
  });
});

describe("given a night at the club: three of its staff in, and twenty let in from the queue", () => {
  const FLOOR = -4;
  const state = city();
  const club = ADULT_PLACES[0]!;
  const tick = tickOfHour(state, 1, 23);
  const people = stageAtHome(state, 23, tick, 30);
  const staff = people.slice(0, 3);
  for (const resident of staff) {
    stageResident(state, resident, { place: club, home: HOME, work: club, tick, dwell: 100, nextDecision: tick + 400, purpose: NEED.work });
    takeSeat(state, resident, club, NEED.work);
  }
  const guests = people.slice(3).filter((resident) => {
    stageResident(state, resident, { place: club, home: HOME, tick, dwell: 20, purpose: PURPOSE.clubQueue });
    return keepNight(state, resident, tick);
  });
  const at = (resident: number, seconds: number): ActivityReading => {
    const reading = new ActivityReading();
    readActivity(state, resident, tick / DECISION_HZ + seconds, reading);
    return reading;
  };

  // mutation: sed -i 's/^    standOnOwnFloor(state, place, out);/    void place;/' src/game/ai/civilians/society-activity.ts
  it("when a guest is followed in, then she goes down the stair without a jump from the street to the club's floor", () => {
    expect(guests.length, "let in").toBeGreaterThan(10);
    let before = at(guests[0]!, 0.05);
    expect(before.feetY, "at the street door").toBeGreaterThan(-0.05);
    for (let seconds = 0.1; seconds < 12; seconds += 0.05) {
      const now = at(guests[0]!, seconds);
      expect(now.placed, `${seconds.toFixed(2)} s in: drawn`).toBe(true);
      expect(now.feetY <= before.feetY + 1e-6 && before.feetY - now.feetY < 0.12, `${seconds.toFixed(2)} s in: from ${before.feetY.toFixed(2)} to ${now.feetY.toFixed(2)}`).toBe(true);
      before = now;
    }
    expect(before.feetY, "in the club").toBeCloseTo(FLOOR, 3);
  });

  // mutation: sed -i 's/^const DANCERS = 0.75;/const DANCERS = 0;/' src/game/ai/civilians/society-tenants.ts
  it("when they have been in for half a minute, then most dance, the rest sit or are on their way, and all are on the club's floor", () => {
    const seen = guests.map((resident) => at(resident, 30));
    expect(seen.every((reading) => reading.placed && Math.abs(reading.feetY - FLOOR) < 1e-3), "all in the room").toBe(true);
    const dancing = seen.filter((reading) => reading.code === ACTIVITY.dance).length;
    expect(dancing, `dancing of ${seen.length}`).toBeGreaterThan(seen.length / 2);
    expect(seen.some((reading) => reading.code === ACTIVITY.sit), "somebody sits").toBe(true);
  });

  // mutation: sed -i 's/^  const atPost = clerk .*/  const atPost = false;/' src/game/ai/civilians/society-seats.ts
  it("when its staff are looked at, then one stands at the decks facing the floor, and two behind the bar", () => {
    const { posts, counter } = map.places[club]!;
    const [player, ...bartenders] = staff.map((resident) => at(resident, 30));
    expect(hypot2(player!.x - posts![0]!, player!.z - posts![1]!), "from the decks' post").toBeLessThan(0.01);
    expect(player!.yaw, "the way the decks face").toBeCloseTo(posts![2]!, 5);
    expect(player!.code, "what he does").toBe(ACTIVITY.mix);
    for (const reading of bartenders) expect(reading.code, "what the others do").not.toBe(ACTIVITY.mix);
    for (const reading of bartenders) expect(reading.yaw, "facing over the bar").toBeCloseTo(counter![6]!, 5);
  });
});

describe("given the people who work at the club", () => {
  const club = ADULT_PLACES[0]!;
  const comeIn = (state: CityState, dj: number, tick: number, until: number): void => {
    stageResident(state, dj, { place: club, home: HOME, work: club, tick, nextDecision: until, purpose: NEED.work });
    state.ints[dj * RESIDENT_INT_STRIDE + RESIDENT_INT.jobTitle] = DJ_TITLE;
    takeSeat(state, dj, club, NEED.work);
  };
  /** Three of its staff at 21h on a day the third of them, the DJ, turns up; `flags` on him. The first two are in. */
  function openingNight(flags = 0) {
    const state = city();
    const people = stageAtHome(state, 3, 0, 30);
    const dj = people[2]!;
    let day = 1;
    while (staysAway(state, dj, tickOfHour(state, day, 21))) day++;
    const tick = tickOfHour(state, day, 21);
    for (const resident of people) stageResident(state, resident, { place: resident === dj ? HOME : club, home: HOME, work: club, tick, nextDecision: tick + 400, purpose: NEED.work, flags: resident === dj ? flags : 0 });
    state.ints[dj * RESIDENT_INT_STRIDE + RESIDENT_INT.jobTitle] = DJ_TITLE;
    for (const resident of people.slice(0, 2)) takeSeat(state, resident, club, NEED.work);
    const player = (after = 0): number => playerAt(state, club, (tick + after) / DECISION_HZ);
    return { state, people, dj, tick, player };
  }

  it("when the DJ is the last of them to come in, then the decks are kept for him, and he plays", () => {
    const { state, dj, tick, player } = openingNight();
    expect(player(), "before he is in").toBe(NO_PLACE);
    comeIn(state, dj, tick, tick + 400);
    expect(player(), "once he is in").toBe(dj);
  });

  it("when the DJ is in hospital, then the first of the others plays", () => {
    const { people, player } = openingNight(FLAG.hurt);
    expect(player()).toBe(people[0]);
  });

  it("when half an hour has gone by without the DJ, then one of the others plays, and only then does one keep the door; when the DJ comes after all, then he takes over", () => {
    const { state, people, dj, tick, player } = openingNight();
    const round = 10 * TICKS_PER_GAME_MINUTE;
    const atDoor = (): number => people.filter((resident) => intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.keepDoor).length;
    for (let after = 0; after < 3 * round; after += round) tendDoors(state, tick + after);
    expect(player(3 * round - 1), "who plays in the first half hour").toBe(NO_PLACE);
    expect(atDoor(), "at the door in the first half hour").toBe(0);
    tendDoors(state, tick + 3 * round);
    const standIn = player(3 * round);
    expect(people.slice(0, 2), "who plays then").toContain(standIn);
    expect(intAt(state, standIn, RESIDENT_INT.nextDecisionTick), "until when").toBe(tick + 400);
    tendDoors(state, tick + 5 * round);
    expect(player(5 * round), "who plays later").toBe(standIn);
    expect(atDoor(), "at the door later").toBe(1);
    comeIn(state, dj, tick + 5 * round + 1, tick + 400);
    tendDoors(state, tick + 6 * round);
    expect(player(6 * round), "once the DJ is in").toBe(dj);
    expect(intAt(state, standIn, RESIDENT_INT.place), "where the other is").toBe(club);
  });

  it("when a dozen are taken on, and each is promoted as far as it goes, then one of them is the DJ, from first to last", () => {
    const state = city();
    const people = stageAtHome(state, 12, 0, 30);
    for (const [at, resident] of people.entries()) setWork(state, resident, club, startingTitle(state, club, () => at / people.length));
    // The city's first people may have one among them already.
    const staff = Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => intAt(state, resident, RESIDENT_INT.work) === club);
    const djs = (): string => staff.filter((resident) => intAt(state, resident, RESIDENT_INT.jobTitle) === DJ_TITLE).join();
    const dj = djs();
    expect(dj, "one DJ").toMatch(/^\d+$/);
    for (let round = 0; round < 5; round++) {
      for (const resident of staff) setWork(state, resident, club, titleAbove(state, club, intAt(state, resident, RESIDENT_INT.jobTitle)));
      expect(djs(), `after ${round + 1} promotions`).toBe(dj);
    }
  });
});

describe("given an evening in the parlor behind the red lamp door: three of its staff in, and ten guests", () => {
  const state = city();
  const parlor = ADULT_PLACES[2]!;
  const tick = tickOfHour(state, 1, 21);
  const people = stageAtHome(state, 13, tick, 30);
  const [staff, guests] = [people.slice(0, 3), people.slice(3)];
  for (const [group, work, purpose] of [[staff, parlor, NEED.work], [guests, NO_PLACE, PURPOSE.redLamp]] as const) {
    for (const resident of group) {
      stageResident(state, resident, { place: parlor, home: HOME, work, tick, age: 30, nextDecision: tick + 400, purpose });
      takeSeat(state, resident, parlor, purpose);
    }
  }
  const at = (resident: number): ActivityReading => {
    const reading = new ActivityReading();
    readActivity(state, resident, tick / DECISION_HZ + 60, reading);
    return reading;
  };

  // mutation: sed -i 's/^  return purpose === PURPOSE.clubNight || purpose === PURPOSE.redLamp;/  return purpose === PURPOSE.clubNight;/' src/game/ai/civilians/society-act-reader.ts
  it("when they have been in for a minute, then all sit up in the room, and whoever has somebody beside her on a sofa is talking to them", () => {
    const seen = guests.map(at);
    for (const reading of seen) {
      expect(reading.code, "what she does").toBe(ACTIVITY.sit);
      expect(reading.feetY, "on the parlor's floor").toBeCloseTo(planInterior(map.places[parlor]!).floors[1]!, 3);
    }
    const talking = seen.filter((reading) => reading.partner >= 0);
    expect(talking.length, "talking").toBeGreaterThanOrEqual(4);
    for (const reading of talking) {
      const partner = at(reading.partner);
      expect(hypot2(partner.x - reading.x, partner.z - reading.z), "from the one she talks to").toBeLessThan(1.2);
    }
  });

  // mutation: sed -i 's/^  reception: { ...BARE, ...size(1.6, 0.6, 1.1), post: 0.42 },/  reception: { ...BARE, ...size(1.6, 0.6, 1.1) },/' src/game/world/openworld/interior-kinds.ts
  it("when its staff are looked at, then one stands at the reception desk facing the stair, and two behind the bar", () => {
    const { posts, counter } = map.places[parlor]!;
    const [host, ...bartenders] = staff.map(at);
    expect(hypot2(host!.x - posts![0]!, host!.z - posts![1]!), "from the desk's post").toBeLessThan(0.01);
    expect(host!.yaw, "the way the desk faces").toBeCloseTo(posts![2]!, 5);
    for (const reading of bartenders) expect(reading.yaw, "facing over the bar").toBeCloseTo(counter![6]!, 5);
  });
});

describe("given the artists of Top Light Studio", () => {
  const studio = placeIn(map, PLACE_NAMES.studio);

  // mutation: sed -i 's/^  if (home === NO_PLACE || state.map.places\[home\]!.studio !== true) return false;/  if (home === NO_PLACE) return false;/' src/game/ai/civilians/society.ts
  it("when cities of 300 begin, then the studio has staff, and each of them lives in a house with a studio of its own, one to a house", () => {
    for (const seed of [0x575c1d, 3, 6]) {
      const state = createCityState(seed, map, 300);
      const homes = Array.from({ length: state.capacity }, (_, resident) => resident)
        .filter((resident) => intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.work) === studio)
        .map((resident) => intAt(state, resident, RESIDENT_INT.home));
      expect(homes.length, `seed ${seed}: artists`).toBeGreaterThan(0);
      expect(new Set(homes).size, `seed ${seed}: one to a house`).toBe(homes.length);
      for (const home of homes) expect(map.places[home]!.studio, `seed ${seed}: ${map.places[home]!.name}`).toBe(true);
    }
  });

  // mutation: sed -i 's/^    readAtEasel(state, resident, place, out);/    void place;/' src/game/ai/civilians/society-activity.ts
  it("when an artist is up and in at home by day, then she paints at her easel on the top floor, and a housemate with another job is not drawn", () => {
    const state = city();
    const tick = tickOfHour(state, 1, 15);
    const home = map.places.findIndex((place) => place.studio === true);
    const [artist, housemate] = stageAtHome(state, 2, tick, 30);
    for (const [resident, work] of [[artist!, studio], [housemate!, placeIn(map, PLACE_NAMES.bodega)]] as const) stageResident(state, resident, { place: home, home, work, tick, age: 30, nextDecision: tick + 400, purpose: NEED.rest });
    const at = (resident: number): ActivityReading => {
      const reading = new ActivityReading();
      readActivity(state, resident, tick / DECISION_HZ + 30, reading);
      return reading;
    };
    const painting = at(artist!);
    const { posts } = map.places[home]!;
    const { floors } = planInterior(map.places[home]!);
    expect(painting.code, "what she does").toBe(ACTIVITY.paint);
    expect(hypot2(painting.x - posts![0]!, painting.z - posts![1]!), "from the easel's spot").toBeLessThan(0.01);
    expect(painting.feetY, "on the top floor").toBeCloseTo(floors[floors.length - 1]!, 3);
    expect(at(housemate!).placed, "the housemate").toBe(false);
  });

  // mutation: sed -i 's/^  if (leftSpot === LEFT_EASEL) return easelStairTicks(state, place);/  if (leftSpot === LEFT_EASEL) return 0;/' src/game/ai/civilians/society-aisle.ts
  it("when an artist comes home and later goes out again, then nobody sees her at the easel until she has had time to climb to it, and she is at the street door only once she has had time to come down", () => {
    const state = city();
    const tick = tickOfHour(state, 1, 15);
    const home = map.places.findIndex((place) => place.studio === true);
    const [artist] = stageAtHome(state, 1, tick, 30);
    stageResident(state, artist!, { place: home, home, work: studio, tick, age: 30, nextDecision: tick + 400, purpose: NEED.rest });
    const stairs = easelStairTicks(state, home);
    expect(stairs, "control: ticks of stairs").toBeGreaterThan(5);
    const paintsAt = (at: number): boolean => {
      const reading = new ActivityReading();
      readActivity(state, artist!, at / DECISION_HZ, reading);
      return reading.placed && reading.code === ACTIVITY.paint;
    };
    expect(paintsAt(tick + stairs - 1), "still on the stairs").toBe(false);
    expect(paintsAt(tick + stairs + 1), "at the easel").toBe(true);
    const leaves = tick + 100;
    expect(sendResidentTo(state, artist!, leaves, placeIn(map, PLACE_NAMES.bodega), NEED.errand, 40), "control: she sets out").toBe(true);
    expect(intAt(state, artist!, RESIDENT_INT.departTick) - leaves, "ticks to the street door").toBe(stairs);
    expect(paintsAt(leaves + 1), "on her way down").toBe(false);
  });
});

describe("given the club open with its staff in", () => {
  // mutation: sed -i 's/^  if (inside === -1) return;/  return;/' src/game/ai/civilians/society-tenants.ts
  it("when its door is seen to, then one of them keeps it and the others stay inside", () => {
    const state = city();
    const tick = tickOfHour(state, 1, 22);
    const club = ADULT_PLACES[0]!;
    const staff = stageAtHome(state, 3, tick, 30);
    for (const resident of staff) stageResident(state, resident, { place: club, home: HOME, work: club, tick, dwell: 60, nextDecision: tick + 600, purpose: 2 });
    tendDoors(state, tick);
    tendDoors(state, tick + 20);
    expect(staff.filter((resident) => intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.keepDoor).length, "at the door").toBe(1);
    expect(dayOf(tick, state.startHour), "control: the day").toBe(1);
  });

  // mutation: sed -i 's/^    if (inside === -1 || intAt(state, resident, RESIDENT_INT.seat) > intAt(state, inside, RESIDENT_INT.seat)) inside = resident;/    if (inside === -1) inside = resident;/' src/game/ai/civilians/society-tenants.ts
  it("when they have only just come in, then none is sent out again; once they are at their spots, then the DJ stays at the decks, another goes to the door, and his shift ends when it would have", () => {
    const state = city();
    const tick = tickOfHour(state, 1, 22);
    const club = ADULT_PLACES[0]!;
    const until = tick + 600;
    const staff = stageAtHome(state, 3, tick, 30);
    for (const resident of staff) {
      stageResident(state, resident, { place: club, home: HOME, work: club, tick, nextDecision: until, purpose: NEED.work });
      takeSeat(state, resident, club, NEED.work);
    }
    const keepers = (): number[] => staff.filter((resident) => intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.keepDoor);
    tendDoors(state, tick);
    expect(keepers().length, "sent out as they come in").toBe(0);
    const spots = staff.map((resident) => intAt(state, resident, RESIDENT_INT.seat));
    const dj = staff[spots.indexOf(Math.min(...spots))]!;
    // The doors are seen to every ten game minutes.
    const round = 10 * TICKS_PER_GAME_MINUTE;
    tendDoors(state, tick + Math.ceil(longestWalkOutTicks(state, dj, club) / round) * round);
    expect(keepers().length, "at the door").toBe(1);
    expect(keepers()[0], "who keeps it: not the DJ").not.toBe(dj);
    expect(intAt(state, keepers()[0]!, RESIDENT_INT.nextDecisionTick), "his shift's end").toBe(until);
  });
});
