import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACTIVITY, ACTIVITY_OPEN_ENDED, ACTIVITY_SECONDS, type ActivityName } from "../ai/civilians/civilian-activity.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { LOOK, STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import { createCrowdPoses, type CrowdPoses, sizeOf } from "../ai/civilians/crowd-poses.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { FLAT_GROUND, setGround } from "../world/ground.ts";
import { AnimalArt } from "./animal-art.ts";
import { ANIMAL_SHAPES } from "./animal-shapes.ts";
import { CivilianArt } from "./civilian-art.ts";
import { IN_SIGHT, sightWhere } from "./civilian-art.test-util.ts";
import { FIGURE_TIME } from "./dummy-jiggle.ts";
import { CrowdSteps } from "./snow-steps.ts";
import { FOOTPRINT, FP, KIND } from "./snow-tracks.ts";

/** `walked`: how far (m) whoever laid it had come. */
type Print = { kind: number; x: number; z: number; long: number; side: number; walked: number };
type Art = { update(poses: CrowdPoses, eyeX: number, eyeZ: number, sight: typeof IN_SIGHT, dt: number): void; steps: CrowdSteps | null; dispose(): void };

const PACE = 1.4;
/** The ball of a foot this near (m) to the ground is down. */
const FLAT = 0.01;
const NOBODY_SEEN = sightWhere(() => false);
const made: Art[] = [];

beforeEach(() => {
  setGround(FLAT_GROUND);
  MATERIAL_SNOW.value = 1;
});
afterEach(() => {
  MATERIAL_SNOW.value = 0;
  FIGURE_TIME.walk = 1;
  for (const art of made.splice(0)) art.dispose();
});

/** Row 0 of `species` walks `metres` along +z at x = 0; the prints `art` leaves. */
function walk(art: Art, metres: number, { species = SPECIES.person as number, sight = IN_SIGHT, feetY = 0, age = 30 } = {}): Print[] {
  made.push(art);
  const prints: Print[] = [];
  const poses = createCrowdPoses(1);
  art.steps = new CrowdSteps(1, { agains: 0, print: (kind) => void prints.push({ kind, x: FOOTPRINT[FP.x]!, z: FOOTPRINT[FP.z]!, long: FOOTPRINT[FP.long]!, side: FOOTPRINT[FP.side]!, walked: poses.z[0]! }) }, 1);
  poses.shown[0] = 1;
  poses.look[0] = species << LOOK.speciesShift;
  poses.age[0] = age;
  poses.speed[0] = PACE;
  poses.feetY[0] = feetY;
  for (let z = 0; z < metres; z += PACE / FRAME_HZ) {
    poses.z[0] = z;
    poses.stride[0] = z * STRIDE_RADIANS_PER_METRE;
    art.update(poses, 0, 0, sight, 1 / FRAME_HZ);
  }
  return prints;
}

const TURN = new THREE.Vector3();
/** Where the sole of the dummy's foot `part` is, seen from above. */
const soleOf = (art: CivilianArt, part: number, rest: THREE.Vector3): number => (art.partPoint(0, part, rest, TURN) ? TURN.z : NaN);

