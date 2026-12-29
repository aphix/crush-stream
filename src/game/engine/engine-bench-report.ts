import { describeDepthProbe, type DepthProbe } from "../present/depth-probe.ts";
import { RENDERER, RENDERER_NAME, type RendererKind } from "../kernel/renderer-kind.ts";
import { FX_TIER_ULTRA } from "../present/constants.ts";
import type { SkyDetail, SkyMode } from "../present/sky-dome.ts";
import { labLine, stripLines, type StripResult } from "./engine-bench-plan.ts";
import { COARSE_LABEL, FINE_LABEL } from "./sim-pace.ts";
import type { HitchTable } from "./bench-hitch.ts";
import { PHASE_NAMES, WORK, WORK_NAMES } from "./sim-phases.ts";
import { NAME, type FrameStats, type PartCard } from "./bench-frames.ts";
import { EXTENDED_QUERY } from "./constants.ts";
import { SCENERY_ARM, type SceneryArm } from "../world/constants.ts";
import type { SwitchHitch } from "./bench-settle.ts";
import { TIME_OF_DAY } from "../match/types.ts";

/** The detail A/B's arms: no cuts at all, then the ladder's rungs for 50 and 30 m (`DETAIL_LEVELS`). */
export const DETAIL_ARMS: readonly { key: string; level: number | null }[] = [{ key: "off", level: null }, { key: "50 m", level: 2 }, { key: "30 m", level: 4 }];

/** The pacer A/B's arms, the keys of `BenchResult.abPace`: the 1/240 s slice pinned, the 1/80 s slice pinned. */
export const PACE_ARM = { fine: "fine", coarse: "coarse" } as const;

/** The sky A/B's arms, the keys of `BenchResult.abSky`: the procedural sky (the default), the painted strip (`full`) and no sky, each a `SkyPin`. */
export const SKY_ARM = { procedural: "procedural", full: "full", off: "off" } as const;

/**
 * The sky a bench runs under, put in force explicitly: on a race the default procedural sky at the default cover, on the Lab `off` (it has no sky); `full` is the painted strip, for the sky A/B.
 * Each holds the Sky setting `full` or `off`, never `auto`: an auto sky follows the FX tier, which `AutoFx` and the A/Bs change, so the sky's cost would move with the arm under test.
 */
export type SkyPin = (typeof SKY_ARM)[keyof typeof SKY_ARM];

/** The two arms of each quality A/B, the keys of `BenchResult.abDraw`/`abScale`/`abShadow`: Auto, and the knob's top value. */
export const QUALITY_ARM = { auto: "auto", max: "max" } as const;
type QualityBlocks = { auto: Block; max: Block };

/** The sound A/B's blocks in order, each its own arm: the two alike say how far the race alone moves a reading. */
export const SOUND_ARMS = [{ key: "off 1", on: false }, { key: "on 1", on: true }, { key: "on 2", on: true }, { key: "off 2", on: false }] as const;
type SoundArm = (typeof SOUND_ARMS)[number]["key"];

/** The sound A/B (`&sound=1`), nothing let through to the speakers: its blocks, the share of each block's wall time the audio clock moved, and why the reading says nothing (null: it holds). */
export interface SoundAb {
  blocks: Record<string, Block>;
  clock: Record<string, number>;
  void: string | null;
}

/** The audio clock ran through a block when it covered this share of it: starting takes a moment, and a page without a tap's leave never starts. */
const CLOCK_RAN = 0.5;

/** Why a sound A/B says nothing, null when it holds: the clock must run in every block with the sound on, and stand in every one with it off. */
export function soundVoid(clock: SoundAb["clock"]): string | null {
  for (const { key, on } of SOUND_ARMS) {
    const ran = clock[key]! >= CLOCK_RAN;
    if (on && !ran) return `the audio clock stood still in "${key}": the browser played nothing`;
    if (!on && ran) return `the audio clock ran on in "${key}": the sound was not off`;
  }
  return null;
}

/** The time-of-day A/B's arms, the keys of `BenchResult.abTime` (`TIME_OF_DAY`'s keys: each a race's whole look, held at the window's FX tier and sky pin). */
type TimeArm = keyof typeof TIME_OF_DAY;

