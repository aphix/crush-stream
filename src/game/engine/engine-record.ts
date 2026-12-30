import { hypot3 } from "../kernel/physics-core.js";
import { epicenterOn, epicenterValues } from "../deform/epicenter.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import type { CarCore } from "../vehicle/car-core.ts";
import { activeGround } from "../world/ground.ts";
import { FLIGHT } from "../vehicle/car-flight.ts";
import { LOOSE_BODIES, LOOSE_STATE_MAX, PART_STATE } from "../vehicle/part-state.ts";
import { CLASSES, carClass, HANDLING } from "../vehicle/vehicle-classes.ts";
import type { Ejection } from "../vehicle/ejection.ts";
import type { FigureStrike } from "../scenes/figure-strike.ts";
import type { WeatherChoice } from "../world/openworld/weather.ts";
import { SQUAD_SHOT, SQUAD_TARGET, squadStateLength, type LawnGuard, type SquadEvent } from "../scenes/lawn-guard.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { CAGES } from "../kernel/rig-spec.ts";
import { courseKeyBytes, readCourseKey, writeCourseKey } from "../net/course-key.ts";
import type { PostField } from "../world/posts.ts";
import type { ContactHit } from "../scenes/engine-props.ts";
import {
  clipScore,
  HighlightLedger,
  impactEnergy,
  INPUT_BYTES,
  MAX_KNOCKS,
  MEMORY,
  PRE_ROLL,
  REHIT_S,
  countsAsImpact,
  TOP,
  type CrashCluster,
  type ClipEjection,
  type ClipHit,
  type ClipKnock,
  type ClipPartStir,
  type ClipPartHit,
  MAX_POKES,
  type ClipPoke,
  MAX_SLICKS,
  type ClipSlick,
  type ClipStrike,
  type ClipStir,
  type HighlightClip,
  type ReelCar,
  MAX_PART_STIRS,
  MAX_PART_HITS,
  MAX_HITS,
  MAX_STRIKES,
  MAX_SQUAD_EVENTS,
  CLIP_NO_CAR,
  CLIP_OUT_CAR,
  type ClipSquad,
  type ClipSquadEvent,
  MAX_VIP_EVENTS,
  type ClipVip,
} from "../match/highlights.ts";
import { THROW_HOLD_SIM } from "../match/phase.ts";
import { ensureFrames, makeSnapshot, readSnapshot, Reader, snapshotMaxBytes, writeSnapshot, Writer, type NetLayout, type Snapshot } from "../net/codec.ts";
import { carLayout, carriesWreck, readCarPose } from "../net/car-pose.ts";

/**
 * Ring depth in steps. A race steps at 240–300 Hz (`physicsSlice` caps a step at 7 cm of travel, and a frame's
 * remainder is one more step), so this is ≥ 17 s: a clip is at most PRE_ROLL + MAX_SPAN + POST_ROLL = 12 s plus
 * up to one keyframe interval back to its keyframe.
 */
const RING = 5120;
/**
 * Keyframe interval (s). A clip starts at the last keyframe at or before its pre-roll, so this is also the most a clip runs
 * longer than `PRE_ROLL`, and the grain at which a ring keyframe can be a clip's start. The replay is the sim that recorded
 * it (pedals are on the 8-bit grid in the sim itself), so no keyframe corrects it after the first: only the one a clip
 * starts at, and the steps a car was put on a spot in.
 */
const KEY_EVERY = 1;
/** Keyframes kept: the ring's span and then some. */
const KEY_SLOTS = 40;
/** Ejections remembered for the clips (a race has a handful; the oldest drop out of a pathological one). */
const MAX_EJECTED = 64;
/** Figures run down remembered for the clips (a pathological run drops the oldest). */
const MAX_STRUCK = 64;
/** Impacts remembered for a cut (a pile-up's; the oldest drops out). */
const MAX_IMPACTS = 128;
/** Numbers one more panel in a car's cage adds to its refit history (a police car's light bar over the civilian cars' hood, boot, two skinned panes and two bumpers: `CarCage.stateSize`), left in the keyframe's solver scratch. */
const CAGE_PANEL_SLACK = 8;
/** Most slices one clip part stir runs (its length is a u16: a clip of 8192 steps of 8 slices holds a run longer than that). */
const MAX_RUN_SLICES = 0xffff;

/**
 * A clip also takes cars within this many metres of its hit (`bystanders`): a car left out of a clip is hidden for the whole
 * replay, and a camera sees across the whole course. Past any course's far side, short of where the cars put away stand
 * (4 km out: `RaceField.putAway`).
 */
const BYSTANDER_R = 2000;
/**
 * The size (estimated bytes, `bystanders`) a clip may grow to by bystanders: its share of a reel
 * of `TOP` clips filled to 4 MiB (a decoder inflates `INFLATE_MAX`: the rest is for pile-ups, whose own cars may take more), less a seventh for what the estimate leaves out (the net state of the dents, later keyframes, stirs). A clip that a pile-up already fills takes none.
 */
const CLIP_SHARE = (((4 << 20) / TOP) * 6) / 7;

/**
 * What the course (the race's walls and props) remembers between steps, which a keyframe carries so a replay starts
 * from it rather than from a scene that forgot: per car its `MEMORY` doubles (the road projection hint), and per placed
 * prop whether a car has knocked it off its spot.
 */
interface CourseMemory {
  /** Car `i`'s `MEMORY` doubles into `out`. */
  recall(i: number, out: Float64Array): void;
  /** One flag per placed prop: 1 knocked off its spot (the live array, not a copy). */
  knocks(): Uint8Array;
  /** The course's posts, whose leans a keyframe holds; null where it has none. */
  posts?(): PostField | null;
}
/** A car on no road segment, as a placement leaves one (and what a recorder with no course writes). */
const NO_MEMORY = [-1];

/** Whether a keyframe carries `car`'s solver state: a crash, a part torn off, or a dent under the crash's depth (`SPRING_YIELD`), on a car neither falling nor vaporized. Scratches alone are not solver state. */
function keyframeSolver(car: DeformableCar): boolean {
  return (car.crashed || car.hasLoosePart() || car.deform.loadCrushed()) && !car.falling && !car.vaporized;
}

/** An impact as the recorder met it, its cars race slots (`b` -1: a wall or a prop), `t` on the recorder's clock. */
type Impact = { t: number; a: number; b: number; x: number; y: number; z: number };

/** What a clip is about: the part of it no ring holds. Cars are race slots, times the recorder's clock. */
type Scope = Pick<HighlightClip, "score" | "impacts" | "kills" | "ejects" | "hit" | "deform" | "x" | "z"> & {
  /** Its strongest closing speed and its main car's own (m/s). */
  peak: number;
  hitMps: number;
  hits: readonly Impact[];
  first: number;
  last: number;
  focus: number;
  a: number;
  b: number;
  owns(car: number, at: number): boolean;
};

/** A spell of slices in which a loose body was stirred (`CrashRecorder.bodyStirs`): the step and slice it began in, its car (race slot) and body, the race's slice count at its start, its length in slices, and the step it was last stirred in. */
interface BodyStir {
  step: number;
  car: number;
  body: number;
  slice: number;
  from: number;
  length: number;
  last: number;
}

/**
 * Race highlight recorder (docs/HIGHLIGHTS.md), host or offline only. Per fixed step every car's drive output
 * goes into a typed-array ring (`INPUT_BYTES`), with the step's dt, and every car's pose is read into a scratch
 * snapshot. Every `KEY_EVERY` s that snapshot, with each wreck's deform and parts (the netplay wreck section), is
 * encoded into a keyframe ring (`writeSnapshot`), then per car its drift state, its flight block and, for a wreck,
 * its solver state (`simState`); a step a car was put on a spot in takes one too. Impacts feed the ledger; when a
 * cluster's post-roll is over and it ranks, its slice is copied out of the rings into a clip (the only allocation,
 * a few times a race). Steady state allocates nothing.
 */
