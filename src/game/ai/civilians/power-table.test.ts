import { describe, expect, it } from "vitest";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { WEATHER_CHOICES, type WeatherChoice } from "../../world/openworld/weather.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, TICKS_PER_GAME_DAY, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { completeEvents, queueEvents } from "./civilian-events.ts";
import type { CityState } from "./civilian-state.ts";
import { createCityState } from "./society.ts";

const map = buildOpenWorldMap(layOutLots());
const PEOPLE = 60;

function cityUnder(sky: WeatherChoice, seed = 5): CityState {
  const state = createCityState(seed, map, PEOPLE);
  state.weather = WEATHER_CHOICES.indexOf(sky);
  return state;
}

function darkBlocks({ power }: CityState, tick: number): number[] {
  return Array.from({ length: power.blocks }, (_, block) => block).filter((block) => power.isDark(block, tick));
}

/** The ticks `state` lives through from `from` until `until` says so, at most a game day of them; the tick it stopped at. */
function live(state: CityState, from: number, until: (tick: number) => boolean): number {
  let tick = from;
  for (; tick < from + TICKS_PER_GAME_DAY; tick++) {
    completeEvents(state, tick);
    if (until(tick)) return tick;
  }
  return tick;
}

describe("given the city's nine blocks under a storm", () => {
  it("when a bolt falls near enough to be seen, then three neighbouring blocks go dark together, come back one by one within 20 to 90 game minutes, and it holds for the rest of the day", () => {
    const state = cityUnder("storm");
    expect(state.power.blocks, "blocks").toBe(9);
    const cut = live(state, 0, (tick) => darkBlocks(state, tick).length > 0);
    const dark = darkBlocks(state, cut);
    expect(dark.length, "blocks that went dark at once").toBe(3);
    const rows = dark.map((block) => Math.floor(block / 3));
    const columns = dark.map((block) => block % 3);
    expect(Math.max(...rows) - Math.min(...rows) + (Math.max(...columns) - Math.min(...columns)), "how far apart they lie, in blocks").toBeLessThanOrEqual(2);
    const minutes = dark.map((block) => (live(state, cut + 1, (tick) => !state.power.isDark(block, tick)) - cut) / TICKS_PER_GAME_MINUTE);
    expect(Math.min(...minutes), "the shortest cut (game minutes)").toBeGreaterThanOrEqual(20);
    expect(Math.max(...minutes), "the longest cut (game minutes)").toBeLessThanOrEqual(90);
    expect(new Set(minutes).size, "times at which light comes back").toBeGreaterThan(1);
    const again = live(state, cut + 90 * TICKS_PER_GAME_MINUTE, (tick) => darkBlocks(state, tick).length > 0);
    expect(again - cut, "ticks until the next storm cut").toBeGreaterThanOrEqual(TICKS_PER_GAME_DAY);
  });

  it("when two machines live through it, then the same blocks are dark on both at every tick", () => {
    const [host, guest] = [cityUnder("storm"), cityUnder("storm")];
    let cuts = 0;
    live(host, 0, (tick) => {
      completeEvents(guest, tick);
      cuts += darkBlocks(host, tick).length;
      return firstMismatch(darkBlocks(guest, tick), darkBlocks(host, tick)) !== undefined;
    });
    expect(cuts, "control: some block was dark").toBeGreaterThan(0);
    expect(firstMismatch(guest.power.ints, host.power.ints)).toBeUndefined();
  });
});

describe("given the pole of a block comes down on a clear day", () => {
  it("when the host tells it, then on two machines that hear of it at different times the block goes dark at the same tick, stays so past the longest storm cut, and has light again once the pole stands", () => {
    const changes = (heardAfter: number): string => {
      const state = cityUnder("clear");
      const seen: string[] = [];
      let was = "";
      live(state, 0, (tick) => {
        if (tick === 100 + heardAfter) queueEvents(state, tick, [EVENT_KIND.poleDown, 4, 100 / DECISION_HZ]);
        if (tick === 1000 + heardAfter) queueEvents(state, tick, [EVENT_KIND.poleUp, 4, 1000 / DECISION_HZ]);
        completeEvents(state, tick);
        const now = darkBlocks(state, tick + 1).join();
        if (now !== was) seen.push(`${tick}:${now}`);
        was = now;
        return false;
      });
      return seen.join(" ");
    };
    expect(changes(0), "what went dark when").toBe(`${100 + EVENT_LEAD_TICKS}:4 ${1000 + EVENT_LEAD_TICKS}:`);
    expect(changes(EVENT_LEAD_TICKS - 2), "on a machine that hears later").toBe(changes(0));
  });

  it("when an event names a block the city does not have, then nothing goes dark", () => {
    const state = cityUnder("clear");
    queueEvents(state, 0, [EVENT_KIND.poleDown, state.power.blocks, 0]);
    expect(live(state, 0, (tick) => darkBlocks(state, tick).length > 0)).toBe(TICKS_PER_GAME_DAY);
  });
});

describe("given the city under a clear sky, or in rain without thunder", () => {
  it.each(["clear", "rain"] as const)("when it is %s for a game day, then no block goes dark", (sky) => {
    const state = cityUnder(sky);
    expect(live(state, 0, (tick) => darkBlocks(state, tick).length > 0)).toBe(TICKS_PER_GAME_DAY);
  });
});

describe("given the city's own weather for forty game days", () => {
  it("when it has run its course, then storms have cut the power on some of them, on one day in ten or more and one in two or fewer", () => {
    const state = cityUnder("auto");
    let cuts = 0;
    let was = 0;
    for (let day = 0; day < 40; day++) {
      live(state, day * TICKS_PER_GAME_DAY, (tick) => {
        const now = darkBlocks(state, tick).length;
        if (now > 0 && was === 0) cuts++;
        was = now;
        return false;
      });
    }
    expect(cuts, "power cuts").toBeGreaterThanOrEqual(4);
    expect(cuts, "power cuts").toBeLessThanOrEqual(20);
  });
});
