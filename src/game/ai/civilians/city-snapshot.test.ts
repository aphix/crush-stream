import { describe, expect, it } from "vitest";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import { BusyCity, cityOf, DAY_SECONDS, STEP_SECONDS } from "./busy-city.test-util.ts";
import { cityDifference } from "./city-compare.test-util.ts";
import { CITY_FIELDS } from "./city-fields.ts";
import { packCity, takeCity } from "./city-snapshot.ts";
import { tickAt } from "./civilian-clock.ts";
import { CRIME_KIND, EVENT_KIND, EVENT_TRIPLE, FIGHT_PLAYER, FLAG, MAX_PATH_NODES, NO_BEARING, NO_SEAT, RESIDENT_FLOAT, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "./civilian-constants.ts";
import { EVENT_LOG_CAPACITY } from "./civilian-crowd-constants.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { pendingEvent } from "./civilian-events.ts";
import { buildFixtureMap } from "./civilian-graph.test-util.ts";
import type { CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { cellOf } from "./society-custody.ts";
import { intAt } from "./society.test-util.ts";
import { createCityState } from "./society.ts";

const SEED = 7;
const NO_LOG = new Float64Array(0);
const RUBBISH = 7;

/** The guest `joiner` lives on beside the host for a game day, hearing his log with every step; the first field they differ in after it. */
function aDayOn(city: BusyCity, joiner: CivilianCrowd): string | null {
  city.live(DAY_SECONDS, () => {
    joiner.hear(city.host.eventLog());
    joiner.step(city.seconds, [], false);
  });
  return cityDifference(city.host.state, joiner.state);
}

describe("given a host's city of 150 people on its fifth day, its event log long full", () => {
  const city = new BusyCity(150, SEED);
  city.live(5 * DAY_SECONDS);

  // mutation: sed -i 's/const log = remote.init(seed, map, playableResidents, signals, city);/const log = remote.init(seed, map, playableResidents, signals);/' src/game/ai/civilians/civilian-crowd.ts
  // mutation: sed -i 's/^  outOfCars,/  outOfCars: DERIVED,/' src/game/ai/civilians/city-fields.ts
  it("when a guest joins from the city as it stands, then his is the host's in every field at that tick and a game day later; one who has only the log is in another city", () => {
    const { host, seconds } = city;
    expect(host.eventLog().length, "control: the log is full").toBe(EVENT_LOG_CAPACITY * EVENT_TRIPLE);
    const guest = cityOf(150, SEED, host.packed());
    expect(cityDifference(host.state, guest.state), "at the joining tick").toBe(null);
    const replayer = cityOf(150, SEED);
    replayer.hear(host.eventLog());
    replayer.step(seconds, [], false);
    expect(replayer.state.nextTick, "control: the replay came as far").toBe(host.state.nextTick);
    expect(cityDifference(host.state, replayer.state), "control: from the log alone").not.toBe(null);
    expect(aDayOn(city, guest), "a game day later").toBe(null);
  });
});

describe("given a host's city of 60 people on its first day, its event log not yet full", () => {
  const city = new BusyCity(60, SEED);
  city.live(DAY_SECONDS / 4);

  // mutation: sed -i 's/^    this.advancedThrough = remote.state.nextTick - 1;/    this.advancedThrough = remote.state.nextTick - 2;/' src/game/ai/civilians/civilian-crowd.ts
  it("when one guest joins from the city as it stands and another works it out from the log, then both have the host's, then and a game day later", () => {
    const { host, seconds } = city;
    expect(host.eventLog().length, "control: the log has room").toBeLessThan(EVENT_LOG_CAPACITY * EVENT_TRIPLE);
    const guest = cityOf(60, SEED, host.packed());
    const replayer = cityOf(60, SEED);
    replayer.hear(host.eventLog());
    replayer.step(seconds, [], false);
    expect(cityDifference(host.state, replayer.state), "from the log").toBe(null);
    expect(guest.crowdSeconds, "the guest's clock").toBe(seconds);
    expect(aDayOn(city, guest), "a game day later").toBe(null);
  });
});

describe("given a host's city with eight people held for days, two more than its cells have cots", () => {
  const HELD = 8;
  const host = cityOf(60, SEED);
  host.step(1, [], true);
  const { state } = host;
  const people = Array.from({ length: state.capacity - state.cast.length }, (_, at) => state.cast.length + at).filter((one) => state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.species] === SPECIES.person).slice(0, HELD);
  for (const [at, one] of people.entries()) {
    host.step(2 + 20 * at, [], true);
    state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.flags] |= FLAG.wanted;
    state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.crimeKind] = CRIME_KIND.mugging;
    host.raiseEvent(EVENT_KIND.bust, one, 2 + 20 * at);
  }
  host.step(HELD * 20 + 20, [], true);

  // mutation: sed -i 's/^  cell: { least: NO_CELL, most: (state) => state.capacity - 1 },/  cell: { least: NO_CELL, most: () => 5 },/' src/game/ai/civilians/city-fields.ts
  it("when a guest joins, then he has each of them in the cell the host has her in, past the last cot too, and sees them where the host does, a day long", () => {
    const guest = cityOf(60, SEED, host.packed());
    const cells = (crowd: CivilianCrowd): string => people.map((one) => cellOf(crowd.state, one, tickAt(crowd.crowdSeconds))).join();
    expect(cells(host), "control: the host's").toBe("0,1,2,3,4,5,6,7");
    expect(cells(guest), "the guest's as he joins").toBe(cells(host));
    for (let seconds = HELD * 20 + 21; seconds < DAY_SECONDS; seconds += 30) {
      host.step(seconds, [], true);
      guest.hear(host.eventLog());
      guest.step(seconds, [], false);
      expect(cells(guest), `the guest's at ${seconds} s`).toBe(cells(host));
      for (const one of people) {
        expect(guest.poses.shown[one], `${one} is drawn at ${seconds} s`).toBe(host.poses.shown[one]!);
        expect(guest.poses.abed[one], `${one} lies at ${seconds} s`).toBe(host.poses.abed[one]!);
        if (host.poses.shown[one] === 0) continue;
        for (const part of ["x", "z"] as const) expect(guest.poses[part][one], `${part} of ${one} at ${seconds} s`).toBeCloseTo(host.poses[part][one]!, 4);
      }
    }
  });
});

