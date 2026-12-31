import { describe, expect, it } from "vitest";
import { buildCityTransit, TruckClock } from "../ai/civilians/city-transit.ts";
import { packCity, takeCity } from "../ai/civilians/city-snapshot.ts";
import { ADULT_AGE } from "../ai/civilians/civilian-ages.ts";
import { DECISION_HZ, EVENT_KIND, HOURS_PER_GAME_DAY, MINUTES_PER_GAME_HOUR, NEVER_TICK, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import { queueEvents } from "../ai/civilians/civilian-events.ts";
import { runTicks } from "../ai/civilians/civilian-run.test-util.ts";
import { ageOf, type CityState } from "../ai/civilians/civilian-state.ts";
import { readIceCream } from "../ai/civilians/ice-cream.ts";
import { isFreePerson } from "../ai/civilians/society-reactions.ts";
import { createCityState } from "../ai/civilians/society.ts";
import { must } from "../kernel/must.test-util.ts";
import { once } from "../kernel/scalar.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { PLACE_NAMES } from "../world/openworld/openworld-programme.ts";
import { RANGE_HOST } from "../world/openworld/roof-range.ts";
import { WEATHER_CHOICES } from "../world/openworld/weather.ts";
import { type CityMarker, CityMarkers } from "./city-markers.ts";

const map = once(() => buildOpenWorldMap(layOutLots()));
const RESIDENTS = 150;
const SEED = 5;
const HOUR_S = MINUTES_PER_GAME_HOUR;
/** The truck's driver is called this long (s) before its round. */
const CALLED_AHEAD = 118;

function dryCity(): CityState {
  const state = createCityState(SEED, map(), RESIDENTS);
  state.transit = buildCityTransit(map(), RESIDENTS);
  state.weather = WEATHER_CHOICES.indexOf("clear");
  return state;
}

/** The crowd second at which it is first `hour` o'clock. */
const secondsAt = (state: CityState, hour: number): number => ((hour - state.startHour + HOURS_PER_GAME_DAY) % HOURS_PER_GAME_DAY) * HOUR_S;

const read = (state: CityState, crowdSeconds: number): readonly CityMarker[] => new CityMarkers(state).read({ state, crowdSeconds });
function named(list: readonly CityMarker[], name: string): CityMarker {
  const marker = list.find((candidate) => candidate.name === name);
  must(marker, `${name} is on the list`);
  return marker;
}

/** The index of the place called `name`. */
function placeOf(state: CityState, name: string): number {
  const place = state.index.placeByName.get(name);
  must(place !== undefined, `the city has ${name}`);
  return place;
}

describe("given the city's places by the clock", () => {
  const testCases = [
    { it: "when it is noon, then the bar is open until two at night", name: PLACE_NAMES.bar, hour: 12, open: true, note: "Open until 2:00 AM" },
    { it: "when it is noon, then The Pit is shut and says when it opens", name: PLACE_NAMES.club, hour: 12, open: false, note: "Closed, opens 9:00 PM" },
    { it: "when it is one at night, then The Pit is open", name: PLACE_NAMES.club, hour: 1, open: true, note: "Open until 4:00 AM" },
    { it: "when it is four in the afternoon, then the Daily Grind is shut until the morning", name: "Daily Grind Coffee", hour: 16, open: false, note: "Closed, opens 6:00 AM" },
    { it: "when it is noon, then the police station is open all day", name: PLACE_NAMES.policeStation, hour: 12, open: true, note: "Open all day" },
  ];
  for (const testCase of testCases) {
    it(testCase.it, () => {
      const state = dryCity();
      const marker = named(read(state, secondsAt(state, testCase.hour)), testCase.name);
      expect(marker.open, "open").toBe(testCase.open);
      expect(marker.note, "note").toBe(testCase.note);
    });
  }

  it("when a car has wrecked the bodega, then it is closed after a crash, at noon and at its door", () => {
    const state = dryCity();
    const bodega = placeOf(state, PLACE_NAMES.bodega);
    state.closedUntilTick[bodega] = NEVER_TICK;
    const marker = named(read(state, secondsAt(state, 12)), PLACE_NAMES.bodega);
    expect(marker.open, "open").toBe(false);
    expect(marker.note, "note").toBe("Closed after a crash");
    expect(marker.x, "x of its door").toBe(state.map.places[bodega]!.doorX);
    expect(marker.z, "z of its door").toBe(state.map.places[bodega]!.doorZ);
  });
});

describe("given the driving range on the roof", () => {
  /** Whoever keeps the range has come up to it. */
  function keptBy(state: CityState, resident: number): void {
    const range = placeOf(state, PLACE_NAMES.range);
    state.seatOwner[state.venues.seatBase[range]! + RANGE_HOST] = resident;
    if (resident !== NO_PLACE) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.arriveTick] = 0;
  }

  it("when its keeper is up there and it is dry, then roof golf is open and says on which roof; without him, or in the rain, it is not", () => {
    const state = dryCity();
    const noon = secondsAt(state, 12);
    keptBy(state, 20);
    expect(named(read(state, noon), "Roof golf").open, "with its keeper").toBe(true);
    expect(named(read(state, noon), "Roof golf").note, "with its keeper").toBe("Open, on the roof of 807 Tasker St");
    state.weather = WEATHER_CHOICES.indexOf("rain");
    expect(named(read(state, noon), "Roof golf").note, "in the rain").toBe("Closed in the rain");
    state.weather = WEATHER_CHOICES.indexOf("clear");
    keptBy(state, NO_PLACE);
    expect(named(read(state, noon), "Roof golf").open, "without him").toBe(false);
  });
});

