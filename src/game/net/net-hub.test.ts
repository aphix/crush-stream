import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { Hub, type Impairment } from "./net-hub.test-util.ts";

const SEND_EVERY_MS = 33;
const MESSAGES = 200;
const DELAY_MS = 120;
const POOR: Impairment = { delay: DELAY_MS, jitter: 80, loss: 0.1, double: 0.1, seed: 7 };

type Heard = { number: number; at: number; late: number };

/** Two peers on a clock of their own; `run` sends a numbered message every 33 ms and hears what comes, until all is through. */
function pair(how: Partial<Impairment> | null) {
  const hub = new Hub();
  const clock = { now: 1000 };
  hub.now = () => clock.now;
  const from = hub.connect("bc", "ROOM", "from", "host");
  const to = hub.connect("bc", "ROOM", "to", "client");
  if (how !== null) hub.impair("from", "to", how);
  const heard: Heard[] = [];
  const sentAt: number[] = [];
  to.onMessage = (_from, data) => heard.push({ number: data[0]!, at: clock.now, late: clock.now - sentAt[data[0]!]! });
  const run = (reliable: boolean, each: (number: number) => void = () => {}): Heard[] => {
    for (let ms = 0; ms < MESSAGES * SEND_EVERY_MS + 20_000; ms++) {
      const number = ms / SEND_EVERY_MS;
      if (Number.isInteger(number) && number < MESSAGES) {
        each(number);
        sentAt[number] = clock.now;
        from.send(Uint8Array.of(number), undefined, reliable);
      }
      hub.flush();
      clock.now++;
    }
    return heard;
  };
  return { hub, clock, run };
}

const numbers = (heard: Heard[]): number[] => heard.map((message) => message.number);
const ALL = Array.from({ length: MESSAGES }, (_, number) => number);

describe("given two peers on a link that is late, lossy and doubles", () => {
  // mutation: sed -i 's/^    if (reliable) {/    if (false) {/' src/game/net/net-hub.test-util.ts
  it("when 200 reliable messages are sent, then each comes once and in order, and one that was lost comes late with those behind it", () => {
    const heard = pair(POOR).run(true);
    expect(firstMismatch(numbers(heard), ALL), "the messages heard").toBeUndefined();
    expect(Math.min(...heard.map((message) => message.late)), "the least lateness (ms)").toBeGreaterThanOrEqual(DELAY_MS);
    const resent = heard.filter((message) => message.late > 400);
    expect(resent.length, "messages later than one wait for a resend").toBeGreaterThan(5);
    const together = heard.filter((message, at) => at > 0 && message.at === heard[at - 1]!.at);
    expect(together.length, "messages that came in with the one that held them back").toBeGreaterThan(5);
  });

  // mutation: sed -i 's/if (!this.isLost(road, this.now())) this.post/this.post/' src/game/net/net-hub.test-util.ts
  it("when 200 unreliable messages are sent, then some never come, some come twice and some overtake others", () => {
    const heard = numbers(pair(POOR).run(false));
    const missing = ALL.filter((number) => !heard.includes(number));
    const twice = ALL.filter((number) => heard.filter((other) => other === number).length === 2);
    const overtaken = heard.filter((number, at) => at > 0 && number < heard[at - 1]!);
    expect(missing.length, "lost").toBeGreaterThan(8);
    expect(missing.length, "lost").toBeLessThan(40);
    expect(twice.length, "doubled").toBeGreaterThan(8);
    expect(overtaken.length, "out of order").toBeGreaterThan(8);
  });

  // mutation: sed -i 's/random: mulberry32(seed \* 2 + way)/random: Math.random/' src/game/net/net-hub.test-util.ts
  it("when the same messages are sent again with the same seed, then the same ones come; with another seed, others", () => {
    const first = numbers(pair(POOR).run(false));
    expect(firstMismatch(numbers(pair(POOR).run(false)), first), "the same seed").toBeUndefined();
    expect(firstMismatch(numbers(pair({ ...POOR, seed: 8 }).run(false)), first), "another seed").toBeDefined();
  });
});

describe("given two peers whose link goes silent for a second", () => {
  const SILENT_FROM = 50;
  const SILENT_MS = 1000;
  const SILENT_MESSAGES = Math.ceil(SILENT_MS / SEND_EVERY_MS);

  // mutation: sed -i 's/road.random() < road.loss || sentAt < road.silentUntil/road.random() < road.loss/' src/game/net/net-hub.test-util.ts
  it("when messages are sent in it, then the unreliable ones are gone and the reliable ones come after it, in order", () => {
    for (const reliable of [false, true]) {
      const link = pair({ delay: 40 });
      let silentAt = 0;
      const heard = link.run(reliable, (number) => {
        if (number !== SILENT_FROM) return;
        silentAt = link.clock.now;
        link.hub.silence("from", "to", SILENT_MS);
      });
      const inSilence = heard.filter((message) => message.at > silentAt + 40 && message.at < silentAt + SILENT_MS);
      expect(inSilence, "heard while it was silent").toHaveLength(0);
      const expected = reliable ? ALL : ALL.filter((number) => number < SILENT_FROM || number >= SILENT_FROM + SILENT_MESSAGES);
      expect(firstMismatch(numbers(heard), expected), `reliable ${reliable}: the messages heard`).toBeUndefined();
    }
  });
});

describe("given two peers on a link nobody made bad", () => {
  // mutation: sed -i 's/road === undefined) {/road !== undefined) {/' src/game/net/net-hub.test-util.ts
  it("when messages are sent, then each is there at once", () => {
    const heard = pair(null).run(false);
    expect(firstMismatch(numbers(heard), ALL), "the messages heard").toBeUndefined();
    expect(Math.max(...heard.map((message) => message.late)), "the greatest lateness (ms)").toBe(0);
  });
});
