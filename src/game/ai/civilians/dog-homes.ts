import { ADULT_AGE } from "./civilian-ages.ts";
import { dayOf } from "./civilian-clock.ts";
import { CENTIMETRES_PER_METRE, NEVER_TICK, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, STREAM, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { ANIMAL_LOVE, traitOf } from "./civilian-traits.ts";
import { DOG, DOG_NAME_COUNT, NOBODY, STREET } from "./dog-table.ts";

/** Whose the dogs are, and the ones a city begins with. Below everybody's plans: a city is made before anybody has one. */

export const WALK_EVERY_TICKS = 3 * TICKS_PER_GAME_HOUR;
/** Fed this lately a stray does not come again. */
export const HUNGRY_AFTER_TICKS = 3 * TICKS_PER_GAME_HOUR;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `resident` is a living person of at least `age`. */
export function isPersonOf(state: CityState, resident: number, tick: number, age: number): boolean {
  return intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.species) === SPECIES.person && ageOf(state, resident, dayOf(tick, state.startHour)) >= age;
}

/** The dog of the home `home`, `NOBODY` for none: one is enough for a rowhome. */
function dogAt(state: CityState, home: number): number {
  const { dogs } = state;
  for (let dog = 0; dog < dogs.capacity; dog++) if (dogs.isDog(dog) && dogs.get(dog, DOG.owner) !== STREET && dogs.get(dog, DOG.home) === home) return dog;
  return NOBODY;
}

/** Whether the home `home` has a dog already. */
export function hasDog(state: CityState, home: number): boolean {
  return dogAt(state, home) !== NOBODY;
}

/** From when on somebody at home `home` is asked to walk its dog, `NEVER_TICK` where there is none. */
export function dogDueTick(state: CityState, home: number): number {
  const dog = dogAt(state, home);
  return !state.dogs.isWell(dog) ? NEVER_TICK : state.dogs.get(dog, DOG.walkedTick) + WALK_EVERY_TICKS;
}

/** Dog `dog` is resident `owner`'s, and lives where she does. */
export function giveHome(state: CityState, dog: number, owner: number): void {
  const { dogs } = state;
  dogs.set(dog, DOG.owner, owner);
  dogs.set(dog, DOG.home, intAt(state, owner, RESIDENT_INT.home));
  dogs.set(dog, DOG.friend, NOBODY);
  dogs.set(dog, DOG.trust, 0);
}

/** Dog `dog` is a stray at the walk graph's node `node`. */
export function putOnStreet(state: CityState, dog: number, node: number, tick: number): void {
  const { dogs } = state;
  const { nodeX, nodeZ } = state.map.graph;
  dogs.set(dog, DOG.owner, STREET);
  dogs.set(dog, DOG.home, NO_PLACE);
  dogs.set(dog, DOG.out, NOBODY);
  dogs.set(dog, DOG.loose, 0);
  dogs.set(dog, DOG.friend, NOBODY);
  dogs.set(dog, DOG.trust, 0);
  dogs.set(dog, DOG.feeder, NOBODY);
  dogs.set(dog, DOG.node, node);
  dogs.set(dog, DOG.before, node);
  for (const field of [DOG.fromX, DOG.toX]) dogs.set(dog, field, Math.round(nodeX[node]! * CENTIMETRES_PER_METRE));
  for (const field of [DOG.fromZ, DOG.toZ]) dogs.set(dog, field, Math.round(nodeZ[node]! * CENTIMETRES_PER_METRE));
  dogs.set(dog, DOG.departTick, tick);
  dogs.set(dog, DOG.arriveTick, tick);
  dogs.set(dog, DOG.nextTick, tick + 1);
}

/** Fills slot `dog` with one that nobody is out with or feeding; the draws its name and place go on from. */
export function whelp(state: CityState, dog: number): () => number {
  const { dogs } = state;
  const draw = residentDraws(state.seed, dog, STREAM.pets, 0);
  dogs.set(dog, DOG.coat, 1 + Math.floor(draw() * 65535));
  dogs.set(dog, DOG.out, NOBODY);
  dogs.set(dog, DOG.feeder, NOBODY);
  dogs.set(dog, DOG.hurtTick, NEVER_TICK);
  return draw;
}

/** The city's dogs at its start, among the residents from `first` to `end`: the fondest grown-ups of different homes have one each, and the strays are at corners of the seed's choosing. */
export function giveStartingDogs(state: CityState, first: number, end: number): void {
  const { dogs, index } = state;
  const fondest = Array.from({ length: end - first }, (_, at) => first + at)
    .filter((resident) => isPersonOf(state, resident, 0, ADULT_AGE))
    .sort((one, other) => traitOf(state, other, ANIMAL_LOVE) - traitOf(state, one, ANIMAL_LOVE) || one - other);
  let dog = 0;
  for (let at = 0; at < fondest.length && dog < dogs.homed; at++) {
    const owner = fondest[at]!;
    if (hasDog(state, intAt(state, owner, RESIDENT_INT.home))) continue;
    const draw = whelp(state, dog);
    dogs.set(dog, DOG.name, 1 + Math.floor(draw() * DOG_NAME_COUNT));
    dogs.set(dog, DOG.walkedTick, -Math.floor(draw() * WALK_EVERY_TICKS));
    giveHome(state, dog, owner);
    dog++;
  }
  for (let stray = 0; stray < dogs.strays; stray++, dog++) {
    const draw = whelp(state, dog);
    dogs.set(dog, DOG.fedTick, -HUNGRY_AFTER_TICKS);
    const home = index.homes[Math.floor(draw() * index.homes.length)];
    if (home !== undefined) putOnStreet(state, dog, index.carNode[home]!, 0);
  }
}
