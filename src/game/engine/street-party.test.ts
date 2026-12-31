import { describe, expect, it } from "vitest";
import { PartyCalendar } from "../ai/civilians/block-party.ts";
import { TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "../ai/civilians/civilian-constants.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { barrierProps, partyStreets } from "../world/openworld/party-street.ts";
import { StreetParty } from "./street-party.ts";

/** The calendar reads no more of a city than this. */
const CITY = { seed: 5, startHour: 12, startWeekday: 6 } as CityState;
const PER_STREET = barrierProps().length / partyStreets().length;

/** The barriers as the course keeps them, and the street's traffic as it is told. */
function street() {
  const things = barrierProps().map(({ x, z }) => ({ x, z, isDown: false, isAway: false, swung: false }));
  let isWatched = false;
  const closings: (readonly number[])[] = [];
  const ports = {
    isTakenAway: (index: number) => things[index]!.isAway,
    isHeld: () => false,
    canStand: () => true,
    mend: (index: number, swing: boolean) => void Object.assign(things[index]!, { isDown: false, isAway: false, swung: swing }),
    placeOf: (index: number, out: object) => void Object.assign(out, { x: things[index]!.x, z: things[index]!.z, lieX: things[index]!.x, lieZ: things[index]!.z, isDown: things[index]!.isDown }),
    passing: () => things.map((_, index) => index),
    putAway: (index: number) => void Object.assign(things[index]!, { isDown: true, isAway: true }),
  };
  const party = new StreetParty(CITY, ports, () => isWatched);
  const plan = new PartyCalendar(CITY).ofWeek(21 * 24 * TICKS_PER_GAME_HOUR)!;
  const own = things.slice(plan.street * PER_STREET, (plan.street + 1) * PER_STREET);
  const run = (from: number, to: number): void => {
    for (let tick = from; tick <= to; tick++) party.step(tick, { closeLanes: (lanes) => void closings.push(lanes) });
  };
  return { things, own, plan, closings, run, watch: (is: boolean) => (isWatched = is), up: () => things.filter((thing) => !thing.isAway).length };
}
const MINUTE = TICKS_PER_GAME_MINUTE;

describe("given the street of the week's block party", () => {
  it("when the day goes by with nobody looking, then no barrier stands before it, its own stand across both ends while it lasts, none of the other street's, and none after it", () => {
    const { own, plan, closings, run, up } = street();
    run(plan.from - 180 * MINUTE, plan.from - 40 * MINUTE);
    expect(up(), "forty minutes before").toBe(0);
    expect(closings.at(-1), "lanes closed by then").toBe(partyStreets()[plan.street]!.lanes);
    run(plan.from - 40 * MINUTE, plan.from);
    expect(own.every((thing) => !thing.isAway && !thing.isDown), "its own stand").toBe(true);
    expect(up(), "and no other").toBe(PER_STREET);
    run(plan.from, plan.until + 30 * MINUTE);
    expect(up(), "after it").toBe(0);
    expect(closings.at(-1), "open again").toHaveLength(0);
  });

  it("when somebody looks all the time, then they go up all the same before the first guest comes, swung up in his sight, and are gone when the street opens", () => {
    const { own, plan, run, watch, up } = street();
    watch(true);
    run(plan.from - 120 * MINUTE, plan.from - 15 * MINUTE);
    expect(up(), "a quarter of an hour before").toBe(0);
    run(plan.from - 15 * MINUTE, plan.from);
    expect(own.every((thing) => !thing.isAway && thing.swung), "as it begins").toBe(true);
    run(plan.from, plan.until + 10 * MINUTE);
    expect(up(), "ten minutes after it").toBe(PER_STREET);
    run(plan.until + 10 * MINUTE, plan.until + 25 * MINUTE);
    expect(up(), "as the street opens").toBe(0);
  });

  it("when one is knocked over during the party, then it lies there until the party is over and is then gone", () => {
    const { own, plan, run } = street();
    run(plan.from - 40 * MINUTE, plan.from);
    own[0]!.isDown = true;
    run(plan.from, plan.until - MINUTE);
    expect(own[0], "lies there").toMatchObject({ isDown: true, isAway: false });
    run(plan.until, plan.until + 30 * MINUTE);
    expect(own[0]!.isAway, "gone").toBe(true);
  });

  it("when the clock is set by hand into the middle of the party and on to the next day, watched or not, then the barriers stand at once and are gone at once", () => {
    const { plan, run, watch, up } = street();
    watch(true);
    run(plan.from - 5 * TICKS_PER_GAME_HOUR, plan.from - 5 * TICKS_PER_GAME_HOUR);
    run(plan.from + TICKS_PER_GAME_HOUR, plan.from + TICKS_PER_GAME_HOUR);
    expect(up(), "in the middle of it").toBe(PER_STREET);
    run(plan.until + 12 * TICKS_PER_GAME_HOUR, plan.until + 12 * TICKS_PER_GAME_HOUR);
    expect(up(), "the next day").toBe(0);
  });
});
