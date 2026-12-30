import { describe, expect, it } from "vitest";
import { Misses } from "../../kernel/misses.test-util.ts";
import { COURSE_WEATHERS, fallsFrozen, freezesWithin, newWeather, WEATHER_CHOICES, weatherAt, type Weather } from "./weather.ts";

const HOUR = 60;
const DAY = 24 * HOUR;
/** Noon of the first day anybody sees: until then it is clear. */
const FIRST_NOON = DAY + DAY / 2;
const DAYS = 30;
const SEEDS = Array.from({ length: 40 }, (_, at) => (at + 1) * 7919);
const KINDS = Object.keys(newWeather()) as (keyof Weather)[];

type Spell = { from: number; to: number; rain: number; storm: number; fog: number };

/** Every stretch of rain or fog of one city between two game minutes, with the most of each it had. */
function spellsOf(seed: number, from: number, to: number): Spell[] {
  const now = newWeather();
  const spells: Spell[] = [];
  let open: Spell | null = null;
  for (let minute = from; minute < to; minute++) {
    weatherAt(seed, minute, "auto", now);
    if (now.rain === 0 && now.fog === 0) {
      open = null;
      continue;
    }
    if (open === null) spells.push((open = { from: minute, to: minute, rain: 0, storm: 0, fog: 0 }));
    open.to = minute;
    for (const kind of ["rain", "storm", "fog"] as const) open[kind] = Math.max(open[kind], now[kind]);
  }
  return spells;
}

const allSpells = SEEDS.flatMap((seed) => spellsOf(seed, FIRST_NOON, FIRST_NOON + DAYS * DAY));
const minutesOf = (spells: readonly Spell[]): number => spells.reduce((sum, spell) => sum + spell.to - spell.from + 1, 0);
const ALL_MINUTES = SEEDS.length * DAYS * DAY;

describe("given two machines in one room, each working out the weather from the city's seed and clock", () => {
  // mutation: sed -i 's/  const key = mix(seed ^ SALT.spell, stretch);/  const key = mix(SALT.spell, stretch);/' src/game/world/openworld/weather.ts
  it("when one has lived the days through and the other joins at that minute, then both have the same weather, and a city of another seed has other weather", () => {
    const lived = newWeather();
    const joined = newWeather();
    const elsewhere = newWeather();
    const misses = new Misses();
    let different = 0;
    for (let minute = 0; minute < 10 * DAY; minute += 7) {
      weatherAt(SEEDS[0]!, minute, "auto", lived);
      weatherAt(SEEDS[0]!, minute, "auto", Object.assign(joined, { rain: 1, flakes: 1, storm: 1, fog: 1, cover: 1, wind: 1, wet: 1, ice: 1, snow: 1, cold: 1 }));
      weatherAt(SEEDS[1]!, minute, "auto", elsewhere);
      for (const kind of KINDS) if (!Object.is(lived[kind], joined[kind])) misses.note(`${kind} at minute ${minute}: ${lived[kind]} and ${joined[kind]}`);
      if (lived.rain !== elsewhere.rain) different++;
    }
    expect(misses.count, misses.report("the same weather on both")).toBe(0);
    expect(different, "minutes the other city's rain differs").toBeGreaterThan(0);
  });
});

