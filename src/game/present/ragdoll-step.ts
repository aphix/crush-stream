import * as THREE from "three";
import type { World } from "@dimforge/rapier3d-simd";
import { activeGround, fellOffRim } from "../world/ground.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { BARRIER_HALF } from "../contact/sat.ts";
import { CAR_BOX } from "./ragdoll-props.ts";
import { DOLL_REACH, NEAR_HOLD, NEAR_MARGIN, PROP_BAND_HIGH, PURSE_REACH } from "./ragdoll-cars.ts";
import type { RagCar } from "./ragdoll-car-view.ts";
import { dollGroups, MAX_ACC, STEP, thrownGroups } from "./ragdoll-config.ts";
import { CALM_FOR, type Doll, GROUND_ANGULAR, GROUND_LINEAR, give, isCalm, limit, lowestPoint, PARTS, SETTLE_AFTER, SETTLE_ANGULAR, SETTLE_LINEAR } from "./ragdoll-body.ts";
import { brace } from "./ragdoll-joints.ts";
import { hypot2, hypot3 } from "../kernel/physics-core.js";
import { FIT_AHEAD, WANT_PARTS } from "./ragdoll-wire.ts";
import { GRACE, INTERNAL_PASSES, ITERATIONS, RagdollPool, STEP_LOG } from "./ragdoll-pool.ts";
import { readLinvel, readTranslation } from "../kernel/rapier.ts";

const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _r = new THREE.Vector3();
const _c = new THREE.Vector3();
const _cq = new THREE.Quaternion();
/** A part's position and velocity read from Rapier (`readTranslation`, `readLinvel`). */
const _pos = new Float64Array(3);
const _lin = new Float64Array(3);

/** Torso speed (m/s) under which a dummy counts as lying still. */
const REST_SPEED = 0.4;

/**
 * Sim seconds a throw judged before Rapier is in may wait for it; later it is dropped (a dummy out of a car that
 * stopped a second ago reads as a glitch). Rapier lands 0.45 s after `ready` in a production build, a fleet's
 * first hit 1–2 s after it.
 */
const PENDING_MAX = 1;
/** The step rate (Hz) while knocked props alone are out and none moves fast: rigid shapes with no joints to tear, with CCD (`PropBodies`) for the walls a coarser step would get wrong. */
const PROP_STEP_HZ = 120;
const PROP_STEP = 1 / PROP_STEP_HZ;
/**
 * A knocked prop any point of whose shape moves faster than this (m/s: its middle's speed plus its turn times its reach)
 * keeps the world at `STEP`: at 1/120 a spinning cone flung at 31 m/s landed with its tip 110 mm in the ground. Deepest
 * lowest point over 80 run-overs of a lying cone at 10-40 m/s: 110.8 mm at 1/120, 50.4 with this at 12 m/s, 22.8 at 8,
 * 23.0 at 1/480 throughout.
 */
const PROP_FAST = 8;
/** The solver's iterations and internal passes while a thrown dummy is out (`thrownOut`): at 4 x 2 a landing arm sank 6.4 cm (bar 5) through the joint chain's pull; at 6 x 3 the deepest of the 28 range throws is 3.9 cm and the monster's flat throw 54.8 m (54.6 at 4 x 2, 56.6 at 6 x 2, 65.4 at 8 x 2: its slide is chaotic in the solver). */
const THROWN_ITERATIONS = 6;
const THROWN_PASSES = 3;
/** The skin's hits, the spin limit and the purses are judged at this rate (Hz) whatever `STEP` is: `HIT_DV` is a speed change per interval. */
const WATCH_HZ = 120;
const WATCH = 1 / WATCH_HZ;
const WATCH_EVERY = Math.round(WATCH / STEP);
/** A car moving faster than this (m/s) and this near (m) to a dummy that lies asleep keeps the world stepping (a car moves 1.2 m a frame at 70 m/s; a wreck lying beside him does not); the barrier's reach is its half diagonal. A sleeping knocked prop is stirred only by such a car that can touch it this frame (`PropBodies.touches`). */
const WAKE_SPEED = 0.5;
const WAKE_NEAR = 10;
const BARRIER_REACH = hypot2(BARRIER_HALF.x, BARRIER_HALF.z);

