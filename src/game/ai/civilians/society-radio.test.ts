import { describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { packCity, takeCity } from "./city-snapshot.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { dayOf } from "./civilian-clock.ts";
import { NEWS, NO_PLACE, PURPOSE, RADIO_BLOCKS, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { historyLines, moodOf } from "./civilian-mood.ts";
import { EVENT_CODE, MOOD } from "./civilian-names.ts";
import { holderOf } from "./civilian-roles.ts";
import { runTicks, tickOfHour } from "./civilian-run.test-util.ts";
import type { CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { SIGN } from "./feed-shown.ts";
import { isRadioDark, isSignUp, lowerSign, radioHome, radioRole, raiseSign } from "./feed-signs.ts";
import { NOBODY } from "./dog-table.ts";
import { learn, memoryAt } from "./rumor-memory.ts";
import { RUMOR } from "./rumor-table.ts";
import { radioLine } from "./rumor-words.ts";
import { hostOnAir, isAsleep } from "./society-awake.ts";
import { befriend } from "./society-day.ts";
import { sideOf, storyOnAir, takeSides } from "./society-radio.ts";
import { putNews } from "./society-rumors.ts";
import { intAt, stageResident } from "./society.test-util.ts";
import { createCityState } from "./society.ts";

const map = buildOpenWorldMap(layOutLots());
/** Far more evenings than any of the neighbors' doings waits for. */
const EVENINGS = 80;

/** A city of 150 with everybody at home and Dee at her mast at `tick`. */
function atHome(state: CityState, tick: number): void {
  const host = holderOf(state, radioRole(state));
  for (let resident = state.cast.length; resident < state.capacity; resident++) {
    if (intAt(state, resident, RESIDENT_INT.alive) === 1) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.nextDecisionTick] = tick + TICKS_PER_GAME_HOUR;
  }
  const home = radioHome(state);
  stageResident(state, host, { place: home, home, tick, age: 38, purpose: PURPOSE.midnightShow, nextDecision: tick + TICKS_PER_GAME_HOUR });
}

const neighbours = (state: CityState): number[] => Array.from({ length: state.capacity }, (_, resident) => resident);

describe("given the people who hear the pirate radio", () => {
  const state = createCityState(1, map, 150);
  const host = holderOf(state, radioRole(state));
  const sides = neighbours(state).map((resident) => sideOf(state, resident, host, 0));

  // mutation: sed -i 's/^  return taste + GOOD_WILL - sleepLost/  return GOOD_WILL - sleepLost/' src/game/ai/civilians/society-radio.ts
  it("when they take sides, then there are people on both, and those for it are the more reckless and sociable, those against it the more anxious and orderly", () => {
    const tasteOf = (side: number): number => {
      const camp = neighbours(state).filter((resident) => sides[resident] === side);
      expect(camp.length, `people on side ${side}`).toBeGreaterThan(3);
      const of = (resident: number): number => traitOf(state, resident, TRAIT.thrill) + traitOf(state, resident, TRAIT.sociability) - traitOf(state, resident, TRAIT.neuroticism) - traitOf(state, resident, TRAIT.discipline);
      return camp.reduce((sum, resident) => sum + of(resident), 0) / camp.length;
    };
    expect(tasteOf(1) - tasteOf(-1)).toBeGreaterThan(0.5);
  });

  // mutation: sed -i 's/ + (isEarly ? TIRED : 0)//' src/game/ai/civilians/society-radio.ts
  it("when everybody's shift at the bodega begins at six and not at two in the afternoon, then nobody likes it more for that, and some like it less", () => {
    const sidesAt = (shiftStart: number): number[] => {
      const city = createCityState(1, map, 150);
      for (const resident of neighbours(city)) {
        city.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.work] = map.places.findIndex((place) => place.name === PLACE_NAMES.bodega);
        city.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.shiftStart] = shiftStart;
      }
      return neighbours(city).map((resident) => sideOf(city, resident, host, 0));
    };
    const rested = sidesAt(14);
    const tired = sidesAt(6);
    expect(tired.filter((side, resident) => side > rested[resident]!).length, "warmed to it").toBe(0);
    expect(tired.filter((side, resident) => side < rested[resident]!).length, "cooled on it").toBeGreaterThan(0);
  });

  // mutation: sed -i 's/ + (bondOf(state, resident, host) > 0 ? FRIENDLY : 0)//' src/game/ai/civilians/society-radio.ts
  it("when somebody against it becomes the host's friend, then she is against it no more", () => {
    const foes = neighbours(state).filter((resident) => sides[resident] === -1);
    for (const foe of foes) befriend(state, foe, host, 40, 10);
    expect(foes.filter((foe) => sideOf(state, foe, host, 0) === -1).length, "still against it").toBeLessThan(foes.length);
  });
});

