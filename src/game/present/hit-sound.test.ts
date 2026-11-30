import { describe, expect, it, vi } from "vitest";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { MATERIALS, MAT } from "../kernel/material-ids.ts";
import { SURFACE_IDS } from "../world/catalog.ts";
import type { Within } from "../kernel/alloc-sample.test-util.ts";
import type { RenderJob } from "./ambient-jobs.ts";
import type * as Synth from "./hit-synth.ts";
import { HitSound, propSoundMat, surfaceSoundMat, type HitEvent, type ScrapeEvent, type SoundMat } from "./hit-sound.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { bandShare, loudestWindow, thirdOctavePeakShare } from "./hit-bands.test-util.ts";
import { FakeContext, FakeNode, centroidOf, mixRecording, peakOf, ringSeconds, rmsOf } from "./hit-sound.test-util.ts";
import { BANK_RATE, bankKey, hitGain, HIT_VARIATIONS, hitSamples, hitSize, HIT_MAX, PANE_CRACK_IMPULSE, PANE_SHATTER_IMPULSE, renderHit, renderScrapeLoop, SCRAPE_VARIATIONS, scrapeKind, scrapeSamples, SOUND_MATS, TICK_MAX, type HitSize } from "./hit-synth.ts";
/** What the stand-in for the audio worker did: `held` queues each bank job until `deliver` sends it; `mainCalls` counts the synthesis calls made outside it. */
const bank = vi.hoisted(() => ({
  held: false,
  inWorker: false,
  mainCalls: 0,
  queue: [] as (() => void)[],
  deliver(count: number): void {
    for (let sent = 0; sent < count && this.queue.length > 0; sent++) this.queue.shift()!();
  },
}));

vi.mock("./hit-synth.ts", async (original) => {
  const real = await original<typeof Synth>();
  return {
    ...real,
    renderHit: (...args: Parameters<typeof real.renderHit>) => {
      if (!bank.inWorker) bank.mainCalls++;
      real.renderHit(...args);
    },
    renderScrapeLoop: (...args: Parameters<typeof real.renderScrapeLoop>) => {
      if (!bank.inWorker) bank.mainCalls++;
      real.renderScrapeLoop(...args);
    },
  };
});

// The worker is replaced by its own `runJob` run here, once per distinct job in the file, handed over at once or held for `bank.deliver`.
vi.mock("./audio-render-remote.ts", async () => {
  const { runJob } = await import("./ambient-jobs.ts");
  const rendered = new Map<string, Float32Array>();
  const samplesOf = (job: RenderJob): Float32Array => {
    const key = JSON.stringify(job);
    let data = rendered.get(key);
    if (data === undefined) {
      bank.inWorker = true;
      try {
        data = runJob(job);
      } finally {
        bank.inWorker = false;
      }
      rendered.set(key, data);
    }
    return data;
  };
  return {
    renderOffThread: (jobs: RenderJob[], onResult: (job: RenderJob, data: Float32Array | null) => void) => {
      let live = true;
      for (const job of jobs) {
        const deliver = (): void => {
          if (live) onResult(job, samplesOf(job));
        };
        if (bank.held) bank.queue.push(deliver);
        else deliver();
      }
      return {
        cancel: () => {
          live = false;
        },
      };
    },
  };
});
/** Calls a read drives, and the bytes a call may allocate: a hit passes a few non-integer numbers to the audio API, each a boxed double (16 B) the API's own calls need. */
const CALLS = 4000;
const HIT_BOUND_B = 128;
const FRAME_BOUND_B = 16;
const SCRAPE_BOUND_B = 16;

const SIZES: readonly HitSize[] = [0, 1, 2];

/** A hit of `a` on `b` at `impulse` m/s, `x` m from a listener at the origin. */
function event(impulse: number, a: SoundMat, b: SoundMat, x = 4, z = 0): HitEvent {
  return { impulse, x, y: 0, z, a, b };
}

const _scrape: ScrapeEvent = { id: 0, speed: 0, force: 0, x: 0, y: 0, z: 0, a: "steel", b: "steel" };

