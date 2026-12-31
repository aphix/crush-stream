import { describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { laneOfSpot } from "../../world/openworld/openworld-parking.ts";
import { serviceKerbs } from "../../world/openworld/openworld-transit.ts";
import { partyStreet } from "../../world/openworld/party-street.ts";
import { newWeather, weatherAt } from "../../world/openworld/weather.ts";
import { areBarriersUp, type BlockParty, isStreetShut, PartyCalendar } from "./block-party.ts";
import { buildCityTransit, readTruck, TruckClock } from "./city-transit.ts";
import { dayOf, gameTickOf } from "./civilian-clock.ts";
import { TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";

const map = buildOpenWorldMap(layOutLots());
const transit = buildCityTransit(map, 150);
const { spots: kerbs } = serviceKerbs();
const WEEKS = 40;
const WEEK = 7 * TICKS_PER_GAME_DAY;
const CITIES = [
  { seed: 5, startHour: 12, startWeekday: 6 },
  { seed: 0x575c1d, startHour: 21, startWeekday: 4 },
];

describe("given a player who calls a party", () => {
  const HOUR = TICKS_PER_GAME_HOUR;
  const DAY = 24 * HOUR;
  /** Seed 5's calendar and the ticks of its first `weeks` weeks, a call apart. */
  const calls = Array.from({ length: 12 }, (_, week) => (week * 7 + 1) * DAY + 5 * HOUR);
  const calendar = (seed = 5): PartyCalendar => new PartyCalendar({ seed, startHour: 12, startWeekday: 0 });

  it("when he calls one, then it comes on an evening of the next six days that had none, it is on the calendar until it is over, and then the weekend's is", () => {
    let given = 0;
    for (const at of calls) {
      const parties = calendar();
      const weekends = parties.ofWeek(at);
      const called = parties.ifCalled(at);
      if (called === null) continue;
      given++;
      parties.call(at);
      const days = dayOf(called.from, 12) - dayOf(at, 12);
      expect(days >= 1 && days <= 6, `${days} days later`).toBe(true);
      expect((called.from / HOUR + 12) % 24, "it begins at").toBeGreaterThanOrEqual(16);
      expect(called.until - called.from).toBeGreaterThanOrEqual(3 * HOUR);
      expect(weekends !== null && dayOf(weekends.from, 12) === dayOf(called.from, 12), "on the weekend party's day").toBe(false);
      expect(parties.ofWeek(called.from)?.from, "as it begins").toBe(called.from);
      expect(parties.ofWeek(called.until + HOUR)?.from, "an hour after it").toBe(calendar().ofWeek(called.until + HOUR)?.from);
    }
    expect(given, "calls that got a party").toBeGreaterThan(6);
  });

  it("when parties are called on any day of twenty weeks in two cities, then the trash truck is out while the street is shut, and due at no stop in it", () => {
    const out = new TruckClock();
    let seconds = 0;
    for (const city of CITIES)
      for (let day = 0; day < 140; day++) {
        const party = new PartyCalendar(city).ifCalled(day * DAY);
        if (party === null) continue;
        for (let second = Math.floor(party.from / 2) - 130; second < party.until / 2 + 30; second++) {
          if (!isStreetShut(party, second * 2) || !readTruck(transit, city.startHour, city.startWeekday, second, out)) continue;
          seconds++;
          const { spots, due, leaves } = transit.rounds[out.round]!;
          if (spots.some((spot, at) => out.since >= due[at]! && out.since < leaves[at]! && partyStreet().lanes.includes(laneOfSpot(kerbs, spot)))) expect.unreachable(`due in the street on the party called on day ${day}`);
        }
      }
    expect(seconds, "control: out while the street is shut").toBeGreaterThan(0);
  });

  it("when he calls again within the week, then there is no other, and a week later there is", () => {
    const parties = calendar();
    const first = calls.find((at) => calendar().ifCalled(at) !== null)!;
    parties.call(first);
    expect(parties.ifCalled(first + 6 * DAY), "six days later").toBeNull();
    parties.call(first + 6 * DAY);
    expect(parties.calledTick, "the call that counts").toBe(first);
    const second = calls.find((at) => at >= first + 7 * DAY && calendar().ifCalled(at) !== null)!;
    expect(parties.ifCalled(second), "a week or more later").not.toBeNull();
  });
});

describe("given the weekends of forty weeks in two cities", () => {
  for (const city of CITIES) {
    /** Each week's party as asked on that week's Wednesday, long before it. */
    const parties = (): (BlockParty | null)[] => {
      const calendar = new PartyCalendar(city);
      const monday = 7 - city.startWeekday;
      return Array.from({ length: WEEKS }, (_, week) => calendar.ofWeek((monday + 2) * TICKS_PER_GAME_DAY + week * WEEK));
    };
    const given = parties().filter((party) => party !== null);

    it(`when city ${city.seed}'s parties are read, then most weeks have one, on a Saturday or a Sunday, from noon at the earliest to eight at the latest, three hours long or more`, () => {
      expect(given.length, "parties").toBeGreaterThan(WEEKS / 2);
      for (const { from, until } of given) {
        const day = Math.floor(gameTickOf(from, city.startHour) / TICKS_PER_GAME_DAY);
        const hour = (gameTickOf(from, city.startHour) % TICKS_PER_GAME_DAY) / TICKS_PER_GAME_HOUR;
        const hours = (until - from) / TICKS_PER_GAME_HOUR;
        expect((day + city.startWeekday) % 7, "weekday").toBeGreaterThanOrEqual(5);
        expect(hour, "begins").toBeGreaterThanOrEqual(12);
        expect(hours, "hours").toBeGreaterThanOrEqual(3);
        expect(hour + hours, "over by").toBeLessThanOrEqual(20);
      }
    });

    it(`when the sky over city ${city.seed}'s parties is read every ten minutes, then it never rains on one`, () => {
      const sky = newWeather();
      let wettest = 0;
      for (const { from, until } of given) for (let tick = from; tick <= until; tick += 10 * TICKS_PER_GAME_MINUTE) wettest = Math.max(wettest, weatherAt(city.seed, gameTickOf(tick, city.startHour) / TICKS_PER_GAME_MINUTE, "auto", sky).rain);
      expect(wettest).toBeLessThanOrEqual(0.02);
    });

    it(`when city ${city.seed}'s calendar is asked at any tick of a week, on whatever machine, then it names the same party`, () => {
      const [party] = given;
      const other = new PartyCalendar(city);
      for (const tick of [party!.from - TICKS_PER_GAME_DAY, party!.from, party!.until + 5]) expect(other.ofWeek(tick)?.from).toBe(party!.from);
    });

    it(`when the trash truck's rounds are laid beside city ${city.seed}'s parties, then it is out during some of them, and due at no stop in the street while that is shut`, () => {
      const out = new TruckClock();
      let seconds = 0;
      for (const party of given) {
        for (let second = Math.floor(party.from / 2) - 130; second < party.until / 2 + 30; second++) {
          if (!isStreetShut(party, second * 2) || !readTruck(transit, city.startHour, city.startWeekday, second, out)) continue;
          seconds++;
          const { spots, due, leaves } = transit.rounds[out.round]!;
          const stop = spots.findIndex((spot, at) => out.since >= due[at]! && out.since < leaves[at]! && partyStreet().lanes.includes(laneOfSpot(kerbs, spot)));
          expect(stop, `stop due in the street at second ${second}`).toBe(-1);
        }
      }
      expect(seconds, "control: out while a street is shut").toBeGreaterThan(0);
    });
  }

  it("when a party's day goes by, then the street is shut two hours before the first guest, the barriers are up half an hour before and down at the end, and the street is open again soon after", () => {
    const calendar = new PartyCalendar(CITIES[0]!);
    const party = calendar.ofWeek(3 * WEEK)!;
    const at = (minutes: number, after: number): [boolean, boolean] => [isStreetShut(party, after + minutes * TICKS_PER_GAME_MINUTE), areBarriersUp(party, after + minutes * TICKS_PER_GAME_MINUTE)];
    expect(at(-121, party.from)).toEqual([false, false]);
    expect(at(-119, party.from)).toEqual([true, false]);
    expect(at(-29, party.from)).toEqual([true, true]);
    expect(at(1, party.until)).toEqual([true, false]);
    expect(at(21, party.until)).toEqual([false, false]);
  });
});
