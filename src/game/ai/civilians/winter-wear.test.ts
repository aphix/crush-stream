import { beforeAll, describe, expect, it } from "vitest";
import { Misses } from "../../kernel/misses.test-util.ts";
import { freezesWithin, newWeather, WEATHER_CHOICES, weatherAt } from "../../world/openworld/weather.ts";
import { cityOf, DAY_SECONDS, STEP_SECONDS } from "./busy-city.test-util.ts";
import { tickAt } from "./civilian-clock.ts";
import { CRIME_KIND, EVENT_KIND, FLAG, HISTORY_FIELD, MINUTES_PER_GAME_HOUR, NEED, NEVER_TICK, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { isPerson } from "./crowd-poses.ts";
import { CarsAboard } from "./society-aboard.ts";
import { carSeatOf } from "./society-cars.ts";
import { isOutOfDoors } from "./society-venues.ts";
import { MARK, WEAR } from "./civilian-marks.ts";
import { VISIT_BASE } from "./civilian-names.ts";
import { dressesForCold, HOUSE_CLOTHES, OUTING_WEAR, outingWear, WINTER_WEAR } from "./winter-wear.ts";

/** A city that is mild for two days and freezes in the nights after them. */
const SEED = 7;
const PEOPLE = 200;
const DAYS = 5;
/** The cold the ground begins to freeze at. */
const FREEZING = 0.55;
/** Whoever leaves home is dressed for this many game hours. */
const OUTING_HOURS = 48;
/** A late guest joins every this many seconds. */
const JOINS_EVERY = 200;
/** Of those a late guest sees, the share out for so long that their log no longer tells when they set out: other clothes on his machine until they are next out of sight. */
const FORGOTTEN = 0.005;

const isWinterly = (crowd: CivilianCrowd, resident: number): boolean => (crowd.poses.marks[resident]! & WINTER_WEAR) !== 0;
/** What she put on to go out, as she is drawn. */
const wearOf = (crowd: CivilianCrowd, resident: number): number => crowd.poses.marks[resident]! & OUTING_WEAR;
const isShownPerson = ({ poses }: CivilianCrowd, resident: number): boolean => poses.shown[resident] === 1 && isPerson(poses, resident);

function isInTheStreet({ state }: CivilianCrowd, resident: number, tick: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  if (tick >= state.ints[base + RESIDENT_INT.arriveTick]!) return isOutOfDoors(state, resident);
  return tick >= state.ints[base + RESIDENT_INT.departTick]!;
}

/** Whether `resident` rides in a car by the seats `aboard` has read. */
const isAboard = ({ state }: CivilianCrowd, aboard: CarsAboard, resident: number): boolean => aboard.at(state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.carOwner]!, carSeatOf(state, resident)) === resident;

/** Whether `resident` has just come out of her door with the dog. */
function startsDogWalk({ state }: CivilianCrowd, resident: number, tick: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  return state.ints[base + RESIDENT_INT.legPurpose] === PURPOSE.walkDog && tick < state.ints[base + RESIDENT_INT.arriveTick]!;
}

/** Whether somebody who leaves home in the game hour `minute` is in has to dress for the cold. */
function isColdFrom(minute: number): boolean {
  const hour = Math.floor(minute / MINUTES_PER_GAME_HOUR);
  return freezesWithin(SEED, hour, OUTING_HOURS) || weatherAt(SEED, hour * MINUTES_PER_GAME_HOUR, "auto", newWeather()).snow > 0.1;
}

