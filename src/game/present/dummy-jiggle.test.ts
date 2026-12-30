import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { FRAME_HZ } from "../kernel/constants.ts";
import { JEANS, OUTFIT, type DriverLook } from "./driver-look.ts";
import { BODY_VERTICES, bodyIndex } from "./dummy-bodies.ts";
import { BUST } from "./dummy-fit.ts";
import { KINDS_ATTRIBUTE, ORBS_AT, ROLE, SITE, SITES } from "./dummy-rig.ts";
import { PARTS } from "./ragdoll-body.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";
import { FIGURE_TIME, figureFrame, presentedRate } from "./dummy-jiggle.ts";

const WOMAN: DriverLook = { woman: true, shirt: 0x7b4fa6, pants: JEANS, hair: 0xb5532a, hat: null, mustache: false };
const MAN: DriverLook = { ...WOMAN, woman: false };
const FRAME = 1 / FRAME_HZ;
/** The jolt: every part dropped this far (m) in one frame, the torso's knock in a fall. */
const DROP = 0.1;
/** Her bust trails a jolt by at least this much (m) a frame later, also out from her chest, where flesh gives the least; a rigid vertex moves with its bone to within float noise. */
const TRAILS = 0.003;
const RIGID = 1e-6;
/** A bounce overshoots the rest point by at least this much (m), and has settled within this long (s). */
const OVERSHOOT = 0.001;
const SETTLED_BY = 5;
/** Her back: a torso vertex this high (m) with no share of either orb, the rear-most. */
const BACK_FROM = 1.1;
const BACK_TO = 1.3;
/** A jolt (m) small enough that the bounce stays inside its reach, so gravity's asymmetry shows rather than the clamp's symmetry. */
const NUDGE = 0.02;
/** The least and the most a jolt swings her bust (m): seen at a glance, and never off her chest. */
const SWINGS = [0.02, 0.045] as const;
/** The third peak's share of the first, the dome's mid-ring share of its apex's motion, and the orbs' closing slack (m). */
const MASS_SHARE = 0.7;
const SEPARATION_SLACK = 0.004;
/** The throw's spin (rad/s) and the band (m) a spinning bust may stray within (it rides the rig). */
const SPIN = 16;
const SPIN_MOST = 0.02;
const SPIN_LEAST = 0.005;
/** How many times the evenly stepped speed a slow-mo bust may peak at. */
const SPEED_SPIKE = 2;
/** How closely a spinning bust's offset agrees between 60 and 144 Hz stepping (a share of it): the poses are sampled, so the orb sees chords of the turn, not its arc. */
const RATE_AGREES = 0.2;

/** Her left orb's widest offset (m) and direction reversals through a second of `SPIN` about `axis`, stepped at `hz`, and the speed (m/s) its anchor travels. */
function spinning(axis: THREE.Vector3, hz: number): { widest: number; flips: number; speed: number } {
  const mesh = new DummyMesh(1);
  mesh.dress(0, false, WOMAN);
  const rows = mesh["rows"] as Float32Array;
  let [widest, flips] = [0, 0];
  const last = [0, 0, 0];
  for (let n = 0; n < hz; n++) {
    stand(mesh, new THREE.Quaternion().setFromAxisAngle(axis, (SPIN * n) / hz), 0);
    mesh.jiggle(1 / hz);
    if (n < SPIN_UP_S * hz) continue;
    const lag = new THREE.Vector3(rows[ORBS_AT * 4], rows[ORBS_AT * 4 + 1], rows[ORBS_AT * 4 + 2]);
    widest = Math.max(widest, lag.length());
    for (let c = 0; c < 3; c++) {
      const v = lag.getComponent(c);
      if (Math.abs(v) > 1e-4) {
        if (last[c]! * v < 0) flips++;
        last[c] = v;
      }
    }
  }
  const radius = new THREE.Vector3(-BUST.x, BUST.y, (BUST.wall + BUST.tip) / 2).sub(new THREE.Vector3(...PARTS[0]!.c));
  return { widest, flips, speed: SPIN * radius.length() };
}
const SIM_EVERY = 4;

/** The peak speed (m/s) of her left orb over her chest through a 2 Hz bob whose sim advances one whole frame every `SIM_EVERY` frames, jiggled at `rateOf(frame)` of wall time. */
function slowmoPeakSpeed(rateOf: (frame: number) => number, every = SIM_EVERY): number {
  const mesh = new DummyMesh(1);
  mesh.dress(0, false, WOMAN);
  const rows = mesh["rows"] as Float32Array;
  let [simTime, last, peak] = [0, NaN, 0];
  for (let n = 0; n < 5 * FRAME_HZ; n++) {
    if (n % every === 0) simTime += FRAME * every * SLOWMO;
    const bob = 0.06 * Math.sin(2 * Math.PI * 2 * simTime);
    stand(mesh, new THREE.Quaternion(), bob);
    FIGURE_TIME.scale = rateOf(n);
    mesh.jiggle(FRAME);
    const orb = rows[ORBS_AT * 4 + 1]!;
    if (n > FRAME_HZ && Number.isFinite(last)) peak = Math.max(peak, Math.abs(orb - last) / FRAME);
    last = orb;
  }
  return peak;
}
/** Seconds a spinning torso takes to be followed (its spin rate is averaged over them). */
const SPIN_UP_S = 0.33;
/** The downward excursion over the upward one for the same jolt: about 2:1, dampened by gravity but still a bounce. */
const ASYMMETRY_MIN = 1.6;
const ASYMMETRY_MAX = 2.4;
/** The slow-mo's time scale, and the least an inverted orb hangs below its anchor (m). */
const SLOWMO = 0.25;
const SAGS = 0.004;
/** The bust's old projection (m) before the owner's 1.28x, and how closely the baked shape follows its targets (m). */
const OLD_PROJECTION = 0.078;
const SIZE_TOLERANCE = 0.003;
/** Her breast tip's height (m) standing with the 6 mm sag (the rounder dome's tip vertex), and the footprint's old reach (m). */
const SAGGED_PEAK_Y = 1.2481;
const OLD_FOOTPRINT = 0.13;
/** Her dome's centre height (m): the measured breast peak's, `BUST_SAG` lower. */
const DOME_Y = 1.2439;

