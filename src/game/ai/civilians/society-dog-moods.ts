import { hypot2 } from "../../kernel/physics-core.js";
import { FIGURE_KG } from "../../scenes/figure-strike.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { drawnAt } from "./civilian-aside.ts";
import { STATURE_OF_AGE } from "./civilian-ages.ts";
import { fitnessOf } from "./civilian-body.ts";
import { dayOf } from "./civilian-clock.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, STREAM } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { DOG, NOBODY, STREET } from "./dog-table.ts";
import { DEED, dogKg, TEMPER, temperOf } from "./dog-temper.ts";
import { isActing } from "./society-cues.ts";

/** What a dog on the leash makes of the dogs and cats it comes by, by its temper (`dog-temper.ts`). */

/** It minds a cat this near (m) its person, and a dog this near by its temper (`TEMPER`): one that is shy hides from it, one that barks does so from afar, and two play whose people stand no farther apart. */
const CAT_NOTICED = 7;
const PLAYS_WITHIN = 4.6;
const REACH: Readonly<Record<number, number>> = { [TEMPER.friendly]: PLAYS_WITHIN, [TEMPER.playful]: PLAYS_WITHIN, [TEMPER.barker]: 9, [TEMPER.catHater]: PLAYS_WITHIN, [TEMPER.timid]: 5 };
/** It is at it so long (ticks), and then takes no notice of anybody for a while. */
const BARK_TICKS = { least: 6, most: 14 } as const;
const PLAY_TICKS = { least: 16, most: 36 } as const;
const HIDE_TICKS = { least: 8, most: 16 } as const;
const SETTLED_TICKS = 40;
/** A barker does not go for the same one again for so long (ticks): on the same way home the two of them would never be done. */
const SAME_ONE_TICKS = 240;
/** A game shorter than this (ticks) is not begun. */
const LEAST_GAME = 6;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Where dog `dog` is about at `tick`, by its person if it is out with one, into `out`; false for one that is indoors, hurt or on nobody's row. */
function dogAt(state: CityState, dog: number, tick: number, out: { x: number; z: number }): boolean {
  const { dogs } = state;
  if (!dogs.isWell(dog)) return false;
  const walker = dogs.get(dog, DOG.out);
  if (walker !== NOBODY) return drawnAt(state, walker, tick / DECISION_HZ, out);
  if (dogs.get(dog, DOG.owner) !== STREET && dogs.get(dog, DOG.loose) === 0) return false;
  const depart = dogs.get(dog, DOG.departTick);
  const span = dogs.get(dog, DOG.arriveTick) - depart;
  const share = span > 0 ? Math.max(0, Math.min(1, (tick - depart) / span)) : 1;
  out.x = (dogs.get(dog, DOG.fromX) + (dogs.get(dog, DOG.toX) - dogs.get(dog, DOG.fromX)) * share) / CENTIMETRES_PER_METRE;
  out.z = (dogs.get(dog, DOG.fromZ) + (dogs.get(dog, DOG.toZ) - dogs.get(dog, DOG.fromZ)) * share) / CENTIMETRES_PER_METRE;
  return true;
}

/** Where row `row` of the crowd's bodies, a resident's or a dog's, is about at `tick`, into `out`; false when nobody sees it. */
export function bodyAt(state: CityState, row: number, tick: number, out: { x: number; z: number }): boolean {
  return row < state.capacity ? drawnAt(state, row, tick / DECISION_HZ, out) : dogAt(state, row - state.capacity, tick, out);
}

/** What the leash asks of resident `walker` when dog `dog` throws itself into it: the dog's weight to hers, less to one in good form and more to one in bad. */
export function strainOf(state: CityState, dog: number, walker: number, tick: number): number {
  const size = STATURE_OF_AGE[ageOf(state, walker, dayOf(tick, state.startHour))]!;
  return dogKg(state.dogs.get(dog, DOG.coat)) / (FIGURE_KG * size * size * size * (0.5 + fitnessOf(state, walker)));
}

const here = { x: 0, z: 0 };
const there = { x: 0, z: 0 };

/** The dog nearest `here` within `reach` m, `dog` apart, -1 for none; `isForPlay`: of those that would play with it now. */
function nearestDog(state: CityState, dog: number, tick: number, reach: number, isForPlay: boolean): number {
  let nearest = -1;
  let least = reach;
  for (let other = 0; other < state.dogs.capacity; other++) {
    if (other === dog || (isForPlay && !(isIdle(state, other, tick) && wouldPlay(state, dog, other))) || !dogAt(state, other, tick, there)) continue;
    const away = hypot2(there.x - here.x, there.z - here.z);
    if (away >= least) continue;
    least = away;
    nearest = other;
  }
  return nearest;
}

/** The cat of the cast nearest `here` within `reach` m, -1 for none. */
function nearestCat(state: CityState, tick: number, reach: number): number {
  let nearest = -1;
  let least = reach;
  for (let animal = 0; animal < state.cast.length; animal++) {
    if (intAt(state, animal, RESIDENT_INT.species) !== SPECIES.cat || intAt(state, animal, RESIDENT_INT.alive) === 0 || !drawnAt(state, animal, tick / DECISION_HZ, there)) continue;
    const away = hypot2(there.x - here.x, there.z - here.z);
    if (away >= least) continue;
    least = away;
    nearest = animal;
  }
  return nearest;
}