/**
 * A part whose velocity jumps by this much (m/s) in one step has hit something (gravity adds 0.08 per step): the skin
 * gives once at its first step (`hits`). Rapier's contact events say the same, but `drainCollisionEvents` passes a JS
 * closure through the wasm, and Vite's dev server serves the package's glue module twice (the closure's slot is not in
 * the other copy's table): every step then throws "reading 'memory'" and the dummy never lands (measured in the
 * browser; a production build has one copy).
 */
export const HIT_DV = 4;
/** Dolls whose body hits a frame the audio can take (one each, the hardest), and the floats of a hit: x, y, z, speed change, doll slot. */
export const BODY_HIT_LOG = 8;
export const BODY_HIT_FLOATS = 5;
/** A grown-up's torso centre this near (m) the ground (anybody smaller's: as much nearer): he has touched down (lying, it rests at 0.1–0.3 m; thrown, it is over 0.5 m). */
export const GROUND_REACH = 0.45;

/** The stepping layer: one frame's physics and draw (`stepWorld`), its sleep test, which cars need a proxy, and the skin and settling that run after each step. */
export abstract class RagdollStepper extends RagdollPool {
  /** The hits the skin gave since the audio last took them (`bodyHits` of them, `BODY_HIT_FLOATS` each): the skin's give is the hit's own record. */
  readonly bodyHitLog = new Float32Array(BODY_HIT_LOG * BODY_HIT_FLOATS);
  bodyHits = 0;
  /** Somebody thrown flies, slides or rolls, or is about to be put out: a walker while he is down too; one who has lain still (`SETTLE_AFTER`), on the ground or a roof, no longer counts, nor does a walker on his feet. */
  get thrownMoving(): boolean {
    if (this.pending.length > 0 || this.dressing.size > 0) return true;
    for (let s = 0; s < this.dolls.length; s++) {
      const d = this.dolls[s]!;
      if (d.live && (d.driven ? this.walkers[s]!.state === "down" : d.still < SETTLE_AFTER)) return true;
    }
    return false;
  }

  /** A thrown dummy (live, not the player's walker) is out and awake: one lying asleep needs no finer solver, which costs every walker's steps over a fifth more. */
  private thrownOut(): boolean {
    for (const d of this.dolls) if (d.live && !d.driven && !d.bodies[0]!.isSleeping()) return true;
    return false;
  }

  /** A hit of doll `slot` at (x, y, z) changing speed by `change` m/s, kept for the audio until it takes it: a doll keeps its hardest hit, and dolls past `BODY_HIT_LOG` are dropped. */
  logBodyHit(x: number, y: number, z: number, change: number, slot: number): void {
    const log = this.bodyHitLog;
    let o = 0;
    while (o < this.bodyHits * BODY_HIT_FLOATS && log[o + 4] !== slot) o += BODY_HIT_FLOATS;
    if (o === this.bodyHits * BODY_HIT_FLOATS) {
      if (this.bodyHits >= BODY_HIT_LOG) return;
      this.bodyHits++;
    } else if (log[o + 3]! >= change) return;
    log[o] = x;
    log[o + 1] = y;
    log[o + 2] = z;
    log[o + 3] = change;
    log[o + 4] = slot;
  }

  private noteBodyHit(body: Doll["bodies"][number], change: number, slot: number): void {
    readTranslation(body, _pos, 0);
    this.logBodyHit(_pos[0]!, _pos[1]!, _pos[2]!, change, slot);
  }