export class CrashRecorder {
  /** Recording (a race is running on this browser's sim). */
  on = false;
  readonly ledger = new HighlightLedger<HighlightClip>();
  private time = 0;
  /** The recorder's clock (s, from 0 at the race's start): what the open clusters' `first` / `last` are on. */
  get now(): number {
    return this.time;
  }
  private step = 0;
  private nextKey = 0;
  private keyCount = 0;
  private trackId = "";
  private realism = 0;
  private bleed = false;
  private look = 0;
  private names: (i: number) => string = (i) => `Car ${i}`;
  /** Cars below this index are racers; the rest are traffic and police, which score only against a racer. */
  private racers = 0;
  private cars: readonly DeformableCar[] = [];
  private layout: NetLayout | null = null;
  private readonly h = new Float32Array(RING);
  /** Recorder clock at each step's start. */
  private readonly at = new Float64Array(RING);
  private readonly inputs = new Uint8Array(RING * MAX_CARS * INPUT_BYTES);
  /** Per ring step: the world's schedule for it (`World.shape`). */
  private readonly shapes = new Uint32Array(RING);
  /** Per ring step: the cars the world ran as lone cars in it (`World.loners`, bit i: race slot i). */
  private readonly lones = new Uint32Array(RING);
  /** Every car at the start of the current step (wreck sections only on a keyframe step). */
  private readonly pre: Snapshot = makeSnapshot();
  /** Scratch for one car's flight block (and its bytes) and one wreck's solver state (sized at the first race: `simState`). */
  private readonly fly = new Float64Array(FLIGHT);
  private readonly flyBytes = new Uint8Array(this.fly.buffer);
  private sim = new Float64Array(0);
  private simBytes = new Uint8Array(0);
  /** `simBytes` as far as a car of each solver size reads (by its numbers). */
  private simViews: Uint8Array[] = [];
  private readonly part = new Float64Array(PART_STATE);
  private readonly partBytes = new Uint8Array(this.part.buffer);
  /** Scratch for one car's loose block (`CarParts.looseState`), and its bytes as far as a block of each length reads. */
  private readonly loose = new Float64Array(LOOSE_STATE_MAX);
  private readonly looseViews: Uint8Array[] = [];
  /** The course's memory (null: a race on a flat field), and the bytes of knock flags one keyframe holds for its props. */
  private readonly course: CourseMemory | null;
  private props = 0;
  /** Scratch for one car's course memory (and its bytes). */
  private readonly mem = new Float64Array(MEMORY);
  private readonly memBytes = new Uint8Array(this.mem.buffer);
  /** Encoded keyframes (allocated at the first race), their lengths and the global step each was taken at. */
  private keys: Writer[] = [];
  private readonly keyStep = new Float64Array(KEY_SLOTS);
  private readonly alive = new Uint8Array(MAX_CARS);
  /** Per car: drafting this step (`drafting`), read into its input byte at the step's end. */
  private readonly draft = new Uint8Array(MAX_CARS);
  /** Last contact time per car pair (a·MAX_CARS + b) and per car against walls and props: a contact out of a quiet spell is an impact. */
  private readonly pairAt = new Float64Array(MAX_CARS * MAX_CARS);
  /** Last time a door, mirror or panel of one car of the pair met the other (`touch`), per pair like `pairAt`. */
  private readonly touchAt = new Float64Array(MAX_CARS * MAX_CARS);
  /** Last time a torn part or popped wheel of car `a` met car `b`'s top (`partMet`), at a·MAX_CARS + b: one way, `b` moved `a`'s part. */
  private readonly metAt = new Float64Array(MAX_CARS * MAX_CARS);
  private readonly wallAt = new Float64Array(MAX_CARS);
  /** Per car: its `placements` at the last step's start. */
  private readonly placed = new Uint32Array(MAX_CARS);
  /** Per car: its `kills` at the last step's start. */
  private readonly killed = new Uint32Array(MAX_CARS);
  /** Every car's (x, z) at the current step's start, and as of each kept keyframe (with that keyframe's car count), for `file`'s bystander pass. */
  private readonly lastPos = new Float32Array(MAX_CARS * 2);
  private readonly keyPos = new Float32Array(KEY_SLOTS * MAX_CARS * 2);
  private readonly keyN = new Uint8Array(KEY_SLOTS);
  /** Per kept keyframe: the cars that carry a wreck (a solver state) in it. */
  private readonly keyWreck = new Uint32Array(KEY_SLOTS);
  /** Per kept keyframe: the cars put on a spot (`DeformableCar.placements` moved) in its step. */
  private readonly keyPlaced = new Uint32Array(KEY_SLOTS);
  /** Per kept keyframe: the cars whose engine was killed from outside the crash sim (`DeformableCar.kills` moved) in its step. */
  private readonly keyShot = new Uint32Array(KEY_SLOTS);
  /**
   * Per car, each cage's frame strain (m, `DeformState.cageStrain`): as the step under way began (`strainPre`), as it was when the car
   * joined an open cluster or began a contact (`strainBase`) and the most a step has left it since (`strainPeak`), which a clip's
   * deformation is read from; `tracked`: the cars in an open cluster or in contact (`trackCrush`). `strainNow` is a scratch row.
   */
  private readonly strainPre = new Float32Array(MAX_CARS * CAGES.length);
  private readonly strainBase = new Float32Array(MAX_CARS * CAGES.length);
  private readonly strainPeak = new Float32Array(MAX_CARS * CAGES.length);
  private readonly strainNow = new Float32Array(CAGES.length);
  /** Per car slot, the last row `readStrain` read, the car it was read from and that car's `cornerSerial` then: the row stands while neither has changed. */
  private readonly strainRow = new Float32Array(MAX_CARS * CAGES.length);
  private readonly strainCar: (DeformableCar | null)[] = Array.from({ length: MAX_CARS }, () => null);
  private readonly strainSerial = new Float64Array(MAX_CARS);
  private tracked = 0;
  /** Last time each car met another (`meet`): a car met within `REHIT_S` is tracked for its crush (`trackCrush`). */
  private readonly carAt = new Float64Array(MAX_CARS);
  /** `bystanders`' scratch: each car's least squared distance to the hit. */
  private readonly near = new Float64Array(MAX_CARS);
  /** Every driver thrown out this race (`eject`): the step he left in, and the event; a clip takes those of its steps and cars. */
  private readonly ejected: { step: number; e: Ejection }[] = [];
  /** Every figure a car ran down this race (`strike`): the step, and a copy of the record; a clip takes those of its steps and cars. */
  private readonly struck: { step: number; s: FigureStrike }[] = [];
  /** The course's guard squad, if it has one (`watchSquad`): its state is taken with every keyframe, its decisions with their steps. */
  private squad: LawnGuard | null = null;
  private squadNow = new Float32Array(0);
  /** Per kept keyframe: the squad's state as the keyframe's step began (`LawnGuard.snapshot`, `squadStateLength` floats a slot). */
  private keySquad = new Float32Array(0);
  /** Every decision the squad made in the last ring's worth of steps (`squadEvent`): the step, and the event. Older than the ring, none is wanted again (`endStep` drops them). */
  private readonly squadLog: { step: number; e: SquadEvent }[] = [];
  /** The car the course's VIP rides in (`vipRides`: a race slot, -1 none), as of each kept keyframe, and every change to it in the last ring's worth of steps: the step it was told in, and the car after. Older than the ring, none is wanted again (`endStep` drops them). */
  private vipCar = -1;
  private readonly keyVip = new Int8Array(KEY_SLOTS).fill(-1);
  private readonly vipLog: { step: number; car: number }[] = [];
  /** Every prop knocked off its spot this race (`knock`): the step it went in, the prop and the car that knocked it; a clip takes those of its steps by cars it leaves out. */
  private readonly knocked: { step: number; prop: number; car: number }[] = [];
  /** Every sleeping wreck woken by a mover near it this race (`endStep`): the step, the car and the slice; a clip takes those of its steps and cars. Older than the ring, none is wanted again (`endStep` drops them). */
  private readonly stirred: { step: number; car: number; slice: number }[] = [];
  /** Every hit from the dummies' world a car took this race (`partHit`): the step about to run, the car (race slot), the part, its energy and push; a clip takes those of its steps and cars. */
  private readonly partHitLog: { step: number; car: number; part: number; energy: number; px: number; py: number; pz: number }[] = [];
  /**
   * Every spell of slices in which a sleeping torn part or popped wheel was woken by something moving near it this race (`endStep`), by when it began: a run, not a slice each, so a
   * car parked by a part costs one entry. `from`: the race's slice count at its first slice; `last`: the step it was last stirred in. Older than the ring, none is wanted again (`endStep` drops them).
   */
  private readonly bodyStirs: BodyStir[] = [];
  /** The open run of each body (car × `LOOSE_BODIES` + body): the one `endStep` extends if the body is stirred in the slice after its end. */
  private readonly bodyRuns: (BodyStir | null)[] = Array.from({ length: MAX_CARS * LOOSE_BODIES }, () => null);
  /** The ground's grip as of the last step begun, at each keyframe, and every change of it. */
  private slick = 1;
  private readonly keySlick = new Float64Array(KEY_SLOTS);
  private readonly slickLog: ClipSlick[] = [];
  /** What was done to the cars outside the crash sim, `car` a race slot, and the car each slot held at the last step. */
  private readonly pokes: ClipPoke[] = [];
  private readonly bodies: (DeformableCar | null)[] = Array.from({ length: MAX_CARS }, () => null);
  /** The step each slot last held another car than before (a city car changes its body out of sight). */
  private readonly rebuiltAt = new Float64Array(MAX_CARS);
  /** The impacts of every car met lately, a racer's or not, with their closing speeds (m/s): what `cut` tells of a moment no cluster holds. */
  private readonly impacts: (Impact & { closing: number })[] = [];
  /** The race's slices so far (each step runs `shape + 1`), and the count at each ring step's start. */
  private sliceCount = 0;
  private readonly sliceAt = new Uint32Array(RING);
  /**
   * Recorder time up to which the last driver thrown out (`eject`) is owed his reel slow-mo hold (`THROW_HOLD_SIM` past
   * the end of his step); `throwing`: one was thrown in the step under way; `closing`: the race is over (`over`) and recording runs on until then.
   */
  private owed = -Infinity;
  private throwing = false;
  private closing = false;
  /** The last step a tether was out in (-1: none this race): the sim a clip replays has no cable, so a clip that holds such a step is not filed. */
  private tetherStep = -1;
  /** The weather over the course, for the clip's look; what it does to the grip is `slick`'s. */
  private weather: WeatherChoice = "auto";