/** The temper of dog `dog`. */
export function temperIn(state: CityState, dog: number): number {
  return temperOf(state.dogs.get(dog, DOG.coat));
}

/** Whether dog `dog` is on the leash and at nothing, nor just over it. */
function isIdle(state: CityState, dog: number, tick: number): boolean {
  const { dogs } = state;
  return dogs.isWell(dog) && dogs.get(dog, DOG.leashed) === 1 && dogs.get(dog, DOG.out) !== NOBODY && tick >= dogs.get(dog, DOG.deedUntil) + (dogs.get(dog, DOG.deed) === DEED.none ? 0 : SETTLED_TICKS);
}

/** The row of the crowd's bodies nearest dog `dog` within `reach` m that it would go for now, -1 for none: another dog, for one that hates cats a cat. */
export function provokerOf(state: CityState, dog: number, tick: number, reach: number): number {
  const temper = temperIn(state, dog);
  if ((temper !== TEMPER.barker && temper !== TEMPER.catHater) || !isIdle(state, dog, tick) || !dogAt(state, dog, tick, here)) return -1;
  if (temper === TEMPER.catHater) return nearestCat(state, tick, reach);
  const other = nearestDog(state, dog, tick, reach, false);
  return other < 0 ? -1 : state.capacity + other;
}

function begin(state: CityState, dog: number, deed: number, row: number, until: number): void {
  const { dogs } = state;
  dogs.set(dog, DOG.deed, deed);
  dogs.set(dog, DOG.deedWith, row);
  dogs.set(dog, DOG.deedUntil, until);
}

/** Until when the person of dog `dog` stands and waits for it, `tick` when she does not. */
function waitsUntil(state: CityState, dog: number, tick: number): number {
  const walker = state.dogs.get(dog, DOG.out);
  const waits = isActing(state, walker, tick) && intAt(state, walker, RESIDENT_INT.act) === ACTIVITY.leadDog;
  return waits ? Math.max(tick, state.dogs.get(dog, DOG.arriveTick)) : tick;
}

/** Whether dogs `one` and `other` would play: one of them is always up for it, and neither has anything against it. */
function wouldPlay(state: CityState, one: number, other: number): boolean {
  const [mine, theirs] = [temperIn(state, one), temperIn(state, other)];
  const isGame = (temper: number): boolean => temper !== TEMPER.barker && temper !== TEMPER.timid;
  return isGame(mine) && isGame(theirs) && (mine === TEMPER.playful || theirs === TEMPER.playful);
}

function lasts(ticks: { readonly least: number; readonly most: number }, draw: () => number): number {
  return Math.round(ticks.least + (ticks.most - ticks.least) * draw());
}

/** Both of them play while both their people wait, if that is long enough. */
function playTogether(state: CityState, dog: number, other: number, tick: number, draw: () => number): void {
  const until = Math.min(waitsUntil(state, dog, tick), waitsUntil(state, other, tick), tick + lasts(PLAY_TICKS, draw));
  if (until - tick < LEAST_GAME) return;
  begin(state, dog, DEED.play, state.capacity + other, until);
  begin(state, other, DEED.play, state.capacity + dog, until);
}

/** Whether the last that dog `dog` was at was dog `other`, not long ago. */
function hasHad(state: CityState, dog: number, other: number, tick: number): boolean {
  const { dogs } = state;
  return dogs.get(dog, DOG.deed) !== DEED.none && dogs.get(dog, DOG.deedWith) === state.capacity + other && tick < dogs.get(dog, DOG.deedUntil) + SAME_ONE_TICKS;
}

/** Dog `dog`, on the leash, sees who is about at `tick`: it barks at them, plays with them or hides behind its person, and a barker answers one that barks at it. */
export function noticeOthers(state: CityState, dog: number, tick: number): void {
  if (!isIdle(state, dog, tick) || !dogAt(state, dog, tick, here)) return;
  const draw = residentDraws(state.seed, dog, STREAM.pets, tick);
  const temper = temperIn(state, dog);
  if (temper === TEMPER.catHater) {
    const cat = nearestCat(state, tick, CAT_NOTICED);
    if (cat >= 0) {
      begin(state, dog, DEED.bark, cat, tick + lasts(BARK_TICKS, draw));
      return;
    }
  }
  const other = nearestDog(state, dog, tick, REACH[temper]!, temper !== TEMPER.barker && temper !== TEMPER.timid);
  if (other < 0) return;
  if (temper === TEMPER.barker) {
    if (hasHad(state, dog, other, tick)) return;
    begin(state, dog, DEED.bark, state.capacity + other, tick + lasts(BARK_TICKS, draw));
    if (temperIn(state, other) === TEMPER.barker && isIdle(state, other, tick) && !hasHad(state, other, dog, tick)) begin(state, other, DEED.bark, state.capacity + dog, tick + lasts(BARK_TICKS, draw));
  } else if (temper === TEMPER.timid) begin(state, dog, DEED.hide, state.capacity + other, tick + lasts(HIDE_TICKS, draw));
  else playTogether(state, dog, other, tick, draw);
}
