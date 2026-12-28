import { tickAt } from "./civilian-clock.ts";
import { EVENT_KIND, EVENT_TRIPLE } from "./civilian-constants.ts";
import { EVENT_LOG_CAPACITY, NOT_A_CIVILIAN } from "./civilian-crowd-constants.ts";
import type { CivilianRemote } from "./civilian-remote.ts";

export const NO_EVENTS: readonly number[] = [];

/** The crowd's event log (kind, subject, crowd seconds triples) and the batch of them queued for the brain. */
export class CrowdEventLog {
  private readonly remote: CivilianRemote;
  private readonly log = new Float64Array(EVENT_LOG_CAPACITY * EVENT_TRIPLE);
  private logCount = 0;
  private logView = new Float64Array(0);
  /** Log events a late joiner's catch-up has given the brain. */
  private replayed = 0;
  private readonly batch: Float64Array;
  private batchCount = 0;

  constructor(capacity: number, remote: CivilianRemote) {
    this.remote = remote;
    this.batch = new Float64Array((capacity + EVENT_LOG_CAPACITY) * EVENT_TRIPLE);
  }

  /** The host's event log (kind, subject, crowd seconds triples), a view of the live one. */
  view(): Float64Array {
    if (this.logView.length !== this.logCount * EVENT_TRIPLE) this.logView = this.log.subarray(0, this.logCount * EVENT_TRIPLE);
    return this.logView;
  }

  /**
   * Where the events of the host's log `events` that this log has not got begin. Both are stretches of the one list of all the host's events (a full log drops its oldest), so they lie over each other in one way: the one in
   * which the most of them agree. A single event tells nothing (it may have a twin), and `events` may be the older of the two: sent before the city this crowd was given (`adopt`).
   */
  firstNew(events: Float64Array): number {
    const heard = events.length / EVENT_TRIPLE;
    let first = 0;
    let most = 0;
    // `end`: where this log would end, counted in the heard one's events.
    for (let end = 1; end < heard + this.logCount; end++) {
      const common = this.agreeing(events, end);
      if (common <= most) continue;
      most = common;
      first = Math.min(end, heard) * EVENT_TRIPLE;
    }
    return first;
  }

  /** How many events lie over each other when this log ends at event `end` of `events`; 0 when any two of them differ. */
  private agreeing(events: Float64Array, end: number): number {
    const shift = (end - this.logCount) * EVENT_TRIPLE;
    const from = Math.max(0, shift);
    const to = Math.min(events.length, end * EVENT_TRIPLE);
    for (let at = to - 1; at >= from; at--) if (events[at] !== this.log[at - shift]) return 0;
    return (to - from) / EVENT_TRIPLE;
  }

  /** The host's log at the moment he packed his city (`packCity`): the city has all of it in it already. */
  adopt(events: Float64Array): void {
    this.log.set(events);
    this.logCount = events.length / EVENT_TRIPLE;
    this.replayed = this.logCount;
  }

  /** After the catch-up, the log's events still to come (the host's clock is ahead of a client's) go to the brain as heard ones do. */
  queueUnreplayed(): void {
    for (let at = this.replayed; at < this.logCount; at++) this.queueForBrain(this.log[at * EVENT_TRIPLE]!, this.log[at * EVENT_TRIPLE + 1]!, this.log[at * EVENT_TRIPLE + 2]!);
    this.replayed = this.logCount;
    this.postBatch();
  }

  /** A late joiner's first steps give the brain the log's events at the ticks they happened in, as the host's brain had them. */
  replayDue(tick: number): ArrayLike<number> {
    let end = this.replayed;
    while (end < this.logCount && tickAt(this.log[end * EVENT_TRIPLE + 2]!) <= tick) end++;
    if (end === this.replayed) return NO_EVENTS;
    const due = this.log.subarray(this.replayed * EVENT_TRIPLE, end * EVENT_TRIPLE);
    this.replayed = end;
    return due;
  }

  logHostEvent(kind: number, subject: number, seconds: number): void {
    this.appendLog(kind, subject, seconds);
    this.queueForBrain(kind, subject, seconds);
  }

  logPair(kind: number, first: number, second: number, seconds: number): void {
    this.logHostEvent(kind, first, seconds);
    if (second !== NOT_A_CIVILIAN) this.logHostEvent(EVENT_KIND.alongside, second, seconds);
  }

  appendLog(kind: number, subject: number, seconds: number): void {
    if (this.logCount === EVENT_LOG_CAPACITY) {
      this.log.copyWithin(0, EVENT_TRIPLE);
      this.logCount--;
      this.replayed = Math.max(0, this.replayed - 1);
    }
    const at = this.logCount++ * EVENT_TRIPLE;
    this.log[at] = kind;
    this.log[at + 1] = subject;
    this.log[at + 2] = seconds;
  }

  queueForBrain(kind: number, subject: number, seconds: number): void {
    const at = this.batchCount++ * EVENT_TRIPLE;
    this.batch[at] = kind;
    this.batch[at + 1] = subject;
    this.batch[at + 2] = seconds;
  }

  /** The queued events go to the brain now, so a knock hides its civilian at once. */
  postBatch(): void {
    if (this.batchCount === 0) return;
    this.remote.tell(this.batch.subarray(0, this.batchCount * EVENT_TRIPLE));
    this.batchCount = 0;
  }
}