describe("given the pirate radio comes on in the city's first night", () => {
  const state = createCityState(9, map, 300);
  runTicks(state, tickOfHour(state, 1, 1) + 1);

  // mutation: sed -i 's/ block === state.index.blockOf\[home\])/ block >= 0)/' src/game/ai/civilians/society-radio.ts
  it("when an hour of it has passed, then people of the north-west blocks complain of static on their TVs, others stay up for it, and the south-east ones do neither", () => {
    const linesOf = (blocks: readonly number[]): string[] => neighbours(state).filter((resident) => intAt(state, resident, RESIDENT_INT.alive) === 1 && blocks.includes(state.index.blockOf[intAt(state, resident, RESIDENT_INT.home)]!)).map((resident) => historyLines(state, resident).join("; "));
    const near = linesOf(RADIO_BLOCKS);
    expect(near.filter((lines) => lines.includes("went to static")).length, "of A1 and A2 who complain").toBeGreaterThan(3);
    expect(near.filter((lines) => lines.includes("radio show")).length, "of A1 and A2 who stayed up for it").toBeGreaterThan(3);
    const far = linesOf([8]);
    expect(far.length, "control: people of C3").toBeGreaterThan(3);
    expect(far.filter((lines) => lines.includes("static") || lines.includes("radio show")).length, "of C3 who heard it").toBe(0);
  });

  // mutation: sed -i 's/^  return code === EVENT_CODE.staticComplaint ? STATIC_HOLD_TICKS : MOOD_HOLD_TICKS;/  return 9e6;/' src/game/ai/civilians/civilian-names.ts
  it("when the night is over, then the static no longer colors anyone's mood: by noon nobody it reached is annoyed by it", () => {
    runTicks(state, tickOfHour(state, 1, 12) - state.nextTick);
    const complained = neighbours(state).filter((resident) => intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.moodEvent) === EVENT_CODE.staticComplaint);
    expect(complained.filter((resident) => moodOf(state, resident, intAt(state, resident, RESIDENT_INT.moodTick) + 1) === MOOD.annoyed).length, "annoyed just after the static").toBeGreaterThan(3);
    expect(complained.filter((resident) => moodOf(state, resident, state.nextTick - 1) === MOOD.annoyed).length, "of them, still annoyed at noon").toBe(0);
  });
});

/** Calls the police hour of evening after evening, signatures out, until something comes of it; the tick it did. */
function untilPolice(state: CityState, prepare: (tick: number) => void): number {
  for (let day = 1; day < EVENINGS; day++) {
    const tick = tickOfHour(state, day, 22);
    prepare(tick);
    raiseSign(state, radioHome(state), SIGN.petition, tick - 1);
    takeSides(state, tick);
    if (!isSignUp(state, radioHome(state), SIGN.petition, tick)) return tick;
  }
  throw new Error("the police never came");
}

/** Everybody who hears it has an early shift, so there are more against it. */
function tireOut(state: CityState): void {
  for (const resident of neighbours(state)) {
    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.work] = state.index.workplaces[0]!;
    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.shiftStart] = 7;
  }
}

