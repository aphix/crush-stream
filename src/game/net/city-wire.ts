import { MSG } from "./codec.ts";
import { deflate, inflate } from "./deflate.ts";
import { MessageParts, messageParts } from "./message-parts.ts";
import type { CrowdLink } from "./net-ports.ts";
import type { NetTransport } from "./transport.ts";

/** A guest is sent the city at most once in this long (ms), however often he asks. */
const CITY_EVERY_MS = 2000;
/** The most bytes a city inflates to: the largest there is (300 people) takes about 320 KB. */
const CITY_BYTES_MOST = 1 << 20;

/**
 * The host's city for a guest who joins late (`MSG.city`, reliable both ways): the guest asks with the bare type byte once he has heard the host's crowd clock and has no crowd of that city; the host answers with the city as
 * it stands (`CrowdLink.packedCity`), deflated and in parts. What happens after it comes with the crowd's event log (`MSG.crowd`), as for everybody.
 */
export class CityWire {
  /** Host: who has asked and has had no answer yet, and when each peer was last sent one (ms). */
  private readonly asking = new Set<string>();
  private readonly sentAt = new Map<string, number>();
  /** Guest: how many cities he has asked for that have yet to come, and whether one is being unpacked. */
  private owed = 0;
  private isUnpacking = false;
  private readonly parts = new MessageParts();

  /** Host: guest `from` asks. */
  asked(from: string): void {
    this.asking.add(from);
  }

  /** Host, with every snapshot: whoever has asked is sent the city, all of them the one packing. A host whose own city has yet to start answers when it has. */
  answer(link: CrowdLink, t: NetTransport, now: number): void {
    if (this.asking.size === 0) return;
    const due = [...this.asking].filter((peer) => now - (this.sentAt.get(peer) ?? -Infinity) >= CITY_EVERY_MS);
    const city = due.length === 0 ? null : link.packedCity();
    if (city === null) return;
    for (const peer of due) {
      this.asking.delete(peer);
      this.sentAt.set(peer, now);
    }
    void this.send(city, t, due);
  }

  /** Guest: asks host `to` for his city, if the link wants it. */
  ask(link: CrowdLink, t: NetTransport, to: string): void {
    if (!link.wantsCity()) return;
    this.owed++;
    t.send(new Uint8Array([MSG.city]), to, true);
  }

  /**
   * Guest: one part of the host's city, handed to `link` with the last one; `isHere`: whether he still follows that host once it is unpacked. One he did not ask for is not looked at, nor one that comes while another is being
   * unpacked: a kilobyte can claim `CITY_BYTES_MOST`, and a hostile host names a new city, to be asked for, as often as he likes.
   */
  async take(data: Uint8Array, link: CrowdLink, isHere: () => boolean): Promise<void> {
    if (this.owed === 0 || this.isUnpacking) return;
    const body = this.parts.take(data);
    if (body === null) return;
    this.owed--;
    this.isUnpacking = true;
    try {
      const city = await inflate(body, CITY_BYTES_MOST);
      if (isHere()) link.hearCity(city);
    } catch (err) {
      // Not a city: the guest waits no longer than he would for one that never came, and works it out from the event log.
      if (!(err instanceof RangeError)) throw err;
      console.warn("Crush Stream: the host's city could not be unpacked", err);
    } finally {
      this.isUnpacking = false;
    }
  }

  /** The room, or the host followed in it, is gone. */
  forget(): void {
    this.asking.clear();
    this.sentAt.clear();
    this.owed = 0;
    this.parts.reset();
  }

  private async send(city: Uint8Array<ArrayBuffer>, t: NetTransport, to: readonly string[]): Promise<void> {
    const parts = messageParts(MSG.city, await deflate(city));
    for (const peer of to) for (const part of parts) t.send(part, peer, true);
  }
}