/** Somebody `age` years old walks `metres` near the lens: how far (m) each foot went over the ground each time it was down flat, and how far apart (m) the prints of one foot lie. */
function feetOf(age: number, metres: number, { pace = PACE, activity = ACTIVITY.none as number } = {}): { slid: number[]; apart: number[]; stride: number } {
  const art = new CivilianArt(1, 1);
  made.push(art);
  const poses = createCrowdPoses(1);
  poses.shown[0] = 1;
  poses.age[0] = age;
  poses.speed[0] = pace;
  poses.activity[0] = activity;
  poses.activityLeft[0] = ACTIVITY_OPEN_ENDED;
  const prints: { side: number; z: number }[] = [];
  art.steps = new CrowdSteps(1, { agains: 0, print: () => void prints.push({ side: FOOTPRINT[FP.side]!, z: FOOTPRINT[FP.z]! }) }, 1);
  const slid: number[] = [];
  const down = [NaN, NaN];
  const stride = sizeOf(poses, 0) / STRIDE_RADIANS_PER_METRE;
  for (let z = 0; z < metres; z += pace / FRAME_HZ) {
    poses.z[0] = z;
    poses.stride[0] = z / stride;
    art.update(poses, 0, 0, IN_SIGHT, 1 / FRAME_HZ);
    for (let foot = 0; foot < 2; foot++) {
      const at = soleOf(art, 10 + foot, new THREE.Vector3(foot === 0 ? -0.09 : 0.09, 0, 0.1));
      // From a stand her stride only grows in over the first metre.
      const isFlat = TURN.y < FLAT && z > 1;
      if (!isFlat) down[foot] = NaN;
      else if (Number.isNaN(down[foot]!)) slid.push(0);
      if (isFlat && Number.isNaN(down[foot]!)) down[foot] = at;
      else if (isFlat) slid.push(Math.max(slid.pop()!, Math.abs(at - down[foot]!)));
    }
  }
  const apart = [-1, 1].flatMap((side) => {
    const own = prints.filter((print) => print.side === side && print.z > 1);
    return own.slice(1).map((print, at) => print.z - own[at]!.z);
  });
  return { slid, apart, stride: stride * 2 * Math.PI };
}

describe("given people of every size who walk past the lens", () => {
  // mutation: sed -i 's/ \/ (strideQuery\[STRIDE_LENGTH\]! \* pose.size);/ \/ strideQuery[STRIDE_LENGTH]!;/' src/game/present/civilian-anim-smoothing.ts
  it("when a child of 6 walks 3 m, or a toddler, a teenager, a grown-up or an old man does, then a foot that is down moves less than 3 cm over the ground, and each step prints once", () => {
    for (const age of [6, 3, 13, 30, 90]) {
      const { slid, apart, stride } = feetOf(age, 4);
      expect(slid.length, `${age} years: times a foot was down`).toBeGreaterThan(3);
      expect(Math.max(...slid), `${age} years: the furthest a foot slid (m)`).toBeLessThan(0.03);
      expect(apart.length, `${age} years: prints of a foot after its first`).toBeGreaterThan(1);
      for (const metres of apart) expect(metres, `${age} years: from a foot's print to its next (m)`).toBeGreaterThan(stride / 2);
    }
  });
});

/** She walks `metres` with the game at `rate` of the wall's clock, moved by the city's own steps, paused for `pause` frames every 10 cm: the prints past her first metre. */
function atRate(slots: number, rate: number, pause: number, metres = 2.6): { side: number; z: number }[] {
  const art = new CivilianArt(slots, 1);
  made.push(art);
  const poses = createCrowdPoses(1);
  poses.shown[0] = 1;
  poses.age[0] = 30;
  poses.speed[0] = PACE;
  const prints: { side: number; z: number }[] = [];
  art.steps = new CrowdSteps(1, { agains: 0, print: () => void prints.push({ side: FOOTPRINT[FP.side]!, z: FOOTPRINT[FP.z]! }) }, slots);
  let pausedAt = 0;
  const cityStep = PACE / FRAME_HZ;
  for (let gone = 0; gone < metres; gone += cityStep * rate) {
    const z = Math.floor(gone / cityStep + 1e-6) * cityStep;
    poses.z[0] = z;
    poses.stride[0] = z * STRIDE_RADIANS_PER_METRE;
    FIGURE_TIME.walk = rate;
    art.update(poses, 0, 0, IN_SIGHT, 1 / FRAME_HZ);
    if (pause === 0 || z < pausedAt + 0.1) continue;
    pausedAt = z;
    FIGURE_TIME.walk = 0;
    for (let frame = 0; frame < pause; frame++) art.update(poses, 0, 0, IN_SIGHT, 1 / FRAME_HZ);
  }
  return prints.filter((print) => print.z > 1);
}