  constructor(course: CourseMemory | null = null) {
    this.course = course;
  }

  /**
   * A race starts: clear everything. Cars below `racers` are the field (the rest, traffic and police, make a moment
   * only by hitting or being hit by a racer); `names(i)` labels car i in the clips; `bleed`: the engine's wreck-slide
   * rule is on.
   */
  begin(trackId: string, realism: number, bleed: boolean, racers: number, names: (i: number) => string, look: number): void {
    this.on = true;
    this.time = 0;
    this.step = 0;
    this.nextKey = 0;
    this.keyCount = 0;
    this.trackId = trackId;
    this.realism = realism;
    this.bleed = bleed;
    this.look = look;
    this.names = names;
    this.racers = racers;
    this.ledger.clear();
    this.ejected.length = 0;
    this.struck.length = 0;
    this.squadLog.length = 0;
    this.vipCar = -1;
    this.vipLog.length = 0;
    this.knocked.length = 0;
    this.stirred.length = 0;
    this.partHitLog.length = 0;
    this.bodyStirs.length = 0;
    this.bodyRuns.fill(null);
    this.slick = activeGround().slick;
    this.slickLog.length = 0;
    this.pokes.length = 0;
    this.bodies.fill(null);
    this.rebuiltAt.fill(-1);
    this.impacts.length = 0;
    this.sliceCount = 0;
    this.alive.fill(1);
    this.tracked = 0;
    this.strainCar.fill(null);
    this.pairAt.fill(-Infinity);
    this.touchAt.fill(-Infinity);
    this.metAt.fill(-Infinity);
    this.wallAt.fill(-Infinity);
    this.carAt.fill(-Infinity);
    this.pre.count = 0;
    this.owed = -Infinity;
    this.throwing = false;
    this.closing = false;
    this.tetherStep = -1;
  }

  /** Whether a recording of course `trackId` goes on: one made at another realism (the slider moved, every car's engine armed anew) would replay by the old one. */
  goesOn(trackId: string): boolean {
    return this.on && this.trackId === trackId && this.realism === HANDLING.realism;
  }

  /** The course being recorded. */
  get courseId(): string {
    return this.trackId;
  }

  /** `weather` is over the course from now on. */
  weatherTurned(weather: WeatherChoice): void {
    this.weather = weather;
  }

  /** `CarCore.poked`: kept for the step about to run. */
  private readonly poke = (car: CarCore, kind: number, a: number, b: number, c: number): void => {
    const at = this.bodies.findIndex((body) => body === car);
    if (this.on && at >= 0) this.pokes.push({ step: this.step, car: at, kind, a, b, c });
  };

  /** A tether is out in the step about to run (`World.tethers`): clips from before it are kept, one that spans it is not filed. */
  tethered(): void {
    this.tetherStep = this.step;
  }

  /**
   * The race is over: recording runs on until the last thrown driver's slow-mo hold is recorded (a reel holds him in slow-mo
   * `THROW_HOLD` wall s, which plays this much race), then ends. The race ending as he is thrown left his clip no hold at all.
   */
  over(): void {
    this.closing = true;
    if (this.time >= this.owed) this.end();
  }

  /** Recording stops; open clusters are cut at the current step and filed if they rank. */
  end(): void {
    if (!this.on) return;
    for (let c = this.ledger.due(this.time, true); c; c = this.ledger.due(this.time, true)) this.file(c);
    this.on = false;
  }

  /** The rings' keyframes and a snapshot frame for each of `cars` (one at least), sized for them: a race's first step makes none if it was called for its field before (`RaceField.start`). */
  reserve(cars: readonly DeformableCar[]): void {
    const props = this.course ? this.course.knocks().length : 0;
    let L = this.layout;
    if (!L || props > this.props) {
      const lay = carLayout(cars[0]!);
      // The most any car's solver state takes, with the slack of one more panel in the cage's refit history (a light bar: `CarCage.stateSize`).
      this.sim = new Float64Array(cars.reduce((m, c) => Math.max(m, c.solverSize()), 0) + CAGE_PANEL_SLACK);
      this.simBytes = new Uint8Array(this.sim.buffer);
      this.simViews = [];
      this.props = props;
      L = this.layout = lay;
      this.keys = Array.from({ length: KEY_SLOTS }, () => new Writer(this.keyBytes(MAX_CARS)));
    }
    ensureFrames(this.pre, Math.min(cars.length, MAX_CARS), L);
  }

  /** Start of a fixed step, before any drive: every car's pose, and the keyframe when due. */
  startStep(cars: readonly DeformableCar[]): void {
    if (!this.on || cars.length === 0) return;
    this.cars = cars;
    const n = Math.min(cars.length, MAX_CARS);
    this.reserve(cars);
    const s = this.pre;
    const prev = s.count;
    s.count = n;
    s.time = this.time;
    const { slick } = activeGround();
    if (slick !== this.slick) this.slickLog.push({ step: this.step, slick });
    this.slick = slick;
    let placed = 0;
    let shot = 0;
    for (let i = 0; i < n; i++) {
      const f = s.cars[i]!;
      const car = cars[i]!;
      readCarPose(car, f);
      if (car.placements !== this.placed[i]) this.strainCar[i] = null;
      this.readStrain(car, this.strainPre, i * CAGES.length, i);
      // Placed (a respawn, a wake, a put-away, wherever it landed): the replay cannot drive there, so a keyframe is taken at once, and a clip keeps it for this car.
      if (i < prev && (car.placements !== this.placed[i] || car !== this.bodies[i])) placed |= 1 << i;
      if (car !== this.bodies[i]) {
        this.bodies[i] = car;
        this.rebuiltAt[i] = this.step;
        car.poked = this.poke;
      }
      this.placed[i] = car.placements;
      // Its engine killed from outside the crash sim (`DeformableCar.disable`): a keyframe too, but the car did not arrive anywhere, so `placed` and the strain baseline are not touched.
      if (i < prev && car.kills !== this.killed[i]) shot |= 1 << i;
      this.killed[i] = car.kills;
      this.lastPos[2 * i] = f.x;
      this.lastPos[2 * i + 1] = f.z;
    }
    if (this.time < this.nextKey && placed === 0 && shot === 0) return;
    this.nextKey = this.time + KEY_EVERY;
    const slot = this.keyCount++ % KEY_SLOTS;
    this.encodeKey(this.keys[slot]!);
    this.keyStep[slot] = this.step;
    this.keyPos.set(this.lastPos, slot * MAX_CARS * 2);
    this.keyN[slot] = n;
    if (this.squad) {
      this.squad.snapshot(this.squadNow);
      this.keySquad.set(this.squadNow, slot * this.squadNow.length);
    }
    this.keyVip[slot] = this.vipCar;
    this.keySlick[slot] = slick;
    let wrecks = 0;
    for (let i = 0; i < n; i++) if (keyframeSolver(cars[i]!)) wrecks |= 1 << i;
    this.keyWreck[slot] = wrecks >>> 0;
    this.keyPlaced[slot] = placed >>> 0;
    this.keyShot[slot] = shot >>> 0;
  }

