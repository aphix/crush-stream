import { HitSound, type HitEvent, type ScrapeEvent, type SoundMat } from "./hit-sound.ts";
import { FakeContext, FakeNode, mixRecording } from "./hit-sound.test-util.ts";
import { BANK_RATE, hitSamples, renderHit, type HitSize } from "./hit-synth.ts";

export const SIZES: readonly HitSize[] = [0, 1, 2];

/** A hit of `a` on `b` at `impulse` m/s, `x` m from a listener at the origin. */
export function event(impulse: number, a: SoundMat, b: SoundMat, x = 4, z = 0): HitEvent {
  return { impulse, x, y: 0, z, a, b };
}

const _scrape: ScrapeEvent = { id: 0, speed: 0, force: 0, x: 0, y: 0, z: 0, a: "steel", b: "steel" };

/** Asks `sound` for a scrape through the one reused event, as the game does. */
export function scrapeOn(sound: HitSound, id: number, speed: number, force: number, x: number, y: number, z: number, a: SoundMat, b: SoundMat): void {
  _scrape.id = id;
  _scrape.speed = speed;
  _scrape.force = force;
  _scrape.x = x;
  _scrape.y = y;
  _scrape.z = z;
  _scrape.a = a;
  _scrape.b = b;
  sound.scrape(_scrape);
}

/** A recording context with a sound on it, its listener at the origin. Needs the worker stand-in mocked (`workerStandIn`). */
export function recorded(): { ctx: FakeContext; sound: HitSound } {
  const ctx = new FakeContext(true);
  const sound = new HitSound(ctx, new FakeNode(true));
  while (!sound.bankReady) sound.frame(0, 0, 0, 0);
  return { ctx, sound };
}

export function renderOf(a: SoundMat, b: SoundMat, size: HitSize, variation = 0): Float32Array {
  const out = new Float32Array(hitSamples(size, BANK_RATE));
  renderHit(a, b, size, variation, BANK_RATE, out);
  return out;
}

/** One hit heard alone, mixed at the bank's rate over 1.2 s. */
export function heard(impulse: number, a: SoundMat, b: SoundMat, x = 4): Float32Array {
  const { ctx, sound } = recorded();
  sound.hit(event(impulse, a, b, x), 0, 0, 0);
  return mixRecording(ctx, 1.2, BANK_RATE);
}

/** The node a recorded source's sound ends on: source -> gain -> lowpass -> panner -> bus. */
export function panned(source: { sentTo: FakeNode | null }): FakeNode {
  return source.sentTo!.sentTo!.sentTo!;
}