describe("given somebody who walks past while the game is slowed or paused", () => {
  // mutation: sed -i 's/ \* FIGURE_TIME.walk;/;/' src/game/present/snow-steps.ts
  // mutation: sed -i 's/ \* FIGURE_TIME.walk);/);/' src/game/present/civilian-art.ts
  it("when it goes at the crash's 0.032 of its pace, or stops for half a second every 10 cm, then she leaves no print she does not leave at full pace, near or far", () => {
    for (const slots of [1, 0]) {
      const who = slots === 1 ? "near" : "far";
      const full = atRate(slots, 1, 0);
      expect(full.length, `${who}: steps at full pace`).toBeGreaterThan(1);
      for (const [name, rate, pause] of [["slowed", 0.032, 0], ["paused", 1, 60]] as const) {
        const prints = atRate(slots, rate, pause);
        expect(prints.length, `${who}, ${name}: prints`).toBe(full.length);
        for (const [step, print] of prints.entries()) {
          expect(print.side, `${who}, ${name}: the foot of step ${step}`).toBe(full[step]!.side);
          expect(Math.abs(print.z - full[step]!.z), `${who}, ${name}: step ${step} from where it lies at full pace (m)`).toBeLessThan(0.05);
        }
      }
    }
  });
});

describe("given a resident without a body who walks 6 m through snow", () => {
  // mutation: sed -i 's/^    this.treadSnow(this.steps, poses, count, held);/    void held;/' src/game/present/civilian-art.ts
  // mutation: sed -i 's/^    const right = foot === 0 ? 1 : -1;/    const right = 1;/' src/game/present/snow-steps.ts
  it("when she is drawn as a dummy, as a far figure, or looked away from, then her feet leave prints left and right, a step apart", () => {
    for (const [name, art, sight] of [["a dummy", new CivilianArt(1, 1), IN_SIGHT], ["a figure", new CivilianArt(0, 1), IN_SIGHT], ["unseen", new CivilianArt(1, 1), NOBODY_SEEN]] as const) {
      const prints = walk(art, 6, { sight });
      expect(prints.length, `${name}: prints`).toBeGreaterThanOrEqual(6);
      for (const [at, print] of prints.entries()) {
        expect(print.kind, `${name}: a shoe`).toBe(KIND.shoe);
        expect(print.side, `${name}: print ${at}'s side`).toBe(Math.sign(-print.x));
        if (at === 0) continue;
        // A dummy's feet are eased into the walk from where she stood: her first step is as short as it is drawn.
        if (at === 1) continue;
        expect(print.side, `${name}: the other foot`).toBe(-prints[at - 1]!.side);
        const step = print.z - prints[at - 1]!.z;
        expect(step, `${name}: step ${at} (m)`).toBeGreaterThan(0.6);
        expect(step, `${name}: step ${at} (m)`).toBeLessThan(0.9);
      }
    }
  });

  // mutation: sed -i 's/^const PLANTED_SPEED = 0.35;/const PLANTED_SPEED = 9;/' src/game/present/snow-steps.ts
  it("when a print is laid, then the dummy's own foot comes to stand on it", () => {
    const art = new CivilianArt(1, 1);
    const stands: number[] = [];
    const seen = new THREE.Vector3(0.09, 0.0, 0.095);
    let last = NaN;
    const update = art.update.bind(art);
    art.update = (...args) => {
      update(...args);
      const z = soleOf(art, 11, seen);
      if (Math.abs(z - last) < 0.002) stands.push(z);
      last = z;
    };
    const lefts = walk(art, 6).filter((print) => print.side === -1).slice(1, -1);
    expect(lefts.length, "left prints").toBeGreaterThan(1);
    for (const print of lefts) expect(Math.min(...stands.map((z) => Math.abs(z - print.z))), `print at ${print.z.toFixed(2)} m to the foot that stood`).toBeLessThan(0.06);
  });

  // mutation: sed -i 's/ LANDS\[LANDS_AT.ahead\]! - since;/ LANDS[LANDS_AT.ahead]!;/' src/game/present/snow-steps.ts
  it("when the screen draws 12 frames a second, then a far walker's steps lie where they do at 120", () => {
    const at = (hz: number): number[] => {
      const art = new CivilianArt(0, 1);
      made.push(art);
      const prints: number[] = [];
      art.steps = new CrowdSteps(1, { agains: 0, print: () => void prints.push(FOOTPRINT[FP.z]!) });
      const poses = createCrowdPoses(1);
      poses.shown[0] = 1;
      poses.age[0] = 30;
      poses.speed[0] = PACE;
      for (let z = 0; z < 6; z += PACE / hz) {
        poses.z[0] = z;
        poses.stride[0] = z * STRIDE_RADIANS_PER_METRE;
        art.update(poses, 0, 0, IN_SIGHT, 1 / hz);
      }
      return prints;
    };
    const [slow, smooth] = [at(12), at(120)];
    expect(slow.length, "steps").toBeGreaterThan(5);
    for (const [step, z] of slow.entries()) expect(Math.abs(z - smooth[step]!), `step ${step} (m)`).toBeLessThan(0.02);
  });

  // mutation: sed -i 's/^    const size = sizeOf(poses, row);/    const size = 1;/' src/game/present/snow-steps.ts
  it("when she is a child, then her prints are shorter than a grown-up's", () => {
    const [child] = walk(new CivilianArt(0, 1), 3, { age: 7 });
    const [grown] = walk(new CivilianArt(0, 1), 3);
    expect(child!.long / grown!.long).toBeLessThan(0.85);
  });

  // mutation: sed -i 's/^    if (feetY - QUERY\[PQ_Y\]! <= OFF_GROUND + TOLD\[THICK\]!) this.lay(foot, kind);/    this.lay(foot, kind);/' src/game/present/snow-steps.ts
  // mutation: sed -i 's/^    if (_at.y - under - QUERY\[PQ_Y\]! - TOLD\[PAVED\]! > DOWN) return;/    void under;/' src/game/present/snow-steps.ts
  // mutation: sed -i 's/^    if (MATERIAL_SNOW.value > 0) {/    if (MATERIAL_SNOW.value >= 0) {/' src/game/present/snow-steps.ts
  it("when she walks a floor 0.9 m up, or no snow lies, then she leaves none, posed or far", () => {
    for (const slots of [0, 1]) {
      expect(walk(new CivilianArt(slots, 1), 4, { feetY: 0.9 }), `${slots} posed, on a floor`).toHaveLength(0);
      MATERIAL_SNOW.value = 0;
      expect(walk(new CivilianArt(slots, 1), 4), `${slots} posed, on bare ground`).toHaveLength(0);
      MATERIAL_SNOW.value = 1;
    }
  });
});

