import type { RenderJob } from "./ambient-jobs.ts";
import { renderOffThread, type RenderHandle } from "./audio-render-remote.ts";
import { EFFECT_KINDS, effectRate } from "./effect-synth.ts";
import type { SoundBuffer, SoundContext } from "./hit-sound.ts";
import { bankKey, BANK_RATE, HIT_SIZE_LIST, HIT_VARIATIONS, SOUND_MATS, type SoundMat } from "./hit-synth.ts";
import { SCRAPE_KINDS, SCRAPE_VARIATIONS, scrapeKind } from "./scrape-synth.ts";

/** Variations of each bank buffer on a phone: a third less memory and render time. */
const PHONE_VARIATIONS = 2;
const SQUARES = SOUND_MATS.length * SOUND_MATS.length;
const SCRAPE_STEPS = SCRAPE_KINDS * SCRAPE_VARIATIONS;
const EFFECT_STEPS = EFFECT_KINDS;

/** The buffers a `HitSound` plays: which rows exist, which row and scrape loop each material pair uses, and the worker jobs that fill them. */
export class HitBank {
  readonly variations: number;
  readonly rowStride: number;
  /** Hit buffers: per row, per size, `variations` of each; null until rendered. */
  readonly hits: (SoundBuffer | null)[] = [];
  readonly scrapes: (SoundBuffer | null)[] = [];
  readonly effects: (SoundBuffer | null)[] = [];
  /** Per (a, b) material pair, its row in `hits` and its scrape loop kind. */
  readonly rowOf = new Int32Array(SQUARES);
  readonly kindOf = new Uint8Array(SQUARES);
  private readonly ctx: SoundContext;
  private readonly rowKeys: (readonly [SoundMat, SoundMat])[] = [];
  private readonly total: number;
  /** The step where the hit rows' buffers begin: after the scrape loops and the effects' one-shots. */
  private readonly hitStart: number;
  private built = 0;
  private bytes = 0;
  private loading: RenderHandle | null = null;

  /** Plans the rows; nothing is rendered until `start`. `desktop` false keeps a phone's bank smaller. */
  constructor(ctx: SoundContext, desktop: boolean) {
    this.ctx = ctx;
    this.variations = desktop ? HIT_VARIATIONS : PHONE_VARIATIONS;
    this.rowStride = HIT_SIZE_LIST.length * this.variations;
    this.planRows();
    this.hitStart = SCRAPE_STEPS + EFFECT_STEPS;
    this.total = this.hitStart + this.rowKeys.length * this.rowStride;
  }

  /** Bytes of rendered buffers held so far. */
  get renderedBytes(): number {
    return this.bytes;
  }

  /** Whether every buffer of the bank is rendered. */
  get ready(): boolean {
    return this.built >= this.total;
  }

  /** Asks the audio worker for every buffer of the plan, in this order: the scrape loops, the effects' one-shots, then every row's tick and hit buffers, then every row's crash buffers. */
  start(): void {
    const jobs: RenderJob[] = [];
    /** Per job, where its buffer goes: a scrape step, `SCRAPE_STEPS` plus an effect, or `hitStart` plus a bank index. */
    const target = new Map<RenderJob, number>();
    const small = this.rowStride - this.variations;
    const smallSteps = this.rowKeys.length * small;
    for (let step = 0; step < this.total; step++) {
      let job: RenderJob;
      if (step < SCRAPE_STEPS) {
        job = { kind: "scrape", scrape: Math.floor(step / SCRAPE_VARIATIONS), variation: step % SCRAPE_VARIATIONS };
        target.set(job, step);
      } else if (step < this.hitStart) {
        job = { kind: "effect", effect: step - SCRAPE_STEPS };
        target.set(job, step);
      } else {
        const at = step - this.hitStart;
        const row = at < smallSteps ? Math.floor(at / small) : Math.floor((at - smallSteps) / this.variations);
        const within = at < smallSteps ? at % small : small + ((at - smallSteps) % this.variations);
        const [a, b] = this.rowKeys[row]!;
        job = { kind: "hit", a, b, size: HIT_SIZE_LIST[Math.floor(within / this.variations)]!, variation: within % this.variations };
        target.set(job, this.hitStart + row * this.rowStride + within);
      }
      jobs.push(job);
    }
    this.loading = renderOffThread(jobs, (job, data) => {
      this.built++;
      if (data === null) return;
      const slot = target.get(job)!;
      const effect = slot >= SCRAPE_STEPS && slot < this.hitStart;
      const buffer = this.ctx.createBuffer(1, data.length, effect ? effectRate(slot - SCRAPE_STEPS) : BANK_RATE);
      buffer.getChannelData(0).set(data);
      if (slot < SCRAPE_STEPS) this.scrapes[slot] = buffer;
      else if (effect) this.effects[slot - SCRAPE_STEPS] = buffer;
      else this.hits[slot - this.hitStart] = buffer;
      this.bytes += data.length * 4;
    });
  }

  /** Stops the worker's jobs. */
  cancel(): void {
    this.loading?.cancel();
  }

  /** Lists the bank's rows (steel first, as the first hits are steel's) and maps each of the 256 material pairs to its row and scrape kind. */
  private planRows(): void {
    const rows = new Map<string, number>();
    for (let a = 0; a < SOUND_MATS.length; a++) {
      for (let b = 0; b < SOUND_MATS.length; b++) {
        const key = bankKey(SOUND_MATS[a]!, SOUND_MATS[b]!);
        const name = `${key[0]}/${key[1]}`;
        let row = rows.get(name);
        if (row === undefined) {
          row = this.rowKeys.length;
          rows.set(name, row);
          this.rowKeys.push(key);
          for (let slot = 0; slot < this.rowStride; slot++) this.hits.push(null);
        }
        this.rowOf[a * SOUND_MATS.length + b] = row;
        this.kindOf[a * SOUND_MATS.length + b] = scrapeKind(SOUND_MATS[a]!, SOUND_MATS[b]!);
      }
    }
    for (let step = 0; step < SCRAPE_STEPS; step++) this.scrapes.push(null);
    for (let step = 0; step < EFFECT_STEPS; step++) this.effects.push(null);
  }
}
