import { describe, expect, it } from "vitest";
import { newWeather, weatherAt } from "../../world/openworld/weather.ts";
import { areBarriersUp, type BlockParty, isStreetShut, PartyCalendar } from "./block-party.ts";
import { gameTickOf } from "./civilian-clock.ts";
import { TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";

const WEEKS = 40;
const WEEK = 7 * TICKS_PER_GAME_DAY;
const CITIES = [
  { seed: 5, startHour: 12, startWeekday: 6 },
  { seed: 0x575c1d, startHour: 21, startWeekday: 4 },
];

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

    it(`when city ${city.seed}'s calendar is asked at any tick of a week, on whatever machine, then it names the same party, and each street has its turn`, () => {
      const [party] = given;
      const other = new PartyCalendar(city);
      for (const tick of [party!.from - TICKS_PER_GAME_DAY, party!.from, party!.until + 5]) expect(other.ofWeek(tick)?.from).toBe(party!.from);
      expect(new Set(given.map(({ street }) => street)).size, "streets used").toBe(2);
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
