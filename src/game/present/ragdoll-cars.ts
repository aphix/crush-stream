import * as THREE from "three";
import type { Collider, Cuboid, RigidBody, World } from "@dimforge/rapier3d-simd";
import type { CageView, RagCar } from "./ragdoll-car-view.ts";
import { CLASS_LIFT } from "../vehicle/constants.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { glassCorners } from "../vehicle/car-glass.ts";
import { LAG, type PartHit } from "./ragdoll-wire.ts";
import { carClass, classStats } from "../vehicle/vehicle-classes.ts";
import { disable, readRotation, readTranslation, type Rapier } from "../kernel/rapier.ts";
import { BARRIER_HALF } from "../contact/sat.ts";
import { hypot3 } from "../kernel/physics-core.js";
import { store3f, store4f } from "../kernel/store.ts";
import { PURSE_BODIES, type Purses } from "./ragdoll-purse.ts";
import { CAR_BOX } from "./ragdoll-props.ts";
import { BALL_FLOATS, HungProxies } from "./hung-proxies.ts";
import { BELT_Y, BOX_FLOATS, PANE_CORNERS, PANE_FLOATS, PANE_GONE, PANES, PROXY_BOXES, ProxyFitter, UNDER } from "./ragdoll-proxy.ts";
import type { Doll } from "./ragdoll-body.ts";
import { KEPT_OFF, PartReach } from "./ragdoll-reach.ts";
import { carGroups, FIXED_GROUPS, MAX_ACC, SLOTS, STEP } from "./ragdoll-config.ts";

/** Jersey barrier height (m): the barrier-block prefab's art. */
const BARRIER_H = 0.81;
/**
 * A car's proxy is in the world only while a dummy's torso is within `DOLL_REACH` (torso centre to the tip of a limb, m) plus
 * `NEAR_MARGIN` (m) of the car's box, or a purse thing within `PURSE_REACH` (m) of its reach, and `NEAR_HOLD` (m) more once it is in:
 * every collider in Rapier's world costs every step (`addCuboid`).
 */
export const DOLL_REACH = 1.5;
export const PURSE_REACH = 0.5;
export const NEAR_MARGIN = 0.5;
export const NEAR_HOLD = 0.5;
/**
 * The band of a car (m, car-local, origin on the ground) a standing prop meets: its bumper band, 5 cm up to the bonnet line.
 * The props' squeeze (`PropBodies.press`) takes the car as a box of the cage's plan this high (and `UNDER` under the ground).
 */
export const PROP_BAND_LOW = 0.05;
export const PROP_BAND_HIGH = 0.85;
/** A car proxy's reach (m) until its first fit (`shape`): over a cage's plan (a sedan's 0.8 × 1.95 m, a hair more) and `UNDER`. */
const FIRST_REACH = hypot3(1, UNDER, 2.2);
/** A pane's bounce (restitution, the higher of the pair counts, so it beats the dummy's 0): a torso that cracks it comes off it. */
const PANE_BOUNCE = 0.3;
/** All six panes shattered (`glassBits`): nothing left for a torso to strike. */
const ALL_GONE = 0xaaa;
/**
 * Glass rule (owner, 2026-10-06): a dummy's torso (never a limb or the head) that touches another car's pane while closing
 * on it at this speed (m/s) or faster strikes it (`hitGlass`): an intact pane cracks and holds, so he bounces off; a cracked
 * one shatters, so he goes through. 4 m/s is the speed change the skin already counts as a hit (`HIT_DV`): a torso slid,
 * rolled or dropped against a pane (under 1 m/s lying, about 3 m/s off a car's roof height) or coming back off a hit's
 * bounce (`PANE_BOUNCE` × the hit) does nothing; every throw into a car (car speed + 3 m/s out) is over it.
 */
const GLASS_FLOOR = 4;
/** Panes are tried for a torso whose centre is this near (m) a car's origin (its farthest pane corner is 2.2 m out), plus both speeds' frame of travel. */
const GLASS_REACH = 3;
/** How far out (m) a pane is looked at for a coming touch, and the gap past which a touch has ended (a new one can strike). */
const GLASS_SEE = 0.15;
const GLASS_SEP = 0.03;
/** A torso this near (m) a pane, past what it closes in one step, is on it: Rapier's contacts start within millimetres. */
const GLASS_SKIN = 0.005;
/**
 * A touch strikes a pane only this square to its glass (cos of the angle between the contact's normal and the slab's face normal): a
 * blow on the face (head-on, 1; a torso flat on a tilted door window, 0.97) breaks it, a graze of the slab's edge or padding (0.41, the
 * windshield's corner met by a door strike) does not. 45°.
 */
const FACE_COS = Math.SQRT1_2;

/** A part is clear of a car's proxy only when it is this far (m) from every leaf and standing pane slab: a limb swinging back toward the car as he tumbles must not catch it. */
const CLEAR_MARGIN = KEPT_OFF;