const NAMES = Object.keys(ACTIVITY) as ActivityName[];
/** Seconds an activity is watched for. */
const WATCHED = 4;
/** What else a person can be while she does it: how fast she goes, how high a seat is over her feet, laid flat. */
const STATES = {
  "standing": { speed: 0, seat: 0, lying: 0 },
  "walking": { speed: PACE, seat: 0, lying: 0 },
  "shuffling along in a queue": { speed: 0.3, seat: 0, lying: 0 },
  "on a bench": { speed: 0, seat: 0.45, lying: 0 },
  "laid flat": { speed: 0, seat: 0, lying: 1 },
  "carried along, her legs still": { speed: 0, seat: 0, lying: 0, carried: 1 },
} as const;

/** One person whose drawn feet are read back: which of them stood in the snow, and whether a print lies under each that did. */
class Watched {
  readonly prints: Print[] = [];
  /** Per time a drawn foot stood down in the snow for `STOOD_FRAMES`, how far (m) the nearest print is from it then. */
  readonly stood: number[] = [];
  readonly poses = createCrowdPoses(1);
  readonly printer = { agains: 0, print: (kind: number) => void this.prints.push({ kind, x: FOOTPRINT[FP.x]!, z: FOOTPRINT[FP.z]!, long: FOOTPRINT[FP.long]!, side: FOOTPRINT[FP.side]!, walked: 0 }) };
  private readonly art: CivilianArt;
  private readonly was = [new THREE.Vector3(NaN), new THREE.Vector3(NaN)];
  private readonly still = [0, 0];