describe("given a month of weather in forty cities", () => {
  // mutation: sed -i 's/^const SPELL_CHANCE = 0.8;/const SPELL_CHANCE = 0.4;/' src/game/world/openworld/weather.ts
  it("when its minutes are counted, then about two thirds are clear", () => {
    const clear = 1 - minutesOf(allSpells) / ALL_MINUTES;
    expect(clear, "share of minutes with neither rain nor fog").toBeGreaterThan(0.6);
    expect(clear, "share of minutes with neither rain nor fog").toBeLessThan(0.72);
  });

  // mutation: sed -i 's/^const LONGEST = 4 \* HOUR;/const LONGEST = 5 * HOUR;/' src/game/world/openworld/weather.ts
  it("when its spells are timed, then each lasts one to four game hours", () => {
    const whole = allSpells.filter((spell) => spell.to < FIRST_NOON + DAYS * DAY - 1);
    const lengths = whole.map((spell) => spell.to - spell.from + 1);
    expect(Math.min(...lengths), "the shortest (game minutes)").toBeGreaterThanOrEqual(HOUR - 2);
    expect(Math.max(...lengths), "the longest (game minutes)").toBeLessThanOrEqual(4 * HOUR + 2);
  });

  // mutation: sed -i 's/^const STORM_CHANCE = 0.12;/const STORM_CHANCE = 0.5;/' src/game/world/openworld/weather.ts
  it("when its thunderstorms are counted, then there are some, at most one spell in six", () => {
    const share = allSpells.filter((spell) => spell.storm > 0).length / allSpells.length;
    expect(share, "share of spells that are thunderstorms").toBeGreaterThan(0.05);
    expect(share, "share of spells that are thunderstorms").toBeLessThan(1 / 6);
  });

  // mutation: sed -i 's/^const FOG_CHANCE = { morning: 0.65, other: 0.03 }/const FOG_CHANCE = { morning: 0.03, other: 0.65 }/' src/game/world/openworld/weather.ts
  it("when its fogs are placed in the day, then four in five begin between three and eight in the morning", () => {
    const fogs = allSpells.filter((spell) => spell.fog > 0);
    const early = fogs.filter((spell) => spell.from % DAY >= 3 * HOUR && spell.from % DAY < 8 * HOUR + 1);
    expect(fogs.length, "fogs").toBeGreaterThan(100);
    expect(early.length / fogs.length, "share that begins in the morning").toBeGreaterThan(0.8);
  });

  // mutation: sed -i 's/^const CLEAR_UNTIL = DAY + DAY \/ 2;/const CLEAR_UNTIL = 0;/' src/game/world/openworld/weather.ts
  it("when its cities open, a game day old, then there is no cloud before their first noon", () => {
    const now = newWeather();
    const misses = new Misses();
    for (const seed of SEEDS) {
      for (let minute = 0; minute < FIRST_NOON; minute += 5) {
        weatherAt(seed, minute, "auto", now);
        if (now.cover > 0 || now.rain > 0 || now.fog > 0 || now.wet > 0) misses.note(`seed ${seed} at minute ${minute}`);
      }
    }
    expect(misses.count, misses.report("a clear first morning")).toBe(0);
    expect(allSpells.length, "spells after it").toBeGreaterThan(0);
  });

  // mutation: sed -i 's/clouds: 30, fill: 12, dry: 80/clouds: 1, fill: 12, dry: 80/' src/game/world/openworld/weather.ts
  it("when it is read minute by minute, then nothing jumps: no value moves more than an eighth in a game minute, and each stays between 0 and 1", () => {
    const before = newWeather();
    const now = newWeather();
    const misses = new Misses();
    for (const seed of SEEDS.slice(0, 10)) {
      weatherAt(seed, FIRST_NOON, "auto", before);
      for (let minute = FIRST_NOON + 1; minute < FIRST_NOON + DAYS * DAY; minute++) {
        weatherAt(seed, minute, "auto", now);
        for (const kind of KINDS) {
          if (!(Math.abs(now[kind] - before[kind]) <= 0.126) || !(now[kind] >= 0 && now[kind] <= 1)) misses.note(`${kind} from ${before[kind]} to ${now[kind]} at minute ${minute} of seed ${seed}`);
          before[kind] = now[kind];
        }
      }
    }
    expect(misses.count, misses.report("smooth weather")).toBe(0);
  });
});

describe("given a month of the cold and the mild spells of forty cities", () => {
  // mutation: sed -i 's/^  out\.flakes = flakesAt(out\.cold);/  out.flakes = 0;/' src/game/world/openworld/weather.ts
  // mutation: sed -i 's/^  out.storm \*= 1 - out.flakes;/  void 0;/' src/game/world/openworld/weather.ts
  it("when what falls is read against the cold, then a mild one is all rain on a street without ice, a cold one glazes the street, a colder one is sleet and the coldest all snow with no thunder in it; most cities have some of it within a week", () => {
    const misses = new Misses();
    const now = newWeather();
    const seen = { mild: 0, glazed: 0, sleet: 0, snow: 0 };
    let citiesInAWeek = 0;
    for (const seed of SEEDS) {
      let isEarly = false;
      for (const spell of spellsOf(seed, FIRST_NOON, FIRST_NOON + DAYS * DAY)) {
        for (let minute = spell.from + 20; minute < spell.to; minute += 10) {
          const { rain, flakes, storm, ice, snow, cold } = weatherAt(seed, minute, "auto", now);
          if (rain === 0) continue;
          if (cold < 0.55) {
            seen.mild++;
            if (flakes !== 0 || ice !== 0) misses.note(`seed ${seed} at ${minute}: ${flakes} snow, ${ice} ice at a cold of ${cold}`);
          } else if (cold > 0.62 && cold < 0.65) {
            seen.glazed++;
            if (!(ice > 0.5 * (1 - snow)) || flakes !== 0) misses.note(`seed ${seed} at ${minute}: ${ice} ice at a cold of ${cold}`);
          } else if (cold > 0.68 && cold < 0.72) {
            seen.sleet++;
            if (!(flakes > 0.1 && flakes < 0.9)) misses.note(`seed ${seed} at ${minute}: ${flakes} snow at a cold of ${cold}`);
          } else if (cold > 0.76) {
            seen.snow++;
            if (flakes !== 1 || storm !== 0) misses.note(`seed ${seed} at ${minute}: ${flakes} snow, ${storm} storm at a cold of ${cold}`);
          }
          isEarly ||= (flakes > 0 || ice > 0.3) && minute < FIRST_NOON + 7 * DAY;
        }
      }
      if (isEarly) citiesInAWeek++;
    }
    expect(misses.count, misses.report("what falls goes by the cold")).toBe(0);
    for (const kind of ["mild", "glazed", "sleet", "snow"] as const) expect(seen[kind], `${kind}: looks`).toBeGreaterThan(20);
    expect(citiesInAWeek, "cities of 40 with frozen weather in their first week").toBeGreaterThan(20);
  });
});