/** Slot 0's most forward breast vertex standing at rest, after seconds of jiggle (`live`) or none (a figure that never jiggles). */
function standingTip(live: boolean): THREE.Vector3 {
  const mesh = new DummyMesh(1);
  mesh.dress(0, false, WOMAN);
  stand(mesh, new THREE.Quaternion(), 0);
  if (live) for (let t = 0; t < SETTLED_BY * FRAME_HZ; t++) mesh.jiggle(FRAME);
  const at = new THREE.Vector3();
  mesh.posed(0, landmarks(mesh).tip, at);
  return at;
}
/** Every part of slot 0 standing, turned by `turn` about the torso's centre, then dropped `drop` m. */
function stand(mesh: DummyMesh, turn: THREE.Quaternion, drop: number): void {
  const torso = new THREE.Vector3(...PARTS[0]!.c);
  for (const [k, part] of PARTS.entries()) {
    const at = new THREE.Vector3(...part.c).sub(torso).applyQuaternion(turn).add(torso);
    mesh.pose(0, k, at.setY(at.y - drop), turn);
  }
}

/** Vertices by their share of the left orb's lag: her breast's front (`tip`, her body's own), and her back (none). */
function landmarks(mesh: DummyMesh): { tip: number; back: number } {
  const kinds = mesh.geometry.getAttribute(KINDS_ATTRIBUTE);
  const shape = mesh.geometry.getAttribute("shapeWoman");
  let [tip, back] = [0, -1];
  for (let i = 0; i < BODY_VERTICES; i++) {
    // Many share the whole lag: her breast's front is the foremost of them.
    if (kinds.getZ(i) > kinds.getZ(tip) || (kinds.getZ(i) === kinds.getZ(tip) && shape.getZ(i) > shape.getZ(tip))) tip = i;
    const isBack = kinds.getZ(i) === 0 && kinds.getW(i) === 0 && shape.getY(i) > BACK_FROM && shape.getY(i) < BACK_TO;
    if (isBack && (back < 0 || shape.getZ(i) < shape.getZ(back))) back = i;
  }
  return { tip, back };
}

/** The clock is every figure's: a row that slowed it leaves it running for the next. */
afterEach(() => {
  FIGURE_TIME.scale = 1;
  FIGURE_TIME.sways = true;
  FIGURE_TIME.eye.set(0, 0, 0);
  FIGURE_TIME.wind.set(0, 0);
});

/** Slot 0 dressed as `look`, at rest under `turn`, then jolted down `drop` m (up if negative) at presented-time `rate`: vertex `i`'s offset (m, world) from where its bones alone put it, a frame at a time for `seconds`. */
function jolted(look: DriverLook, turn: THREE.Quaternion, i: number, seconds: number, drop = DROP, rate = 1): THREE.Vector3[] {
  const mesh = new DummyMesh(1);
  FIGURE_TIME.scale = rate;
  mesh.dress(0, false, look);
  stand(mesh, turn, 0);
  const rigid = new THREE.Vector3();
  expect(mesh.posed(0, i, rigid), `vertex ${i} is drawn`).toBeTruthy();
  // Placed at the first frame, still at the second.
  for (let frame = 0; frame < 2; frame++) mesh.jiggle(FRAME);
  rigid.y -= drop;
  stand(mesh, turn, drop);
  return Array.from({ length: Math.round(seconds / FRAME) }, () => {
    mesh.jiggle(FRAME);
    const at = new THREE.Vector3();
    mesh.posed(0, i, at);
    return at.sub(rigid);
  });
}

/** The highest and lowest y offset (m) over `offsets`. */
function extremes(offsets: THREE.Vector3[]): { up: number; down: number } {
  const ys = offsets.map((o) => o.y);
  return { up: Math.max(...ys), down: -Math.min(...ys) };
}