describe("given a host's city where somebody has just paid for a room", () => {
  // mutation: sed -i 's/^  rentMissed: upTo(NEVER_TICK, -1),/  rentMissed: COUNT,/' src/game/ai/civilians/city-fields.ts
  it("when a guest joins, then he takes the city as it is, that she has paid ahead with it", () => {
    const host = cityOf(60, SEED);
    host.step(1, [], true);
    const at = host.state.cast.length * RESIDENT_INT_STRIDE + RESIDENT_INT.rentMissed;
    host.state.ints[at] = -1;
    const guest = cityOf(60, SEED, host.packed());
    expect(guest.state.ints[at], "her rent as the guest has it").toBe(-1);
    expect(cityDifference(host.state, guest.state), "between the two").toBe(null);
  });
});

describe("given a host's city where a player has called a block party", () => {
  it("when a guest joins, then he has the call and the same party as the host", () => {
    const host = cityOf(60, SEED);
    const { parties } = host.state;
    let seconds = 1;
    host.step(seconds, [], true);
    while (parties.ifCalled(tickAt(seconds)) === null) host.step((seconds += DAY_SECONDS / 4), [], true);
    host.raiseEvent(EVENT_KIND.partyCalled, 0, seconds);
    host.step((seconds += 20), [], true);
    expect(parties.calledTick, "control: the host's city has heard the call").toBeGreaterThan(0);
    const guest = cityOf(60, SEED, host.packed());
    expect(guest.state.parties.calledTick, "the call as the guest has it").toBe(parties.calledTick);
    expect(cityDifference(host.state, guest.state), "between the two").toBe(null);
    const [his, theirs] = [guest, host].map(({ state }) => state.parties.ofWeek(tickAt(seconds)));
    expect(his?.from, "when it begins").toBe(theirs?.from);
  });
});

const SCRATCH = new Set(Object.entries(CITY_FIELDS).flatMap(([name, what]) => (what === "scratch" ? [name] : [])));