describe("given a city in which it snows for two hours or more, with no more snow for half a day after", () => {
  const snowfall = SEEDS.flatMap((seed) => {
    const spells = spellsOf(seed, FIRST_NOON, FIRST_NOON + DAYS * DAY);
    const middleOf = (spell: Spell): Weather => weatherAt(seed, (spell.from + spell.to) / 2, "auto", newWeather());
    const alone = spells.find((spell) => {
      const lyingBefore = weatherAt(seed, spell.from - 1, "auto", newWeather()).snow;
      const after = spells.filter(({ from }) => from > spell.to && from < spell.to + 13 * HOUR);
      return spell.rain > 0 && middleOf(spell).cold > 0.8 && lyingBefore === 0 && spell.to - spell.from > 2 * HOUR && after.every((other) => middleOf(other).cold < 0.6);
    });
    return alone === undefined ? [] : [{ seed, spell: alone }];
  })[0]!;
  const at = (minute: number): Weather => weatherAt(snowfall.seed, minute, "auto", newWeather());

  // mutation: sed -i 's/melt: 10 \* HOUR/melt: 80/' src/game/world/openworld/weather.ts
  // mutation: sed -i 's/let near = stretch - LINGERS;/let near = stretch - 1;/' src/game/world/openworld/weather.ts
  // mutation: sed -i 's/^  out.wet \*= 1 - out.snow;/  void 0;/' src/game/world/openworld/weather.ts
  it("when an hour of it has fallen, then it covers the ground, where no water shows; it is still there five hours after the last flake and gone after twelve, never deeper from one hour to the next", () => {
    const { from, to } = snowfall.spell;
    expect(at(from + 5).snow, "five minutes in").toBeLessThan(0.1);
    expect(at(from + 62).snow, "an hour in").toBeGreaterThan(0.95);
    expect(at(from + 62).wet, "water an hour in").toBeLessThan(0.05);
    expect(at(to + 5 * HOUR).snow, "five hours after").toBeGreaterThan(0.4);
    expect(at(to + 12 * HOUR).snow, "twelve hours after").toBe(0);
    for (let hour = 0; hour < 12; hour++) expect(at(to + (hour + 1) * HOUR).snow, `${hour + 1} hours after`).toBeLessThanOrEqual(at(to + hour * HOUR).snow);
  });
});

describe("given a dry street when it begins to rain", () => {
  const seed = SEEDS.find((candidate) => spellsOf(candidate, FIRST_NOON, FIRST_NOON + DAY)[0]?.rain)!;
  const spell = spellsOf(seed, FIRST_NOON, FIRST_NOON + DAY)[0]!;
  const wetAt = (minute: number): number => weatherAt(seed, minute, "auto", newWeather()).wet;

  // mutation: sed -i 's/fill: 12, dry: 80/fill: 600, dry: 80/' src/game/world/openworld/weather.ts
  it("when a quarter of a game hour has passed, then the ground is wet through", () => {
    expect(wetAt(spell.from - 2), "just before the rain").toBe(0);
    expect(wetAt(spell.from + 5), "five minutes in").toBeGreaterThan(0.2);
    expect(wetAt(spell.from + 15), "fifteen minutes in").toBe(1);
  });

  // mutation: sed -i 's/fill: 12, dry: 80/fill: 12, dry: 5/' src/game/world/openworld/weather.ts
  it("when the rain has stopped, then the ground is still half wet after forty minutes and dry after an hour and a half", () => {
    expect(wetAt(spell.to + 40), "forty minutes after").toBeGreaterThan(0.4);
    expect(wetAt(spell.to + 40), "forty minutes after").toBeLessThan(0.6);
    expect(wetAt(spell.to + 90), "an hour and a half after").toBe(0);
  });
});

