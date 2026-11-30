import { describe, expect, it, vi } from "vitest";
import type * as ScrapeSynth from "./scrape-synth.ts";
import type * as Synth from "./hit-synth.ts";
import { HitSound } from "./hit-sound.ts";
import { bank } from "./hit-bank-stand-in.test-util.ts";
import { event, heard, recorded } from "./hit-sound-fixtures.test-util.ts";
import { FakeContext, FakeNode, centroidOf, peakOf, ringSeconds, rmsOf } from "./hit-sound.test-util.ts";
import { BANK_RATE, bankKey, hitGain, hitSize, HIT_MAX, TICK_MAX } from "./hit-synth.ts";

vi.mock("./hit-synth.ts", async (original) => {
  const real = await original<typeof Synth>();
  const { counted } = await import("./hit-bank-stand-in.test-util.ts");
  return { ...real, renderHit: counted(real.renderHit) };
});

vi.mock("./scrape-synth.ts", async (original) => {
  const real = await original<typeof ScrapeSynth>();
  const { counted } = await import("./hit-bank-stand-in.test-util.ts");
  return { ...real, renderScrapeLoop: counted(real.renderScrapeLoop) };
});

vi.mock("./audio-render-remote.ts", async () => (await import("./hit-bank-stand-in.test-util.ts")).workerStandIn());

describe("given a pair no bank holds", () => {
  it("when wood meets concrete, then it borrows a rubber bank with the harder side, and pairs with a car's side keep their own", () => {
    expect(bankKey("wood", "concrete")).toEqual(["rubber", "concrete"]);
    expect(bankKey("rubber", "hay")).toEqual(["rubber", "hay"]);
    expect(bankKey("concrete", "steel")).toEqual(["steel", "concrete"]);
    expect(bankKey("plastic", "rubber")).toEqual(["plastic", "rubber"]);
    expect(bankKey("concrete", "fibreglass")).toEqual(["fibreglass", "concrete"]);
    expect(bankKey("hay", "fibreglass"), "a panel on soft ground takes the steel row of that surface: crumple and clatter, not a tyre's thump").toEqual(["steel", "hay"]);
    expect(bankKey("fibreglass", "grass")).toEqual(["steel", "grass"]);
  });
});

describe("given a sound bank built on a recording context", () => {
  it("when it is built, then it holds under 20 MB", () => {
    expect(recorded().sound.bankBytes / 1e6, "MB of buffers").toBeLessThan(20);
  });

  it("when the same pair hits at 1.5, 6 and 20 m/s, then each is louder and rings longer than the one before", () => {
    const [tick, hit, crash] = [heard(1.5, "steel", "concrete"), heard(6, "steel", "concrete"), heard(20, "steel", "concrete")];
    expect([hitSize(1.5), hitSize(6), hitSize(20)]).toEqual([0, 1, 2]);
    expect(peakOf(hit), "hit over tick: peak").toBeGreaterThan(peakOf(tick));
    expect(peakOf(crash), "crash over hit: peak").toBeGreaterThan(peakOf(hit));
    expect(rmsOf(crash), "crash over hit: rms").toBeGreaterThan(rmsOf(hit));
    expect(ringSeconds(hit, BANK_RATE), "hit over tick: length").toBeGreaterThan(ringSeconds(tick, BANK_RATE));
    expect(ringSeconds(crash, BANK_RATE), "crash over hit: length").toBeGreaterThan(ringSeconds(hit, BANK_RATE));
  });

  it("when impulses straddle each size boundary, then the level never falls as the impulse rises", () => {
    let last = 0;
    for (let impulse = 0.4; impulse < 40; impulse += 0.1) {
      expect(hitGain(impulse), `at ${impulse.toFixed(1)}`).toBeGreaterThanOrEqual(last);
      last = hitGain(impulse);
    }
    expect([hitSize(TICK_MAX - 0.01), hitSize(TICK_MAX), hitSize(HIT_MAX - 0.01), hitSize(HIT_MAX)]).toEqual([0, 1, 1, 2]);
  });

  it("when a hit is heard from 200 m, then it is quieter, later and darker than from 5 m", () => {
    const near = heard(12, "steel", "steel", 5);
    const far = heard(12, "steel", "steel", 200);
    expect(rmsOf(far), "far rms").toBeLessThan(rmsOf(near) * 0.2);
    expect(centroidOf(far.subarray(0, near.length), BANK_RATE), "far centroid").toBeLessThan(centroidOf(near, BANK_RATE));
    const firstSound = (x: Float32Array): number => x.findIndex((v) => Math.abs(v) > 1e-4);
    expect(firstSound(far) / BANK_RATE, "the far hit starts a speed of sound later").toBeGreaterThan(0.5);
    expect(firstSound(near) / BANK_RATE, "the near hit starts at once").toBeLessThan(0.05);
  });

  it("when the same hit is struck below the smallest impulse, or from beyond earshot, then nothing is played", () => {
    const { ctx, sound } = recorded();
    sound.hit(event(0.2, "steel", "steel"), 0, 0, 0);
    sound.hit(event(30, "steel", "steel", 900), 0, 0, 0);
    expect(ctx.sources).toHaveLength(0);
  });
});