describe("given a woman's bust riding her torso as two cosmetic particles", () => {
  const { tip, back } = landmarks(new DummyMesh(1));
  const upright = new THREE.Quaternion();

  it("when her torso drops in one frame, then her bust trails it, bounces past its rest and settles back onto it, while her back rides the torso rigidly", () => {
    const offsets = jolted(WOMAN, upright, tip, SETTLED_BY);
    expect(offsets[0]!.y, `her bust trails the drop by ${offsets[0]!.y.toFixed(4)} m a frame later`).toBeGreaterThan(TRAILS);
    const lowest = Math.min(...offsets.map((o) => o.y));
    expect(lowest, `it bounces ${(-lowest).toFixed(4)} m past its rest`).toBeLessThan(-OVERSHOOT);
    expect(offsets.at(-1)!.length(), `${SETTLED_BY} s later it is ${offsets.at(-1)!.length().toExponential(1)} m off its rest`).toBeLessThan(RIGID);
    const backs = jolted(WOMAN, upright, back, FRAME * 3);
    expect(Math.max(...backs.map((o) => o.length())), "her back rides the torso").toBeLessThan(RIGID);
  });

  it("when she lies on her back and drops, then her bust trails upward in the world: the lag is in the torso's own frame, turned with it", () => {
    const onHerBack = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    // Lying, it has sunk a little already: the drop's own part is what it adds to that.
    const [dropped, still] = [DROP, 0].map((drop) => jolted(WOMAN, onHerBack, tip, FRAME, drop)[0]!.y);
    expect(dropped! - still!, `her bust trails the drop by ${(dropped! - still!).toFixed(4)} m upward`).toBeGreaterThan(TRAILS);
  });

  it("when a man's torso drops the same way, then the vertex that is her breast rides his torso rigidly: only a woman's bust bounces", () => {
    const offsets = jolted(MAN, upright, tip, FRAME * 10);
    expect(Math.max(...offsets.map((o) => o.length())), "his chest rides the torso").toBeLessThan(RIGID);
  });

  it("when her torso is jolted up and then an equal amount down, then gravity dampens the upward excursion to about half the downward one, not to nothing", () => {
    const [fall, jump] = [extremes(jolted(WOMAN, upright, tip, SETTLED_BY, NUDGE)), extremes(jolted(WOMAN, upright, tip, SETTLED_BY, -NUDGE))];
    const ratio = fall.down / jump.up;
    expect(ratio > ASYMMETRY_MIN && ratio < ASYMMETRY_MAX, `down ${fall.down.toFixed(4)} m vs up ${jump.up.toFixed(4)} m: ${ratio.toFixed(2)}:1`).toBeTruthy();
  });

  it("when she stands untouched, then her bust stays exactly where her torso carries it: gravity's sag is already in her shape", () => {
    const offsets = jolted(WOMAN, upright, tip, SETTLED_BY, 0);
    expect(Math.max(...offsets.map((o) => o.length())), "no sag beyond her rest pose").toBeLessThan(RIGID);
  });

  it("when her torso takes the jolt, then her bust swings by two to four and a half centimetres: plain to see, and never off her chest", () => {
    const { up, down } = extremes(jolted(WOMAN, upright, tip, SETTLED_BY));
    const peak = Math.max(up, down);
    expect(peak > SWINGS[0] && peak < SWINGS[1], `peak ${peak.toFixed(4)} m`).toBeTruthy();
  });

  it("when the sim runs at a quarter speed, then the same wall time sees the bust swing slower", () => {
    const lowestAt = (rate: number): number => {
      const ys = jolted(WOMAN, upright, tip, SETTLED_BY, NUDGE, rate).map((o) => o.y);
      return ys.indexOf(Math.min(...ys));
    };
    expect(lowestAt(SLOWMO), `lowest at frame ${lowestAt(SLOWMO)} slowed, ${lowestAt(1)} at full speed`).toBeGreaterThan(3 * lowestAt(1));
  });

  it("when she hangs upside down, then her orbs sag toward the ground, below where her torso carries them", () => {
    const upsideDown = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
    const settled = jolted(WOMAN, upsideDown, tip, SETTLED_BY, 0).at(-1)!;
    expect(settled.y, `her orb hangs ${settled.y.toFixed(4)} m from its anchor`).toBeLessThan(-SAGS);
  });

  it("when she stands, then her bust stands 1.28^(1/3) x the old 7.8 cm out of her chest, its footprint grown with it so it stays a round dome", () => {
    const out = standingTip(false).z - BUST.wall;
    expect(Math.abs(out - OLD_PROJECTION * 1.28 ** (1 / 3)), `her bust stands ${out.toFixed(4)} m out of her chest`).toBeLessThan(SIZE_TOLERANCE);
    expect(Math.abs(BUST.r - OLD_FOOTPRINT * 1.28 ** (1 / 3)), `its footprint reaches ${BUST.r.toFixed(4)} m`).toBeLessThan(1e-9);
  });

  it("when her bust is knocked once, then it swings back once, clearly, the next swing is under a third of that, and a second and a half later it is still: weight, not rubber", () => {
    const ys = jolted(WOMAN, upright, tip, SETTLED_BY).map((o) => o.y);
    const [knocked, back, again] = ys.flatMap((y, i) => (i > 0 && i < ys.length - 1 && Math.abs(y) > Math.abs(ys[i - 1]!) && Math.abs(y) >= Math.abs(ys[i + 1]!) ? [y] : []));
    expect(knocked, "the knock leaves it behind, up (m)").toBeGreaterThan(0.01);
    expect(back, "it swings back past where it rests (m)").toBeLessThan(-0.02);
    expect(Math.abs(again!), "the next swing (m)").toBeLessThan(-back! / 3);
    expect(Math.max(...ys.slice(1.5 * FRAME_HZ).map(Math.abs)), "after a second and a half (m)").toBeLessThan(0.001);
  });

  it("when her torso is jolted, then a vertex on the dome's flank, half way up it, moves most of what its apex does: the dome moves as a mass, not as a tip", () => {
    const kinds = new DummyMesh(1).geometry.getAttribute(KINDS_ATTRIBUTE);
    const shape = new DummyMesh(1).geometry.getAttribute("shapeWoman");
    let ring = 0;
    for (let i = 0; i < BODY_VERTICES; i++) {
      const [left, right] = [Math.hypot(shape.getX(i) + BUST.x, shape.getY(i) - BUST.y), Math.hypot(shape.getX(i) - BUST.x, shape.getY(i) - BUST.y)];
      const [across, share] = left < right ? [left, kinds.getZ(i)] : [right, kinds.getW(i)];
      const height = (shape.getZ(i) - BUST.wall) / (BUST.tip - BUST.wall);
      if (across > 0.3 * BUST.r && across < 0.6 * BUST.r && height > 0.3 && height < 0.6) ring = Math.max(ring, share);
    }
    const apex = Math.max(kinds.getZ(tip), kinds.getW(tip));
    expect(ring, `the mid ring takes ${ring.toFixed(2)} of the apex's ${apex.toFixed(2)}`).toBeGreaterThanOrEqual(apex * MASS_SHARE);
  });

  it("when her torso is shaken hard from side to side, then her two orbs never come closer than their rest separation less the slack", () => {
    const mesh = new DummyMesh(1);
    mesh.dress(0, false, WOMAN);
    const rows = mesh["rows"] as Float32Array;
    let closest = Infinity;
    for (let n = 0; n < 3 * FRAME_HZ; n++) {
      const swing = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.5 * Math.sin(n * FRAME * 14));
      for (const [k, part] of PARTS.entries()) mesh.pose(0, k, new THREE.Vector3(...part.c).add(new THREE.Vector3(0.04 * Math.sin(n * FRAME * 20), 0, 0)), swing);
      mesh.jiggle(FRAME);
      closest = Math.min(closest, rows[(ORBS_AT + 1) * 4]! - rows[ORBS_AT * 4]!);
    }
    expect(closest, `the orbs' offsets close by ${(-closest).toFixed(4)} m`).toBeGreaterThanOrEqual(-SEPARATION_SLACK - 1e-6);
  });

  it("when the sim steps one whole step every fourth frame at a quarter time scale, then the engine's rate keeps her bust's speed near the evenly stepped run's, where the old per-frame ratio (1, 0, 0, 0) quadrupled it", () => {
    const dense = slowmoPeakSpeed(() => SLOWMO, 1);
    const [engine, perFrame] = [slowmoPeakSpeed(() => presentedRate(null, FRAME, SLOWMO, 1)), slowmoPeakSpeed((n) => presentedRate(n % SIM_EVERY === 0 ? FRAME : 0, FRAME, SLOWMO, 1))];
    expect(perFrame, `the old ratio peaks at ${perFrame.toFixed(4)} m/s against ${dense.toFixed(4)}`).toBeGreaterThan(SPEED_SPIKE * dense);
    expect(engine, `the engine's rate peaks at ${engine.toFixed(4)} m/s against ${dense.toFixed(4)}`).toBeLessThanOrEqual(SPEED_SPIKE * dense);
  });

  it("when a thrown torso spins at 16 rad/s about its long axis and about its sideways axis, then her bust trails the chest calmly at any frame rate: a small visible offset, no flapping faster than 3 Hz, the same at 60 and 144 Hz", () => {
    for (const axis of [new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0)]) {
      const [slow, fast] = [spinning(axis, 60), spinning(axis, 144)];
      for (const run of [slow, fast]) {
        expect(run.widest < SPIN_MOST && run.widest > SPIN_LEAST, `about (${axis.toArray()}) her bust strays ${run.widest.toFixed(4)} m, wanted between ${SPIN_LEAST} and ${SPIN_MOST} m`).toBeTruthy();
        expect(run.flips, `about (${axis.toArray()}) her bust reverses ${run.flips} times in a second`).toBeLessThanOrEqual(6);
      }
      expect(Math.abs(slow.widest - fast.widest), `60 Hz strays ${slow.widest.toFixed(4)} m, 144 Hz ${fast.widest.toFixed(4)} m (about ${(1000 * slow.widest / slow.speed).toFixed(1)} and ${(1000 * fast.widest / fast.speed).toFixed(1)} ms behind the chest)`).toBeLessThanOrEqual(RATE_AGREES * slow.widest);
    }
  });

  it("when she stands untouched, then a live ragdoll's settled bust matches the instanced figure's, and hangs the gravity sag under her measured breast peak", () => {
    const [live, figure] = [standingTip(true), standingTip(false)];
    expect(live.distanceTo(figure), `the live bust is ${live.distanceTo(figure).toFixed(4)} m from the figure's`).toBeLessThan(SIZE_TOLERANCE);
    expect(Math.abs(figure.y - SAGGED_PEAK_Y), `her breast peak stands at ${figure.y.toFixed(4)} m`).toBeLessThan(SIZE_TOLERANCE);
    expect(Math.abs(BUST.y - DOME_Y), `her dome centres at ${BUST.y.toFixed(5)} m`).toBeLessThan(1e-6);
  });
});

