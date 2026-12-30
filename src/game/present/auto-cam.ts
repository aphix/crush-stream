import * as THREE from "three";
import { hypot2 } from "../kernel/physics-core.js";
import { WATCH } from "../match/auto-watch.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { mulberry32 } from "../world/placements.ts";
import { CINE, type Sight } from "./spectate-cam.ts";
import { foldHeading, OPENERS, pickShot, RUN_INS, ShotCam, type Shot, type ShotKind } from "./shot-cam.ts";

/** What the Auto cam reads from the scene, only when it cuts or re-asks. */
export type AutoScene = {
  /** The scene's solids (every other car where it stands now). */
  sight(): Sight;
  /** The cars a dutch shot scores its wheel mounts on (`ShotCam.start`). */
  rivals(): readonly DeformableCar[];
  /**
   * The cam is about to cut: the car to frame next. The Auto driver may hand over another one here (a driver switch
   * happens on a camera cut); otherwise `car` comes back.
   */
  cut(car: DeformableCar): DeformableCar;
};

/** Seconds between re-asking a held shot whether it is still usable. */
const RECHECK = 0.5;
/** A shot whose spot went blind is given up only once it is this old (s): one shorter reads as a glitch. */
const MIN_SHOT = 2;
/** The view goes on to another car only once the shot in play is this old (s), less than `MIN_SHOT` so a crash about to happen is not missed. */
const MIN_BEFORE_OPENER = 1;
/** This many cars standing or crawling (under twice `WATCH.stand` m/s) within `WATCH.pileR` m of the watched car are a jam: only the shots that show all of it. */
const JAM_CARS = 8;
const JAM_SHOTS: readonly ShotKind[] = ["high", "cine"];
/** A car that moved farther than this (m) in a frame was put there. */
const PUT_ELSEWHERE = 8;
/**
 * The next shot's spot search and a held shot's re-ask each spend about this many sight-line samples a frame (a sight
 * line never splits, so a frame's first one may run over), so neither costs a frame more than ~1 ms: the old shot holds
 * meanwhile, a few frames (a whole search is 1–20 of them, a whole ask up to 3).
 */
const PICK_BUDGET = 250;
/** The pose before the first shot is found. */
const CHASE_SHOT: Shot = { kind: "chase", mount: 0, angle: 0, seed: 0 };

/**
 * The spectator "Auto" cam: the results reel's shot director (`ShotCam`, the same shot kinds and pool order: an
 * opener, then run-in shots) run live on the watched car. A shot is held until its spot is no longer usable
 * (`ShotCam.usable`, re-asked every `RECHECK` s, and not before `MIN_SHOT` s) or `CINE.maxShot` s (the trackside
 * cam's longest hold), seconds the viewer sees; a car's metal at its lens ends it at once (`ShotCam.dropInMetal`). The next shot's spot is searched over the frames after that decision
 * (`PICK_BUDGET` a frame, into `next`), then swapped in. A cut onto another car keeps the held shot, on the old car,
 * until the new one's opener is found: car and shot change in one cut. In a jam (`JAM_CARS`) the shots are the wide
 * ones, the high one aimed at the jam's middle and kept over a change of car inside it. The crash cam takes each hit
 * itself (`Cinematics.direct` runs before any spectator cam). No spot for a cut: the chase, which follows the car's
 * travel as `foldHeading` low-passes it.
 */
export class AutoCam {
  /** Shots decided so far (the Auto driver counts them: it switches cars every few). */
  cuts = 0;
  /** The shot director holding the shot in play, and the shot (null before the first one is found): what the cut sequence is made of. */
  cam = new ShotCam();
  shot: Shot | null = null;
  /** The car the shot in play is of: the watched one, but for the frames its opener is searched. */
  film: DeformableCar | null = null;
  /** The search in progress: its director and shot (null: none). */
  private next = new ShotCam();
  private pending: Shot | null = null;
  /** The car asked for last, and whether the next shot is its opener. */
  private car: DeformableCar | null = null;
  private opens = true;
  /** The filmed car was put elsewhere: the picture stays as it is until the next shot. */
  private isStill = false;
  private readonly last = new THREE.Vector3();
  /** The filmed car's travel direction the chase follows (`foldHeading`): empty after a cut onto a car. */
  private readonly heading = new THREE.Vector2();
  private age = 0;
  private ask = 0;
  /** The jam the shot in play, and the one searched for, was picked for: its middle, null for none. */
  private jam: THREE.Vector3 | null = null;
  private nextJam: THREE.Vector3 | null = null;

  /** Forget the shot and any search; the next `update` opens a new sequence. */
  reset(): void {
    this.shot = null;
    this.pending = null;
    this.film = null;
    this.car = null;
  }

