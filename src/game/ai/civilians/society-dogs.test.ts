import { describe, expect, it } from "vitest";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { wrapPi } from "../../kernel/scalar.ts";
import { LeashArt } from "../../present/leash-art.ts";
import { PARK } from "../../world/openworld/openworld-constants.ts";
import { DOOR, homeFrontages, hasStoop } from "../../world/openworld/openworld-facade-solids.ts";
import { PARK_NAME, PLACE_NAMES } from "../../world/openworld/openworld-programme.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { Stoops } from "../../world/openworld/openworld-stoops.ts";
import { PlaceFootprints } from "../../world/openworld/place-footprints.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { ADULT_AGE } from "./civilian-ages.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, EVENT_KIND, HISTORY_FIELD, HISTORY_FIELDS, HOSPITAL_TICKS, HOURS_PER_GAME_DAY, LOG_LINES, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, SHIFT_FIT_HOURS, SPECIES, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { hourOfDay } from "./civilian-clock.ts";
import { packCity, takeCity } from "./city-snapshot.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { legPose, LegPose } from "./civilian-leg.ts";
import { ageOf, type CityState, isDownAt } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { applyAnswer } from "./civilian-wire.ts";
import { createCrowdPoses } from "./crowd-poses.ts";
import { CrowdWalkers } from "./crowd-walkers.ts";
import { DogPlacing } from "./dog-spot.ts";
import { DOG, NOBODY, playerOwner, STREET } from "./dog-table.ts";
import { DOING } from "./dog-temper.ts";
import { LITTER, LITTER_CAP, PIECE, PIECE_INTS } from "./litter-table.ts";
import { dueTick, walkTicks } from "./civilian-plan.ts";
import { holderOf, roleOf } from "./civilian-roles.ts";
import { tickOfHour } from "./civilian-run.test-util.ts";
import { radioHome, radioRole } from "./feed-signs.ts";
import { keepDogWalk } from "./society-dog-walks.ts";
import { leaveStory } from "./society-heirs.ts";
import { eatFromPlayer, handFedSubject } from "./society-dogs.ts";
import { createCityState } from "./society.ts";
import { shiftStartOf } from "./society-hours.ts";
import { placeIn, stageResident } from "./society.test-util.ts";

const PEOPLE = 150;
/** Seeds whose first days have what the rows look for: a stray taken in on the first, a cat by a dog's way on the second. */
const TAMING_SEED = 2;
const CAT_SEED = 5;
/** The cities whose leashes are looked at. */
const LEASH_CITIES = [CAT_SEED, 1, 3];
/** The cord as `LeashArt` hangs it. */
const LEASH_LENGTH = 2.1;
const CORD_SEGMENTS = 8;
/** The longest frame (s) a cord is swung through whole. */
const FRAME = 1 / 30;
const map = buildOpenWorldMap(layOutLots());

/** Where the dogs meet: the park's west path and the one through its middle cross there. */
const PARK_PLACE = map.places.find((place) => place.name === PARK_NAME)!;
const MEADOW = { x: PARK_PLACE.x + PARK.crossPaths[0], z: PARK_PLACE.z };
const fromMeadow = (at: { x: number; z: number }): number => hypot2(at.x - MEADOW.x, at.z - MEADOW.z);

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** The subjects of `resident`'s log lines of `code`. */
function logged(state: CityState, resident: number, code: number): number[] {
  const first = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.history;
  return Array.from({ length: LOG_LINES }, (_, line) => first + line * HISTORY_FIELDS)
    .filter((line) => state.ints[line + HISTORY_FIELD.code] === code)
    .map((line) => state.ints[line + HISTORY_FIELD.subject]!);
}

/** Whether (x, z), on a building's front, is in its door: no farther along the front from the spot before it than the door is wide. */
function isInDoor(x: number, z: number): boolean {
  return map.places.some((place) => {
    const [sin, cos] = [Math.sin(place.yaw), Math.cos(place.yaw)];
    const across = (x - place.doorX) * sin + (z - place.doorZ) * cos;
    const out = (x - place.doorX) * cos - (z - place.doorZ) * sin;
    return Math.abs(across) <= DOOR.halfWidth + 0.1 && Math.abs(out) < 2;
  });
}

/** The place with a door nearest to place `to`, `home` and `work` apart. */
function nearestTo(state: CityState, to: number, home: number, work: number): number {
  const away = (place: number): number => hypot2(map.places[place]!.x - map.places[to]!.x, map.places[place]!.z - map.places[to]!.z);
  return map.places.map((_, place) => place).filter((place) => state.index.doorNode[place]! >= 0 && place !== home && place !== work).reduce((one, other) => (away(other) < away(one) ? other : one));
}

function crowdOf(seed: number): CivilianCrowd {
  const crowd = newCrowd(map, PEOPLE, seed);
  const stooped = map.places.filter((place) => place.doorNode >= 0 && hasStoop(place));
  crowd.stoops = new Stoops(homeFrontages(stooped), stooped.map((place) => place.doorNode));
  return crowd;
}

const footprints = new PlaceFootprints(map.places.filter((place) => place.storeys > 0), 0);
const isIndoors = (x: number, z: number): boolean => footprints.inside(Float32Array.of(x), Float32Array.of(z), 0);

/** How many segments of the cords `art` draws cross a building's front, in its door and through its wall. */
function frontsCrossed(art: LeashArt): { door: number; wall: number } {
  const matrices = art.mesh.instanceMatrix.array;
  const crossed = { door: 0, wall: 0 };
  for (let segment = 0; segment < art.mesh.count; segment++) {
    const at = segment * 16;
    const [x, z, halfX, halfZ] = [matrices[at + 12]!, matrices[at + 14]!, matrices[at + 8]! / 2, matrices[at + 10]! / 2];
    if (isIndoors(x - halfX, z - halfZ) !== isIndoors(x + halfX, z + halfZ)) crossed[isInDoor(x, z) ? "door" : "wall"]++;
  }
  return crossed;
}

describe("given a city with strays", () => {
  // mutation: sed -i 's/^const TRUSTS_AT = 4;/const TRUSTS_AT = 1;/' src/game/ai/civilians/society-dogs.ts
  it("when somebody takes one in, then it has eaten out of her hand four times, it has a name, follows her off the leash, and her log says so", () => {
    const state = createCityState(TAMING_SEED, map, PEOPLE);
    const { dogs } = state;
    const fedBy = new Map<string, number>();
    const strays = Array.from({ length: dogs.capacity }, (_, dog) => dog).filter((dog) => dogs.isDog(dog) && dogs.get(dog, DOG.owner) === STREET);
    let tamed = -1;
    for (let tick = 0; tick < 7 * TICKS_PER_GAME_DAY && tamed < 0; tick++) {
      const eating = strays.map((dog) => dogs.get(dog, DOG.feeder));
      computeTick(state, tick);
      for (const [at, dog] of strays.entries()) {
        const feeder = eating[at]!;
        if (feeder !== NOBODY && dogs.get(dog, DOG.feeder) === NOBODY) fedBy.set(`${dog} by ${feeder}`, (fedBy.get(`${dog} by ${feeder}`) ?? 0) + 1);
        if (dogs.get(dog, DOG.owner) >= 0) tamed = dog;
      }
    }
    expect(tamed, "a stray that was taken in").toBeGreaterThanOrEqual(0);
    const owner = dogs.get(tamed, DOG.owner);
    expect(fedBy.get(`${tamed} by ${owner}`), "the times it ate out of her hand").toBeGreaterThanOrEqual(4);
    expect(dogs.get(tamed, DOG.name), "its name").toBeGreaterThan(0);
    expect(dogs.get(tamed, DOG.out), "it goes with her").toBe(owner);
    expect(dogs.get(tamed, DOG.leashed), "on a leash").toBe(0);
    expect(logged(state, owner, EVENT_CODE.tookInDog).includes(dogs.get(tamed, DOG.name)), "her log names it").toBe(true);
  });
});