  private readonly state: { speed: number; seat: number; lying: number; carried?: number };

  constructor(slots: number, activity: number, state: { speed: number; seat: number; lying: number; carried?: number }) {
    this.state = state;
    this.art = new CivilianArt(slots, 1);
    made.push(this.art);
    this.art.steps = new CrowdSteps(1, this.printer, slots);
    const { poses } = this;
    poses.shown[0] = 1;
    poses.age[0] = 30;
    poses.activity[0] = activity;
    poses.speed[0] = state.speed;
    poses.surfaceY[0] = state.seat;
    poses.lying[0] = state.lying;
  }

  watch(seconds: number, clip: number): void {
    const { poses, state } = this;
    for (let t = 0; t < seconds; t += 1 / FRAME_HZ) {
      const z = (state.carried === undefined ? state.speed : 1) * t;
      poses.z[0] = z;
      poses.stride[0] = state.speed * t * STRIDE_RADIANS_PER_METRE;
      poses.activityClock[0] = clip > 0 ? t % clip : t;
      poses.activityLeft[0] = clip > 0 ? clip - (t % clip) : ACTIVITY_OPEN_ENDED;
      this.art.update(poses, 0, 0, IN_SIGHT, 1 / FRAME_HZ);
      for (const foot of [0, 1]) this.look(foot);
    }
  }

  /** Whether the foot has stood in the snow long enough now that it must have left a print. */
  private look(foot: number): void {
    const STOOD_FRAMES = 12;
    const side = foot === 0 ? -1 : 1;
    const heel = new THREE.Vector3();
    const toe = new THREE.Vector3();
    if (!this.art.partPoint(0, 10 + foot, heel.set(side * 0.09, 0, -0.03), heel) || !this.art.partPoint(0, 10 + foot, toe.set(side * 0.09, 0, 0.2), toe)) return;
    const at = heel.clone().lerp(toe, 0.5);
    const isStill = Math.min(heel.y, toe.y) < 0.03 && at.distanceTo(this.was[foot]!) < 0.002;
    this.was[foot]!.copy(at);
    this.still[foot] = isStill ? this.still[foot]! + 1 : 0;
    if (this.still[foot] === STOOD_FRAMES) this.stood.push(Math.min(...this.prints.map((print) => Math.hypot(print.x - at.x, print.z - at.z))));
  }
}

