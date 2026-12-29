import * as THREE from "three";
import { hypot2 } from "../kernel/physics-core.js";
import { CityCrashGate, SpeedLoss } from "../match/city-crash.ts";
import { type PhaseClock, SLOMO_HOLD, stepPhase } from "../match/phase.ts";
import { type Cinematics, CUTS } from "../present/engine-cine.ts";
import type { RagdollSystem } from "../present/engine-ragdoll.ts";
import type { Sight } from "../present/spectate-cam.ts";
import type { ContactHit } from "../scenes/engine-props.ts";
import type { PadState } from "../vehicle/gamepad.ts";
import { killSpeed } from "../vehicle/ejection.ts";
import { AnyInput } from "./any-input.ts";
import { ThrownFilm, type ThrownFilmHost } from "./thrown-film.ts";

type CityCineHost = ThrownFilmHost & {
  ragdolls: Pick<RagdollSystem, "leaveRide">;
  camera: THREE.PerspectiveCamera;
  clock: PhaseClock;
  pad: PadState;
  cine: Pick<Cinematics, "beginCrashCam" | "recutCrashCam" | "direct" | "cutting" | "holding" | "crash">;
  /** Wall seconds the scene has run. */
  now(): number;
  /** The open world is on screen, the settings want slow motion, and no menu or free view is up. */
  offered(): boolean;
  /** The car he drives or watches, -1 for none. */
  car(): number;
  /** Nobody else is in the room: time may slow. */
  alone(): boolean;
  /** The fleet's first crash: slow motion, kick, flash and the crash cam. */
  firstCrash(contact: THREE.Vector3, normal: THREE.Vector3, closing: number): void;
  /** The fleet's later crash: the slow motion held on and the cuts begun again. */
  laterCrash(contact: THREE.Vector3, normal: THREE.Vector3): void;
  crashSight(): Sight;
  /** The ragdoll slot of the driver thrown from car `car`, -1 for none. */
  thrownFrom(car: number): number;
};

/** The first crash cut comes this long (s) after the hit, not the fleet's 1.3: the cut to the thrown driver would come before it. By feel. */
const FIRST_CUT = 0.2;
/** Wall seconds from the throw to the cut to him (the owner's figure). */
const THROW_CUT = 0.618;
/** Two of the film camera's shots of a runner (s). */
const THROWN_SECONDS = 7;
/** A later crash this near (m) to him cuts in, until the cinematic has run this long (s). By feel. */
const LATER_WITHIN = 25;
const LATER_UNTIL = 20;
/** A car that moves farther than this (m) in a frame was put there. */
const PUT_ELSEWHERE = 8;

/** The fleet's crash cinematic in the open world, for the car the player drives or watches. His next input ends it. */
export class CityCine {
  on = false;
  private readonly host: CityCineHost;
  private readonly gate = new CityCrashGate();
  private readonly loss = new SpeedLoss();
  private readonly input: AnyInput;
  private readonly film: ThrownFilm;
  private car = -1;
  private readonly carAt = new THREE.Vector3();
  private hasThrown = false;
  /** The hardest crash heard since the last frame: `blow` is the speed (m/s) it takes from the car, 0 for none. */
  private blow = 0;
  private closing = 0;
  private readonly contact = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private now = 0;
  private since = 0;
  /** When to cut to the thrown driver (Infinity: not yet, or done), and since when he is on screen (-1: he is not). */
  private throwCutAt = Infinity;
  private filmedSince = -1;
  private readonly crashAt = new THREE.Vector3();
  private slows = false;
  /** The camera stands where the cinematic put it; the player's own view is kept meanwhile. */
  private placed = false;
  private readonly ownEye = new THREE.Vector3();
  private readonly ownTurn = new THREE.Quaternion();
  private ownLens = 0;

  constructor(host: CityCineHost) {
    this.host = host;
    this.input = new AnyInput(host.pad);
    this.film = new ThrownFilm(host);
  }

