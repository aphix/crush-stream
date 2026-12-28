import { describe, expect, it } from "vitest";
import { EVENT_KIND, EVENT_LEAD_TICKS, DECISION_HZ, FLAG, JAIL_TICKS, NO_CELL, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { applyReactionEvents, queueEvents } from "./civilian-events.ts";
import type { CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { cellOf, isHeld } from "./society-custody.ts";
import { newCast, societyMap } from "./society-scenes.test-util.ts";
import { placeIn, stageResident } from "./society.test-util.ts";

const NOON = 12;
const HOME = placeIn(societyMap, "Rowhome A1-1");

/** The first `count` generated residents of a city at noon, at one door and wanted. */
function wanted(count: number): { state: CityState; tick: number; people: number[] } {
  const { state, tick, resident } = newCast(NOON);
  const people = Array.from({ length: count }, (_, at) => resident + at);
  for (const one of people) stageResident(state, one, { place: HOME, home: HOME, tick, age: 30, flags: FLAG.criminal | FLAG.wanted, nextDecision: tick + TICKS_PER_GAME_DAY });
  return { state, tick, people };
}

/** The police take `resident` in at `tick`, and the society has heard of it. */
function takeIn(state: CityState, resident: number, tick: number): void {
  queueEvents(state, tick, [EVENT_KIND.bust, resident, tick / DECISION_HZ]);
  applyReactionEvents(state, tick + EVENT_LEAD_TICKS);
}

describe("given people taken in by the police one after another", () => {
  // mutation: sed -i 's/ || (intAt(state, resident, RESIDENT_INT.flags) \& FLAG.custody) === 0) return false;/) return false;/' src/game/ai/civilians/society-custody.ts
  it("when one is asked about, then she is held from her arrest until she is let out, in a cell for as long, and nobody else is", () => {
    const { state, tick, people } = wanted(2);
    const [taken, free] = people as [number, number];
    takeIn(state, taken, tick);
    const asked = [tick - 1, tick, tick + JAIL_TICKS - 1, tick + JAIL_TICKS];
    expect(asked.map((at) => isHeld(state, taken, at)).join(), "held the tick before, at the arrest, the last tick, at the end").toBe("false,true,true,false");
    expect(asked.map((at) => cellOf(state, taken, at)).join(), "her cell at the same ticks").toBe(`${NO_CELL},0,0,${NO_CELL}`);
    expect([isHeld(state, free, tick + 1), cellOf(state, free, tick + 1)].join(), "one still at the door").toBe(`false,${NO_CELL}`);
  });

  // mutation: sed -i 's/^  ints\[base + RESIDENT_INT.cell\] = freeCell(state, struck);$/  ints[base + RESIDENT_INT.cell] = resident;/' src/game/ai/civilians/society-reactions.ts
  it("when the first is let out, then the others keep the cells they are in, and the next one taken in gets the empty one", () => {
    const { state, tick, people } = wanted(4);
    const [first, second, third, last] = people as [number, number, number, number];
    const gap = JAIL_TICKS / 4;
    // The highest number first: a cell goes by who came when, not by who they are.
    takeIn(state, third, tick);
    takeIn(state, second, tick + gap);
    takeIn(state, first, tick + 2 * gap);
    const cells = (at: number): string => [first, second, third, last].map((one) => cellOf(state, one, at)).join();
    expect(cells(tick + 3 * gap), "cells with three held").toBe(`2,1,0,${NO_CELL}`);
    expect(cells(tick + JAIL_TICKS), "once the first is out").toBe(`2,1,${NO_CELL},${NO_CELL}`);
    takeIn(state, last, tick + JAIL_TICKS);
    expect(cells(tick + JAIL_TICKS + EVENT_LEAD_TICKS), "with the next one in").toBe(`2,1,${NO_CELL},0`);
  });
});

describe("given a city of 60 that lives a day with some of its people taken in", () => {
  it("when two machines are asked, then they say the same of everybody, and nobody shares a cell", () => {
    const cities = [wanted(6), wanted(6)];
    for (const { state, tick, people } of cities) for (const [at, one] of people.entries()) queueEvents(state, tick, [EVENT_KIND.bust, one, (tick + at) / DECISION_HZ]);
    const held: string[] = [];
    for (const { state, tick } of cities) {
      let shared = 0;
      let said = "";
      while (state.nextTick < tick + JAIL_TICKS + 60) {
        const now = state.nextTick;
        computeTick(state, now);
        if (now % 20 !== 0) continue;
        const cells: number[] = [];
        for (let resident = 0; resident < state.capacity; resident++) if (isHeld(state, resident, now)) cells.push(cellOf(state, resident, now));
        if (new Set(cells).size !== cells.length) shared++;
        said += `${cells.join()};`;
      }
      expect(shared, "looks at which two shared a cell").toBe(0);
      held.push(said);
    }
    expect(held[0]!.length, "control: some are held").toBeGreaterThan(20);
    expect(held[1], "the second machine").toBe(held[0]);
  });
});