const HEAVY: DriverLook = { ...MAN, portly: true };
const SUIT: DriverLook = { ...MAN, outfit: OUTFIT.SUIT };
const GIRL: DriverLook = { ...WOMAN, age: 17 };
/** The marks word's lowest four bits all but the top: the heaviest build (`writePerson`). */
const HEAVIEST = 7;
const UPRIGHT = new THREE.Quaternion();
const ON_HER_BACK = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
const FACE_DOWN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
const HEAD_DOWN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);

/** The lag (m, torso frame) of `site` in slot 0's row. */
const lagOf = (mesh: DummyMesh, site: number): THREE.Vector3 => new THREE.Vector3().fromArray(mesh["rows"], (ORBS_AT + site) * 4);

/** How the torso moves: how far (m) off its stand at `t` s, and its turn. */
type Motion = (t: number) => { off: THREE.Vector3; turn: THREE.Quaternion };
const paced = (speed: number, steps: number, rise: number): Motion => (t) => ({ off: new THREE.Vector3(0, rise * Math.cos(2 * Math.PI * steps * t), speed * t), turn: UPRIGHT });
const WALK = paced(1.4, 1.9, 0.018);
const RUN = paced(3.5, 2.9, 0.045);
/** He falls a metre and lands. */
const LANDS_AT = 0.45;
const LANDING: Motion = (t) => ({ off: new THREE.Vector3(0, -4.9 * Math.min(t, LANDS_AT) ** 2, 0), turn: UPRIGHT });
const TUMBLE: Motion = (t) => ({ off: new THREE.Vector3(0, 6 * t - 4.9 * t * t, 12 * t), turn: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 5 * t) });
const HANGS: Motion = () => ({ off: new THREE.Vector3(), turn: HEAD_DOWN });
const STANDS: Motion = () => ({ off: new THREE.Vector3(), turn: UPRIGHT });

