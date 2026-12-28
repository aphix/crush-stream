import { describe, expect, it } from "vitest";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import { LeashArt } from "../../present/leash-art.ts";
import { DOOR, homeFrontages, hasStoop } from "../../world/openworld/openworld-facade-solids.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { Stoops } from "../../world/openworld/openworld-stoops.ts";
import { PlaceFootprints } from "../../world/openworld/place-footprints.ts";
import { HISTORY_FIELD, HISTORY_FIELDS, LOG_LINES, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import type { CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { applyAnswer } from "./civilian-wire.ts";
import { DOG, NOBODY, STREET } from "./dog-table.ts";
import { createCityState } from "./society.ts";

const PEOPLE = 150;
/** Seeds whose first days have what the rows look for: a stray taken in on the first, a cat by a dog's way on the second. */
const TAMING_SEED = 2;
const CAT_SEED = 2;
/** The cord as `LeashArt` hangs it. */
const LEASH_LENGTH = 2.1;
const CORD_SEGMENTS = 8;
const map = buildOpenWorldMap(layOutLots());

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

function crowdOf(seed: number): CivilianCrowd {
  const crowd = newCrowd(map, PEOPLE, seed);
  const stooped = map.places.filter((place) => place.doorNode >= 0 && hasStoop(place));
  crowd.stoops = new Stoops(homeFrontages(stooped), stooped.map((place) => place.doorNode));
  return crowd;
}

describe("given a city with strays", () => {
  // mutation: sed -i 's/^const TRUSTS_AT = 4;/const TRUSTS_AT = 1;/' src/game/ai/civilians/society-dogs.ts
  it("when somebody takes one in, then it has eaten out of her hand four times, it has a name, follows her off the leash, and her log says so", () => {
    const state = createCityState(TAMING_SEED, map, PEOPLE);
    const { dogs } = state;
    const fedBy = new Map<string, number>();
    const strays = Array.from({ length: dogs.capacity }, (_, dog) => dog).filter((dog) => dogs.isDog(dog) && dogs.get(dog, DOG.owner) === STREET);
    let tamed = -1;
    for (let tick = 0; tick < 3 * TICKS_PER_GAME_DAY && tamed < 0; tick++) {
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
    expect([state.dogs.get(dog, DOG.owner), state.dogs.get(dog, DOG.home)], "owner and home").toEqual([STREET, NO_PLACE]);
    expect(state.dogs.get(dog, DOG.node), "by its old door").toBe(state.index.carNode[home]!);
  });
});

describe("given a game day of the city as it is drawn", () => {
  // mutation: sed -i 's/^const STREETWARD_M = 0.3;/const STREETWARD_M = 0;/' src/game/ai/civilians/dog-spot.ts
  // mutation: sed -i 's/^const LEASH_M = 1.4;/const LEASH_M = 3;/' src/game/ai/civilians/dog-spot.ts
  it("when dogs are walked, one of them past a cat, then no leash is ever longer than it is and none goes through a wall but at a door", () => {
    const crowd = crowdOf(CAT_SEED);
    const footprints = new PlaceFootprints(map.places.filter((place) => place.storeys > 0), 0);
    const art = new LeashArt();
    const isIndoors = (x: number, z: number): boolean => footprints.inside(Float32Array.of(x), Float32Array.of(z), 0);
    const indoors = map.places.find((place) => place.doorNode >= 0)!;
    expect(isIndoors(indoors.x, indoors.z), "control: a house's own middle is in a building").toBe(true);
    let longest = 0;
    let throughDoor = 0;
    let throughWall = 0;
    let atCat = 0;
    let cords = 0;
    for (let seconds = 0.25; seconds <= TICKS_PER_GAME_DAY / 2; seconds += 0.25) {
      crowd.step(seconds, [], true);
      art.update(crowd.poses, crowd.dogs);
      const { poses, holder } = crowd.dogs;
      for (let dog = 0; dog < poses.count; dog++) {
        if (poses.shown[dog] === 0) continue;
        if (holder[dog]! >= 0 && crowd.dogs["cat"][dog]! >= 0) atCat++;
      }
      const matrices = art.mesh.instanceMatrix.array;
      for (let cord = 0; cord * CORD_SEGMENTS < art.mesh.count; cord++) {
        let length = 0;
        for (let segment = 0; segment < CORD_SEGMENTS; segment++) {
          const at = (cord * CORD_SEGMENTS + segment) * 16;
          length += Math.sqrt(matrices[at + 8]! ** 2 + matrices[at + 9]! ** 2 + matrices[at + 10]! ** 2);
          const [x, z, halfX, halfZ] = [matrices[at + 12]!, matrices[at + 14]!, matrices[at + 8]! / 2, matrices[at + 10]! / 2];
          if (isIndoors(x - halfX, z - halfZ) === isIndoors(x + halfX, z + halfZ)) continue;
          if (isInDoor(x, z)) throughDoor++;
          else throughWall++;
        }
        longest = Math.max(longest, length);
        cords++;
      }
    }
    expect(cords, "leashes drawn").toBeGreaterThan(1000);
    expect(atCat, "a dog pulled at a cat").toBeGreaterThan(0);
    expect(longest, "the longest leash (m)").toBeLessThanOrEqual(LEASH_LENGTH);
    expect(throughDoor, "leashes that lead through a door").toBeGreaterThan(0);
    expect(throughWall, "leashes that go through a wall").toBe(0);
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
