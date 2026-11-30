import { describe, expect, it } from "vitest";
import { VEHICLE_CLASS_IDS } from "../vehicle/vehicle-classes.ts";
import { toneMessages } from "./motor-tone.ts";
import { PART } from "./motor-parts.ts";
import { BLOCK, harness, SAMPLE_RATE } from "./motor-level.test-util.ts";

const VOICES = 6;
const POSTS = 20_000;

describe("given six voices re-tuned and re-parted over and over, as every pool swap, class change and crash does", () => {
  it(`when they post ${POSTS} tones and parts from the ${VEHICLE_CLASS_IDS.length} class tunings, then the kernel's memory does not grow: a voice owns all it will use from its creation`, async () => {
    const { Processor, ready, kernel } = harness;
    const tones = toneMessages(SAMPLE_RATE);
    const voices = Array.from({ length: VOICES }, () => new Processor({ processorOptions: tones[0]! }));
    const out = [[new Float32Array(BLOCK)], [new Float32Array(BLOCK)], [new Float32Array(BLOCK)]];
    const params = { rpm: new Float32Array(BLOCK).fill(3000), throttle: new Float32Array(BLOCK), shift: new Float32Array(1) };
    await ready;
    for (const voice of voices) voice.process([], out, params);
    const memory = (): number => kernel.exports!.memory.buffer.byteLength;
    const built = memory();
    const parts = new Float32Array(PART.length).fill(1);
    for (let i = 0; i < POSTS; i++) {
      const voice = voices[i % VOICES]!;
      voice.port.onmessage?.({ data: tones[(i * 7) % tones.length] });
      parts[PART.cylinders + (i % 8)] = (i % 3) / 2;
      voice.port.onmessage?.({ data: { parts } });
      voice.process([], out, params);
    }
    expect(memory()).toBe(built);
  });
});
