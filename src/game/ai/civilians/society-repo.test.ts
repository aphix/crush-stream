import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { PLACE_NAMES } from "../../world/openworld/openworld-programme.ts";
import { LOT_SPOTS } from "../../world/openworld/repo-lot.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { LAYOUT } from "../../world/openworld/openworld-constants.ts";
import { openWorldGeometry } from "../../world/openworld/openworld-layout.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { buildParkingSpots } from "../../world/openworld/openworld-parking.ts";
import { buildRoadNetwork } from "../../world/openworld/openworld-roads.ts";
import { hourOfDay } from "./civilian-clock.ts";
import { tickAtHour } from "./society-awake.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, FLAG, NO_PLACE, PURPOSE, RENT, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { queueEvents } from "./civilian-events.ts";
import { runTicks } from "./civilian-run.test-util.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { hasLogged } from "./society-custody.ts";
import type { CityState } from "./civilian-state.ts";
import { createCityState } from "./society.ts";
import { intAt, stageResident } from "./society.test-util.ts";
import { tellerOf } from "./civilian-roles.ts";
import { isTowed } from "./society-cars.ts";
import { applyRepoFined, applyRepoLost, isFairGame } from "./society-repo.ts";

const map = buildOpenWorldMap(layOutLots());
const RESIDENTS = 150;
const lot = map.places.findIndex(({ name }) => name === PLACE_NAMES.repoLot);
/** Farther than this (m) from the middle of a space nobody is beside the car in it. */
const BESIDE_M = 12;

/** A city at `hour` of its second day. */
function cityAt(seed: number, hour: number): CityState {
  const state = createCityState(seed, map, RESIDENTS);
  runTicks(state, tickAtHour(state, 1, hour) - state.nextTick);
  return state;
}

/** Rita hooks the car of `resident`; the event has been applied. */
function tow(state: CityState, resident: number): void {
  const now = state.nextTick - 1;
  queueEvents(state, now, [EVENT_KIND.repoed, resident, now / DECISION_HZ]);
  runTicks(state, EVENT_LEAD_TICKS + 1);
}

/** A city in the morning, and somebody whose car Rita has on her hook. */
function oneTowed(): { state: CityState; owner: number } {
  const state = cityAt(1, 9);
  const owner = Array.from({ length: RESIDENTS }, (_, resident) => resident).find((resident) => isFairGame(state, resident) && intAt(state, resident, RESIDENT_INT.carTo) === NO_PLACE)!;
  tow(state, owner);
  expect(isTowed(state, owner), "control: it is hers").toBe(true);
  return { state, owner };
}