describe("given a player with food in his hand and a stray", () => {
  const PLAYER = 3;
  /** A stray fed by the player `meals` times, `apart` ticks between two of them. */
  function fedStray(meals: number, apart: number): { state: CityState; dog: number } {
    const state = createCityState(TAMING_SEED, map, PEOPLE);
    const { dogs } = state;
    const dog = Array.from({ length: dogs.capacity }, (_, at) => at).find((at) => dogs.isDog(at) && dogs.get(at, DOG.owner) === STREET)!;
    for (let meal = 0; meal < meals; meal++) eatFromPlayer(state, handFedSubject(dog, PLAYER), meal * apart);
    return { state, dog };
  }

  // mutation: sed -i 's/^const TRUSTS_AT = 4;/const TRUSTS_AT = 9;/' src/game/ai/civilians/society-dogs.ts
  it("when it has had four meals hours apart, then it is his and has a name; after three it is still a stray, and four at once are one", () => {
    const hours = TICKS_PER_GAME_DAY / 6;
    const won = fedStray(4, hours);
    expect(won.state.dogs.get(won.dog, DOG.owner), "whose it is").toBe(playerOwner(PLAYER));
    expect(won.state.dogs.get(won.dog, DOG.name), "its name").toBeGreaterThan(0);
    expect(won.state.dogs.get(won.dog, DOG.out), "nobody else has it by the leash").toBe(NOBODY);
    const three = fedStray(3, hours);
    expect(three.state.dogs.get(three.dog, DOG.owner), "after three meals").toBe(STREET);
    const gulped = fedStray(4, 1);
    expect(gulped.state.dogs.get(gulped.dog, DOG.trust), "trust after four meals in two seconds").toBe(1);
  });

  // mutation: sed -i 's/^const HEEL_M = 0.9;/const HEEL_M = 5;/' src/game/ai/civilians/dog-spot.ts
  it("when it is his and he runs down the street, then it keeps by him, and is not drawn once he is off his feet", () => {
    const { state, dog } = fedStray(4, TICKS_PER_GAME_DAY / 6);
    const people = createCrowdPoses(state.capacity);
    const walkers = new CrowdWalkers();
    const dogs = new DogPlacing(state.dogs.capacity);
    let farthest = 0;
    for (let step = 1; step <= 120; step++) {
      walkers.clear();
      walkers.add(3.5 * (step / 20), 0, 3.5, 0, PLAYER);
      dogs.fill(step / 20, state, people, walkers, null);
      if (step > 20) farthest = Math.max(farthest, Math.abs(dogs.poses.x[dog]! - walkers.x[0]!));
    }
    expect(dogs.poses.shown[dog], "drawn beside him").toBe(1);
    expect(farthest, "how far behind it falls (m)").toBeLessThan(2.5);
    walkers.clear();
    dogs.fill(6.05, state, people, walkers, null);
    expect(dogs.poses.shown[dog], "drawn while he drives").toBe(0);
  });
});

describe("given two game days of walks", () => {
  // mutation: sed -i 's/^const CARELESS = 0.42;/const CARELESS = 0;/' src/game/ai/civilians/society-dog-walks.ts
  it("when dogs do their business, then the careful bend down for it and leave nothing, and the careless leave it lying", () => {
    const state = createCityState(TAMING_SEED, map, PEOPLE);
    const { dogs, litter } = state;
    let bagged = 0;
    let left = 0;
    for (let tick = 0; tick < 2 * TICKS_PER_GAME_DAY; tick++) {
      computeTick(state, tick);
      for (let dog = 0; dog < dogs.capacity; dog++) {
        const walker = dogs.get(dog, DOG.out);
        if (!dogs.isDog(dog) || walker < 0 || dogs.get(dog, DOG.messTick) !== tick) continue;
        const isBending = intAt(state, walker, RESIDENT_INT.act) === ACTIVITY.pickUp && intAt(state, walker, RESIDENT_INT.actTick) === tick;
        const isLeft = Array.from({ length: LITTER_CAP }, (_, slot) => litter.pieceBase + slot * PIECE_INTS).some((base) => litter.ints[base + PIECE.kind] === LITTER.mess && litter.ints[base + PIECE.tick] === tick);
        if (isBending) bagged++;
        if (isLeft) left++;
        expect(isBending && isLeft, `dog ${dog} at tick ${tick}: bagged and left`).toBe(false);
      }
    }
    expect(bagged, "times bagged").toBeGreaterThan(0);
    expect(left, "times left").toBeGreaterThan(0);
  });
});