  /** Frame `car` (or the car the scene hands over at a cut); the shot stands until it ends, then the next one. */
  update(camera: THREE.PerspectiveCamera, car: DeformableCar, scene: AutoScene, dt: number): void {
    // Another race's cars are up: the car of the held shot is none of them.
    if (this.film !== null && this.film !== car && !scene.rivals().includes(this.film)) this.reset();
    if (this.film === null) this.open(car);
    const film = this.film!;
    // A respawn jump: a new sequence.
    if (this.last.distanceToSquared(film.group.position) > PUT_ELSEWHERE * PUT_ELSEWHERE && this.shot !== null) {
      this.isStill = true;
      this.opens = true;
      this.pending = null;
    }
    if (this.car !== car) this.turnTo(car);
    this.age += dt;
    this.ask -= dt;
    const inMetal = this.cam.dropInMetal(this.film!);
    if (this.pending === null && (inMetal || this.isDue(car, scene))) {
      const to = scene.cut(car);
      if (to !== car) this.turnTo((car = to));
      this.nextJam = jamRound(car, scene.rivals());
      this.pending = pickShot(this.nextJam !== null ? JAM_SHOTS : this.opens ? OPENERS : RUN_INS, this.opens ? undefined : this.shot?.kind, mulberry32(Math.imul(++this.cuts, 0x9e3779b9)));
      this.next.start(this.pending, scene.sight(), scene.rivals());
    }
    if (this.pending !== null) {
      const p = this.nextJam ?? car.group.position;
      if (this.next.step(this.pending, car, p.x, p.z, PICK_BUDGET)) this.swapIn(car);
    }
    const shown = this.film!;
    this.last.copy(shown.group.position);
    if (this.isStill) return;
    foldHeading(this.heading, shown, dt);
    this.cam.pose(camera, shown, this.shot ?? CHASE_SHOT, this.heading, dt);
    if (this.showsJam()) camera.lookAt(this.jam!.x, this.jam!.y + CINE.aimUp, this.jam!.z);
  }

  /** The first frame on `car`: the chase poses it until its opener is found. */
  private open(car: DeformableCar): void {
    this.film = car;
    this.last.copy(car.group.position);
    this.heading.set(0, 0);
    this.jam = null;
    this.isStill = false;
    this.turnTo(car);
  }

  /** `car` is watched from now on: its opener is due, but for one in the jam the held shot already shows. */
  private turnTo(car: DeformableCar): void {
    this.car = car;
    this.pending = null;
    if (this.showsJam() && this.inJam(car)) {
      this.film = car;
      this.last.copy(car.group.position);
      this.isStill = false;
      this.opens = false;
    } else this.opens = true;
  }

  /** The held shot is the high one over a jam. */
  private showsJam(): boolean {
    return this.jam !== null && this.shot?.kind === "high" && this.cam.found;
  }

  private inJam(car: DeformableCar): boolean {
    return hypot2(car.group.position.x - this.jam!.x, car.group.position.z - this.jam!.z) < WATCH.pileR;
  }

  /** Whether the shot in play is over: another car's turn, its longest hold, a jam its car has left, a spot gone blind, or a jam it does not show whole. */
  private isDue(car: DeformableCar, scene: AutoScene): boolean {
    if (this.shot === null || this.isStill || this.age > CINE.maxShot) return true;
    if (this.opens || (this.showsJam() && !this.inJam(car))) return this.age >= MIN_BEFORE_OPENER;
    if (this.ask > 0) return false;
    // The scene's solids are read when the ask begins; the next frames go on with those.
    const answer = this.cam.usable(this.cam.asking ? null : scene.sight(), car, PICK_BUDGET);
    if (answer === "more") return false;
    this.ask = RECHECK;
    return this.age >= MIN_SHOT && (answer === "blocked" || (this.jam === null && jamRound(car, scene.rivals()) !== null));
  }

  /** The search is over: its shot is the one in play, and `car` the one it is of. */
  private swapIn(car: DeformableCar): void {
    [this.cam, this.next] = [this.next, this.cam];
    this.shot = this.pending;
    this.jam = this.nextJam;
    this.pending = null;
    this.age = 0;
    this.ask = RECHECK;
    if (!this.opens) return;
    this.opens = false;
    this.isStill = false;
    this.film = car;
    this.heading.set(0, 0);
  }
}

/** `car` stands or crawls. */
const crawls = (car: DeformableCar): boolean => hypot2(car.velocity.x, car.velocity.z) <= 2 * WATCH.stand;

/** The middle of the jam `car` stands in (`JAM_CARS`); null when there is none, or it drives. */
function jamRound(car: DeformableCar, cars: readonly DeformableCar[]): THREE.Vector3 | null {
  if (!crawls(car)) return null;
  const at = car.group.position;
  const middle = new THREE.Vector3();
  let count = 0;
  for (const other of cars) {
    const p = other.group.position;
    if (!other.group.visible || !crawls(other) || p.distanceToSquared(at) > WATCH.pileR * WATCH.pileR) continue;
    middle.add(p);
    count++;
  }
  return count < JAM_CARS ? null : middle.divideScalar(count);
}