  /** The body hits logged since the last call, as `BODY_HIT_FLOATS` floats each, and the log emptied: the world's worker sends them to the main thread's audio. Null when there are none: a null crosses to the main thread with no allocation, an empty array does not. */
  takeBodyHits(): Float32Array | null {
    if (this.bodyHits === 0) return null;
    const taken = this.bodyHitLog.slice(0, this.bodyHits * BODY_HIT_FLOATS);
    this.bodyHits = 0;
    return taken;
  }

  /** Before the walkers are controlled each frame: bodies that meet are judged (`RagdollThrower.meetWalkers`). */
  protected meetWalkers(_dt: number): void {}

  /** A scene's one patch (`setSolids`) is in the world while its ground is the active one, and out when it is not: built on the first frame after the scene is set, which has hidden its posts by then. */
  private keepScenePatch(on: boolean): void {
    if (!on) this.freeScenePatch();
    else if (this.course!.track === null) this.buildScenePatch();
  }

  /**
   * A reel plays, and a car it does not draw is no body here: it is another clip's, left where that clip ended. The engine sets it every frame. Off anywhere else, where a car that is not
   * drawn may still stand there (`OpenWorldCarLod` hides one no eye sees).
   */
  drawnOnly = false;

  /** Whether `car` is a body the dummies, their purses and the knocked props can meet. */
  private isBody(car: RagCar): boolean {
    return !car.falling && !car.vaporized && (car.group.visible || !this.drawnOnly);
  }

