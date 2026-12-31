import { describe, expect, it } from "vitest";
import { NEED, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { dayOf } from "./civilian-clock.ts";
import { isAsleep, isNightIn } from "./society-awake.ts";
import { stayInTogether } from "./society-nights-in.ts";
import { newCast, societyMap } from "./society-scenes.test-util.ts";
import { intAt, needsWith, placeIn, stageResident } from "./society.test-util.ts";

const HOME = placeIn(societyMap, "Rowhome A1-1");
const NEXT_DOOR = placeIn(societyMap, "Rowhome A1-2");

/** A couple who live at `HOME`, both at `place` at `hour`, on the first day from the cast's that is (`wanted`) or is not their evening in. */
function couple(hour: number, wanted: boolean, place = NEXT_DOOR, needs = needsWith({})) {
  const cast = newCast(hour);
  const { state, resident, neighbour } = cast;
  let { tick } = cast;
  while (isNightIn(state, resident, neighbour, dayOf(tick, state.startHour)) !== wanted) tick += TICKS_PER_GAME_DAY;
  for (const [one, other] of [[resident, neighbour], [neighbour, resident]] as const) {
    stageResident(state, one, { place, home: HOME, tick, needs });
    state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.partner] = other;
  }
  state.scratchNeeds.set(needs);
  return { state, tick, pair: [resident, neighbour] as const };
}

describe("given a couple who are both out in the evening", () => {
  it("when it is their evening in and each is done with what she did, then both go home, each without asking the other", () => {
    const { state, tick, pair } = couple(18, true);
    for (const person of pair) {
      expect(stayInTogether(state, person, NEXT_DOOR, tick), "goes").toBe(true);
      expect(intAt(state, person, RESIDENT_INT.place), "where to").toBe(HOME);
      expect(intAt(state, person, RESIDENT_INT.legPurpose), "to put her feet up").toBe(NEED.rest);
    }
  });

  it("when it is any other evening, or noon, or she is hungry, or they have parted, then she does as she likes", () => {
    const other = couple(18, false);
    expect(stayInTogether(other.state, other.pair[0], NEXT_DOOR, other.tick), "another evening").toBe(false);
    const noon = couple(12, true);
    expect(stayInTogether(noon.state, noon.pair[0], NEXT_DOOR, noon.tick), "at noon").toBe(false);
    const hungry = couple(18, true, NEXT_DOOR, needsWith({ [NEED.food]: 0.9 }));
    expect(stayInTogether(hungry.state, hungry.pair[0], NEXT_DOOR, hungry.tick), "hungry").toBe(false);
    const parted = couple(18, true);
    parted.state.ints[parted.pair[1] * RESIDENT_INT_STRIDE + RESIDENT_INT.home] = NEXT_DOOR;
    expect(stayInTogether(parted.state, parted.pair[0], NEXT_DOOR, parted.tick), "living apart").toBe(false);
  });
});

describe("given a couple who are both in for the night", () => {
  it("when it is their evening in, then neither goes to bed before eleven, and on any other evening both are asleep by half past ten", () => {
    for (const isTheirs of [true, false]) {
      const { state, tick, pair } = couple(19, isTheirs, HOME);
      for (const [one, other] of [pair, [pair[1], pair[0]]] as const) {
        stageResident(state, one, { place: HOME, home: HOME, tick, nextDecision: tick + TICKS_PER_GAME_DAY, purpose: NEED.rest });
        state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.partner] = other;
      }
      const asleepAt = (hours: number): string => pair.map((person) => isAsleep(state, person, tick + hours * TICKS_PER_GAME_HOUR)).join();
      expect(asleepAt(3.5), `asleep at half past ten, their evening: ${isTheirs}`).toBe(isTheirs ? "false,false" : "true,true");
      expect(asleepAt(4.5), "asleep at half past eleven").toBe("true,true");
    }
  });

  it("when the evening goes by, then they are up and asleep together, minute by minute, and two who only share the house are not", () => {
    const { state, tick, pair } = couple(19, true, HOME);
    const apart = (): number => {
      let ticks = 0;
      for (let at = tick; at < tick + 14 * TICKS_PER_GAME_HOUR; at++) if (isAsleep(state, pair[0], at) !== isAsleep(state, pair[1], at)) ticks++;
      return ticks;
    };
    for (const person of pair) stageResident(state, person, { place: HOME, home: HOME, tick, nextDecision: tick + TICKS_PER_GAME_DAY, purpose: NEED.rest });
    for (const [one, other] of [pair, [pair[1], pair[0]]] as const) state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.partner] = other;
    expect(apart(), "ticks with one of the couple asleep and the other up").toBe(0);
    for (const person of pair) state.ints[person * RESIDENT_INT_STRIDE + RESIDENT_INT.partner] = -1;
    expect(apart(), "ticks so for two housemates").toBeGreaterThan(0);
  });
});
