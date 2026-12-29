import { beforeAll, describe, expect, it } from "vitest";
import { GROUP } from "./society-groups.ts";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import { MAX_SEATS, SEAT_DRIVER } from "../../vehicle/car-seats.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { ADULT_AGE, ALONE_AGE } from "./civilian-ages.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { dayOf } from "./civilian-clock.ts";
import { DECISION_HZ, EVENT_KIND, FLAG, MAX_PATH_NODES, NEED, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { queueEvents } from "./civilian-events.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { applyAnswer } from "./civilian-wire.ts";
import { createCityState } from "./society.ts";
import { CarsAboard } from "./society-aboard.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { carSeatOf, seatsOf, usesFarDoor } from "./society-cars.ts";
import { offerLift } from "./society-lifts.ts";
import { sendResidentTo } from "./civilian-plan.ts";
import { offerSeats } from "./society-share.ts";
import { travelTogether } from "./society-rides.ts";
import { intAt, placeIn, stageResident, withoutOtherCars } from "./society.test-util.ts";

const map = buildOpenWorldMap(layOutLots());
const SCHOOL = placeIn(map, PLACE_NAMES.school);
const BAR = placeIn(map, "Kelly's Tap Room");
const PEOPLE = 150;
/** A home some 350 m from the school's door, and one next to it. */
const HOME = placeIn(map, "938 Morris St");
const NEXT_DOOR = placeIn(map, "936 Morris St");
/** The driver waits this long (s) at most for who comes along (`DRIVER_WAITS`), and as long again while two take turns at a door. */
const LONGEST_WAIT = 17;

/** A walker this many ticks from the door is on her way for good. */
const UNDER_WAY_TICKS = 4;

type Leg = { resident: number; home: number; from: number; to: number; depart: number; atCar: number; owner: number; seat: number; leaves: number; parks: number; age: number; drunk: number };

/** Every leg of a person's in `days` days of a city of `seed`, one by car as it stands when the car leaves, one on foot once she is under way: until then a housemate may still take her along. */
function legsOf(seed: number, days: number): Leg[] {
  const state = createCityState(seed, map, PEOPLE);
  const legs: Leg[] = [];
  for (let tick = 0; tick < days * TICKS_PER_GAME_DAY; tick++) {
    computeTick(state, tick);
    for (let resident = state.cast.length; resident < state.capacity; resident++) {
      if (intAt(state, resident, RESIDENT_INT.alive) === 0 || intAt(state, resident, RESIDENT_INT.pathCount) === 0 || intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) continue;
      const byCar = intAt(state, resident, RESIDENT_INT.carOwner) !== NO_PLACE;
      if (tick !== (byCar ? intAt(state, resident, RESIDENT_INT.driveLeaveTick) : intAt(state, resident, RESIDENT_INT.departTick) + UNDER_WAY_TICKS)) continue;
      legs.push(legNow(state, resident, tick));
    }
  }
  return legs;
}

function legNow(state: CityState, resident: number, tick: number): Leg {
  const owner = intAt(state, resident, RESIDENT_INT.carOwner);
  const depart = intAt(state, resident, RESIDENT_INT.departTick);
  const metres = owner === NO_PLACE ? 0 : state.pathDistance[resident * MAX_PATH_NODES + intAt(state, resident, RESIDENT_INT.driveFirst)]!;
  const floats = resident * RESIDENT_FLOAT_STRIDE;
  return {
    resident,
    home: intAt(state, resident, RESIDENT_INT.home),
    from: intAt(state, resident, RESIDENT_INT.fromPlace),
    to: intAt(state, resident, RESIDENT_INT.place),
    depart,
    atCar: depart + (metres / state.floats[floats + RESIDENT_FLOAT.speed]!) * DECISION_HZ,
    owner,
    seat: carSeatOf(state, resident),
    leaves: intAt(state, resident, RESIDENT_INT.driveLeaveTick),
    parks: intAt(state, resident, RESIDENT_INT.driveParkTick),
    age: ageOf(state, resident, dayOf(tick, state.startHour)),
    drunk: state.floats[floats + RESIDENT_FLOAT.drunk]!,
  };
}

describe("given two cities living four days", () => {
  let legs: Leg[][] = [];
  /** The people of each trip by car, all the trips of both cities. */
  let trips: Leg[][] = [];

  beforeAll(() => {
    legs = [legsOf(1, 4), legsOf(2, 4)];
    trips = legs.flatMap((city) => {
      const byCar = new Map<string, Leg[]>();
      for (const leg of city) if (leg.owner !== NO_PLACE) byCar.set(`${leg.owner}/${leg.leaves}`, [...(byCar.get(`${leg.owner}/${leg.leaves}`) ?? []), leg]);
      return [...byCar.values()];
    });
  });

  // mutation: sed -i 's/^    if (!canCome(state, other, driver, tick) || !wishes(state, other, driver, tick)) continue;/    continue;/' src/game/ai/civilians/society-share.ts
  it("when their trips by car are counted, then more than a third have somebody in it beside the driver, and some of those are of another household", () => {
    const shared = trips.filter((trip) => trip.length > 1);
    expect(trips.length, "trips").toBeGreaterThan(60);
    // 42 and 49 in a hundred with those who are asked along, 27 and 31 without.
    expect(shared.length / trips.length, "share with a rider").toBeGreaterThan(0.35);
    expect(shared.filter((trip) => trip.some(({ home }) => home !== trip[0]!.home)).length, "trips of two households").toBeGreaterThan(0);
  });

  // mutation: sed -i 's/ ageOf(state, resident, dayOf(tick, state.startHour)) >= ADULT_AGE \&\& drunkOf(state, resident, tick) < SOBER_ENOUGH;/ true;/' src/game/ai/civilians/society-cars.ts
  it("when each trip's people are read, then one grown-up sober drives, each of the rest has a seat of her own in that car, and no child under ten sits in front", () => {
    for (const trip of trips) {
      const seats = trip.map(({ seat }) => seat);
      const what = `car of ${trip[0]!.owner} leaving at ${trip[0]!.leaves}: seats ${seats.join(" ")}`;
      expect(seats.filter((seat) => seat === SEAT_DRIVER), what).toHaveLength(1);
      expect(new Set(seats).size, what).toBe(seats.length);
      expect(Math.max(...seats), what).toBeLessThan(seatsOf(trip[0]!.owner));
      const driver = trip.find(({ seat }) => seat === SEAT_DRIVER)!;
      expect(driver.age, `${what}: the driver's age`).toBeGreaterThanOrEqual(ADULT_AGE);
      expect(driver.drunk, `${what}: how drunk the driver is`).toBeLessThan(0.25);
      for (const { age, seat } of trip) if (age < ALONE_AGE) expect(seat, `${what}: a child of ${age}`).toBeGreaterThan(1);
    }
  });

  // mutation: sed -i 's/^const DRIVER_WAITS = 24;/const DRIVER_WAITS = 2400;/' src/game/ai/civilians/society-share.ts
  it("when each trip's people get to the car, then all are there before it leaves, nobody waits longer than the driver's patience, and all get out at once", () => {
    for (const trip of trips) for (const leg of trip) {
      const waits = (leg.leaves - leg.atCar) / DECISION_HZ;
      expect(waits, `resident ${leg.resident}, seat ${leg.seat}: seconds at the car`).toBeGreaterThan(0);
      expect(waits, `resident ${leg.resident}, seat ${leg.seat}: seconds at the car`).toBeLessThan(LONGEST_WAIT);
      expect(leg.parks, `resident ${leg.resident}: the tick it is parked`).toBe(trip[0]!.parks);
    }
  });

  // mutation: sed -i '/^      shareTheWay(state, resident, tick);/d' src/game/ai/civilians/civilian-tick.ts
  it("when somebody drives off alone, then nobody of the household sets out on foot at that moment from the same door to the same place", () => {
    const beside = legs.flatMap((city) => city.filter(({ owner, seat }) => owner !== NO_PLACE && seat === SEAT_DRIVER).flatMap((driver) => {
      const aboard = city.filter((leg) => leg.owner === driver.owner && leg.leaves === driver.leaves).length;
      return aboard > 1 ? [] : city.filter((leg) => leg.owner === NO_PLACE && leg.home === driver.home && leg.from === driver.from && leg.to === driver.to && Math.abs(leg.depart - driver.depart) <= 1);
    }));
    expect(beside.map(({ resident, depart }) => `resident ${resident} at tick ${depart}`)).toEqual([]);
  });
});

/** A resident whose car has a rear bench. */
function benchOwner(state: CityState): number {
  let owner = state.cast.length;
  while (seatsOf(owner) < MAX_SEATS) owner++;
  return owner;
}

/** A city at `hour` with everybody but `stays` people sent to stay in next door for two days; the people it is about are numbered from the owner of a car with a rear bench. */
function quietCity(hour: number): { state: CityState; tick: number; owner: number } {
  const state = createCityState(3, map, PEOPLE);
  const tick = (24 + hour - state.startHour) * TICKS_PER_GAME_HOUR;
  while (state.nextTick < tick) computeTick(state, state.nextTick);
  for (let other = state.cast.length; other < state.capacity; other++) if (intAt(state, other, RESIDENT_INT.alive) === 1) stageResident(state, other, { place: NEXT_DOOR, tick, nextDecision: tick + 2 * TICKS_PER_GAME_DAY });
  // Who was out with friends that day is out with nobody now.
  for (let other = 0; other < state.capacity; other++) state.ints[other * RESIDENT_INT_STRIDE + RESIDENT_INT.groupKind] = GROUP.none;
  return { state, tick, owner: benchOwner(state) };
}

function runTo(state: CityState, tick: number, look: (now: number) => void = () => {}): void {
  while (state.nextTick < tick) {
    const now = state.nextTick;
    computeTick(state, now);
    look(now);
  }
}

describe("given a mother with a car at home on a school day, a boy of thirteen and two girls of seven and eight, who all go to one school", () => {
  function morning() {
    const { state, tick, owner } = quietCity(2);
    const [mother, boy, girl, sister] = [owner, owner + 1, owner + 2, owner + 3];
    stageResident(state, mother!, { place: HOME, tick, age: 38, flags: FLAG.hasCar, carPlace: HOME, nextDecision: tick + TICKS_PER_GAME_HOUR });
    withoutOtherCars(state, HOME, [mother!]);
    for (const [child, age] of [[boy!, 13], [girl!, 7], [sister!, 8]] as const) stageResident(state, child, { place: HOME, tick, age, nextDecision: tick + 1 });
    return { state, tick, mother: mother!, children: [boy!, girl!, sister!] };
  }

  // mutation: sed -i 's/^  company.turns = trip.byCar \&\& gatherSiblings(state, child, trip.from, tick);/  company.turns = false; siblings.fill(NO_PLACE);/' src/game/ai/civilians/society-duties.ts
  it("when it is time for school, then she drives all three there in one car, the small ones behind, and they are in by a quarter past nine, when a pupil on foot is", () => {
    const { state, tick, mother, children } = morning();
    const inCar = new Map<number, string>();
    runTo(state, tick + 7.25 * TICKS_PER_GAME_HOUR, () => {
      for (const child of children) if (intAt(state, child, RESIDENT_INT.carOwner) === mother) inCar.set(child, `seat ${carSeatOf(state, child)} at ${intAt(state, child, RESIDENT_INT.driveLeaveTick)}`);
    });
    expect(children.map((child) => inCar.get(child)?.slice(0, 6)), "the boy's seat, the girls'").toEqual(["seat 1", "seat 3", "seat 2"]);
    expect(new Set([...inCar.values()].map((text) => text.slice(6))).size, "trips").toBe(1);
    for (const child of children) {
      expect(intAt(state, child, RESIDENT_INT.place), `child ${child}'s place at a quarter past nine`).toBe(SCHOOL);
      expect(intAt(state, child, RESIDENT_INT.arriveTick), `child ${child} is there`).toBeLessThanOrEqual(state.nextTick);
    }
  });

  // mutation: sed -i '/^  takeSeat(state, child, ints\[base + RESIDENT_INT.place\]!, purpose);/{n;d}' src/game/ai/civilians/society-duties.ts
  it("when a guest's city only hears the host's answers, then all three have the same way to school there at every moment of the morning", () => {
    const { state, tick, mother, children } = morning();
    const guest = morning().state;
    const apart = new Set<string>();
    let rides = 0;
    while (state.nextTick < tick + 7.25 * TICKS_PER_GAME_HOUR) {
      applyAnswer(guest, computeTick(state, state.nextTick));
      for (const child of children) {
        const row = child * RESIDENT_INT_STRIDE;
        if (intAt(state, child, RESIDENT_INT.carOwner) === mother) rides++;
        if (firstMismatch(guest.ints.subarray(row, row + RESIDENT_INT_STRIDE), state.ints.subarray(row, row + RESIDENT_INT_STRIDE)) !== undefined) apart.add(`child of ${ageOf(state, child, dayOf(tick, state.startHour))}`);
      }
    }
    expect(rides, "control: moments a child was driven").toBeGreaterThan(0);
    expect([...apart], "children whose row a guest had otherwise").toEqual([]);
  });

  // mutation: sed -i 's/!hasTimeBeforeShift(state, minder, leaves + saved, SCHOOL_RUN_HOURS)/false/' src/game/ai/civilians/society-school.ts
  it("when she has a shift too soon after to drive them, then nobody waits for a car that does not come: they are at school on time on foot", () => {
    const { state, tick, mother, children } = morning();
    state.ints[mother * RESIDENT_INT_STRIDE + RESIDENT_INT.work] = placeIn(map, "Bodega Supreme");
    state.ints[mother * RESIDENT_INT_STRIDE + RESIDENT_INT.shiftStart] = 9;
    runTo(state, tick + 7.25 * TICKS_PER_GAME_HOUR);
    for (const child of children) {
      expect(intAt(state, child, RESIDENT_INT.place), `where child ${child} goes`).toBe(SCHOOL);
      expect(intAt(state, child, RESIDENT_INT.arriveTick), `child ${child} is there at a quarter past nine`).toBeLessThanOrEqual(state.nextTick);
    }
  });
});

/** Four grown-ups of one household at home at ten, one with a car, the eldest first in the party; they set out for the school's door together. */
function outing(count: number): { state: CityState; tick: number; party: Int32Array } {
  const { state, tick, owner } = quietCity(10);
  const party = Int32Array.from({ length: 6 }, (_, at) => owner + at);
  for (let at = 0; at < count; at++) stageResident(state, party[at]!, { place: HOME, tick, age: 30 + at, nextDecision: tick, flags: at === 0 ? FLAG.hasCar : 0, carPlace: at === 0 ? HOME : NO_PLACE });
  withoutOtherCars(state, HOME, [owner]);
  state.nextTick = tick;
  return { state, tick, party };
}

/** How often the way through the streets is looked up while `count` of them set out. */
function lookedUp(count: number): number {
  const { state, tick, party } = outing(count);
  let times = 0;
  const find = state.finder.find.bind(state.finder);
  state.finder.find = (...asked: Parameters<typeof find>) => {
    times++;
    return find(...asked);
  };
  travelTogether(state, party, count, tick, SCHOOL, () => ({ purpose: NEED.social, dwell: 60 }));
  return times;
}

describe("given four of one household who go out together by the car of one of them", () => {
  // mutation: sed -i 's/^  const rides = company !== null \&\& company.lead >= 0 \&\& .*/  const rides = false;/' src/game/ai/civilians/civilian-plan.ts
  it("when two and when four set out, then as many ways through the streets are looked up: a rider costs the brain none, and one decision, as a walker does", () => {
    expect(lookedUp(4), "ways looked up for four").toBe(lookedUp(2));
    const { state, tick, party } = outing(4);
    travelTogether(state, party, 4, tick, SCHOOL, () => ({ purpose: NEED.social, dwell: 60 }));
    for (let at = 0; at < 4; at++) expect(intAt(state, party[at]!, RESIDENT_INT.decisionCount), `decisions of the ${at + 1}. of them`).toBe(1);
  });

  // mutation: sed -i 's/^  return intAt(state, resident, RESIDENT_INT.driveLeaveTick) - (behind ? .*/  return intAt(state, resident, RESIDENT_INT.driveLeaveTick);/' src/game/ai/civilians/society-cars.ts
  it("when they get in, then no two are at one door of it at once, each is drawn in a seat from when she has sat down, and all four sit in it as it leaves", () => {
    const { state, tick, party } = outing(4);
    travelTogether(state, party, 4, tick, SCHOOL, () => ({ purpose: NEED.social, dwell: 60 }));
    const leaves = intAt(state, party[0]!, RESIDENT_INT.driveLeaveTick);
    const aboard = new CarsAboard(state);
    const reading = new ActivityReading();
    let climbing = 0;
    for (let at = (leaves - 16) / DECISION_HZ; at < leaves / DECISION_HZ; at += 0.1) {
      const doors = [0, 0];
      for (let who = 0; who < 4; who++) {
        readActivity(state, party[who]!, at, reading);
        if (reading.code === ACTIVITY.carIn) doors[usesFarDoor(state, party[who]!) ? 1 : 0]!++;
      }
      climbing += doors[0]! + doors[1]!;
      expect(Math.max(...doors), `people getting in at one door ${(leaves / DECISION_HZ - at).toFixed(1)} s before it leaves`).toBeLessThanOrEqual(1);
    }
    expect(climbing, "times one was seen getting in").toBeGreaterThan(0);
    aboard.read(leaves);
    expect([0, 1, 2, 3].map((seat) => aboard.at(party[0]!, seat)).sort().join(), "who sits in it as it leaves").toBe([...party.subarray(0, 4)].sort().join());
  });

  // mutation: sed -i '/^    if (ints\[riderBase + RESIDENT_INT.carOwner\] === owner \&\& .*walkInstead(state, rider, node, tick);/d' src/game/ai/civilians/society-outage.ts
  it("when whoever drives is run down on the way, then the other three get to where they were going all the same, on foot", () => {
    const { state, tick, party } = outing(4);
    travelTogether(state, party, 4, tick, SCHOOL, () => ({ purpose: NEED.social, dwell: 600 }));
    const half = Math.floor((intAt(state, party[0]!, RESIDENT_INT.driveLeaveTick) + intAt(state, party[0]!, RESIDENT_INT.driveParkTick)) / 2);
    runTo(state, half);
    queueEvents(state, state.nextTick, [EVENT_KIND.knock, party[0]!, state.nextTick / DECISION_HZ]);
    let riding = 0;
    runTo(state, half + 14, () => void (riding = [1, 2, 3].filter((at) => intAt(state, party[at]!, RESIDENT_INT.carOwner) !== NO_PLACE).length));
    expect(riding, "still in the car by their rows once it is known").toBe(0);
    const there = new Set<number>();
    runTo(state, half + 4 * TICKS_PER_GAME_HOUR, (now) => {
      for (let at = 1; at < 4; at++) if (intAt(state, party[at]!, RESIDENT_INT.place) === SCHOOL && intAt(state, party[at]!, RESIDENT_INT.arriveTick) <= now) there.add(at);
    });
    expect([...there].sort(), "who got there").toEqual([1, 2, 3]);
  });
});

/** Some 50 m from the bar's door. */
const DOWN_THE_STREET = placeIn(map, "911 Moore St");

describe("given two at a bar who go home the same way, one of them with a car down the street", () => {
  /** Seconds she is at his car before it leaves for his home and hers, `home`; she walks at `pace` (m/s), he at 1.5, and `came` is the speed of her last way. */
  function earlyAtCar(home: number, pace: number, came: number): number {
    const { state, tick, owner } = quietCity(22);
    const rider = owner + 1;
    stageResident(state, owner, { place: BAR, home: HOME, tick, age: 30, nextDecision: tick, flags: FLAG.hasCar, carPlace: DOWN_THE_STREET });
    stageResident(state, rider, { place: BAR, home, tick, age: 30, nextDecision: tick + 10 });
    state.floats[owner * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace] = 1.5;
    state.floats[rider * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace] = pace;
    state.floats[rider * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed] = came;
    sendResidentTo(state, owner, tick, HOME, NEED.rest, TICKS_PER_GAME_HOUR);
    offerSeats(state, owner, tick);
    expect(intAt(state, rider, RESIDENT_INT.carOwner), "control: whose car she goes by").toBe(owner);
    const { leaves, atCar } = legNow(state, rider, tick);
    return (leaves - atCar) / DECISION_HZ;
  }

  // mutation: in society-cars.ts `rideAlong`, leave out the line that sets her speed
  it("when she lives with him and is slower on foot, then she keeps up with him and is at the car before it leaves", () => {
    expect(earlyAtCar(HOME, 0.9, 0.9), "seconds before it leaves").toBeGreaterThan(0);
  });

  // mutation: in civilian-plan.ts `planLeg`, call `rideWith` before her speed is set
  it.each([["ran", 3], ["dawdled", 0.6]])("when she lives next door and %s on her last way, then she sets out in time for the car all the same, and stands by it no longer than anybody", (_, came) => {
    const early = earlyAtCar(NEXT_DOOR, 1.5, came);
    expect(early, "seconds before it leaves").toBeGreaterThan(0);
    expect(early, "seconds before it leaves").toBeLessThan(LONGEST_WAIT);
  });
});

describe("given three friends at a bar at the end of the evening, one of them with a car outside", () => {
  // mutation: sed -i 's/^    if (!mayDrive(state, present\[at\]!, tick)) continue;/    void tick;/' src/game/ai/civilians/society-lifts.ts
  it.each([["sober", 0, true], ["drunk", 0.6, false]] as const)("when the one with the car is %s, then the drunk one gets a lift home only if the driver may drive", (_, drunk, lift) => {
    const { state, tick, owner } = quietCity(22);
    const friends = [owner, owner + 1, owner + 2];
    for (const [at, friend] of friends.entries()) {
      stageResident(state, friend, { place: BAR, home: at === 0 ? HOME : placeIn(map, at === 1 ? "911 Moore St" : "709 Moore St"), tick, age: 30, nextDecision: tick, purpose: PURPOSE.nightOut, flags: at === 0 ? FLAG.hasCar : 0, carPlace: at === 0 ? BAR : NO_PLACE });
      state.floats[friend * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.drunk] = at === 0 ? drunk : 0.6;
    }
    state.nextTick = tick;
    const present = Int32Array.of(...friends, 0, 0, 0);
    const left = offerLift(state, present, 3, tick);
    expect(left, "left to walk").toBe(lift ? 0 : 3);
    if (!lift) return;
    const home = new Set<number>();
    runTo(state, tick + 8 * TICKS_PER_GAME_HOUR, (now) => {
      for (const friend of friends) if (intAt(state, friend, RESIDENT_INT.place) === intAt(state, friend, RESIDENT_INT.home) && intAt(state, friend, RESIDENT_INT.arriveTick) <= now) home.add(friend);
    });
    expect([...home].sort().join(), "home by six").toBe(friends.join());
  });
});