describe("given a block whose pole a car knocked over", () => {
  it("when the power is out there, then the blackout stands in the middle of that block, a shop in it is closed, one elsewhere is not, and all is gone with the light back", () => {
    const state = dryCity();
    const noon = secondsAt(state, 12);
    const bodega = state.map.places[placeOf(state, PLACE_NAMES.bodega)]!;
    const block = state.power.blockAt(bodega.x, bodega.z);
    const markers = new CityMarkers(state);
    const blackouts = (): CityMarker[] => markers.read({ state, crowdSeconds: noon }).filter(({ kind }) => kind === "blackout");
    expect(blackouts(), "before").toHaveLength(0);
    state.power.poleStands(block, false);
    expect(blackouts(), "blocks in the dark").toHaveLength(1);
    expect(state.power.blockAt(blackouts()[0]!.x, blackouts()[0]!.z), "the block it stands in").toBe(block);
    expect(named(markers.list, PLACE_NAMES.bodega).note, "the bodega").toBe("Closed, no power");
    expect(named(markers.list, "Moore Fresh Market").open, "the market two blocks off").toBe(true);
    state.power.poleStands(block, true);
    expect(blackouts(), "with the light back").toHaveLength(0);
  });
});

describe("given the ice cream truck's round", () => {
  const clock = new TruckClock();
  const secondsOf = (state: CityState): number => state.nextTick / DECISION_HZ;
  const truckOf = (state: CityState): CityMarker | undefined => read(state, secondsOf(state)).find(({ kind }) => kind === "iceCream");

  it("when somebody drives it out, then its marker says when it is due at a stop and until when it stands there, one stop after the other; with nobody at the wheel there is none", () => {
    const state = dryCity();
    while (!readIceCream(state, secondsOf(state) + CALLED_AHEAD, clock)) runTicks(state, 1);
    const driver = Array.from({ length: state.capacity }, (_, resident) => resident).findIndex((resident) => isFreePerson(state, resident) && ageOf(state, resident, 0) >= ADULT_AGE);
    expect(truckOf(state), "before anybody is called").toBeUndefined();
    queueEvents(state, state.nextTick - 1, [EVENT_KIND.iceOut, driver, secondsOf(state)]);
    const said: string[] = [];
    const spots = new Set<string>();
    for (let tick = 0; tick < 400 * DECISION_HZ; tick++) {
      runTicks(state, 1);
      const marker = truckOf(state);
      if (marker === undefined) continue;
      if (said.at(-1) !== marker.note) said.push(marker.note);
      expect(marker.note.startsWith("Here until"), "open just while it stands there").toBe(marker.open);
      spots.add(`${marker.x} ${marker.z}`);
    }
    expect(said.filter((note) => note.startsWith("Here until")).length, "stops it stood at").toBeGreaterThan(1);
    expect(said.filter((note) => note.startsWith("Here at")).length, "stops it was on its way to").toBeGreaterThan(0);
    expect(spots.size, "places it was shown at").toBeGreaterThan(1);
  });
});

