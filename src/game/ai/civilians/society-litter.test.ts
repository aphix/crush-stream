import { describe, expect, it } from "vitest";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { serviceKerbs } from "../../world/openworld/openworld-transit.ts";
import { buildCityTransit, isBesideWay, readTruck, TruckClock } from "./city-transit.ts";
import { DECISION_HZ, NEVER_TICK, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { openWorldSignals } from "./civilian-signals.ts";
import type { CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { BIN_ROOM, isGear, LITTER, LITTER_CAP, NO_PIECE, PIECE, PIECE_INTS, SERVICE } from "./litter-table.ts";
import { createCityState } from "./society.ts";
import { dropLitter, litterKindAt, litterNear, takeLitter, tipBins } from "./society-litter.ts";
import { stageResident } from "./society.test-util.ts";

const map = buildOpenWorldMap(layOutLots());
const SEED = 7;

function city(people: number, seed = SEED): CityState {
  return createCityState(seed, map, people, openWorldSignals(), buildCityTransit(map, people));
}

/** How much rubbish lies about: the bat and the stick are none. */
function lying(state: CityState): number {
  let pieces = 0;
  for (let slot = 0; slot < LITTER_CAP; slot++) if (litterKindAt(state, slot) !== NO_PIECE && !isGear(litterKindAt(state, slot))) pieces++;
  return pieces;
}

function run(state: CityState, ticks: number, each?: (tick: number) => void): void {
  for (const end = state.nextTick + ticks; state.nextTick < end; ) {
    const tick = state.nextTick;
    computeTick(state, tick);
    each?.(tick);
  }
}

/** The slots a baseball bat lies in. */
function bats(state: CityState): number[] {
  return Array.from({ length: LITTER_CAP }, (_, slot) => slot).filter((slot) => litterKindAt(state, slot) === LITTER.bat);
}

/** How far (m) the piece in `slot` lies from the middle of the park's court. */
function fromCourt({ litter }: CityState, slot: number): number {
  const court = map.places.find((place) => place.name === "Moore Park Court")!;
  const base = litter.pieceBase + slot * PIECE_INTS;
  return hypot2(litter.ints[base + PIECE.x]! / 100 - court.x, litter.ints[base + PIECE.z]! / 100 - court.z);
}

describe("given the baseball bat at the park's court", () => {
  it("when somebody has taken it, then within the hour another lies there, and never two", () => {
    const state = city(60);
    run(state, TICKS_PER_GAME_HOUR + 1);
    expect(bats(state), "bats lying").toHaveLength(1);
    expect(fromCourt(state, bats(state)[0]!), "from the court's middle (m)").toBeLessThan(16);
    takeLitter(state, bats(state)[0]!);
    run(state, TICKS_PER_GAME_HOUR);
    expect(bats(state), "after it was taken").toHaveLength(1);
    run(state, 5 * TICKS_PER_GAME_HOUR);
    expect(bats(state), "five hours on").toHaveLength(1);
  });

  it("when a player leaves it in a street, then no sweeper, truck or rubbish takes it that day, and the next day it is back at the court", () => {
    const state = city(300);
    run(state, TICKS_PER_GAME_HOUR + 1);
    takeLitter(state, bats(state)[0]!);
    const bin = state.litter.bins;
    const left = dropLitter(state, LITTER.bat, bin[0]! + 1, bin[1]! + 1, state.nextTick);
    for (let piece = 0; piece < 2 * LITTER_CAP; piece++) dropLitter(state, LITTER.can, piece * 2, 500, state.nextTick + 1);
    run(state, TICKS_PER_GAME_DAY - TICKS_PER_GAME_HOUR);
    expect(bats(state).join(), "where it lies most of a day later").toBe(String(left));
    run(state, 2 * TICKS_PER_GAME_HOUR);
    expect(bats(state), "bats lying the next day").toHaveLength(1);
    expect(fromCourt(state, bats(state)[0]!), "from the court's middle (m)").toBeLessThan(16);
  });
});

describe("given a city's litter table", () => {
  // mutation: sed -i 's/^    if (since >= oldest) continue;/    if (since < oldest) continue;/' src/game/ai/civilians/society-litter.ts
  it("when more pieces are dropped than may lie, then the city holds its cap and the oldest are the ones gone", () => {
    const state = city(60);
    const extra = 5;
    for (let piece = 0; piece < LITTER_CAP + extra; piece++) dropLitter(state, LITTER.can, piece * 2, 500, piece);
    expect(lying(state), "pieces lying").toBe(LITTER_CAP);
    for (let piece = 0; piece < LITTER_CAP + extra; piece++) expect(litterNear(state, piece * 2, 500, 0.5) >= 0, `piece ${piece} lies there still`).toBe(piece >= extra);
  });

  // mutation: sed -i 's/^export const LITTER_CAP = 96;/export const LITTER_CAP = 400;/' src/game/ai/civilians/litter-table.ts
  it("when three hundred people live four days in it with every bin full and no truck, then its 96 slots fill and hold, two of them the bat's and the stick's, though more than that were dropped", () => {
    const state = city(300);
    const { litter } = state;
    litter.ints[SERVICE.truck] = NEVER_TICK;
    litter.ints.fill(BIN_ROOM, litter.binBase, litter.pieceBase);
    let most = 0;
    let dropped = 0;
    let before = Int32Array.from(litter.ints);
    run(state, 4 * TICKS_PER_GAME_DAY, () => {
      most = Math.max(most, lying(state));
      for (let slot = 0; slot < LITTER_CAP; slot++) if (litter.ints[litter.pieceBase + slot * PIECE_INTS + PIECE.tick] !== before[litter.pieceBase + slot * PIECE_INTS + PIECE.tick]) dropped++;
      before = Int32Array.from(litter.ints);
    });
    expect(most, "the most that lay at once").toBe(94);
    expect(dropped, "pieces dropped in all").toBeGreaterThan(96);
  });
});

describe("given a Monday evening with a cup every few steps of the street sweeper's way, one on a bench beside it and one a block from it", () => {
  const { spots } = serviceKerbs();
  const evening = (): { state: CityState; laid: number } => {
    const state = city(150);
    // Nobody about: what goes, the sweeper took.
    for (let resident = 0; resident < state.capacity; resident++) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] = 0;
    run(state, (22 - 6) * TICKS_PER_GAME_HOUR);
    for (let slot = 0; slot < LITTER_CAP; slot++) takeLitter(state, slot);
    const ways = state.transit!.sweeps[0]!.ways;
    let laid = 0;
    for (const way of ways) for (let at = 0; at + 1 < way.length; at += 4) if (laid < 40) dropLitter(state, LITTER.cup, way[at]! + 1.5, way[at + 1]! + 1.5, laid++);
    dropLitter(state, LITTER.can, spots.x[state.transit!.sweeps[0]!.spots[0]!]!, spots.z[state.transit!.sweeps[0]!.spots[0]!]!, laid);
    const bench = state.litter.pieceBase + laid * PIECE_INTS;
    state.litter.ints[bench + PIECE.y] = 46;
    dropLitter(state, LITTER.bottle, 0, 0, laid + 1);
    expect(ways.some((way) => isBesideWay(way, 0, 0)), "control: the park's middle is off its way").toBe(false);
    return { state, laid };
  };

  // mutation: sed -i '/^  sweepStreets(state, tick);/d' src/game/ai/civilians/civilian-tick.ts
  // mutation: sed -i 's/ || ints\[base + PIECE.y\]! > 0) continue;/) continue;/' src/game/ai/civilians/society-litter.ts
  it("when the night goes by, seen by nobody, then all that lay beside its way is gone, once the ride by it is over, and the two others lie there", () => {
    const { state, laid } = evening();
    run(state, TICKS_PER_GAME_HOUR);
    expect(lying(state), "an hour on, at its first stop").toBe(laid + 2);
    run(state, 6 * TICKS_PER_GAME_HOUR);
    const { ints, pieceBase } = state.litter;
    expect(Array.from({ length: laid + 2 }, (_, slot) => (ints[pieceBase + slot * PIECE_INTS + PIECE.kind] === NO_PIECE ? "-" : slot)).join("").replaceAll("-", ""), "slots that lie there still").toBe(`${laid}${laid + 1}`);
  });

  // mutation: sed -i 's/transit === null || tick < litter.ints\[SERVICE.sweeper\]! || /transit === null || /' src/game/ai/civilians/city-transit.ts
  it("when the sweeper is out of order that night, then everything lies there in the morning", () => {
    const { state, laid } = evening();
    state.litter.ints[SERVICE.sweeper] = NEVER_TICK;
    run(state, 7 * TICKS_PER_GAME_HOUR);
    expect(lying(state)).toBe(laid + 2);
  });
});

describe("given two instances of a city", () => {
  // mutation: sed -i 's/residentDraws(state.seed, resident, STREAM.litter, 2 \* intAt(state, resident, RESIDENT_INT.decisionCount) + 1)/Math.random/' src/game/ai/civilians/society-litter.ts
  it("when both run a day and a half on one seed and clock, then their litter and bins are the same to the centimetre, and another seed's are not", () => {
    const [one, two, other] = [city(150), city(150), city(150, SEED + 1)];
    for (const state of [one, two, other]) run(state, 1.5 * TICKS_PER_GAME_DAY);
    expect(lying(one), "pieces lying, for something to compare").toBeGreaterThan(10);
    expect(firstMismatch(one.litter.ints, two.litter.ints), "same seed").toBeUndefined();
    expect(firstMismatch(one.litter.ints, other.litter.ints), "another seed").toBeDefined();
  });
});

describe("given a cup on the ground by a bin on the truck's round", () => {
  /** A city whose truck is on a round, the tick it tips a bin of that round, and the bin. */
  function tipping() {
    const state = city(150);
    const transit = state.transit!;
    const clock = new TruckClock();
    for (let tick = 0; tick < 7 * TICKS_PER_GAME_DAY; tick++) {
      if (!readTruck(transit, state.startHour, state.startWeekday, tick / DECISION_HZ, clock)) continue;
      const { tipped } = transit.rounds[clock.round]!;
      const bin = tipped.findIndex((at) => at >= 0 && at <= clock.since && at > clock.since - 1 / DECISION_HZ);
      if (bin >= 0) return { state, tick, bin, x: state.litter.bins[bin * 2]! + 1, z: state.litter.bins[bin * 2 + 1]! };
    }
    throw new Error("no bin was tipped in a week");
  }

  // mutation: sed -i '/^    takeAllNear(state, litter.bins\[bin \* 2\]!, litter.bins\[bin \* 2 + 1\]!, BIN_FOOT);/d' src/game/ai/civilians/society-litter.ts
  it("when the collector has tipped the bin, then the cup is gone and the bin is empty; a tick before, neither", () => {
    const { state, tick, bin, x, z } = tipping();
    const fill = state.litter.binBase + bin;
    dropLitter(state, LITTER.cup, x, z, tick - 100);
    state.litter.ints[fill] = 3;
    tipBins(state, tick - 1);
    expect([litterNear(state, x, z, 0.5) >= 0, state.litter.ints[fill]], "a tick before").toEqual([true, 3]);
    tipBins(state, tick);
    expect([litterNear(state, x, z, 0.5) >= 0, state.litter.ints[fill]], "tipped").toEqual([false, 0]);
  });

  // mutation: sed -i 's/ || tick < litter.ints\[SERVICE.truck\]!//' src/game/ai/civilians/society-litter.ts
  it("when the truck is out of service, then the bin stays as it is", () => {
    const { state, tick, bin, x, z } = tipping();
    dropLitter(state, LITTER.cup, x, z, tick - 100);
    state.litter.ints[state.litter.binBase + bin] = 3;
    state.litter.ints[SERVICE.truck] = tick + 1;
    tipBins(state, tick);
    expect([litterNear(state, x, z, 0.5) >= 0, state.litter.ints[state.litter.binBase + bin]]).toEqual([true, 3]);
  });
});

describe("given a street sweeper alone in the city and a cup two streets off", () => {
  /** Whether the cup is gone after five game hours; `onShift`: his shift begins as he is asked first. */
  function swept(onShift: boolean): boolean {
    const state = city(60);
    for (let resident = 0; resident < state.capacity; resident++) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] = 0;
    const depot = map.places.findIndex((place) => place.name === "Moore Bus Stop");
    const sweeper = state.cast.length + 1;
    stageResident(state, sweeper, { place: depot, tick: 0, work: depot, home: depot, shiftStart: (state.startHour + (onShift ? 0 : 12)) % 24 });
    state.ints[sweeper * RESIDENT_INT_STRIDE + RESIDENT_INT.handTick] = NEVER_TICK;
    const { placeX, placeZ, doorNode } = state.index;
    let target = -1;
    for (let place = 0; place < state.index.placeCount; place++) {
      const metres = hypot2(placeX[place]! - placeX[depot]!, placeZ[place]! - placeZ[depot]!);
      if (target < 0 && doorNode[place]! >= 0 && metres > 90 && metres < 130) target = place;
    }
    const slot = dropLitter(state, LITTER.cup, placeX[target]! + 1, placeZ[target]!, 0);
    run(state, 5 * TICKS_PER_GAME_HOUR);
    return litterKindAt(state, slot) === NO_PIECE;
  }

  // mutation: sed -i '/^  if (!letOut \&\& !isFuneralDay(state, resident, tick) \&\& sweepOn(state, resident, current, tick)) return;/d' src/game/ai/civilians/civilian-plan.ts
  it("when he is on his shift, then he goes there and it is gone", () => {
    expect(swept(true)).toBe(true);
  });

  it("when he is off it, then it lies there still (guard)", () => {
    expect(swept(false)).toBe(false);
  });
});

describe("given a city whose rubbish truck has not run for five days", () => {
  // mutation: sed -i 's/^      if (litter.ints\[litter.binBase + bin\]! >= BIN_ROOM) dropLitter/      if (litter.ints[litter.binBase + bin]! >= 9 * BIN_ROOM) dropLitter/' src/game/ai/civilians/society-litter.ts
  it("when its bins are read, then the busiest are full and no more than full, and litter lies at the foot of a full one", () => {
    const state = city(300);
    const { litter } = state;
    litter.ints[SERVICE.truck] = NEVER_TICK;
    let overflowed = false;
    run(state, 5 * TICKS_PER_GAME_DAY, () => {
      for (let bin = 0; bin * 2 < litter.bins.length && !overflowed; bin++) overflowed = litter.ints[litter.binBase + bin]! >= BIN_ROOM && litterNear(state, litter.bins[bin * 2]!, litter.bins[bin * 2 + 1]!, 0.7) >= 0;
    });
    const fills = Array.from(litter.ints.subarray(litter.binBase, litter.pieceBase));
    expect(Math.max(...fills), "the fullest bin").toBe(BIN_ROOM);
    expect(overflowed, "a piece lay within 0.7 m of a full bin").toBe(true);
  });
});