  /**
   * End of a fixed step of `h` s whose world ran the schedule `shape` and the lone cars `lone` (`World.shape`, `World.loners`): the drive outputs it ran on, engine
   * kills, any cluster now due, and, once the race is over (`over`), the end when the last throw's hold is recorded.
   */
  endStep(cars: readonly DeformableCar[], h: number, shape: number, lone: number): void {
    if (!this.on) return;
    const n = Math.min(cars.length, MAX_CARS);
    const s = this.step % RING;
    this.h[s] = h;
    this.shapes[s] = shape;
    this.lones[s] = lone;
    this.at[s] = this.time;
    this.sliceAt[s] = this.sliceCount;
    const inp = this.inputs;
    for (let i = 0; i < n; i++) {
      const c = cars[i]!;
      const d = c.drive;
      const o = (s * MAX_CARS + i) * INPUT_BYTES;
      // A car in the air idles its drive but its gas still winds its wheels (`airThrottle`): the replay's `applyDrive` re-derives that from this byte.
      const tx = (c.airThrottle !== 0 ? c.airThrottle : d.throttle) * 127;
      const sx = d.steer * 127;
      const bx = d.brake * 255;
      inp[o] = Math.round(tx) & 255;
      inp[o + 1] = Math.round(sx) & 255;
      inp[o + 2] = Math.round(bx);
      inp[o + 3] = (d.ebrake ? 1 : 0) | (d.boost ? 2 : 0) | (this.draft[i] ? 4 : 0) | (d.neutral ? 8 : 0) | (c.ghost ? 16 : 0) | (d.feathers ? 32 : 0);
      this.draft[i] = 0;
      const alive = c.deform.drivetrainAlive ? 1 : 0;
      // A traffic or police car's death counts only where an impact would join a cluster a racer's hit opened.
      if (this.alive[i] && !alive) {
        const { x, z } = c.group.position;
        if (i < this.racers || this.ledger.joins(this.time, i, -1, x, z)) this.ledger.kill(this.time, i, x, z);
      }
      // A sleeping wreck woken by something that moves coming near it (`DeformableCar.stirSlice`), the slice of this step it was in: a clip that leaves the mover out replays the wake.
      if (c.stirSlice >= 0) this.stirred.push({ step: this.step, car: i, slice: c.stirSlice });
      if (c.anyBodyStirred) this.noteBodyStirs(i, c);
      this.alive[i] = alive;
      // A car carried on another's roof (`CarSurfaces`) is in contact with it, though the plan SAT leaves the pair alone.
      const under = c.airborne && c.restsOn ? cars.indexOf(c.restsOn) : -1;
      if (under >= 0 && under < MAX_CARS) this.meet(Math.min(i, under), Math.max(i, under), 0, c.group.position.x, c.group.position.y, c.group.position.z);
    }
    this.trackCrush(cars, n);
    this.time += h;
    this.step++;
    this.sliceCount += shape + 1;
    while (this.stirred.length > 0 && this.stirred[0]!.step <= this.step - RING) this.stirred.shift();
    while (this.slickLog.length > 0 && this.slickLog[0]!.step <= this.step - RING) this.slickLog.shift();
    while (this.pokes.length > 0 && this.pokes[0]!.step <= this.step - RING) this.pokes.shift();
    while (this.squadLog.length > 0 && this.squadLog[0]!.step <= this.step - RING) this.squadLog.shift();
    while (this.vipLog.length > 0 && this.vipLog[0]!.step <= this.step - RING) this.vipLog.shift();
    if (this.step % RING === 0) this.dropOldBodyStirs();
    if (this.throwing) {
      this.throwing = false;
      this.owed = this.time + THROW_HOLD_SIM;
    }
    for (let c = this.ledger.due(this.time); c; c = this.ledger.due(this.time)) this.file(c);
    if (this.closing && this.time >= this.owed) this.end();
  }

  /** Car `i`'s loose bodies stirred in this step (`DeformableCar.stirredBodies`): each slice extends the body's open run when it follows the run's last slice, else opens a new one. */
  private noteBodyStirs(i: number, c: DeformableCar): void {
    for (let body = 0; body < LOOSE_BODIES; body++) {
      const slices = c.stirredBodies[body]!;
      for (let slice = 0; slices !== 0 && slice < 8; slice++) {
        if (((slices >> slice) & 1) === 0) continue;
        const at = this.sliceCount + slice;
        const open = this.bodyRuns[i * LOOSE_BODIES + body];
        if (open && open.from + open.length === at) {
          open.length++;
          open.last = this.step;
          continue;
        }
        const run = { step: this.step, car: i, body, slice, from: at, length: 1, last: this.step };
        this.bodyStirs.push(run);
        this.bodyRuns[i * LOOSE_BODIES + body] = run;
      }
    }
  }

  /** Forgets the runs that ended before the ring's oldest step, in place (steady state allocates nothing). */
  private dropOldBodyStirs(): void {
    const runs = this.bodyStirs;
    let kept = 0;
    for (let k = 0; k < runs.length; k++) if (runs[k]!.last > this.step - RING) runs[kept++] = runs[k]!;
    runs.length = kept;
  }

  /** Car `i` drives this step at the race draft's top speed (`DRAFT.top`): the replay must too. */
  drafting(i: number): void {
    if (i < MAX_CARS) this.draft[i] = 1;
  }

  /** `World.pairHit`: a car–car SAT contact. */
  pairHit(a: number, b: number, hit: ContactHit): void {
    if (this.on) this.meet(a, b, hit.impulse, hit.contact.x, hit.contact.y, hit.contact.z);
  }

  /** Cars `a` < `b` are in contact this step, closing at `closing` m/s at (x, y, z): an impact (`countsAsImpact`) when they had been apart and it is hard. */
  private meet(a: number, b: number, closing: number, x: number, y: number, z: number): void {
    const n = this.pre.count;
    if (a >= n || b >= n) return;
    const k = a * MAX_CARS + b;
    const counts = countsAsImpact(this.time - this.pairAt[k]!, closing);
    this.pairAt[k] = this.carAt[a] = this.carAt[b] = this.time;
    if (counts) this.noteImpact(a, b, closing, x, y, z);
    // Traffic and police make a moment only against a racer (`begin`).
    if (counts && (a < this.racers || b < this.racers)) this.count(a, b, closing, x, y, z);
  }

  private noteImpact(a: number, b: number, closing: number, x: number, y: number, z: number): void {
    if (this.impacts.length >= MAX_IMPACTS) this.impacts.shift();
    this.impacts.push({ t: this.time, a, b, closing, x, y, z });
  }

  /** Cars `a` < `b` hit each other at (x, y, z), closing at `closing` m/s: the ledger takes the impact. */
  private count(a: number, b: number, closing: number, x: number, y: number, z: number): void {
    // Each car's own speed is the step's start (`pre`): `resolveCarPair` has already traded momentum by the time the hit is reported.
    const fa = this.pre.cars[a]!;
    const fb = this.pre.cars[b]!;
    const e = impactEnergy(closing, CLASSES[carClass(this.cars[a]!)].mass, CLASSES[carClass(this.cars[b]!)].mass);
    this.ledger.impact(this.time, a, b, closing, e, x, y, z, hypot3(fa.vx, fa.vy, fa.vz), hypot3(fb.vx, fb.vy, fb.vz));
  }

