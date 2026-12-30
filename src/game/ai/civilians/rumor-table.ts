/** One thing people talk about in `RumorTable.ints`: what (a `NEWS`; `NO_NEWS`: a free slot), who did it (a resident, `playerOwner(actor)`, or `NOBODY` when nobody knows), at which place, when, and whether it is true; then whom the police want a word with over it (`NOBODY`: no one), whether they were called over it already, and when it was told on the pirate radio (0: not since it last happened). */
export const RUMOR = { news: 0, about: 1, place: 2, tick: 3, isTrue: 4, suspect: 5, called: 6, aired: 7 } as const;
export const RUMOR_INTS = Object.keys(RUMOR).length;
export const NO_NEWS = -1;
/** What the whole city talks about at once; more of it pushes the smallest out. */
export const RUMOR_SLOTS = 32;

/** What the city talks about, in one array that goes out whole in a tick's answer when a tick changed it (`dirty`). Who knows what of it, and in which version, is in the residents' rows (`rumor-memory.ts`). */
export class RumorTable {
  readonly ints = new Int32Array(RUMOR_SLOTS * RUMOR_INTS).fill(NO_NEWS);
  dirty = false;

  get(slot: number, field: number): number {
    return this.ints[slot * RUMOR_INTS + field]!;
  }

  set(slot: number, field: number, value: number): void {
    this.ints[slot * RUMOR_INTS + field] = value;
    this.dirty = true;
  }

  isTold(slot: number): boolean {
    return this.get(slot, RUMOR.news) !== NO_NEWS;
  }
}