describe("given a game day of dogs taken out", () => {
  type Walk = { home: number; from: number; until: number; metres: number; ticks: number; stood: number; hadNoDog: number; stoodAtDoor: number };

  /** Every walk with a dog that began and ended in the first `ticks` of the city, as its rows have it. */
  function walksIn(ticks: number): Walk[] {
    const state = createCityState(TAMING_SEED, map, PEOPLE);
    const { dogs } = state;
    const [now, before] = [new LegPose(), new LegPose()];
    const open = new Map<number, Walk>();
    const walks: Walk[] = [];
    for (let tick = 0; tick < ticks; tick++) {
      computeTick(state, tick);
      const out = new Set(Array.from({ length: dogs.capacity }, (_, dog) => (dogs.isDog(dog) ? dogs.get(dog, DOG.out) : NOBODY)));
      for (let resident = 0; resident < state.capacity; resident++) {
        const walk = open.get(resident);
        if (intAt(state, resident, RESIDENT_INT.legPurpose) !== PURPOSE.walkDog) {
          if (walk !== undefined) walks.push({ ...walk, until: intAt(state, resident, RESIDENT_INT.place) });
          open.delete(resident);
          continue;
        }
        const taken = walk ?? { home: intAt(state, resident, RESIDENT_INT.home), from: intAt(state, resident, RESIDENT_INT.fromPlace), until: NO_PLACE, metres: 0, ticks: 0, stood: 0, hadNoDog: 0, stoodAtDoor: 0 };
        open.set(resident, taken);
        if (!out.has(resident)) taken.hadNoDog++;
        if (tick >= intAt(state, resident, RESIDENT_INT.arriveTick)) taken.stoodAtDoor++;
        if (!legPose(state, resident, tick / DECISION_HZ, now) || !legPose(state, resident, (tick - 1) / DECISION_HZ, before)) continue;
        const metres = hypot2(now.x - before.x, now.z - before.z);
        taken.metres += metres;
        taken.ticks++;
        if (metres < 0.05 && fromMeadow(now) > 5) taken.stood++;
      }
    }
    return walks;
  }

  // mutation: sed -i 's/^  ints\[walker \* RESIDENT_INT_STRIDE + RESIDENT_INT.legPurpose\] = NEED.rest;/  void ints;/' src/game/ai/civilians/society-dog-walks.ts
  // mutation: sed -i 's/^const SNIFF_TICKS = { least: 6, most: 16 }/const SNIFF_TICKS = { least: 90, most: 160 }/' src/game/ai/civilians/society-dog-walks.ts
  it("when each walk is over, then it was a round of a block or more from home to home, a dog was along all the way, and less than a third of it was spent standing anywhere but where the dogs meet", () => {
    const walks = walksIn(TICKS_PER_GAME_DAY);
    expect(walks.length, "walks").toBeGreaterThan(6);
    for (const [at, walk] of walks.entries()) {
      expect(walk.from, `walk ${at}: sets out from home`).toBe(walk.home);
      expect(walk.until, `walk ${at}: ends at home`).toBe(walk.home);
      expect(walk.metres, `walk ${at}: metres walked`).toBeGreaterThan(55);
      expect(walk.stood / walk.ticks, `walk ${at}: share of the time standing`).toBeLessThan(1 / 3);
      expect(walk.hadNoDog, `walk ${at}: ticks without a dog`).toBe(0);
      expect(walk.stoodAtDoor, `walk ${at}: ticks at a door`).toBe(0);
    }
    const metres = walks.map((walk) => walk.metres).sort((one, other) => one - other);
    expect(metres[Math.floor(metres.length / 2)], "the middle walk (m): two blocks or more").toBeGreaterThan(142);
    expect(walks.some((walk) => walk.stood > 0), "some stop for the dog").toBe(true);
  });
});

describe("given two game days in each of four cities, with dogs taken out early and after work", () => {
  /** In the last, a full one, somebody who comes by has work before the others leave. */
  const CITIES = [...LEASH_CITIES.map((seed) => ({ seed, people: PEOPLE })), { seed: 7, people: 2 * PEOPLE }];

  /** Every dog on the leash whose person waits for it where the dogs meet, with her and her spot. */
  function meadowOf({ state, poses }: CivilianCrowd): { dog: number; walker: number; x: number; z: number }[] {
    const { dogs } = state;
    return Array.from({ length: dogs.capacity }, (_, dog) => ({ dog, walker: dogs.isDog(dog) ? dogs.get(dog, DOG.out) : NOBODY }))
      .filter(({ walker }) => walker !== NOBODY && poses.shown[walker] === 1 && poses.activity[walker] === ACTIVITY.leadDog && poses.speed[walker]! < 0.05)
      .map((one) => ({ ...one, x: poses.x[one.walker]!, z: poses.z[one.walker]! }))
      .filter((at) => fromMeadow(at) < 3);
  }

  it("when they come to where the dogs meet in the park, then two or more stand there at once for a minute or more a day, each in a spot of her own, by day only, and nobody stays so long that she is not back in time", () => {
    let company = 0;
    for (const { seed, people } of CITIES) {
      const crowd = newCrowd(map, people, seed);
      const { state } = crowd;
      let standing = new Set<number>();
      for (let tick = 0; tick < 2 * TICKS_PER_GAME_DAY; tick++) {
        crowd.step(tick / DECISION_HZ, [], true);
        const there = meadowOf(crowd);
        for (const { dog, walker } of there.filter((one) => !standing.has(one.dog))) {
          expect(intAt(state, walker, RESIDENT_INT.arriveTick), `resident ${walker}, there at tick ${tick}, is home again before anything is due`).toBeLessThanOrEqual(dueTick(state, walker, state.dogs.get(dog, DOG.home), tick));
        }
        for (const [at, one] of there.entries()) for (const other of there.slice(at + 1)) expect(hypot2(one.x - other.x, one.z - other.z), `two at tick ${tick}: metres apart`).toBeGreaterThan(1);
        standing = new Set(there.map((one) => one.dog));
        if (there.length > 1) company++;
        const hour = hourOfDay(tick, state.startHour);
        if (hour > 23 || hour < 4) expect(there.length, `standing about at ${hour} o'clock`).toBe(0);
      }
    }
    expect(company / DECISION_HZ / 2 / CITIES.length, "seconds a day with two or more there").toBeGreaterThan(60);
  });
});

describe("given a dog whose owner is gone", () => {
  /** A fresh city, a dog of a home with (or without) another grown-up, and its owner dead. */
  function orphaned(alone: boolean): { state: CityState; dog: number; owner: number; home: number } {
    const state = createCityState(TAMING_SEED, map, PEOPLE);
    computeTick(state, 0);
    const { dogs } = state;
    const owner = dogs.get(0, DOG.owner);
    const home = dogs.get(0, DOG.home);
    for (let other = state.cast.length; other < state.capacity; other++) {
      if (other !== owner && !(alone && intAt(state, other, RESIDENT_INT.home) === home)) continue;
      state.ints[other * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] = 0;
    }
    return { state, dog: 0, owner, home };
  }

  // mutation: sed -i 's/^    giveHome(state, dog, heir);/    putOnStreet(state, dog, 0, tick);/' src/game/ai/civilians/society-dogs.ts
  it("when somebody else of age lives there, then the dog is theirs", () => {
    const { state, dog, owner, home } = orphaned(false);
    computeTick(state, 1);
    const heir = state.dogs.get(dog, DOG.owner);
    expect(heir, "somebody has it").toBeGreaterThanOrEqual(0);
    expect(heir, "somebody else").not.toBe(owner);
    expect(intAt(state, heir, RESIDENT_INT.home), "of the same home").toBe(home);
  });

  // mutation: sed -i 's/^  putOnStreet(state, dog, state.index.carNode\[home\]!, tick);//' src/game/ai/civilians/society-dogs.ts
  it("when nobody else lives there, then it is a stray by that door", () => {
    const { state, dog, home } = orphaned(true);
    computeTick(state, 1);
    expect(state.dogs.get(dog, DOG.owner), "owner").toBe(STREET);
    expect(state.dogs.get(dog, DOG.home), "home").toBe(NO_PLACE);
    expect(state.dogs.get(dog, DOG.node), "by its old door").toBe(state.index.carNode[home]!);
  });
});