describe("given a city of two hundred over five days, of which the last ones freeze", () => {
  const changes = new Misses();
  const dogWalkers = new Misses();
  const seen = { dogWalks: 0, aboard: 0, abed: 0, mourning: 0, funeral: 0 };
  const inBed = new Misses();
  const bare = new Misses();
  const apart = new Misses();
  const inFrost = { drawn: 0 };
  const mild = { summer: 0, winter: 0 };
  const guests = { drawn: 0, winterly: 0 };

  beforeAll(() => {
    const crowd = cityOf(PEOPLE, SEED);
    const { state, poses } = crowd;
    const sky = newWeather();
    const before = new Int32Array(state.capacity).fill(-1);
    const aboard = new CarsAboard(state);
    for (let seconds = 0; seconds < DAYS * DAY_SECONDS; seconds += STEP_SECONDS) {
      crowd.step(seconds, [], true);
      crowd.takeStrikes();
      const minute = state.startHour * MINUTES_PER_GAME_HOUR + Math.floor(seconds);
      const { cold } = weatherAt(SEED, minute, "auto", sky);
      aboard.read(tickAt(seconds));
      const joins = seconds % JOINS_EVERY === 0 && seconds > 0;
      const guest = joins ? cityOf(PEOPLE, SEED, crowd.packed()) : null;
      guest?.step(seconds, [], false);
      for (let resident = 0; resident < state.capacity; resident++) {
        const isDrawn = isShownPerson(crowd, resident);
        const rides = isAboard(crowd, aboard, resident);
        const winterly = isWinterly(crowd, resident);
        if (poses.abed[resident] === 1) {
          seen.abed++;
          if ((poses.marks[resident]! & HOUSE_CLOTHES) === 0) inBed.note(`resident ${resident} at ${seconds} s`);
        }
        if (isDrawn && before[resident] === -1 && startsDogWalk(crowd, resident, tickAt(seconds))) {
          seen.dogWalks++;
          if (winterly !== isColdFrom(minute)) dogWalkers.note(`resident ${resident} at ${seconds} s`);
        }
        const wears = wearOf(crowd, resident);
        if (before[resident] !== -1 && (isDrawn || rides) && before[resident] !== wears) changes.note(`resident ${resident} at ${seconds} s${rides ? ", in a car" : ""}: bits ${(before[resident]! ^ wears).toString(2)}`);
        before[resident] = isDrawn || rides ? wears : -1;
        seen.aboard += Number(rides);
        if (!isDrawn) continue;
        seen.mourning += Number((wears & MARK.mourning) !== 0);
        seen.funeral += Number((wears & WEAR.funeral) !== 0);
        if ((poses.marks[resident]! & HOUSE_CLOTHES) !== 0) inBed.note(`resident ${resident}, on her feet, at ${seconds} s`);
        if (cold < FREEZING) mild[winterly ? "winter" : "summer"]++;
        else if (isInTheStreet(crowd, resident, tickAt(seconds))) {
          inFrost.drawn++;
          if (!winterly) bare.note(`resident ${resident} at ${seconds} s, cold ${cold}`);
        }
        if (guest === null || !isShownPerson(guest, resident)) continue;
        guests.drawn++;
        guests.winterly += Number(winterly);
        if (wearOf(guest, resident) !== wears) apart.note(`resident ${resident} at ${seconds} s`);
      }
    }
    expect(poses.count, "people of the city").toBeGreaterThan(PEOPLE / 2);
  });

  // mutation: sed -i 's/^const OUTING_HOURS = 48;/const OUTING_HOURS = 0;/' src/game/ai/civilians/winter-wear.ts
  it("when it freezes, then everybody in the street is in winter clothes, and while it is mild many are not", () => {
    expect(inFrost.drawn, "people drawn in the street in frost").toBeGreaterThan(1000);
    expect(bare.count, bare.report("winter clothes in frost")).toBe(0);
    expect(mild.summer, "people drawn in their own clothes in mild weather").toBeGreaterThan(1000);
  });

  // mutation: sed -i 's/^      if (!isAnew \&\& mayBeInView(state, resident, poses, tick)) continue;$//' src/game/ai/civilians/crowd-placing.ts
  it("when the days go by, then nobody changes clothes while she is drawn or rides in a car: not for the cold, not for a funeral at midnight, not in or out of mourning", () => {
    expect(mild.winter, "control: some wear winter clothes before the frost comes").toBeGreaterThan(1000);
    expect(seen.funeral, "control: steps somebody dressed for a funeral is drawn").toBeGreaterThan(1000);
    expect(seen.mourning, "control: steps somebody in mourning is drawn").toBeGreaterThan(1000);
    expect(seen.aboard, "people in cars").toBeGreaterThan(1000);
    expect(changes.count, changes.report("the same clothes for as long as she is in view")).toBe(0);
  });

  // mutation: sed -i 's/\&\& (newest < 0 || /\&\& (/' src/game/ai/civilians/winter-wear.ts
  it("when somebody comes out with the dog, then she is dressed for the hours after that, not for her last outing", () => {
    expect(seen.dogWalks, "walks with a dog").toBeGreaterThan(30);
    expect(dogWalkers.count, dogWalkers.report("clothes for this walk")).toBe(0);
  });

  // mutation: sed -i 's/= poses.marks\[resident\]! | HOUSE_CLOTHES;/= poses.marks[resident]!;/' src/game/ai/civilians/crowd-placing.ts
  it("when people sleep or sit at their own table, then they have house clothes on, and nobody on her feet has", () => {
    expect(seen.abed, "people in bed or at table").toBeGreaterThan(1000);
    expect(inBed.count, inBed.report("house clothes there and nowhere else")).toBe(0);
  });

  // mutation: sed -i 's/^  const setOut = setOutTick(state, resident, tick);/  const setOut = tick;/' src/game/ai/civilians/winter-wear.ts
  it("when a guest joins late, then everybody drawn has the same clothes on his machine as on the host's, but for one in two hundred at most", () => {
    expect(guests.drawn, "people drawn on both machines").toBeGreaterThan(500);
    expect(guests.winterly, "control: those of them in winter clothes").toBeGreaterThan(100);
    expect(guests.drawn - guests.winterly, "control: those of them in summer clothes").toBeGreaterThan(100);
    expect(apart.count / guests.drawn, apart.report("the host's clothes on a guest's machine")).toBeLessThan(FORGOTTEN);
  });
});

