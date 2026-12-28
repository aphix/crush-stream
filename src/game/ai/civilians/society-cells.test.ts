import { beforeAll, describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { cellAt } from "../../world/openworld/openworld-cells.test-util.ts";
import type { Cell } from "../../world/openworld/openworld-cells.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { hourOfDay } from "./civilian-clock.ts";
import { CRIME_KIND, DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, FLAG, NEVER_TICK, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { applyReactionEvents, queueEvents } from "./civilian-events.ts";
import type { CityState } from "./civilian-state.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { fillCellDoors } from "./society-cells.ts";
import { createCityState } from "./society.ts";
import { stageResident } from "./society.test-util.ts";

const map = buildOpenWorldMap(layOutLots());
const station = map.places.findIndex((place) => place.cells !== undefined);
const cells: readonly Cell[] = map.places[station]!.cells!;
const HOME = map.places.findIndex((place) => place.interior === "rowhome" && place.doorNode >= 0);
/** One more than there are cots. */
const TAKEN = 7;
/** They come in this many ticks apart. */
const APART = 90;
/** The cell of each of those with a cot, in the order they come in: the last one fills last, so a player has it to himself until five are held. */
const CELL_BY_TURN: readonly number[] = [0, 1, 0, 1, 2, 2];
/** She is looked at this often (s); nobody walks farther than `STEP_M` in that time. */
const LOOK_S = 0.1;
const STEP_M = 0.16;

type Look = { seconds: number; x: number; z: number; code: number };

/** `TAKEN` people of a city taken in one after another for a game day each, and every one looked at from her arrest until she is out: her looks, where she was seen, and the seconds each cell's door stood open. */
function heldForADay(): { state: CityState; people: number[]; from: number[]; until: number[]; looks: Look[][]; doors: number[][] } {
  const state = createCityState(5, map, 60);
  const first = 2 * TICKS_PER_GAME_HOUR;
  const people = Array.from({ length: TAKEN }, (_, at) => state.cast.length + 3 + at);
  for (const [at, one] of people.entries()) {
    stageResident(state, one, { place: HOME, home: HOME, tick: first, age: 30, flags: FLAG.criminal | FLAG.wanted, nextDecision: first + 2 * TICKS_PER_GAME_DAY });
    queueEvents(state, first + at * APART, [EVENT_KIND.bust, one, (first + at * APART) / DECISION_HZ]);
    applyReactionEvents(state, first + at * APART + EVENT_LEAD_TICKS);
    state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.nextDecisionTick] = first + at * APART + TICKS_PER_GAME_DAY;
    state.hiddenUntilTick[one] = NEVER_TICK;
  }
  const from = people.map((_, at) => (first + at * APART) / DECISION_HZ);
  const until = from.map((seconds) => seconds + TICKS_PER_GAME_DAY / DECISION_HZ);
  const looks: Look[][] = people.map(() => []);
  const doors: number[][] = cells.map(() => []);
  const reading = new ActivityReading();
  const open = new Uint8Array(cells.length);
  for (let look = 0; from[0]! + look * LOOK_S < until[TAKEN - 1]!; look++) {
    const seconds = from[0]! + look * LOOK_S;
    fillCellDoors(state, cells, seconds, open);
    for (let cell = 0; cell < cells.length; cell++) if (open[cell] === 1) doors[cell]!.push(seconds);
    for (const [at, one] of people.entries()) {
      if (seconds < from[at]! || seconds >= until[at]!) continue;
      readActivity(state, one, seconds, reading);
      if (reading.placed) looks[at]!.push({ seconds, x: reading.x, z: reading.z, code: reading.code });
    }
  }
  return { state, people, from, until, looks, doors };
}

describe("given seven people whom the police take in one after another and hold for a day", () => {
  const door = map.places[station]!;
  let held: ReturnType<typeof heldForADay>;
  beforeAll(() => {
    held = heldForADay();
  }, 60_000);

  // mutation: sed -i 's/^const LED_PACE = 1.1;/const LED_PACE = 40;/' src/game/ai/civilians/society-cells.ts
  it("when each comes in and is let out, then she is seen from the station's door to her cell and back to it, and never jumps on the way or in between", () => {
    const jumps: string[] = [];
    for (let at = 0; at < TAKEN - 1; at++) {
      const looks = held.looks[at]!;
      const begin = looks[0]!;
      const end = looks[looks.length - 1]!;
      expect(begin.seconds - held.from[at]!, `${at}: seconds after her arrest she is first seen inside`).toBeCloseTo(EVENT_LEAD_TICKS / DECISION_HZ, 0);
      for (const [when, look] of [["first", begin], ["last", end]] as const) expect(hypot2(look.x - door.doorX, look.z - door.doorZ), `${at}: ${when} seen so far from the station's door (m)`).toBeLessThan(0.4);
      for (let look = 1; look < looks.length; look++) {
        const moved = hypot2(looks[look]!.x - looks[look - 1]!.x, looks[look]!.z - looks[look - 1]!.z);
        if (moved > STEP_M) jumps.push(`${at} at ${looks[look]!.seconds.toFixed(1)} s: ${moved.toFixed(2)} m`);
      }
      const inside = looks.filter((look) => cellAt(cells, look.x, look.z) === CELL_BY_TURN[at]).length / looks.length;
      expect(inside, `${at}: share of her day in cell ${CELL_BY_TURN[at]}`).toBeGreaterThan(0.95);
    }
    expect(jumps.slice(0, 4)).toEqual([]);
  });

  // mutation: sed -i 's/^  const acts = (index + side) % 2 === 0 ? ON_HER_FEET : OFF_HER_FEET;/  const acts = ON_HER_FEET;/' src/game/ai/civilians/society-cells.ts
  it("when two share a cell, then they are never on the same spot, and never both on their feet in it for long", () => {
    for (let cell = 0; cell < cells.length; cell++) {
      const other = new Map(held.looks[CELL_BY_TURN.lastIndexOf(cell)]!.map((look) => [look.seconds.toFixed(1), look]));
      let closest = Infinity;
      let bothUp = 0;
      let both = 0;
      const down: readonly number[] = [ACTIVITY.sit, ACTIVITY.asleep, ACTIVITY.sitDown, ACTIVITY.standUp];
      for (const one of held.looks[CELL_BY_TURN.indexOf(cell)]!) {
        const two = other.get(one.seconds.toFixed(1));
        if (two === undefined || cellAt(cells, one.x, one.z) !== cell || cellAt(cells, two.x, two.z) !== cell) continue;
        both++;
        closest = Math.min(closest, hypot2(one.x - two.x, one.z - two.z));
        if (!down.includes(one.code) && !down.includes(two.code)) bothUp++;
      }
      expect(both, `cell ${cell}: looks at which both are in`).toBeGreaterThan(1000);
      expect(closest, `cell ${cell}: the closest they come (m)`).toBeGreaterThan(0.4);
      expect(bothUp / both, `cell ${cell}: share of the time both are on their feet`).toBeLessThan(0.12);
    }
  });

  // mutation: sed -i 's/^  if (hour >= NIGHT.from || hour < NIGHT.to) return ACT.lie;/  if (hour < 0) return ACT.lie;/' src/game/ai/civilians/society-cells.ts
  it("when it is night, then she lies on her cot, and by day she sits, stands at the bars and paces", () => {
    const codes = (night: boolean): Set<number> => new Set(held.looks[0]!.filter((look) => { const hour = hourOfDay(Math.floor(look.seconds * DECISION_HZ), held.state.startHour); return night ? hour < 6 : hour > 8 && hour < 22; }).map((look) => look.code));
    const night = codes(true);
    expect(night.has(ACTIVITY.asleep), "asleep between midnight and six").toBe(true);
    expect(night.size, "and nothing else then").toBe(1);
    const day = codes(false);
    for (const code of [ACTIVITY.sit, ACTIVITY.idle, ACTIVITY.none]) expect(day.has(code), `activity ${code} some time of the day`).toBe(true);
  });

  // mutation: sed -i 's/ || (outward > -DOOR_PAST \&\& outward < DOOR_BEFORE)//' src/game/ai/civilians/society-cells.ts
  it("when nobody goes in or out, then a cell's door is shut, and it is open whenever somebody passes it", () => {
    for (let cell = 0; cell < cells.length; cell++) {
      const open = new Set(held.doors[cell]!.map((seconds) => seconds.toFixed(1)));
      expect(open.size * LOOK_S, `cell ${cell}: seconds its door stood open for two people in and out`).toBeLessThan(4 * 3);
      for (const at of [cell, cell + cells.length]) {
        const looks = held.looks[at]!;
        for (let look = 1; look < looks.length; look++) {
          if ((cellAt(cells, looks[look]!.x, looks[look]!.z) === cell) === (cellAt(cells, looks[look - 1]!.x, looks[look - 1]!.z) === cell)) continue;
          expect(open.has(looks[look]!.seconds.toFixed(1)), `${at} goes through it at ${looks[look]!.seconds.toFixed(1)} s`).toBe(true);
        }
      }
    }
  });

  // mutation: sed -i 's/ : held < BUNKS_A_CELL \* count ? count - 1 : -1;/ : count - 1;/' src/game/world/openworld/openworld-cells.ts
  it("when there are more than cots, then the one too many is held and not seen", () => {
    expect(held.looks[TAKEN - 1]).toEqual([]);
  });
});

describe("given four muggers taken in on one day, all held until the same morning three nights on", () => {
  const FOUR = 4;
  /** Nobody is drawn nearer to another than this (m): shoulder to shoulder. */
  const APART_M = 0.4;
  const state = createCityState(5, map, 60);
  const first = 2 * TICKS_PER_GAME_HOUR;
  const people = Array.from({ length: FOUR }, (_, at) => state.cast.length + 3 + at);
  for (const [at, one] of people.entries()) {
    stageResident(state, one, { place: HOME, home: HOME, tick: first, age: 30, flags: FLAG.criminal | FLAG.wanted, nextDecision: first + 9 * TICKS_PER_GAME_DAY });
    state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.crimeKind] = CRIME_KIND.mugging;
    queueEvents(state, first + at * APART, [EVENT_KIND.bust, one, (first + at * APART) / DECISION_HZ]);
    applyReactionEvents(state, first + at * APART + EVENT_LEAD_TICKS);
  }
  const out = people.map((one) => state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.nextDecisionTick]! / DECISION_HZ);

  // mutation: sed -i 's/^const RELEASE_GAP_TICKS = 10;/const RELEASE_GAP_TICKS = 0;/' src/game/ai/civilians/society-custody.ts
  it("when they are let out, then they walk to the door one behind another, no two of them in one spot, all between nine and ten", () => {
    const readings = people.map(() => new ActivityReading());
    let nearest = Infinity;
    for (let seconds = Math.min(...out) - 40; seconds < Math.max(...out); seconds += LOOK_S) {
      const there = readings.filter((reading, at) => {
        readActivity(state, people[at]!, seconds, reading);
        return seconds < out[at]! && reading.placed;
      });
      for (const [at, one] of there.entries()) for (const other of there.slice(at + 1)) nearest = Math.min(nearest, hypot2(one.x - other.x, one.z - other.z));
    }
    expect(nearest, "the nearest two of them come (m)").toBeGreaterThan(APART_M);
    for (const seconds of out) expect(hourOfDay(seconds * DECISION_HZ, state.startHour), "the hour one is out").toBe(9);
  });

  // mutation: sed -i 's/^  const side = bunkOfHeld(held, cells.length);/  const side = 0;/' src/game/ai/civilians/society-cells.ts
  it("when they are looked at all through the three nights, then each is always seen in her own cell, and no two on one cot", () => {
    const reading = new ActivityReading();
    const settled = (first + FOUR * APART) / DECISION_HZ + 40;
    for (let seconds = settled; seconds < Math.min(...out) - 40; seconds += 45) {
      const spots = new Set<string>();
      for (const [at, one] of people.entries()) {
        readActivity(state, one, seconds, reading);
        expect(reading.placed, `${at} is seen at ${seconds} s`).toBe(true);
        expect(cellAt(cells, reading.x, reading.z), `${at}'s cell at ${seconds} s`).toBe(CELL_BY_TURN[at]);
        spots.add(`${reading.x.toFixed(2)},${reading.z.toFixed(2)}`);
      }
      expect(spots.size, `spots taken at ${seconds} s`).toBe(FOUR);
    }
  });
});