/** How a car's leaves in the world were chosen: not at all, those within reach, every one. */
const CHOSEN = { none: 0, reached: 1, all: 2 } as const;

const _cq = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _qx = new THREE.Quaternion();
const _c = new THREE.Vector3();
const _out = new THREE.Vector3();
const _v = { x: 0, y: 0, z: 0 };
const _rot = { x: 0, y: 0, z: 0, w: 1 };
/** A proxy body's pose read from Rapier: position xyz, rotation xyzw. */
const _pose = new Float64Array(7);

/**
 * The cars as the dummies' world sees them: kinematic proxies (`carBodies`, moved a step at a time by `move`) carrying the leaves and
 * pane slabs fitted to each car's drawn body (`ProxyFitter`), only those a dummy, purse thing or knocked prop is near.
 */
export class CarProxies {
  /** Each car's lower box for the props' squeeze as last fitted, `CAR_BOX` floats (`PropBodies.press`): centre height and forward offset, half extents. */
  readonly boxes = new Float64Array(MAX_CARS * CAR_BOX);
  /** Each car proxy's reach (m): the farthest point of its plan and height from the car's origin (`shape`; `FIRST_REACH` until it is first fitted). */
  readonly reach = new Float32Array(MAX_CARS).fill(FIRST_REACH);
  /** Whether a knocked prop or purse thing is near each car, so `cull` puts all of its leaves in the world (set by `RagdollSystem.near`). */
  readonly whole = new Uint8Array(MAX_CARS);
  /** Each slot's drawn body (`frame`): the car's class body, null for none, and its frame in the world, which the proxy follows. */
  readonly frames = Array.from({ length: MAX_CARS }, () => new THREE.Object3D());
  /** The purses (`cull` keeps leaves near their things); set by `RagdollSystem.preload`. */
  purses: Purses | null = null;
  /** Each car's kinematic proxy, and the sandbox's jersey barrier's (`load`). */
  readonly carBodies: RigidBody[] = [];
  private barrierBody: RigidBody | null = null;
  /** The proxies (cars, then the barrier): last frame's pose then this frame's, 7 numbers each (position, rotation); which are on. */
  private readonly aim = new Float32Array((MAX_CARS + 1) * 14);
  readonly on = new Uint8Array(MAX_CARS + 1).fill(1);
  /** The proxies sat still while no dummy was out: jump them to the cars before the next step. */
  teleport = false;
  private R: Rapier | null = null;
  private world: World | null = null;
  /** `setCuboid`'s shape, reused: Rapier 0.19.3's `setHalfExtents` leaves its RawVector to the finalizer; `setShape` frees its RawShape. */
  private cuboid: Cuboid | null = null;
  /** Each car's leaves, `PROXY_BOXES` per car, and how many are fitted: its lower box, columns and slabs (`ProxyFitter`). */
  private readonly shapes: (Collider | null)[] = Array.from({ length: MAX_CARS * PROXY_BOXES }, () => null);
  private readonly shapeN = new Uint8Array(MAX_CARS);
  /**
   * Each car's pane slabs, `PANES` per car, in `GLASS_NAMES` order: its glass's own hull, built once a fit (`showPane`) and kept while
   * the fit stands, in the world (`paneIn`) or out of it (disabled), so a dummy flying past 32 cars builds no collider for each pane he
   * nears. Null: not built since its fit moved, or its pane is gone.
   */
  private readonly panes: (Collider | null)[] = Array.from({ length: MAX_CARS * PANES }, () => null);
  /** Per pane, 1 while its slab is in the world (enabled). */
  private readonly paneIn = new Uint8Array(MAX_CARS * PANES);
  /** Per pane, 1 when its fit spans no volume (a pane crushed flat): no hull, until the fit moves. */
  private readonly paneFlat = new Uint8Array(MAX_CARS * PANES);
  private readonly fitter = new ProxyFitter();
  private readonly hung = new HungProxies();
  /** Each car's fitted leaves (`BOX_FLOATS` each) and pane slabs (`PANE_FLOATS` each), kept for `cull`, which puts those near a dummy in the world. */
  private readonly leafFits = new Float64Array(MAX_CARS * PROXY_BOXES * BOX_FLOATS);
  private readonly paneFits = new Float64Array(MAX_CARS * PANES * PANE_FLOATS);
  /** Each leaf's bounding radius (m), and how far (m) from the car frame's origin the farthest reaches. */
  private readonly leafRad = new Float64Array(MAX_CARS * PROXY_BOXES);
  private readonly hull = new Float64Array(MAX_CARS);
  /** `gather`'s points in a car's frame: x, y, z and the distance (m) a sphere must be within, 4 each: `wide` of walkers and purse things, then the thrown torsos, which ask only for panes. */
  private readonly pts = new Float64Array(4 * SLOTS * (1 + PURSE_BODIES));
  private wide = 0;
  private ptN = 0;
  /** Per car, how its leaves were chosen for this frame's steps (`CHOSEN`); and 1 when its fit has changed since. */
  private readonly chosen = new Uint8Array(MAX_CARS);
  private readonly stale = new Uint8Array(MAX_CARS);
  private readonly parts: PartReach;
  /** The car each slot's proxy was last fitted to (`fitProxy`), its glass corners, its body lift (m), the cage fit it was fitted from (`CarCage.serial`), and its glass state as the slabs show it (`glassBits`, -1: refit). */
  private readonly fitted: (RagCar | null)[] = Array.from({ length: MAX_CARS }, () => null);
  private readonly glass: Float32Array[] = Array.from({ length: MAX_CARS }, () => new Float32Array(0));
  private readonly drawn: (THREE.Object3D | null)[] = Array.from({ length: MAX_CARS }, () => null);
  private readonly lift = new Float64Array(MAX_CARS);
  private readonly serial = new Int32Array(MAX_CARS);
  private readonly paneBits = new Int32Array(MAX_CARS).fill(-1);
  /** Per dummy slot, the cars whose panes his torso may reach this frame (`glassNear`) and how many; per slot and car, the panes he is touching (bits). */
  private readonly nearCars = new Uint8Array(SLOTS * MAX_CARS);
  private readonly nearN = new Uint8Array(SLOTS);
  private readonly touching = new Uint8Array(SLOTS * MAX_CARS);

