import * as THREE from "three";
import { blankNearest, Faces, facesInView, type Triangles, trianglesOf } from "../kernel/surface-faces.test-util.ts";
import { calibrate, readFit, type Reading, Uncalibrated, UnreadFit } from "../kernel/surface-fit.test-util.ts";
import { PANEL_GRAIN, PANEL_RULE, type Shown, shownThrough, type ThroughRule } from "../kernel/surface-view.test-util.ts";
import type { DetachPart } from "./car-core.ts";
import { INNER_PANEL, PRIMER_ATTRIBUTE } from "./constants.ts";
import type { DeformableCar } from "./car.ts";
import type { CarStyleId } from "./car-variants.ts";
import { drawnGeometry } from "./drawn-body.test-util.ts";
import { type Bare, bareOf, openingUnder, type Spot, standsBefore } from "./fit-inside.test-util.ts";
import { carInFitState, type ReadState } from "./fit-states.test-util.ts";
import { type Eyes, FIT_KINDS, type Held, NO_SURFACE, pinnedCm2, type Shape, type SurfaceName, surfaceShape } from "./fit-table.test-util.ts";
import { type Fault, LAMP_FAULTS, LAMP_LAYERS, type LampReading, lampFaults, panelTriangles } from "./lamp-cover.test-util.ts";
import { PART_KIND, PartSeat } from "./part-geometry.ts";

/** A panel swung further than this (rad) stands open. */
const SHUT = 0.02;
/** Half the width (cm) a cover's top edge is read over, and how far (m) under it a surface must lie to be coming through it: a lid or panel over the edge overhangs it, as on a real car. */
const SPAN = 150;
const EDGE = 0.003;
/** A panel's face with body skin this near (m) before it as built is a skirt or a jamb, never seen. */
const BEFORE = 0.06;
/** An axis is looked along when at least this share of the surface under a part faces its way. */
const FACES_IT = 0.2;
/** A push bar's tubes are a few pixels wide: only their very outline is left out. */
const TUBE_RULE: ThroughRule = { ...PANEL_RULE, inside: 1 };
/** A face that looks out of the car's end by more than this (cosine) is its nose or tail, an inner panel's or a return's is not; one under this (m²) tells no height, its normal swings with every dent. */
const LOOKS_OUT = 0.3;
const TELLS_M2 = 1e-5;
/** What the game may hold a grille or a plate by (`fitting-hold.ts`): never the hood, though its lip can be nearer. */
const HOLDS: readonly string[] = ["body", "front cover", "rear cover", "boot lid"] satisfies SurfaceName[];
/** The measure of what stands inside the shell is right when a part pushed this far (m) out of it shows this much (cm²); that of an opening when what fills it, dropped its own height, bares at least this share of it. */
const PUSHED_M = 0.4;
const PUSHED_CM2 = 50;
const DROPPED_SHARE = 0.8;
/** A lamp's lens among its layers. */
const LENS_LAYER = LAMP_LAYERS.indexOf("lens");
/** A point in every car's cabin (car frame, m): a pane or its trim looks away from it. */
const CABIN = new THREE.Vector3(0, 0.9, 0);

/** The outside eyes on a bumper, a panel or a lamp: degrees round from straight ahead of the car, and degrees up. */
const AZIMUTHS = [-90, -65, -40, -20, 0, 20, 40, 65, 90];
const ELEVATIONS = [-10, 0, 15, 30];
const fan = (end: "front" | "rear"): [number, number][] => AZIMUTHS.flatMap((azimuth) => ELEVATIONS.map((elevation): [number, number] => [end === "front" ? azimuth : 180 - azimuth, elevation]));
const EYES: Record<Exclude<Eyes, "lamp" | "facing" | null>, readonly (readonly [azimuth: number, elevation: number])[]> = {
  front: fan("front"),
  rear: fan("rear"),
  hood: [[0, 85], [0, 45], [60, 45], [-60, 45], [0, 20]],
  trunk: [[180, 85], [180, 45], [120, 45], [-120, 45], [180, 10]],
  doorL: [[-90, 10], [-90, 40], [-60, 10], [-120, 10]],
  doorR: [[90, 10], [90, 40], [60, 10], [120, 10]],
};

/** What shows through a part from its worst eye: how much now, how far (cm) it stands before the part, how much from there as built, and how much of it is the part's fault (`FitRow.most` is a limit on that). `what`: which of a lamp's faults it is. */
interface Through {
  what: string;
  cm2: number;
  by: number;
  built: number;
  fault: number;
  at: readonly number[];
  toEye: readonly number[];
}