/** Asks `sound` for a scrape through the one reused event, as the game does. */
function scrapeOn(sound: HitSound, id: number, speed: number, force: number, x: number, y: number, z: number, a: SoundMat, b: SoundMat): void {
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

/** A recording context with a sound on it, its listener at the origin. */
function recorded(): { ctx: FakeContext; sound: HitSound } {
  const ctx = new FakeContext(true);
  const sound = new HitSound(ctx, new FakeNode(true));
  while (!sound.bankReady) sound.frame(0, 0, 0, 0);
  return { ctx, sound };
}

function renderOf(a: SoundMat, b: SoundMat, size: HitSize, variation = 0): Float32Array {
  const out = new Float32Array(hitSamples(size, BANK_RATE));
  renderHit(a, b, size, variation, BANK_RATE, out);
  return out;
}

/** One hit heard alone, mixed at the bank's rate over 1.2 s. */
function heard(impulse: number, a: SoundMat, b: SoundMat, x = 4): Float32Array {
  const { ctx, sound } = recorded();
  sound.hit(event(impulse, a, b, x), 0, 0, 0);
  return mixRecording(ctx, 1.2, BANK_RATE);
}

describe("given the catalog's materials and the ground's surfaces", () => {
  const expected: Record<string, SoundMat> = { TYRE: "rubber", HAY: "hay", CRATE_WOOD: "wood", GLASS: "glass", DUMPSTER_STEEL: "steel", JERSEY_CONCRETE: "concrete", ROAD_MUD: "mud", TERRAIN_GRAVEL: "gravel", CONIFER_FOLIAGE: "foliage", ROCK: "stone", WATER: "water", ROAD_ASPHALT: "asphalt", PATCH_SAND: "sand", ROAD_GRASS: "grass", ROAD_DIRT: "dirt", CONE_BODY: "plastic", BUMPER_CHROME: "steel" };

  it("when named, then known materials sound as what they are made of", () => {
    for (const [name, mat] of Object.entries(expected)) expect(propSoundMat(name), name).toBe(mat);
  });

  it("when every material is mapped, then each role of the catalog has a sound of its own, and only plain plastic falls back to plastic", () => {
    const plasticRoles = new Set(["none", "plastic", "paper"]);
    for (const name of Object.keys(MAT)) {
      const role = MATERIALS[MAT[name as keyof typeof MAT]]![2];
      const mat = propSoundMat(name);
      expect(SOUND_MATS, name).toContain(mat);
      if (!plasticRoles.has(role)) expect(mat, `${name} (${role}) is not the plastic fallback`).not.toBe("plastic");
    }
    expect(propSoundMat("NOT_A_MATERIAL"), "unknown name").toBe("plastic");
  });

  it("when each ground surface is named, then it sounds as its own material, cobble as stone", () => {
    for (const id of SURFACE_IDS) expect(surfaceSoundMat(id), id).toBe(id === "cobble" ? "stone" : id);
  });
});

describe("given every pair of materials rendered at every size", () => {
  it("when each is rendered, then it is audible, finite, whole and under clipping after its loudest gain", () => {
    for (let a = 0; a < SOUND_MATS.length; a++) {
      for (let b = a; b < SOUND_MATS.length; b++) {
        for (const size of SIZES) {
          const x = renderOf(SOUND_MATS[a]!, SOUND_MATS[b]!, size);
          const label = `${SOUND_MATS[a]}/${SOUND_MATS[b]} size ${size}`;
          expect(x.every(Number.isFinite), `${label}: finite`).toBe(true);
          expect(rmsOf(x), `${label}: rms`).toBeGreaterThan(0.02);
          expect(peakOf(x) * hitGain(1e6), `${label}: loudest peak`).toBeLessThan(1);
        }
      }
    }
  });

  it("when concrete, dirt and hay hit themselves, then their spectral centroids fall in that order at every size", () => {
    for (const size of SIZES) {
      const centroid = (mat: SoundMat): number => centroidOf(renderOf(mat, mat, size), BANK_RATE);
      const [concrete, dirt, hay] = [centroid("concrete"), centroid("dirt"), centroid("hay")];
      expect(concrete, `size ${size}: concrete over dirt`).toBeGreaterThan(dirt);
      expect(dirt, `size ${size}: dirt over hay`).toBeGreaterThan(hay);
    }
  });

  it("when glass is hit, then it is the brightest of the four and mud the darkest of the soft ones", () => {
    const centroid = (mat: SoundMat): number => centroidOf(renderOf(mat, mat, 1), BANK_RATE);
    expect(centroid("glass")).toBeGreaterThan(centroid("steel"));
    expect(centroid("mud")).toBeLessThan(centroid("hay"));
  });

  it("when the same pair is rendered three times, then it is the same each time, and its three variations differ", () => {
    const first = renderOf("steel", "concrete", 1, 0);
    expect(firstMismatch(renderOf("steel", "concrete", 1, 0), first), "rendered again").toBeUndefined();
    expect(firstMismatch(renderOf("steel", "concrete", 1, 1), first), "variation 1").toBeDefined();
    expect(firstMismatch(renderOf("steel", "concrete", 1, 2), renderOf("steel", "concrete", 1, 1)), "variation 2").toBeDefined();
  });
});

describe("given a car body's hit on steel, concrete and asphalt, rendered at every size and variation", () => {
  const variations = Array.from({ length: HIT_VARIATIONS }, (_, variation) => variation);

  it("when a tick, a hit and a crash are rendered, then each holds a thud's low end and not the top of keys: a tick at least 30% of its energy under 500 Hz and at most 30% over 2 kHz, a hit and a crash at least 45% and at most 25%", () => {
    for (const other of ["steel", "concrete", "asphalt", "stone"] as const) {
      for (const size of SIZES) {
        for (const variation of variations) {
          const x = renderOf("steel", other, size, variation);
          const label = `steel on ${other}, size ${size}, variation ${variation}`;
          expect(bandShare(x, BANK_RATE, 0, 500), `${label}: share under 500 Hz`).toBeGreaterThanOrEqual(size === 0 ? 0.3 : 0.45);
          expect(bandShare(x, BANK_RATE, 2000, Infinity), `${label}: share over 2 kHz`).toBeLessThanOrEqual(size === 0 ? 0.3 : 0.25);
        }
      }
    }
  });

  it("when a car's steel, fibreglass, glass or tyre hits anything at any size, then the loudest 20 ms under 250 Hz (the thud) begins before the loudest 20 ms over 1 kHz (the material) is over", () => {
    for (const car of ["steel", "fibreglass", "glass", "rubber"] as const) {
      for (const other of SOUND_MATS) {
        for (const size of SIZES) {
          for (const variation of variations) {
            const x = renderOf(car, other, size, variation);
            const thud = loudestWindow(x, BANK_RATE, 20, 250, 0.02);
            const material = loudestWindow(x, BANK_RATE, 1000, BANK_RATE / 2, 0.02);
            expect(thud.start, `${car} on ${other}, size ${size}, variation ${variation}: the thud starts (s) before the material's loudest 20 ms ends`).toBeLessThan(material.end);
          }
        }
      }
    }
  });

  it("when steel or fibreglass hits any material, then no one third-octave band over 1 kHz holds more than 35% of the energy over 1 kHz: a car body crunches and does not ring", () => {
    for (const car of ["steel", "fibreglass"] as const) {
      for (const other of SOUND_MATS) {
        for (const size of SIZES) {
          for (const variation of variations) {
            expect(thirdOctavePeakShare(renderOf(car, other, size, variation), BANK_RATE, 1000), `${car} on ${other}, size ${size}, variation ${variation}`).toBeLessThanOrEqual(0.35);
          }
        }
      }
    }
  });

  it("when a car's steel or fibreglass hits a window at any size, then at least 25% of the sound is under 500 Hz: the car thuds before the glass shatters", () => {
    for (const car of ["steel", "fibreglass"] as const) {
      for (const size of SIZES) {
        for (const variation of variations) expect(bandShare(renderOf(car, "glass", size, variation), BANK_RATE, 0, 500), `${car}, size ${size}, variation ${variation}`).toBeGreaterThanOrEqual(0.25);
      }
    }
  });

  it("when glass hits any material at any size, then at least 40% of its energy is over 2 kHz: the shatter stays bright", () => {
    for (const other of SOUND_MATS) {
      for (const size of SIZES) {
        for (const variation of variations) {
          expect(bandShare(renderOf("glass", other, size, variation), BANK_RATE, 2000, Infinity), `glass on ${other}, size ${size}, variation ${variation}`).toBeGreaterThanOrEqual(0.4);
        }
      }
    }
  });
});

describe("given a car's fibreglass panel hit, rendered at every size and variation", () => {
  const variations = Array.from({ length: HIT_VARIATIONS }, (_, variation) => variation);
  /** The share (0-1) of the buffers' energy in `lo`-`hi` Hz of `a` on `b`, least and greatest over the variations. */
  const shareRange = (a: SoundMat, b: SoundMat, size: HitSize, lo: number, hi: number): { least: number; most: number } => {
    const shares = variations.map((variation) => bandShare(renderOf(a, b, size, variation), BANK_RATE, lo, hi));
    return { least: Math.min(...shares), most: Math.max(...shares) };
  };

  it("when a tick or a hit of a panel on asphalt or concrete is rendered beside the same hit of steel, then the panel has more of its energy over 1 kHz and less under 250 Hz in every variation: lighter and brighter than a steel crash", () => {
    for (const other of ["asphalt", "concrete"] as const) {
      for (const size of [0, 1] as const) {
        for (const variation of variations) {
          const panel = renderOf("fibreglass", other, size, variation);
          const steel = renderOf("steel", other, size, variation);
          const label = `on ${other}, size ${size}, variation ${variation}`;
          expect(bandShare(panel, BANK_RATE, 1000, Infinity), `over 1 kHz ${label}`).toBeGreaterThan(bandShare(steel, BANK_RATE, 1000, Infinity));
          expect(bandShare(panel, BANK_RATE, 0, 250), `under 250 Hz ${label}`).toBeLessThan(bandShare(steel, BANK_RATE, 0, 250));
        }
      }
    }
  });

  it("when a tick or a hit of a panel is rendered on asphalt, concrete or another panel, then most of it is mid: at least 40% at 500 Hz-2 kHz (a real fibreglass scooter's two hits on asphalt: 51-62%, its thud here in the same buffer), and at most 30% of a tick and 25% of a hit over 2 kHz", () => {
    for (const other of ["asphalt", "concrete", "fibreglass"] as const) {
      for (const size of [0, 1] as const) {
        const mid = shareRange("fibreglass", other, size, 500, 2000);
        const top = shareRange("fibreglass", other, size, 2000, Infinity);
        expect(mid.least, `fibreglass on ${other}, size ${size}: share at 500 Hz-2 kHz`).toBeGreaterThanOrEqual(0.4);
        expect(top.most, `fibreglass on ${other}, size ${size}: share over 2 kHz`).toBeLessThanOrEqual(size === 0 ? 0.3 : 0.25);
      }
    }
  });

  it("when a crash of steel or of panels is rendered, then it is deep and weighty: at least 25% of its energy at 20-120 Hz and at least 25% at 120-500 Hz, in every variation (a real crash's low thud: 43% at 20-60 Hz; its weight at 120-500 Hz: 44%)", () => {
    for (const [a, b] of [["steel", "steel"], ["fibreglass", "fibreglass"], ["steel", "fibreglass"], ["fibreglass", "asphalt"], ["steel", "concrete"]] as const) {
      const deep = shareRange(a, b, 2, 20, 120);
      const weight = shareRange(a, b, 2, 120, 500);
      expect(deep.least, `${a} on ${b}: share at 20-120 Hz`).toBeGreaterThanOrEqual(0.25);
      expect(weight.least, `${a} on ${b}: share at 120-500 Hz`).toBeGreaterThanOrEqual(0.25);
    }
  });

  it("when a crash is heard at 4 m, then it is within 1 dB of -25.8 dB rms (the old crash's level) and 8 dB or more over the hit: its thud and boom do not set a peak the rest of it cannot reach", () => {
    for (const car of ["steel", "fibreglass"] as const) {
      const db = (x: Float32Array): number => 20 * Math.log10(rmsOf(x));
      const crash = db(heard(20, car, car));
      expect(crash, `${car} crash: rms (dB)`).toBeGreaterThan(-26.8);
      expect(crash, `${car} crash: rms (dB)`).toBeLessThan(-24.8);
      expect(crash - db(heard(6, car, car)), `${car}: crash over hit (dB)`).toBeGreaterThan(8);
    }
  });
});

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

describe("given a pile-up of twenty cars", () => {
  /** `cars` cars each landing `hits` hits at once, at their own spots, `impulse` m/s each. */
  function pileUp(sound: HitSound, cars: number, hits: number, impulse: number): void {
    for (let car = 0; car < cars; car++) {
      for (let hit = 0; hit < hits; hit++) sound.hit(event(impulse + hit * 0.3, hit % 2 === 0 ? "fibreglass" : "glass", "fibreglass", 3 + car * 1.7, 2 + hit * 1.3), 0, 0, 0);
    }
  }

  it("when 20 cars land ten hits each in one frame, then no more than 24 voices sound and the quietest are the ones dropped", () => {
    const { ctx, sound } = recorded();
    pileUp(sound, 20, 10, 6);
    expect(ctx.sounding(), "sources sounding").toBeLessThanOrEqual(24);
    expect(sound.activeVoices(), "voices held").toBeLessThanOrEqual(24);
    sound.hit(event(30, "fibreglass", "fibreglass", 2, 1), 0, 0, 0);
    expect(ctx.sources.some((source) => source.buffer!.duration > 0.5), "the big crash took a voice from the quiet ones").toBe(true);
    expect(ctx.sounding(), "still capped").toBeLessThanOrEqual(24);
  });

  it("when the pile-up goes on for three seconds, then every frame stays within the cap and the mix stays finite and audible", () => {
    const { ctx, sound } = recorded();
    for (let frame = 0; frame < 180; frame++) {
      ctx.currentTime = frame / 60;
      sound.frame(1 / FRAME_HZ, 0, 0, 0);
      if (frame % 6 === 0) pileUp(sound, 20, 2, 4 + (frame % 11));
      expect(ctx.sounding(), `frame ${frame}`).toBeLessThanOrEqual(24);
    }
    const mix = mixRecording(ctx, 3.5, BANK_RATE);
    expect(mix.every(Number.isFinite)).toBe(true);
    expect(rmsOf(mix)).toBeGreaterThan(0.02);
    expect(peakOf(mix), "the unlimited pile-up stays within the master limiter's reach").toBeLessThan(1.6);
  });

  it("when twenty hits of one pair and size land at twenty places, then at least fifteen differ in buffer, pitch or level", () => {
    const { ctx, sound } = recorded();
    for (let car = 0; car < 20; car++) sound.hit(event(7, "steel", "steel", 3 + car * 2.1, car * 0.7), 0, 0, 0);
    const seen = new Set<string>();
    for (const source of ctx.sources) seen.add(`${source.buffer!.data[40]!.toFixed(5)}|${source.playbackRate.value.toFixed(4)}|${source.sentTo!.gain.at(1).toFixed(4)}`);
    expect(seen.size).toBeGreaterThanOrEqual(15);
  });

  it("when a held contact calls the same hit every step, then it sounds once, and a harder one in the same place sounds again", () => {
    const { ctx, sound } = recorded();
    for (let step = 0; step < 5; step++) {
      ctx.currentTime = step * 0.008;
      sound.hit(event(5, "steel", "concrete"), 0, 0, 0);
    }
    expect(ctx.sources, "one hit for the held contact").toHaveLength(1);
    sound.hit(event(15, "steel", "concrete"), 0, 0, 0);
    expect(ctx.sources.length, "the harder hit sounds").toBeGreaterThan(1);
  });
});

describe("given the hit path after load", () => {
  /** Bytes a call of `within` allocates over a driven run, once V8 has compiled it. */
  function perCall(run: (sound: HitSound, ctx: FakeContext, call: number) => void, within: Within, bound: number): number {
    const ctx = new FakeContext(false);
    const sound = new HitSound(ctx, new FakeNode(false));
    while (!sound.bankReady) sound.frame(0, 0, 0, 0);
    let next = 0;
    return untilQuiet(() => {
      const from = next;
      next += CALLS;
      return allocatedBytes(() => {
        for (let call = from; call < next; call++) run(sound, ctx, call);
      }, within) / CALLS;
    }, bound);
  }

  const shared = event(9, "steel", "asphalt");

  const drive = (sound: HitSound, ctx: FakeContext, call: number): void => {
    ctx.currentTime = call * 0.05;
    shared.x = 3 + (call % 13);
    shared.z = (call % 7) * 2;
    shared.impulse = 1 + (call % 30);
    sound.hit(shared, 0, 0, 0);
    sound.frame(0.05, 0, 0, 0);
  };

  it("when hits and frames run on, then a hit costs only the boxed numbers it passes to the audio API, and a frame almost nothing", () => {
    expect(perCall(drive, { fn: "hit", file: "hit-sound.ts" }, HIT_BOUND_B), "bytes a hit").toBeLessThanOrEqual(HIT_BOUND_B);
    expect(perCall(drive, { fn: "frame", file: "hit-sound.ts" }, FRAME_BOUND_B), "bytes a frame").toBeLessThanOrEqual(FRAME_BOUND_B);
  });
});

describe("given a car sliding on the ground", () => {
  /** A contact `id` sliding at `speed` and `force` for `seconds`, called each frame, mixed. */
  function slid(a: SoundMat, b: SoundMat, speed: number, force: number, seconds = 1.5): Float32Array {
    const { ctx, sound } = recorded();
    for (let frame = 0; frame < seconds * 60; frame++) {
      ctx.currentTime = frame / 60;
      scrapeOn(sound, 7, speed, force, 5, 0, 0, a, b);
      sound.frame(1 / FRAME_HZ, 0, 0, 0);
    }
    return mixRecording(ctx, seconds, BANK_RATE).subarray(Math.round(0.7 * BANK_RATE));
  }

  it("when steel scrapes concrete at 3, 8 and 15 m/s, then it is louder and brighter the faster it goes", () => {
    const [slow, mid, fast] = [3, 8, 15].map((speed) => slid("steel", "concrete", speed, 1));
    expect(rmsOf(mid!), "8 over 3: level").toBeGreaterThan(rmsOf(slow!));
    expect(rmsOf(fast!), "15 over 8: level").toBeGreaterThan(rmsOf(mid!));
    expect(centroidOf(fast!, BANK_RATE), "15 over 3: brightness").toBeGreaterThan(centroidOf(slow!, BANK_RATE));
  });

  it("when steel scrapes concrete at 10 m/s with 500 N and then 6000 N, then the harder press is louder", () => {
    expect(rmsOf(slid("steel", "concrete", 10, 1))).toBeGreaterThan(rmsOf(slid("steel", "concrete", 10, 0.25)) * 1.3);
  });

  it("when the contact stops being called, then its loop fades and is stopped within a third of a second", () => {
    const { ctx, sound } = recorded();
    scrapeOn(sound, 3, 10, 1, 5, 0, 0, "steel", "concrete");
    const loop = ctx.sources[0]!;
    const gain = loop.sentTo!.gain;
    for (let frame = 0; frame < 30; frame++) {
      ctx.currentTime = frame / 60;
      sound.frame(1 / FRAME_HZ, 0, 0, 0);
    }
    expect(loop.stopAt, "stopped").toBeLessThan(Infinity);
    expect(gain.at(0.5), "faded to nothing").toBeLessThan(1e-3);
  });

  it("when two contacts slide, then each has its own loop and a repeated id keeps its loop", () => {
    const { ctx, sound } = recorded();
    for (let frame = 0; frame < 3; frame++) {
      scrapeOn(sound, 1, 8, 0.7, 5, 0, 0, "steel", "concrete");
      scrapeOn(sound, 2, 8, 0.7, 6, 0, 0, "rubber", "gravel");
      sound.frame(1 / FRAME_HZ, 0, 0, 0);
    }
    expect(ctx.sources, "two loops").toHaveLength(2);
  });

  it("when scrape calls run with the contact sliding, then they allocate nothing a call", () => {
    const ctx = new FakeContext(false);
    const sound = new HitSound(ctx, new FakeNode(false));
    while (!sound.bankReady) sound.frame(0, 0, 0, 0);
    const run = (call: number): void => {
      ctx.currentTime = call / 60;
      scrapeOn(sound, 1, 4 + (call % 9), 0.3 + 0.1 * (call % 5), 5, 0, 0, "rubber", "gravel");
      scrapeOn(sound, 2, 6 + (call % 5), 0.5, 6, 0, 0, "steel", "asphalt");
      sound.frame(1 / FRAME_HZ, 0, 0, 0);
    };
    let next = 0;
    const bytes = untilQuiet(() => {
      const from = next;
      next += 2000;
      return allocatedBytes(() => {
        for (let call = from; call < next; call++) run(call);
      }, { fn: "scrape", file: "hit-sound.ts" }) / 4000;
    }, SCRAPE_BOUND_B);
    expect(bytes, "bytes a scrape call").toBeLessThanOrEqual(SCRAPE_BOUND_B);
  });
});

describe("given the scrape loops", () => {
  const rate = BANK_RATE;

  function loopOf(a: SoundMat, b: SoundMat): Float32Array {
    const out = new Float32Array(scrapeSamples(rate));
    renderScrapeLoop(scrapeKind(a, b), 0, rate, out);
    return out;
  }

  it("when each pair class is looked up, then steel on steel scratches, steel on paving grinds, steel on loose ground crunches, rubber on loose ground rumbles, and glass, plants and wood have their own", () => {
    expect(scrapeKind("steel", "concrete")).toBe(scrapeKind("steel", "asphalt"));
    expect(scrapeKind("steel", "concrete")).toBe(scrapeKind("steel", "stone"));
    expect(scrapeKind("steel", "gravel")).toBe(scrapeKind("steel", "sand"));
    expect(scrapeKind("rubber", "gravel")).toBe(scrapeKind("rubber", "dirt"));
    expect(new Set([scrapeKind("steel", "steel"), scrapeKind("steel", "concrete"), scrapeKind("steel", "gravel"), scrapeKind("rubber", "gravel"), scrapeKind("rubber", "asphalt"), scrapeKind("glass", "steel"), scrapeKind("hay", "steel"), scrapeKind("wood", "steel")]).size).toBe(8);
  });

  it("when steel's scratch, grind and crunch loops are rendered, then each has at most 20% of its energy over 4 kHz, the grind and the crunch at most 6% under 120 Hz (no sub-bass static), and their spectral centroids are at least a third of an octave apart", () => {
    const kinds = { scratch: [["steel", "steel"]], grind: [["steel", "concrete"], ["steel", "asphalt"], ["steel", "stone"]], crunch: [["steel", "gravel"], ["steel", "dirt"], ["steel", "sand"]] } as const;
    const centroids: Record<string, number[]> = { scratch: [], grind: [], crunch: [] };
    for (const [name, pairs] of Object.entries(kinds)) {
      for (const [a, b] of pairs) {
        for (let variation = 0; variation < SCRAPE_VARIATIONS; variation++) {
          const x = new Float32Array(scrapeSamples(rate));
          renderScrapeLoop(scrapeKind(a, b), variation, rate, x);
          const label = `${name}: ${a} on ${b}, variation ${variation}`;
          expect(bandShare(x, rate, 4000, Infinity), `${label}: share over 4 kHz`).toBeLessThanOrEqual(0.2);
          if (name !== "scratch") expect(bandShare(x, rate, 0, 120), `${label}: share under 120 Hz`).toBeLessThanOrEqual(0.06);
          centroids[name]!.push(centroidOf(x, rate));
        }
      }
    }
    const third = 2 ** (1 / 3);
    for (const [p, q] of [["scratch", "grind"], ["grind", "crunch"], ["scratch", "crunch"]] as const) {
      for (const hz of centroids[p]!) {
        for (const other of centroids[q]!) expect(Math.max(hz, other) / Math.min(hz, other), `${p} (${hz.toFixed(0)} Hz) against ${q} (${other.toFixed(0)} Hz)`).toBeGreaterThanOrEqual(third);
      }
    }
  });

  it("when a car's panels slide, then panel on panel scratches, panel on paving grinds and panel on loose ground crunches, as steel does", () => {
    expect(scrapeKind("fibreglass", "fibreglass")).toBe(scrapeKind("steel", "steel"));
    expect(scrapeKind("fibreglass", "steel")).toBe(scrapeKind("steel", "steel"));
    expect(scrapeKind("fibreglass", "concrete")).toBe(scrapeKind("steel", "concrete"));
    expect(scrapeKind("fibreglass", "gravel")).toBe(scrapeKind("steel", "gravel"));
  });

  it("when the crunch loop is rendered, then it has grains and not only a rumble: at least 10% of its energy at 1.5-5 kHz (the old loop's: 3%) and at most 90% under 1 kHz", () => {
    for (const [a, b] of [["steel", "gravel"], ["steel", "dirt"], ["steel", "sand"]] as const) {
      for (let variation = 0; variation < SCRAPE_VARIATIONS; variation++) {
        const x = new Float32Array(scrapeSamples(rate));
        renderScrapeLoop(scrapeKind(a, b), variation, rate, x);
        expect(bandShare(x, rate, 1500, 5000), `${a} on ${b}, variation ${variation}: share at 1.5-5 kHz`).toBeGreaterThanOrEqual(0.1);
        expect(bandShare(x, rate, 0, 1000), `${a} on ${b}, variation ${variation}: share under 1 kHz`).toBeLessThanOrEqual(0.9);
      }
    }
  });

  it("when every loop is rendered, then it is audible, finite and has no step at its seam", () => {
    for (const [a, b] of [["steel", "concrete"], ["steel", "gravel"], ["rubber", "gravel"], ["rubber", "asphalt"], ["glass", "steel"], ["hay", "steel"], ["wood", "steel"]] as const) {
      const x = loopOf(a, b);
      expect(x.every(Number.isFinite), `${a}/${b}: finite`).toBe(true);
      expect(rmsOf(x), `${a}/${b}: rms`).toBeGreaterThan(0.02);
      const seam = Math.abs(x[x.length - 1]! - x[0]!);
      expect(seam, `${a}/${b}: step at the seam against the loop's rms`).toBeLessThan(rmsOf(x) * 6);
    }
  });
});

describe("given a scrape by surface pair", () => {
  const rate = BANK_RATE;

  /** The shares of a pair's loop under 320 Hz, at 320-1000, 1000-3000 and over 3 kHz, per variation. */
  function shares(a: SoundMat, b: SoundMat, variation: number): readonly [number, number, number, number] {
    const x = new Float32Array(scrapeSamples(rate));
    renderScrapeLoop(scrapeKind(a, b), variation, rate, x);
    return [bandShare(x, rate, 0, 320), bandShare(x, rate, 320, 1000), bandShare(x, rate, 1000, 3000), bandShare(x, rate, 3000, Infinity)];
  }

  it("when metal scrapes asphalt, metal, gravel, dirt and grass, then each pair has its own spectrum: asphalt's grind holds a third at 320-1000 Hz, metal on metal over a fifth over 3 kHz, loose ground's crunch 15% under 320 Hz and 5% over 3 kHz, and grass's rustle over 40% over 3 kHz and under 15% under 1 kHz", () => {
    for (let variation = 0; variation < SCRAPE_VARIATIONS; variation++) {
      const [asphalt, steel, gravel, dirt, grass] = [shares("steel", "asphalt", variation), shares("steel", "steel", variation), shares("steel", "gravel", variation), shares("steel", "dirt", variation), shares("steel", "grass", variation)];
      expect(asphalt[1], `asphalt ${variation}: share at 320-1000 Hz`).toBeGreaterThanOrEqual(0.33);
      expect(steel[3], `steel ${variation}: share over 3 kHz`).toBeGreaterThanOrEqual(0.2);
      expect(steel[1], `steel ${variation}: share at 320-1000 Hz`).toBeLessThanOrEqual(0.25);
      for (const loose of [gravel, dirt]) {
        expect(loose[0], `loose ground ${variation}: share under 320 Hz`).toBeGreaterThanOrEqual(0.15);
        expect(loose[3], `loose ground ${variation}: share over 3 kHz`).toBeGreaterThanOrEqual(0.05);
      }
      expect(grass[3], `grass ${variation}: share over 3 kHz`).toBeGreaterThanOrEqual(0.4);
      expect(grass[0] + grass[1], `grass ${variation}: share under 1 kHz`).toBeLessThanOrEqual(0.15);
    }
  });

  it("when every pair of those surfaces is compared, then no two share a loop kind but metal on gravel and on dirt, and their centroids are at least a quarter octave apart", () => {
    const pairs = [["steel", "asphalt"], ["steel", "steel"], ["steel", "gravel"], ["steel", "grass"]] as const;
    expect(new Set(pairs.map(([a, b]) => scrapeKind(a, b))).size).toBe(4);
    expect(scrapeKind("steel", "dirt")).toBe(scrapeKind("steel", "gravel"));
    const quarter = 2 ** 0.25;
    const centroids = pairs.map(([a, b]) => {
      const x = new Float32Array(scrapeSamples(rate));
      renderScrapeLoop(scrapeKind(a, b), 0, rate, x);
      return centroidOf(x, rate);
    });
    for (let i = 0; i < centroids.length; i++) {
      for (let j = i + 1; j < centroids.length; j++) expect(Math.max(centroids[i]!, centroids[j]!) / Math.min(centroids[i]!, centroids[j]!), `${pairs[i]!.join("/")} against ${pairs[j]!.join("/")}`).toBeGreaterThanOrEqual(quarter);
    }
  });
});

describe("given a car dragged along the ground", () => {
  /** A panel (fibreglass) or steel dragged on `b` at `speed` for a second and a half, called each frame, heard through the sound's gain and lowpass; the last second. */
  function dragged(a: SoundMat, b: SoundMat, speed: number): Float32Array {
    const { ctx, sound } = recorded();
    for (let frame = 0; frame < 90; frame++) {
      ctx.currentTime = frame / FRAME_HZ;
      scrapeOn(sound, 1, speed, 0.6, 5, 0, 0, a, b);
      sound.frame(1 / FRAME_HZ, 0, 0, 0);
    }
    return mixRecording(ctx, 1, BANK_RATE, 0.5);
  }

  it("when a panel is dragged over asphalt and steel over dirt at 4, 9 and 15 m/s, then at most 4% of the sound is under 60 Hz, 10% under 120 Hz and 50% under 320 Hz: no sub-bass static the length of the drag", () => {
    for (const [a, b] of [["fibreglass", "asphalt"], ["steel", "dirt"]] as const) {
      for (const speed of [4, 9, 15]) {
        const x = dragged(a, b, speed);
        expect(bandShare(x, BANK_RATE, 0, 60), `${a} on ${b} at ${speed} m/s: share under 60 Hz`).toBeLessThanOrEqual(0.04);
        expect(bandShare(x, BANK_RATE, 0, 120), `${a} on ${b} at ${speed} m/s: share under 120 Hz`).toBeLessThanOrEqual(0.1);
        expect(bandShare(x, BANK_RATE, 0, 320), `${a} on ${b} at ${speed} m/s: share under 320 Hz`).toBeLessThanOrEqual(0.5);
      }
    }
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

describe("given voices held by crashes", () => {
  /** A crash of `impulse` m/s 5 m from the listener, round the compass by `turn`. */
  const crashAt = (turn: number, impulse = 20): HitEvent => event(impulse, "steel", "steel", 5 * Math.cos(turn), 5 * Math.sin(turn));

  it("when sixty crashes fill the voices and an equal crash lands 0.5 s later, then it takes a voice from the fading ones", () => {
    const { ctx, sound } = recorded();
    for (let car = 0; car < 60; car++) sound.hit(crashAt(car * 0.45), 0, 0, 0);
    const before = ctx.sources.length;
    ctx.currentTime = 0.5;
    sound.hit(crashAt(0.2), 0, 0, 0);
    expect(ctx.sources.length, "the fresh crash was played").toBeGreaterThan(before);
  });

  it("when a louder hit takes a full voice, then the old sound fades within milliseconds and the new one starts 10 ms after the steal", () => {
    const { ctx, sound } = recorded();
    for (let car = 0; car < 30; car++) sound.hit(event(1, "steel", "steel", 5 * Math.cos(car), 5 * Math.sin(car)), 0, 0, 0);
    ctx.currentTime = 0.01;
    const before = ctx.sources.length;
    sound.hit(crashAt(0.3, 25), 0, 0, 0);
    const fresh = ctx.sources[before]!;
    expect(fresh.startAt, "the new sound waits out the fade").toBeGreaterThanOrEqual(0.02);
    const faded = ctx.sources.find((source) => Math.abs(source.stopAt - 0.02) < 1e-9)!;
    expect(faded.sentTo!.gain.at(0.016), "the old sound's gain 6 ms in").toBeLessThan(0.01);
  });

  it("when hay hits hay and steel hits steel at the same speed, then the hay is quieter", () => {
    expect(rmsOf(heard(9, "hay", "hay"))).toBeLessThan(rmsOf(heard(9, "steel", "steel")));
  });
});

describe("given scrape calls with changing arguments", () => {
  /** Calls scrape for contact 1 once a frame with the given materials, `frames` times from frame `from`. */
  function scraping(sound: HitSound, ctx: FakeContext, a: SoundMat, b: SoundMat, from: number, frames: number): void {
    for (let frame = from; frame < from + frames; frame++) {
      ctx.currentTime = frame / FRAME_HZ;
      scrapeOn(sound, 1, 8, 0.8, 5, 0, 0, a, b);
      sound.frame(1 / FRAME_HZ, 0, 0, 0);
    }
  }

  it("when a contact id's materials change and stay changed, then after three frames the new pair's loop starts and the old one fades out within 15 ms", () => {
    const { ctx, sound } = recorded();
    scraping(sound, ctx, "steel", "concrete", 0, 5);
    scraping(sound, ctx, "rubber", "gravel", 5, 2);
    expect(ctx.sources, "the old loop still plays after two frames").toHaveLength(1);
    scraping(sound, ctx, "rubber", "gravel", 7, 1);
    expect(ctx.sources, "two loops").toHaveLength(2);
    const old = ctx.sources[0]!;
    expect(old.stopAt, "stops 15 ms after the switch").toBeCloseTo(7 / FRAME_HZ + 0.015, 6);
    expect(old.sentTo!.gain.at(7 / FRAME_HZ + 0.012), "faded by then").toBeLessThan(0.05 * old.sentTo!.gain.at(7 / FRAME_HZ));
    expect(ctx.sources[1]!.buffer, "another loop").not.toBe(old.buffer);
  });

  it("when a contact flips between two kinds every frame, then it keeps its one loop", () => {
    const { ctx, sound } = recorded();
    for (let frame = 0; frame < 40; frame++) scraping(sound, ctx, frame % 2 === 0 ? "steel" : "rubber", frame % 2 === 0 ? "concrete" : "gravel", frame, 1);
    expect(ctx.sources).toHaveLength(1);
  });

  it("when the id is negative, then nothing plays", () => {
    const { ctx, sound } = recorded();
    scrapeOn(sound, -1, 8, 0.8, 5, 0, 0, "steel", "concrete");
    expect(ctx.sources).toHaveLength(0);
  });

  it("when the same scrape is heard from 5 m and from 155 m by the listener frame() was given, then the far one is quieter", () => {
    const level = (listenerX: number): number => {
      const { ctx, sound } = recorded();
      for (let frame = 0; frame < 90; frame++) {
        ctx.currentTime = frame / FRAME_HZ;
        sound.frame(1 / FRAME_HZ, listenerX, 0, 0);
        scrapeOn(sound, 2, 12, 1, 5, 0, 0, "steel", "concrete");
      }
      return rmsOf(mixRecording(ctx, 1.5, BANK_RATE).subarray(Math.round(0.7 * BANK_RATE)));
    };
    expect(level(155)).toBeLessThan(level(0) * 0.5);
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

/** The node a recorded source's sound ends on: source -> gain -> lowpass -> panner -> bus. */
function panned(source: { sentTo: FakeNode | null }): FakeNode {
  return source.sentTo!.sentTo!.sentTo!;
}

describe("given the game runs in slow time", () => {
  /** The playback rate the first hit's voice has, after a frame at the presented-time `rate` and a 6 m/s steel hit. */
  function hitRateAt(rate: number): number {
    const { ctx, sound } = recorded();
    sound.frame(0, 0, 0, 0, rate);
    sound.hit(event(6, "steel", "steel"), 0, 0, 0);
    return ctx.sources[0]!.playbackRate.value;
  }

  it("when the time rate is 0.5, then a hit plays at half the rate it has at normal speed, its own detune kept", () => {
    const normal = hitRateAt(1);
    expect(normal, "the hit's own detune").not.toBe(1);
    expect(hitRateAt(0.5)).toBeCloseTo(normal * 0.5, 9);
  });

  it("when the game is nearly stopped, then a hit plays at a quarter of its normal rate and no lower", () => {
    expect(hitRateAt(0.01)).toBeCloseTo(hitRateAt(1) * 0.25, 9);
  });

  it("when a voice is sounding and the time rate falls to 0.5, then it slows to half its rate", () => {
    const { ctx, sound } = recorded();
    sound.hit(event(6, "steel", "steel"), 0, 0, 0);
    const before = ctx.sources[0]!.playbackRate.value;
    sound.frame(0, 0, 0, 0, 0.5);
    expect(ctx.sources[0]!.playbackRate.at(1)).toBeCloseTo(before * 0.5, 6);
  });

  it("when a scrape slides at 0.5, then its loop runs at half the rate it has at normal speed", () => {
    const slide = (rate: number): number => {
      const { ctx, sound } = recorded();
      sound.frame(0, 0, 0, 0, rate);
      scrapeOn(sound, 1, 10, 0.8, 4, 0, 0, "steel", "asphalt");
      return ctx.sources[0]!.playbackRate.at(1);
    };
    expect(slide(0.5)).toBeCloseTo(slide(1) * 0.5, 6);
  });

  it("when a voice that starts 0.3 s from now has the time rate go from 0.25 to 1, then its wait is unchanged and only its length after the start shrinks to a quarter", () => {
    const { ctx, sound } = recorded();
    sound.frame(0, 0, 0, 0, 0.25);
    sound.hit(event(20, "steel", "steel", 100), 0, 0, 0);
    expect(ctx.sources.length, "the hit sounded").toBeGreaterThan(0);
    const starts = Array.from(sound["voiceStart"]);
    const ends = Array.from(sound["voiceEnd"]);
    sound.frame(0, 0, 0, 0, 1);
    let checked = 0;
    for (let voice = 0; voice < starts.length; voice++) {
      if (sound["voiceSource"][voice] === null || starts[voice]! <= 0) continue;
      checked++;
      expect(sound["voiceStart"][voice], `voice ${voice}'s start`).toBe(starts[voice]);
      expect(sound["voiceEnd"][voice]! - starts[voice]!, `voice ${voice}'s length after its start (s)`).toBeCloseTo((ends[voice]! - starts[voice]!) * 0.25, 9);
    }
    expect(checked, "voices read").toBeGreaterThan(0);
  });

  it("when the time rate comes back to 1 from 0.995 (under the follow step), then a sounding voice is aimed at exactly its own base rate", () => {
    const { ctx, sound } = recorded();
    sound.hit(event(6, "steel", "steel"), 0, 0, 0);
    const base = ctx.sources[0]!.playbackRate.value;
    sound.frame(0, 0, 0, 0, 0.5);
    sound.frame(0, 0, 0, 0, 0.995);
    expect(ctx.sources[0]!.playbackRate.value, "at 0.995").toBeCloseTo(base * 0.995, 9);
    sound.frame(0, 0, 0, 0, 1);
    expect(ctx.sources[0]!.playbackRate.value, "at exactly its base rate").toBe(base);
  });
});

describe("given hits and scrapes with glass in them", () => {
  /** A recorded sound with a main bus and a glass bus. */
  function twoBuses(): { ctx: FakeContext; sound: HitSound; main: FakeNode; glass: FakeNode } {
    const ctx = new FakeContext(true);
    const main = new FakeNode(true);
    const glass = new FakeNode(true);
    const sound = new HitSound(ctx, main, true, glass);
    while (!sound.bankReady) sound.frame(0, 0, 0, 0);
    return { ctx, sound, main, glass };
  }

  it("when a steel hit and a glass hit land, then the steel one reaches the crash bus and the glass one the glass bus", () => {
    const { ctx, sound, main, glass } = twoBuses();
    sound.hit(event(6, "steel", "asphalt"), 0, 0, 0);
    sound.hit(event(6, "glass", "steel", 4, 1), 0, 0, 0);
    expect(ctx.sources, "both sounded").toHaveLength(2);
    expect(panned(ctx.sources[0]!).sentTo, "the steel hit's bus").toBe(main);
    expect(panned(ctx.sources[1]!).sentTo, "the glass hit's bus").toBe(glass);
  });

  it("when a voice that played glass is taken by a steel hit, then it goes back to the crash bus", () => {
    const { ctx, sound, main, glass } = twoBuses();
    for (let at = 0; at < 30; at++) sound.hit(event(6, "glass", "steel", 4, at), 0, 0, 0);
    ctx.currentTime = 5;
    sound.frame(0, 0, 0, 0);
    sound.hit(event(6, "steel", "asphalt"), 0, 0, 0);
    const last = ctx.sources[ctx.sources.length - 1]!;
    expect(panned(last).sentTo, "the steel hit's bus").toBe(main);
    expect(ctx.sources.some((source) => panned(source).sentTo === glass), "glass hits did reach the glass bus").toBe(true);
  });

  it("when a window scrapes on steel, then its loop goes to the glass bus; steel on asphalt goes to the crash bus", () => {
    const { ctx, sound, main, glass } = twoBuses();
    scrapeOn(sound, 1, 10, 0.8, 4, 0, 0, "glass", "steel");
    scrapeOn(sound, 2, 10, 0.8, 4, 0, 1, "steel", "asphalt");
    expect(ctx.sources, "two loops").toHaveLength(2);
    expect(panned(ctx.sources[0]!).sentTo, "the glass scrape's bus").toBe(glass);
    expect(panned(ctx.sources[1]!).sentTo, "the steel scrape's bus").toBe(main);
  });
});

describe("given hits placed at their contacts", () => {
  it("when a hit lands 4 m to the listener's left, then its panner stands there, and it only places the sound: equal-power pan, no rolloff", () => {
    const { ctx, sound } = recorded();
    sound.hit(event(6, "steel", "steel", -4, 0), 0, 0, 0);
    const panner = panned(ctx.sources[0]!);
    expect(firstMismatch([panner.positionX.value, panner.positionY.value, panner.positionZ.value], [-4, 0, 0])).toBeUndefined();
    expect(panner.panningModel).toBe("equalpower");
    expect(panner.rolloffFactor, "the hit's own distance gain is not applied twice").toBe(0);
  });

  it("when a hundred hits and scrapes land round the listener, then no panner is made after the pool is: a slot's panner is reused", () => {
    const ctx = new FakeContext(true);
    const made = vi.spyOn(ctx, "createPanner");
    const sound = new HitSound(ctx, new FakeNode(true));
    while (!sound.bankReady) sound.frame(0, 0, 0, 0);
    const pool = made.mock.calls.length;
    for (let at = 0; at < 100; at++) {
      sound.hit(event(6, "steel", "asphalt", 8 * Math.cos(at), 8 * Math.sin(at)), 0, 0, 0);
      scrapeOn(sound, at % 5, 10, 0.8, 8 * Math.cos(at), 0, 8 * Math.sin(at), "steel", "asphalt");
    }
    expect(pool, "a panner a voice and a scrape slot").toBe(30);
    expect(made.mock.calls.length, "panners after the hits").toBe(pool);
  });
});

/** The glass of `b8313e186`, measured there: the lowest spectral centroid (Hz) over every size and variation of glass on glass and of steel on glass. */
const OLD_GLASS_CENTROID: Record<string, number> = { glass: 5395, steel: 4871 };
const DB = (decibels: number): number => Math.pow(10, decibels / 20);

/** The time (s) the 2-8 kHz energy of `x` is centred on, read over 10 ms blocks. */
function energyCentre(x: Float32Array): number {
  const block = Math.round(0.01 * BANK_RATE);
  let weighted = 0;
  let total = 0;
  for (let at = 0; at + block <= x.length; at += block) {
    const part = x.subarray(at, at + block);
    const energy = bandShare(part, BANK_RATE, 2000, 8000) * part.reduce((sum, v) => sum + v * v, 0);
    weighted += (at / BANK_RATE + 0.005) * energy;
    total += energy;
  }
  return weighted / total;
}

describe("given a glass pane's sounds, rendered at every size and variation", () => {
  it("when the pane's own crack and break impulses are sized, then the crack is a hit-sized sound and the break a crash-sized one", () => {
    expect(hitSize(PANE_CRACK_IMPULSE), "the crack").toBe(1);
    expect(hitSize(PANE_SHATTER_IMPULSE), "the break").toBe(2);
  });

  it("when glass on glass is rendered at crash size, then a crackle of its top (2-8 kHz) ticks before the shatter: at least 1% of the band's energy before 45 ms, and the loudest 10 ms of the band after", () => {
    for (let variation = 0; variation < HIT_VARIATIONS; variation++) {
      const x = renderOf("glass", "glass", 2, variation);
      const crackle = x.subarray(Math.round(0.012 * BANK_RATE), Math.round(0.045 * BANK_RATE));
      const inBand = (part: Float32Array): number => bandShare(part, BANK_RATE, 2000, 8000) * part.reduce((sum, v) => sum + v * v, 0);
      expect(inBand(crackle) / inBand(x), `variation ${variation}: the crackle's share of the band's energy`).toBeGreaterThanOrEqual(0.01);
      expect(loudestWindow(x, BANK_RATE, 2000, 8000, 0.01).start, `variation ${variation}: where the shatter peaks (s)`).toBeGreaterThanOrEqual(0.045);
    }
  });

  it("when glass on glass is rendered at hit size, then it is the crack alone: its band's loudest 10 ms is within the first 40 ms", () => {
    for (let variation = 0; variation < HIT_VARIATIONS; variation++) expect(loudestWindow(renderOf("glass", "glass", 1, variation), BANK_RATE, 2000, 8000, 0.01).start, `variation ${variation}`).toBeLessThan(0.04);
  });

  it("when glass on glass and steel on glass are rendered at every size, then each centroid is at least 30% under the old glass's", () => {
    for (const other of ["glass", "steel"] as const) {
      for (const size of SIZES) {
        for (let variation = 0; variation < HIT_VARIATIONS; variation++) {
          expect(centroidOf(renderOf("glass", other, size, variation), BANK_RATE), `glass on ${other}, size ${size}, variation ${variation}`).toBeLessThanOrEqual(0.7 * OLD_GLASS_CENTROID[other]!);
        }
      }
    }
  });

  it("when glass on glass is rendered, then it is still brighter than steel on steel at hit size, and at least 40% of its energy is over 2 kHz", () => {
    for (let variation = 0; variation < HIT_VARIATIONS; variation++) {
      expect(centroidOf(renderOf("glass", "glass", 1, variation), BANK_RATE), `variation ${variation}`).toBeGreaterThan(centroidOf(renderOf("steel", "steel", 1, variation), BANK_RATE));
      expect(bandShare(renderOf("glass", "glass", 1, variation), BANK_RATE, 2000, Infinity), `variation ${variation}`).toBeGreaterThanOrEqual(0.4);
    }
  });

  it("when glass on glass is rendered at crash size, then its pre-break hum (150-250 Hz) holds at least 20% of its first 45 ms of energy in every variation", () => {
    for (let variation = 0; variation < HIT_VARIATIONS; variation++) {
      const first = renderOf("glass", "glass", 2, variation).subarray(0, Math.round(0.045 * BANK_RATE));
      expect(bandShare(first, BANK_RATE, 150, 250), `variation ${variation}: share of the first 45 ms at 150-250 Hz`).toBeGreaterThanOrEqual(0.2);
    }
  });

  it("when a pane breaks and a car's steel hits steel, both at the break's 16 m/s, then the glass peaks under the steel", () => {
    expect(peakOf(heard(PANE_SHATTER_IMPULSE, "glass", "glass")), "glass on glass").toBeLessThan(peakOf(heard(PANE_SHATTER_IMPULSE, "steel", "steel")) * DB(-4));
    expect(peakOf(heard(PANE_SHATTER_IMPULSE, "steel", "glass")), "steel on glass").toBeLessThan(peakOf(heard(PANE_SHATTER_IMPULSE, "steel", "steel")));
  });

  it("when the bank's three variations of glass on glass are rendered at hit and crash size, then each pair differs in spectrum (centroids at least 3% apart) and in envelope (the band's energy, 2-8 kHz, centred at least 4 ms apart)", () => {
    for (const size of [1, 2] as const) {
      const panes = Array.from({ length: HIT_VARIATIONS }, (_, variation) => renderOf("glass", "glass", size, variation));
      for (let a = 0; a < panes.length; a++) {
        for (let b = a + 1; b < panes.length; b++) {
          const [ca, cb] = [centroidOf(panes[a]!, BANK_RATE), centroidOf(panes[b]!, BANK_RATE)];
          expect(Math.abs(ca - cb) / Math.min(ca, cb), `size ${size}, variations ${a} and ${b}: centroid difference`).toBeGreaterThanOrEqual(0.03);
          expect(Math.abs(energyCentre(panes[a]!) - energyCentre(panes[b]!)), `size ${size}, variations ${a} and ${b}: envelope (s)`).toBeGreaterThanOrEqual(0.004);
        }
      }
    }
  });

  it("when twelve panes break at twelve places, then the sounds heard are not all one: at least four distinct centroids a 2% step apart", () => {
    const centroids = new Set<number>();
    for (let at = 0; at < 12; at++) centroids.add(Math.round(Math.log(centroidOf(heard(PANE_SHATTER_IMPULSE + at * 0.3, "glass", "glass", 3 + at * 1.7), BANK_RATE)) / Math.log(1.02)));
    expect(centroids.size).toBeGreaterThanOrEqual(4);
  });
});
