import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../../kernel/constants.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { wrapPi } from "../../kernel/scalar.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { BarkFeed } from "../../engine/engine-audio-barks.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { drawnAt, setAside } from "./civilian-aside.ts";
import { DECISION_HZ, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { LOOK } from "./civilian-crowd-constants.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { cityOf } from "./busy-city.test-util.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";
import { computeTick } from "./civilian-tick.ts";
import { sizeOf } from "./crowd-poses.ts";
import { DOG } from "./dog-table.ts";
import { DEED, DOING, TEMPER, temperOf } from "./dog-temper.ts";
import { createCityState } from "./society.ts";
import { noticeOthers } from "./society-dog-moods.ts";

const PEOPLE = 300;
/** Cities whose dogs together have every temper. */
const CITIES = [0x575c1d, 5, 11];
/** Cities in which small and big ones go for others. */
const SMALL_AND_BIG = [5, 42, 100, 101, 104];
/** Two whose barkers walk the same way at the same hour. */
const WITH_BARKERS = [1, 178];
/** From before the first walk of the day until the last who come after work have gone. */
const FROM = 4 * TICKS_PER_GAME_HOUR;
const STEPS_A_SECOND = 8;
/** A dog has noticed whom it is about, turned to them and run there. */
const TURNED_S = 1;
/** Turned to somebody who moves, by no more than this (rad). */
const ABOUT_AT = 0.6;
/** It barks after somebody it has noticed until they are so far off (m), if it does not tire before. */
const REACH = 16;
const map = buildOpenWorldMap(layOutLots());

/** One dog drawn at something for the whole of a stretch: whom it was turned to, by its end. */
type Scene = { dog: number; temper: number; doing: number; seconds: number };

/** `each` for every dog drawn in a day of `crowd`, with how long (s) it has been doing what it does. */
function watch(crowd: CivilianCrowd, each: (scene: Scene) => void): void {
  const { poses, doing } = crowd.dogs;
  const since = new Float32Array(poses.count);
  const was = new Uint8Array(poses.count);
  for (let step = 0; step < (TICKS_PER_GAME_DAY / DECISION_HZ) * STEPS_A_SECOND; step++) {
    crowd.step(FROM / DECISION_HZ + step / STEPS_A_SECOND, [], true);
    for (let dog = 0; dog < poses.count; dog++) {
      since[dog] = poses.shown[dog] === 1 && doing[dog] === was[dog] ? since[dog]! + 1 / STEPS_A_SECOND : 0;
      was[dog] = doing[dog]!;
      if (poses.shown[dog] === 1) each({ dog, temper: temperOf(crowd.state.dogs.get(dog, DOG.coat)), doing: doing[dog]!, seconds: since[dog]! });
    }
  }
}

/** The bodies about dog `dog` that `isOne`: how far off, and how far (rad) it is turned from them. */
function nearestTo(crowd: CivilianCrowd, dog: number, isOne: (row: number) => boolean): { away: number; turned: number } {
  const { poses } = crowd;
  const own = poses.count + dog;
  let [away, turned] = [Infinity, Math.PI];
  for (let row = 0; row < poses.bodies; row++) {
    if (row === own || poses.shown[row] === 0 || !isOne(row)) continue;
    const [x, z] = [poses.x[row]! - poses.x[own]!, poses.z[row]! - poses.z[own]!];
    if (hypot2(x, z) >= REACH) continue;
    away = Math.min(away, hypot2(x, z));
    turned = Math.min(turned, Math.abs(wrapPi(Math.atan2(x, z) - poses.yaw[own]!)));
  }
  return { away, turned };
}

describe("given a day of three cities with dogs of every temper", () => {
  const crowds = CITIES.map((seed) => newCrowd(map, PEOPLE, seed));

  it("when they come by each other and by cats on the leash, then only barkers bark at dogs and only cat haters at cats, turned to them; the shy hide, and dogs that play bow to each other, neither a barker nor a shy one", () => {
    let behind = 0;
    // Cats are too few to count on one: the next row brings one along.
    const seen = { dogs: 0, hid: 0, bowed: 0 };
    for (const crowd of crowds) {
      const speciesOf = (row: number): number => crowd.poses.look[row]! >>> LOOK.speciesShift;
      watch(crowd, ({ dog, temper, doing, seconds }) => {
        if (seconds < TURNED_S) return;
        if (doing === DOING.barks || doing === DOING.lunges) {
          expect([TEMPER.barker, TEMPER.catHater], `temper of dog ${dog}, which barks`).toContain(temper);
          const { turned } = nearestTo(crowd, dog, (row) => speciesOf(row) === (temper === TEMPER.barker ? SPECIES.dog : SPECIES.cat));
          if (turned > ABOUT_AT) behind++;
          seen.dogs++;
        } else if (doing === DOING.hides) {
          expect(temper, `temper of dog ${dog}, which hides`).toBe(TEMPER.timid);
          seen.hid++;
        } else if (doing === DOING.bows) {
          expect([TEMPER.barker, TEMPER.timid], `temper of dog ${dog}, which plays`).not.toContain(temper);
          const { away, turned } = nearestTo(crowd, dog, (row) => row >= crowd.poses.count && crowd.dogs.doing[row - crowd.poses.count] === DOING.bows);
          expect(away, `dog ${dog} bows: to one so far off (m)`).toBeLessThan(3.5);
          expect(turned, `dog ${dog} bows: turned from it (rad)`).toBeLessThan(ABOUT_AT);
          seen.bowed++;
        }
      });
    }
    expect(behind / seen.dogs, "share of the moments it barks at somebody it is not turned to: they pass close by").toBeLessThan(0.01);
    for (const [what, moments] of Object.entries(seen)) expect(moments, `moments: ${what}`).toBeGreaterThan(STEPS_A_SECOND);
  });

  it("when a cat sits 4 m from one that hates them, then it barks at the cat; when the cat is 12 m off, it does not", () => {
    const state = createCityState(5, map, PEOPLE);
    const { dogs, ints } = state;
    const speciesOf = (one: number): number => ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.species]!;
    const at = { x: 0, z: 0 };
    const did: { near: boolean; far: boolean }[] = [];
    for (let tick = 0; tick < 2 * TICKS_PER_GAME_DAY && did.length < 5; tick++) {
      computeTick(state, tick);
      const cat = Array.from({ length: state.capacity }, (_, one) => one).find((one) => speciesOf(one) === SPECIES.cat && drawnAt(state, one, tick / DECISION_HZ, at));
      const dog = Array.from({ length: dogs.capacity }, (_, one) => one).find((one) => dogs.isWell(one) && dogs.get(one, DOG.out) >= 0 && dogs.get(one, DOG.leashed) === 1 && temperOf(dogs.get(one, DOG.coat)) === TEMPER.catHater && dogs.get(one, DOG.deedUntil) < tick - 100);
      if (cat === undefined || dog === undefined || !drawnAt(state, dogs.get(dog, DOG.out), tick / DECISION_HZ, at)) continue;
      const { x, z } = at;
      const [keptInts, keptDogs] = [ints.slice(), dogs.ints.slice()];
      const barksAtCat = (away: number): boolean => {
        setAside(state, cat, x + away, z, tick);
        noticeOthers(state, dog, tick);
        const barks = dogs.get(dog, DOG.deed) === DEED.bark && dogs.get(dog, DOG.deedWith) === cat && dogs.get(dog, DOG.deedUntil) > tick;
        ints.set(keptInts);
        dogs.ints.set(keptDogs);
        return barks;
      };
      did.push({ near: barksAtCat(4), far: barksAtCat(12) });
    }
    expect(did, "moments a cat could be brought along").toHaveLength(5);
    expect(did.every((one) => one.near), "barks at the one 4 m off").toBe(true);
    expect(did.some((one) => one.far), "barks at the one 12 m off").toBe(false);
  });

  it("when one goes for somebody near by, then its person stands turned to them and hauls: the dog strains at the end of the leash and is back at her legs by the end, a big one later than a small one", () => {
    const took: Record<"small" | "big", number[]> = { small: [], big: [] };
    for (const crowd of SMALL_AND_BIG.map((seed) => newCrowd(map, PEOPLE, seed))) {
      const { poses } = crowd;
      const last = new Map<number, { seconds: number; away: number; most: number; nearest: number }>();
      watch(crowd, ({ dog, doing, seconds }) => {
        const was = last.get(dog);
        if (doing !== DOING.lunges) {
          if (was === undefined) return;
          last.delete(dog);
          // One that stands before her nose it need not strain for.
          if (was.nearest > 2.2) expect(was.most, `dog ${dog}: the farthest it got from her (m)`).toBeGreaterThan(0.7);
          expect(was.away, `dog ${dog}: from her when it is over (m)`).toBeLessThan(0.55);
          const size = sizeOf(poses, poses.count + dog);
          if (size < 0.5) took.small.push(was.seconds);
          else if (size > 0.7) took.big.push(was.seconds);
          return;
        }
        const walker = crowd.state.dogs.get(dog, DOG.out);
        const [x, z] = [poses.x[poses.count + dog]! - poses.x[walker]!, poses.z[poses.count + dog]! - poses.z[walker]!];
        const other = crowd.state.dogs.get(dog, DOG.deedWith);
        const nearest = Math.min(was?.nearest ?? Infinity, hypot2(poses.x[other]! - poses.x[walker]!, poses.z[other]! - poses.z[walker]!));
        last.set(dog, { seconds: seconds + 1 / STEPS_A_SECOND, away: hypot2(x, z), most: Math.max(was?.most ?? 0, hypot2(x, z)), nearest });
        // She is on her way again half a second before it is quite in.
        if (seconds < TURNED_S || crowd.state.dogs.get(dog, DOG.deedUntil) / DECISION_HZ - crowd.crowdSeconds < 0.5) return;
        expect(poses.activity[walker], `what the person of dog ${dog} does`).toBe(ACTIVITY.haulDog);
        expect(poses.speed[walker], `her pace (m/s)`).toBeLessThan(0.05);
      });
    }
    const mean = (of: number[]): number => of.reduce((sum, one) => sum + one, 0) / of.length;
    expect(took.small.length, "small ones that went for somebody").toBeGreaterThan(2);
    expect(mean(took.big), "seconds to haul in a big one").toBeGreaterThan(1.3 * mean(took.small));
  });

  it("when two that bark at each other walk the same way, then neither goes for the same one twice running within two minutes", () => {
    const again: string[] = [];
    let barks = 0;
    for (const crowd of WITH_BARKERS.map((seed) => cityOf(PEOPLE, seed))) {
      const { dogs } = crowd.state;
      const last = new Map<number, { about: number; until: number }>();
      watch(crowd, ({ dog, temper }) => {
        const until = dogs.get(dog, DOG.deedUntil);
        if (temper !== TEMPER.barker || dogs.get(dog, DOG.deed) !== DEED.bark || until <= crowd.crowdSeconds * DECISION_HZ) return;
        const about = dogs.get(dog, DOG.deedWith);
        const before = last.get(dog);
        if (before?.until === until) return;
        barks++;
        if (before?.about === about && crowd.crowdSeconds * DECISION_HZ < before.until + 240) again.push(`dog ${dog} at ${about}, ${crowd.crowdSeconds} s`);
        last.set(dog, { about, until });
      });
    }
    expect(barks, "times one began to bark").toBeGreaterThan(5);
    expect(again, "times it was at the same one again too soon").toEqual([]);
  });

  it("when somebody careful sees a dog or a cat ahead that hers would go for, then she takes another way in good time: she comes no nearer to them, and nobody sees her jump", () => {
    let steered = 0;
    for (const crowd of CITIES.map((seed) => cityOf(PEOPLE, seed))) {
      const { poses, state } = crowd;
      const from = new Map<number, { away: number; until: number; x: number; z: number }>();
      watch(crowd, ({ dog }) => {
        const walker = state.dogs.get(dog, DOG.out);
        const at = from.get(dog);
        if (state.dogs.get(dog, DOG.deed) !== DEED.steered || crowd.crowdSeconds > (at?.until ?? Infinity) || poses.shown[walker] === 0) return void from.delete(dog);
        const other = state.dogs.get(dog, DOG.deedWith);
        const [x, z] = [poses.x[walker]!, poses.z[walker]!];
        const away = hypot2(poses.x[other]! - x, poses.z[other]! - z);
        if (at === undefined) {
          steered++;
          from.set(dog, { away, until: state.dogs.get(dog, DOG.deedUntil) / DECISION_HZ, x, z });
          return;
        }
        expect(away, `the person of dog ${dog}: from whom she steers clear of (m), ${at.away.toFixed(1)} when she saw them`).toBeGreaterThan(Math.min(6, at.away - 2));
        expect(hypot2(x - at.x, z - at.z), `the person of dog ${dog}: metres in an eighth of a second`).toBeLessThan(1);
        Object.assign(at, { x, z });
      });
    }
    expect(steered, "times somebody took another way").toBeGreaterThan(4);
  });

  it("when they are drawn, then there are small, medium and big ones, the big over half as big again as the small, and none changes", () => {
    const sizes = crowds.flatMap(({ poses, state }) => Array.from({ length: state.dogs.capacity }, (_, dog) => poses.count + dog).filter((row) => poses.look[row] !== 0).map((row) => sizeOf(poses, row)));
    expect(new Set(sizes).size, "sizes").toBe(3);
    expect(Math.max(...sizes) / Math.min(...sizes), "the biggest to the smallest").toBeGreaterThan(1.5);
  });
});

