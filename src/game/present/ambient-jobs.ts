import { type Layer, renderLoop } from "./ambient-loops.ts";
import { type Emitter, renderHorn, renderShot } from "./ambient-shots.ts";
import { renderJingle } from "./jingle-synth.ts";
import { BANK_RATE, hitSamples, renderHit, type HitSize, type SoundMat } from "./hit-synth.ts";
import { renderScrapeLoop, scrapeSamples } from "./scrape-synth.ts";
import { effectSamples, renderEffect } from "./effect-synth.ts";
import { renderUi, type UiName } from "./ui-render.ts";

/** One sound to render: a loop of the ambient bed, a one-shot of it, a UI sound, the ice cream truck's jingle, a car's horn, or a buffer of the hit bank (a hit of `a` on `b`, or a scrape loop). */
export type RenderJob =
  | { kind: "loop"; layer: Layer; ear: 0 | 1 }
  | { kind: "shot"; emitter: Emitter; variant: number }
  | { kind: "ui"; name: UiName }
  | { kind: "jingle" }
  | { kind: "horn"; pattern: number }
  | { kind: "hit"; a: SoundMat; b: SoundMat; size: HitSize; variation: number }
  | { kind: "scrape"; scrape: number; variation: number }
  | { kind: "effect"; effect: number };

/** What the main thread posts to the audio worker: jobs, each with its number. */
export type ToAudioWorker = { id: number; job: RenderJob }[];
/** What the worker posts back: a job's samples (handed over, not copied) or the reason it failed. */
export type FromAudioWorker = { id: number; data: Float32Array } | { id: number; failed: string };

/** The samples of `job`: mono; loops at `LAYER_RATE`, one-shots, horns and the jingle at `SHOT_RATE`, UI sounds at `UI_RATE`, hit bank buffers at `BANK_RATE`. */
export function runJob(job: RenderJob): Float32Array {
  if (job.kind === "loop") return renderLoop(job.layer, job.ear);
  if (job.kind === "shot") return renderShot(job.emitter, job.variant);
  if (job.kind === "ui") return renderUi(job.name);
  if (job.kind === "jingle") return renderJingle();
  if (job.kind === "horn") return renderHorn(job.pattern);
  if (job.kind === "hit") {
    const out = new Float32Array(hitSamples(job.size, BANK_RATE));
    renderHit(job.a, job.b, job.size, job.variation, BANK_RATE, out);
    return out;
  }
  if (job.kind === "effect") {
    const out = new Float32Array(effectSamples(job.effect));
    renderEffect(job.effect, out);
    return out;
  }
  const out = new Float32Array(scrapeSamples(BANK_RATE));
  renderScrapeLoop(job.scrape, job.variation, BANK_RATE, out);
  return out;
}