/** `look` in slot 0 through `seconds` of `motion` at `hz` frames a second, the eye beside it: `read` after every frame. */
function moved(look: DriverLook, motion: Motion, seconds: number, read: (mesh: DummyMesh, t: number) => void, hz: number = FRAME_HZ, scale = 1): DummyMesh {
  const mesh = new DummyMesh(1);
  mesh.dress(0, false, look);
  const torso = new THREE.Vector3(...PARTS[0]!.c);
  FIGURE_TIME.scale = scale;
  for (let n = 0; n < Math.round((seconds * hz) / scale); n++) {
    const t = (n / hz) * scale;
    const { off, turn } = motion(t);
    for (const [k, part] of PARTS.entries()) mesh.pose(0, k, new THREE.Vector3(...part.c).sub(torso).applyQuaternion(turn).add(torso).add(off), turn);
    FIGURE_TIME.eye.copy(off);
    mesh.jiggle(1 / hz);
    read(mesh, t);
  }
  return mesh;
}

/** The farthest (m) each site lagged through `motion`, its first second left out when it repeats. */
function widest(look: DriverLook, motion: Motion, from = 0, hz: number = FRAME_HZ, scale = 1): number[] {
  const most = new Array<number>(SITES).fill(0);
  moved(look, motion, 2, (mesh, t) => {
    if (t >= from) for (let site = 0; site < SITES; site++) most[site] = Math.max(most[site]!, lagOf(mesh, site).length());
  }, hz, scale);
  return most;
}