describe("given a month of nights and days in forty cities, and somebody who asks what is ahead", () => {
  const FREEZING = 0.55;
  const AHEAD = 30;

  // mutation: sed -i 's/at <= hour + hours; at++/at < hour + 6; at++/' src/game/world/openworld/weather.ts
  it("when any minute of the next thirty hours is at the freezing point or colder, then it is told, and nothing is when all are well over it", () => {
    const now = newWeather();
    const untold = new Misses();
    const wrong = new Misses();
    let cold = 0;
    let mild = 0;
    for (const seed of SEEDS) {
      for (let hour = 0; hour < DAYS * 24; hour += 7) {
        let coldest = 0;
        for (let minute = hour * HOUR; minute <= (hour + AHEAD) * HOUR; minute += 5) coldest = Math.max(coldest, weatherAt(seed, minute, "auto", now).cold);
        const isTold = freezesWithin(seed, hour, AHEAD);
        if (coldest >= FREEZING) cold++;
        if (coldest < FREEZING) mild++;
        if (coldest >= FREEZING && !isTold) untold.note(`city ${seed}, hour ${hour}: ${coldest}`);
        if (coldest < FREEZING - 0.01 && isTold) wrong.note(`city ${seed}, hour ${hour}: ${coldest}`);
      }
    }
    expect(cold, "stretches with frost").toBeGreaterThan(100);
    expect(mild, "stretches without").toBeGreaterThan(100);
    expect(untold.count, untold.report("frost told")).toBe(0);
    expect(wrong.count, wrong.report("no frost told in mild weather")).toBe(0);
  });

  // mutation: sed -i 's/FORCED\[choice\].ice > 0 || //' src/game/world/openworld/weather.ts
  it("when the weathers a player can pick are asked, then sleet, ice and snow lie frozen and the others do not", () => {
    expect(WEATHER_CHOICES.filter(fallsFrozen).join()).toBe("sleet,ice,snow");
  });
});

describe("given a weather the player picked", () => {
  // mutation: sed -i 's/^  if (choice !== "auto") return /  if (choice === "fog") return /' src/game/world/openworld/weather.ts
  it("when any minute of any city is asked, then it is that weather, and its cold is still the hour's", () => {
    const misses = new Misses();
    for (const choice of WEATHER_CHOICES.slice(1)) {
      const first = weatherAt(SEEDS[0]!, FIRST_NOON, choice, newWeather());
      for (const seed of SEEDS) {
        for (let minute = FIRST_NOON; minute < FIRST_NOON + 3 * DAY; minute += 97) {
          const now = weatherAt(seed, minute, choice, newWeather());
          for (const kind of KINDS) if (kind !== "cold" && now[kind] !== first[kind]) misses.note(`${choice}: ${kind} is ${now[kind]} at minute ${minute}`);
          if (now.cold !== weatherAt(seed, minute, "auto", newWeather()).cold) misses.note(`${choice}: cold at minute ${minute}`);
        }
      }
      expect(first.rain > 0, `${choice} rains`).toBe(choice !== "clear" && choice !== "fog");
      expect(first.flakes, `${choice}: the share that falls as snow`).toBe(choice === "snow" ? 1 : choice === "sleet" ? 0.5 : 0);
      expect(first.snow > 0, `${choice} lies`).toBe(choice === "snow" || choice === "sleet");
      expect(first.ice > 0, `${choice} glazes the ground`).toBe(choice === "ice" || choice === "sleet");
      expect(first.fog > 0, `${choice} is foggy`).toBe(choice === "fog");
      expect(first.storm > 0, `${choice} thunders`).toBe(choice === "storm");
    }
    expect(misses.count, misses.report("the picked weather")).toBe(0);
  });
});

describe("given the weathers a course's setup offers", () => {
  // mutation: sed -i 's/filter((choice) => choice !== "clear");/filter((choice) => choice !== "auto");/' src/game/world/openworld/weather.ts
  it("when its first, the clear sky, is picked, then the city still has the weather of its own clock, rain and all", () => {
    let rained = 0;
    const misses = new Misses();
    for (let minute = FIRST_NOON; minute < FIRST_NOON + DAYS * DAY; minute += 30) {
      const own = weatherAt(SEEDS[0]!, minute, "auto", newWeather());
      const picked = weatherAt(SEEDS[0]!, minute, COURSE_WEATHERS[0]!, newWeather());
      if (own.rain > 0) rained++;
      for (const kind of KINDS) if (picked[kind] !== own[kind]) misses.note(`${kind} at minute ${minute}`);
    }
    expect(misses.count, misses.report("the city's weather")).toBe(0);
    expect(rained, "control: half hours of rain").toBeGreaterThan(0);
  });
});
