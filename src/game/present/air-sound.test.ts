import { describe, expect, it } from "vitest";
import { AirSound, type AirHeard } from "./air-sound.ts";
import { FakeContext } from "./hit-sound.test-util.ts";

const RATE = 24000;
const SPOKEN_S = 5;

class PageContext extends FakeContext {
  readonly sampleRate = 48000;
  createWaveShaper = (): ReturnType<FakeContext["createGain"]> => this.createGain();
}

function radio() {
  const context = new PageContext(true);
  // @ts-expect-error the graph's stand-in has only what the sounds here use
  const sound = new AirSound(context, context.createGain());
  const tap = (gain: number) => ({ gain, cutoff: 5000, x: 0, y: 0, z: 0 });
  const line = { key: 1, samples: new Float32Array(RATE * SPOKEN_S), rate: RATE };
  const heard = (at: number, away: number, radios: number): AirHeard => ({ line, at, away, radios: [tap(radios), tap(0)] });
  /** The spoken lines started so far, without the hiss that runs beside each. */
  const lines = () => context.sources.filter((source) => !source.loop);
  return { context, sound, heard, lines };
}

describe("given a line of the pirate radio", () => {
  it("when it is heard now from her mouth and now from a radio, then it is one sound all along, begun once", () => {
    const { sound, heard, lines } = radio();
    for (let step = 0; step <= 10; step++) sound.frame(heard(1 + step * 0.1, 5 + step * 3, step / 10), 1);
    expect(lines()).toHaveLength(1);
    expect(sound.presence, "how much of the ear it takes").toBe(1);
  });

  it("when the sound was off for two seconds of it, then it goes on at the second the story is at by now", () => {
    const { sound, heard, lines } = radio();
    sound.frame(heard(1, 5, 0), 1);
    sound.frame(heard(1.02, 5, 0), 1);
    sound.frame(heard(3.02, 5, 0), 1);
    expect(lines().map(({ offset }) => offset)).toEqual([1, 3.02]);
    expect(lines()[0]!.stopAt, "the first is stopped").toBe(0);
  });

  it("when he comes near only in its middle, then it begins there; when it is over, or nobody is told of it any more, then it is still and the music has its room again", () => {
    const { sound, heard, lines } = radio();
    sound.frame(heard(1, Infinity, 0), 1);
    expect(lines(), "out of hearing").toHaveLength(0);
    sound.frame(heard(3, Infinity, 0.5), 1);
    expect(lines().map(({ offset }) => offset)).toEqual([3]);
    sound.frame(heard(SPOKEN_S + 0.1, Infinity, 0.5), 1);
    expect([lines()[0]!.stopAt, sound.presence], "over").toEqual([0, 0]);
    sound.frame(heard(2, 1, 0), 1);
    sound.frame(null, 1);
    expect([lines()[1]!.stopAt, sound.presence], "the game stands still").toEqual([0, 0]);
  });
});