describe("given one person in the snow, for every activity there is and every state she can be in", () => {
  // mutation: sed -i 's/^      if (moved < planted) this.plant(first, foot, mesh, index);/      if (moved < planted \&\& (poses.activity[row]! === 0 || speed > 1)) this.plant(first, foot, mesh, index);/' src/game/present/snow-steps.ts
  // mutation: sed -i 's/^const SAME_SPOT = 0.12;/const SAME_SPOT = 0.6;/' src/game/present/snow-steps.ts
  it("when she is posed, then under each drawn foot that stands in the snow lies its print, and nobody stamps on the spot", () => {
    const missed: string[] = [];
    let stood = 0;
    for (const [state, how] of Object.entries(STATES)) {
      for (const name of NAMES) {
        const one = new Watched(1, ACTIVITY[name], how);
        one.watch(WATCHED, ACTIVITY_SECONDS[name]);
        stood += one.stood.length;
        const far = Math.max(0, ...one.stood);
        if (far > 0.14) missed.push(`${name}, ${state}: ${far.toFixed(2)} m from a foot to the nearest print`);
        const soles = one.prints.filter((print) => print.kind === KIND.shoe).length;
        if (soles > WATCHED * 8) missed.push(`${name}, ${state}: ${soles} soles in ${WATCHED} s`);
        made.pop()!.dispose();
      }
    }
    expect(stood, "control: feet that stood").toBeGreaterThan(NAMES.length * 2);
    expect(missed.join("\n")).toBe("");
  });

  // mutation: sed -i 's/^    if (speed < SETTLE_UNDER || .*/    if (speed < SETTLE_UNDER \&\& poses.activity[row] === 0) {/' src/game/present/snow-steps.ts
  // mutation: sed -i 's/^    if (poses.lying\[row\] === 1) {/    if (false) {/' src/game/present/snow-steps.ts
  it("when she is drawn with no posed feet, then she leaves both soles wherever she stands or sits, her back where she lies, and what she is about changes nothing", () => {
    for (const [state, how] of Object.entries(STATES)) {
      const seen = new Map<string, string>();
      for (const name of NAMES) {
        const one = new Watched(0, ACTIVITY[name], how);
        one.watch(WATCHED, ACTIVITY_SECONDS[name]);
        seen.set(one.prints.map((print) => `${print.kind} ${print.x.toFixed(2)} ${print.z.toFixed(2)}`).join("|"), name);
        const sides = new Set(one.prints.map((print) => print.side));
        const isRight = how.lying === 1 ? one.prints.length === 1 && one.prints[0]!.kind === KIND.box : sides.size === 2 && one.prints.every((print) => print.kind === KIND.shoe);
        expect(isRight, `${name}, ${state}: ${one.prints.length} prints`).toBe(true);
        made.pop()!.dispose();
      }
      expect([...seen.values()].join(), `${state}: one trail, whatever she does`).toBe([...seen.values()][0]);
    }
  });

  // mutation: sed -i 's/^    TOLD\[THICK\] = PARTS\[TORSO\].h\[2\] \* size;/    TOLD[THICK] = 0;/' src/game/present/snow-steps.ts
  it("when a guest is told the middle of her torso, 0.12 m up, then she who lies there prints; on a stretcher 0.24 m up she does not", () => {
    for (const [up, prints] of [[0.12, 1], [0.24, 0]] as const) {
      const one = new Watched(0, ACTIVITY.none, STATES["laid flat"]);
      one.poses.feetY[0] = up;
      one.watch(1, 0);
      expect(one.prints.length, `${up} m up`).toBe(prints);
    }
  });

  // mutation: sed -i 's/^    if (_at.y - TOLD\[FEET_AT\]! < LOW_TORSO/    if (_at.y - TOLD[FEET_AT]! < 0/' src/game/present/snow-steps.ts
  it("when she is posed asleep on the ground, then her body presses, and when she is up again nothing of it does", () => {
    const one = new Watched(1, ACTIVITY.asleep, STATES["laid flat"]);
    const ofHerBody = () => one.prints.filter((print) => print.kind !== KIND.shoe).length;
    one.watch(1, 0);
    expect(ofHerBody(), "prints of her body").toBeGreaterThan(3);
    one.poses.lying[0] = 0;
    one.poses.activity[0] = ACTIVITY.none;
    one.watch(2, 0);
    const lain = ofHerBody();
    one.printer.agains++;
    one.watch(1, 0);
    expect(ofHerBody(), "none anew though the map lost them").toBe(lain);
  });
});