  private readonly dolls: readonly Doll[];

  /** `sunk`: per part, how long it has been stuck in something (`Untangle.held`). */
  constructor(dolls: readonly Doll[], sunk: ArrayLike<number>) {
    this.dolls = dolls;
    this.parts = new PartReach(sunk);
  }

  /** The kinematic bodies, parked under the world: one per car and the sandbox's jersey barrier. */
  load(R: Rapier, world: World): void {
    this.R = R;
    this.world = world;
    this.hung.load(R, world);
    this.cuboid = new R.Cuboid(1, 1, 1);
    for (let i = 0; i < MAX_CARS; i++) this.carBodies.push(world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -100, i * 10)));
    this.barrierBody = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -100, -10));
    world.createCollider(R.ColliderDesc.cuboid(BARRIER_HALF.x, BARRIER_H / 2, BARRIER_HALF.z).setTranslation(0, BARRIER_H / 2, 0).setCollisionGroups(FIXED_GROUPS), this.barrierBody);
  }

  /** Slot `s`'s dummy was just thrown: no pane is touched or near yet. */
  release(s: number): void {
    this.touching.fill(0, s * MAX_CARS, (s + 1) * MAX_CARS);
    this.nearN[s] = 0;
  }

  /** Whether `part` is clear of car `i`'s proxy: `CLEAR_MARGIN` from every leaf or standing pane slab of it (one out of the world is farther off). */
  clearOf(i: number, part: Collider): boolean {
    // Until its boxes are chosen for the fit it has, one of them may appear on him.
    if (!this.on[i] || this.chosen[i] === CHOSEN.none || this.stale[i] === 1) return false;
    const body = this.carBodies[i]!;
    for (let k = 0, n = body.numColliders(); k < n; k++) {
      const other = body.collider(k);
      if (!other.isEnabled()) continue;
      if (part.contactCollider(other, CLEAR_MARGIN) !== null) return false;
    }
    return true;
  }

  /** The panes and parts struck since `takeStrikes` last emptied it (`LooseProxies` adds the parts); the sim hears of each `LAG` frames later (`RagdollSystem`, `RagdollRemote`). */
  readonly strikes: PartHit[] = [];
  /** Strikes the car's own glass has not caught up with yet: the frame they were struck in, the car, the pane, the pane's state after. */
  private overlay: { frame: number; car: number; pane: number; state: number }[] = [];
  private frameNo = 0;

  /** The frame the world is stepping now: a strike of an earlier frame the car's glass has caught up with (`LAG` frames) goes from the overlay. */
  at(frameNo: number): void {
    this.frameNo = frameNo;
    this.overlay = this.overlay.filter((s) => s.frame + LAG > frameNo);
  }

  /** No strike pending: a new run. */
  clearStrikes(): void {
    this.strikes.length = 0;
    this.overlay.length = 0;
  }

  /** Car `i`'s glass bits as the world has them: the car's own, a pane struck since it last caught up already in its new state. */
  private bitsOf(i: number, car: RagCar): number {
    let bits = car.glassBits();
    for (const s of this.overlay) {
      if (s.car !== i || ((bits >> (2 * s.pane)) & 3) >= s.state) continue;
      bits = (bits & ~(3 << (2 * s.pane))) | (s.state << (2 * s.pane));
    }
    return bits;
  }

  /** Pane `pane` of car `i` was struck by a torso this frame: shown in its next state at once, reported for the sim to apply. */
  private struck(i: number, pane: number): void {
    const state = Math.min(PANE_GONE, ((this.paneBits[i]! >> (2 * pane)) & 3) + 1);
    this.overlay.push({ frame: this.frameNo, car: i, pane, state });
    this.strikes.push({ car: i, part: pane, energy: 0, x: 0, y: 0, z: 0 });
  }

  /**
   * Kinematic proxy `i` (the barrier is `MAX_CARS`) onto `obj`'s pose, which `move` walks it to a step at a time (disabled without
   * one, so it costs the step nothing); a jump teleports instead of flinging dummies.
   */
  follow(i: number, obj: THREE.Object3D | null): void {
    const body = i < MAX_CARS ? this.carBodies[i]! : this.barrierBody!;
    if (!obj) {
      if (this.on[i]) {
        if (i < MAX_CARS) this.drop(i);
        disable(body);
        this.on[i] = 0;
        if (i < MAX_CARS) this.chosen[i] = CHOSEN.none;
      }
      return;
    }
    const a = this.aim;
    const o = 14 * i;
    const p = obj.position;
    const q = obj.quaternion;
    const jump = this.teleport || !this.on[i] || Math.abs(a[o + 7]! - p.x) + Math.abs(a[o + 8]! - p.y) + Math.abs(a[o + 9]! - p.z) > 4;
    if (!this.on[i]) {
      if (i === MAX_CARS) body.collider(0).setCollisionGroups(FIXED_GROUPS);
      body.setEnabled(true);
      this.on[i] = 1;
    }
    if (!jump) a.copyWithin(o, o + 7, o + 14);
    store3f(a, o + 7, p);
    store4f(a, o + 10, q);
    if (!jump) return;
    a.copyWithin(o, o + 7, o + 14);
    body.setTranslation(p, false);
    body.setRotation(q, false);
  }

  /** Every kinematic proxy `f` of the way along its frame's path (position lerped, rotation slerped). */
  move(f: number): void {
    const a = this.aim;
    for (let i = 0; i <= MAX_CARS; i++) {
      if (!this.on[i]) continue;
      const o = 14 * i;
      const body = i < MAX_CARS ? this.carBodies[i]! : this.barrierBody!;
      _v.x = a[o]! + (a[o + 7]! - a[o]!) * f;
      _v.y = a[o + 1]! + (a[o + 8]! - a[o + 1]!) * f;
      _v.z = a[o + 2]! + (a[o + 9]! - a[o + 2]!) * f;
      _qx.set(a[o + 3]!, a[o + 4]!, a[o + 5]!, a[o + 6]!).slerp(_qb.set(a[o + 10]!, a[o + 11]!, a[o + 12]!, a[o + 13]!), f);
      _rot.x = _qx.x;
      _rot.y = _qx.y;
      _rot.z = _qx.z;
      _rot.w = _qx.w;
      body.setNextKinematicTranslation(_v);
      body.setNextKinematicRotation(_rot);
    }
  }

  /**
   * Slot i's frame onto the drawn body of `car`: its class body (`classLift`, lifted and swayed on its springs) in the world, or
   * the whole car's when it has none. The proxy's colliders lie in the body mesh's own frame, the cage's.
   */
  frame(i: number, car: RagCar): void {
    if (this.fitted[i] !== car) this.drawn[i] = car.group.getObjectByName(CLASS_LIFT) ?? null;
    const frame = this.frames[i]!;
    const body = this.drawn[i]!;
    if (body === null) {
      frame.position.copy(car.group.position);
      frame.quaternion.copy(car.group.quaternion);
      return;
    }
    frame.position.copy(body.position).applyQuaternion(car.group.quaternion).add(car.group.position);
    frame.quaternion.copy(car.group.quaternion).multiply(body.quaternion);
  }

  /**
   * Car i's proxy onto `car`'s cage (`ProxyFitter`: the lower box and leaves from its fields, a slab at each pane of its glass)
   * when the slot holds another car, its class lift changed, the cage refit (`CarCage.serial`) or a pane's state changed (a
   * standing pane is the surface over its leaves, a gone one leaves the cage's own top), and each pane's slab in the world only
   * while the pane stands (`glassBits`).
   */
  fitProxy(i: number, car: RagCar): void {
    const lift = car.classLift ?? classStats(carClass(car)).lift;
    const cage = car.cage;
    if (cage === null) return;
    const bits = this.bitsOf(i, car);
    if (this.fitted[i] !== car || this.lift[i] !== lift || this.serial[i] !== cage.serial || bits !== this.paneBits[i]) {
      if (this.fitted[i] !== car || this.lift[i] !== lift) this.paneBits[i] = -1;
      if (this.fitted[i] !== car) this.glass[i] = glassCorners(car.style);
      this.fitted[i] = car;
      this.lift[i] = lift;
      this.serial[i] = cage.serial;
      this.shape(i, cage, lift, bits, car.style.proxyBelt ?? BELT_Y);
    }
    this.paneBits[i] = bits;
    this.hung.fit(i, car.hungBody ?? null, this.drawn[i]!);
  }

  /**
   * The cuboid at float offset `o` of `boxes` (`BOX_FLOATS` each) as a new collider of car `i`'s proxy. The world holds a collider only while it is
   * fitted: each one in it costs every `world.step()`, a parked one with no contact included (measured, 32-car city race with one
   * dummy out: 4 362 colliders, 35 ms a frame; 266 with the leaves removed, 0.8 ms).
   */
  private addCuboid(i: number, boxes: Float64Array, o: number): Collider {
    const R = this.R!;
    const desc = R.ColliderDesc.cuboid(boxes[o + 3]!, boxes[o + 4]!, boxes[o + 5]!)
      .setTranslation(boxes[o]!, boxes[o + 1]!, boxes[o + 2]!)
      .setRotation({ x: boxes[o + 6]!, y: boxes[o + 7]!, z: boxes[o + 8]!, w: boxes[o + 9]! })
      .setCollisionGroups(carGroups(i));
    return this.world!.createCollider(desc, this.carBodies[i]!);
  }

  /**
   * Car `i`'s pane `p` slab into the world: its hull (`paneFits`, `PANE_FLOATS`: its 8 corners, its glass's own quad) built the first time
   * its fit is wanted, enabled again after. False when its corners span no volume (a pane crushed flat): no slab.
   */
  private showPane(i: number, p: number): boolean {
    const s = i * PANES + p;
    const c = this.panes[s];
    if (c) {
      c.setEnabled(true);
      // The car may have been out of the world meanwhile, which took the slab's groups (`disable`).
      c.setCollisionGroups(carGroups(i));
    } else {
      if (this.paneFlat[s] === 1) return false;
      const R = this.R!;
      const o = s * PANE_FLOATS + PANE_CORNERS;
      const desc = R.ColliderDesc.convexHull(Float32Array.from(this.paneFits.subarray(o, o + 24)));
      if (!desc) {
        this.paneFlat[s] = 1;
        return false;
      }
      desc.setCollisionGroups(carGroups(i)).setRestitution(PANE_BOUNCE).setRestitutionCombineRule(R.CoefficientCombineRule.Max);
      this.panes[s] = this.world!.createCollider(desc, this.carBodies[i]!);
    }
    this.paneIn[s] = 1;
    return true;
  }

  /** Car `i`'s pane `p` slab out of the world, its hull kept for its fit (disabled). */
  private hidePane(s: number): void {
    this.panes[s]?.setEnabled(false);
    this.paneIn[s] = 0;
  }

  /** Pane slot `s`'s hull dropped: its fit moved. Its next `showPane` builds it again. */
  private forgetPane(s: number): void {
    const c = this.panes[s];
    if (c) this.world!.removeCollider(c, false);
    this.panes[s] = null;
    this.paneIn[s] = 0;
    this.paneFlat[s] = 0;
  }

  /** Car `i`'s proxy out of the world (its leaves removed, its slabs out with their hulls kept); `fitProxy` builds it again when a dummy or prop comes near. */
  drop(i: number): void {
    const world = this.world!;
    for (let k = 0; k < this.shapeN[i]!; k++) {
      const c = this.shapes[i * PROXY_BOXES + k];
      if (!c) continue;
      world.removeCollider(c, false);
      this.shapes[i * PROXY_BOXES + k] = null;
    }
    this.shapeN[i] = 0;
    this.hung.hideAll(i);
    for (let p = 0; p < PANES; p++) this.hidePane(i * PANES + p);
    this.paneBits[i] = -1;
    this.fitted[i] = null;
  }

  /** The cuboid at float offset `o` of `boxes` (`BOX_FLOATS` each) onto collider `c` of car `i`'s proxy: its size, its place and its turn on the car's body, and in the world. */
  private setCuboid(i: number, c: Collider, boxes: Float64Array, o: number): void {
    const he = this.cuboid!.halfExtents;
    he.x = boxes[o + 3]!;
    he.y = boxes[o + 4]!;
    he.z = boxes[o + 5]!;
    c.setShape(this.cuboid!);
    _v.x = boxes[o]!;
    _v.y = boxes[o + 1]!;
    _v.z = boxes[o + 2]!;
    c.setTranslationWrtParent(_v);
    _rot.x = boxes[o + 6]!;
    _rot.y = boxes[o + 7]!;
    _rot.z = boxes[o + 8]!;
    _rot.w = boxes[o + 9]!;
    c.setRotationWrtParent(_rot);
    // Placed on the body alone, the next step meets the new size where the old box stood: a hood's column up at the roof, a wall for one step.
    const body = this.carBodies[i]!;
    readTranslation(body, _pose, 0);
    readRotation(body, _pose, 3);
    _qb.fromArray(_pose, 3);
    _c.fromArray(boxes, o).applyQuaternion(_qb);
    _v.x = _c.x + _pose[0]!;
    _v.y = _c.y + _pose[1]!;
    _v.z = _c.z + _pose[2]!;
    c.setTranslation(_v);
    c.setRotation(_qb.multiply(_qx.fromArray(boxes, o + 6)));
  }

  /** Before a frame's steps: whom the leaves are chosen for. */
  gatherParts(): void {
    this.parts.gather(this.dolls);
    this.parts.look(true);
  }

  /**
   * Car `i`'s leaves and pane slabs in the world for `ahead` s of steps: the leaves a thrown dummy's parts can touch in them (`PartReach`); those near a walker (`DOLL_REACH`: he feels ahead,
   * and his camera sweeps them) or a purse thing; all of them while a knocked prop is near the car (`whole`) or for `all`. The panes go by the torsos. A pane that is gone has no slab.
   */
  cull(i: number, cars: readonly RagCar[], all: boolean, dt: number, ahead = dt): void {
    const everything = all || this.whole[i] === 1;
    this.chosen[i] = everything ? CHOSEN.all : CHOSEN.reached;
    if (!everything) this.gather(i, cars, dt);
    this.parts.ahead = ahead;
    this.putLeaves(i, everything);
    const paneO = i * PANES * PANE_FLOATS;
    for (let p = 0; p < PANES; p++) {
      if (((this.paneBits[i]! >> (2 * p)) & 3) === PANE_GONE) continue;
      const s = i * PANES + p;
      const shown = this.paneIn[s] === 1;
      const want = everything || this.within(this.paneFits, paneO + p * PANE_FLOATS, this.paneFits[paneO + p * PANE_FLOATS + 3]!, this.ptN, shown ? NEAR_HOLD : 0);
      if (want && !shown) this.showPane(i, p);
      else if (!want && shown) this.hidePane(s);
    }
    this.cullHung(i, everything);
  }

  /** The solids of a body hung on car `i` go by the torsos, as the panes do. */
  private cullHung(i: number, everything: boolean): void {
    const balls = this.hung.balls(i);
    if (balls === null) return;
    for (let o = 0; o < balls.length; o += BALL_FLOATS) {
      const k = o / BALL_FLOATS;
      const shown = this.hung.isShown(i, k);
      const want = everything || this.within(balls, o, balls[o + 3]!, this.ptN, shown ? NEAR_HOLD : 0);
      if (want && !shown) this.hung.show(i, k, this.carBodies[i]!);
      else if (!want && shown) this.hung.hide(i, k);
    }
  }

  /** Before each step, with `ahead` s of them left: a car whose fit changed, or whom a thrown part left the way it was foreseen to go, has its leaves chosen again. No leaf out of the world is touched in a step. */
  recull(cars: readonly RagCar[], dt: number, ahead: number): void {
    this.parts.look(false);
    this.parts.ahead = ahead;
    let timed = false;
    for (let i = 0; i < MAX_CARS; i++) {
      if (!this.on[i] || this.chosen[i] === CHOSEN.none) continue;
      const reached = this.chosen[i] === CHOSEN.reached;
      if (this.stale[i] === 0 && !(reached && this.parts.strayed(i, this.carBodies[i]!))) continue;
      if (!timed) this.parts.look(true);
      timed = true;
      if (reached) this.gather(i, cars, dt);
      this.putLeaves(i, !reached);
    }
  }

  /** Car `i`'s points for this frame, in its frame (`pts`). */
  private gather(i: number, cars: readonly RagCar[], dt: number): void {
    const frame = this.frames[i]!;
    _cq.copy(frame.quaternion).invert();
    const travel = 2 * Math.min(dt, MAX_ACC);
    const speed = cars[i]!.velocity.length();
    const purses = this.purses;
    this.ptN = 0;
    for (let thrown = 0; thrown < 2; thrown++) {
      for (let s = 0; s < this.dolls.length; s++) {
        const d = this.dolls[s]!;
        if (!d.live || d.driven === (thrown === 1)) continue;
        this.pts[4 * this.ptN] = d.cur[0]!;
        this.pts[4 * this.ptN + 1] = d.cur[1]!;
        this.pts[4 * this.ptN + 2] = d.cur[2]!;
        this.pts[4 * this.ptN++ + 3] = DOLL_REACH + NEAR_MARGIN + (speed + d.speed) * travel;
      }
      if (thrown === 1) continue;
      if (purses) this.ptN = purses.points(this.pts, this.ptN, PURSE_REACH + NEAR_MARGIN);
      this.wide = this.ptN;
    }
    for (let j = 0; j < 4 * this.ptN; j += 4) {
      _c.fromArray(this.pts, j).sub(frame.position).applyQuaternion(_cq);
      this.pts[j] = _c.x;
      this.pts[j + 1] = _c.y;
      this.pts[j + 2] = _c.z;
    }
  }

  private putLeaves(i: number, everything: boolean): void {
    this.stale[i] = 0;
    this.parts.hull = this.hull[i]!;
    if (!everything) this.parts.foresee(i, this.carBodies[i]!, this.aim, 14 * i + 7);
    for (let k = 0; k < this.shapeN[i]!; k++) {
      const n = i * PROXY_BOXES + k;
      const o = n * BOX_FLOATS;
      const c = this.shapes[n];
      const held = c !== null;
      const want = everything || this.parts.reaches(this.leafFits, o, this.leafRad[n]!, held) || this.within(this.leafFits, o, this.leafRad[n]!, this.wide, held ? NEAR_HOLD : 0);
      if (want && !held) this.shapes[n] = this.addCuboid(i, this.leafFits, o);
      else if (!want && held) {
        this.world!.removeCollider(c!, false);
        this.shapes[n] = null;
      }
    }
  }

  /** Is the sphere of `rad` m round the middle at float offset `o` of `fits` within `hold` of any of `gather`'s first `m` points? */
  private within(fits: Float64Array, o: number, rad: number, m: number, hold: number): boolean {
    for (let j = 0; j < 4 * m; j += 4) {
      if (hypot3(this.pts[j]! - fits[o]!, this.pts[j + 1]! - fits[o + 1]!, this.pts[j + 2]! - fits[o + 2]!) - rad < this.pts[j + 3]! + hold) return true;
    }
    return false;
  }

  /**
   * Car i's colliders fitted to `cage` raised by `lift` (`ProxyFitter`, the cabin from `belt` up): each leaf and pane slab in its place,
   * the leaves unused (and those they replace) in or out of the world, and what the props' squeeze (`CAR_BOX`) and the reach read of
   * the car: the cage's plan extent, its height and `UNDER`.
   */
  private shape(i: number, cage: CageView, lift: number, paneBits: number, belt: number): void {
    const fitter = this.fitter;
    const f = cage.fields;
    const was = this.shapeN[i]!;
    fitter.fit(f, cage.style, cage.planField(), this.glass[i]!, paneBits, belt);
    fitter.fitPanes(f, cage.style, this.glass[i]!);
    // The fit is kept per car: `cull` builds the leaves and slabs a dummy is near from it.
    const leafO = i * PROXY_BOXES * BOX_FLOATS;
    for (let n = 0; n < fitter.count * BOX_FLOATS; n++) this.leafFits[leafO + n] = fitter.boxes[n]!;
    this.stale[i] = 1;
    this.hull[i] = 0;
    for (let k = 0; k < fitter.count; k++) {
      const o = leafO + k * BOX_FLOATS;
      const rad = hypot3(this.leafFits[o + 3]!, this.leafFits[o + 4]!, this.leafFits[o + 5]!);
      this.leafRad[i * PROXY_BOXES + k] = rad;
      this.hull[i] = Math.max(this.hull[i]!, hypot3(this.leafFits[o]!, this.leafFits[o + 1]!, this.leafFits[o + 2]!) + rad);
    }
    const paneO = i * PANES * PANE_FLOATS;
    // Per pane, whether its fit moved: a hull is built again only then (each build allocates; a cage refit leaves most glass where it was).
    let moved = 0;
    for (let p = 0; p < PANES; p++) {
      for (let n = p * PANE_FLOATS; n < (p + 1) * PANE_FLOATS; n++) {
        if (this.paneFits[paneO + n] === fitter.panes[n]) continue;
        this.paneFits[paneO + n] = fitter.panes[n]!;
        moved |= 1 << p;
      }
    }
    this.shapeN[i] = fitter.count;
    // Those in the world now: refitted, or out of it past the fitted count (and a pane that is gone).
    for (let k = 0; k < was; k++) {
      const c = this.shapes[i * PROXY_BOXES + k];
      if (!c) continue;
      if (k < fitter.count) this.setCuboid(i, c, this.leafFits, leafO + k * BOX_FLOATS);
      else {
        this.world!.removeCollider(c, false);
        this.shapes[i * PROXY_BOXES + k] = null;
      }
    }
    // A slab's hull is its fit's: dropped when the fit moved (and built again at once if it was in the world), and with its pane when it
    // is gone. Disabled instead, a shattered windshield still stood in the step it shattered in (Rapier keeps a disabled collider's
    // contacts that step) and the torso that shattered it bounced off it.
    for (let p = 0; p < PANES; p++) {
      const s = i * PANES + p;
      const gone = ((paneBits >> (2 * p)) & 3) === PANE_GONE;
      if (((moved >> p) & 1) !== 0 || gone) {
        const shown = this.paneIn[s] === 1;
        this.forgetPane(s);
        if (shown && !gone) this.showPane(i, p);
      }
    }
    const width = Math.max(-f.planBox[0]!, f.planBox[1]!);
    const length = Math.max(-f.planBox[2]!, f.planBox[3]!);
    this.reach[i] = hypot3(width, Math.max(f.heightMax + lift, UNDER), length) + cage.style.step;
    const b = i * CAR_BOX;
    this.boxes[b] = (lift + PROP_BAND_HIGH - UNDER) / 2;
    this.boxes[b + 1] = (f.planBox[2]! + f.planBox[3]!) / 2;
    this.boxes[b + 2] = width;
    this.boxes[b + 3] = (PROP_BAND_HIGH + UNDER) / 2;
    this.boxes[b + 4] = (f.planBox[3]! - f.planBox[2]!) / 2;
  }

  /** Per dummy, the cars (never his own) with a pane standing that his torso may reach within this frame: `glassTouch` tries only those. */
  glassNear(cars: readonly RagCar[], dt: number): void {
    const a = this.aim;
    for (let s = 0; s < this.dolls.length; s++) {
      const d = this.dolls[s]!;
      let n = 0;
      for (let i = 0; d.live && i < cars.length && i < MAX_CARS; i++) {
        if (i === d.car || !this.on[i] || this.paneBits[i] === ALL_GONE) continue;
        const o = 14 * i + 7;
        const dx = d.cur[0]! - a[o]!;
        const dy = d.cur[1]! - a[o + 1]!;
        const dz = d.cur[2]! - a[o + 2]!;
        const reach = GLASS_REACH + (d.speed + cars[i]!.speed) * dt;
        if (dx * dx + dy * dy + dz * dz < reach * reach) this.nearCars[s * MAX_CARS + n++] = i;
      }
      this.nearN[s] = n;
    }
  }

  /**
   * Before a step: each dummy's torso against the standing panes of the cars near it (`glassNear`). A touch closing at
   * `GLASS_FLOOR` or faster strikes the pane once (`hitGlass`; this peer's glass only, `authority`): a pane it shatters
   * leaves the world before the step, so he goes through; one it cracks stays, so Rapier bounces him off it. A touch lasts
   * until he is `GLASS_SEP` off the pane again. Rapier is read (allocating) only for a torso within `GLASS_SEE` of a pane.
   * The pane asks (`normal2` is then the torso's exterior normal) because the torso-first query trips Rapier's
   * `unreachable` on a fresh torso collider.
   */
  glassTouch(cars: readonly RagCar[], authority: boolean): void {
    for (let s = 0; s < this.dolls.length; s++) {
      const n = this.nearN[s]!;
      if (n === 0) continue;
      const d = this.dolls[s]!;
      const torso = d.bodies[0]!.collider(0);
      for (let m = 0; m < n; m++) {
        const i = this.nearCars[s * MAX_CARS + m]!;
        const t = s * MAX_CARS + i;
        for (let p = 0; p < PANES; p++) {
          if (((this.paneBits[i]! >> (2 * p)) & 3) === 2) continue;
          const bit = 1 << p;
          const pane = this.paneIn[i * PANES + p] === 1 ? this.panes[i * PANES + p] : null;
          const c = pane ? pane.contactCollider(torso, GLASS_SEE) : null;
          const held = (this.touching[t]! & bit) !== 0;
          if (c === null || (held && c.distance > GLASS_SEP)) {
            this.touching[t] = this.touching[t]! & ~bit;
            continue;
          }
          if (held) continue;
          const v = d.bodies[0]!.linvel();
          const cv = cars[i]!.velocity;
          const closing = (v.x - cv.x) * c.normal2.x + (v.y - cv.y) * c.normal2.y + (v.z - cv.z) * c.normal2.z;
          // Not on the pane within this step yet.
          if (c.distance > Math.max(0, closing) * STEP + GLASS_SKIN) continue;
          this.touching[t] = this.touching[t]! | bit;
          if (closing < GLASS_FLOOR || !this.onFace(i, p, c.normal2) || !authority) continue;
          const car = cars[i]!;
          this.struck(i, p);
          this.fitProxy(i, car);
        }
      }
    }
  }

  /**
   * Is a touch with exterior normal `normal2` (the torso's, world) on car `i`'s pane `p` square to its glass, within `FACE_COS` of the
   * slab's outward face normal (its outer corner less its inner, `paneFits`, turned with the car)? Glass breaks to a blow on its face,
   * not one on the slab's edge: a torso thrown down-and-in at a sedan's door window at 10 m/s met the windshield slab's padded top corner
   * over the door's front (its contact normal 66° off the windshield's face), and cracked the windshield.
   */
  private onFace(i: number, p: number, normal2: THREE.Vector3Like): boolean {
    const f = this.paneFits;
    const o = (i * PANES + p) * PANE_FLOATS + PANE_CORNERS;
    _out.set(f[o]! - f[o + 12]!, f[o + 1]! - f[o + 13]!, f[o + 2]! - f[o + 14]!).normalize().applyQuaternion(this.frames[i]!.quaternion);
    return -(normal2.x * _out.x + normal2.y * _out.y + normal2.z * _out.z) >= FACE_COS;
  }
}