  /**
   * `World.partTouch`: a door, mirror or panel of one car met the other, their masses overlapped, or one stood on or touched the other's top, with no SAT contact
   * (a sideswipe, a wreck's parts pressed on a car). It is no impact, but the struck car's parts tear and the striker
   * slows, so a clip that left the striker out replays the struck car differently (a passing car 1.8 m off two wedged
   * wrecks left them 61 cm out at the first impact; seed 25 of engine-replay.ai-long-run.ts: a car left out of the clip pressed its masses on a clip car's, 1.4 m off by the impact;
   * seed 1: a clip car came to rest on a wreck's top the clip left out, 9 mm off).
   */
  touch(a: number, b: number): void {
    // Keyed as `touched` reads it, lower slot first: a car on another's top reports its own slot first, whichever is lower.
    if (this.on && a >= 0 && a < this.pre.count && b < this.pre.count && a !== b) this.touchAt[a < b ? a * MAX_CARS + b : b * MAX_CARS + a] = this.time;
  }

  /** `World.partMet`: car `top`'s top moved a torn part or popped wheel of car `own` and felt nothing of it, so a clip that keeps `own` keeps `top`, not the other way. */
  partMet(own: number, top: number): void {
    if (this.on && own >= 0 && own < this.pre.count && top < this.pre.count && own !== top) this.metAt[own * MAX_CARS + top] = this.time;
  }

  /** A wall or prop touched car `i`, closing at `closing` m/s at (x, z). */
  wallHit(i: number, closing: number, x: number, z: number): void {
    if (!this.on || i >= this.pre.count) return;
    const counts = countsAsImpact(this.time - this.wallAt[i]!, closing);
    this.wallAt[i] = this.time;
    if (counts) this.noteImpact(i, -1, closing, x, this.pre.cars[i]!.y, z);
    if (!counts || i >= this.racers) return;
    const e = impactEnergy(closing, CLASSES[carClass(this.cars[i]!)].mass, Infinity);
    this.ledger.impact(this.time, i, -1, closing, e, x, this.pre.cars[i]!.y, z, closing, 0);
  }

  /**
   * The driver of car `e.car` was thrown out during the step under way (`EjectionWatch`): a moment worth `EJECT_POINTS`,
   * and the event is kept to throw his dummy again in a clip that carries the car. As for an engine kill, a traffic or
   * police car's counts only inside a cluster a racer's hit opened.
   */
  eject(e: Ejection): void {
    const car = this.cars[e.car];
    if (!this.on || !car) return;
    if (this.ejected.length >= MAX_EJECTED) this.ejected.shift();
    this.ejected.push({ step: this.step, e });
    const { x, z } = car.group.position;
    if (e.car >= this.racers && !this.ledger.joins(this.time, e.car, -1, x, z)) return;
    this.ledger.eject(this.time, e.car, x, z);
    this.throwing = true;
  }

  /** A car ran down a figure in the step under way (`FigureStrike`): kept to throw him again in a clip that carries the car. It is no moment: it never makes a clip or scores one. */
  strike(s: FigureStrike): void {
    if (!this.on) return;
    if (this.struck.length >= MAX_STRUCK) this.struck.shift();
    this.struck.push({ step: this.step, s: { ...s } });
  }

  /** The race's guard squad (null: none), whose state each keyframe takes (`LawnGuard.snapshot`) and whose decisions `squadEvent` keeps for the clips that carry the lawn. */
  watchSquad(squad: LawnGuard | null): void {
    this.squad = squad;
    const n = squad ? squadStateLength(squad.mode.length) : 0;
    if (this.squadNow.length !== n) {
      this.squadNow = new Float32Array(n);
      this.keySquad = new Float32Array(KEY_SLOTS * n);
    }
  }

  /** The squad decided `e` in the step under way (`LawnGuard.takeEvents`). */
  squadEvent(e: SquadEvent): void {
    if (this.on && this.squad) this.squadLog.push({ step: this.step, e });
  }

  /**
   * The course's VIP rides in car `car` (a race slot, -1: in none) from the step about to run: the grounds' escort (`VipEscort.ridingIn`), told once per drawn frame, only a change is kept for the clips.
   * He is the player's passenger and the sim never knows him, so the recording is told rather than reading him off a car.
   */
  vipRides(car: number): void {
    if (!this.on || car === this.vipCar) return;
    this.vipCar = car;
    this.vipLog.push({ step: this.step, car });
  }

  /**
   * Car `car` knocked placed prop `prop` off its spot in the step under way (`propContact`). The prop is gone for every
   * car, so a clip that leaves `car` out must knock it in the replay at this step (`HighlightClip.knocks`) or its cars find it standing.
   */
  knock(prop: number, car: number): void {
    if (!this.on) return;
    if (this.knocked.length >= MAX_KNOCKS) this.knocked.shift();
    this.knocked.push({ step: this.step, prop, car });
  }

  /** Car `car` (race slot) took part hit `part` from the dummies' world between steps: stamped with the step about to run, as `vipRides`. */
  partHit(car: number, part: number, energy: number, px: number, py: number, pz: number): void {
    if (!this.on || !this.cars[car]) return;
    if (this.partHitLog.length >= MAX_PART_HITS) this.partHitLog.shift();
    this.partHitLog.push({ step: this.step, car, part, energy, px, py, pz });
  }

  /** Most bytes a keyframe of `n` cars takes: the snapshot, the prop flags, then per car its flight block, course memory, loose block and solver state. */
  private keyBytes(n: number): number {
    return snapshotMaxBytes(n, this.layout!) + courseKeyBytes(this.props) + n * (FLIGHT * 8 + MEMORY * 8 + 2 + (this.sim.length + PART_STATE + LOOSE_STATE_MAX) * 8);
  }

  /**
   * The step-start snapshot (`pre`) with each wreck's deform and parts read now, then the course's knocked props and leaning posts
   * (`writeCourseKey`), then per car its flight block (`FLIGHT` doubles, native like the sim's bytes), its
   * course memory (`MEMORY` doubles) and a u16 count of the numbers that follow: its loose block (the bodies of its torn parts and popped wheels, `CarParts.looseState`),
   * its solver state (`simState` for a wreck, none otherwise) and its parts' state.
   */
  private encodeKey(w: Writer): Writer {
    const s = this.pre;
    for (let i = 0; i < s.count; i++) {
      const car = this.cars[i]!;
      const f = s.cars[i]!;
      // As the netplay host: a falling fake or a vaporized car carries no wreck.
      f.wreck = carriesWreck(car) && !car.falling && !car.vaporized;
      if (!f.wreck) continue;
      car.deform.readNetState(f.deform);
      car.readPartNetState(f.parts);
    }
    w.off = 0;
    writeSnapshot(w, s, this.layout!);
    writeCourseKey(w, this.course?.knocks() ?? null, this.course?.posts?.() ?? null);
    for (let i = 0; i < s.count; i++) {
      const car = this.cars[i]!;
      car.flight(this.fly, 0, false);
      w.bytes.set(this.flyBytes, w.off);
      w.off += this.flyBytes.length;
      if (this.course) this.course.recall(i, this.mem);
      else this.mem.set(NO_MEMORY);
      w.bytes.set(this.memBytes, w.off);
      w.off += this.memBytes.length;
      // Every car's parts state; the solver state of a wreck in front of it (the deform's and its cage's refit history: `solverState`). A car with a torn part is a wreck here whether or not it is crashed: its net state alone would leave its hit frame zeroed (a zero `impactInward`, where the intact car has (0, 0, -1)).
      // In front of both, where each torn part lies (the net state says only that it is off): a replay puts it back there, not thrown off the car afresh.
      const solver = keyframeSolver(car);
      const own = solver ? car.solverSize() : 0;
      if (own > this.sim.length) throw new RangeError("a car's solver state outgrew the keyframe's scratch");
      const loose = car.looseState(this.loose, false);
      w.u16(loose + own + PART_STATE);
      const looseBytes = (this.looseViews[loose] ??= new Uint8Array(this.loose.buffer, 0, loose * 8));
      w.bytes.set(looseBytes, w.off);
      w.off += looseBytes.length;
      car.partState(this.part, false);
      if (solver) car.solverState(this.sim, false);
      // One native byte copy (little-endian like the codec, as every browser's Float64Array): `f64s`, a number at a
      // time in code too rarely run to be optimized, boxed each one (125 KB a keyframe at 11 wrecks).
      if (solver) {
        const bytes = (this.simViews[own] ??= new Uint8Array(this.sim.buffer, 0, own * 8));
        w.bytes.set(bytes, w.off);
        w.off += bytes.length;
      }
      w.bytes.set(this.partBytes, w.off);
      w.off += this.partBytes.length;
    }
    return w;
  }