describe("given signatures against the radio and more people against it than for it", () => {
  // mutation: sed -i 's/^  noteEvent(state, host, EVENT_CODE.radioFined, NO_PLACE, tick);$//' src/game/ai/civilians/society-radio.ts
  it("when the police come and nobody is in who would warn her, then she is fined, a notice hangs on her door and the next two nights are silent", () => {
    const state = createCityState(2, map, 150);
    const host = holderOf(state, radioRole(state));
    tireOut(state);
    const purse = intAt(state, host, RESIDENT_INT.purse);
    const tick = untilPolice(state, () => {
      for (const resident of neighbours(state)) if (sideOf(state, resident, host, 0) === 1) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place] = map.places.findIndex((place) => place.name === "Moore St Police Station");
    });
    expect(intAt(state, host, RESIDENT_INT.purse), "her purse").toBeLessThan(purse);
    expect(isSignUp(state, radioHome(state), SIGN.policeNotice, tick), "a notice on the door").toBe(true);
    for (const hours of [2, 26]) {
      atHome(state, tick + hours * TICKS_PER_GAME_HOUR);
      expect(isRadioDark(state, tick + hours * TICKS_PER_GAME_HOUR), `dark ${hours} h later`).toBe(true);
      expect(hostOnAir(state, tick + hours * TICKS_PER_GAME_HOUR), `on the air ${hours} h later`).toBe(NO_PLACE);
    }
    expect(isRadioDark(state, tick + 50 * TICKS_PER_GAME_HOUR), "dark 50 h later").toBe(false);
  });

  // mutation: sed -i 's/^  if (state.ints\[row\]! > 0) state.ints\[row\] = Math.max(0, state.ints\[row\]! - RENT \/ 2);/  state.ints[row]! -= RENT \/ 2;/' src/game/ai/civilians/society-radio.ts
  it("when she already owes four coins, then the fine takes nothing, and a guest still takes the city", () => {
    const state = createCityState(2, map, 150);
    const host = holderOf(state, radioRole(state));
    tireOut(state);
    const purse = host * RESIDENT_INT_STRIDE + RESIDENT_INT.purse;
    state.ints[purse] = -4;
    untilPolice(state, () => {
      for (const resident of neighbours(state)) if (sideOf(state, resident, host, 0) === 1) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place] = map.places.findIndex((place) => place.name === "Moore St Police Station");
    });
    expect(historyLines(state, host).join("; "), "control: she was fined").toContain("fine");
    expect(state.ints[purse], "her purse").toBe(-4);
    // Her purse in a city that has run and whose other rows nobody staged.
    const run = createCityState(2, map, 150);
    runTicks(run, 10);
    run.ints[purse] = state.ints[purse]!;
    expect(typeof takeCity(createCityState(2, map, 150), packCity(run, new Float64Array(0))), "what the guest answers").not.toBe("string");
  });

  // mutation: sed -i 's/^  if (fan !== NO_PLACE \&\& goTo(/  if (fan === -9 \&\& goTo(/' src/game/ai/civilians/society-radio.ts
  it("when a neighbor who likes her is at home, then she runs over to warn her: no fine, and one quiet night", () => {
    const state = createCityState(2, map, 150);
    const host = holderOf(state, radioRole(state));
    tireOut(state);
    const fan = neighbours(state).find((resident) => resident >= state.cast.length && sideOf(state, resident, host, 0) === 1)!;
    const purse = intAt(state, host, RESIDENT_INT.purse);
    const home = intAt(state, fan, RESIDENT_INT.home);
    const tick = untilPolice(state, (at) => stageAtHome(state, fan, home, at));
    expect(intAt(state, fan, RESIDENT_INT.legPurpose), "she is on her way").toBe(PURPOSE.warnRadio);
    expect(intAt(state, fan, RESIDENT_INT.place), "to the radio house").toBe(radioHome(state));
    expect(intAt(state, host, RESIDENT_INT.purse), "her purse").toBe(purse);
    expect(isRadioDark(state, tick + 2 * TICKS_PER_GAME_HOUR), "dark that night").toBe(true);
    expect(isRadioDark(state, tick + 26 * TICKS_PER_GAME_HOUR), "dark the next").toBe(false);
    expect(historyLines(state, host).join("; ")).toContain("brought a warning");
  });
});

/** `resident` rests at home at `tick`, as she was but for where she is. */
function stageAtHome(state: CityState, resident: number, home: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  Object.assign(state.ints, { [base + RESIDENT_INT.place]: home, [base + RESIDENT_INT.legPurpose]: 0, [base + RESIDENT_INT.arriveTick]: tick - 10, [base + RESIDENT_INT.departTick]: tick - 10, [base + RESIDENT_INT.pathCount]: 0, [base + RESIDENT_INT.nextDecisionTick]: tick + 200 });
}

describe("given the show on the air and somebody who climbed up to the mast against it", () => {
  // mutation: sed -i 's/^    lowerSign(state, radioHome(state), SIGN.onAir);$//' src/game/ai/civilians/society-radio.ts
  it("when the hour strikes, then the lamp is out, the show is over for the night, and both lives have it", () => {
    const state = createCityState(1, map, 150);
    const host = holderOf(state, radioRole(state));
    const tick = tickOfHour(state, dayOf(TICKS_PER_GAME_HOUR * 48, state.startHour), 1);
    atHome(state, tick);
    raiseSign(state, radioHome(state), SIGN.onAir, tick - 1);
    expect(hostOnAir(state, tick), "control: she is on the air").toBe(host);
    const foe = state.cast.length;
    stageResident(state, foe, { place: radioHome(state), home: intAt(state, foe, RESIDENT_INT.home), tick, purpose: PURPOSE.pullPlug, nextDecision: tick + 60 });
    takeSides(state, tick);
    expect(isSignUp(state, radioHome(state), SIGN.darkMast, tick), "the mast is dark").toBe(true);
    expect(hostOnAir(state, tick), "on the air").toBe(NO_PLACE);
    expect(historyLines(state, foe).join("; ")).toContain("pulled the plug on Dee Reyes's radio");
    expect(historyLines(state, host).join("; ")).toContain("was cut off mid-show");
  });
});