/** Rubbish in every number of `state` that `CITY_FIELDS` calls scratch: a key that fits nothing in a cache, a number nobody meant elsewhere. */
function fillScratch(state: CityState): void {
  for (const [name, value] of Object.entries(state)) {
    if (!SCRATCH.has(name)) continue;
    if (value instanceof Float32Array || value instanceof Float64Array) value.fill(NaN);
    else if (value instanceof Int32Array || value instanceof Uint16Array || value instanceof Uint8Array) value.fill(RUBBISH);
    else if (typeof value === "number") Object.assign(state, { [name]: RUBBISH });
    else if (typeof value === "boolean") Object.assign(state, { [name]: !value });
  }
}

describe("given what a city's state is", () => {
  // mutation: sed -i '/^  fear: table/d' src/game/ai/civilians/city-fields.ts
  it("when its fields are listed, then each is either sent to who joins or named as made, derived, scratch or a machine's own", () => {
    const state = createCityState(SEED, buildFixtureMap(), 20);
    expect(Object.keys(state).filter((name) => !(name in CITY_FIELDS)).join(", "), "fields of CityState that CITY_FIELDS does not know").toBe("");
    expect(Object.keys(CITY_FIELDS).filter((name) => !(name in state)).join(", "), "fields CITY_FIELDS has that are gone").toBe("");
  });

  // mutation: sed -i '/^  workOutNeeds(state, resident, tick);/d' src/game/ai/civilians/society-out-of-car.ts
  it("when all that is called scratch is filled with rubbish after every step, then a busy city lives its day as another does: nobody reads there what was left from before", () => {
    const plain = new BusyCity(60, SEED);
    const spoiled = new BusyCity(60, SEED);
    plain.live(DAY_SECONDS);
    spoiled.live(DAY_SECONDS, () => fillScratch(spoiled.host.state));
    expect(cityDifference(plain.host.state, spoiled.host.state)).toBe(null);
  });

  // mutation: sed -i 's/^  hiddenUntilTick: table.*/  hiddenUntilTick: DERIVED,/' src/game/ai/civilians/city-fields.ts
  // mutation: sed -i 's/^  events,/  events: DERIVED,/' src/game/ai/civilians/city-fields.ts
  // mutation: sed -i 's/return dogOfSubject(subject) < state.dogs.capacity;/return state.dogs.isDog(dogOfSubject(subject));/' src/game/ai/civilians/civilian-events.ts
  it("when busy cities of two seeds are packed every six game hours for four days, then not one is refused, and each comes out as it went in", () => {
    for (const seed of [3, 23]) {
      const city = new BusyCity(60, seed);
      for (let part = 1; part <= 16; part++) {
        city.live(DAY_SECONDS / 4);
        const taken = cityOf(60, seed);
        const log = takeCity(taken.state, city.host.packed()!);
        expect(typeof log === "string" ? log : "", `seed ${seed}, part ${part}: what is wrong with it`).toBe("");
        expect(cityDifference(city.host.state, taken.state), `seed ${seed}, part ${part}`).toBe(null);
      }
    }
  });
});

describe("given a host's busy city in which somebody has turned on a player who hit him", () => {
  // mutation: sed -i 's/^  fightPartner: { ...SOMEBODY, least: FIGHT_PLAYER },/  fightPartner: SOMEBODY,/' src/game/ai/civilians/city-fields.ts
  it("when it is packed while they fight, then it is not refused, and comes out as it went in", () => {
    const city = new BusyCity(60, SEED);
    const { state } = city.host;
    const fighter = (): number => Array.from({ length: state.capacity }, (_, resident) => resident).findIndex((resident) => intAt(state, resident, RESIDENT_INT.fightPartner) === FIGHT_PLAYER);
    while (fighter() < 0 && city.seconds < DAY_SECONDS) city.live(STEP_SECONDS);
    expect(fighter(), "control: who fights a player").toBeGreaterThanOrEqual(0);
    const taken = cityOf(60, SEED);
    const log = takeCity(taken.state, city.host.packed()!);
    expect(typeof log === "string" ? log : "", "what is wrong with it").toBe("");
    expect(cityDifference(state, taken.state)).toBe(null);
  });
});

/** The first resident on a leg, and one who sits somewhere. */
const walker = (state: CityState): number => Array.from({ length: state.capacity }, (_, resident) => resident).find((resident) => intAt(state, resident, RESIDENT_INT.pathCount) > 0)!;
const sitter = (state: CityState): number => Array.from({ length: state.capacity }, (_, resident) => resident).find((resident) => intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.seat) !== NO_SEAT)!;