  /** `mask` and, over and over, every car that touched one of them since `t0`, and every car whose top met one of their loose parts (`partMet`). */
  private touched(mask: number, n: number, t0: number): number {
    for (let grew = true; grew; ) {
      grew = false;
      for (let a = 0; a < n; a++) {
        if (!((mask >>> a) & 1)) continue;
        for (let b = 0; b < n; b++) {
          const k = a < b ? a * MAX_CARS + b : b * MAX_CARS + a;
          if ((mask >>> b) & 1 || Math.max(this.pairAt[k]!, this.touchAt[k]!, this.metAt[a * MAX_CARS + b]!) < t0) continue;
          mask = (mask | (1 << b)) >>> 0;
          grew = true;
        }
      }
    }
    return mask;
  }

  /**
   * The step (at or after the clip's keyframe `slot`) from which `car` is where `scopeFirst`'s crash finds it: the last step
   * it was put on a spot (a respawn, a wake) at or before that impact, else the clip's start. Before it the car stood elsewhere.
   */
  private arrivedAt(car: number, scopeFirst: number, slot: number): number {
    let arrived = this.keyStep[slot]!;
    const filled = Math.min(this.keyCount, KEY_SLOTS);
    for (let k = 0; k < filled; k++) {
      const step = this.keyStep[k]!;
      if (step > arrived && ((this.keyPlaced[k]! >>> car) & 1) === 1 && this.at[step % RING]! <= scopeFirst) arrived = step;
    }
    return arrived;
  }

  /**
   * `mask` (cluster `c`'s cars and their touchers) with the bystanders added: the cars within `BYSTANDER_R` of the hit
   * (`c`'s first impact, mean point, or its cars from the step each arrived there: `arrivedAt`) at any keyframe from the clip's
   * keyframe `slot` to its end, nearest first, each with the cars that touched it, while the clip's estimated size stays
   * within `CLIP_SHARE`. A bystander too big for what is left is skipped; a smaller one further out may still fit. A car's
   * estimate is its inputs, its flight block and parts, and its solver state if it is a wreck in the clip's first keyframe. Never taken: a car that did
   * not exist for the whole clip (it has no state in the clip's first keyframe).
   */
  private bystanders(c: CrashCluster, mask: number, slot: number, n: number, t0: number): number {
    const start = this.keyStep[slot]!;
    const d = this.near.fill(Infinity);
    const arrived = Array.from({ length: n }, (_, a) => (((c.cars >>> a) & 1) === 1 ? this.arrivedAt(a, c.scopeFirst, slot) : 0));
    let all = n;
    const filled = Math.min(this.keyCount, KEY_SLOTS);
    // Every keyframe from the clip's start, then the current step's start: the clip's last moment.
    for (let k = 0; k <= filled; k++) {
      const last = k === filled;
      if (!last && this.keyStep[k]! < start) continue;
      const keyStep = last ? this.step : this.keyStep[k]!;
      const pos = last ? this.lastPos : this.keyPos;
      const o = last ? 0 : k * MAX_CARS * 2;
      const cnt = last ? n : this.keyN[k]!;
      all = Math.min(all, cnt);
      for (let i = 0; i < cnt; i++) {
        const x = pos[o + 2 * i]!;
        const z = pos[o + 2 * i + 1]!;
        let m = Math.min((x - c.x0) ** 2 + (z - c.z0) ** 2, (x - c.x) ** 2 + (z - c.z) ** 2);
        for (let a = 0; a < cnt; a++) if (((c.cars >>> a) & 1) === 1 && keyStep >= arrived[a]!) m = Math.min(m, (x - pos[o + 2 * a]!) ** 2 + (z - pos[o + 2 * a + 1]!) ** 2);
        d[i] = Math.min(d[i]!, m);
      }
    }
    const wrecks = this.keyWreck[slot]!;
    const bytes = (cars: number): number => {
      let sum = 0;
      for (let j = 0; j < n; j++) if ((cars >>> j) & 1) sum += (this.step - start) * INPUT_BYTES + (FLIGHT + MEMORY + PART_STATE + ((wrecks >>> j) & 1) * this.sim.length) * 8;
      return sum;
    };
    const order: number[] = [];
    for (let i = 0; i < all; i++) if (d[i]! <= BYSTANDER_R * BYSTANDER_R) order.push(i);
    order.sort((a, b) => d[a]! - d[b]!);
    let left = CLIP_SHARE - bytes(mask);
    for (const i of order) {
      if ((mask >>> i) & 1) continue;
      const next = this.touched((mask | (1 << i)) >>> 0, n, t0);
      const add = bytes(next ^ mask);
      if (add > left) continue;
      left -= add;
      mask = next;
    }
    return mask;
  }

  /**
   * Ring keyframe `bytes` (`encodeKey`) cut down to the cars `slots`: their snapshot, the course's section, then
   * each car's flight block, course memory and solver state.
   */
  private cutKey(bytes: Uint8Array, slots: readonly number[]): Uint8Array {
    const L = this.layout!;
    const all = makeSnapshot();
    const r = new Reader().reset(bytes);
    readSnapshot(r, all, L);
    const at = r.off;
    readCourseKey(r);
    const course = bytes.subarray(at, r.off);
    // Where each car's flight block, course memory and solver state start (`encodeKey`), found by walking them.
    const sec = [r.off];
    for (let i = 0; i < all.count; i++) {
      r.off += FLIGHT * 8 + MEMORY * 8;
      const words = r.u16();
      r.off += words * 8;
      sec.push(r.off);
    }
    let size = snapshotMaxBytes(slots.length, L) + course.length;
    for (const i of slots) size += sec[i + 1]! - sec[i]!;
    const w = new Writer(size);
    writeSnapshot(w, { ...all, count: slots.length, cars: slots.map((i) => all.cars[i]!) }, L);
    w.bytes.set(course, w.off);
    w.off += course.length;
    for (const i of slots) {
      const body = bytes.subarray(sec[i]!, sec[i + 1]!);
      w.bytes.set(body, w.off);
      w.off += body.length;
    }
    return w.done().slice();
  }

  /**
   * Car `car`'s (slot `i`) cage strains into `out` from `at`: all zero for a car whose body was never crushed (nothing to read).
   * The strains are a function of the cage corners, which move only where `cornerSerial` is bumped: a car whose corners have not moved
   * since its slot was last read (a wreck at rest, a damaged car driving on) is not measured again. A car read uncrushed drops its
   * slot's row: a respawn starts its serial over, and its next crash must not match a row of the crash before.
   */
  private readStrain(car: DeformableCar, out: Float32Array, at: number, i: number): void {
    const L = CAGES.length;
    if (!car.deform.massActive) {
      out.fill(0, at, at + L);
      this.strainCar[i] = null;
      return;
    }
    const row = i * L;
    if (this.strainCar[i] !== car || this.strainSerial[i] !== car.deform.cornerSerial) {
      for (let k = 0; k < L; k++) this.strainRow[row + k] = car.deform.cageStrain(CAGES[k]!.name);
      this.strainCar[i] = car;
      this.strainSerial[i] = car.deform.cornerSerial;
    }
    for (let k = 0; k < L; k++) out[at + k] = this.strainRow[row + k]!;
  }

  /**
   * The dent (m) a car has gained: the sum over its cages of how far each cage's frame strain `cur` (from `curAt`) has risen over
   * `base` (from `baseAt`), "the sum of all the deformations" (owner 10-07). A cage that relaxed below its base adds nothing, so a
   * dent the car already had is no gain. The cages are a fixed set per car whatever the mesh or the mass count, and rigid motion reads 0.
   */
  private risen(cur: Float32Array, curAt: number, base: Float32Array, baseAt: number): number {
    let sum = 0;
    for (let k = 0; k < CAGES.length; k++) sum += Math.max(0, cur[curAt + k]! - base[baseAt + k]!);
    return sum;
  }