/** The first word of a row's note where the part was there and could not be read. */
export const UNREAD = "NOT READ";
export const UNCALIBRATED = "NOT CALIBRATED";

/** One part of one car in one state. `note`: why it was not read. */
interface FitRow {
  style: CarStyleId;
  state: ReadState;
  kind: string;
  part: string;
  on: string;
  source: string | null;
  note: string;
  /** Its reading: furthest out and in (cm), how far it floats, how far it has moved off or into its surface since built; null for a row of show-through alone. */
  fit: Pick<Reading, "out" | "in" | "float" | "moved" | "read" | "past" | "hidden" | "hiddenBy" | "collapsed" | "setIn"> | null;
  through: Through | null;
  /** How far (cm) it is off its surface: floating as built, moved since; 0 for a part built to fold onto it. */
  off: number;
  /** The most (cm²) a row lets show through it. */
  most: number | null;
}

/** The height of a part's top edge at each centimetre across the car. */
function topEdge(part: Triangles): (x: number) => number {
  const tops = new Float64Array(2 * SPAN + 1).fill(-Infinity);
  for (let t = 0; t < part.length; t += 9) {
    for (let k = 0; k < 3; k++) {
      const [i, j] = [t + k * 3, t + ((k + 1) % 3) * 3];
      const [x0, x1] = [part[i]! * 100 + SPAN, part[j]! * 100 + SPAN];
      for (let x = Math.ceil(Math.min(x0, x1)); x <= Math.max(x0, x1); x++) tops[x] = Math.max(tops[x]!, THREE.MathUtils.lerp(part[i + 1]!, part[j + 1]!, x1 === x0 ? 0 : (x - x0) / (x1 - x0)));
    }
  }
  return (x) => tops[Math.round(x * 100) + SPAN] ?? -Infinity;
}

/** Whether `part` hangs open by its hinge. A door jammed ajar by its hinge's crush does with its latch shut. */
const swung = (part: DetachPart): boolean => part.swing !== null && Math.max(part.swing.theta, part.hinge === "door" ? part.hingeT * part.swing.spec.jam : 0) > SHUT;

/** The axes the surface under a part faces along. */
function axesOf({ normals, samples }: Reading): THREE.Vector3[] {
  const shares = new Float64Array(6);
  let whole = 0;
  for (let k = 0; k < samples.area.length; k++) {
    const n = [0, 1, 2].map((axis) => normals[k * 3 + axis]!);
    const axis = n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs)));
    if (n[axis] === 0) continue;
    shares[axis * 2 + (n[axis]! > 0 ? 0 : 1)]! += samples.area[k]!;
    whole += samples.area[k]!;
  }
  return Array.from(shares.keys()).filter((k) => shares[k]! >= FACES_IT * whole).map((k) => new THREE.Vector3().setComponent(k >> 1, k % 2 === 0 ? 1 : -1));
}

/** The worst of `shown`, each beside what showed there as built. `whole`: all that shows is a fault, as through a part that covers its surface; else only what is more than as built. */
function worstOf(shown: readonly { now: Shown; built: number; toEye: THREE.Vector3; what?: string }[], whole: boolean): Through {
  const all = shown.map(({ now: { cm2, at, by }, built, toEye, what = "" }) => ({ what, cm2, by, built, fault: whole ? cm2 : Math.max(0, cm2 - built), at: at?.toArray() ?? [], toEye: toEye.toArray() }));
  return all.reduce((most, one) => (one.fault > most.fault || (one.fault === most.fault && one.cm2 > most.cm2) ? one : most));
}

/** `part` as built on `on`, by the first way it can be calibrated: over the nearest face, or, for what stands in an opening (whose edge is nearest it), as let in; a sheet as let in first. */
function builtReading(part: Triangles, on: readonly Faces[], over: readonly Faces[], { foot, sheet }: Held): Reading {
  let fault: unknown = null;
  for (const setIn of sheet ? [CABIN, null] : foot ? [null, CABIN] : [null]) {
    try {
      const reading = readFit(part, on, { over, foot, setIn });
      calibrate(part, reading, (moved, since) => readFit(moved, on, { over, since, least: 0 }));
      return reading;
    } catch (error) {
      if (!(error instanceof Uncalibrated || error instanceof UnreadFit)) throw error;
      fault ??= error;
    }
  }
  throw fault;
}