describe("given a resident whom the eye comes near, leaves, or who is put elsewhere", () => {
  /** She walks 6 m, and at every `every` m the eye comes near or leaves; the prints, and which were laid while she was not posed. */
  function flickering(every: number): { prints: Print[]; far: Print[] } {
    const art = new CivilianArt(1, 1);
    const update = art.update.bind(art);
    const farAt = new Set<number>();
    art.update = (poses, x, z, sight, dt) => {
      // Past where anybody is drawn: out of sight alone she keeps her dummy a while.
      const away = Math.floor(poses.z[0]! / every) % 2 === 0 ? 0 : 1000;
      update(poses, x + away, z, sight, dt);
      if (art["slotOf"][0]! < 0) farAt.add(poses.z[0]!);
    };
    const prints = walk(art, 6);
    return { prints, far: prints.filter((print) => farAt.has(print.walked)) };
  }

  // mutation: sed -i 's/ LANDS\[LANDS_AT.ahead\]! - since;/ LANDS[LANDS_AT.ahead]!;/' src/game/present/snow-steps.ts
  it("when she goes from posed to far and back again and again, then no step is missing from her trail, no foot prints in its own print, and what she leaves far lies where a far walker's steps always land", () => {
    const landings = walk(new CivilianArt(0, 1), 6).map((print) => print.z);
    let laidFar = 0;
    for (const every of [0.4, 0.55, 0.7, 0.85, 1, 1.3, 1.7]) {
      const { prints, far } = flickering(every);
      laidFar += far.length;
      for (const print of far) expect(Math.min(...landings.map((z) => Math.abs(z - print.z))), `${every} m: the print at ${print.z.toFixed(2)} m to a landing (m)`).toBeLessThan(0.05);
      expect(prints.length, `${every} m: prints`).toBeGreaterThanOrEqual(6);
      // Along the trail, not in the order they came: her rear foot may print after the one ahead of it.
      const trail = [...prints].sort((a, b) => a.z - b.z);
      for (const [at, print] of trail.slice(1).entries()) expect(print.z - trail[at]!.z, `${every} m: from print ${at} of the trail to the next (m)`).toBeLessThan(1.3);
      for (const side of [-1, 1]) {
        const foot = trail.filter((print) => print.side === side);
        for (const [at, print] of foot.slice(1).entries()) expect(Math.hypot(print.x - foot[at]!.x, print.z - foot[at]!.z), `${every} m: foot ${side}, from its print ${at} to the next (m)`).toBeGreaterThan(0.12);
      }
    }
    expect(laidFar, "control: prints laid far").toBeGreaterThan(10);
  });

  // mutation: sed -i 's/^    if (speed < SETTLE_UNDER || .*/    if (speed < SETTLE_UNDER) {/' src/game/present/snow-steps.ts
  it("when she waits at a curb while the city still says she walks, then she leaves both soles where she stands, and a screen that draws the city's step twice makes no standing print of it", () => {
    const art = new CivilianArt(0, 1);
    made.push(art);
    const prints: number[] = [];
    art.steps = new CrowdSteps(1, { agains: 0, print: () => void prints.push(FOOTPRINT[FP.z]!) });
    const poses = createCrowdPoses(1);
    poses.shown[0] = 1;
    poses.age[0] = 30;
    poses.speed[0] = PACE;
    for (let frame = 0; frame < 240; frame++) {
      const z = (Math.min(120, Math.floor(frame / 2) * 2) * PACE) / FRAME_HZ;
      poses.z[0] = z;
      poses.stride[0] = z * STRIDE_RADIANS_PER_METRE;
      art.update(poses, 0, 0, IN_SIGHT, 1 / FRAME_HZ);
      if (frame === 119) expect(prints.length, "while she walks 2.8 m, a print a step").toBeLessThanOrEqual(5);
    }
    expect(prints.filter((z) => Math.abs(z - poses.z[0]!) < 0.35).length, "prints where she waits").toBeGreaterThanOrEqual(2);
  });

  // mutation: sed -i 's/^      this.isAgain = agains !== this.agains;/      this.isAgain = false;/' src/game/present/snow-steps.ts
  it("when the map loses her prints while she stands, then she stands in them again, posed or far, and else not", () => {
    for (const slots of [0, 1]) {
      const art = new CivilianArt(slots, 1);
      made.push(art);
      const printer = { agains: 0, count: 0, print: () => void printer.count++ };
      art.steps = new CrowdSteps(1, printer, slots);
      const poses = createCrowdPoses(1);
      poses.shown[0] = 1;
      poses.age[0] = 30;
      const frames = (count: number): number => {
        const from = printer.count;
        for (let f = 0; f < count; f++) art.update(poses, 0, 0, IN_SIGHT, 1 / FRAME_HZ);
        return printer.count - from;
      };
      expect(frames(100), `${slots} posed: her soles`).toBeGreaterThanOrEqual(2);
      expect(frames(300), `${slots} posed: standing on`).toBe(0);
      printer.agains++;
      expect(frames(100), `${slots} posed: after the loss`).toBe(2);
    }
  });
});