  /**
   * Once a step: the cars of every open cluster and every car in contact (`carAt`) are tracked. A car new to them takes its
   * strains from before the step as its base (what it had already crushed is no gain), and every step raises its peak to what it
   * reads now. The peak outlives the wreck: the race puts a crashed car back on the road (a respawn clears its dents) before its clip is filed.
   */
  private trackCrush(cars: readonly DeformableCar[], n: number): void {
    const L = CAGES.length;
    let watch = 0;
    const clusters = this.ledger.open;
    for (let q = 0; q < clusters.length; q++) watch |= clusters[q]!.cars;
    for (let i = 0; i < n; i++) if (this.time - this.carAt[i]! < REHIT_S) watch |= 1 << i;
    watch >>>= 0;
    for (let i = 0; i < n; i++) {
      if (((watch >>> i) & 1) === 0) continue;
      const o = i * L;
      const fresh = ((this.tracked >>> i) & 1) === 0;
      this.readStrain(cars[i]!, this.strainNow, 0, i);
      for (let k = 0; k < L; k++) {
        if (fresh) this.strainBase[o + k] = this.strainPeak[o + k] = this.strainPre[o + k]!;
        this.strainPeak[o + k] = Math.max(this.strainPeak[o + k]!, this.strainNow[k]!);
      }
    }
    this.tracked = watch;
  }

  /**
   * The aggregate deformation (m) of the cars in `mask`: per car what its cages gained (`risen`) from where the car joined the
   * crash (`trackCrush`) to the most each reached, summed over the cars.
   */
  private deformGain(mask: number): number {
    const L = CAGES.length;
    let sum = 0;
    for (let i = 0; i < MAX_CARS; i++) {
      if ((((mask & this.tracked) >>> i) & 1) === 0) continue;
      sum += this.risen(this.strainPeak, i * L, this.strainBase, i * L);
    }
    return sum;
  }

  /** A cluster is over: each of its scopes that ranks (`fileScope`) is copied out of the rings into a clip and filed. */
  private file(c: CrashCluster): void {
    if (!this.layout) return;
    for (let k: CrashCluster | null = c; k; k = k.rest()) this.fileScope(k);
  }

  /**
   * The cluster's current scope (docs/HIGHLIGHTS.md "Scope": the main car, the cars it hit, what happened within `SCOPE_R` of
   * those hits) as a clip, if its score, its deformation included, ranks. The clip carries every car of the cluster: another
   * crash the cluster joined is a clip of its own, from the same rings.
   */
  private fileScope(c: CrashCluster): void {
    const slot = this.keyBefore(c.scopeFirst - PRE_ROLL);
    if (slot < 0) return;
    const start = this.keyStep[slot]!;
    if (this.step <= start || this.tetherStep >= start) return;
    const deform = this.deformGain(c.hitCars);
    const score = clipScore(c.score, deform);
    if (!this.ledger.ranks(score)) return;
    // The cluster's cars and what touched them since the clip's start, then the bystanders with what touched them
    // (`bystanders`): a car left out would leave its shoves out of the replay, which then differs from the record.
    const t0 = this.at[start % RING]!;
    const n = this.pre.count;
    const mask = this.bystanders(c, this.touched(c.cars, n, t0), slot, n, t0);
    const slots: number[] = [];
    for (let i = 0; i < n; i++) if ((mask >>> i) & 1) slots.push(i);
    const { impacts, kills, ejects, hit, peak, hitMps } = c;
    this.ledger.keep(this.slice(slot, slots, { score, impacts, kills, ejects, hit, deform, peak, hitMps, x: c.x0, z: c.z0, hits: c.hits(), first: c.scopeFirst, last: c.scopeLast, focus: c.focus, a: c.a0, b: c.b0, owns: (car, at) => c.owns(car, at) }));
  }

  /**
   * The last `seconds` recorded (all there is, if less), crash or no crash, watching car `subject`, with every car that was in play: what leaves none out replays exactly.
   * `cabled`: a hook's cable was out in it, which no replay has. Null when nothing was recorded.
   */
  cut(seconds: number, subject: number): { clip: HighlightClip; cabled: boolean } | null {
    if (!this.layout || this.pre.count === 0) return null;
    const slot = this.keyBefore(this.time - seconds);
    if (slot < 0 || this.step <= this.keyStep[slot]!) return null;
    const start = this.keyStep[slot]!;
    const from = this.at[start % RING]!;
    const slots: number[] = [];
    // A wreck whose slot holds another body by now cannot be put back in it.
    for (let i = 0; i < Math.min(this.pre.count, this.keyN[slot]!); i++) if (this.rebuiltAt[i]! <= start || ((this.keyWreck[slot]! >>> i) & 1) === 0) slots.push(i);
    if (slots.length === 0) return null;
    const focus = slots.includes(subject) ? subject : slots[0]!;
    const hits = this.impacts.filter((x) => x.t >= from && slots.includes(x.a) && (x.b < 0 || slots.includes(x.b))).slice(-MAX_HITS);
    const [first] = hits;
    const peak = hits.reduce((most, x) => Math.max(most, x.closing), 0);
    const met = new Set(hits.flatMap((x) => (x.b < 0 ? [x.a] : [x.a, x.b])));
    const clip = this.slice(slot, slots, {
      score: 0, impacts: hits.length, kills: 0, ejects: this.ejected.filter((x) => x.step >= start).length, hit: met.size, deform: 0, peak, hitMps: peak, hits,
      x: first?.x ?? this.lastPos[2 * focus]!, z: first?.z ?? this.lastPos[2 * focus + 1]!,
      first: first?.t ?? from, last: hits.at(-1)?.t ?? from, focus, a: first?.a ?? focus, b: first?.b ?? -1, owns: () => true,
    });
    return { clip, cabled: this.tetherStep >= start };
  }

  /** The keyframe a clip of the time from `want` starts at: the last at or before it whose step is still in the ring; failing that, the earliest left (-1: none). */
  private keyBefore(want: number): number {
    const oldest = this.step - RING + 1;
    const filled = Math.min(this.keyCount, KEY_SLOTS);
    let slot = -1;
    let early = -1;
    for (let k = 0; k < filled; k++) {
      const st = this.keyStep[k]!;
      if (st < oldest) continue;
      if (this.at[st % RING]! <= want && (slot < 0 || st > this.keyStep[slot]!)) slot = k;
      if (early < 0 || st < this.keyStep[early]!) early = k;
    }
    return slot < 0 ? early : slot;
  }

