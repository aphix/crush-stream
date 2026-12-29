import { beforeAll, describe, expect, it } from "vitest";
import { Misses } from "../../kernel/misses.test-util.ts";
import { newWeather, WEATHER_CHOICES, weatherAt } from "../../world/openworld/weather.ts";
import { cityOf, DAY_SECONDS, STEP_SECONDS } from "./busy-city.test-util.ts";
import { tickAt } from "./civilian-clock.ts";
import { EVENT_KIND, MINUTES_PER_GAME_HOUR, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { isPerson } from "./crowd-poses.ts";
import { isOutOfDoors } from "./society-venues.ts";
import { WINTER_WEAR } from "./winter-wear.ts";

/** A city that is mild for two days and freezes in the nights after them. */
const SEED = 7;
const PEOPLE = 200;
const DAYS = 5;
/** The cold the ground begins to freeze at. */
const FREEZING = 0.55;
/** A late guest joins every this many seconds. */
const JOINS_EVERY = 400;
/** Of those a late guest sees, the share out for so long that their log no longer tells when they set out: other clothes on his machine until they are next out of sight. */
const FORGOTTEN = 0.005;

const isWinterly = (crowd: CivilianCrowd, resident: number): boolean => (crowd.poses.marks[resident]! & WINTER_WEAR) !== 0;
const isShownPerson = ({ poses }: CivilianCrowd, resident: number): boolean => poses.shown[resident] === 1 && isPerson(poses, resident);

function isInTheStreet({ state }: CivilianCrowd, resident: number, tick: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  if (tick >= state.ints[base + RESIDENT_INT.arriveTick]!) return isOutOfDoors(state, resident);
  return tick >= state.ints[base + RESIDENT_INT.departTick]!;
}

describe("given a city of two hundred over five days, of which the last ones freeze", () => {
  const changes = new Misses();
  const bare = new Misses();
  const apart = new Misses();
  const inFrost = { drawn: 0 };
  const mild = { summer: 0, winter: 0 };
  const guests = { drawn: 0 };

  beforeAll(() => {
    const crowd = cityOf(PEOPLE, SEED);
    const { state, poses } = crowd;
    const sky = newWeather();
    const before = new Int8Array(state.capacity).fill(-1);
    for (let seconds = 0; seconds < DAYS * DAY_SECONDS; seconds += STEP_SECONDS) {
      crowd.step(seconds, [], true);
      crowd.takeStrikes();
      const { cold } = weatherAt(SEED, state.startHour * MINUTES_PER_GAME_HOUR + Math.floor(seconds), "auto", sky);
      const joins = seconds % JOINS_EVERY === 0 && seconds > 0;
      const guest = joins ? cityOf(PEOPLE, SEED, crowd.packed()) : null;
      guest?.step(seconds, [], false);
      for (let resident = 0; resident < state.capacity; resident++) {
        if (!isShownPerson(crowd, resident)) {
          before[resident] = -1;
          continue;
        }
        const winterly = isWinterly(crowd, resident);
        if (before[resident] !== -1 && before[resident] !== Number(winterly)) changes.note(`resident ${resident} at ${seconds} s`);
        before[resident] = Number(winterly);
        if (cold < FREEZING) mild[winterly ? "winter" : "summer"]++;
        else if (isInTheStreet(crowd, resident, tickAt(seconds))) {
          inFrost.drawn++;
          if (!winterly) bare.note(`resident ${resident} at ${seconds} s, cold ${cold}`);
        }
        if (guest === null || !isShownPerson(guest, resident)) continue;
        guests.drawn++;
        if (isWinterly(guest, resident) !== winterly) apart.note(`resident ${resident} at ${seconds} s`);
      }
    }
    expect(poses.count, "people of the city").toBeGreaterThan(PEOPLE / 2);
  });

  // mutation: sed -i 's/^const OUTING_HOURS = 30;/const OUTING_HOURS = 0;/' src/game/ai/civilians/winter-wear.ts
  it("when it freezes, then everybody in the street is in winter clothes, and while it is mild many are not", () => {
    expect(inFrost.drawn, "people drawn in the street in frost").toBeGreaterThan(1000);
    expect(bare.count, bare.report("winter clothes in frost")).toBe(0);
    expect(mild.summer, "people drawn in their own clothes in mild weather").toBeGreaterThan(1000);
  });

  // mutation: sed -i 's/^      if (!isAnew \&\& mayBeInView(state, resident, poses, tick)) continue;$//' src/game/ai/civilians/crowd-placing.ts
  it("when the days go by, then nobody changes clothes while she is drawn", () => {
    expect(mild.winter, "control: some wear winter clothes before the frost comes").toBeGreaterThan(1000);
    expect(changes.count, changes.report("the same clothes for as long as she is drawn")).toBe(0);
  });

  // mutation: sed -i 's/setOutTick(state, resident, tick), state.startHour/tick, state.startHour/' src/game/ai/civilians/winter-wear.ts
  it("when a guest joins late, then everybody drawn has the same clothes on his machine as on the host's, but for one in two hundred at most", () => {
    expect(guests.drawn, "people drawn on both machines").toBeGreaterThan(500);
    expect(apart.count / guests.drawn, apart.report("the host's clothes on a guest's machine")).toBeLessThan(FORGOTTEN);
  });
});

describe("given a mild day in a city, its people out in their own clothes", () => {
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