/** What a hostile or a broken host may send, each in a city that is good otherwise. */
const SPOILED: readonly { what: string; spoil: (state: CityState) => void; fault: RegExp }[] = [
  { what: "somebody at a place there is none of", spoil: (state) => void (state.ints[RESIDENT_INT.place] = state.index.placeCount), fault: /^ints: number 3 / },
  { what: "somebody on an errand nobody knows", spoil: (state) => void (state.ints[RESIDENT_INT.legPurpose] = 500), fault: /^ints: number 9 / },
  { what: "a path longer than any", spoil: (state) => void (state.ints[RESIDENT_INT.pathCount] = MAX_PATH_NODES + 1), fault: /^(ints|pathNodes): / },
  { what: "a need that is no number", spoil: (state) => void (state.floats[RESIDENT_FLOAT.needs] = NaN), fault: /^floats: number 0 is NaN/ },
  { what: "a walk over a node there is none of", spoil: (state) => void (state.pathNodes[walker(state) * MAX_PATH_NODES] = state.index.nodeCount), fault: /^pathNodes: / },
  {
    what: "two people in one seat",
    spoil: (state) => {
      const [first, second] = [sitter(state), walker(state)];
      for (const field of [RESIDENT_INT.place, RESIDENT_INT.seat]) state.ints[second * RESIDENT_INT_STRIDE + field] = intAt(state, first, field);
    },
    fault: /^ints: resident \d+ holds spot /,
  },
  { what: "an event about nobody", spoil: (state) => void state.events.push(pendingEvent({ kind: EVENT_KIND.knock, subject: state.capacity + state.dogs.capacity, seconds: 1, bearing: NO_BEARING, byCar: false, reactionTick: state.nextTick }, false)), fault: /^events: / },
  { what: "a corner feared without measure", spoil: (state) => void (state.fear[0] = Infinity), fault: /^fear: / },
];

/** A city of the fixture's map some hours old, as a host has it. */
function hoursOld(): CityState {
  const state = createCityState(SEED, buildFixtureMap(), 60);
  while (state.nextTick < 400) computeTick(state, state.nextTick);
  return state;
}