/** The way a sheet looks on the whole, out of the car. */
function outOf(sheet: Triangles): THREE.Vector3 {
  const [tri, n, p, out] = [new THREE.Triangle(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let t = 0; t < sheet.length; t += 9) {
    tri.a.fromArray(sheet, t);
    tri.b.fromArray(sheet, t + 3);
    tri.c.fromArray(sheet, t + 6);
    tri.getNormal(n);
    out.addScaledVector(n, n.dot(tri.getMidpoint(p).sub(CABIN)) < 0 ? -tri.getArea() : tri.getArea());
  }
  return out.normalize();
}

/** A car read as it is drawn: every part of it that sits on something, over what the table says it sits on. */
export class CarFit {
  readonly style: CarStyleId;
  readonly state: ReadState;
  readonly held: readonly Held[];
  private readonly car: DeformableCar;
  /** The body's own skin: what the panels hide of it is drawn sunk under them, out of sight, and no part follows that. */
  private readonly skin: THREE.BufferGeometry;
  private readonly inverse: THREE.Matrix4;
  private readonly faces = new Map<string, Faces>();
  private readonly shown = new Map<string, Shown[]>();
  private readonly readings = new Map<string, Reading | Uncalibrated>();
  private readonly lamps = new Map<string, LampReading[]>();

  /** `car` is laid for a frame first, as the game lays it before it draws. */
  constructor(style: CarStyleId, state: ReadState, car: DeformableCar) {
    this.style = style;
    this.state = state;
    this.car = car;
    car.flushDeferredSkin();
    car.updateSkin();
    this.skin = new THREE.BufferGeometry();
    car.readSkins(({ geometry }) => {
      this.skin.setAttribute("position", geometry.getAttribute("position").clone()).setIndex(geometry.getIndex());
    });
    car.group.updateMatrixWorld(true);
    for (const { object, detached } of car["parts"]) if (detached) object.updateMatrixWorld(true);
    for (const { seat } of [...car.lamps, ...car.lampFittings]) seat.updateWorldMatrix(false, false, true);
    this.inverse = car.group.matrixWorld.clone().invert();
    this.held = FIT_KINDS.flatMap(({ of }) => of(car)).filter(({ shape }) => isShown(shape.object) && shape.geometry.getAttribute("position").count > 0);
  }

  /** The panel whose own frame a part is read in: one that hangs open or is off its car. */
  private loose(rides: DetachPart | null): DetachPart | null {
    return rides !== null && (rides.detached || swung(rides)) ? rides : null;
  }

  /** From the world to the car's frame, or, for what rides a loose panel, to where that panel sat as built. */
  private frame(loose: DetachPart | null): THREE.Matrix4 {
    if (loose === null) return this.inverse;
    return new THREE.Matrix4().compose(loose.restPos, loose.restQuat, loose.restScale).multiply(loose.object.matrixWorld.clone().invert());
  }

  private trianglesIn({ geometry, object, keep }: Shape, loose: DetachPart | null, frame = this.frame(loose)): number[] {
    return trianglesOf(geometry, frame.clone().multiply(object.matrixWorld), keep ?? null);
  }

  /** From the world to where a part is read: a bumper that hangs by its hinge takes its cover, lamps and fitting down with it, so what rides it is read at the pose its cover was laid in; a fitting that stays on the body (`PartSeat.standOn`) is read where it is. */
  private laidFrame(rides: DetachPart | null, object: THREE.Object3D): THREE.Matrix4 {
    if (object instanceof PartSeat && object["stand"] !== null) return this.inverse;
    const i = this.car["bumperParts"].findIndex((part) => part === rides);
    const loose = this.loose(rides);
    if (i < 0 || loose !== null) return this.frame(loose);
    return this.car["coverPoses"][i]!.clone().multiply(this.car["bumperParts"][i]!.object.matrixWorld.clone().invert());
  }

  /** Those of `names` that are on the car, or on the loose panel `loose`, now. */
  private there(names: readonly SurfaceName[], loose: DetachPart | null): SurfaceName[] {
    return names.filter((name) => {
      const placed = surfaceShape(this.car, name);
      return placed !== null && this.loose(placed.rides) === loose;
    });
  }

  private facesOf(name: SurfaceName, loose: DetachPart | null, drawn = false): Faces {
    const key = `${name} ${loose?.name ?? ""} ${drawn}`;
    const known = this.faces.get(key);
    if (known) return known;
    const { shape, rides } = surfaceShape(this.car, name)!;
    const triangles = this.trianglesIn(name === "body" && !drawn ? { ...shape, geometry: this.skin } : shape, loose, this.laidFrame(rides, shape.object));
    const made = new Faces(name, triangles, name === "body" ? bodyInView(this.style) : null);
    this.faces.set(key, made);
    return made;
  }

  bodyShape(): Shape {
    return surfaceShape(this.car, "body")!.shape;
  }

  /** The body's skin whole, for the mask of what of it can be seen from outside. */
  wholeBody(): number[] {
    return this.trianglesIn({ ...surfaceShape(this.car, "body")!.shape, geometry: this.skin }, null);
  }

  /** `held`'s triangles, those built with skin before them left out of a panel: no eye meets them. */
  private seenOf(held: Held, loose: DetachPart | null): number[] {
    const all = this.trianglesIn(held.shape, loose);
    const mask = panelInView(this.style, held);
    return mask === null ? all : all.filter((_, k) => mask[Math.floor(k / 9)] === 1);
  }

  /** What is drawn of what `held` sits on and what may lie over that: the whole body mesh, its cabin side too. */
  private drawnRound(held: Held, loose: DetachPart | null): number[] {
    return this.there([...held.on, ...held.over], loose).flatMap((name) => {
      const { geometry, object, keep } = surfaceShape(this.car, name)!.shape;
      return this.trianglesIn(name === "body" || keep === undefined ? { geometry, object } : { geometry, object, keep }, loose);
    });
  }

  /** The part's own triangles and those round it, in the frame it is read in. */
  shapes(part: string): { part: number[]; on: number[] } {
    const held = this.held.find((one) => one.part === part)!;
    const loose = this.loose(held.rides);
    return { part: this.trianglesIn(held.shape, loose), on: this.drawnRound(held, loose) };
  }

  /** What `held` sits on and what may lie over that, as it is there now. */
  private surfacesOf(held: Held): [on: Faces[], over: Faces[]] {
    const loose = this.loose(held.rides);
    const facesOf = (names: readonly SurfaceName[]): Faces[] => this.there(names, loose).map((name) => this.facesOf(name, loose, held.drawn));
    return [facesOf(held.on), facesOf(held.over)];
  }

  /** The four corners of `part`, a rigid fitting's box, at the middle of its depth: how far (cm) each has moved off or into the one face it stood by as built, the nearest that looks out of its end of the car, and what that is of. It is held there, and what it spans may bow away between them. */
  cornersOf(part: string): { moved: number[]; on: string[] } {
    const [built, now] = [builtFit(this.style).cornersIn(part), this.cornersIn(part)];
    const outward = built.surfaces.map((faces) => faces.lookingOut(new THREE.Vector3(0, 0, Math.sign(built.corners[0]!.z)), LOOKS_OUT, TELLS_M2));
    const stood = built.corners.map((corner) => outward.map((faces) => ({ name: faces.name, ...faces.nearest(corner, blankNearest()) })).reduce((least, one) => (one.gap < least.gap ? one : least)));
    // A surface that is gone tells no number, and no row passes on that.
    const over = ({ corners, surfaces }: typeof now, k: number): number => surfaces.find(({ name }) => name === stood[k]!.name)?.planeOver(stood[k]!.face, corners[k]!) ?? NaN;
    return { moved: stood.map((_, k) => (over(now, k) - over(built, k)) * 100), on: stood.map(({ name }) => name) };
  }

  private cornersIn(part: string): { corners: THREE.Vector3[]; surfaces: Faces[] } {
    const held = this.held.find((one) => one.part === part)!;
    const { min, max } = new THREE.Box3().setFromBufferAttribute(held.shape.geometry.getAttribute("position") as THREE.BufferAttribute);
    const matrix = this.laidFrame(held.rides, held.shape.object).clone().multiply(held.shape.object.matrixWorld);
    const corners = [0, 1, 2, 3].map((k) => new THREE.Vector3(k & 1 ? max.x : min.x, k & 2 ? max.y : min.y, (min.z + max.z) / 2).applyMatrix4(matrix));
    return { corners, surfaces: this.surfacesOf(held).flat().filter(({ name }) => HOLDS.includes(name)) };
  }

  private read(held: Held): Reading {
    const known = this.readings.get(held.part);
    if (known instanceof Uncalibrated) throw known;
    if (known !== undefined) return known;
    const loose = this.loose(held.rides);
    const [on, over] = this.surfacesOf(held);
    const triangles = this.trianglesIn(held.shape, loose, this.laidFrame(held.rides, held.shape.object));
    try {
      const since = this.state === "built" ? null : builtFit(this.style).readingOf(held.part);
      const reading = since === null ? builtReading(triangles, on, over, held) : readFit(triangles, on, { over, since, alike: true });
      this.readings.set(held.part, reading);
      return reading;
    } catch (error) {
      if (error instanceof Uncalibrated) this.readings.set(held.part, error);
      throw error;
    }
  }

  /** How far the vertices `held` still stands on (`Held.stands`) have moved off or into what they stood on as built. */
  private edgeTravel(held: Held): Reading["moved"] {
    const built = builtFit(this.style);
    const was = built.held.find((one) => one.part === held.part)!;
    const [rest, v] = [was.shape.geometry.getAttribute("position"), new THREE.Vector3()];
    const edge = Array.from({ length: rest.count }, (_, k) => k).filter((k) => held.stands!(v.fromBufferAttribute(rest, k)));
    const read = (fit: CarFit, own: Held, since?: Reading): Reading => {
      const [on, over] = fit.surfacesOf(own);
      const position = own.shape.geometry.getAttribute("position");
      const matrix = fit.laidFrame(own.rides, own.shape.object).clone().multiply(own.shape.object.matrixWorld);
      const points = edge.flatMap((k) => v.fromBufferAttribute(position, k).applyMatrix4(matrix).toArray());
      return readFit({ points }, on, { over, ...(since ? { since, alike: true } : {}) });
    };
    return read(this, held, read(built, was)).moved;
  }

  /** The vertices of the lens of `held` (of all of a lamp with none), its corners and rim among them. */
  private lensPoints(held: Held): THREE.Vector3[] {
    const { geometry, object } = held.shape;
    const layers = geometry.userData.lampLayers as ArrayLike<number> | undefined;
    const position = geometry.getAttribute("position");
    const all = Array.from({ length: position.count }, (_, v) => v);
    const lens = all.filter((v) => layers?.[v] === LENS_LAYER);
    const matrix = this.laidFrame(held.rides, object).clone().multiply(object.matrixWorld);
    return (lens.length > 0 ? lens : all).map((v) => new THREE.Vector3().fromBufferAttribute(position, v).applyMatrix4(matrix));
  }

  /** How far (cm) the worst vertex of the lens of `held` stands off or in the skin drawn nearest it, more than as built: `moved`, and the furthest out and in. A lens lies whole on its skin, so its corners are read as its middle is. Null where all it stood on is gone. */
  private lensOff(held: Held): FitRow["fit"] {
    const built = builtFit(this.style);
    const was = built.held.find((one) => one.part === held.part)!;
    const [rest, now] = [built.surfacesOf(was)[0], this.surfacesOf(held)[0]];
    const points = this.lensPoints(held);
    const spots = built.lensPoints(was).flatMap((stood, k) => {
      const on = rest.map((faces) => ({ faces, ...faces.nearest(stood, blankNearest()) })).reduce((least, one) => (one.gap < least.gap ? one : least));
      const faces = now.find(({ name }) => name === on.faces.name);
      if (faces === undefined) return [];
      // Only skin that faces as what it stood on does now: a dent brings an inner wall nearer.
      const { gap, square, face, normal } = faces.nearest(points[k]!, blankNearest(), faces.normalOf(on.face, new THREE.Vector3()));
      const [over, before] = [Math.sign(square) * gap * 100, Math.sign(on.square) * on.gap * 100];
      return [{ over, moved: over - before, at: points[k]!.toArray(), surface: faces.name, face, normal: normal.toArray() }];
    });
    if (spots.length === 0) return null;
    const worst = (of: (spot: (typeof spots)[number]) => number, by = of): Reading["moved"] => {
      const { over, moved, ...spot } = spots.reduce((most, one) => (by(one) > by(most) ? one : most));
      return { ...spot, cm: of({ over, moved, ...spot }) };
    };
    return { out: worst(({ over }) => over), in: worst(({ over }) => over, ({ over }) => -over), moved: worst(({ moved }) => moved, ({ moved }) => Math.abs(moved)), float: 0, read: 1, past: 0, hidden: 0, hiddenBy: "", collapsed: 0, setIn: false };
  }

  /** The reading of `part`; null for one this car has not. */
  readingOf(part: string): Reading | null {
    const held = this.held.find((one) => one.part === part);
    return held === undefined || held.on.length === 0 ? null : this.read(held);
  }

  /** All that shows through a part that lies whole on its surface is a fault; of one that only stands there, what already lapped it as built is none. */
  private through(held: Held, eyes: readonly THREE.Vector3[]): Through {
    const built = builtFit(this.style);
    const before = built.shownFrom(built.held.find((one) => one.part === held.part)!, eyes);
    return worstOf(this.shownFrom(held, eyes).map((now, k) => ({ now, built: before[k]!.cm2, toEye: eyes[k]! })), !held.foot);
  }

  /** What of `faults` shows through the lamp `held`, in its worst view, beside its worst as built. */
  private lampThrough(held: Held, faults: readonly Fault[]): Through {
    const built = builtFit(this.style);
    const was = built.lampOf(built.held.find((one) => one.part === held.part)!);
    return worstOf(this.lampOf(held).flatMap((reading, unit) => faults.map((fault) => ({ what: fault, now: reading.faults[fault], built: was[unit]?.faults[fault].cm2 ?? 0, toEye: reading.faults[fault].toEye }))), !held.foot);
  }

  /** The triangles of surface `name` where it is drawn now, hung as its panel hangs; of the body its own skin, by the same numbers as built. */
  private placed(name: SurfaceName): number[] {
    const { shape } = surfaceShape(this.car, name)!;
    return this.trianglesIn(name === "body" ? { ...shape, geometry: this.skin } : shape, null);
  }

  /** The outside of those of `names` that are on the car: of the body only the skin an eye outside meets, no inner panel. */
  private shellOf(names: readonly SurfaceName[]): number[] {
    return names.flatMap((name) => {
      const all = this.placed(name);
      if (name !== "body") return all;
      const mask = outerSkin(this.style);
      return all.filter((_, k) => mask[Math.floor(k / 9)] === 1);
    });
  }

  /** What of `held`, a part inside the shell, is seen before what is there to hide it, from each of `eyes`; `out`: with it pushed so far (m) out of its end of the car. */
  private insideFrom(held: Held, names: readonly SurfaceName[], eyes: readonly THREE.Vector3[], out = 0): Shown[] {
    const inner = this.trianglesIn(held.shape, null, new THREE.Matrix4().makeTranslation(0, 0, held.eyes === "rear" ? -out : out).multiply(this.inverse));
    const shell = this.shellOf(names);
    return eyes.map((toEye) => standsBefore(inner, shell, toEye));
  }

  /** A part inside the shell that no eye should meet before it: more than as built, behind the same panels, is a fault. */
  private insideThrough(held: Held): Through {
    const built = builtFit(this.style);
    const was = built.held.find((one) => one.part === held.part)!;
    const names = this.there([...held.on, ...held.over], null);
    const eyes = this.eyesOn(held);
    const pushed = Math.max(...built.insideFrom(was, [...was.on, ...was.over], eyes, PUSHED_M).map(({ cm2 }) => cm2));
    if (!(pushed > PUSHED_CM2)) throw new Uncalibrated(`pushed ${PUSHED_M} m out it shows ${pushed.toFixed(1)} cm2`);
    const before = built.insideFrom(was, names, eyes);
    return worstOf(this.insideFrom(held, names, eyes).map((now, k) => ({ now, built: before[k]!.cm2, toEye: eyes[k]! })), false);
  }

  /** The spots of skin `held` covers as built. */
  private openingOf(held: Held): Spot[] {
    const known = OPENINGS.get(this.style);
    if (known) return known;
    const skins = this.surfacesOf(held).flat().filter(({ name }) => HOLDS.includes(name)).map((faces) => faces.lookingOut(new THREE.Vector3(0, 0, 1), LOOKS_OUT, TELLS_M2));
    const made = openingUnder(this.trianglesIn(held.shape, null), skins);
    OPENINGS.set(this.style, made);
    return made;
  }

  /** How much of the opening `held` fills is bare, with it where it is drawn; `drop`: with it so far (m) lower. */
  private bareUnder(held: Held, drop = 0): Bare {
    const built = builtFit(this.style);
    const spots = built.openingOf(built.held.find((one) => one.part === held.part)!);
    const skins = new Map([...new Set(spots.map(({ name }) => name))].map((name) => [name, this.placed(name)] as const));
    return bareOf(this.trianglesIn(held.shape, null, new THREE.Matrix4().makeTranslation(0, -drop, 0).multiply(this.inverse)), spots, skins);
  }

  private openingThrough(held: Held): Through {
    const built = builtFit(this.style);
    const was = built.held.find((one) => one.part === held.part)!;
    const { min, max } = new THREE.Box3().setFromBufferAttribute(was.shape.geometry.getAttribute("position") as THREE.BufferAttribute);
    const whole = built.openingOf(was).length * PANEL_GRAIN * PANEL_GRAIN * 1e4;
    const dropped = built.bareUnder(was, max.y - min.y).now.cm2;
    if (!(whole > 0 && dropped >= DROPPED_SHARE * whole)) throw new Uncalibrated(`dropped its own height it bares ${dropped.toFixed(1)} of ${whole.toFixed(1)} cm2`);
    const { now, toEye } = this.bareUnder(held);
    return worstOf([{ now, built: built.bareUnder(was).now.cm2, toEye, what: `bare (of ${whole.toFixed(0)})` }], false);
  }

  shownFrom(held: Held, eyes: readonly THREE.Vector3[]): Shown[] {
    const known = this.shown.get(held.part);
    if (known) return known;
    const loose = this.loose(held.rides);
    const part = this.seenOf(held, loose);
    const over = this.drawnRound(held, loose);
    const top = held.eyes === "front" || held.eyes === "rear" ? topEdge(part) : null;
    const shown = eyes.map((toEye) => shownThrough(part, over, toEye, { sheet: held.sheet, rule: held.folds ? TUBE_RULE : PANEL_RULE, unless: top && ((met) => met.y > top(met.x) - EDGE) }));
    this.shown.set(held.part, shown);
    return shown;
  }

  private eyesOn({ part, eyes, sheet }: Held): THREE.Vector3[] {
    if (sheet) return [outOf(builtFit(this.style).shapes(part).part)];
    if (eyes === "facing") {
      const built = builtFit(this.style).readingOf(part);
      return built === null ? [] : axesOf(built);
    }
    if (eyes === null || eyes === "lamp") return [];
    return EYES[eyes].map(([azimuth, elevation]) => {
      const [a, e] = [THREE.MathUtils.degToRad(azimuth), THREE.MathUtils.degToRad(elevation)];
      return new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
    });
  }

  /** The faults of a lamp over every panel drawn, an open lid's where it hangs; on a torn panel over that alone. */
  private lampOf({ part, shape, rides, lamp }: Held): LampReading[] {
    const known = this.lamps.get(part);
    if (known) return known;
    const torn = rides?.detached ? rides : null;
    const { hood, trunk, body, bumpers } = this.car.lookMeshes();
    const panels = [[body, null], [hood, this.car["hoodPart"]], [trunk, this.car["lidPart"]], [bumpers[0]!, this.car["bumperParts"][0]], [bumpers[1]!, this.car["bumperParts"][1]]] as const;
    const skins = panels.filter(([, part]) => (part?.detached ? part : null) === torn).map(([mesh]) => panelTriangles({ piece: "skin", geometry: mesh.geometry, matrix: this.frame(torn).clone().multiply(mesh.matrixWorld) }));
    const made = lampFaults([{ piece: "lamp", geometry: shape.geometry, matrix: this.frame(torn).clone().multiply(shape.object.matrixWorld), ...(lamp === undefined ? {} : { lamp }) }], skins);
    this.lamps.set(part, made);
    return made;
  }

  /** Why `held` cannot be read now; empty when it can. As built every part is, drawn then or not. */
  private noteOn(held: Held): string {
    if (held.on.length === 0 || held.source === null) return "no source";
    if (held.inside) return this.state === "built" || !(held.shape.object instanceof PartSeat) || held.shape.object.showIf?.() !== false ? "" : "not drawn, its panel shut";
    if (held.self?.detached) return "off the car";
    if (held.self !== null && held.self === held.rides && swung(held.self)) return "open";
    return this.there(held.on, this.loose(held.rides)).length === 0 ? "its surface is gone" : "";
  }

  /** The rows of `part`: its fit, and for a lamp its own layers and its lens beside it. */
  rows(part: string): FitRow[] {
    const held = this.held.find((one) => one.part === part)!;
    const { style, state } = this;
    const row: FitRow = { style, state, kind: held.kind, part, on: held.on.join(" and "), source: held.source, note: this.noteOn(held), fit: null, through: null, off: 0, most: pinnedCm2(held, style, state) };
    if (row.note !== "") return [row];
    if (held.inside) return [this.told(row, () => this.insideThrough(held))];
    try {
      const { out, in: into, float, moved: whole, read, past, hidden, hiddenBy, collapsed, setIn } = this.read(held);
      const moved = held.stands === null || state === "built" ? whole : this.edgeTravel(held);
      row.fit = { out, in: into, float, moved, read, past, hidden, hiddenBy, collapsed, setIn };
      if (!held.folds) row.off = state === "built" ? float : Math.abs(moved.cm);
    } catch (error) {
      if (error instanceof UnreadFit) row.note = `${UNREAD}: ${error.message}`;
      else if (error instanceof Uncalibrated) row.note = `${UNCALIBRATED}: ${error.message}`;
      else throw error;
    }
    if (held.eyes === "lamp") {
      const beside = { ...row, note: "", fit: null, off: 0 };
      const corners = this.lensOff(held);
      return [
        { ...row, through: this.lampThrough(held, LAMP_FAULTS.skin) },
        { ...beside, part: `${part}, its lens`, fit: corners, off: Math.abs(corners?.moved.cm ?? 0), through: this.lampThrough(held, LAMP_FAULTS.lens) },
        { ...beside, part: `${part}, its layers`, on: "the lens over them", source: "userData.lampLayers", through: this.lampThrough(held, LAMP_FAULTS.own) },
      ];
    }
    const eyes = row.note === "" ? this.eyesOn(held) : [];
    const whole = eyes.length === 0 ? row : { ...row, through: this.through(held, eyes) };
    if (!held.fills || this.loose(held.rides) !== null) return [whole];
    return [whole, this.told({ ...row, note: "", fit: null, off: 0, part: `${part}, its opening` }, () => this.openingThrough(held))];
  }

  /** `row` with what shows, or why that could not be told. */
  private told(row: FitRow, through: () => Through): FitRow {
    try {
      return { ...row, through: through() };
    } catch (error) {
      if (!(error instanceof Uncalibrated)) throw error;
      return { ...row, note: `${UNCALIBRATED}: ${error.message}` };
    }
  }

  /** Everything drawn on the car that no line of the table claims: those known to have no surface, and any other. */
  unclaimed(): { known: string[]; other: string[] } {
    const claimed = new Set<THREE.Object3D>([this.car.body, ...this.held.map(({ shape }) => shape.object)]);
    const kinds = Object.entries(PART_KIND);
    const [known, other]: [string[], string[]] = [[], []];
    this.car.group.traverse((object) => {
      if (claimed.has(object) || !isShown(object) || !((drawnGeometry(object)?.getAttribute("position")?.count ?? 0) > 0)) return;
      for (let up: THREE.Object3D | null = object; up; up = up.parent) if (up.name === "deform-rig") return;
      if (object instanceof PartSeat) (NO_SURFACE.includes(object.kind) ? known : other).push(kinds.find(([, kind]) => kind === object.kind)![0]);
      else (object.name === "panel" ? known : other).push(object.name === "panel" ? "peeled body panel" : object.name || "unnamed mesh");
    });
    return { known, other };
  }
}

function isShown(object: THREE.Object3D): boolean {
  for (let up: THREE.Object3D | null = object; up; up = up.parent) if (!up.visible) return false;
  return true;
}

const BUILT = new Map<CarStyleId, CarFit>();
const BODY_IN_VIEW = new Map<CarStyleId, Uint8Array>();
const PANEL_IN_VIEW = new Map<string, Uint8Array>();
const OUTER_SKIN = new Map<CarStyleId, Uint8Array>();
/** Per style, the spots of skin its grille covers as built. */
const OPENINGS = new Map<CarStyleId, Spot[]>();

/** `style`'s car as built: every other state is read against it. */
export function builtFit(style: CarStyleId): CarFit {
  const known = BUILT.get(style);
  if (known) return known;
  const made = new CarFit(style, "built", carInFitState(style, "built"));
  BUILT.set(style, made);
  return made;
}

/** Which of the body's triangles can be seen from outside it: an inner panel behind the skin is no surface a part sits on. */
function bodyInView(style: CarStyleId): Uint8Array {
  const known = BODY_IN_VIEW.get(style);
  if (known) return known;
  const body = builtFit(style).wholeBody();
  const made = facesInView(body, new Faces("body", body), Infinity, true);
  BODY_IN_VIEW.set(style, made);
  return made;
}

/** Of those, the ones that are its skin: an inner panel (the engine bay's walls, a wheel well) hides nothing behind it from outside. */
function outerSkin(style: CarStyleId): Uint8Array {
  const known = OUTER_SKIN.get(style);
  if (known) return known;
  const { geometry, keep } = builtFit(style).bodyShape();
  const [index, primer] = [geometry.getIndex()!, geometry.getAttribute(PRIMER_ATTRIBUTE)];
  const first = Array.from({ length: index.count / 3 }, (_, t) => index.getX(t * 3)).filter((v) => keep!(v));
  const made = bodyInView(style).map((seen, face) => (seen === 1 && primer.getX(first[face]!) !== INNER_PANEL ? 1 : 0));
  OUTER_SKIN.set(style, made);
  return made;
}

/** Which triangles of a hood, lid or door can be seen with it shut; null for another part. */
function panelInView(style: CarStyleId, { part, eyes }: Held): Uint8Array | null {
  if (eyes !== "hood" && eyes !== "trunk" && eyes !== "doorL" && eyes !== "doorR") return null;
  const known = PANEL_IN_VIEW.get(`${style} ${part}`);
  if (known) return known;
  const shapes = builtFit(style).shapes(part);
  const made = facesInView(shapes.part, new Faces("body", shapes.on), BEFORE, false);
  PANEL_IN_VIEW.set(`${style} ${part}`, made);
  return made;
}
