import { FLAG, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { markDirty, type CityState } from "./civilian-state.ts";

/**
 * What people are out together for, in `RESIDENT_INT.groupKind`; `sentHome`: with nobody any more, on the way home by order of the police; `lift`: in a friend's car, which drops them off one after the other;
 * `gamers`: they play games at the home of the one who asked; `catch`: two children throw a ball about at the court; `fetched`: a child who stayed out after dark and the grown-up who has come for it.
 */
export const GROUP = { none: 0, friends: 1, family: 2, sentHome: 3, lift: 4, gamers: 5, catch: 6, fetched: 7 } as const;

/** Friends out together, or a family at a meal: who leads, the place they meet at, the one they are off to or at, and the tick they set out together. */
export type Group = { lead: number; kind: number; meet: number; place: number; tick: number };

/** The most of them: a table's worth. */
export const GROUP_MOST = 6;
/** Somebody late is waited for this long after they were to set out. */
export const WAIT_TICKS = 35 * TICKS_PER_GAME_MINUTE;

const reading: Group = { lead: NO_PLACE, kind: GROUP.none, meet: NO_PLACE, place: NO_PLACE, tick: 0 };

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function setInt(state: CityState, resident: number, field: number, value: number): void {
  state.ints[resident * RESIDENT_INT_STRIDE + field] = value;
}

/** The group `resident` is out with, null for none: one object, filled anew by each call. */
export function groupOf(state: CityState, resident: number): Group | null {
  const kind = intAt(state, resident, RESIDENT_INT.groupKind);
  if (intAt(state, resident, RESIDENT_INT.groupLead) === NO_PLACE || kind === GROUP.sentHome) return null;
  reading.lead = intAt(state, resident, RESIDENT_INT.groupLead);
  reading.kind = kind;
  reading.meet = intAt(state, resident, RESIDENT_INT.groupMeet);
  reading.place = intAt(state, resident, RESIDENT_INT.groupPlace);
  reading.tick = intAt(state, resident, RESIDENT_INT.groupTick);
  return reading;
}

/** `resident` is out with nobody any more; when she was is kept. */
export function leaveGroup(state: CityState, resident: number): void {
  setInt(state, resident, RESIDENT_INT.groupLead, NO_PLACE);
  setInt(state, resident, RESIDENT_INT.groupKind, GROUP.none);
  markDirty(state, resident);
}

/** `resident` goes home from wherever her walk takes her, whatever she was out for. */
export function orderHome(state: CityState, resident: number): void {
  setInt(state, resident, RESIDENT_INT.groupLead, resident);
  setInt(state, resident, RESIDENT_INT.groupKind, GROUP.sentHome);
  markDirty(state, resident);
}

export function joinGroup(state: CityState, resident: number, group: Group): void {
  setInt(state, resident, RESIDENT_INT.groupLead, group.lead);
  setInt(state, resident, RESIDENT_INT.groupKind, group.kind);
  setInt(state, resident, RESIDENT_INT.groupMeet, group.meet);
  setInt(state, resident, RESIDENT_INT.groupPlace, group.place);
  setInt(state, resident, RESIDENT_INT.groupTick, group.tick);
  markDirty(state, resident);
}

/** Whoever is in `lead`'s group into `out`, `lead` first: how many. */
export function gatherMembers(state: CityState, lead: number, out: Int32Array): number {
  let count = 1;
  out[0] = lead;
  for (let resident = 0; resident < state.capacity && count < GROUP_MOST; resident++) {
    if (resident !== lead && intAt(state, resident, RESIDENT_INT.groupLead) === lead && intAt(state, resident, RESIDENT_INT.alive) === 1) out[count++] = resident;
  }
  return count;
}

/** Whether `resident` is ill or in trouble: friends go without her, and miss her. */
export function isKeptAway(state: CityState, resident: number): boolean {
  return (intAt(state, resident, RESIDENT_INT.flags) & (FLAG.hurt | FLAG.injured | FLAG.custody)) !== 0;
}