describe("given two things people talk about on a night with a show, the second known to more of them", () => {
  /** The city in the show's first hour, everybody at home and up; the news in slots 0 and 1. */
  function talkTonight(): { state: CityState; host: number; tick: number; fans: number[]; foes: number[] } {
    const state = createCityState(1, map, 150);
    const host = holderOf(state, radioRole(state));
    const tick = tickOfHour(state, 1, 0);
    atHome(state, tick);
    const others = neighbours(state).slice(state.cast.length).filter((resident) => intAt(state, resident, RESIDENT_INT.alive) === 1);
    // Up for it, and not in bed.
    for (const resident of others) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.legPurpose] = PURPOSE.stoopSit;
    const [first, second, ...rest] = others.filter((resident) => sideOf(state, resident, host, 1) === 0) as [number, number, ...number[]];
    for (const [slot, about] of [first, second].entries()) {
      putNews(state, NEWS.shoplifted, about, 3, tick - 100, rest[0]!);
      for (const knower of rest.slice(1, 6 + slot * 3)) learn(state, knower, { slot, grown: 0, about, from: NOBODY }, tick);
    }
    const on = (side: number): number[] => others.filter((resident) => sideOf(state, resident, host, 1) === side && !isAsleep(state, resident, tick));
    return { state, host, tick, fans: on(1), foes: on(-1) };
  }
  const heard = (state: CityState, resident: number, slot: number, host: number): boolean => [0, 1, 2].some((at) => { const memory = memoryAt(state, resident, at, { slot: -1, grown: 0, about: NOBODY, from: NOBODY }); return memory.slot === slot && memory.from === host; });

  // mutation: sed -i 's/^    const talk = knowers \* worthOf/    const talk = worthOf/' src/game/ai/civilians/society-radio.ts
  // mutation: sed -i 's/ || rumors.get(at, RUMOR.aired) !== 0) continue;/) continue;/' src/game/ai/civilians/society-radio.ts
  // mutation: sed -i 's/ \&\& sideOf(state, resident, host, day) > 0 \&\& !isAsleep/ \&\& !isAsleep/' src/game/ai/civilians/society-radio.ts
  it("when the hours of the show strike, then the host tells the one more know of first and the other next, to those up who are for the show, and the third hour has nothing new", () => {
    const { state, host, tick, fans, foes } = talkTonight();
    expect([fans.length, foes.length].every((count) => count > 2), `control: ${fans.length} for it, ${foes.length} against`).toBe(true);
    const told: (number | undefined)[] = [];
    for (let hour = 0; hour < 3; hour++) {
      const now = tick + hour * TICKS_PER_GAME_HOUR;
      atHome(state, now);
      expect(hostOnAir(state, now), "control: she is on the air").toBe(host);
      takeSides(state, now);
      told.push(storyOnAir(state, now)?.slot);
    }
    expect(told.join(), "the story of each hour").toBe("1,0,");
    expect(fans.filter((fan) => !heard(state, fan, 1, host)).length, "for it, and has not heard").toBe(0);
    expect(foes.filter((foe) => heard(state, foe, 1, host)).length, "against it, and has heard").toBe(0);
  });

  // mutation: sed -i 's/^  if (host === NO_PLACE) return null;/  if (host === -9) return null;/' src/game/ai/civilians/society-radio.ts
  it("when the story is read while she tells it, then it is hers, a size bigger than it was, and off the air there is none", () => {
    const { state, tick } = talkTonight();
    takeSides(state, tick);
    const line = radioLine(state, storyOnAir(state, tick + 5)!);
    expect(line.name).toMatch(/ on the air$/);
    expect(line.line).toMatch(/^Word is, .+ stole something, and .+\.$/);
    lowerSign(state, radioHome(state), SIGN.onAir);
    raiseSign(state, radioHome(state), SIGN.darkMast, tick + 6);
    expect(storyOnAir(state, tick + 7)).toBe(null);
    expect(state.rumors.get(1, RUMOR.aired), "control: told").toBe(tick);
  });
});
