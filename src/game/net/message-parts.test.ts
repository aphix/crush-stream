import { describe, expect, it } from "vitest";
import { assertSameNumbers } from "../vehicle/test-support.ts";
import { MSG } from "./codec.ts";
import { MessageParts, messageParts, PART_BYTES } from "./message-parts.ts";

/** A message of `n` bytes, none repeating the one before. */
const message = (n: number): Uint8Array => Uint8Array.from({ length: n }, (_, i) => (i * 31 + (i >> 8)) & 255);

describe("given a highlight reel message split into fixed-size wire frames and gathered back by a receiver", () => {
  it("when messages of 1, one under, exactly, one over, and several frames' worth of bytes are split and gathered, then each comes back whole and nothing completes before the last frame", () => {
    for (const n of [1, PART_BYTES - 1, PART_BYTES, PART_BYTES + 1, 5 * PART_BYTES + 17]) {
      const msg = message(n);
      const parts = messageParts(MSG.reelPart, msg);
      expect(parts.length, `${n} bytes: frame count`).toBe(Math.ceil(n / PART_BYTES));
      expect(parts.every((part) => part[0] === MSG.reelPart), "every frame is of the type asked for").toBe(true);
      const gather = new MessageParts();
      const got = parts.map((p) => gather.take(p));
      expect(got.slice(0, -1).every((g) => g === null), "nothing before the last frame").toBeTruthy();
      assertSameNumbers(got.at(-1)!, msg, `${n} bytes`);
    }
  });

  it("when frames arrive that do not belong (a last or middle frame with no start, a frame with no flags, or a fresh start mid-reel), then none completes a reel and a fresh start replaces the half-gathered one", () => {
    const msg = message(3 * PART_BYTES);
    const parts = messageParts(MSG.reelPart, msg);
    const gather = new MessageParts();
    expect(gather.take(parts[2]!), "a last frame with no start gathers nothing").toBe(null);
    expect(gather.take(parts[1]!), "a middle frame with no start gathers nothing").toBe(null);
    expect(gather.take(new Uint8Array([MSG.reelPart])), "a frame with no flags").toBe(null);
    gather.take(parts[0]!);
    gather.take(parts[1]!);
    // A fresh start drops the half-gathered reel.
    const other = message(PART_BYTES + 5);
    const op = messageParts(MSG.reelPart, other);
    expect(gather.take(op[0]!)).toBe(null);
    assertSameNumbers(gather.take(op[1]!)!, other, "the restarted reel");
  });

  // mutation: sed -i 's/^    const isCut = body === PART_BYTES .*/    const isCut = body >= 0;/' src/game/net/message-parts.ts
  it("when a hostile stream sends frames that are empty or of a byte each, then none is kept, and a good message after them comes whole", () => {
    const gather = new MessageParts();
    for (const body of [0, 1, PART_BYTES - 1]) {
      const frame = (flags: number): Uint8Array => Uint8Array.from([MSG.reelPart, flags, ...new Uint8Array(body)]);
      expect(gather.take(frame(1)), `${body} bytes, the first`).toBe(null);
      for (let more = 0; more < 100; more++) expect(gather.take(frame(0)), `${body} bytes, one more`).toBe(null);
      expect(gather["parts"].length, `${body} bytes: frames kept`).toBe(0);
    }
    const msg = message(PART_BYTES + 9);
    const [first, last] = messageParts(MSG.reelPart, msg) as [Uint8Array, Uint8Array];
    gather.take(first);
    assertSameNumbers(gather.take(last)!, msg, "the good one");
  });

  it("when a hostile stream sends a first frame and over 200 middle frames with no end, then nothing completes and once past the cap what was gathered is dropped", () => {
    const gather = new MessageParts();
    const first = messageParts(MSG.reelPart, message(PART_BYTES))[0]!;
    first[1] = 1; // FIRST only: no end in sight
    const mid = first.slice();
    mid[1] = 0;
    expect(gather.take(first)).toBe(null);
    for (let i = 0; i < 200; i++) expect(gather.take(mid)).toBe(null);
    const last = mid.slice();
    last[1] = 2;
    expect(gather.take(last), "once over the cap, what was gathered is gone").toBe(null);
  });
});