describe("given Rita Repo tows a resident's car", () => {
  it("when it is anybody's with a car in the morning, then each pays her at the lot and drives it home, in the end", () => {
    for (const seed of [1, 2]) {
      const state = cityAt(seed, 9);
      const owners: number[] = [];
      for (let resident = state.cast.length; resident < RESIDENTS && owners.length < 6; resident++) {
        const isOnTheRoad = intAt(state, resident, RESIDENT_INT.carTo) !== NO_PLACE;
        if (isFairGame(state, resident) && !isOnTheRoad) owners.push(resident);
      }
      for (const owner of owners) tow(state, owner);
      const towed = owners.filter((owner) => isTowed(state, owner));
      expect(towed.length, `seed ${seed}: cars at the lot`).toBeGreaterThan(3);
      const paid = new Set<number>();
      const drove = new Set<number>();
      for (let tick = 0; tick < 5 * TICKS_PER_GAME_DAY; tick++) {
        const purses = towed.map((owner) => intAt(state, owner, RESIDENT_INT.purse));
        runTicks(state, 1);
        for (const [at, owner] of towed.entries()) {
          const isLeaving = intAt(state, owner, RESIDENT_INT.carPlace) === lot && !isTowed(state, owner);
          if (isLeaving && !drove.has(owner) && intAt(state, owner, RESIDENT_INT.purse) < purses[at]!) paid.add(owner);
        }
        for (const owner of towed) {
          const leavesTheLot = intAt(state, owner, RESIDENT_INT.carPlace) === lot && intAt(state, owner, RESIDENT_INT.carTo) !== NO_PLACE;
          if (!leavesTheLot || drove.has(owner)) continue;
          drove.add(owner);
          expect(intAt(state, owner, RESIDENT_INT.carTo), `seed ${seed}: where ${owner} drives it`).toBe(intAt(state, owner, RESIDENT_INT.home));
          expect(intAt(state, owner, RESIDENT_INT.fromPlace), `seed ${seed}: where ${owner} gets in`).toBe(lot);
        }
      }
      // Whoever died or gave up driving meanwhile has nothing to fetch.
      const owning = towed.filter((owner) => intAt(state, owner, RESIDENT_INT.alive) === 1 && (intAt(state, owner, RESIDENT_INT.flags) & FLAG.hasCar) !== 0);
      expect(owning.filter((owner) => !drove.has(owner)), `seed ${seed}: never came for it`).toHaveLength(0);
      expect([...drove].filter((owner) => !paid.has(owner)), `seed ${seed}: drove off without paying`).toHaveLength(0);
    }
  });

  it("when its owner is up and in, before her own door, then she runs out after the truck as far as a corner and is home again within an hour and a half", () => {
    const state = cityAt(1, 11);
    const homes = map.places.flatMap(({ name }, place) => (name.includes("owhome") ? [place] : []));
    let ran = 0;
    let staged = 0;
    for (const [at, home] of homes.slice(0, 40).entries()) {
      const owner = state.cast.length + at;
      stageResident(state, owner, { place: home, tick: state.nextTick - 1, nextDecision: state.nextTick + TICKS_PER_GAME_HOUR, flags: FLAG.hasCar });
      state.ints.set([home], owner * (state.ints.length / state.capacity) + RESIDENT_INT.carPlace);
      state.ints.set([NO_PLACE], owner * (state.ints.length / state.capacity) + RESIDENT_INT.carTo);
      if (!isFairGame(state, owner)) continue;
      staged++;
      tow(state, owner);
      if (intAt(state, owner, RESIDENT_INT.legPurpose) !== PURPOSE.chaseTruck) continue;
      ran++;
      expect(intAt(state, owner, RESIDENT_INT.place), "back home").toBe(home);
      expect(intAt(state, owner, RESIDENT_INT.arriveTick) - state.nextTick, "ticks till she is home").toBeLessThan(1.5 * TICKS_PER_GAME_HOUR);
      expect(intAt(state, owner, RESIDENT_INT.arriveTick), "she is out for it").toBeGreaterThan(state.nextTick);
    }
    expect(staged, "control: whose car she may tow").toBeGreaterThan(2);
    // One who lives at the very corner the truck passes has nowhere to run to.
    expect(ran, "who ran").toBeGreaterThan(staged / 2);
    expect(hourOfDay(state.nextTick, state.startHour), "control: it is day").toBeLessThan(18);
  });

  it("when the car belongs to whoever has a story of their own, then it is none she may tow; without the story it is", () => {
    const state = cityAt(1, 9);
    const base = state.ints.length / state.capacity;
    const tellers = state.stories.map((_, story) => tellerOf(state, story)).filter((resident) => resident >= 0);
    expect(tellers.length, "control: stories somebody tells").toBeGreaterThan(1);
    const plain = Array.from({ length: RESIDENTS }, (_, resident) => resident).find((resident) => isFairGame(state, resident))!;
    for (const teller of tellers) {
      state.ints[teller * base + RESIDENT_INT.flags] = (state.ints[teller * base + RESIDENT_INT.flags]! & ~FLAG.cast) | FLAG.hasCar;
      state.ints[teller * base + RESIDENT_INT.home] = intAt(state, plain, RESIDENT_INT.home);
      expect(isFairGame(state, teller), `the car of ${teller}`).toBe(false);
    }
    expect(isFairGame(state, plain), "control: from the same house").toBe(true);
  });
});

describe("given the walk map", () => {
  it("when somebody fetches a car from Rita's lot, then the node she gets in by is beside the lot's kerb, not in the middle of the block", () => {
    const spots = buildParkingSpots(buildRoadNetwork(openWorldGeometry(LAYOUT)));
    const nodes = [...map.places[lot]!.kerbNodes!];
    expect(nodes).toHaveLength(LOT_SPOTS.length);
    for (const [at, node] of nodes.entries()) {
      const spot = LOT_SPOTS[at]!;
      expect(hypot2(map.graph.nodeX[node]! - spots.x[spot]!, map.graph.nodeZ[node]! - spots.z[spot]!), `from space ${spot} (m)`).toBeLessThan(BESIDE_M);
    }
  });

  it("when it comes off the hook on the way, then nobody has to go to the lot for it: it stands at its owner's again", () => {
    const { state, owner } = oneTowed();
    applyRepoLost(state, owner);
    expect(isTowed(state, owner)).toBe(false);
    expect(intAt(state, owner, RESIDENT_INT.carPlace)).toBe(intAt(state, owner, RESIDENT_INT.home));
  });

  it("when the police stop her, then she pays no more than she has, and her log tells of it", () => {
    const { state, owner: rita } = oneTowed();
    for (const [has, left] of [[3, 0], [RENT, RENT / 2], [-4, -4]] as const) {
      state.ints[rita * RESIDENT_INT_STRIDE + RESIDENT_INT.purse] = has;
      applyRepoFined(state, rita, state.nextTick);
      expect(intAt(state, rita, RESIDENT_INT.purse), `she had ${has}`).toBe(left);
    }
    expect(hasLogged(state, rita, EVENT_CODE.repoFined, 0)).toBe(true);
  });
});