  /** Cars `a` and `b` crashed (`countsAsImpact`). */
  hit(a: number, b: number, hit: ContactHit): void {
    if (this.on) {
      if (hit.contact.distanceTo(this.filmedSince >= 0 ? this.film.at : this.crashAt) <= LATER_WITHIN) this.hear(hit, hit.impulse);
      return;
    }
    if (a !== this.car && b !== this.car) return;
    const cars = this.host.cars();
    const other = cars[a === this.car ? b : a]!.deform.totalMass;
    this.hear(hit, (hit.impulse * other) / (other + cars[this.car]!.deform.totalMass));
  }

  /** A crash threw car `car`'s driver out. */
  threw(car: number): void {
    if (car === this.car) this.hasThrown = true;
  }

  /** Once a frame, before the player's own cameras: true when the cinematic has placed the camera. */
  aim(): boolean {
    const dt = this.tick();
    if (!this.on && !this.watch(dt)) return false;
    if (!this.placed) this.keepOwnView();
    const shown = this.play(dt);
    if (!shown && this.placed) this.giveViewBack();
    this.placed = shown;
    return shown;
  }

  /** The player's camera and time are his again; `eases`: the camera flies back to his view, else it cuts. */
  stop(eases: boolean): void {
    if (!this.on) return;
    this.on = false;
    this.car = -1;
    this.input.stop();
    if (this.slows) this.letTimeGo(false);
    this.host.cine.direct(this.host.camera, 0, false);
    this.gate.ended(this.now);
    if (!this.placed) return;
    if (eases) this.host.ragdolls.leaveRide(this.host.camera);
    this.giveViewBack();
    this.placed = false;
  }

  private hear(hit: ContactHit, blow: number): void {
    if (blow <= this.blow) return;
    this.blow = blow;
    this.closing = hit.impulse;
    this.contact.copy(hit.contact);
    this.normal.copy(hit.normal);
  }

  /** The seconds since the last frame. A scene that started over ends the cinematic. */
  private tick(): number {
    const { host } = this;
    const was = this.now;
    this.now = host.now();
    const restarted = this.now < was;
    if (restarted || !host.offered()) {
      this.stop(false);
      this.car = -1;
    }
    if (restarted) this.gate.ended(-Infinity);
    return restarted ? 0 : this.now - was;
  }

  /** Whether the car on watch has just had a crash that earns the cinematic, which is then begun. */
  private watch(dt: number): boolean {
    const { host } = this;
    const car = host.cars()[this.car];
    let begins = false;
    if (car !== undefined) {
      const speed = hypot2(car.velocity.x, car.velocity.z);
      if (car.group.position.distanceTo(this.carAt) > PUT_ELSEWHERE) this.loss.begin(speed);
      this.carAt.copy(car.group.position);
      const lost = this.loss.step(speed, dt);
      begins = this.gate.earns(this.now, this.hasThrown, Math.max(this.blow, car.crashed ? lost : 0), killSpeed(car));
    }
    if (begins) this.start();
    else this.watchNext(host.offered() ? host.car() : -1);
    this.blow = 0;
    return begins;
  }

  private watchNext(next: number): void {
    this.hasThrown = false;
    if (next === this.car) return;
    this.car = next;
    const car = this.host.cars()[next];
    if (car === undefined) return;
    this.carAt.copy(car.group.position);
    this.loss.begin(hypot2(car.velocity.x, car.velocity.z));
  }

  private start(): void {
    if (this.blow === 0) this.readCrashOffCar();
    this.on = true;
    this.since = this.now;
    this.throwCutAt = Infinity;
    this.filmedSince = -1;
    this.input.listen();
    this.cutToCrash();
  }

  /** A crash into a wall, or one another machine ran: where and how hard the car's own body says it was struck. */
  private readCrashOffCar(): void {
    const car = this.host.cars()[this.car]!;
    const { quaternion, position } = car.group;
    this.contact.copy(car.deform.impactLocal).applyQuaternion(quaternion).add(position);
    this.normal.copy(car.deform.impactInward).applyQuaternion(quaternion);
    this.closing = killSpeed(car);
  }