  /** The frame's physics and its draw, here: what `update` does in this thread and the world's worker does for each posted frame. `loose`: the frame's loose car bodies (`recordLoose`). */
  stepWorld(dt: number, cars: readonly RagCar[], authority: boolean, sandbox: boolean, barrier: THREE.Object3D | null, loose: Float64Array): void {
    this.authority = authority;
    this.sandbox = sandbox;
    const world = this.world;
    for (const t of this.pending) t.age += dt;
    if (!world) return;
    for (const t of this.pending) if (t.age <= PENDING_MAX) this.spawn(t);
    this.pending.length = 0;
    this.wake();
    this.props.harden(this.dolls, dt);
    const sceneOn = this.course !== null && activeGround() === this.course.ground;
    this.props.here(sceneOn);
    this.keepScenePatch(sceneOn);
    if (this.live === 0 && this.props.count === 0 && this.boxes.asleep() && this.ropes.count === 0) {
      this.loose.clear();
      for (let i = 0; i < MAX_CARS; i++) this.proxies.follow(i, null);
      this.ropes.finish(dt, this.ropeReport.floats);
      this.wanted.fill(0);
      return;
    }
    this.proxies.at(++this.frameNo);
    this.loose.follow(loose, this.dolls, this.proxies.teleport || this.slept);
    const dormant = this.dormant(cars, barrier, dt);
    // The proxies stood still while nothing stepped: jump them to where the cars are now instead of flinging dummies.
    this.proxies.teleport ||= this.slept;
    this.slept = dormant;
    for (let i = 0; i < MAX_CARS; i++) {
      const alive = i < cars.length && this.isBody(cars[i]!);
      this.wanted[i] = alive ? this.near(i, cars[i]!, dt, FIT_AHEAD) : 0;
      // In the worker a car whose cage has not been sent has no proxy yet.
      const car = alive && (!this.hosted || cars[i]!.cage !== null) && this.near(i, cars[i]!, dt) !== 0 ? cars[i]! : null;
      if (car) this.proxies.frame(i, car);
      this.proxies.follow(i, car ? this.proxies.frames[i]! : null);
      if (car) {
        this.proxies.fitProxy(i, car);
      }
      // Its lower box where this frame's steps take it: a knocked prop it would squeeze against a wall, or has swallowed, lets it by.
      if (car) this.props.press(i, car.group.position, car.group.quaternion, car.velocity, dt, this.proxies.boxes);
    }
    this.proxies.follow(MAX_CARS, barrier);
    this.proxies.teleport = false;
    this.proxies.glassNear(cars, dt);
    this.ropes.follow(cars);
    // Whole steps out of the accumulator (`STEP` with a dummy out or a knocked prop moving fast, `PROP_STEP` for knocked
    // props alone), each proxy a step further along its frame's path.
    const step = this.live > 0 || !this.boxes.asleep() || this.props.faster(PROP_FAST) ? STEP : PROP_STEP;
    const lead = this.acc;
    this.acc = dormant ? 0 : Math.min(lead + dt, MAX_ACC);
    const steps = Math.floor(this.acc / step + 1e-6);
    if (steps > 0 && step !== this.step) {
      this.step = step;
      world.timestep = step;
    }
    if (steps > 0) {
      this.proxies.gatherParts();
      for (let i = 0; i < MAX_CARS; i++) if (this.proxies.on[i]) this.proxies.cull(i, cars, false, dt, steps * step);
    }
    if (steps > 0) for (let s = 0; s < this.dolls.length; s++) if (this.dolls[s]!.live) this.holdDollGround(s, this.dolls[s]!);
    if (steps > 0) this.purses?.takeGround();
    if (steps > 0) this.props.gate();
    if (steps > 0) this.meetWalkers(steps * step);
    if (steps > 0) for (let s = 0; s < this.dolls.length; s++) this.walkers[s]!.control(steps * step, this.untangle.carry, s * 3);
    if (steps > 0) this.goDown(world, steps * step);
    for (let j = 1; j <= steps; j++) {
      // Per step: a lying dummy a car or prop wakes inside this frame's loop gets the finer solver from the next step on.
      const thrown = this.thrownOut();
      world.numSolverIterations = thrown ? THROWN_ITERATIONS : ITERATIONS;
      world.integrationParameters.numInternalPgsIterations = thrown ? THROWN_PASSES : INTERNAL_PASSES;
      this.proxies.move(Math.min(1, (j * step - lead) / dt));
      this.loose.move(Math.min(1, (j * step - lead) / dt));
      this.ropes.move(Math.min(1, (j * step - lead) / dt), step);
      // One step this frame: the pose before it is the last frame's last (nothing moves a part between steps but a step).
      if (j === steps) {
        for (const d of this.dolls) {
          if (!d.live) continue;
          if (steps === 1) d.prev.set(d.cur);
          else this.capture(d, d.prev);
        }
      }
      if (j === steps) this.purses?.capture(false);
      if (j === steps) this.props.capture(false);
      this.proxies.glassTouch(cars, authority);
      this.loose.partTouch(step, authority);
      this.props.strikeDolls(this.dolls, step, this.goLimp);
      this.proxies.recull(cars, dt, (steps - j + 1) * step);
      const stepAt = performance.now();
      this.untangle.step(world);
      this.stepMs[this.steps++ % STEP_LOG] = performance.now() - stepAt;
      if (++this.tick % WATCH_EVERY !== 0) continue;
      this.purses?.advance(WATCH_EVERY * STEP);
      for (let s = 0; s < this.dolls.length; s++) {
        const d = this.dolls[s]!;
        if (!d.live) continue;
        if (!d.driven) this.hits(s, d);
        // Damped while he slides, not once he has come to rest: he would creep on for seconds.
        else if (this.walkers[s]!.state === "down" && d.speed >= REST_SPEED) this.touchDown(d);
        else this.leaveGround(d);
        limit(d.bodies);
      }
    }
    this.acc = Math.max(0, this.acc - steps * step);
    if (steps > 0 && this.live > 0) this.untangle.frame(world, this.dolls, steps * step);
    this.alpha = dormant ? 1 : Math.min(1, this.acc / step);
    if (steps > 0) for (const d of this.dolls) if (d.live) this.capture(d, d.cur);
    if (steps > 0) for (const d of this.dolls) if (d.live) d.stepped = true;
    if (steps > 0) this.purses?.capture(true);
    if (steps > 0) this.props.capture(true);
    if (steps > 0) this.boxes.capture();
    for (let s = 0; s < this.dolls.length; s++) {
      const d = this.dolls[s]!;
      if (!d.live) continue;
      d.age += dt;
      if (d.apart >= 0) this.joinOwnCar(s, d);
      if ((d.age > d.life && d.ropes === 0) || torsoY(d) < -30 || this.fellOff(d)) {
        this.despawn(s, true);
        continue;
      }
      readLinvel(d.bodies[0]!, d.vel, 0);
      d.speed = hypot3(d.vel[0]!, d.vel[1]!, d.vel[2]!);
      d.still = d.speed < REST_SPEED ? d.still + dt : 0;
      if (!d.driven) this.calm(d, dt, this.untangle.pushed[s] === 1);
      if (this.hosted) continue;
      this.draw(s, d);
    }
    if (!this.hosted) this.purses?.pose(this.alpha, this.drawnFloor);
    this.props.advance(dt, this.step);
    this.props.pose(this.alpha);
    this.ropes.finish(dt, this.ropeReport.floats);
  }