export interface Stat {
  mean: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

/** A stretch of frames under one setting (the A/B arms): what it cost and gave. */
export interface Block {
  frames: number;
  wallS: number;
  fps: number;
  /** Race-clock seconds per wall second, %. */
  simSpeedPct: number;
  /** Wall ms of sim per race-clock second: the cost of a second of the game whatever the step. */
  simMsPerSimS: number;
  /** The spread of the arm's sim ms per sim-second over its scored seconds (coefficient of variation, %): high says the arm never ran steady, read its mean with that in mind. */
  simSpreadPct: number;
  /** The arm's switches that never settled within the cap (their frames were scored all the same). */
  unsettled: number;
  msPerStep: number;
  stepsPerFrame: number;
  cpuMs: number;
  /** Of it, the frame's `audio` part: what moving the voices costs the page's own thread (0 with the sound off; absent on an older card). */
  audioMs?: number;
  drawMs: number;
  /** Mean draw time on the GPU (timer query), null where the device has none. */
  gpuMs: number | null;
  /** Steps cut to the pacer's fine slice for a hit about to land (`World.fineCuts`), per race-clock second. */
  fineCutsPerSimS: number;
  /** Draw calls and triangles of a frame, mean (`renderer.info`: the whole frame, the post chain's passes included). */
  calls: number;
  triangles: number;
}

/** What was switched on while the bench ran. */
export interface BenchSettings {
  fxTier: string;
  fxAuto: boolean;
  /** `describePost` of the tier the window mostly ran. */
  post: string;
  fxDensity: number;
  celLook: number | null;
  /** The print looks and the people's rim light the HUD held on (0-1 strengths); null = off. The procedural sky is not here: the bench's sky pin takes it down for the run. */
  halftone: number | null;
  hatching: number | null;
  rimLight: number | null;
  /** `radius`: how far (texels) the edge's taps spread; absent on an older card. */
  shadows: { enabled: boolean; type: string; map: string; casters: number; radius?: number };
  /** The canvas's pixel ratio. */
  pixelRatio: number;
  /** The scale the scene was drawn at (`PlayerQuality.pixelRatio`): under the canvas's ratio only on WebGPU, where the upscaler rebuilt it. Absent on an older card. */
  sceneScale?: number;
  deviceRatio: number;
  canvas: string;
  antialias: boolean;
  toneMapping: number;
  night: boolean;
  wet: boolean;
  /** The Sky setting and what it drew at the tier the window mostly ran. */
  sky: SkyMode;
  skyDetail: SkyDetail;
  realism: number;
  squash: number;
  buckle: number;
  deformMode: string;
  /** The epicenter activation was on (`epi.on` = 1) for the run: the loop runs every map twice, off then on. */
  epicenter: boolean;
  /** The player's own Sky setting, put back when the run ended: during it `sky` is the one the bench's pin holds, never `auto`. */
  skyPlayer: SkyMode;
  /** The sky the bench pinned (`skyPinOf`): the procedural sky on a race, none on the Lab. Absent on a card from before the procedural default: it pinned `sky`. */
  skyPin?: SkyPin;
  /** The player's quality knobs the run held (the URL's `?draw=`/`?scale=`/`?shadow=`, else Auto: a bench page never reads the browser's saved ones) and which the URL pinned; absent on older cards. */
  quality?: { draw: string; scale: string; shadow: string; pinned: string };
  /** The scenery arm the run loaded its course under (`?scenery=`: `on`, `draw0`, `off`); absent on an older card, which had the service on. */
  scenery?: SceneryArm;
  /** The depth buffer's facts; null under WebGPU, where the probe (a GL read-back of the drawing buffer) does not apply. */
  depth: { bits: number; subpixelBits: number; contextDepth: boolean; fragmentHighFloat: { precision: number; rangeMin: number; rangeMax: number } | null; near: number; far: number; logarithmicDepthBuffer: boolean; probe: DepthProbe } | null;
}

/** The course's dressing as the step loaded it (`placeCourse` under the scenery arm) and the renderer's counts at the run's end. `drawn` is the service's drawn-only list before the effects tier thins it. */
export interface BenchDressing {
  placeMs: number;
  authored: number;
  solid: number;
  drawn: number;
  /** The prefab-by-512 m-cell instanced groups the service adds to the authored ones (`addedDrawGroups`). */
  drawGroups: number;
  geometries: number;
  textures: number;
}

/** `dressing place 24.3 ms solid 7 drawn 673 groups 8 geom 412 tex 96   scenery on|DRAW0|OFF`. */
const dressingLine = (d: BenchDressing, scenery: SceneryArm = SCENERY_ARM.on): string =>
  `dressing place ${d.placeMs.toFixed(1)} ms solid ${d.solid} drawn ${d.drawn} groups ${d.drawGroups} geom ${d.geometries} tex ${d.textures}   scenery ${scenery === SCENERY_ARM.on ? scenery : scenery.toUpperCase()}`;

/** The stretches of a run in order: the grid and warm-up, the sampled window, the A/Bs, then the replay of the run's own crash (`PAGE_PHASES[PHASE_WARM]` ...). Indices only grow (posted cards name them): the quality and time-of-day A/Bs run before the replay but come last. */
export const PAGE_PHASES = ["warm", "window", "ab-pace", "ab-detail", "ab-fx", "ab-sky", "replay", "sweep", "ab-draw", "ab-scale", "ab-shadow", "ab-time", "ab-fx-scale", "ab-sound"] as const;
export const PHASE_WARM = 0;
export const PHASE_WINDOW = 1;
export const PHASE_AB_PACE = 2;
export const PHASE_AB_DETAIL = 3;
export const PHASE_AB_FX = 4;
export const PHASE_AB_SKY = 5;
export const PHASE_REPLAY = 6;
export const PHASE_SWEEP = 7;
export const PHASE_AB_DRAW = 8;
export const PHASE_AB_SHADOW = 10;
export const PHASE_AB_TIME = 11;
/** Every FX tier at render scales 0.5, 1 and 2 (`abFxScale`); `ab-scale` stays the older cards' Auto-vs-2 A/B. */
export const PHASE_AB_FX_SCALE = 12;
export const PHASE_AB_SOUND = 13;

/** Mean and 95th percentile of one reading (ms). */
export interface Pair {
  mean: number;
  p95: number;
}

/**
 * The cosmetic Rapier world's cost over a stretch of frames (`RagdollSystem.stats`): `world.step()` calls, their ms, and the world's size
 * at the end of it. `steps` 0 is a world with nothing to move (no dummy thrown, no prop knocked): its steps cost nothing.
 */
export interface RagdollCost {
  steps: number;
  stepMs: Pair;
  colliders: number;
  bodies: number;
}

/** One FX tier's stretch of the replay: the frames the reel drew at it, and what they cost. */
export interface ReplayTier {
  frames: number;
  wallS: number;
  fps: number;
  /** 1000 / the 99th-percentile frame interval. */
  fpsLow1: number;
  frameMs: Pair;
  cpuMs: Pair;
  simMs: Pair;
  renderMs: Pair;
  /** Mean draw time on the GPU (timer query), null where the device has none. */
  gpuMs: number | null;
  ragdoll: RagdollCost;
}

/**
 * The run's own crash played back as a highlight reel (docs/PERF_BENCH.md): the clip this run recorded of two racers put head-on at the
 * start line, replayed `tierS` wall seconds at each FX tier in turn.
 */
export interface ReplayResult {
  /** Wall seconds measured at each tier (after a settle). */
  tierS: number;
  /** The clip: its size on the wire (bytes, deflated), the cars it carries, the drivers thrown in it, and its recorded length (steps). */
  clip: { bytes: number; cars: number; ejections: number; steps: number };
  tiers: Record<string, ReplayTier>;
}

/**
 * The page's state each second from the run's first frame, as two strings of one hex digit a second: `flags` (bits: shown 1, focused 2, fullscreen 4, the screen
 * wake lock held 8; `f` is all four) and `phases` (the `PAGE_PHASES` index of the stretch the second fell in), so a card says in which seconds of which
 * stretch the screen was not held, the window not focused or the page left fullscreen.
 */
export interface PageSeconds {
  flags: string;
  phases: string;
  /** The sky as drawn each second, a digit of `SKY_DRAWN` (0 none, 1 gradient, 2 half, 3 full, 4 loading, 5 procedural): the bench pins the Sky setting, so a window's seconds all read the pinned one. */
  sky: string;
  /** The epicenter knob each second (0 off, 1 on): the warm-up must end in the state the window runs in, so the last warm second and the first window second read the same digit. */
  epi: string;
}

/** The page's state `atS` seconds into `phase` (`BenchResult.pageEvents`). */
export interface PageEvent {
  phase: (typeof PAGE_PHASES)[number];
  atS: number;
  visible: boolean;
  focused: boolean;
  fullscreen: boolean;
}

/**
 * Where the window's sim time went (docs/PERF_BENCH.md). `msPerSimS`: main-thread ms per sim second in each phase of a step, keyed by
 * `PHASE_NAMES`; `unattributedMsPerSimS`: the card's `simMsPerSimS` less their sum (the pacer's own loop, the pose blend, the probe's clock
 * reads), so the table sums to the headline. `workPerSimS`: counts per sim second, keyed by `COUNTER_NAMES`: the amount of work, free of timer noise.
 */
export interface PhaseCard {
  msPerSimS: Record<string, number>;
  unattributedMsPerSimS: number;
  workPerSimS: Record<string, number>;
  /** The window's cost per unit of work by class of unit (us;  in bench-measure): a live car's slice, a wreck's, a near pair, a ground query. The number arms that do different work compare on. */
  unitUs: Record<string, number>;
  /** The same, for each wall second of the window (`PhaseSeconds`): when the cost rose and with which work. */
  perSecond: PhaseSeconds;
}

/**
 * The window's phases and work counters for each wall second it crossed (a frame that carried the window over two seconds makes one entry that spans both): the entry's wall
 * seconds and the sim seconds it covered, and each phase's ms and each counter's count per sim second of the entry, an array a name (`PHASE_NAMES`, `COUNTER_NAMES`).
 */
export interface PhaseSeconds {
  wallS: number[];
  clockS: number[];
  msPerSimS: Record<string, number[]>;
  workPerSimS: Record<string, number[]>;
}

/** The options a bench loop's run was started with (the chooser: Loop, Epicenter, Whole too, Ultra), carried on every card and submission of the run. */
export interface RunOptions {
  loop: boolean;
  epi: boolean;
  /** Every map also ran whole beside its epicenter arm (extended only); absent on a card from before the toggle, whose extended runs always did. */
  whole?: boolean;
  ultra: boolean;
}

/**
 * The page as the window opened (docs/PERF_BENCH.md): `stepOfPage` the steps this page ran before (0: the page's first, its coldest), `keep` whether the loop starts the next cycle
 * when this one ends (null: not a loop), the JS heap in use and its limit in MiB (Chrome only, else null), and where the ragdoll dummies are simulated: the page's worker (`remote`), the
 * page's own thread (`inline`) or neither yet (`none`).
 */
export interface PageState {
  stepOfPage: number;
  keep: boolean | null;
  heapUsedMB: number | null;
  heapLimitMB: number | null;
  ragdollHost: "remote" | "inline" | "none";
}

/** Long tasks (`PerformanceObserver` "longtask": main-thread tasks of 50 ms or more) over the window: how many, their total and longest ms. */
export interface LongTasks {
  count: number;
  totalMs: number;
  maxMs: number;
}

/** The battery as `navigator.getBattery()` reports it: whether it charges and its level (0-1). */
export interface Battery {
  charging: boolean;
  level: number;
}

export interface BenchResult {
  course: string;
  /** The commit the page was built from ("dev": built without git). */
  build: string;
  /** The renderer that drew the run; absent on a card from before WebGPU, which is WebGL. Under WebGPU `calls` are three's draw calls (the shadow pass is not split out) and the depth probe is not read. */
  renderer?: RendererKind;
  /** Cars in play (racers, traffic, police), and what the police did: stakeouts parked, pursuits begun, the largest pack. */
  cars: number;
  cops: { stakeouts: number; pursuits: number; maxPack: number } | null;
  /** Cars that were wrecks (`crashed`): mean over the window's frames, and at its end. */
  crashed: { mean: number; end: number };
  frames: number;
  wallS: number;
  fps: number;
  /** 1000 / the 99th-percentile frame interval: the rate of the slowest 1 % of frames. */
  fpsLow1: number;
  /** Mean fps of each third of the window (a falling row is the device throttling). */
  fpsThirds: [number, number, number];
  /** Frames drawn in each wall second of the window, and the sim's ms (`SimPacer.run`: physics, AI, breakage) in each. */
  fpsPerSecond: number[];
  simMsPerSecond: number[];
  /** Frame interval (rAF to rAF), ms. */
  frameMs: Stat;
  /** Main-thread time inside the engine's frame, ms (sim + AI + skins + fx + draw submission). */
  cpuMs: Stat;
  /** Of it: the sim steps (`SimPacer.run`: physics, AI, breakage), and the draw (`Cinematics.render`). */
  simMs: Stat;
  renderMs: Stat;
  /** Draw time on the GPU (timer query), null where the device has none. */
  gpuMs: Stat | null;
  /** The WASM skin kernel skinned the cars (false: it failed to load and every car skinned in JS). */
  skinKernel: boolean;
  stepsPerFrame: number;
  msPerStep: number;
  /** Wall ms of sim per race-clock second. */
  simMsPerSimS: number;
  /** The spread of the window's sim ms over its seconds (`simMsPerSecond`; coefficient of variation, %): a window whose seconds swing says the cost is the race's (a pile-up) before it is the build's. */
  simSpreadPct: number;
  /** Steps cut to the pacer's fine slice for a hit about to land (`World.fineCuts`), per race-clock second. */
  fineCutsPerSimS: number;
  /** Frames the pacer stopped early, and the sim seconds it gave up (never stepped). */
  cutFrames: number;
  lostSimS: number;
  /** Share of the sampled frames the pacer ran at its coarse 1/80 s slice (`SimPacer` adaptive), %. */
  coarsePct: number;
  /** Sim seconds per wall second, %: below 100 the game runs slower than real time (the pacer's cuts, or the slow-motion). */
  simSpeedPct: number;
  /** The strip bench's settings and how far up the straight the lead racer got (null: the city bench). */
  strip: StripResult | null;
  /** The Lab bench's throws the window saw (null: a race bench). */
  labThrown: number | null;
  calls: number;
  triangles: number;
  /** Share of the window's frames at each FX tier, % (the auto tier moves). */
  tierPct: Record<string, number>;
  /** Share of the window's frames at each distance-detail rung, % (keyed by the distance beyond which only the body is drawn; the governor moves it). */
  detailPct: Record<string, number>;
  setupMs: { options: number; start: number };
  /**
   * The page's state over the run, from the warm-up to the end of the replay: one entry as each phase begins and one at every change
   * (`atS`: seconds into that entry's phase): shown on screen (not a background tab), the window focused, fullscreen. A hidden or
   * unfocused page is throttled by the browser, so frames in those spans are not the device's speed.
   */
  pageEvents: PageEvent[];
  /** The page's state each second of the run (`PageSeconds`). */
  pageSeconds: PageSeconds;
  /**
   * What ran: `extended` (the A/B blocks and the replay followed the window; null A/Bs and no replay when false: the quick bench), `staged` (the window opened on the staged head-on crash
   * at the start line, `crashAtStart`) and `options`, the loop's chooser options (null: no loop; absent on cards from before the chooser).
   */
  run: { extended: boolean; staged: boolean; options: RunOptions | null };
  /** The page as the window opened. */
  pageState: PageState;
  /** Every frame of the window as the device saw it: percentiles, lows, the `BUCKET_MS` series and the spikes with what the sim was doing in them (`bench-frames.ts`). */
  frameStats: FrameStats;
  /** Where the window's main-thread ms a frame went, by named part (`PART_NAMES`, tiling `cpuMs`: mean and p95), and the work counters' means a frame (`COUNT_NAMES`): `docs/PERF_BENCH.md` "Where the frame's time goes". */
  frameParts: PartCard["frameParts"];
  frameCounts: PartCard["frameCounts"];
  /** Where the window's sim time went, by phase of a step, and the work done (`PhaseCard`). */
  phases: PhaseCard;
  /** Long tasks during the window; null where the browser has no "longtask" entries (not Chrome). */
  longTasks: LongTasks | null;
  /** Every frame of the run over 3x the running median interval (and 25 ms), with its stretch, time, what ran in it and what changed (`HitchTable`). The warm-up's are expected; the arms' scored frames never include a switch's hang. */
  hitches: HitchTable;
  /** The warm-up sweep's hitches (every frame of it is a setting switch, `PAGE_PHASES` "sweep"): kept apart so they are not in `hitches`. */
  sweepHitches: HitchTable;
  /** Each A/B switch's frames after it (`SwitchHitch`): the longest frame and the time to settle, unscored. */
  switches: SwitchHitch[];
  settings: BenchSettings;
  /** The pacer pinned to 1/240 s and to 1/80 s in alternating blocks (same tier), then the FX tier alternated minimal / low / high (and ultra when the page asked: `&ultra=1`). */
  abPace: { fine: Block; coarse: Block } | null;
  abFx: { minimal: Block; low: Block; high: Block; ultra?: Block } | null;
  /** The distance detail pinned: no cuts, then the rungs for 75, 50 and 30 m (the governor off, the FX tier held). */
  abDetail: Record<string, Block> | null;
  /** The sky pinned at the top tier the window ran: the procedural sky (absent on a card from before it was the default), the painted strip, then no sky (null: the Lab, which has no sky). */
  abSky: { procedural?: Block; full: Block; off: Block } | null;
  /** The draw distance and shadows each alternated Auto / its top value at the window's tier, the others at the run's own (absent on an older card). */
  abDraw?: QualityBlocks | null;
  /** Render scale Auto / 2 at the window's tier: an older card's; a newer one has `abFxScale`. */
  abScale?: QualityBlocks | null;
  /** Every FX tier at render scales 0.5, 1 and 2 (keys `<tier>@<scale>`, never Auto), one block each, the other knobs at the run's own (absent on an older card). */
  abFxScale?: Record<string, Block> | null;
  abShadow?: QualityBlocks | null;
  /** The race's time of day pinned (day, sunset, night) at the window's tier, run after the shadows A/B (null: the Lab, which has no race; absent on an older card). */
  abTime?: Record<TimeArm, Block> | null;
  /** What the game's sound costs a frame (null: the page did not ask with `&sound=1`; absent on an older card). */
  abSound?: SoundAb | null;
  /** The cosmetic Rapier world (the thrown drivers' and knocked props'): `world.step()` over the sampled window, and the world's size. */
  ragdoll: RagdollCost;
  /** What dressing the course cost and the scene holds: null on the Lab and on a card from before it. */
  dressing?: BenchDressing | null;
  /** The run's own crash replayed as a highlight at each FX tier (null: no clip, `replayWhy` says why). */
  replay: ReplayResult | null;
  replayWhy: string | null;
  device: {
    browser: string;
    userAgent: string;
    gpu: string;
    /** The browser reports a generic GPU ("… or similar"): the name is not the machine's. */
    gpuMasked: boolean;
    cores: number;
    memoryGB: number | null;
    screen: string;
    dpr: number;
    canvas: string;
    /** The smallest step `performance.now()` took in a 25 ms spin, ms (browsers round it to 0.1, 1 or 16.7 ms). */
    timerStepMs: number;
    /** The battery when the run began and when its card was made; null where the browser has no `getBattery` (Chrome has it, Firefox and Safari do not). */
    battery: { start: Battery; end: Battery } | null;
  };
}

/** Mean and percentiles of the first `n` values (order-free). */
export function stat(values: ArrayLike<number>, n = values.length): Stat {
  const s = Float64Array.from({ length: n }, (_, i) => values[i]!).sort();
  let sum = 0;
  for (const v of s) sum += v;
  const at = (p: number): number => s[Math.min(n - 1, Math.floor(p * n))] ?? 0;
  return { mean: n ? sum / n : 0, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: n ? s[n - 1]! : 0 };
}

const BROWSERS: [string, RegExp][] = [
  ["Edge", /Edg\/([\d.]+)/],
  ["Opera", /OPR\/([\d.]+)/],
  ["Samsung Internet", /SamsungBrowser\/([\d.]+)/],
  ["Firefox", /(?:Firefox|FxiOS)\/([\d.]+)/],
  ["Chrome", /(?:Chrome|CriOS)\/([\d.]+)/],
  ["Safari", /Version\/([\d.]+).*Safari/],
];

/** The browser and its major version from a user agent string. */
export function browserName(ua: string): string {
  for (const [name, re] of BROWSERS) {
    const m = re.exec(ua);
    if (m) return `${name} ${m[1]!.split(".")[0]}`;
  }
  return "unknown browser";
}

/**
 * Per full wall second of the frame intervals (ms): the frames drawn, and the ms of `work` (one value per frame,
 * e.g. the sim's time) spent in it; both scaled to an exact 1000 ms. A partial last second is dropped.
 */
export function perSecond(intervals: ArrayLike<number>, work: ArrayLike<number>, n = intervals.length): { fps: number[]; workMs: number[] } {
  const fps: number[] = [];
  const workMs: number[] = [];
  let acc = 0;
  let busy = 0;
  let count = 0;
  let k = 0;
  for (let i = 0; i < n; i++) {
    acc += intervals[i]!;
    busy += work[i]!;
    count++;
    if (acc >= 1000) {
      fps[k] = Math.round((count * 1000) / acc);
      workMs[k++] = Math.round((busy * 1000) / acc);
      acc = busy = count = 0;
    }
  }
  return { fps, workMs };
}

const f1 = (v: number): string => v.toFixed(1);
/** A look's strength on the card: `off` when it is not held on. */
const strengthOf = (v: number | null): string => (v === null ? "off" : f1(v));
/** Whether the upscaler rebuilt the canvas from a smaller scene. */
const upscaledIn = (s: BenchSettings): boolean => s.sceneScale !== undefined && s.sceneScale < s.pixelRatio;
/** What smooths the scene's edges: MSAA, the upscaler (whose scene has none), or nothing. */
const edgesOf = (s: BenchSettings): string => (s.antialias ? "MSAA" : upscaledIn(s) ? "no MSAA (the upscaler smooths edges)" : "no MSAA");
const row = (label: string, s: Stat): string => `${label.padEnd(10)}p50 ${f1(s.p50)}  p95 ${f1(s.p95)}  p99 ${f1(s.p99)}  max ${f1(s.max)} ms`;
/** The GPU timer spans the draw, so a wait inside it (the display's back buffer, another process) counts: a p95 within 15 % of a frame's length is that wait, and p50 is the work. */
const waited = (gpu: Stat, frame: Stat): boolean => gpu.p95 >= 0.85 * frame.p50 && gpu.p95 <= 1.15 * frame.p50;
const gpuOf = (b: Block): string => (b.gpuMs === null ? "gpu n/a" : `gpu ${f1(b.gpuMs)}`);
const arm = (label: string, b: Block): string => `${label} ${f1(b.fps)} fps, sim ${Math.round(b.simSpeedPct)} %, ${Math.round(b.simMsPerSimS)} ms/sim-s ±${Math.round(b.simSpreadPct)} %${b.unsettled ? ` (${b.unsettled} switches never settled!)` : ""}, cpu ${f1(b.cpuMs)}, draw ${f1(b.drawMs)}, ${gpuOf(b)}, ${Math.round(b.calls)} calls`;
/** Each sky arm on the card, the first under the title; a card from before the procedural default has no procedural arm. */
function skyArmLines(ab: NonNullable<BenchResult["abSky"]>): string[] {
  const lines: string[] = [];
  for (const key of Object.values(SKY_ARM)) {
    const block = ab[key];
    if (block) lines.push(`${lines.length ? "                " : "A/B sky pinned: "}${arm(key, block)}`);
  }
  return lines;
}
/** Each quality A/B's two arms on the card, the first under the title; `top` labels the knob's top arm. */
function qualityArmLines(title: string, ab: QualityBlocks, top: string = QUALITY_ARM.max): string[] {
  return [`${title}${arm(QUALITY_ARM.auto, ab.auto)}`, `${" ".repeat(title.length)}${arm(top, ab.max)}`];
}
/** Each time-of-day arm on the card, the first under the title. */
function timeArmLines(ab: Record<TimeArm, Block>): string[] {
  const title = "A/B time of day pinned: ";
  return Object.keys(TIME_OF_DAY).map((key, i) => `${i ? " ".repeat(title.length) : title}${arm(key, ab[key as TimeArm])}`);
}
/** One reading of the sound A/B: how much more it is with the sound on, and how far the two like blocks lie apart. */
function soundCost(blocks: SoundAb["blocks"], reading: (b: Block) => number): string {
  const of = (key: SoundArm): number => reading(blocks[key]!);
  const cost = (of("on 1") + of("on 2") - of("off 1") - of("off 2")) / 2;
  const spread = Math.max(Math.abs(of("on 1") - of("on 2")), Math.abs(of("off 1") - of("off 2")));
  return `${cost >= 0 ? "+" : ""}${cost.toFixed(2)} ms (like blocks ${spread.toFixed(2)} apart: ${Math.abs(cost) > spread ? "OUTSIDE" : "within"} the spread)`;
}

/** The sound A/B on the card: each block's frame, cpu and audio part with the audio clock's share, then what the sound costs, or why the reading is void. */
function soundLines(ab: SoundAb): string[] {
  const title = "A/B sound, shut before the speakers: ";
  const frameMs = (b: Block): number => (1000 * b.wallS) / Math.max(1, b.frames);
  const rows = SOUND_ARMS.map(({ key }, i) => {
    const b = ab.blocks[key]!;
    return `${i ? " ".repeat(title.length) : title}${key.padEnd(5)}  ${frameMs(b).toFixed(2)} ms a frame, cpu ${b.cpuMs.toFixed(2)}, audio part ${b.audioMs!.toFixed(3)}, audio clock ran ${Math.round(100 * ab.clock[key]!)} % of it`;
  });
  return [...rows, ab.void === null ? `sound costs a frame ${soundCost(ab.blocks, frameMs)}, cpu ${soundCost(ab.blocks, (b) => b.cpuMs)}` : `SOUND READING VOID: ${ab.void}`];
}

const pair = (p: Pair): string => `${f1(p.mean)}/${f1(p.p95)}`;
const ragdollLine = (g: RagdollCost): string => `ragdoll world: ${g.steps} steps, step ${g.stepMs.mean.toFixed(2)} ms mean / ${g.stepMs.p95.toFixed(2)} p95, ${g.colliders} colliders, ${g.bodies} bodies`;
/** The replay's lines: the clip and a row per FX tier (mean/p95 ms), or why there is none. */
const replayLines = (r: ReplayResult | null, why: string | null): string[] =>
  r === null
    ? [`replay: none (${why ?? "no reason given"})`]
    : [
        `replay of this run's crash: ${r.clip.cars} cars, ${r.clip.ejections} thrown, ${Math.round(r.clip.bytes / 1024)} KB clip, ${r.tierS} s per tier (mean/p95 ms)`,
        ...Object.entries(r.tiers).map(
          ([tier, t]) => `  ${tier.padEnd(8)}${f1(t.fps)} fps, 1% low ${f1(t.fpsLow1)}, frame ${pair(t.frameMs)}, cpu ${pair(t.cpuMs)}, sim ${pair(t.simMs)}, draw ${pair(t.renderMs)}, ${t.gpuMs === null ? "gpu n/a" : `gpu ${f1(t.gpuMs)}`}, ragdoll step ${t.ragdoll.stepMs.mean.toFixed(2)}/${t.ragdoll.stepMs.p95.toFixed(2)} (${t.ragdoll.steps} steps)`,
        ),
      ];

/**
 * The window's page changes after its first entry (`pageEvents`). The one 1.1 s sim frame in 192 cards (2278f1c dam-spine, simMs.max 1156; the next
 * is 212) sat in the window whose page was unfocused at 18.5 s and hidden at 19.0 s; the other 17 cards whose page changed in the window stayed under
 * 131 ms of sim, so a phone holding a page it leaves is the likely cause, not proven. No line when the page stayed shown and focused.
 */
const leftPage = (events: readonly PageEvent[]): string[] => {
  const changes = events.filter((e) => e.phase === PAGE_PHASES[PHASE_WINDOW] && e.atS > 0).map((e) => `${e.visible ? (e.focused ? "back" : "unfocused") : "hidden"} ${f1(e.atS)} s`);
  return changes.length ? [`PAGE LEFT during the window: ${changes.join(", ")}. Read max and p99 with that in mind: a phone holds a page it is leaving`] : [];
};

/** The names of `SKY_DRAWN`'s digits, as the series writes them. */
const SKY_DRAWN_NAMES = ["none", "gradient", "half", "full", "loading", "procedural"] as const;

/** What the sky was drawn as in the window's seconds (`pageSeconds`): each state with its seconds, most first, `6 of 40 s` style: a pinned sky reads one state for every second. */
const windowSky = (series: PageSeconds): string => {
  const counts = new Map<string, number>();
  let total = 0;
  for (let i = 0; i < series.phases.length; i++) {
    if (series.phases[i] !== PHASE_WINDOW.toString(16)) continue;
    const name = SKY_DRAWN_NAMES[Number.parseInt(series.sky[i] ?? "0", 16)] ?? "?";
    counts.set(name, (counts.get(name) ?? 0) + 1);
    total++;
  }
  return total === 0 ? "no window seconds" : [...counts].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} ${n} of ${total} window s`).join(", ");
};

/** The window's phase table (ms per sim second) and work counts on one line: the sum names how much of the headline the phases account for. */
const phaseLine = (p: PhaseCard, simMsPerSimS: number, spread: number): string => {
  const phases = Object.entries(p.msPerSimS);
  const sum = phases.reduce((total, [, ms]) => total + ms, 0) + p.unattributedMsPerSimS;
  const work = Object.entries(p.workPerSimS).map(([name, n]) => `${name} ${Math.round(n)}`).join(", ");
  return `  sim phases, ms per sim-second: ${phases.map(([name, ms]) => `${name} ${f1(ms)}`).join(", ")}, unattributed ${f1(p.unattributedMsPerSimS)}  (sum ${f1(sum)} of ${f1(simMsPerSimS)}, ${f1(spread)} % spread over its seconds);  work per sim-second: ${work}`;
};

/** What the window's frame-time spikes coincide with, on one line: how many, and what the sim was doing in them against the other frames. */
const spikeLine = (f: FrameStats): string => {
  const { spikes } = f;
  const head = `frame spikes (over ${spikes.factor}x the window median ${f1(f.medianMs)} ms, at least ${spikes.minMs} ms): ${spikes.count} of ${f.n} frames, p99 ${f1(f.p99Ms)} p99.9 ${f1(f.p999Ms)} max ${f1(f.maxMs)} ms`;
  if (spikes.count === 0) return `${head}, none`;
  const a = spikes.activity;
  const say = (name: string): string => {
    const k = a.cols.indexOf(name);
    return `${name} ${f1(a.inSpikes[k]!)} vs ${f1(a.otherwise[k]!)} (r ${a.correlation[k]!.toFixed(2)})`;
  };
  const top = PHASE_NAMES.reduce((best, _, p) => (spikes.dominantPhase[p]! > spikes.dominantPhase[best]! ? p : best), 0);
  return `${head}; in a spike against elsewhere: ${[NAME.crashed, WORK_NAMES[WORK.wreckCarSlices], WORK_NAMES[WORK.pairContacts], WORK_NAMES[WORK.freezes], NAME.ragdoll].map(say).join(", ")}; the ${PHASE_NAMES[top]} phase is the largest in ${spikes.dominantPhase[top]} of them`;
};

/** The switch hitches on one line, grouped by A/B: `arm longest frame ms / s to settle`, `!` where the arm never settled within the cap. */
const switchLine = (switches: readonly SwitchHitch[]): string => {
  const stretches = [...new Set(switches.map((s) => s.stretch))];
  const groups = stretches.map((stretch) => `${stretch}: ${switches.filter((s) => s.stretch === stretch).map((s) => `${s.arm} ${Math.round(s.longestMs)}/${f1(s.settleS)}${s.settled ? "" : "!"}`).join(", ")}`);
  return `switch hitches (longest frame ms / s to settle, scored after it, ! never settled): ${groups.join("; ")}`;
};

/** How many of the worst hitches the card's line names. */
const HITCH_LINE_ROWS = 4;
/** The hitch log on one line: how many frames ran over, and the worst few with their stretch, time, ms and what changed in them. */
const hitchLine = (h: HitchTable): string => {
  const worst = [...h.rows].sort((a, b) => b.ms - a.ms).slice(0, HITCH_LINE_ROWS);
  const rows = worst.map((r) => `${PAGE_PHASES[r.phase]} ${f1(r.atS)} s ${Math.round(r.ms)} ms (cpu ${Math.round(r.cpuMs)}, draw ${Math.round(r.drawMs)}; ${r.causes.length ? r.causes.join("+") : "no visible cause"})`);
  return `hitches: ${h.count} of ${h.frames} frames over ${h.factor}x the median (and ${h.minMs} ms), ${Math.round(h.excessMs)} ms over in all${rows.length ? `; worst: ${rows.join(", ")}` : ""}`;
};

/** The counters that say why a part is what it is, in the card's one parts line: the rest of `frameCounts` is on the wire card and in `fetch-submissions --phases`. */
const LINE_COUNTS = ["skinnedCars", "wearUploads", "callsShadow", "callsMain"] as const;

/** The window's named parts of a frame (ms, mean/p95) with their sum against the cpu mean (the parts tile it, so a gap names a part that is not timed), then a few counters a frame: one line, so the card keeps its phone height. */
const partsLine = (parts: BenchResult["frameParts"], counts: BenchResult["frameCounts"], cpuMean: number): string => {
  const entries = Object.entries(parts);
  const sum = entries.reduce((total, [, p]) => total + p.mean, 0);
  const tail = LINE_COUNTS.map((name) => `${name} ${counts[name]! >= 100 ? Math.round(counts[name]!) : counts[name]!.toFixed(2)}`).join(", ");
  return `frame parts, ms per frame mean/p95: ${entries.map(([name, p]) => `${name} ${pair(p)}`).join(", ")}  (sum ${f1(sum)} of cpu ${f1(cpuMean)});  per frame: ${tail}`;
};

/** What the device was doing besides the game: long tasks over the window, the battery before and after. */
const deviceStateText = (longTasks: LongTasks | null, battery: BenchResult["device"]["battery"]): string => {
  const level = (b: Battery): string => `${Math.round(100 * b.level)} %${b.charging ? " charging" : " on battery"}`;
  const tasks = longTasks === null ? "long tasks: not reported" : `long tasks in the window: ${longTasks.count}, ${f1(longTasks.totalMs)} ms in all, longest ${f1(longTasks.maxMs)} ms`;
  return `${tasks}   ${battery === null ? "battery: not reported" : `battery: ${level(battery.start)} at the start, ${level(battery.end)} at the end`}`;
};

/** The results card's text, top line first: the numbers the owner reads off a screenshot. */
export function describeBench(r: BenchResult): string[] {
  const d = r.device;
  const s = r.settings;
  const { abPace, abFx, abDetail } = r;
  const tiers = Object.entries(r.tierPct).sort((a, b) => b[1] - a[1]).map(([t, p]) => `${t} ${Math.round(p)} %`).join(", ");
  return [
    `CRUSH BENCH  ${r.course}  ${r.cars} cars  epicenter ${s.epicenter ? "ON" : "off"}  ${r.run.extended ? EXTENDED_QUERY : "quick"}${r.run.staged ? ", staged crash" : ""}  ${f1(r.wallS)} s  ${r.frames} frames  (${d.browser})  [${RENDERER_NAME[r.renderer ?? RENDERER.webgl]}]  build ${r.build}`,
    ...(r.run.options ? [`run options: Loop ${r.run.options.loop ? "on" : "off"}, Epicenter ${r.run.options.epi ? "on" : "off"}${r.run.options.whole === undefined ? "" : `, Whole too ${r.run.options.whole ? "on" : "off"}`}, Ultra ${r.run.options.ultra ? "on" : "off"}`] : []),
    ...(r.strip ? stripLines(r.strip) : []),
    ...(r.labThrown !== null ? [labLine(r.labThrown)] : []),
    `${f1(r.fps)} FPS   1% low ${f1(r.frameStats.fpsLow1)}   0.1% low ${f1(r.frameStats.fpsLow01)}   by thirds ${r.fpsThirds.map(f1).join(" / ")}`,
    `fps each second: ${r.fpsPerSecond.join(" ")}`,
    `sim ms each second: ${r.simMsPerSecond.join(" ")}`,
    `SIM SPEED ${Math.round(r.simSpeedPct)} %   pacer cut ${r.cutFrames} of ${r.frames} frames, gave up ${f1(r.lostSimS)} sim-s   ${COARSE_LABEL} steps in ${Math.round(r.coarsePct)} % of frames   wrecks: mean ${f1(r.crashed.mean)}, end ${r.crashed.end}`,
    ...leftPage(r.pageEvents),
    row("frame", r.frameMs),
    row("CPU", r.cpuMs),
    row("  sim", r.simMs) + `   ${f1(r.stepsPerFrame)} steps/frame, ${r.msPerStep.toFixed(2)} ms/step, ${Math.round(r.simMsPerSimS)} ms per sim-second, ${f1(r.fineCutsPerSimS)} fine-slice cuts/sim-s`,
    phaseLine(r.phases, r.simMsPerSimS, r.simSpreadPct),
    `${hitchLine(r.hitches)}   ${switchLine(r.switches)}   warm-up sweep: ${r.sweepHitches.count} hitched of ${r.sweepHitches.frames} frames, ${Math.round(r.sweepHitches.excessMs)} ms over`,
    spikeLine(r.frameStats),
    `${row("  draw", r.renderMs)}   ${partsLine(r.frameParts, r.frameCounts, r.cpuMs.mean)}`,
    r.gpuMs ? row("GPU", r.gpuMs) + (waited(r.gpuMs, r.frameMs) ? "   p95 is one frame long: a wait on the display, p50 is the work" : "") : "GPU       no timer query on this device",
    ragdollLine(r.ragdoll),
    `draw ${r.calls} calls  ${Math.round(r.triangles / 1000)}k tris   cops: ${r.cops ? `${r.cops.stakeouts} stakeouts, ${r.cops.pursuits} pursuits, pack of ${r.cops.maxPack}` : "none"}`,
    ...(r.dressing ? [dressingLine(r.dressing, s.scenery)] : []),
    `fx tier: ${tiers}${s.fxAuto ? " (auto)" : ""}   post chain at the top tier: ${s.post}`,
    `detail: only the body drawn beyond ${Object.entries(r.detailPct).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} for ${Math.round(v)} %`).join(", ")} of the window`,
    `shadows ${s.shadows.enabled ? `${s.shadows.type} ${s.shadows.map}, ${s.shadows.casters} casters${s.shadows.radius === undefined ? "" : `, edge ${f1(s.shadows.radius)} texels`}` : "off"}   pixel ratio ${s.pixelRatio} of device ${s.deviceRatio}, canvas ${s.canvas}, ${edgesOf(s)}   fx density ${f1(s.fxDensity)}, cel ${s.celLook === null ? "auto" : f1(s.celLook)}, dots ${strengthOf(s.halftone)}, hatch ${strengthOf(s.hatching)}, rim ${strengthOf(s.rimLight)}   night ${s.night ? "on" : "off"}, wet ${s.wet ? "on" : "off"}, realism ${f1(s.realism)}, squash ${f1(s.squash)}, buckle ${f1(s.buckle)}, deform ${s.deformMode}, sky ${s.skyPin ?? s.sky} pinned by the bench (your setting ${s.skyPlayer}, put back after; ${s.skyDetail} on every tier), drawn ${windowSky(r.pageSeconds)}`,
    ...(s.quality ? [`quality: draw ${s.quality.draw}, scale ${s.quality.scale}${s.sceneScale === undefined ? "" : ` (scene drawn at ${s.sceneScale}${upscaledIn(s) ? `, upscaled to the canvas's ${s.pixelRatio}` : ""})`}, shadows ${s.quality.shadow}${s.quality.pinned ? ` (the URL pinned ${s.quality.pinned})` : ""}`] : []),
    s.depth === null
      ? "depth: not read under WebGPU (the depth probe is WebGL-only)"
      : `depth: ${s.depth.bits} bits (drawing buffer${s.depth.contextDepth ? "" : ", none requested"}), subpixel ${s.depth.subpixelBits} bits, fragment highp ${s.depth.fragmentHighFloat ? `${s.depth.fragmentHighFloat.precision} bits, range 2^${s.depth.fragmentHighFloat.rangeMin}..2^${s.depth.fragmentHighFloat.rangeMax}` : "not supported"}, camera near ${s.depth.near} far ${s.depth.far}, log depth ${s.depth.logarithmicDepthBuffer ? "on" : "off"}, ${describeDepthProbe(s.depth.probe)}`,
    ...(abPace && abFx && abDetail
      ? [
      `A/B pacer pinned: ${arm(FINE_LABEL, abPace.fine)}, ${f1(abPace.fine.fineCutsPerSimS)} fine-slice cuts/sim-s`,
      `                  ${arm(COARSE_LABEL, abPace.coarse)}, ${f1(abPace.coarse.fineCutsPerSimS)} fine-slice cuts/sim-s`,
      `A/B fx pinned: ${arm("minimal", abFx.minimal)}`,
      `               ${arm("low", abFx.low)}`,
      `               ${arm("high", abFx.high)}`,
      ...(abFx.ultra ? [`               ${arm(FX_TIER_ULTRA, abFx.ultra)}`] : []),
      ...DETAIL_ARMS.map((a, i) => `${i ? "                   " : "A/B detail pinned: "}${arm(a.key === "off" ? "no cuts" : `body beyond ${a.key}`, abDetail[a.key]!)}`),
      ...(r.abSky ? skyArmLines(r.abSky) : []),
      ...(r.abDraw ? qualityArmLines("A/B draw distance pinned: ", r.abDraw) : []),
      ...(r.abScale ? qualityArmLines("A/B render scale pinned: ", r.abScale, "2") : []),
      ...(r.abFxScale ? Object.entries(r.abFxScale).map(([key, block], i) => `${i ? "                       " : "A/B fx × scale pinned: "}${arm(key.replace("@", " at "), block)}`) : []),
      ...(r.abShadow ? qualityArmLines("A/B shadows pinned: ", r.abShadow) : []),
      ...(r.abTime ? timeArmLines(r.abTime) : []),
        ]
      : [`quick bench: the window alone (no A/B blocks, no replay: the extended bench has them)`]),
    ...(r.abSound ? soundLines(r.abSound) : []),
    ...(r.run.extended ? replayLines(r.replay, r.replayWhy) : []),
    `${d.gpu}${d.gpuMasked ? "   [masked by the browser: not the real GPU]" : ""}   load: options ${f1(r.setupMs.options)} ms, start ${f1(r.setupMs.start)} ms`,
    `${d.cores} cores${d.memoryGB ? `, ${d.memoryGB} GB` : ""}  screen ${d.screen} @${d.dpr}  canvas ${d.canvas}  timer step ${f1(d.timerStepMs)} ms   ${deviceStateText(r.longTasks, d.battery)}`,
  ];
}
