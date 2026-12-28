/**
 * A long message (the highlight reel, `MSG.reelPart`; the host's city, `MSG.city`) cut into frames the relay's message cap (240 KiB) and WebRTC's (256 KiB)
 * take. Type, flags (`FIRST`, `LAST`), then up to `PART_BYTES` bytes of the message. The reliable channel is ordered, so the
 * parts arrive in sequence; a `FIRST` part starts a fresh message (one that never finished is dropped), and the `LAST` one
 * ends it.
 */
const FIRST = 1;
const LAST = 2;
export const PART_BYTES = 32 * 1024;
/** A receiver never gathers more than this: no message deflates to near it. */
const GATHERED_MOST = 4 << 20;

/** `msg` as the frames of type `type` to send, in order. */
export function messageParts(type: number, msg: Uint8Array): Uint8Array<ArrayBuffer>[] {
  const out: Uint8Array<ArrayBuffer>[] = [];
  for (let at = 0; at < msg.length; at += PART_BYTES) {
    const body = msg.subarray(at, at + PART_BYTES);
    const part = new Uint8Array(2 + body.length);
    part[0] = type;
    part[1] = (at === 0 ? FIRST : 0) | (at + PART_BYTES >= msg.length ? LAST : 0);
    part.set(body, 2);
    out.push(part);
  }
  return out;
}

/** A client's end: gathers one host's parts of one type back into the message. */
export class MessageParts {
  private parts: Uint8Array[] = [];
  private bytes = 0;

  /** The whole message when `part` completes it, else null (more to come, or a part that does not belong, which drops what was gathered). */
  take(part: Uint8Array): Uint8Array | null {
    const flags = part[1] ?? 0;
    const body = part.length - 2;
    // As `messageParts` cuts them: every one full but the last, and none empty. Smaller ones would make a list without end out of next to no bytes.
    const isCut = body === PART_BYTES || (body > 0 && body < PART_BYTES && (flags & LAST) !== 0);
    if (flags & FIRST || !isCut) this.reset();
    if (!isCut || (this.parts.length === 0 && !(flags & FIRST))) return null;
    this.bytes += body;
    if (this.bytes > GATHERED_MOST) {
      this.reset();
      return null;
    }
    this.parts.push(part.slice(2));
    if (!(flags & LAST)) return null;
    const msg = new Uint8Array(this.bytes);
    let at = 0;
    for (const p of this.parts) {
      msg.set(p, at);
      at += p.length;
    }
    this.reset();
    return msg;
  }

  /** Drops what was gathered: its sender is gone. */
  reset(): void {
    this.parts = [];
    this.bytes = 0;
  }
}