  /** The rings from keyframe `slot` to now as a clip of the cars `slots`, about `c`. */
  private slice(slot: number, slots: readonly number[], c: Scope): HighlightClip {
    const start = this.keyStep[slot]!;
    const steps = this.step - start;
    const filled = Math.min(this.keyCount, KEY_SLOTS);
    const t0 = this.at[start % RING]!;
    const mask = slots.reduce((m, i) => (m | (1 << i)) >>> 0, 0);
    const nc = slots.length;
    const h = new Float32Array(steps);
    const shape = new Uint32Array(steps);
    const lone = new Uint32Array(steps);
    const inputs = new Uint8Array(steps * nc * INPUT_BYTES);
    let firstStep = 0;
    for (let s = 0; s < steps; s++) {
      const r = (start + s) % RING;
      // The ring's float32, whole: the codec stores it as is (`writeClip`), so this clip, its decoded copy and the live step agree to 6e-8.
      h[s] = this.h[r]!;
      shape[s] = this.shapes[r]!;
      if (this.at[r] === c.first && firstStep === 0) firstStep = s;
      for (let j = 0; j < nc; j++) {
        const src = (r * MAX_CARS + slots[j]!) * INPUT_BYTES;
        inputs.set(this.inputs.subarray(src, src + INPUT_BYTES), (s * nc + j) * INPUT_BYTES);
      }
      const alone = this.lones[r]!;
      for (let j = 0; j < nc; j++) if (slots[j]! < 32 && (alone >>> slots[j]!) & 1) lone[s]! |= 1 << j;
    }
    // Keyframes: the clip's start with every clip car, then each step after it that put some of them on a spot, with those cars.
    const placedKeys: number[] = [];
    for (let k = 0; k < filled; k++) {
      const st = this.keyStep[k]!;
      if (k !== slot && st > start && st < this.step && ((this.keyPlaced[k]! | this.keyShot[k]!) & mask) !== 0) placedKeys.push(k);
    }
    placedKeys.sort((a, b) => this.keyStep[a]! - this.keyStep[b]!);
    const keyStep: number[] = [0];
    const keyCars: number[] = [(2 ** nc - 1) >>> 0];
    const keys: Uint8Array[] = [this.cutKey(this.keys[slot]!.done(), slots)];
    for (const k of placedKeys) {
      const here = slots.filter((i) => ((this.keyPlaced[k]! | this.keyShot[k]!) >>> i) & 1);
      keyStep.push(this.keyStep[k]! - start);
      keyCars.push(here.reduce((m, i) => (m | (1 << slots.indexOf(i))) >>> 0, 0));
      keys.push(this.cutKey(this.keys[k]!.done(), here));
    }
    const cars: ReelCar[] = slots.map((i) => ({ slot: i, style: this.cars[i]!.style.id, cls: carClass(this.cars[i]!), name: this.names(i) }));
    // The drivers thrown out during the clip's steps: their dummies fly again at those steps (car = the clip's own index); `own`: the scope's.
    const ejections: ClipEjection[] = [];
    for (const x of this.ejected) {
      const j = slots.indexOf(x.e.car);
      if (j >= 0 && x.step >= start && x.step < this.step) ejections.push({ step: x.step - start, e: { ...x.e, car: j }, own: c.owns(x.e.car, this.at[x.step % RING]!) });
    }
    // The figures the clip's cars ran down during its steps: thrown again at those steps (car = the clip's own index), the first `MAX_STRIKES`.
    const strikes: ClipStrike[] = [];
    for (const x of this.struck) {
      const j = slots.indexOf(x.s.car);
      if (j >= 0 && x.step >= start && x.step < this.step && strikes.length < MAX_STRIKES) strikes.push({ step: x.step - start, s: { ...x.s, car: j } });
    }
    const squad = this.clipSquad(slot, slots, start);
    const vip = this.clipVip(slot, slots, start);
    const hits: ClipHit[] = c.hits.map((p) => ({ t: p.t - t0, x: p.x, y: p.y, z: p.z, a: slots.indexOf(p.a), b: p.b < 0 ? -1 : slots.indexOf(p.b) }));
    // The props knocked off their spot during the clip's steps by cars it leaves out: the replay knocks them at those steps (the clip's own cars do their own).
    const knocks: ClipKnock[] = [];
    for (const x of this.knocked) if (x.step >= start && x.step < this.step && !slots.includes(x.car)) knocks.push({ step: x.step - start, prop: x.prop });
    // The sleeping wrecks of the clip woken during its steps by something that moves near them (often a car the clip leaves out): the replay wakes them at those slices.
    const stirs: ClipStir[] = [];
    for (const x of this.stirred) {
      const j = slots.indexOf(x.car);
      if (j >= 0 && x.step >= start && x.step < this.step) stirs.push({ step: x.step - start, car: j, slice: x.slice });
    }
    const partStirs = this.clipPartStirs(slots, start);
    // The hits from the dummies' world during the clip's steps (strictly after `start`: one applied before it is in that step's keyframe): the replay applies them at those steps.
    const partHits: ClipPartHit[] = [];
    for (const x of this.partHitLog) {
      const j = slots.indexOf(x.car);
      if (j >= 0 && x.step > start && x.step < this.step) partHits.push({ step: x.step - start, car: j, part: x.part, energy: x.energy, px: x.px, py: x.py, pz: x.pz });
    }
    // What came before the clip's first step is in its first keyframe.
    const pokes: ClipPoke[] = [];
    for (const x of this.pokes) {
      const j = slots.indexOf(x.car);
      if (j >= 0 && x.step > start && x.step < this.step && pokes.length < MAX_POKES) pokes.push({ ...x, step: x.step - start, car: j });
    }
    return {
      trackId: this.trackId,
      score: c.score,
      impacts: c.impacts,
      kills: c.kills,
      ejects: c.ejects,
      hit: c.hit,
      ejections,
      knocks,
      stirs,
      partStirs,
      partHits,
      slick: this.keySlick[slot]!,
      slicks: this.slickLog.filter((x) => x.step > start && x.step < this.step).slice(0, MAX_SLICKS).map((x) => ({ step: x.step - start, slick: x.slick })),
      pokes,
      strikes,
      squad,
      vip,
      peakKph: c.peak * 3.6,
      hitKph: c.hitMps * 3.6,
      deform: c.deform,
      hits,
      t0,
      firstImpact: c.first - t0,
      firstStep,
      lastImpact: c.last - t0,
      x: c.x,
      z: c.z,
      focus: Math.max(0, slots.indexOf(c.focus)),
      firstA: Math.max(0, slots.indexOf(c.a)),
      firstB: c.b < 0 ? -1 : slots.indexOf(c.b),
      realism: this.realism,
      weather: this.weather,
      bleed: this.bleed,
      squash: this.cars[c.a]!.deform.squash,
      buckle: this.cars[c.a]!.deform.buckle,
      deformMode: this.cars[c.a]!.deform.mode,
      epicenter: epicenterOn() ? epicenterValues() : null,
      look: this.look,
      cars,
      h,
      shape,
      lone,
      inputs,
      keyStep: Uint32Array.from(keyStep),
      keyCars: Uint32Array.from(keyCars),
      keys,
    };
  }

  /**
   * The torn parts and popped wheels of the clip's cars (`slots`, race slots) woken during its steps (from the global step `start`) by something that moves near them (often a car the clip
   * leaves out): the replay wakes them at those slices. A run begun before the clip begins at its first slice; one past `MAX_RUN_SLICES` is cut there and the runs past `MAX_PART_STIRS` dropped.
   */
  private clipPartStirs(slots: readonly number[], start: number): ClipPartStir[] {
    const sliceStart = this.sliceAt[start % RING]!;
    const out: ClipPartStir[] = [];
    for (const x of this.bodyStirs) {
      const car = slots.indexOf(x.car);
      if (car < 0 || x.last < start) continue;
      const opensInClip = x.step >= start;
      const slicesBefore = opensInClip ? 0 : sliceStart - x.from;
      out.push({ step: opensInClip ? x.step - start : 0, car, body: x.body, slice: opensInClip ? x.slice : 0, slices: Math.min(MAX_RUN_SLICES, x.length - slicesBefore) });
    }
    return out.slice(0, MAX_PART_STIRS);
  }

  /**
   * The squad as a clip starting at keyframe `slot` (the global step `start`) draws it: its state then and its decisions in the clip's steps, the cars as
   * the clip's indices (`CLIP_NO_CAR`: none; `CLIP_OUT_CAR`: one the clip leaves out, a target it cannot draw; a shot at one is not kept: nobody sees it fired).
   */
  private clipSquad(slot: number, slots: readonly number[], start: number): ClipSquad | null {
    if (!this.squad) return null;
    const code = (car: number): number => (car < 0 ? CLIP_NO_CAR : slots.includes(car) ? slots.indexOf(car) : CLIP_OUT_CAR);
    const n = this.squadNow.length;
    const state = this.keySquad.slice(slot * n, (slot + 1) * n);
    state[1] = code(state[1]!);
    const events: ClipSquadEvent[] = [];
    for (const { step, e } of this.squadLog) {
      if (step < start || step >= this.step || events.length === MAX_SQUAD_EVENTS) continue;
      const car = e.kind === SQUAD_SHOT ? slots.indexOf(e.b) : 0;
      if (car < 0) continue;
      events.push({ step: step - start, kind: e.kind, a: e.kind === SQUAD_TARGET ? code(e.a) : e.a, b: e.kind === SQUAD_SHOT ? car : e.b, c: e.c });
    }
    return { state, events };
  }

  /** The car the VIP rides in as a clip starting at keyframe `slot` (the global step `start`) has it, and every change to it in the clip's steps, the cars as the clip's indices (`CLIP_NO_CAR`: none, or one the clip leaves out, which it cannot draw him in). */
  private clipVip(slot: number, slots: readonly number[], start: number): ClipVip {
    const code = (car: number): number => (slots.includes(car) ? slots.indexOf(car) : CLIP_NO_CAR);
    const events: ClipVip["events"] = [];
    for (const { step, car } of this.vipLog) {
      if (step >= start && step < this.step && events.length < MAX_VIP_EVENTS) events.push({ step: step - start, car: code(car) });
    }
    return { start: code(this.keyVip[slot]!), events };
  }
}