describe("given a host of the pirate radio whose dog has waited long, near its mast and hours on foot from home, on the day of a show", () => {
  it("when she is done where she is, then she goes home to the dog only while she can be back at the mast by midnight; with no show to do she goes later too", () => {
    const state = createCityState(TAMING_SEED, map, PEOPLE);
    computeTick(state, 0);
    const { dogs } = state;
    const midnight = tickOfHour(state, 2, 0);
    const mast = radioHome(state);
    const backFrom = (at: number): number => walkTicks(state, dogs.get(at, DOG.owner), dogs.get(at, DOG.home), mast, midnight - 3 * TICKS_PER_GAME_HOUR);
    // The farthest: whoever lives nearer is in bed before a trip home could cost her the show.
    const dog = Array.from({ length: dogs.capacity }, (_, at) => at)
      .filter((at) => dogs.isDog(at) && dogs.get(at, DOG.owner) >= 0)
      .reduce((one, other) => (backFrom(other) > backFrom(one) ? other : one));
    const owner = dogs.get(dog, DOG.owner);
    const home = dogs.get(dog, DOG.home);
    const near = nearestTo(state, mast, home, mast);
    const role = radioRole(state);
    leaveStory(state, holderOf(state, role));
    /** When she would be home (ticks) for each quarter of an hour of that day at which she goes. */
    const homeAt = (story: number): number[] => {
      const arrivals: number[] = [];
      for (let tick = midnight - 18 * TICKS_PER_GAME_HOUR; tick < midnight; tick += TICKS_PER_GAME_HOUR / 4) {
        stageResident(state, owner, { place: near, home, work: NO_PLACE, tick, nextDecision: tick });
        state.ints[owner * RESIDENT_INT_STRIDE + RESIDENT_INT.role] = story;
        dogs.set(dog, DOG.walkedTick, tick - 10 * TICKS_PER_GAME_HOUR);
        if (keepDogWalk(state, owner, tick, near)) arrivals.push(intAt(state, owner, RESIDENT_INT.arriveTick));
      }
      return arrivals;
    };
    const host = homeAt(role + 1);
    expect(host.length, "with time for both she goes").toBeGreaterThan(0);
    expect(Math.max(...host) + backFrom(dog), "back at the mast after the last of these").toBeLessThanOrEqual(midnight);
    expect(Math.max(...homeAt(0)), "control: the last without a show").toBeGreaterThan(Math.max(...host));
  });
});

describe("given somebody whose dog has been in all night, beside the studio she works in, more than an hour's walk from home, in the six hours before her shift", () => {
  // mutation: in civilian-plan.ts `dueTick`, `shiftLeaveTick(state, resident, place, there, there)`
  it("when she is done where she is, then she goes home to the dog while there is time for both, and not when she would be home after her shift has begun", () => {
    const SHIFT = 14;
    const state = createCityState(TAMING_SEED, map, PEOPLE);
    computeTick(state, 0);
    const { dogs } = state;
    // No counter is empty without her there: no dog comes before one.
    const work = placeIn(map, PLACE_NAMES.studio);
    const walkOf = (at: number): number => walkTicks(state, dogs.get(at, DOG.owner), dogs.get(at, DOG.home), work, tickOfHour(state, 1, 12));
    // The one nearest to an hour from the studio, and no nearer: from much farther off there is no time for both in six hours. Nobody with a story: its appointments come first, too.
    const dog = Array.from({ length: dogs.capacity }, (_, at) => at)
      .filter((at) => dogs.isDog(at) && dogs.get(at, DOG.owner) >= 0 && walkOf(at) > TICKS_PER_GAME_HOUR && roleOf(state, dogs.get(at, DOG.owner)) === NO_PLACE)
      .reduce((one, other) => (walkOf(other) < walkOf(one) ? other : one));
    const owner = dogs.get(dog, DOG.owner);
    const home = dogs.get(dog, DOG.home);
    const far = walkOf(dog);
    const cafe = nearestTo(state, work, home, work);
    expect(far, "control: ticks from home to work").toBeGreaterThan(TICKS_PER_GAME_HOUR);
    stageResident(state, owner, { place: cafe, home, work, shiftStart: SHIFT, tick: tickOfHour(state, 1, SHIFT) });
    expect(shiftStartOf(state, owner), "control: when her shift begins").toBe(SHIFT);
    const starts = tickOfHour(state, 1, SHIFT);
    const homeAt: number[] = [];
    for (let tick = starts - 6 * TICKS_PER_GAME_HOUR; tick < starts; tick += TICKS_PER_GAME_HOUR / 12) {
      stageResident(state, owner, { place: cafe, home, work, shiftStart: SHIFT, tick, nextDecision: tick });
      dogs.set(dog, DOG.walkedTick, tick - 10 * TICKS_PER_GAME_HOUR);
      if (keepDogWalk(state, owner, tick, cafe)) homeAt.push(intAt(state, owner, RESIDENT_INT.arriveTick));
    }
    expect(homeAt.length, "with time for both she goes").toBeGreaterThan(0);
    expect(Math.max(...homeAt), "home at the latest").toBeLessThan(starts - far);
  });
});

describe("given somebody near home at ten whose dog has been in all night, and who works from eight in the evening at a counter that is open", () => {
  // mutation: sed -i 's/ \&\& !isMissedAtWork(state, resident, tick);/;/' src/game/ai/civilians/society-dog-walks.ts
  it("when nobody is behind that counter, then she does not go home to the dog; when somebody is, then she does", () => {
    const goesHome = (clerk: number): boolean => {
      const state = createCityState(TAMING_SEED, map, PEOPLE);
      computeTick(state, 0);
      const { dogs, venues, seatOwner } = state;
      const tick = tickOfHour(state, 1, 10);
      const dog = Array.from({ length: dogs.capacity }, (_, at) => at).find((at) => dogs.isDog(at) && dogs.get(at, DOG.owner) >= 0)!;
      const owner = dogs.get(dog, DOG.owner);
      const home = dogs.get(dog, DOG.home);
      const work = map.places.findIndex((_, place) => venues.clerkCount[place]! > 0 && venues.opensAt[place]! >= 0 && venues.hourWeight[place * HOURS_PER_GAME_DAY + 10]! >= 1);
      const cafe = nearestTo(state, home, home, work);
      stageResident(state, owner, { place: cafe, home, work, shiftStart: 20, tick, nextDecision: tick });
      const counter = venues.seatBase[work]! + venues.seatCount[work]! + venues.standCount[work]!;
      seatOwner.fill(NO_PLACE, counter, counter + venues.clerkCount[work]!);
      seatOwner[counter] = clerk;
      dogs.set(dog, DOG.walkedTick, tick - 10 * TICKS_PER_GAME_HOUR);
      return keepDogWalk(state, owner, tick, cafe);
    };
    expect(goesHome(NO_PLACE), "nobody at the counter").toBe(false);
    expect(goesHome(PEOPLE - 1), "somebody else at the counter").toBe(true);
  });
});