describe("given somebody who left home with the dog before the cold came and is still out by her door", () => {
  it("when her clothes are worked out from the rows, as a guest does, then they are those of when she went out; once she is in, those of now", () => {
    const { state } = cityOf(PEOPLE, SEED);
    const resident = state.cast.length;
    const { ints } = state;
    const base = resident * RESIDENT_INT_STRIDE;
    let turns = TICKS_PER_GAME_HOUR;
    while (dressesForCold(state, turns - TICKS_PER_GAME_HOUR) === dressesForCold(state, turns)) turns += TICKS_PER_GAME_HOUR;
    const went = turns - TICKS_PER_GAME_HOUR;
    const isWarm = (): boolean => (outingWear(state, resident, turns) & WINTER_WEAR) !== 0;
    ints[base + RESIDENT_INT.place] = ints[base + RESIDENT_INT.home]!;
    ints[base + RESIDENT_INT.legPurpose] = PURPOSE.walkDog;
    ints[base + RESIDENT_INT.arriveTick] = went + 10;
    ints[base + RESIDENT_INT.historyHead] = 1;
    ints[base + RESIDENT_INT.history + HISTORY_FIELD.code] = VISIT_BASE + PURPOSE.walkDog;
    ints[base + RESIDENT_INT.history + HISTORY_FIELD.subject] = ints[base + RESIDENT_INT.home]!;
    ints[base + RESIDENT_INT.history + HISTORY_FIELD.tick] = went;
    expect(isWarm(), "out with the dog").toBe(dressesForCold(state, went));
    ints[base + RESIDENT_INT.legPurpose] = NEED.rest;
    expect(isWarm(), "in again").toBe(dressesForCold(state, turns));
  });
});