  /**
   * A thrown dummy collides with the car he is apart from (`Doll.apart`) at `GRACE` s, and one who left a door seated (`Doll.early`) from the step all of him is `CLEAR_MARGIN` clear of its proxy
   * (no pillar to pass through, nothing to shove him out of). A part whose groups a caller set is left as it is.
   */
  private joinOwnCar(s: number, d: Doll): void {
    if (d.age < GRACE) {
      if (!d.early || !d.stepped) return;
      for (let k = 0; k < d.bodies.length; k++) if (!this.proxies.clearOf(d.apart, d.bodies[k]!.collider(0))) return;
    }
    const before = thrownGroups(s, d.apart);
    const now = dollGroups(s);
    d.apart = -1;
    for (let k = 0; k < d.bodies.length; k++) {
      const c = d.bodies[k]!.collider(0);
      if (c.collisionGroups() === before) c.setCollisionGroups(now);
    }
  }

  /** The figures struck where they stood go down as people do (`Fall`); a walker's fall is his walker's to drive. */
  private goDown(world: World, dt: number): void {
    for (let s = 0; s < this.dolls.length; s++) {
      const d = this.dolls[s]!;
      if (!d.live || d.driven || !d.fall.active) continue;
      const ground = activeGround().heightAt(d.cur[0]!, d.cur[2]!, d.cur[1]!);
      d.fall.drive(world, d, dt, d.cur[1]! - (Number.isFinite(ground) ? ground : 0));
    }
  }

  /** Whether his lowest point has fallen off the active ground's rim (`fellOffRim`): he is put away at once, not 30 m down. */
  private fellOff(d: Doll): boolean {
    if (!activeGround().rimmed) return false;
    lowestPoint(d.cur, _c, d.size, d.rig);
    return fellOffRim(_c.x, _c.y, _c.z);
  }

  /**
   * Nothing to step: every dummy, purse thing and knocked prop lies asleep; no car moving over `WAKE_SPEED` nor the
   * barrier is within `WAKE_NEAR` of a dummy, no such car can touch a knocked prop this frame (`touches`), and the
   * barrier is not within `WAKE_NEAR` of one.
   */
  protected dormant(cars: readonly RagCar[], barrier: THREE.Object3D | null, dt: number): boolean {
    if (this.ropes.count > 0) return false;
    if (this.purses && !this.purses.asleep()) return false;
    if (!this.props.asleep()) return false;
    if (!this.boxes.asleep() || this.loose.moving > 0) return false;
    for (const d of this.dolls) {
      if (!d.live) continue;
      if (!d.bodies[0]!.isSleeping() || this.stirred(_r.set(d.cur[0]!, d.cur[1]!, d.cur[2]!), cars, barrier)) return false;
    }
    if (barrier && this.props.touches(barrier.position, WAKE_NEAR + BARRIER_REACH, 0, 0)) return false;
    for (let i = 0; i < cars.length && i < MAX_CARS; i++) {
      const car = cars[i]!;
      if (this.isBody(car) && car.velocity.lengthSq() > WAKE_SPEED ** 2 && this.props.touches(car.group.position, this.proxies.reach[i]!, car.velocity.length(), dt)) return false;
    }
    return true;
  }