describe("given a hungry stray and a friend of its who lives near by and is at home at nine", () => {
  /** Whether she sets out to feed it in the quarter of an hour after nine, her shift beginning at `shiftStart`: at the bar, which is shut then, so nobody misses her at its counter, or for one at nine in an office or a shop near her home. */
  function goesToFeed(shiftStart: number): boolean {
    const state = createCityState(TAMING_SEED, map, PEOPLE);
    const { dogs } = state;
    const nine = tickOfHour(state, 1, 9);
    for (let tick = 0; tick <= nine; tick++) computeTick(state, tick);
    const stray = Array.from({ length: dogs.capacity }, (_, dog) => dog).find((dog) => dogs.isDog(dog) && dogs.get(dog, DOG.owner) === STREET)!;
    const homeOf = (resident: number): number => intAt(state, resident, RESIDENT_INT.home);
    /** Metres from her home to where the dog is. */
    const away = (resident: number): number => {
      const { x, z } = map.places[homeOf(resident)]!;
      return hypot2(x - dogs.get(stray, DOG.toX) / CENTIMETRES_PER_METRE, z - dogs.get(stray, DOG.toZ) / CENTIMETRES_PER_METRE);
    };
    const { opensAt, openHours } = state.venues;
    /** Where a shift can begin at nine: elsewhere the hours move it (`shiftStartOf`). */
    const shops = map.places.flatMap((place, index) => (place.kind === PLACE_KIND.work && opensAt[index]! >= 0 && opensAt[index]! <= 9 && opensAt[index]! + openHours[index]! >= 9 + SHIFT_FIT_HOURS ? [index] : []));
    /** A shop less than half an hour's walk from her home: a quarter past nine she is late there, not too late. */
    const shopNear = (resident: number): number =>
      shops.find((shop) => {
        const walk = walkTicks(state, resident, homeOf(resident), shop, nine);
        return walk >= 0 && walk < TICKS_PER_GAME_HOUR / 2;
      }) ?? NO_PLACE;
    const neighbours = Array.from({ length: PEOPLE }, (_, resident) => resident)
      .filter((resident) => intAt(state, resident, RESIDENT_INT.species) === SPECIES.person && ageOf(state, resident, 1) >= ADULT_AGE && homeOf(resident) !== NO_PLACE)
      .sort((one, other) => away(one) - away(other));
    const friend = neighbours.find((resident) => shopNear(resident) !== NO_PLACE)!;
    const home = homeOf(friend);
    // Every stray lies in her own street and is hers to feed: how far round the block a friend lives is another in every city, and each dog has its own two minutes of the hour at which its friend is asked.
    for (let dog = 0; dog < dogs.capacity; dog++) {
      if (!dogs.isDog(dog) || dogs.get(dog, DOG.owner) !== STREET) continue;
      dogs.set(dog, DOG.node, state.index.carNode[home]!);
      dogs.set(dog, DOG.toX, Math.round(map.places[home]!.doorX * CENTIMETRES_PER_METRE));
      dogs.set(dog, DOG.toZ, Math.round(map.places[home]!.doorZ * CENTIMETRES_PER_METRE));
      dogs.set(dog, DOG.friend, friend);
      dogs.set(dog, DOG.fedTick, nine - TICKS_PER_GAME_DAY);
    }
    const quarterPast = nine + TICKS_PER_GAME_HOUR / 4;
    const work = shiftStart === 9 ? shopNear(friend) : placeIn(map, PLACE_NAMES.bar);
    stageResident(state, friend, { place: home, home, work, shiftStart, tick: nine, nextDecision: quarterPast + TICKS_PER_GAME_HOUR });
    expect(shiftStartOf(state, friend), "control: when her shift begins").toBe(shiftStart);
    for (let tick = nine + 1; tick <= quarterPast; tick++) computeTick(state, tick);
    return intAt(state, friend, RESIDENT_INT.legPurpose) === PURPOSE.seekStray;
  }

  // mutation: in society-dogs.ts `goToStray`, leave out the line with `shiftIsDue`
  it("when her shift begins in the evening, then she goes out to feed it; when it has just begun without her, then she does not", () => {
    expect(goesToFeed(17), "an evening shift").toBe(true);
    expect(goesToFeed(9), "late for work").toBe(false);
  });
});