describe("given somebody at home whose clothes are not those the hour asks for", () => {
  const cases = [
    { it: "when nothing keeps her in view, then she has changed a moment later", flags: 0, atWheel: 0, rides: false, expectedKept: false },
    { it: "when she is in the police's hands, then she keeps them on", flags: FLAG.custody, atWheel: 0, rides: false, expectedKept: true },
    { it: "when she lies hurt, then she keeps them on", flags: FLAG.hurt, atWheel: 0, rides: false, expectedKept: true },
    { it: "when she drives a car about town, then she keeps them on", flags: 0, atWheel: 1, rides: false, expectedKept: true },
    { it: "when she rides in somebody's car, then she keeps them on", flags: 0, atWheel: 0, rides: true, expectedKept: true },
  ] as const;

  for (const testCase of cases) {
    // mutation: sed -i 's/ || atWheel\[resident\] === 1 || (ints\[base + RESIDENT_INT.flags\]! \& (FLAG.custody | FLAG.hurt)) !== 0) return true;/) return true;/; s/^  return ints\[base + RESIDENT_INT.carOwner\] !== NO_PLACE \&\& tick/  return false \&\& tick/' src/game/ai/civilians/crowd-placing.ts
    it(testCase.it, () => {
      const crowd = cityOf(PEOPLE, SEED);
      const { state, poses } = crowd;
      const from = 300;
      crowd.step(from, [], true);
      const tick = tickAt(from);
      const isHome = (resident: number): boolean => {
        const base = resident * RESIDENT_INT_STRIDE;
        return isPerson(poses, resident) && poses.shown[resident] === 0 && state.ints[base + RESIDENT_INT.alive] === 1 && state.ints[base + RESIDENT_INT.place] === state.ints[base + RESIDENT_INT.home] && state.ints[base + RESIDENT_INT.arriveTick]! < tick && state.ints[base + RESIDENT_INT.nextDecisionTick]! > tick + 20;
      };
      const resident = Array.from({ length: poses.count }, (_, at) => at).findIndex(isHome);
      expect(resident, "somebody at home").toBeGreaterThanOrEqual(0);
      const base = resident * RESIDENT_INT_STRIDE;
      state.ints[base + RESIDENT_INT.flags] = state.ints[base + RESIDENT_INT.flags]! | testCase.flags;
      poses.atWheel[resident] = testCase.atWheel;
      if (testCase.rides) {
        state.ints[base + RESIDENT_INT.carOwner] = resident;
        state.ints[base + RESIDENT_INT.departTick] = tick - 10;
        state.ints[base + RESIDENT_INT.arriveTick] = tick + 10;
        state.ints[base + RESIDENT_INT.driveLeaveTick] = NEVER_TICK;
      }
      const right = outingWear(state, resident, tick);
      const wrong = right ^ OUTING_WEAR;
      poses.marks[resident] = (poses.marks[resident]! & ~OUTING_WEAR) | wrong;
      crowd.step(from + STEP_SECONDS, [], true);
      expect(wearOf(crowd, resident), "what she has on").toBe(testCase.expectedKept ? wrong : right);
    });
  }
});