  /** Is the barrier, or a car moving over `WAKE_SPEED`, within `WAKE_NEAR` of `p`? */
  protected stirred(p: THREE.Vector3, cars: readonly RagCar[], barrier: THREE.Object3D | null): boolean {
    if (barrier && barrier.position.distanceTo(p) < WAKE_NEAR + BARRIER_REACH) return true;
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i]!;
      if (this.isBody(car) && car.velocity.lengthSq() > WAKE_SPEED ** 2 && car.group.position.distanceTo(p) < WAKE_NEAR) return true;
    }
    return false;
  }

  /**
   * Does car `i` need its proxy in the world: a dummy out within `DOLL_REACH` plus `NEAR_MARGIN` and two frames of both their travels
   * of the car's box (`CAR_BOX`; its sphere of `reach` before its first fit), a purse thing within its reach, or a knocked prop it can
   * touch within a frame of `dt` (`touches`)? A proxy already in the world stays until `NEAR_HOLD` m further out. A car that gets in
   * from outside in one frame moved over 4 m, which `CarProxies.follow` teleports for anyway, so the proxy it gets is the one it had.
   * `frames` > 1: whether it will within that many frames (the cars the main thread should send cages of, `FIT_AHEAD`), and an awake carton
   * within its reach counts too. `WANT_PARTS` when a knocked prop or carton is the reason (its parts that stand out meet them), 1 a dummy or purse, 0 none.
   */
  protected near(i: number, car: RagCar, dt: number, frames = 1): number {
    const { boxes, reach: reaches, whole, on } = this.proxies;
    const p = car.group.position;
    const hung = car.hungBody ?? null;
    const reachOf = hung === null ? reaches[i]! : Math.max(reaches[i]!, hung.reach);
    // How far (m) what stands on the car reaches over the box below.
    const over = hung === null ? 0 : Math.max(0, hung.top - PROP_BAND_HIGH);
    // The props first, as before any dummy: a car that can touch a knocked prop this frame gets its whole proxy (`cull`).
    const touched = this.props.touches(p, reachOf, car.velocity.length(), dt * frames);
    if (frames === 1) whole[i] = touched ? 1 : 0;
    if (touched || (frames > 1 && !this.boxes.asleep() && this.boxes.touches(p, reachOf + car.velocity.length() * dt * frames))) return WANT_PARTS;
    const hold = on[i] ? NEAR_HOLD : 0;
    const frame = Math.min(dt, MAX_ACC) * frames;
    const speed = car.velocity.length();
    // The car's box as fitted (`CAR_BOX`: its centre height, forward offset and half extents, in the car's frame), else its reach sphere.
    const b = i * CAR_BOX;
    const boxed = boxes[b + 2]! > 0;
    if (boxed) _cq.copy(car.group.quaternion).invert();
    for (let s = 0; s < this.dolls.length; s++) {
      const d = this.dolls[s]!;
      if (!d.live) continue;
      const r = DOLL_REACH + NEAR_MARGIN + hold + 2 * (speed + d.speed) * frame;
      _c.set(d.cur[0]! - p.x, d.cur[1]! - p.y, d.cur[2]! - p.z);
      if (!boxed) {
        const reach = r + reachOf;
        if (_c.lengthSq() < reach * reach) return 1;
        continue;
      }
      _c.applyQuaternion(_cq);
      const ex = Math.max(Math.abs(_c.x) - boxes[b + 2]!, 0);
      const ey = Math.max(Math.abs(_c.y - boxes[b]! - over / 2) - boxes[b + 3]! - over / 2, 0);
      const ez = Math.max(Math.abs(_c.z - boxes[b + 1]!) - boxes[b + 4]!, 0);
      if (ex * ex + ey * ey + ez * ez < r * r) return 1;
    }
    return this.purses !== null && this.purses.near(p, reachOf + PURSE_REACH + NEAR_MARGIN + hold) ? 1 : 0;
  }

  /**
   * After a step: a part that has just hit something (`HIT_DV`) gives at each of its joints (`give`), once per hit (a hit
   * runs a few steps; only its first counts). His torso touching down for the first time damps him harder from then on.
   * Velocities are recorded after the giving, so its own change is not read as the next hit: read again only when a
   * part gave.
   */
  protected hits(s: number, d: Doll): void {
    const o = s * PARTS.length * 4;
    let gave = false;
    for (let k = 0; k < PARTS.length; k++) {
      readLinvel(d.bodies[k]!, _lin, 0);
      const i = o + 4 * k;
      const fresh = this.vel[i + 3] === 3;
      const change = fresh ? 0 : hypot3(_lin[0]! - this.vel[i]!, _lin[1]! - this.vel[i + 1]!, _lin[2]! - this.vel[i + 2]!);
      const jump = change > HIT_DV;
      if (jump && this.vel[i + 3] === 0) {
        give(d.bodies, k);
        gave = true;
        this.noteBodyHit(d.bodies[k]!, change, s);
      }
      this.vel[i] = _lin[0]!;
      this.vel[i + 1] = _lin[1]!;
      this.vel[i + 2] = _lin[2]!;
      this.vel[i + 3] = jump ? 1 : 0;
    }
    if (gave && d.braced) {
      brace(this.world!, d.joints, false);
      d.braced = false;
    }
    if (gave) for (let k = 0; k < PARTS.length; k++) readLinvel(d.bodies[k]!, this.vel, o + 4 * k);
    this.touchDown(d);
  }

  /** The torso of `d`, who falls, touches the ground for the first time: from now on he is damped as one who slides along it (`GROUND_LINEAR`). */
  private touchDown(d: Doll): void {
    if (d.ground) return;
    readTranslation(d.bodies[0]!, _pos, 0);
    // At his own height: under a bridge the road is his ground, not the deck over him.
    const g = activeGround().heightAt(_pos[0]!, _pos[2]!, _pos[1]!);
    if (_pos[1]! - (Number.isFinite(g) ? g : 0) >= GROUND_REACH * d.size) return;
    // Flung from lying, his torso starts under GROUND_REACH: ground damping waits until he comes down.
    readLinvel(d.bodies[0]!, _lin, 0);
    if (_lin[1]! > 0) return;
    d.ground = true;
    for (const body of d.bodies) {
      body.setLinearDamping(GROUND_LINEAR);
      body.setAngularDamping(GROUND_ANGULAR);
    }
  }

  /**
   * A dummy on the ground whose torso has lain still damps hard (`SETTLE_*`), then goes to sleep once his whole body
   * is calm (Rapier's own thresholds cannot be set from JS); one the untangle is pushing (`pushed`) is not calm.
   */
  protected calm(d: Doll, dt: number, pushed: boolean): void {
    if (d.ground && !d.settled && d.still >= SETTLE_AFTER) {
      d.settled = true;
      for (const b of d.bodies) {
        b.setLinearDamping(SETTLE_LINEAR);
        b.setAngularDamping(SETTLE_ANGULAR);
      }
    }
    d.calm = d.ground && !pushed && isCalm(d.bodies, d.size, d.rig) ? d.calm + dt : 0;
    if (d.calm >= CALM_FOR && !d.bodies[0]!.isSleeping()) for (const b of d.bodies) b.sleep();
  }
}

/** `d`'s torso height (m). */
function torsoY(d: Doll): number {
  readTranslation(d.bodies[0]!, _pos, 0);
  return _pos[1]!;
}