describe("given a game day of the city as it is drawn", () => {
  // mutation: sed -i 's/^      if (this.doing\[dog\] !== DOING.nothing) {/      if (false) {/' src/game/ai/civilians/dog-spot.ts
  it("when dogs stop on the leash for a post, a tree, a hydrant or another dog, then they stand still while they sniff, in reach of it and turned to it", () => {
    const crowd = newCrowd(map, PEOPLE, 1);
    const { poses, doing } = crowd.dogs;
    const { dogs } = crowd.state;
    const since = new Float32Array(poses.count);
    let settled = 0;
    let away = 0;
    for (let step = 1; step <= 12 * 60 * 20; step++) {
      crowd.step(step / 20, [], true);
      for (let dog = 0; dog < poses.count; dog++) {
        since[dog] = doing[dog] === DOING.sniffs ? since[dog]! + 0.05 : 0;
        if (since[dog] === 0) continue;
        expect(poses.speed[dog], `dog ${dog} sniffs on the move (m/s)`).toBe(0);
        if (since[dog]! < 0.6) continue;
        const dx = dogs.get(dog, DOG.toX) / CENTIMETRES_PER_METRE - poses.x[dog]!;
        const dz = dogs.get(dog, DOG.toZ) / CENTIMETRES_PER_METRE - poses.z[dog]!;
        settled++;
        if (hypot2(dx, dz) > 0.6 || Math.abs(wrapPi(Math.atan2(dx, dz) - poses.yaw[dog]!)) > 0.3) away++;
      }
    }
    expect(settled, "moments a dog has its nose at something").toBeGreaterThan(100);
    expect(away, "of them out of reach of it or turned from it").toBe(0);
  });

  // mutation: sed -i 's/^const AHEAD_S = { middle: 0.7, swing: 0.8 }/const AHEAD_S = { middle: 0.7, swing: 0 }/' src/game/ai/civilians/dog-spot.ts
  // mutation: sed -i 's/^const LEGS_M = 0.36;/const LEGS_M = 0;/' src/game/ai/civilians/dog-spot.ts
  // mutation: sed -i 's/^    if (right < 0 || /    if (right > -9 || /' src/game/ai/civilians/dog-spot.ts
  // mutation: sed -i 's/^const WALL_CLEAR = 0.3;/const WALL_CLEAR = -9;/' src/game/ai/civilians/dog-spot.ts
  it("when dogs are walked, then they are mostly ahead on the leash's side, now beside and now at its end, and never in their person's legs, in a post or in a house", () => {
    const crowd = crowdOf(CAT_SEED);
    const { poses, holder } = crowd.dogs;
    const { sniffed } = map;
    const ahead: number[] = [];
    let onTheRight = 0;
    let nearestToHer = Infinity;
    let nearestPost = Infinity;
    let inHouse = 0;
    for (let seconds = 0.1; seconds <= TICKS_PER_GAME_DAY / 2; seconds += 0.1) {
      crowd.step(seconds, [], true);
      const people = crowd.poses;
      for (let dog = 0; dog < poses.count; dog++) {
        const person = holder[dog]!;
        if (poses.shown[dog] === 0 || person < 0) continue;
        const dx = poses.x[dog]! - people.x[person]!;
        const dz = poses.z[dog]! - people.z[person]!;
        nearestToHer = Math.min(nearestToHer, hypot2(dx, dz));
        for (let at = 0; at < sniffed!.length; at += 2) nearestPost = Math.min(nearestPost, hypot2(sniffed![at]! - poses.x[dog]!, sniffed![at + 1]! - poses.z[dog]!));
        if (people.speed[person]! < 0.5 || people.onSpur[person] === 1) continue;
        if (isIndoors(poses.x[dog]!, poses.z[dog]!) && !isInDoor(poses.x[dog]!, poses.z[dog]!)) inHouse++;
        const [sin, cos] = [Math.sin(people.yaw[person]!), Math.cos(people.yaw[person]!)];
        ahead.push(dx * sin + dz * cos);
        if (dz * sin - dx * cos > 0) onTheRight++;
      }
    }
    ahead.sort((one, other) => one - other);
    const at = (share: number): number => ahead[Math.floor(share * (ahead.length - 1))]!;
    expect(ahead.length, "moments of dogs on the way").toBeGreaterThan(1000);
    expect(onTheRight / ahead.length, "share of them on the leash's side").toBeGreaterThan(0.8);
    expect(at(0.5), "ahead of her in the middle (m)").toBeGreaterThan(0.5);
    expect(at(0.9) - at(0.15), "from lagging to running on (m)").toBeGreaterThan(0.6);
    expect(nearestToHer, "the nearest to her middle (m)").toBeGreaterThan(0.35);
    expect(nearestPost, "the nearest to the middle of a post or a tree (m)").toBeGreaterThan(0.25);
    expect(inHouse, "moments in a house's wall").toBe(0);
  });

  it("when a cord is hung from somebody indoors to a dog on the street, then it is seen to cross the front, in the door and beside it (control)", () => {
    const place = map.places.find((one) => one.doorNode >= 0 && one.storeys > 0 && one.width > 16)!;
    const [sin, cos] = [Math.sin(place.yaw), Math.cos(place.yaw)];
    const hungAt = (along: number): { door: number; wall: number } => {
      const people = createCrowdPoses(1);
      people.age[0] = 40;
      people.yaw[0] = Math.atan2(cos, -sin);
      const dogs = new DogPlacing(1);
      dogs.poses.shown[0] = 1;
      dogs.poses.yaw[0] = people.yaw[0]!;
      dogs.holder[0] = 0;
      for (const [spot, out] of [[people, -0.6], [dogs.poses, 0.8]] as const) {
        spot.x[0] = place.doorX + out * cos + along * sin;
        spot.z[0] = place.doorZ - out * sin + along * cos;
      }
      const art = new LeashArt(1);
      art.update(people, dogs, FRAME);
      return frontsCrossed(art);
    };
    expect(hungAt(0), "in the door").toEqual({ door: 1, wall: 0 });
    expect(hungAt(4), "four metres beside it").toEqual({ door: 0, wall: 1 });
  });

  // mutation: sed -i 's/^    const atDoor = people.activity\[walker\] === ACTIVITY.door;/    const atDoor = false;/' src/game/ai/civilians/dog-spot.ts
  // mutation: sed -i 's/if (seconds < setsOut || atDoor) this/if (seconds < setsOut || (atDoor \&\& seconds < setsOut + 1)) this/' src/game/ai/civilians/dog-spot.ts
  // mutation: sed -i 's/^const STREETWARD_M = 0.6;/const STREETWARD_M = 0;/' src/game/ai/civilians/dog-spot.ts
  // mutation: sed -i 's/^const LEASH_M = 1.2;/const LEASH_M = 3;/' src/game/ai/civilians/dog-spot.ts
  it("when dogs are walked, one of them past a cat, then they set out at doors, no leash is ever longer than it is or goes through a wall, and it is off her hand while she works the door", () => {
    const doors = map.places.filter((place) => place.doorNode >= 0);
    let takenUpAtDoor = 0;
    let longest = 0;
    let inHouse = 0;
    let throughDoor = 0;
    let throughWall = 0;
    let atCat = 0;
    let cords = 0;
    for (const seed of LEASH_CITIES) {
      const crowd = crowdOf(seed);
      const art = new LeashArt(crowd.dogs.poses.count);
      const wasHeld = new Uint8Array(crowd.dogs.poses.count);
      for (let seconds = FRAME; seconds <= TICKS_PER_GAME_DAY / 2; seconds += FRAME) {
        crowd.step(seconds, [], true);
        art.update(crowd.poses, crowd.dogs, FRAME);
        const { poses, holder } = crowd.dogs;
        for (let dog = 0; dog < poses.count; dog++) {
          if (poses.shown[dog] === 1 && isIndoors(poses.x[dog]!, poses.z[dog]!)) inHouse++;
          const isHeld = poses.shown[dog] === 1 && holder[dog]! >= 0;
          if (isHeld && seed === CAT_SEED && crowd.dogs["cat"][dog]! >= 0) atCat++;
          if (isHeld && wasHeld[dog] === 0 && doors.some((place) => Math.hypot(place.doorX - poses.x[dog]!, place.doorZ - poses.z[dog]!) < 3)) takenUpAtDoor++;
          wasHeld[dog] = isHeld ? 1 : 0;
        }
        const crossed = frontsCrossed(art);
        throughDoor += crossed.door;
        throughWall += crossed.wall;
        const matrices = art.mesh.instanceMatrix.array;
        for (let cord = 0; cord * CORD_SEGMENTS < art.mesh.count; cord++) {
          let length = 0;
          for (let segment = 0; segment < CORD_SEGMENTS; segment++) {
            const at = (cord * CORD_SEGMENTS + segment) * 16;
            length += Math.sqrt(matrices[at + 8]! ** 2 + matrices[at + 9]! ** 2 + matrices[at + 10]! ** 2);
          }
          longest = Math.max(longest, length);
          cords++;
        }
      }
    }
    expect(cords, "leashes drawn").toBeGreaterThan(1000);
    expect(atCat, "a dog pulled at a cat").toBeGreaterThan(0);
    expect(longest, "the longest leash (m)").toBeLessThanOrEqual(LEASH_LENGTH);
    expect(takenUpAtDoor, "leashes taken up within three metres of a door").toBeGreaterThan(10);
    expect(throughWall, "leashes that go through a wall").toBe(0);
    expect(inHouse, "moments a dog is drawn in a house").toBe(0);
    expect(throughDoor, "frames in the three days one leads through a door").toBeLessThan(60);
  });
});