describe("given people the police take to the station's cells", () => {
  // mutation: sed -i 's/^    if ((state.ints\[resident \* RESIDENT_INT_STRIDE + RESIDENT_INT.flags\]! \& FLAG.custody) === 0) poses.marks/    poses.marks/' src/game/ai/civilians/crowd-placing.ts
  it("when they lie down on their bunks, then they keep the clothes they came in", () => {
    const crowd = cityOf(PEOPLE, SEED);
    const { state, poses } = crowd;
    crowd.step(0, [], true);
    for (let resident = state.cast.length; resident < state.cast.length + 6; resident++) {
      const base = resident * RESIDENT_INT_STRIDE;
      state.ints[base + RESIDENT_INT.flags] = state.ints[base + RESIDENT_INT.flags]! | FLAG.wanted;
      state.ints[base + RESIDENT_INT.crimeKind] = CRIME_KIND.mugging;
      crowd.raiseEvent(EVENT_KIND.bust, resident);
    }
    let abed = 0;
    let undressed = 0;
    for (let seconds = STEP_SECONDS; seconds < DAY_SECONDS && abed < 100; seconds += STEP_SECONDS) {
      crowd.step(seconds, [], true);
      for (let resident = 0; resident < poses.count; resident++) {
        if (poses.abed[resident] === 0 || (state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! & FLAG.custody) === 0) continue;
        abed++;
        undressed += Number((poses.marks[resident]! & HOUSE_CLOTHES) !== 0);
      }
    }
    expect(abed, "steps somebody lay in a cell").toBeGreaterThanOrEqual(100);
    expect(undressed, "in house clothes there").toBe(0);
  });
});

describe("given a mild day in a city, its people out in their own clothes", () => {
  // mutation: sed -i 's/this.dressedTick) > DECISION_HZ/this.dressedTick) > 120/' src/game/ai/civilians/crowd-placing.ts
  it("when the clock is moved on by nearly an hour, then everybody drawn is dressed as her outing asks, whatever she had on before", () => {
    const crowd = cityOf(PEOPLE, SEED);
    const { state, poses } = crowd;
    const at = 600;
    for (let seconds = 0; seconds <= at; seconds += STEP_SECONDS) crowd.step(seconds, [], true);
    for (let resident = 0; resident < poses.count; resident++) poses.marks[resident] = poses.marks[resident]! ^ OUTING_WEAR;
    const drawnWrong = (tick: number): number[] => Array.from({ length: poses.count }, (_, resident) => resident).filter((resident) => isShownPerson(crowd, resident) && wearOf(crowd, resident) !== outingWear(state, resident, tick));
    crowd.step(at + STEP_SECONDS, [], true);
    expect(drawnWrong(tickAt(at + STEP_SECONDS)).length, "control: a moment later they still have the other clothes on").toBeGreaterThan(20);
    // A crowd second is a game minute.
    const later = at + MINUTES_PER_GAME_HOUR - 1;
    expect(crowd.skipThrough(later), "the clock is moved").toBe(true);
    crowd.step(later, [], true);
    expect(drawnWrong(tickAt(later)), "drawn in other clothes than her outing asks").toHaveLength(0);
  });

  // mutation: sed -i 's/ || state.weather !== this.dressedWeather;/;/' src/game/ai/civilians/crowd-placing.ts
  it("when the host picks snow, then everybody has winter clothes on at once; when he picks clear weather, then nobody has", () => {
    const crowd = cityOf(PEOPLE, SEED);
    let seconds = 0;
    const live = (until: number): void => {
      for (; seconds < until; seconds += STEP_SECONDS) crowd.step(seconds, [], true);
    };
    const drawn = (): boolean[] => Array.from({ length: crowd.poses.count }, (_, resident) => resident).filter((resident) => isShownPerson(crowd, resident)).map((resident) => isWinterly(crowd, resident));
    live(600);
    expect(drawn().length, "people drawn").toBeGreaterThan(20);
    expect(drawn().filter(Boolean), "in winter clothes on the mild day").toHaveLength(0);
    crowd.raiseEvent(EVENT_KIND.weather, WEATHER_CHOICES.indexOf("snow"));
    live(610);
    expect(drawn().length, "people drawn in the snow").toBeGreaterThan(20);
    expect(drawn().filter((winterly) => !winterly), "in summer clothes in the snow").toHaveLength(0);
    crowd.raiseEvent(EVENT_KIND.weather, WEATHER_CHOICES.indexOf("clear"));
    live(620);
    expect(drawn().filter(Boolean), "in winter clothes once it is clear and mild").toHaveLength(0);
  });
});