describe("given people whose hair, jackets and flesh ride their torsos as particles", () => {
  it("when a woman and a girl of 17 walk and run, then their long hair swings a centimetre or more at a walk and farther at a run, and a man's does not", () => {
    for (const look of [WOMAN, GIRL]) {
      const [walk, run] = [widest(look, WALK, 1)[SITE.HAIR]!, widest(look, RUN, 1)[SITE.HAIR]!];
      expect(walk, "walking (m)").toBeGreaterThan(0.01);
      expect(run, "running (m)").toBeGreaterThan(1.5 * walk);
    }
    expect(widest(MAN, RUN)[SITE.HAIR], "a man's (m)").toBe(0);
  });

  it("when a girl of 17, a boy and a heavy child run, land and are thrown, then nothing of their bodies moves on its own", () => {
    for (const look of [GIRL, { ...GIRL, woman: false }, { ...GIRL, woman: false, marks: HEAVIEST }, { ...GIRL, marks: HEAVIEST }])
      for (const motion of [RUN, LANDING, TUMBLE]) {
        const most = widest(look, motion);
        expect(Math.max(most[SITE.LEFT_BUST]!, most[SITE.RIGHT_BUST]!, most[SITE.BELLY]!), "flesh (m)").toBe(0);
      }
    expect(widest({ ...GIRL, age: 18, marks: HEAVIEST }, LANDING)[SITE.BELLY], "control: at 18 (m)").toBeGreaterThan(0.01);
  });

  it("when a heavy man, a stout one and a slim one land from a metre, then a heavy belly gives two centimetres or more in one short wave and a slim one half a centimetre at most", () => {
    for (const look of [HEAVY, { ...MAN, marks: HEAVIEST }]) {
      const after: number[] = [];
      moved(look, LANDING, 2, (mesh, t) => {
        if (t > LANDS_AT) after.push(lagOf(mesh, SITE.BELLY).y);
      });
      const [lowest, back] = [Math.min(...after), Math.max(...after)];
      expect(lowest, "down (m)").toBeLessThan(-0.02);
      expect(back, "and back up (m)").toBeLessThan(0.25 * -lowest);
      expect(Math.max(...after.slice(FRAME_HZ / 2).map(Math.abs)), "half a second later (m)").toBe(0);
    }
    expect(widest(MAN, LANDING)[SITE.BELLY], "slim (m)").toBeLessThan(0.005);
  });

  it("when anybody walks calmly, then no belly moves by as much as half a millimetre", () => {
    for (const look of [WOMAN, HEAVY, { ...WOMAN, marks: HEAVIEST }]) expect(widest(look, WALK, 1)[SITE.BELLY], "belly (m)").toBeLessThan(5e-4);
  });

  it("when a grown woman walks, runs and lands from a metre, then her bust rises and falls two centimetres or more with her steps, farther at a run and farthest in the landing, and a man's chest and a girl's of 17 do not", () => {
    /** How far (m) her left orb travels up and down through `motion` from its second second on, or from the start. */
    const travel = (look: DriverLook, motion: Motion, from: number): number => {
      const ys: number[] = [];
      moved(look, motion, 3, (mesh, t) => {
        if (t >= from) ys.push(lagOf(mesh, SITE.LEFT_BUST).y);
      });
      return Math.max(...ys) - Math.min(...ys);
    };
    const [walk, run, landing] = [travel(WOMAN, WALK, 1), travel(WOMAN, RUN, 1), travel(WOMAN, LANDING, 0)];
    expect(walk, "at a walk (m)").toBeGreaterThan(0.02);
    expect(run, "at a run (m)").toBeGreaterThan(1.2 * walk);
    expect(landing, "landing (m)").toBeGreaterThan(1.2 * run);
    for (const look of [MAN, GIRL]) for (const motion of [WALK, RUN, LANDING]) expect(travel(look, motion, 0), "nobody else's (m)").toBe(0);
  });

  it("when a woman and a man in a suit hang head down, then her hair and his jacket's skirt hang toward the ground, over twenty and six centimetres", () => {
    const [her, him] = [moved(WOMAN, HANGS, 4, () => {}), moved(SUIT, HANGS, 4, () => {})];
    // Up the torso is down in the world.
    expect(lagOf(her, SITE.HAIR).y, "hair (m)").toBeGreaterThan(0.2);
    expect(lagOf(him, SITE.HEM).y, "skirt (m)").toBeGreaterThan(0.06);
  });

  it("when a woman hangs head down, then the ends of her hair hang unevenly, one side of her head to the next by six centimetres or more, and all of them past her brow", () => {
    const her = moved(WOMAN, HANGS, 4, () => {});
    const [kinds, rest] = [her.geometry.getAttribute(KINDS_ATTRIBUTE), her.geometry.getAttribute("position")];
    /** The lowest point (m, world) of the hair on each eighth of the way round her head. */
    const ends = new Array<number>(8).fill(Infinity);
    const at = new THREE.Vector3();
    for (let v = BODY_VERTICES; v < kinds.count; v++) {
      if (Math.floor(kinds.getZ(v) / 2) !== SITE.HAIR - SITE.LEFT_BUST || !her.posed(0, v, at)) continue;
      const eighth = Math.min(7, Math.floor((Math.atan2(rest.getX(v), rest.getZ(v)) / Math.PI + 1) * 4));
      ends[eighth] = Math.min(ends[eighth]!, at.y);
    }
    const brow = new THREE.Vector3();
    her.partPoint(0, 1, new THREE.Vector3(0, 1.68, 0.08), brow);
    const said = ends.map((y) => y.toFixed(3)).join(", ");
    expect(Math.max(...ends) - Math.min(...ends), `ends at ${said} m`).toBeGreaterThan(0.06);
    expect(Math.max(...ends), `ends at ${said} m, her brow at ${brow.y.toFixed(3)}`).toBeLessThan(brow.y);
  });

  it("when the picture cuts to a woman who lies, a man face down in a suit and a woman who stands in a storm, then hair and skirt hang as they rest from the first frame, a stopped one too, and stay within a centimetre", () => {
    const lies = (turn: THREE.Quaternion): Motion => () => ({ off: new THREE.Vector3(), turn });
    for (const [who, look, site, turn, wind] of [
      ["lying", WOMAN, SITE.HAIR, ON_HER_BACK, 0],
      ["face down", SUIT, SITE.HEM, FACE_DOWN, 0],
      ["in a storm", WOMAN, SITE.HAIR, UPRIGHT, 12],
    ] as const) {
      FIGURE_TIME.wind.set(wind, 0);
      const lags: THREE.Vector3[] = [];
      moved(look, lies(turn), 1, (mesh) => lags.push(lagOf(mesh, site)));
      expect(lags[0]!.length(), `${who}: off the upright shape in the first frame (m)`).toBeGreaterThan(0.02);
      expect(Math.max(...lags.map((lag) => lag.distanceTo(lags[0]!))), `${who}: moved in the first second (m)`).toBeLessThan(0.01);
      const stopped = new DummyMesh(1);
      stopped.dress(0, false, look);
      stand(stopped, turn, 0);
      FIGURE_TIME.scale = 0;
      stopped.jiggle(FRAME);
      expect(lagOf(stopped, site).distanceTo(lags[0]!), `${who}: a stopped clip's first frame against a running one's (m)`).toBeLessThan(1e-6);
    }
  });

  it("when one frame of a run takes 100 ms, then hair and jacket swing at most a third farther than in an even run, wherever in the stride it comes", () => {
    const camera = new THREE.PerspectiveCamera(50);
    /** The farthest (m) `site` lags in a second of a run after two seconds of it, and after a slow frame if `slowAfter` frames more are named. */
    const farthest = (look: DriverLook, site: number, slowAfter: number | null): number => {
      const mesh = new DummyMesh(1);
      mesh.dress(0, false, look);
      const lengths = [...new Array<number>(2 * FRAME_HZ + (slowAfter ?? 0)).fill(FRAME), ...(slowAfter === null ? [] : [0.1]), ...new Array<number>(FRAME_HZ).fill(FRAME)];
      let [t, most] = [0, 0];
      for (const [n, dt] of lengths.entries()) {
        t += dt;
        const { off } = RUN(t);
        for (const [k, part] of PARTS.entries()) mesh.pose(0, k, new THREE.Vector3(...part.c).add(off), UPRIGHT);
        camera.position.copy(off);
        camera.updateMatrixWorld();
        figureFrame(dt, 1, camera);
        Reflect.apply(mesh.onBeforeRender, mesh, []);
        if (n >= 2 * FRAME_HZ) most = Math.max(most, lagOf(mesh, site).length());
      }
      return most;
    };
    for (const [what, look, site] of [["hair", WOMAN, SITE.HAIR], ["skirt", SUIT, SITE.HEM]] as const) {
      const even = farthest(look, site, null);
      const slow = Math.max(...Array.from({ length: 10 }, (_, k) => farthest(look, site, 2 * k)));
      expect(even, `control: ${what} in an even run (m)`).toBeGreaterThan(0.02);
      expect(slow, `${what} with a slow frame (m), ${even.toFixed(3)} without`).toBeLessThan(1.34 * even);
    }
  });

  it("when they run, land and are thrown at 60 and at 144 Hz and at a quarter speed, then everything swings as far, within a twentieth", () => {
    for (const look of [WOMAN, HEAVY])
      for (const [name, motion] of Object.entries({ RUN, LANDING, TUMBLE })) {
        const usual = widest(look, motion);
        for (const [hz, scale] of [[144, 1], [60, 0.25]] as const) {
          const other = widest(look, motion, 0, hz, scale);
          for (const [site, most] of usual.entries()) expect(Math.abs(other[site]! - most), `${name}, site ${site} at ${hz} Hz, ${scale} of full speed: ${other[site]} m against ${most}`).toBeLessThanOrEqual(0.05 * most + 5e-4);
        }
      }
  });

  it("when they come to rest, standing or lying, then no frame asks for an upload, and who stands has nothing out of place", () => {
    const landed = moved({ ...WOMAN, marks: HEAVIEST }, LANDING, 5, () => {});
    const lying = moved({ ...WOMAN, marks: HEAVIEST }, (t) => ({ off: new THREE.Vector3(), turn: UPRIGHT.clone().slerp(ON_HER_BACK, Math.min(1, t / 0.3)) }), 5, () => {});
    for (const [how, mesh] of Object.entries({ landed, lying })) {
      let asked = 0;
      // The springs alone: her blinks ask too.
      for (let n = 0; n < FRAME_HZ; n++) asked += Number(mesh["soft"].step(mesh["rows"], 0, 1, true));
      expect(asked, `${how}: uploads asked for in a second of rest`).toBe(0);
    }
    for (let site = 0; site < SITES; site++) expect(lagOf(landed, site).length(), `site ${site} (m)`).toBe(0);
    expect(lagOf(lying, SITE.HAIR).length(), "control: hair falls back as she lies (m)").toBeGreaterThan(0.02);
  });

  it("when a heavy man's and a heavy woman's flesh is thrown about, then the volume in their skin stays within 2 % of standing", () => {
    const index = bodyIndex();
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    /** The signed volume (m³) in slot 0's skin, less the torso's own way (`off`). */
    const volumeOf = (mesh: DummyMesh, off: THREE.Vector3): number => {
      let six = 0;
      for (let t = 0; t < index.length; t += 3) {
        mesh.posed(0, index[t]!, a);
        mesh.posed(0, index[t + 1]!, b);
        mesh.posed(0, index[t + 2]!, c);
        six += a.sub(off).dot(b.sub(off).cross(c.sub(off)));
      }
      return six / 6;
    };
    for (const look of [HEAVY, { ...WOMAN, marks: HEAVIEST }])
      for (const motion of [LANDING, TUMBLE]) {
        let [still, worst, frame, most] = [0, 0, 0, 0];
        moved(look, motion, 0.6, (mesh, t) => {
          if (frame++ === 0) still = volumeOf(mesh, motion(t).off);
          most = Math.max(most, lagOf(mesh, SITE.BELLY).length());
          if (frame % 4 === 0) worst = Math.max(worst, Math.abs(volumeOf(mesh, motion(t).off) / still - 1));
        });
        expect(most, "control: how far the belly went (m)").toBeGreaterThan(0.002);
        expect(worst, "the farthest off standing").toBeLessThan(0.02);
      }
  });

  it("when she runs far from the eye, on a phone, or as the street's coarse body, then nothing of her sways; coming nearer, it grows from nothing", () => {
    const hairAt = (metres: number, prepare: (mesh: DummyMesh) => void = () => {}): number => {
      let most = 0;
      const mesh = new DummyMesh(1);
      prepare(mesh);
      mesh.dress(0, false, WOMAN);
      for (let n = 0; n < 2 * FRAME_HZ; n++) {
        const { off } = RUN(n * FRAME);
        for (const [k, part] of PARTS.entries()) mesh.pose(0, k, new THREE.Vector3(...part.c).add(off), UPRIGHT);
        FIGURE_TIME.eye.copy(off).add(new THREE.Vector3(metres, 0, 0));
        mesh.jiggle(FRAME);
        most = Math.max(most, lagOf(mesh, SITE.HAIR).length());
      }
      return most;
    };
    const [near, nearer, edge, far] = [2, 9, 11.3, 12].map((metres) => hairAt(metres));
    expect(near, "2 m off (m)").toBeGreaterThan(nearer!);
    expect(edge, "where it starts (m)").toBeLessThan(0.02 * near!);
    expect(far, "12 m off (m)").toBe(0);
    expect(hairAt(2, (mesh) => (mesh.rigid = true)), "the coarse body").toBe(0);
    FIGURE_TIME.sways = false;
    expect(hairAt(2), "a phone").toBe(0);
  });

  it("when a frame draws her shadow, her picture and her reflection, then she is stepped once, before the first, and again only in the next frame", () => {
    const mesh = moved(WOMAN, RUN, 1, () => {});
    const steps = (): number => {
      const before = mesh["dolls"].version;
      for (const pass of ["onBeforeShadow", "onBeforeRender", "onBeforeRender"] as const) Reflect.apply(mesh[pass], mesh, []);
      return mesh["dolls"].version - before;
    };
    const camera = new THREE.PerspectiveCamera(50);
    camera.position.copy(FIGURE_TIME.eye);
    camera.updateMatrixWorld();
    figureFrame(FRAME, 1, camera);
    expect(steps(), "the frame's").toBe(1);
    expect(steps(), "drawn again").toBe(0);
    figureFrame(FRAME, 1, camera);
    expect(steps(), "the next frame's").toBe(1);
  });

  it("when a woman, a girl of 17 and a girl of nine lie face down, on their backs and on their sides in a storm, then their hair is still, none of it stands higher than the top of the head and none of it sinks into the ground", () => {
    const ON_HER_SIDE = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
    const at = new THREE.Vector3();
    for (const [who, look] of [["a woman", WOMAN], ["17", GIRL], ["nine", { ...GIRL, age: 9 }]] as const)
      for (const [how, turn] of [["face down", FACE_DOWN], ["on her back", ON_HER_BACK], ["on her side", ON_HER_SIDE]] as const) {
        FIGURE_TIME.wind.set(6, 0);
        const lags: THREE.Vector3[] = [];
        const her = moved(look, () => ({ off: new THREE.Vector3(), turn }), 10, (mesh) => lags.push(lagOf(mesh, SITE.HAIR)));
        const said = `${who}, ${how}`;
        expect(Math.max(...lags.map((lag) => lag.distanceTo(lags[0]!))), `${said}: her hair moved in ten seconds (m)`).toBeLessThan(0.001);
        const kinds = her.geometry.getAttribute(KINDS_ATTRIBUTE);
        const [head, loose] = [[] as number[], [] as number[]];
        for (let v = 0; v < kinds.count; v++) if (her.geometry.getAttribute("position").getY(v) > 1.4 && her.posed(0, v, at)) (kinds.getX(v) === ROLE.LOCKS && kinds.getZ(v) > 0 ? loose : head).push(at.y);
        expect(loose.length, `${said}: control: hair that hangs`).toBeGreaterThan(100);
        // Her whole hair is 2 cm thick over her head.
        expect(Math.max(...loose), `${said}: her hair's highest point (m), her head's ${Math.max(...head).toFixed(3)}`).toBeLessThan(Math.max(...head) + 0.02);
        // The roots right under her skull lie as deep as the scalp beside them.
        const ground = her.partPoint(0, 1, new THREE.Vector3(...PARTS[1]!.c), at).y - PARTS[1]!.h[2];
        expect(Math.min(...loose), `${said}: its lowest (m), the ground at ${ground.toFixed(3)}`).toBeGreaterThan(ground - 0.01);
      }
  });

  it("when a storm blows at a woman who stands still, then her hair streams with the wind; in a car it does not", () => {
    FIGURE_TIME.wind.set(6, 0);
    const outdoors = moved(WOMAN, STANDS, 3, () => {});
    const inCar = new DummyMesh(1);
    inCar.outdoors = false;
    inCar.dress(0, false, WOMAN);
    stand(inCar, UPRIGHT, 0);
    for (let n = 0; n < FRAME_HZ; n++) inCar.jiggle(FRAME);
    FIGURE_TIME.wind.set(0, 0);
    expect(lagOf(outdoors, SITE.HAIR).x, "with the wind (m)").toBeGreaterThan(0.02);
    expect(lagOf(inCar, SITE.HAIR).length(), "in a car (m)").toBe(0);
  });
});
