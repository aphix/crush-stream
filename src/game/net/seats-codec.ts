import { MSG } from "./codec.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { MAX_ACTORS, SeatTable } from "../scenes/seat-table.ts";

/**
 * What the byte after the seats tells the peer it is sent to: nothing, or the host's answer to his get-in or get-out: carried out (`granted`), or why not (he shows the on-foot refusal text for it).
 * `locked`: the driver locked the door; `holdsOn`: he fights for his wheel, and the byte's high half says how much of it the player has; `stopping`: he stops to let his passenger out.
 */
export const SEATS_NOTICE = { none: 0, noCar: 1, tooFast: 2, doorBlocked: 3, granted: 4, locked: 5, holdsOn: 6, stopping: 7 } as const;
/** Notice values this build knows. */
const NOTICES = 8;
/** The notice's own bits, and the steps a wheel's grip is told in. */
const NOTICE_BITS = 4;
const NOTICE_MASK = (1 << NOTICE_BITS) - 1;
const GRIP_STEPS = NOTICE_MASK;

/** `holdsOn` with `grip` (0 to 1) of the wheel in the player's hands: never told as none while he has any. */
export function holdsOnNotice(grip: number): number {
  return SEATS_NOTICE.holdsOn | (Math.max(1, Math.min(GRIP_STEPS, Math.round(grip * GRIP_STEPS))) << NOTICE_BITS);
}

/** The `SEATS_NOTICE` of an answer, and the grip a `holdsOn` one tells. */
export const noticeOf = (answer: number): number => answer & NOTICE_MASK;
export const gripTold = (answer: number): number => (answer >> NOTICE_BITS) / GRIP_STEPS;

/** The `arg` byte of a guest's get-out act: the door he will climb out by, 1 the door at x sign +1, 2 the one at -1 (0: he names none). */
export function exitDoorArg(side: number): number {
  return side > 0 ? 1 : side < 0 ? 2 : 0;
}

/** The door (x sign) a get-out act's `arg` names; 0 for none or a value this build does not know (untrusted: a peer's). */
export function exitDoorOf(arg: number): number {
  return arg === 1 ? 1 : arg === 2 ? -1 : 0;
}

/**
 * Type byte, count byte, count byte of the city's cars, then per seated actor: actor, car, seat (row x 2 + side); per car of the city's: car, and what it is to the city, u16 (`SeatTable.cityCar`); then the notice byte and the number
 * of the act it answers, u16 (0 with no notice).
 */
const HEAD_BYTES = 3;
const ENTRY_BYTES = 3;
const TAIL_BYTES = 3;

/** The greatest number a car's entry holds (`SeatTable` keeps them in 16 bits, signed). */
const CODE_MOST = 0x7fff;

const scratch = new SeatTable();
const codes = new Int16Array(MAX_CARS);

/** `MSG.seats` for `table` with `notice` for the peer it goes to, the answer to his act numbered `act`. */
export function packSeats(table: SeatTable, notice: number, act = 0): Uint8Array<ArrayBuffer> {
  let cityCars = 0;
  for (let car = 0; car < MAX_CARS; car++) if (table.cityCar(car) >= 0) cityCars++;
  const out = new Uint8Array(HEAD_BYTES + (table.count + cityCars) * ENTRY_BYTES + TAIL_BYTES);
  out[0] = MSG.seats;
  out[1] = table.count;
  out[2] = cityCars;
  let at = HEAD_BYTES;
  for (let actor = 0; actor < MAX_ACTORS; actor++) {
    const car = table.carOf(actor);
    if (car < 0) continue;
    out[at++] = actor;
    out[at++] = car;
    out[at++] = table.seatOf(actor);
  }
  for (let car = 0; car < MAX_CARS; car++) {
    const code = table.cityCar(car);
    if (code < 0) continue;
    out[at++] = car;
    out[at++] = code & 0xff;
    out[at++] = code >> 8;
  }
  out[at] = notice;
  out[at + 1] = act & 0xff;
  out[at + 2] = act >> 8;
  return out;
}

/** The number of the act a `MSG.seats` that `readSeats` took answers. */
export function answeredAct(data: Uint8Array): number {
  return data[data.length - 2]! | (data[data.length - 1]! << 8);
}

/**
 * Reads a host's `MSG.seats` over `into`: the notice byte (`noticeOf`, `gripTold`), or -1 (and `into` untouched) for a message of another length or type, a number out of range,
 * an actor seated twice, a seat held twice or a car named twice (untrusted: whatever a peer sent).
 */
export function readSeats(data: Uint8Array, into: SeatTable): number {
  if (data.length < HEAD_BYTES + TAIL_BYTES || data[0] !== MSG.seats) return -1;
  const count = data[1]!;
  const notice = data[data.length - TAIL_BYTES]!;
  const cityCars = data[2]!;
  if (data.length !== HEAD_BYTES + (count + cityCars) * ENTRY_BYTES + TAIL_BYTES || noticeOf(notice) >= NOTICES || (notice > NOTICE_MASK && noticeOf(notice) !== SEATS_NOTICE.holdsOn)) return -1;
  scratch.clear();
  for (let entry = 0; entry < count; entry++) {
    const at = HEAD_BYTES + entry * ENTRY_BYTES;
    if (scratch.carOf(data[at]!) >= 0 || !scratch.sit(data[at]!, data[at + 1]!, data[at + 2]!)) return -1;
  }
  codes.fill(-1);
  for (let entry = count; entry < count + cityCars; entry++) {
    const at = HEAD_BYTES + entry * ENTRY_BYTES;
    const code = data[at + 1]! | (data[at + 2]! << 8);
    if (data[at]! >= MAX_CARS || codes[data[at]!] !== -1 || code > CODE_MOST) return -1;
    codes[data[at]!] = code;
  }
  for (let car = 0; car < MAX_CARS; car++) into.setCityCar(car, codes[car]!);
  into.clear();
  for (let entry = 0; entry < count; entry++) {
    const at = HEAD_BYTES + entry * ENTRY_BYTES;
    into.sit(data[at]!, data[at + 1]!, data[at + 2]!);
  }
  return notice;
}