  private cutToCrash(): void {
    const { host, contact, normal } = this;
    this.crashAt.copy(contact);
    this.filmedSince = -1;
    this.slows = host.alone();
    if (this.slows) host.firstCrash(contact, normal, this.closing);
    else host.cine.beginCrashCam(contact, normal, host.crashSight(), SLOMO_HOLD);
    host.cine.crash.camT = CUTS[0] - FIRST_CUT;
  }

  private play(dt: number): boolean {
    const { host } = this;
    if (this.input.touched()) {
      this.stop(false);
      return false;
    }
    if (this.slows && !host.alone()) this.letTimeGo(true);
    if (this.blow > 0) this.cutToLaterCrash();
    if (this.slows) stepPhase(host.clock, dt);
    this.cutToThrown();
    const shown = this.filmedSince >= 0 ? this.now - this.filmedSince < THROWN_SECONDS && this.film.frame(host.camera, dt) : this.directCuts(dt);
    // A crash cut with no eye of its own is the player's camera's, and the cinematic goes on.
    if (shown || (this.filmedSince < 0 && host.cine.holding)) return shown;
    this.stop(!host.clock.reduceMotion);
    return false;
  }

  /** The crash cam's frame; a cut whose eye is blocked or in metal gives way to the next that has one. */
  private directCuts(dt: number): boolean {
    const { cine, camera } = this.host;
    if (cine.direct(camera, dt, true)) return true;
    while (cine.cutting && cine.crash.skipToEye()) if (cine.direct(camera, 0, true)) return true;
    return false;
  }

  private cutToLaterCrash(): void {
    const { host, contact, normal } = this;
    this.blow = 0;
    if (this.now - this.since > LATER_UNTIL) return;
    if (this.filmedSince >= 0) this.cutToCrash();
    else if (host.cine.cutting) {
      this.crashAt.copy(contact);
      if (this.slows) host.laterCrash(contact, normal);
      else host.cine.recutCrashCam(contact, normal, host.crashSight(), SLOMO_HOLD);
    }
  }

  /** `THROW_CUT` after the throw: real time, and the thrown driver on screen. With reduced motion the crash cam's still cuts go on instead. */
  private cutToThrown(): void {
    const { host } = this;
    if (this.hasThrown && !host.clock.reduceMotion) this.throwCutAt = this.now + THROW_CUT;
    this.hasThrown = false;
    if (this.now < this.throwCutAt) return;
    this.throwCutAt = Infinity;
    const slot = host.thrownFrom(this.car);
    if (slot < 0) return;
    host.cine.direct(host.camera, 0, false);
    if (this.slows) this.letTimeGo(false);
    this.film.begin(slot, this.car);
    this.filmedSince = this.now;
  }

  /** The clock is back where the next crash finds it, time easing up to its own pace, or `atOnce` at it. */
  private letTimeGo(atOnce: boolean): void {
    const { clock } = this.host;
    this.slows = false;
    clock.phase = "approach";
    clock.wallSinceImpact = 0;
    clock.slomoAt = 0;
    clock.preImpactBy = NaN;
    clock.hold = SLOMO_HOLD;
    clock.targetScale = clock.userTimeScale ?? 1;
    if (atOnce) clock.timeScale = clock.targetScale;
  }

  private keepOwnView(): void {
    const { camera } = this.host;
    this.ownEye.copy(camera.position);
    this.ownTurn.copy(camera.quaternion);
    this.ownLens = camera.fov;
  }

  private giveViewBack(): void {
    const { camera } = this.host;
    camera.position.copy(this.ownEye);
    camera.quaternion.copy(this.ownTurn);
    if (camera.fov === this.ownLens) return;
    camera.fov = this.ownLens;
    camera.updateProjectionMatrix();
  }
}