describe("given a peer's bytes for a city", () => {
  it("when one number in them is out of its range, then all of them are dropped, whatever it is of", () => {
    const untouched = createCityState(SEED, buildFixtureMap(), 60);
    const target = createCityState(SEED, untouched.map, 60);
    for (const { what, spoil, fault } of SPOILED) {
      const sent = hoursOld();
      expect(typeof takeCity(createCityState(SEED, untouched.map, 60), packCity(sent, NO_LOG)), `control, before ${what}: a good one is taken`).toBe("object");
      spoil(sent);
      expect(String(takeCity(target, packCity(sent, NO_LOG))), what).toMatch(fault);
      expect(cityDifference(target, untouched), `${what}: written all the same`).toBe(null);
    }
  });

  it("when a table in them has fewer numbers than such tables have now, then it is refused as one an older version of the game saved", () => {
    const sent = hoursOld();
    const target = createCityState(SEED, sent.map, 60);
    const older: CityState = { ...sent, fear: sent.fear.slice(0, -1) };
    const newer: CityState = { ...sent, fear: Float32Array.from([...sent.fear, 0]) };
    expect(String(takeCity(target, packCity(older, NO_LOG)))).toMatch(/^This city was saved by an older version of the game and cannot be opened \(fear: /);
    expect(String(takeCity(target, packCity(newer, NO_LOG))), "one number more").toMatch(/^fear: /);
  });

  it("when it was packed with a part fewer than cities have now, then he is told in a plain sentence that an older version saved it", () => {
    const host = cityOf(60, SEED);
    host.step(1, [], true);
    const fresh = (): CityState => cityOf(60, SEED).state;
    const bytes = packCity(host.state, NO_LOG);
    const sizes = Object.values(CITY_FIELDS).flatMap((field) => (typeof field === "string" ? [] : [field.form.bytes]));
    const names = Object.entries(CITY_FIELDS).flatMap(([name, field]) => (typeof field === "string" ? [] : [name]));
    const missing = names.indexOf("worn");
    const aligned = (length: number): number => Math.ceil(length / 8) * 8;
    // Whose city it is takes four numbers, then each part's length and the log's, which is empty.
    const head = [...new Int32Array(bytes.buffer, 0, 4 + names.length + 1)];
    const lengths = head.slice(4).map((length, part) => aligned(length * (sizes[part] ?? 8)));
    const [headNow, headThen] = [aligned(head.length * 4), aligned((head.length - 1) * 4)];
    const from = headNow + lengths.slice(0, missing).reduce((sum, length) => sum + length, 0);
    const older = new Uint8Array(headThen + bytes.length - headNow - lengths[missing]!);
    older.set(new Uint8Array(Int32Array.from(head.filter((_, at) => at !== 4 + missing)).buffer));
    older.set(bytes.subarray(headNow, from), headThen);
    older.set(bytes.subarray(from + lengths[missing]!), headThen + from - headNow);
    expect(typeof takeCity(fresh(), bytes), "control: with all its parts").toBe("object");
    expect(String(takeCity(fresh(), older))).toMatch(/^This city was saved by an older version of the game and cannot be opened \(/);
  });

  // mutation: sed -i 's/^  return from === buffer.byteLength ? parts : .*/  return parts;/' src/game/ai/civilians/city-snapshot.ts
  it("when they are cut short, too long, another city's or with a log that is none, then they are dropped", () => {
    const sent = hoursOld();
    const good = packCity(sent, NO_LOG);
    const negative = good.slice();
    new Int32Array(negative.buffer)[5] = -1;
    const cases: readonly [string, Uint8Array][] = [
      ["nothing", new Uint8Array(0)],
      ["the head alone", good.slice(0, 64)],
      ["8 bytes less", good.slice(0, -8)],
      ["8 bytes more", Uint8Array.from([...good, 0, 0, 0, 0, 0, 0, 0, 0])],
      ["a part of a negative length", negative],
      ["another seed's", packCity(createCityState(SEED + 1, sent.map, 60), NO_LOG)],
      ["another size's", packCity(createCityState(SEED, sent.map, 40), NO_LOG)],
      ["a log entry at no time", packCity(sent, Float64Array.of(EVENT_KIND.knock, 3, Infinity))],
      ["a log entry of no kind", packCity(sent, Float64Array.of(300, 3, 1))],
      ["a log of half an entry", packCity(sent, Float64Array.of(EVENT_KIND.knock, 3))],
    ];
    const target = createCityState(SEED, sent.map, 60);
    for (const [what, bytes] of cases) expect(typeof takeCity(target, bytes), what).toBe("string");
    expect(cityDifference(target, createCityState(SEED, sent.map, 60)), "written all the same").toBe(null);
    expect(typeof takeCity(target, good), "control: the good one").toBe("object");
  });
});

describe("given a guest who joined from a host's city whose event log is full", () => {
  // mutation: sed -i 's/if (common <= most) continue;/if (common <= most || end > heard) continue;/' src/game/ai/civilians/crowd-event-log.ts
  // mutation: sed -i 's/^    for (let at = to - 1; at >= from; at--) if (events\[at\] !== this.log\[at - shift\]) return 0;/    for (let at = to - 1; at >= Math.max(from, to - 3); at--) if (events[at] !== this.log[at - shift]) return 0;/' src/game/ai/civilians/crowd-event-log.ts
  it("when he hears the log as it was before he joined, then as it goes on with a twin of its last event, then he takes each event once and none is left out", () => {
    const { host } = new BusyCity(20, SEED);
    const somewhere = (node: number): boolean => host.raiseEvent(EVENT_KIND.danger, node);
    for (let at = 0; at < EVENT_LOG_CAPACITY; at++) somewhere(at % 7);
    const before = host.eventLog().slice();
    somewhere(11);
    const guest = cityOf(20, SEED, host.packed());
    guest.hear(before);
    expect(cityDifference(host.state, guest.state), "after the older log").toBe(null);
    expect(firstMismatch(guest.eventLog(), host.eventLog()), "his log after the older one").toBeUndefined();
    somewhere(12);
    somewhere(11);
    guest.hear(host.eventLog());
    guest.hear(host.eventLog());
    expect(firstMismatch(guest.eventLog(), host.eventLog()), "his log after the newer one, heard twice").toBeUndefined();
    expect(cityDifference(host.state, guest.state), "the events that wait").toBe(null);
  });
});
