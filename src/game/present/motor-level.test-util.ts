import { readFileSync } from "node:fs";
import vm from "node:vm";
import type { VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { channelGains, motorRpm, MOTOR_OUTPUT_GAIN, toneMessage } from "./motor-tone.ts";

/** Test harness: renders the shipped worklet block by block in node (no browser) and measures a voice's level at a rev and throttle. */
export const SAMPLE_RATE = 44100;
export const BLOCK = 128;
export const SETTLE_BLOCKS = 200;
const MEASURE_BLOCKS = 1200;
/** The kernel's noise seed in every render: a voice's level is the same every run, and two renders of one voice subtract cleanly. */
export const NOISE_SEED = 7;
/** `MOTOR_WORKLET` names another build of the worklet to render (before/after listening renders); the tests render the shipped one. */
const WORKLET = readFileSync(process.env.MOTOR_WORKLET ?? new URL("../../../public/audio/motor-worklet.js", import.meta.url), "utf8");
interface Processor {
  port: { onmessage: ((event: { data: unknown }) => void) | null };
  process(inputs: unknown[], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean;
}
type ProcessorClass = new (options: { processorOptions: unknown }) => Processor;

/** Runs the shipped worklet file in a stub of an AudioWorkletGlobalScope: the real kernel, block by block. `ready` resolves when the kernel's wasm is instantiated. */
/** The worklet's kernel: its instantiated exports once `ready` has resolved. */
interface Kernel {
  ready: Promise<void>;
  exports: { memory: { buffer: ArrayBuffer } } | null;
}

export function loadProcessor(): { Processor: ProcessorClass; scope: { currentFrame: number }; ready: Promise<void>; kernel: Kernel } {
  let registered: ProcessorClass | null = null;
  const scope = {
    AudioWorkletProcessor: class {
      port = { onmessage: null };
    },
    registerProcessor: (_name: string, processor: ProcessorClass) => {
      registered = processor;
    },
    sampleRate: SAMPLE_RATE,
    currentFrame: 0,
    console,
    WebAssembly,
  };
  vm.createContext(scope);
  vm.runInContext(WORKLET, scope);
  if (!registered) throw new Error("the worklet registered no processor");
  // The worklet's top-level `const` is not a property of the scope: read it by name.
  const kernel: Kernel = vm.runInContext("EngineKernel", scope);
  return { Processor: registered, scope, ready: kernel.ready, kernel };
}

const { Processor, scope, ready, kernel } = loadProcessor();
export const harness = { Processor, scope, ready, kernel };

export interface Level {
  /** Peak and RMS of the voice's output (the class-tilted sum x `MOTOR_OUTPUT_GAIN`), 0..1 = full scale. */
  peak: number;
  rms: number;
}

/** The voice output of `cls` at engine load `load` (default 0), with the engine parts `parts` (`PART`, healthy when omitted), one `Level` per dial rev (0..1, in order), after the settle time the generator needs. */
export async function voiceLevels(cls: VehicleClassId, revs: readonly number[], load = 0, parts?: Float32Array): Promise<Level[]> {
  const processor = new Processor({ processorOptions: { ...toneMessage(cls, SAMPLE_RATE), seed: NOISE_SEED } });
  const out = [[new Float32Array(BLOCK)], [new Float32Array(BLOCK)], [new Float32Array(BLOCK)]];
  const idle = { rpm: new Float32Array(BLOCK), throttle: new Float32Array(BLOCK), shift: new Float32Array(1) };
  // The processor is silent until the wasm runtime is in, and builds its generator on the first block after it.
  await ready;
  processor.process([], out, idle);
  processor.port.onmessage?.({ data: { ...toneMessage(cls, SAMPLE_RATE), seed: NOISE_SEED } });
  if (parts) processor.port.onmessage?.({ data: { parts } });
  const tilt = new Float64Array(3);
  channelGains(tilt, cls);
  const levels: Level[] = [];
  for (const rev of revs) {
    const parameters = { rpm: new Float32Array(BLOCK).fill(motorRpm(cls, rev, 1)), throttle: new Float32Array(BLOCK).fill(load), shift: idle.shift };
    let peak = 0;
    let squares = 0;
    for (let block = 0; block < SETTLE_BLOCKS + MEASURE_BLOCKS; block++) {
      scope.currentFrame += BLOCK;
      processor.process([], out, parameters);
      if (block < SETTLE_BLOCKS) continue;
      for (let i = 0; i < BLOCK; i++) {
        const sample = (out[0]![0]![i]! * tilt[0]! + out[1]![0]![i]! * tilt[1]! + out[2]![0]![i]! * tilt[2]!) * MOTOR_OUTPUT_GAIN;
        peak = Math.max(peak, Math.abs(sample));
        squares += sample * sample;
      }
    }
    levels.push({ peak, rms: Math.sqrt(squares / (MEASURE_BLOCKS * BLOCK)) });
  }
  return levels;
}