describe("given a dog that is drawn barking, its game running at 60 frames a second", () => {
  it("when its barks are heard, then each comes as its mouth opens, one or two a second, and none once it is quiet", () => {
    const crowd = newCrowd(map, PEOPLE, CITIES[0]);
    let dog = -1;
    let seconds = FROM / DECISION_HZ;
    while (dog < 0) {
      crowd.step((seconds += 1 / DECISION_HZ), [], true);
      dog = crowd.dogs.doing.findIndex((doing, at) => doing === DOING.barks && crowd.dogs.poses.shown[at] === 1);
    }
    const feed = new BarkFeed();
    const heardAt: number[] = [];
    const openAt: number[] = [];
    let wasOpen = crowd.dogs.mouths[dog]! > 0;
    const from = seconds;
    const own = { dogs: { poses: crowd.dogs.poses, doing: new Uint8Array(crowd.dogs.poses.count) }, state: crowd.state, get crowdSeconds() { return crowd.crowdSeconds; } };
    let until = Infinity;
    while (seconds < until + 2) {
      crowd.step((seconds += 1 / FRAME_HZ), [], true);
      own.dogs.doing[dog] = crowd.dogs.doing[dog]!;
      if (until === Infinity && crowd.dogs.doing[dog] !== DOING.barks && crowd.dogs.doing[dog] !== DOING.lunges) until = seconds;
      feed.frame(own, { bark: () => void heardAt.push(seconds) });
      const isOpen = crowd.dogs.mouths[dog]! > 0;
      if (isOpen && !wasOpen) openAt.push(seconds);
      wasOpen = isOpen;
    }
    expect(openAt.length / (until - from), "barks a second").toBeGreaterThan(1);
    expect(openAt.length / (until - from), "barks a second").toBeLessThan(2.5);
    for (const at of openAt) expect(Math.min(...heardAt.map((heard) => Math.abs(heard - at))), `a bark heard as the mouth opens at ${at.toFixed(2)} s`).toBeLessThan(0.05);
    expect(Math.max(...heardAt), "the last is heard before it is quiet").toBeLessThanOrEqual(until);
  });
});
