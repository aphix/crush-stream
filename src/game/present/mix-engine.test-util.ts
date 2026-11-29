import type { VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { channelGains, motorRpm, MOTOR_OUTPUT_GAIN, toneMessage } from "./motor-tone.ts";
import { harness, NOISE_SEED } from "./motor-level.test-util.ts";
import { SAMPLE_RATE } from "./mix-render.test-util.ts";

/** The shipped motor worklet run block by block in node, for the mix render's engine stems (`motor-level.test-util` loads it). */
const BLOCK = 128;

/** `seconds` of one healthy voice of class `cls`, its dial rev (0..1) following `revAt(t)` under the load `loadAt(t)` (0..1, none by default: the engines as the mix has always heard them), as the worklet sums and tilts it. */
export async function renderEngine(cls: VehicleClassId, seconds: number, revAt: (t: number) => number, loadAt: (t: number) => number = () => 0): Promise<Float32Array> {
  const { Processor, scope, ready } = harness;
  const tone = { ...toneMessage(cls, SAMPLE_RATE), seed: NOISE_SEED };
  const processor = new Processor({ processorOptions: tone });
  const out = [[new Float32Array(BLOCK)], [new Float32Array(BLOCK)], [new Float32Array(BLOCK)]];
  const idle = { rpm: new Float32Array(BLOCK), throttle: new Float32Array(BLOCK) };
  await ready;
  processor.process([], out, idle);
  processor.port.onmessage?.({ data: tone });
  const tilt = new Float64Array(3);
  channelGains(tilt, cls);
  const samples = new Float32Array(Math.floor((seconds * SAMPLE_RATE) / BLOCK) * BLOCK);
  for (let block = 0; block * BLOCK < samples.length; block++) {
    const parameters = { rpm: new Float32Array(BLOCK).fill(motorRpm(cls, revAt((block * BLOCK) / SAMPLE_RATE), 1)), throttle: new Float32Array(BLOCK).fill(loadAt((block * BLOCK) / SAMPLE_RATE)) };
    scope.currentFrame += BLOCK;
    processor.process([], out, parameters);
    for (let i = 0; i < BLOCK; i++) samples[block * BLOCK + i] = (out[0]![0]![i]! * tilt[0]! + out[1]![0]![i]! * tilt[1]! + out[2]![0]![i]! * tilt[2]!) * MOTOR_OUTPUT_GAIN;
  }
  return samples;
}