describe("given a host and a guest who steps four times less often", () => {
  // mutation: sed -i '/^  if (answer.dogs.length > 0) state.dogs.ints.set(answer.dogs);/d' src/game/ai/civilians/civilian-wire.ts
  it("when the brain's answers are applied to a second city, then its dogs are the first's, tick by tick", () => {
    const brain = createCityState(TAMING_SEED, map, PEOPLE);
    const mirror = createCityState(TAMING_SEED, map, PEOPLE);
    for (let tick = 0; tick < TICKS_PER_GAME_DAY; tick++) {
      applyAnswer(mirror, computeTick(brain, tick));
      if (tick % 100 === 0) expect(firstMismatch(mirror.dogs.ints, brain.dogs.ints), `the dogs at tick ${tick}`).toBeUndefined();
    }
  });

  // mutation: sed -i 's/^    this.seconds = seconds;/    this.seconds += 0.02;/' src/game/ai/civilians/dog-spot.ts
  it("when six game hours pass, then both show the same dogs, no farther apart than they draw a walker", () => {
    const host = crowdOf(TAMING_SEED);
    const guest = crowdOf(TAMING_SEED);
    let shownDiffers = 0;
    let apart = 0;
    let compared = 0;
    for (let step = 1; step <= 6 * 60 * 16; step++) {
      host.step(step / 16, [], true);
      if (step % 4 !== 0) continue;
      guest.hear(host.eventLog());
      guest.step(step / 16, [], false);
      const [one, other] = [host.dogs.poses, guest.dogs.poses];
      for (let dog = 0; dog < one.count; dog++) {
        if (one.shown[dog] !== other.shown[dog]) shownDiffers++;
        if (one.shown[dog] === 0 || other.shown[dog] === 0) continue;
        apart = Math.max(apart, Math.sqrt((one.x[dog]! - other.x[dog]!) ** 2 + (one.z[dog]! - other.z[dog]!) ** 2));
        compared++;
      }
    }
    expect(compared, "dogs compared").toBeGreaterThan(1000);
    expect(shownDiffers, "dogs only one of them shows").toBe(0);
    expect(apart, "the farthest apart (m)").toBeLessThan(1.5);
  });
});

