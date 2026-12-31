import { describe, expect, it } from "vitest";
import { PartyCalendar } from "../ai/civilians/block-party.ts";
import { DECISION_HZ, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "../ai/civilians/civilian-constants.ts";
import { PREFAB } from "../world/constants.ts";
import { barrierProps, partyStreet, partyThings } from "../world/openworld/party-street.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { partyMusic, StreetParty } from "./street-party.ts";

const CITY = { seed: 5, startHour: 12, startWeekday: 6 };
const ALL = barrierProps().length;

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
  const party = new StreetParty({ parties: new PartyCalendar(CITY) }, ports, () => isWatched);
  const plan = new PartyCalendar(CITY).ofWeek(21 * 24 * TICKS_PER_GAME_HOUR)!;
  const run = (from: number, to: number): void => {
    for (let tick = from; tick <= to; tick++) party.step(tick, { closeLanes: (lanes) => void closings.push(lanes) });
  };
  return { things, plan, closings, run, watch: (is: boolean) => (isWatched = is), up: () => things.filter((thing) => !thing.isAway).length };
}
const MINUTE = TICKS_PER_GAME_MINUTE;

describe("given the party's speaker", () => {
  it("when the clock is before, in and after the party, then it plays in it alone, from where the speaker stands, and not once that is knocked over", () => {
    const parties = new PartyCalendar(CITY);
    const { from, until } = parties.ofWeek(21 * 24 * TICKS_PER_GAME_HOUR)!;
    const lots = layOutLots();
    let stands = true;
    const music = partyMusic(lots, () => stands);
    const at = (tick: number): boolean => music.plays({ parties }, tick / DECISION_HZ);
    expect([at(from - 2), at(from), at(until - 2), at(until)].join()).toBe("false,true,true,false");
    expect(music.place, "no other place's songs").toBe(lots.places.findIndex((place) => place.handouts !== undefined));
    expect(partyThings().some(({ prefab, x, z }) => prefab === PREFAB.partySpeaker && x === music.x && z === music.z), "from the speaker").toBe(true);
    stands = false;
    expect(at(from), "with the speaker down").toBe(false);
  });
});

describe("given the street of the week's block party", () => {
  it("when the day goes by with nobody looking, then no barrier stands before it, all stand across both ends while it lasts, and none after it", () => {
    const { things, plan, closings, run, up } = street();
    run(plan.from - 180 * MINUTE, plan.from - 40 * MINUTE);
    expect(up(), "forty minutes before").toBe(0);
    expect(closings.at(-1), "lanes closed by then").toBe(partyStreet().lanes);
    run(plan.from - 40 * MINUTE, plan.from);
    expect(things.every((thing) => !thing.isAway && !thing.isDown), "all stand").toBe(true);
    run(plan.from, plan.until + 30 * MINUTE);
    expect(up(), "after it").toBe(0);
    expect(closings.at(-1), "open again").toHaveLength(0);
  });

  it("when somebody looks all the time, then they go up all the same before the first guest comes, swung up in his sight, and are gone when the street opens", () => {
    const { things, plan, run, watch, up } = street();
    watch(true);
    run(plan.from - 120 * MINUTE, plan.from - 15 * MINUTE);
    expect(up(), "a quarter of an hour before").toBe(0);
    run(plan.from - 15 * MINUTE, plan.from);
    expect(things.every((thing) => !thing.isAway && thing.swung), "as it begins").toBe(true);
    run(plan.from, plan.until + 10 * MINUTE);
    expect(up(), "ten minutes after it").toBe(ALL);
    run(plan.until + 10 * MINUTE, plan.until + 25 * MINUTE);
    expect(up(), "as the street opens").toBe(0);
  });

  it("when one is knocked over during the party, then it lies there until the party is over and is then gone", () => {
    const { things, plan, run } = street();
    run(plan.from - 40 * MINUTE, plan.from);
    things[0]!.isDown = true;
    run(plan.from, plan.until - MINUTE);
    expect(things[0], "lies there").toMatchObject({ isDown: true, isAway: false });
    run(plan.until, plan.until + 30 * MINUTE);
    expect(things[0]!.isAway, "gone").toBe(true);
  });

  it("when the clock is set by hand into the middle of the party and on to the next day, watched or not, then the barriers stand at once and are gone at once", () => {
    const { plan, run, watch, up } = street();
    watch(true);
    run(plan.from - 5 * TICKS_PER_GAME_HOUR, plan.from - 5 * TICKS_PER_GAME_HOUR);
    run(plan.from + TICKS_PER_GAME_HOUR, plan.from + TICKS_PER_GAME_HOUR);
    expect(up(), "in the middle of it").toBe(ALL);
    run(plan.until + 12 * TICKS_PER_GAME_HOUR, plan.until + 12 * TICKS_PER_GAME_HOUR);
    expect(up(), "the next day").toBe(0);
  });
});