describe("given the sound's worker-rendered bank", () => {
  it("when the sound is made, then the constructor and the frames render nothing, the bank fills from buffers rendered elsewhere, and hit-synth is never called on this thread", () => {
    bank.held = true;
    bank.mainCalls = 0;
    const sound = new HitSound(new FakeContext(true), new FakeNode(true));
    bank.held = false;
    expect(sound.bankBytes, "bytes before anything arrives").toBe(0);
    for (let frame = 0; frame < 10; frame++) sound.frame(0, 0, 0, 0);
    expect(sound.bankBytes, "frames render nothing").toBe(0);
    expect(sound.bankReady, "not ready").toBe(false);
    bank.deliver(Infinity);
    sound.hit(event(6, "steel", "steel"), 0, 0, 0);
    expect(sound.bankReady, "every buffer arrived").toBe(true);
    expect(sound.bankBytes / 1e6, "MB of buffers").toBeLessThan(20);
    expect(bank.mainCalls, "renderHit and renderScrapeLoop calls made on this thread").toBe(0);
  });

  it("when a phone's sound is made, then its bank is smaller than a desktop's", () => {
    const bytesOf = (desktop: boolean): number => new HitSound(new FakeContext(true), new FakeNode(true), desktop).bankBytes;
    expect(bytesOf(false)).toBeLessThan(bytesOf(true) * 0.8);
  });

  it("when a hit lands before the bank has arrived, then nothing plays, and the same hit plays once it has", () => {
    bank.held = true;
    const ctx = new FakeContext(true);
    const sound = new HitSound(ctx, new FakeNode(true));
    bank.held = false;
    sound.hit(event(6, "steel", "steel"), 0, 0, 0);
    expect(ctx.sources, "before the bank").toHaveLength(0);
    bank.deliver(Infinity);
    sound.hit(event(6, "steel", "steel"), 0, 0, 0);
    expect(ctx.sources, "after the bank").toHaveLength(1);
  });

  it("when the sound is disposed with the bank on its way, then nothing arrives after", () => {
    bank.held = true;
    const sound = new HitSound(new FakeContext(true), new FakeNode(true));
    bank.held = false;
    bank.deliver(3);
    const before = sound.bankBytes;
    sound.dispose();
    bank.deliver(Infinity);
    expect(before, "control: some arrived").toBeGreaterThan(0);
    expect(sound.bankBytes, "none after dispose").toBe(before);
  });
});

describe("given the bank is still being built", () => {
  it("when a 20 m/s hit lands after the ticks and hits have arrived but before the crashes have, then it sounds as a hit-size buffer", () => {
    bank.held = true;
    const ctx = new FakeContext(true);
    const sound = new HitSound(ctx, new FakeNode(true));
    bank.held = false;
    let spoken = false;
    while (!sound.bankReady && !spoken) {
      bank.deliver(1);
      sound.frame(0, 0, 0, 0);
      sound.hit(event(20, "steel", "steel"), 0, 0, 0);
      spoken = ctx.sources.length > 0;
    }
    expect(sound.bankReady, "heard before the bank was done").toBe(false);
    expect(ctx.sources[0]!.buffer!.duration, "a hit-size buffer (0.32 s)").toBeLessThan(0.4);
  });
});