describe("given a pet out on the leash", () => {
  /** A host's crowd at the first moment somebody holds a leash in the open at least `far` m from the dog's home, and that dog. */
  function onTheLeash(seed: number, far = 0): { crowd: CivilianCrowd; seconds: number; dog: number; walker: number } {
    const crowd = crowdOf(seed);
    for (let seconds = 1; seconds < TICKS_PER_GAME_DAY; seconds++) {
      crowd.step(seconds, [], true);
      const { places } = crowd.state.map;
      const { x, z, count } = crowd.poses;
      const dog = crowd.dogs.holder.findIndex((holder, at) => {
        if (holder < 0) return false;
        const { doorX, doorZ } = places[crowd.state.dogs.get(at, DOG.home)]!;
        return hypot2(doorX - x[count + at]!, doorZ - z[count + at]!) >= far;
      });
      if (dog >= 0) return { crowd, seconds, dog, walker: crowd.dogs.holder[dog]! };
    }
    throw new Error("nobody walked a dog on a leash");
  }

  // mutation: sed -i 's/ \&\& this.loose\[dog\] === 0) this.holder/) this.holder/' src/game/ai/civilians/dog-spot.ts
  it("when the dog's body is down or on a cable, then the leash is out of her hand, and she has it again once it is back", () => {
    const { crowd, seconds, dog, walker } = onTheLeash(CAT_SEED);
    crowd.dogs.loose[dog] = 1;
    crowd.step(seconds, [], true);
    expect(crowd.dogs.holder[dog], "nobody holds it").toBe(NOBODY);
    crowd.dogs.loose[dog] = 0;
    crowd.step(seconds, [], true);
    expect(crowd.dogs.holder[dog], "she holds it").toBe(walker);
  });

  const LETS_GO: Record<string, readonly number[]> = { "runs from the police": [EVENT_KIND.ran], "is thrown down and arrested": [EVENT_KIND.crime, EVENT_KIND.bust], "is knocked down": [EVENT_KIND.knock], "drives off in a car": [EVENT_KIND.getaway] };
  /** Her crowd and a guest's go on for `seconds` from `from`; `each` after every step with the dog's rows. */
  function goOn(crowds: readonly CivilianCrowd[], from: number, seconds: number, each: (poses: CivilianCrowd["poses"]) => void): number {
    let at = from;
    while (at < from + seconds) {
      at += 1 / 16;
      for (const [number, crowd] of crowds.entries()) {
        if (number > 0) crowd.hear(crowds[0]!.eventLog());
        crowd.step(at, [], number === 0);
      }
      each(crowds[0]!.poses);
    }
    return at;
  }

  for (const [how, kinds] of Object.entries(LETS_GO)) {
    // mutation: sed -i 's/^  slipLeash(state, resident, seconds);$//' src/game/ai/civilians/society-chase.ts
    // mutation: sed -i 's/^ *slipLeash(state, [a-z]*, seconds);$//' src/game/ai/civilians/civilian-events.ts
    // mutation: sed -i 's/^    if (event.kind === EVENT_KIND.ran || event.kind === EVENT_KIND.bust || .*$//' src/game/ai/civilians/dog-spot.ts
    it(`when she ${how}, then the leash is out of her hand at once, and the dog stays about and trots home by itself, there for the next walk; a guest sees the same`, () => {
      const { crowd, seconds, dog, walker } = onTheLeash(CAT_SEED, 40);
      const guest = crowdOf(CAT_SEED);
      const { state } = crowd;
      const who = crowd.poses.count + dog;
      const start = { x: crowd.poses.x[who]!, z: crowd.poses.z[who]! };
      guest.hear(crowd.eventLog());
      guest.step(seconds, [], false);
      if (kinds.includes(EVENT_KIND.knock)) crowd.knockOut(walker, seconds, 1, 0);
      else for (const kind of kinds) crowd.raiseEvent(kind, walker, seconds);
      let far = 0;
      let slides = 0;
      let unseen = 0;
      let held = 0;
      let last = { ...start };
      const at = goOn([crowd, guest], seconds, 12, ({ x, z, speed, shown }) => {
        const step = hypot2(x[who]! - last.x, z[who]! - last.z) * 16;
        far = Math.max(far, step);
        if (step > 0.5 && speed[who]! < step / 2) slides++;
        if (shown[who] === 0) unseen++;
        if (crowd.dogs.holder[dog] !== NOBODY || guest.dogs.holder[dog] !== NOBODY) held++;
        last = { x: x[who]!, z: z[who]! };
      });
      expect(held, "steps somebody held it in").toBe(0);
      expect(unseen, "steps it was not seen in").toBe(0);
      expect(far, "its fastest (m/s)").toBeLessThan(2.7);
      expect(slides, "steps it slid in").toBe(0);
      expect(state.dogs.get(dog, DOG.loose), "on its way home").toBe(1);
      expect(firstMismatch(guest.state.dogs.ints, state.dogs.ints), "the guest's dogs").toBeUndefined();
      const door = state.map.places[state.dogs.get(dog, DOG.home)]!;
      goOn([crowd], at, 240, ({ x, z, shown }) => {
        if (shown[who] === 1 && state.dogs.get(dog, DOG.loose) === 1) last = { x: x[who]!, z: z[who]! };
      });
      expect(state.dogs.get(dog, DOG.loose), "in again").toBe(0);
      expect(hypot2(last.x - door.doorX, last.z - door.doorZ), "where it was seen last, from its door (m)").toBeLessThan(3);
      expect(tookOutAgain(crowd, dog), "taken out again within three days").toBe(true);
    });
  }

  // mutation: sed -i 's/^  else if (kind === EVENT_KIND.cuffed) slipLeash(.*$//' src/game/ai/civilians/civilian-events.ts
  // mutation: sed -i 's/^    if (event.kind === EVENT_KIND.cuffed .*$//' src/game/ai/civilians/dog-spot.ts
  // mutation: sed -i 's/, seconds, { x: spotXOf(subject), z: spotZOf(subject) });/, seconds);/' src/game/ai/civilians/civilian-events.ts
  it("when she gives up, is cuffed where she stopped, driven away and booked at the station 40 s later, then the dog is off the leash at the cuffs and goes home from there, never gone from the street before; a guest sees the same", () => {
    const { crowd, seconds, dog, walker } = onTheLeash(CAT_SEED, 40);
    const guest = crowdOf(CAT_SEED);
    const who = crowd.poses.count + dog;
    const stopped = { x: crowd.poses.x[walker]!, z: crowd.poses.z[walker]! };
    // The police have her: she stands where she stopped for 10 s, is cuffed, and rides away 15 s later. Her row knows nothing of it.
    for (const each of [crowd, guest]) {
      each.overlay = ({ x, z, shown }, now) => {
        x[walker] = stopped.x;
        z[walker] = stopped.z;
        if (now > seconds + 25) shown[walker] = 0;
      };
    }
    const cuffedAt = goOn([crowd, guest], seconds, 10, () => {});
    crowd.cuffed(walker, stopped.x, stopped.z);
    let held = 0;
    let unseen = 0;
    let far = 0;
    let last = { x: crowd.poses.x[who]!, z: crowd.poses.z[who]! };
    const watch = ({ x, z, shown }: CivilianCrowd["poses"]): void => {
      if (crowd.crowdSeconds > cuffedAt + 0.5 && (crowd.dogs.holder[dog] !== NOBODY || guest.dogs.holder[dog] !== NOBODY)) held++;
      const isHome = crowd.crowdSeconds > cuffedAt + 10 && crowd.state.dogs.get(dog, DOG.loose) === 0;
      if (shown[who] === 0 && !isHome) unseen++;
      if (shown[who] === 1) {
        far = Math.max(far, hypot2(x[who]! - last.x, z[who]! - last.z) * 16);
        last = { x: x[who]!, z: z[who]! };
      }
    };
    const booked = goOn([crowd, guest], cuffedAt, 40, watch);
    crowd.raiseEvent(EVENT_KIND.bust, walker, booked);
    const after = goOn([crowd, guest], booked, 10, watch);
    expect(held, "steps somebody held it in").toBe(0);
    expect(unseen, "steps it was gone in, before it was home").toBe(0);
    expect(far, "its fastest (m/s)").toBeLessThan(2.7);
    expect(firstMismatch(guest.state.dogs.ints, crowd.state.dogs.ints), "the guest's dogs").toBeUndefined();
    goOn([crowd], after, 120, watch);
    const door = crowd.state.map.places[crowd.state.dogs.get(dog, DOG.home)]!;
    expect(hypot2(last.x - door.doorX, last.z - door.doorZ), "where it went in, from its door (m)").toBeLessThan(3);
  });

  // mutation: sed -i 's/^    if (dogOutWith(this.state, resident) >= 0) this/    this/' src/game/ai/civilians/civilian-crowd.ts
  it("when somebody with no dog is cuffed, then the host has nothing to say of it", () => {
    const { crowd, walker } = onTheLeash(CAT_SEED);
    const said = crowd.eventLog().length;
    crowd.cuffed(walker === 0 ? 1 : 0, 0, 0);
    expect(crowd.eventLog().length, "the log").toBe(said);
    crowd.cuffed(walker, 0, 0);
    expect(crowd.eventLog().length, "with one: the event and its spot").toBe(said + 9);
  });

  /** Whether somebody has dog `dog` out within three game days. */
  function tookOutAgain(crowd: CivilianCrowd, dog: number): boolean {
    const { state } = crowd;
    const from = state.nextTick;
    for (let tick = from; tick < from + 3 * TICKS_PER_GAME_DAY; tick++) {
      computeTick(state, tick);
      if (state.dogs.get(dog, DOG.out) !== NOBODY) return true;
    }
    return false;
  }

  // mutation: sed -i 's/^  tellOwner(state, dog, isLost ? EVENT_CODE.dogLost : EVENT_CODE.dogBack, tick);/  void tellOwner;/' src/game/ai/civilians/society-dogs.ts
  it.each(LEASH_CITIES)("when it is run down in city %i, then its walk is over, its owner's log says so, a guest and one who comes in later have it lying where the host has, and after its stay the log says it is back or that it died", (seed) => {
    const { crowd, seconds, dog, walker } = onTheLeash(seed);
    const { state, poses } = crowd;
    const guest = crowdOf(seed);
    guest.hear(crowd.eventLog());
    guest.step(seconds, [], false);
    const who = poses.count + dog;
    const at = { x: poses.x[who]!, z: poses.z[who]! };
    const owner = state.dogs.get(dog, DOG.owner);
    crowd.knockOut(who, seconds, 1, 0);
    crowd.step(seconds + 6, [], true);
    expect(state.dogs.get(dog, DOG.out), "out with nobody").toBe(NOBODY);
    expect(intAt(state, walker, RESIDENT_INT.legPurpose) === PURPOSE.walkDog, "she still walks it").toBe(false);
    expect(logged(state, owner, EVENT_CODE.dogKnocked).length, "in the owner's log").toBe(1);
    guest.hear(crowd.eventLog());
    guest.step(seconds + 6, [], false);
    const late = createCityState(seed, map, PEOPLE);
    expect(typeof takeCity(late, packCity(state, crowd.eventLog())), "the city as it is sent").toBe("object");
    for (const [name, city] of Object.entries({ host: state, guest: guest.state, late })) {
      const down = { x: 0, z: 0 };
      expect(isDownAt(city, who, down), `${name}: it lies`).toBe(true);
      expect(hypot2(down.x - at.x, down.z - at.z), `${name}: where it was struck (m off)`).toBeLessThan(0.1);
      expect(city.hiddenUntilTick[who], `${name}: off the street till`).toBe(state.hiddenUntilTick[who]);
    }
    expect(guest.poses.shown[who], "drawn on the guest's street").toBe(0);
    crowd.skipThrough(seconds + HOSPITAL_TICKS / DECISION_HZ + 10);
    const told = logged(state, owner, EVENT_CODE.dogBack).length + logged(state, owner, EVENT_CODE.dogLost).length;
    expect(told, "what became of it, in the owner's log").toBe(1);
    expect(state.dogs.isWell(dog), "well again, unless it died").toBe(logged(state, owner, EVENT_CODE.dogBack).length === 1);
  });
});
