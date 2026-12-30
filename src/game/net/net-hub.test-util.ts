import { mulberry32 } from "../world/placements.ts";
import type { NetTx } from "./net-ports.ts";
import { NetTransport, type NetPeer } from "./transport.ts";

/** Frame time (ms) of a session loop: one host snapshot and one guest input per step. */
export const FRAME_MS = 1000 / 30;
/** The relay's message cap (bytes): a longer message never arrives. */
export const RELAY_MSG_MAX = 240 * 1024;

/** The shortest wait (ms) before a reliable message that got lost is sent again; on a slow link it is a round trip. */
const RESEND_MS = 400;

/** How bad a link is: every message is `delay` ms late and up to `jitter` more, and the shares `loss` (under 1) and `double` of them are lost or come twice, by draws from `seed`. */
export type Impairment = { delay: number; jitter: number; loss: number; double: number; seed: number };

/** One way between two peers. */
type Road = Impairment & { random: () => number; reliableDue: number; silentUntil: number };

/**
 * An in-memory room: every end reaches every other end unless their pair is cut (a connection blip).
 * A pair can be `impair`ed: unreliable messages are then late, lost, doubled and out of order; reliable ones are never
 * lost and keep their order, so one that has to be sent again is late and holds back all behind it, as on WebRTC's two channels.
 * An `unlisted` end is off every roster while its messages still flow (a link the host's transport
 * no longer reports, yet traffic gets through).
 */
export class Hub {
  readonly ends = new Map<string, Link>();
  readonly unlisted = new Set<string>();
  private readonly cut = new Set<string>();
  private queue: { due: number; fn: () => void }[] = [];
  private readonly roads = new Map<string, Road>();

  /** The time (ms) an impaired link runs on: a test sets it to its own clock. */
  now: () => number = () => 0;

  /** Each end's `meta` getter (a public host's relay tag), by peer id. */
  readonly metas = new Map<string, () => string>();

  readonly connect = (_tx: NetTx, _room: string, id: string, role: "host" | "client", meta: () => string = () => ""): NetTransport => {
    const end = new Link(this, id, role);
    this.ends.set(id, end);
    this.metas.set(id, meta);
    return end;
  };

  linked(a: string, b: string): boolean {
    return !this.cut.has(`${a}|${b}`);
  }

  /** Drop (or restore) the link between two peers, both ways. */
  setCut(a: string, b: string, on: boolean): void {
    for (const k of [`${a}|${b}`, `${b}|${a}`]) {
      if (on) this.cut.add(k);
      else this.cut.delete(k);
    }
  }

  /** Makes the link between two peers this bad from now on, both ways, each way with draws of its own; what is left out is none. */
  impair(a: string, b: string, how: Partial<Impairment>): void {
    const { delay = 0, jitter = 0, loss = 0, double = 0, seed = 1 } = how;
    if (loss >= 1) throw new RangeError("a link that loses everything is a cut");
    for (const [way, key] of [`${a}|${b}`, `${b}|${a}`].entries()) {
      const before = this.roads.get(key);
      this.roads.set(key, { delay, jitter, loss, double, seed, random: mulberry32(seed * 2 + way), reliableDue: before?.reliableDue ?? 0, silentUntil: before?.silentUntil ?? 0 });
    }
  }

  /** Nothing sent between two peers of an impaired link in the next `ms` gets through: unreliable messages are lost, reliable ones sent again until one does. */
  silence(a: string, b: string, ms: number): void {
    for (const key of [`${a}|${b}`, `${b}|${a}`]) {
      const road = this.roads.get(key);
      if (road === undefined) throw new Error(`${key} is not impaired`);
      road.silentUntil = this.now() + ms;
    }
  }

  /** Puts a message from `from` to `to` on its way: `deliver` runs at the `flush` it is due at, twice or never where the link is so. */
  carry(from: string, to: string, reliable: boolean, deliver: () => void): void {
    const road = this.roads.get(`${from}|${to}`);
    if (road === undefined) {
      this.post(deliver);
      return;
    }
    if (reliable) {
      road.reliableDue = Math.max(road.reliableDue, this.arrival(road, this.reliableStart(road)));
      this.post(deliver, road.reliableDue);
      return;
    }
    const copies = road.random() < road.double ? 2 : 1;
    for (let copy = 0; copy < copies; copy++) if (!this.isLost(road, this.now())) this.post(deliver, this.arrival(road, this.now()));
  }

  private isLost(road: Road, sentAt: number): boolean {
    return road.random() < road.loss || sentAt < road.silentUntil;
  }

  /** When the sending of a reliable message that gets through begins: now, or as many waits later as it is lost. */
  private reliableStart(road: Road): number {
    const wait = Math.max(RESEND_MS, 2 * (road.delay + road.jitter));
    let sentAt = this.now();
    while (this.isLost(road, sentAt)) sentAt += wait;
    return sentAt;
  }

  private arrival(road: Road, sentAt: number): number {
    return sentAt + road.delay + road.jitter * road.random();
  }

  private post(fn: () => void, due = this.now()): void {
    this.queue.push({ due, fn });
  }

  /** Deliver everything sent so far that is due, the first due first (and whatever that sends in turn, if it too is due). */
  flush(): void {
    const now = this.now();
    for (;;) {
      const due = this.queue.filter((item) => item.due <= now).sort((a, b) => a.due - b.due);
      if (due.length === 0) return;
      this.queue = this.queue.filter((item) => item.due > now);
      for (const item of due) item.fn();
    }
  }

  /** A raw message from `from` to `to`, as if `from` had sent it. */
  sendAs(from: string, to: string, data: Uint8Array): void {
    const end = this.ends.get(to);
    if (end) this.post(() => end.onMessage?.(from, data.slice()));
  }
}

class Link extends NetTransport {
  closed = false;
  private readonly hub: Hub;
  private readonly role: "host" | "client";

  constructor(hub: Hub, id: string, role: "host" | "client") {
    super(id);
    this.hub = hub;
    this.role = role;
  }

  send(data: Uint8Array, to?: string, reliable = false): void {
    if (data.length > RELAY_MSG_MAX) return;
    for (const [id, end] of this.hub.ends) {
      if (id === this.selfId || end.closed || (to !== undefined && to !== id) || !this.hub.linked(this.selfId, id)) continue;
      const copy = data.slice();
      this.hub.carry(this.selfId, id, reliable, () => end.onMessage?.(this.selfId, copy.slice()));
    }
  }

  peers(): readonly NetPeer[] {
    const out: NetPeer[] = [];
    for (const [id, end] of this.hub.ends) {
      if (id === this.selfId || end.closed || !this.hub.linked(this.selfId, id) || this.hub.unlisted.has(id)) continue;
      out.push({ id, rttMs: 1, host: end.role === "host" });
    }
    return out;
  }

  override isListed(id: string): boolean {
    const end = this.hub.ends.get(id);
    return end !== undefined && !end.closed && !this.hub.unlisted.has(id);
  }

  close(): void {
    this.closed = true;
  }
}
