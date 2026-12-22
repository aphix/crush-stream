import { MAX_CARS } from "../scenes/fleet.ts";
import type { Reader, Writer } from "./codec.ts";

/** Most bins and boxes the table has: past it the one longest at rest is forgotten, and a guest who joins later sees it topple where it stood. */
const MOVED_MAX = 64;
/** A row's `who` past the players' car indexes: it lies at `pose`, or was let go of there at `vel` and flies. */
export const MOVED = { rest: 254, loose: 255 } as const;
/** Floats of a row's pose: its middle (x, y, z in m) and its turn (x, y, z, w). */
export const MOVED_POSE = 7;

const CENTIMETRES = 100;
const METRES_PER_STEP = 1 / CENTIMETRES;
/** A turn's part, -1 to 1, in a byte. */
const TURN_STEPS = 127.5;
/** A turn read from the wire is a unit one to within this: four parts, each half a step off. */
const TURN_SLACK = 0.05;

const _triple = new Float32Array(3);

/** The bins and news boxes off their spots, as the host has them: in whose hands, flying or at rest, and how often each was let go of. */
export class MovedProps {
  count = 0;
  readonly prop = new Uint16Array(MOVED_MAX);
  /** The car index of the player whose hands hold it, or `MOVED`. */
  readonly who = new Uint8Array(MOVED_MAX);
  /** Steps (it wraps) each time hands let go of it, so every machine lets go once. */
  readonly releases = new Uint8Array(MOVED_MAX);
  readonly pose = new Float32Array(MOVED_POSE * MOVED_MAX);
  readonly vel = new Float32Array(3 * MOVED_MAX);

  get full(): boolean {
    return this.count === MOVED_MAX;
  }

  /** The row of placement `prop`, -1 for none. */
  find(prop: number): number {
    for (let row = 0; row < this.count; row++) if (this.prop[row] === prop) return row;
    return -1;
  }

  /** The row car `car`'s player holds, -1 for none. */
  heldBy(car: number): number {
    for (let row = 0; row < this.count; row++) if (this.who[row] === car) return row;
    return -1;
  }

  /** A new row for placement `prop`, at rest and never held; in a full table the oldest one in nobody's hands goes. */
  add(prop: number): number {
    if (this.full) {
      let old = 0;
      while (old < MOVED_MAX - 1 && this.who[old]! < MAX_CARS) old++;
      this.remove(old);
    }
    const row = this.count++;
    this.prop[row] = prop;
    this.who[row] = MOVED.rest;
    this.releases[row] = 0;
    this.pose.fill(0, MOVED_POSE * row, MOVED_POSE * (row + 1));
    this.pose[MOVED_POSE * row + 6] = 1;
    this.vel.fill(0, 3 * row, 3 * row + 3);
    return row;
  }

  /** The rows after `row` move up one, in their order. */
  remove(row: number): void {
    this.prop.copyWithin(row, row + 1, this.count);
    this.who.copyWithin(row, row + 1, this.count);
    this.releases.copyWithin(row, row + 1, this.count);
    this.pose.copyWithin(MOVED_POSE * row, MOVED_POSE * (row + 1), MOVED_POSE * this.count);
    this.vel.copyWithin(3 * row, 3 * (row + 1), 3 * this.count);
    this.count--;
  }

  copy(from: MovedProps): void {
    this.count = from.count;
    this.prop.set(from.prop);
    this.who.set(from.who);
    this.releases.set(from.releases);
    this.pose.set(from.pose);
    this.vel.set(from.vel);
  }

  /** A count, then 20 bytes a row: placement u16, who u8, releases u8, middle i16x3 cm, velocity i16x3 cm/s, turn u8x4. */
  write(w: Writer): void {
    w.u8(this.count);
    for (let row = 0; row < this.count; row++) {
      w.u16(this.prop[row]!);
      w.u8(this.who[row]!);
      w.u8(this.releases[row]!);
      w.q16s(this.pose, 3, CENTIMETRES, MOVED_POSE * row);
      w.q16s(this.vel, 3, CENTIMETRES, 3 * row);
      for (let part = 3; part < MOVED_POSE; part++) w.u8(Math.round((this.pose[MOVED_POSE * row + part]! + 1) * TURN_STEPS));
    }
  }
}

/** What `MovedProps.write` wrote; throws a RangeError on what no build writes (it comes from a peer). */
export function readMovedProps(r: Reader): MovedProps {
  const out = new MovedProps();
  const count = r.u8();
  if (count > MOVED_MAX) throw new RangeError("too many moved props");
  for (let row = 0; row < count; row++) {
    out.prop[row] = r.u16();
    const who = r.u8();
    if (who >= MAX_CARS && who !== MOVED.rest && who !== MOVED.loose) throw new RangeError("a moved prop's holder");
    out.who[row] = who;
    out.releases[row] = r.u8();
    r.q16s(_triple, 3, METRES_PER_STEP);
    out.pose.set(_triple, MOVED_POSE * row);
    r.q16s(_triple, 3, METRES_PER_STEP);
    out.vel.set(_triple, 3 * row);
    let square = 0;
    for (let part = 3; part < MOVED_POSE; part++) {
      const value = r.u8() / TURN_STEPS - 1;
      out.pose[MOVED_POSE * row + part] = value;
      square += value * value;
    }
    const length = Math.sqrt(square);
    if (Math.abs(length - 1) > TURN_SLACK) throw new RangeError("a moved prop's turn");
    for (let part = 3; part < MOVED_POSE; part++) out.pose[MOVED_POSE * row + part]! /= length;
  }
  out.count = count;
  return out;
}
