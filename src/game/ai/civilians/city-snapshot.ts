import { CITY_FIELDS, DOUBLES, type Numbers, type Sent } from "./city-fields.ts";
import { EVENT_TRIPLE, NO_SEAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { EVENT_LOG_CAPACITY, NOT_A_CIVILIAN } from "./civilian-crowd-constants.ts";
import { commitResident, measurePath, type CityState } from "./civilian-state.ts";
import { forgetChanges } from "./civilian-wire.ts";
import { SIGN_SPOT_COUNT } from "./feed-signs.ts";
import { SERVICE } from "./litter-table.ts";
import { bringUpToDate, recountPlaces } from "./society-heirs.ts";

/**
 * The city as it stands between two ticks, for who joins late: every field that `CITY_FIELDS` sends, then the crowd's event log. The event log alone cannot bring a joiner up to date once it is full (it keeps the newest
 * `EVENT_LOG_CAPACITY`). The bytes: a head of whole numbers (whose city it is and how long its rows are, then how many numbers each part has), then the parts, each from a multiple of `ALIGN`, as the arrays lie in memory
 * (little-endian on every machine a browser runs on).
 */
const ALIGN = 8;
const IDENTITY = 4;
const HEAD_BYTES = Int32Array.BYTES_PER_ELEMENT;
/** An event's kind is a byte and its subject two on the wire (`crowd-codec.ts`). */
const KIND_MOST = 0xff;
const SUBJECT_MOST = 0xffff;

type Part = { name: string; field: Sent };
const PARTS: readonly Part[] = Object.entries(CITY_FIELDS).flatMap(([name, field]) => (typeof field === "string" ? [] : [{ name, field }]));
/** The rows are what other parts are judged by. */
const partOf = (field: keyof CityState): number => PARTS.findIndex(({ name }) => name === field);
const ROWS = partOf("ints");
const [PLACES, SIGNS, SIGN_ENDS] = [partOf("closedUntilTick"), partOf("signOf"), partOf("signUntil")] as const;
const LITTER = partOf("litter");
const HEAD = IDENTITY + PARTS.length + 1;

const aligned = (bytes: number): number => Math.ceil(bytes / ALIGN) * ALIGN;

function identityOf(state: CityState): number[] {
  return [state.seed, state.capacity, RESIDENT_INT_STRIDE, RESIDENT_FLOAT_STRIDE];
}

/** `state` and the crowd's event `log` as one run of bytes; both are only read. */
export function packCity(state: CityState, log: Float64Array): Uint8Array<ArrayBuffer> {
  const given: Numbers[] = [...PARTS.map(({ field }) => field.give(state)), log];
  const parts: Numbers[] = [Int32Array.from([...identityOf(state), ...given.map(({ length }) => length)]), ...given];
  const out = new Uint8Array(parts.reduce((bytes, part) => bytes + aligned(part.byteLength), 0));
  let at = 0;
  for (const part of parts) {
    out.set(new Uint8Array(part.buffer, part.byteOffset, part.byteLength), at);
    at += aligned(part.byteLength);
  }
  return out;
}

/** What a player is told of a city with less in it than cities have now; the fault itself follows for us. */
const OLDER_CITY = "This city was saved by an older version of the game and cannot be opened";

/** The parts of `buffer` in their order, the log last, or what is wrong with its lengths. */
function partsOf(state: CityState, buffer: ArrayBuffer): Numbers[] | string {
  if (buffer.byteLength < HEAD * HEAD_BYTES) return "cut short";
  const head = new Int32Array(buffer, 0, HEAD);
  const identity = identityOf(state);
  if (identity.some((number, at) => head[at] !== number)) return `another city: ${head.subarray(0, IDENTITY).join(", ")} for ${identity.join(", ")}`;
  const parts: Numbers[] = [];
  let from = aligned(HEAD * HEAD_BYTES);
  for (let part = 0; part <= PARTS.length; part++) {
    const form = PARTS[part]?.field.form ?? DOUBLES;
    const length = head[IDENTITY + part]!;
    if (length < 0 || from + length * form.bytes > buffer.byteLength) return `${OLDER_CITY} (part ${part} of ${length} numbers does not fit)`;
    parts.push(form.view(buffer, from, length));
    from += aligned(length * form.bytes);
  }
  return from === buffer.byteLength ? parts : `${OLDER_CITY} (${buffer.byteLength} bytes for ${from})`;
}

function logFault(log: Numbers): string | null {
  if (log.length % EVENT_TRIPLE !== 0 || log.length > EVENT_LOG_CAPACITY * EVENT_TRIPLE) return `a log of ${log.length} numbers`;
  for (let at = 0; at < log.length; at += EVENT_TRIPLE) {
    const kind = log[at]!;
    const subject = log[at + 1]!;
    if (!Number.isInteger(kind) || kind < 0 || kind > KIND_MOST || !Number.isInteger(subject) || subject < 0 || subject > SUBJECT_MOST || !Number.isFinite(log[at + 2])) return `log entry ${at / EVENT_TRIPLE} is ${kind}, ${subject}, ${log[at + 2]}`;
  }
  return null;
}

/** What follows from the parts taken: who holds which seat, how many live and work where, how far along her path each node lies. */
function settleCity(state: CityState): void {
  const { ints } = state;
  state.seatOwner.fill(NOT_A_CIVILIAN);
  state.occupants.fill(0);
  state.headcount.fill(0);
  state.alive = 0;
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    const seat = ints[base + RESIDENT_INT.seat]!;
    if (seat !== NO_SEAT && ints[base + RESIDENT_INT.alive] === 1) state.seatOwner[state.venues.seatBase[ints[base + RESIDENT_INT.place]!]! + seat] = resident;
    commitResident(state, resident);
    measurePath(state, resident);
  }
  forgetChanges(state);
  state.signVersion++;
  state.litter.version++;
}

/**
 * The city a host packed (`packCity`), taken into `state`: one of the same seed, map and size that nobody has stepped yet. The host's event log, or what is wrong with the bytes: they are a peer's, so all of them are looked at
 * (lengths, ranges, what the rows say of each other) before the first number is written, and a fault leaves `state` as it was.
 */
export function takeCity(state: CityState, bytes: Uint8Array): Float64Array | string {
  // A copy that begins at 0: a view of numbers has to lie on a multiple of their size.
  const parts = partsOf(state, bytes.slice().buffer);
  if (typeof parts === "string") return parts;
  const litter = parts[LITTER]!;
  // A city saved before there was an ice cream truck: nothing says when that service runs again.
  const isOlder = litter.length === state.litter.ints.length - 1;
  if (isOlder) parts[LITTER] = Int32Array.of(...litter.subarray(0, SERVICE.iceCream), 0, ...litter.subarray(SERVICE.iceCream));
  for (const [part, { name, field }] of PARTS.entries()) {
    const fault = field.fault(state, parts[part]!, parts[ROWS]!);
    if (fault !== null) return field.isShort?.(state, parts[part]!) === true ? `${OLDER_CITY} (${name}: ${fault})` : `${name}: ${fault}`;
  }
  const fault = logFault(parts.at(-1)!);
  if (fault !== null) return fault;
  const places = parts[PLACES]!.length;
  if (parts[SIGNS]!.length !== places * SIGN_SPOT_COUNT || parts[SIGN_ENDS]!.length !== places * SIGN_SPOT_COUNT) return `signs of more or fewer than ${places} places`;
  for (const [part, { field }] of PARTS.entries()) field.take(state, parts[part]!);
  recountPlaces(state, places);
  bringUpToDate(state, isOlder);
  settleCity(state);
  return Float64Array.from(parts.at(-1)!);
}