describe("given an animal of every species there is", () => {
  // mutation: sed -i 's/^      if (this.settles(first, posture)) this.settleAnimal(poses, row, first, shape, posture);/      void posture;/' src/game/present/snow-steps.ts
  it("when it stands still, sits, or has lain down, seen or not, then its four paws are in the snow, and lying its body too", () => {
    for (const [name, species] of Object.entries(SPECIES)) {
      if (species === SPECIES.person) continue;
      for (const [state, clock] of [["sitting", 0], ["lying", 1e4]] as const) {
        for (const sight of [IN_SIGHT, NOBODY_SEEN]) {
          const art = new AnimalArt(1);
          made.push(art);
          const kinds: number[] = [];
          art.steps = new CrowdSteps(1, { agains: 0, print: (kind) => void kinds.push(kind) });
          const poses = createCrowdPoses(1);
          poses.shown[0] = 1;
          poses.look[0] = species << LOOK.speciesShift;
          poses.activityClock[0] = clock;
          for (let f = 0; f < 120; f++) art.update(poses, 0, 0, sight, 1 / FRAME_HZ);
          expect(kinds.filter((kind) => kind === KIND.paw).length, `${name}, ${state}: paws`).toBe(4);
          expect(kinds.length, `${name}, ${state}: and its body`).toBe(5);
        }
      }
    }
  });
});

describe("given a dog and a cat who walk 4 m through snow", () => {
  // mutation: sed -i 's/^    this.treadSnow(this.steps, poses, 0, .*/    void 0;/' src/game/present/animal-art.ts
  // mutation: sed -i 's/(paw === 0 || paw === 3 ? 0.25 : -0.25)/0.25/' src/game/present/snow-steps.ts
  it("when seen or not, then each stride leaves four paw prints, two on either side, the diagonal pairs half a stride apart", () => {
    for (const [name, species] of [["dog", SPECIES.dog], ["cat", SPECIES.cat]] as const) {
      const shape = ANIMAL_SHAPES[species]!;
      for (const sight of [IN_SIGHT, NOBODY_SEEN]) {
        const prints = walk(new AnimalArt(1), 4, { species, sight });
        const strides = 4 / shape.stride;
        expect(prints.length, `${name}: prints`).toBeGreaterThanOrEqual(4 * Math.floor(strides) - 4);
        expect(prints.length, `${name}: prints`).toBeLessThanOrEqual(4 * Math.ceil(strides) + 4);
        expect(prints.every((print) => print.kind === KIND.paw), `${name}: paws`).toBe(true);
        const lefts = prints.filter((print) => print.x > 0);
        expect(Math.abs(lefts.length * 2 - prints.length), `${name}: as many on either side`).toBeLessThanOrEqual(2);
        const landings = [...new Set(prints.map((print) => print.walked))];
        for (const landing of landings) expect(prints.filter((print) => print.walked === landing).length, `${name}: paws that land at ${landing.toFixed(2)} m`).toBe(2);
        for (const [at, landing] of landings.slice(1).entries()) expect(landing - landings[at]!, `${name}: from one pair to the other (m)`).toBeCloseTo(shape.stride / 2, 1);
      }
    }
  });
});