describe("given a host's city and a guest who joined it late", () => {
  it("when both read what there is, then the guest's list is the host's, marker for marker", () => {
    const host = dryCity();
    runTicks(host, 200);
    host.power.poleStands(3, false);
    const guest = createCityState(SEED, map(), RESIDENTS);
    guest.transit = buildCityTransit(map(), RESIDENTS);
    expect(typeof takeCity(guest, packCity(host, new Float64Array(0))), "the guest took the host's city").not.toBe("string");
    const seconds = host.nextTick / DECISION_HZ;
    const [his, theirs] = [read(host, seconds), read(guest, seconds)];
    expect(his.length, "markers").toBeGreaterThan(10);
    expect(theirs.length, "the guest's markers").toBe(his.length);
    for (const [at, marker] of his.entries()) {
      for (const field of ["id", "kind", "name", "x", "z", "mapX", "mapZ", "open", "note"] as const) expect(theirs[at]![field], `${marker.id}: ${field}`).toBe(marker[field]);
    }
  });
});

describe("given the places on the full map", () => {
  it("when they are drawn on their buildings, then no two icons lie on each other: they are 9 m or more apart, an icon's width on a big screen", () => {
    const state = dryCity();
    const list = read(state, secondsAt(state, 12));
    const apart = list.flatMap((a, at) => list.slice(at + 1).map((b) => ({ names: `${a.name} and ${b.name}`, metres: Math.sqrt((a.mapX - b.mapX) ** 2 + (a.mapZ - b.mapZ) ** 2) })));
    const nearest = apart.reduce((least, pair) => (pair.metres < least.metres ? pair : least));
    expect(nearest.metres, nearest.names).toBeGreaterThan(9);
  });
});

describe("given a city in which people walk about, talk and drive", () => {
  it("when an hour goes by, then every marker is a place, a bus stop, the ice cream truck or a blackout, never somebody or something that is there by chance", () => {
    const state = dryCity();
    const markers = new CityMarkers(state);
    const seen = new Set<string>();
    for (let minute = 0; minute < HOUR_S; minute++) {
      runTicks(state, DECISION_HZ);
      for (const { id } of markers.read({ state, crowdSeconds: state.nextTick / DECISION_HZ })) seen.add(id);
    }
    expect(seen.size, "markers").toBeGreaterThan(10);
    expect([...seen].filter((id) => !/^(place:\d+|bus:\d+|iceCream|blackout:\d+)$/.test(id)), "anything else").toHaveLength(0);
  });

  it("when a second passes in which nothing changes, then the list is the very same one, so nobody draws it again; when a shop shuts it is a new one", () => {
    const state = dryCity();
    const markers = new CityMarkers(state);
    const evening = secondsAt(state, 20);
    const list = markers.read({ state, crowdSeconds: evening });
    expect(markers.read({ state, crowdSeconds: evening + 1 }) === list, "the same list").toBe(true);
    expect(markers.read({ state, crowdSeconds: evening + HOUR_S }) === list, "after the clock has struck nine, when The Pit opens").toBe(false);
  });
});
