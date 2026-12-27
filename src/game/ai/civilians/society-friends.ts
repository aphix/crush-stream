import { hypot2 } from "../../kernel/physics-core.js";
import { FLAG, JOB_AGE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, STREAM } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { markDirty, residentName, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { noteEvent } from "./society-day.ts";

/** A friend's slot holds who it is times this, plus how much she likes them. */
const BOND_STEP = 128;
const BOND_MOST = 100;
/** How many people someone keeps up with; a new one takes the place of whoever she likes least. */
export const FRIEND_SLOTS = 4;
/** Liked this much or more, somebody is a friend: asked along of an evening, stood by in a fight. */
export const FRIEND_BOND = 25;
/** What a game day (a year of her life) without them takes off. */
const FADE_A_DAY = 1;
/** The friends people start out with: up to this many each, the best of this many looked at, by how near they live (a point for every so many metres) and how near in age (years), and how much the two like each other. */
const START_FRIENDS = 2;
const START_SCAN = 48;
const NEAR_METRES = 60;
const NEAR_YEARS = 12;
const START_BOND = { least: 30, span: 35 } as const;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Who is in slot `slot` of `resident`'s friends, -1 for nobody; `bondAt`: how much she likes them. */
export function friendAt(state: CityState, resident: number, slot: number): number {
  const kept = intAt(state, resident, RESIDENT_INT.friend0 + slot);
  return kept < 0 ? -1 : Math.floor(kept / BOND_STEP);
}

export function bondAt(state: CityState, resident: number, slot: number): number {
  const kept = intAt(state, resident, RESIDENT_INT.friend0 + slot);
  return kept < 0 ? 0 : kept % BOND_STEP;
}

function slotOf(state: CityState, resident: number, other: number): number {
  for (let slot = 0; slot < FRIEND_SLOTS; slot++) if (friendAt(state, resident, slot) === other) return slot;
  return -1;
}

/** How much `resident` likes `other`, 0 (a stranger, or no longer) to `BOND_MOST`. */
export function bondOf(state: CityState, resident: number, other: number): number {
  const slot = slotOf(state, resident, other);
  return slot < 0 ? 0 : bondAt(state, resident, slot);
}

function keep(state: CityState, resident: number, slot: number, other: number, bond: number): void {
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.friend0 + slot] = bond <= 0 ? -1 : other * BOND_STEP + Math.min(BOND_MOST, bond);
  markDirty(state, resident);
}

/** The slot a new acquaintance worth `bond` gets: a free one, else that of whoever she likes least when it is less than that; -1 for none. */
function roomFor(state: CityState, resident: number, bond: number): number {
  let weakest = -1;
  let least = bond;
  for (let slot = 0; slot < FRIEND_SLOTS; slot++) {
    const held = bondAt(state, resident, slot);
    if (held >= least) continue;
    least = held;
    weakest = slot;
  }
  return weakest;
}

/** `resident` likes `other` more by `by`: a line in her log at `tick` when it makes a friend of a stranger. One of the household is family, not kept here. */
export function warmTo(state: CityState, resident: number, other: number, by: number, tick: number): void {
  if (resident === other || intAt(state, resident, RESIDENT_INT.home) === intAt(state, other, RESIDENT_INT.home)) return;
  const known = slotOf(state, resident, other);
  const before = known < 0 ? 0 : bondAt(state, resident, known);
  const slot = known < 0 ? roomFor(state, resident, by) : known;
  if (slot < 0) return;
  keep(state, resident, slot, other, before + by);
  if (before < FRIEND_BOND && before + by >= FRIEND_BOND) noteEvent(state, resident, EVENT_CODE.newFriend, residentName(state, other), tick);
}

/** `resident` likes `other` less by `by`. */
export function coolTo(state: CityState, resident: number, other: number, by: number): void {
  const slot = slotOf(state, resident, other);
  if (slot >= 0) keep(state, resident, slot, other, bondAt(state, resident, slot) - by);
}

/** The slot of `gone` is somebody else's before long: nobody keeps it as a friend's. */
export function forgetFriend(state: CityState, gone: number): void {
  for (let resident = 0; resident < state.capacity; resident++) {
    const slot = slotOf(state, resident, gone);
    if (slot >= 0) keep(state, resident, slot, gone, 0);
  }
}

/** A game day passes: people drift apart who do nothing for it. */
export function fadeBonds(state: CityState, resident: number): void {
  for (let slot = 0; slot < FRIEND_SLOTS; slot++) if (friendAt(state, resident, slot) >= 0) keep(state, resident, slot, friendAt(state, resident, slot), bondAt(state, resident, slot) - FADE_A_DAY);
}

/** Nobody is anybody's friend yet. */
export function clearFriends(state: CityState, resident: number): void {
  for (let slot = 0; slot < FRIEND_SLOTS; slot++) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.friend0 + slot] = -1;
}

function makesFriends(state: CityState, resident: number): boolean {
  return intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.species) === SPECIES.person && (intAt(state, resident, RESIDENT_INT.flags) & FLAG.cast) === 0 && -intAt(state, resident, RESIDENT_INT.birthDay) >= JOB_AGE;
}

/** The friends the people from `first` to `end` have when the city starts: neighbours of about their age, liked both ways, more of them for the sociable. */
export function giveStartingFriends(state: CityState, first: number, end: number): void {
  const { placeX, placeZ } = state.index;
  for (let resident = first; resident < end; resident++) {
    if (!makesFriends(state, resident)) continue;
    const draw = residentDraws(state.seed, resident, STREAM.group, 0);
    const wanted = Math.round(START_FRIENDS * (0.5 + traitOf(state, resident, TRAIT.sociability)));
    const home = intAt(state, resident, RESIDENT_INT.home);
    for (let made = 0; made < wanted; made++) {
      const start = Math.floor(draw() * (end - first));
      let best = -1;
      let bestGap = Infinity;
      for (let step = 0; step < Math.min(START_SCAN, end - first); step++) {
        const other = first + ((start + step) % (end - first));
        const theirs = intAt(state, other, RESIDENT_INT.home);
        if (theirs === home || !makesFriends(state, other) || bondOf(state, resident, other) > 0) continue;
        const gap = hypot2(placeX[theirs]! - placeX[home]!, placeZ[theirs]! - placeZ[home]!) / NEAR_METRES + Math.abs(intAt(state, other, RESIDENT_INT.birthDay) - intAt(state, resident, RESIDENT_INT.birthDay)) / NEAR_YEARS;
        if (gap >= bestGap) continue;
        bestGap = gap;
        best = other;
      }
      if (best < 0) break;
      const bond = START_BOND.least + Math.floor(draw() * START_BOND.span);
      for (const [one, two] of [[resident, best], [best, resident]] as const) {
        const slot = roomFor(state, one, bond);
        if (slot >= 0) keep(state, one, slot, two, bond);
      }
    }
  }
}
