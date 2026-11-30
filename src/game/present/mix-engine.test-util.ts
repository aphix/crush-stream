import type { VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { engineLawGain } from "./engine-law.ts";
import { perspectiveGains } from "./motor-layers.ts";
import { BLOCK, SAMPLE_RATE } from "./motor-level.test-util.ts";
import { renderVoice } from "./motor-render.test-util.ts";
import { channelGains, MOTOR_OUTPUT_GAIN } from "./motor-tone.ts";

/** `seconds` of one healthy voice of class `cls` at full load, its dial rev following `revAt(t)`, heard from `view` and at the loudness the engine law asks of it: what `MotorSound` plays into the engine bus. */
export async function renderEngine(cls: VehicleClassId, seconds: number, revAt: (t: number) => number, view: Parameters<typeof perspectiveGains>[2] = "other"): Promise<Float32Array> {
  const blocks = Math.floor((seconds * SAMPLE_RATE) / BLOCK);
  const raw = [0, 1, 2].map(() => new Float32Array(blocks * BLOCK));
  await renderVoice(cls, blocks, (block) => ({ rev: revAt((block * BLOCK) / SAMPLE_RATE), load: 1 }), {}, raw);
  const gains = new Float64Array(3);
  channelGains(gains, cls);
  perspectiveGains(gains, gains, view);
  const out = new Float32Array(blocks * BLOCK);
  for (let block = 0; block < blocks; block++) {
    const level = MOTOR_OUTPUT_GAIN * engineLawGain(cls, revAt((block * BLOCK) / SAMPLE_RATE), 1, true);
    for (let i = block * BLOCK; i < (block + 1) * BLOCK; i++) out[i] = (raw[0]![i]! * gains[0]! + raw[1]![i]! * gains[1]! + raw[2]![i]! * gains[2]!) * level;
  }
  return out;
}
