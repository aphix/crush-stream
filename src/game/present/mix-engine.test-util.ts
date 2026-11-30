import type { DamageStage, VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { BLOCK, SAMPLE_RATE } from "./motor-level.test-util.ts";
import { renderVoice } from "./motor-render.test-util.ts";

/** `seconds` of one voice of class `cls` at damage `stage` at full load, its dial rev (0..1) following `revAt(t)`: the mix render's engine stems, through the same worklet harness as the motor tests. */
export function renderEngine(cls: VehicleClassId, stage: DamageStage, seconds: number, revAt: (t: number) => number): Promise<Float32Array> {
  return renderVoice(cls, stage, Math.floor((seconds * SAMPLE_RATE) / BLOCK), (block) => ({ rev: revAt((block * BLOCK) / SAMPLE_RATE), load: 1 }));
}
