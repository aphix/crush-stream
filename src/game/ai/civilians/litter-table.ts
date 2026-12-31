/** What lies about in the streets, named as the held things leave it (`heldItem(id).litter`). */
export const LITTER = { cup: 0, can: 1, bottle: 2, takeaway: 3, paper: 4, mess: 5, soda: 6, slice: 7, sandwich: 8, burger: 9, fries: 10, hotDog: 11, bagel: 12, groceries: 13, wrapper: 14, bat: 15, stick: 16 } as const;
export const LITTER_COUNT = Object.keys(LITTER).length;
/** The kinds, as bits, that are played with: they lie in the same table, and nobody clears them away. */
const GEAR = (1 << LITTER.bat) | (1 << LITTER.stick);

/** Whether a piece of `kind` lies where it was left until somebody plays with it. */
export function isGear(kind: number): boolean {
  return kind >= 0 && ((GEAR >> kind) & 1) === 1;
}

/** The city's own vehicles, as `LitterTable.ints` starts with them: the crowd tick each is out of service until. */
export const SERVICE = { bus: 0, truck: 1, sweeper: 2, iceCream: 3 } as const;
export const SERVICE_COUNT = Object.keys(SERVICE).length;

/** Most pieces lying in the city at once: one more, and the oldest goes. Tuned by feel: a street has a few, not a carpet. */
export const LITTER_CAP = 96;
/** Pieces a street bin holds before it overflows. */
export const BIN_ROOM = 8;
/** A piece in `LitterTable.ints`: its kind (`NO_PIECE`: the slot is free), where it lies and how high (cm), and the tick it was put there. */
export const PIECE = { kind: 0, x: 1, z: 2, y: 3, tick: 4 } as const;
export const PIECE_INTS = 5;
export const NO_PIECE = -1;

/** The litter, the bins' fill and the services' outages in one array, which goes out whole in a tick's answer when a tick changed it (`dirty`). */
export class LitterTable {
  /** Where the bins and the benches stand (x, z pairs). */
  readonly bins: Float32Array;
  readonly benches: Float32Array;
  readonly ints: Int32Array;
  readonly binBase = SERVICE_COUNT;
  readonly pieceBase: number;
  dirty = false;
  /** Goes up whenever a crowd's own copy of the table takes a new state, so its drawing knows. */
  version = 0;

  constructor(bins: Float32Array, benches: Float32Array) {
    this.bins = bins;
    this.benches = benches;
    this.pieceBase = SERVICE_COUNT + bins.length / 2;
    this.ints = new Int32Array(this.pieceBase + LITTER_CAP * PIECE_INTS);
    for (let slot = 0; slot < LITTER_CAP; slot++) this.ints[this.pieceBase + slot * PIECE_INTS + PIECE.kind] = NO_PIECE;
  }
}
