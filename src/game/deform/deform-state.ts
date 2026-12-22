import * as THREE from "three";
import { computeNormalsFast } from "./fast-normals.ts";
import {
  round4,
  vec3,
  clampSpeed,
  forceTransfer,
  hypot2,
} from "./physics-util.ts";
import type { BodyPartName, MassName } from "../kernel/rig-spec.ts";
import { DeformParticleHelper, DeformRigHelper } from "./deform-helper.ts";
import { DeformHit } from "./deform-hit.ts";
import { FACE_TOP, faceFollow, SKIN_STRAIN } from "./load-crush.ts";
import { RES_SLOTS, SKIN_COUNT_BITS, WINDSCREEN, SKIN_COUNT_MASK, SKIN_K, SKIN_LEVER_STEPS, type Beam, type MassNode, type PointSkin } from "./deform-rig.ts";
import { CageStrain, maxCompression, sensorsByPart } from "./cage-measure.ts";
import { detSin, detCos } from "../kernel/physics-core.js";
import { CORNER_BLEND, CORNER_CENTRED, FAR_SIDE_DOT, MIN_IMPACT_ZONE, MIN_WEIGHT_SUM } from "./constants.ts";

/** Roof crush (m) from which the roof racks the windscreen's header: a roof landing (0.3 m and more) bends the frame the pane sits in, a nose hit's lag of the roof mass (0 baked crush) does not. */
const ROOF_RACKS_SCREEN = 0.1;
/** How far (m) a single nose hit's dynamic crush peaks short of its stroke: single 48–54 km/h hits at
 *  squash 0.32 and 0.4 all peak the block at the stroke's reach (stroke − 0.30) minus 0.06 ± 0.01 m. */
const STROKE_SHORTFALL = 0.06;
/** Throttle input this recent (s) still counts as "under power" for the settle rule. */
const POWER_HOLD = 0.1;
/**
 * How long (s) after its last contact a hit can still pack the engine block: the springback of the crumple (a derby kill
 * measured up to 0.3 s after its last contact). Past it the block's drift in the frame is the frame's, not the hit's.
 */
const PACK_QUIET = 0.35;
/** Quiet time (s) past which a wreck is planted: its hubs stop being clamped (`clampLocal`). */
export const PLANT_QUIET = 0.2;
/** How far (m) a body mass may stand off where the skin last baked it before the skin bakes again outside a crash window: a wreck its driver held on a wall crept 55 mm further into it with nothing baked, and the next bake (a thaw, a wake, a contact) drew the whole creep in one frame. */
const SKIN_DRIFT = 0.002;

const _panelCo = new Float64Array(24);
const _edge = new THREE.Vector3();
const _carOrigin = new THREE.Vector3();
/** Where the body's skin stands at a rear pane's three header points (`roofPast`). */
const _headerSkin = new Float32Array(9);

/**
 * The trilinear cage map as a polynomial in (u, v, w): 8 coefficients per axis at `out[o + axis * 8]`
 * (A, Bu, Bv, Bw, Euv, Euw, Evw, H). Corner bits: 0 = u (x), 1 = v (y), 2 = w (z).
 */
export function cageCoeffs(c: THREE.Vector3[], out: Float64Array, o: number): void {
  for (let a = 0; a < 3; a++, o += 8) {
    const c0 = c[0]!.getComponent(a);
    const c1 = c[1]!.getComponent(a);
    const c2 = c[2]!.getComponent(a);
    const c3 = c[3]!.getComponent(a);
    const c4 = c[4]!.getComponent(a);
    const c5 = c[5]!.getComponent(a);
    const c6 = c[6]!.getComponent(a);
    const c7 = c[7]!.getComponent(a);
    out[o] = c0;
    out[o + 1] = c1 - c0;
    out[o + 2] = c2 - c0;
    out[o + 3] = c4 - c0;
    out[o + 4] = c3 - c2 - c1 + c0;
    out[o + 5] = c5 - c4 - c1 + c0;
    out[o + 6] = c6 - c4 - c2 + c0;
    out[o + 7] = c7 - c6 - c5 + c4 - c3 + c2 + c1 - c0;
  }
}

/** One axis of the trilinear cage map at (u, v, w) from `cageCoeffs` (`o` = that axis' first coefficient). */
export function cageAxis(co: Float64Array, o: number, u: number, v: number, w: number): number {
  return co[o]! + u * co[o + 1]! + v * (co[o + 2]! + u * co[o + 4]!) + w * (co[o + 3]! + u * co[o + 5]! + v * (co[o + 6]! + u * co[o + 7]!));
}

/**
 * Mass and hub queries and kicks, ground drag, the drivetrain, crush weights, the frame update, the
 * debug helpers and measurements.
 */
export abstract class DeformState extends DeformHit {
  /** Defined by a later layer. */
  protected abstract bakeLocalSkin(): void;
  protected abstract hitStroke(): number;
  protected abstract pullSensorsFromMasses(dt: number): void;
  protected abstract skin(geometry: THREE.BufferGeometry): void;
  protected abstract solveCages(): void;
  /** Per mass (by `MassNode.index`), the beams that end on it, in beam order: rest-only, like `skinRest`. */
  protected readonly massBeams = this.masses.map((_, mi) => this.beams.flatMap((b, bi) => (b.a === mi || b.b === mi ? [bi] : [])));

  kickNearest(worldPoint: THREE.Vector3, nx: number, ny: number, nz: number, j: number): void {
    if (!this.massActive || j === 0) return;
    this.thaw();
    let best: MassNode | null = null;
    let bestD = Infinity;
    for (const m of this.masses) {
      if (!m.dynamic) continue;
      const d = m.world.distanceToSquared(worldPoint);
      if (d < bestD) {
        bestD = d;
        best = m;
      }
    }
    if (!best) return;
    best.vel.x += (nx * j) / best.mass;
    best.vel.y += (ny * j) / best.mass;
    best.vel.z += (nz * j) / best.mass;
  }

  kickNearestHub(worldPoint: THREE.Vector3, jUp: number): string | null {
    if (!this.massActive || jUp === 0) return null;
    this.thaw();
    let best: MassNode | null = null;
    let bestD = Infinity;
    for (const m of this.masses) {
      if (!m.dynamic || !m.hub) continue;
      const d = m.world.distanceToSquared(worldPoint);
      if (d < bestD) {
        bestD = d;
        best = m;
      }
    }
    if (!best) {
      this.kickNearest(worldPoint, 0, 1, 0, jUp);
      return null;
    }
    best.vel.y += jUp / best.mass;
    if (jUp / best.mass > 0.9) this.popHub(best);
    return best.name;
  }

  hubPopped(name: MassName): boolean {
    return !!this.byName.get(name)?.popped;
  }

  popHub(m: MassNode): void {
    this.thaw();
    if (this.wheelsDetach) m.popped = true;
  }

  /**
   * A rigid face moved planted hub `m` by (dx, dz) in world: keep it as the hub's shove (car frame), the
   * pin clampLocal holds it at. Without detachable wheels the shove stops at a wheel diameter (the stock tyre's: the hub hardware's travel).
   */
  shoveHub(m: MassNode, dx: number, dz: number): void {
    this.thaw();
    const gc = detCos(this.prevYaw);
    const gs = detSin(this.prevYaw);
    const px = dx * gc - dz * gs;
    const pz = dx * gs + dz * gc;
    const r = this.rig.tyre.r;
    m.shoveX += px;
    m.shoveZ += pz;
    const len = hypot2(m.shoveX, m.shoveZ);
    if (!this.wheelsDetach && len > 2 * r) {
      m.shoveX *= (2 * r) / len;
      m.shoveZ *= (2 * r) / len;
    }
  }

  /** A tyre on a solid's side shoved wheel `name` back by (dx, dz) in world (`readTyreSides`, past its stroke): its hub's shove, as a face's on a planted hub. */
  shoveWheel(name: MassName, dx: number, dz: number): void {
    const m = this.massByName(name);
    if (!m.popped) this.shoveHub(m, dx, dz);
  }

  massLocal(name: MassName): THREE.Vector3 {
    return this.massByName(name).local;
  }

  /** The lowest height (m, car frame) the skin draws the roof's imprint at over |x| <= `halfX` and z from `z0` to `z1`; over any car's top (`IMPRINT_NONE`) with none. */
  imprintLow(halfX: number, z0: number, z1: number): number {
    const alongZ = this.netImpact[11]!;
    return this.netImpact[9]! - Math.abs(this.netImpact[10]!) * halfX + Math.min(alongZ * z0, alongZ * z1);
  }

  /**
   * Hub `name`'s travel off its rest seat along the car (m, car frame) into `out[at]` (x) and `out[at + 1]` (z): its face shove
   * (`shoveHub`), or in a deep crush (hubs unpinned, riding the yielding cage) where its mass has gone. Where a wreck's drawn wheel stands.
   */
  hubTravel(name: MassName, out: Float64Array, at: number): void {
    const m = this.massByName(name);
    out[at] = this.deepCrush ? m.local.x - m.rest.x : m.shoveX;
    out[at + 1] = this.deepCrush ? m.local.z - m.rest.z : m.shoveZ;
  }

  massRest(name: MassName): THREE.Vector3 {
    return this.massByName(name).rest;
  }

  massWorld(name: MassName): THREE.Vector3 {
    return this.massByName(name).world;
  }

  massVel(name: MassName): THREE.Vector3 {
    return this.massByName(name).vel;
  }

  /** Sim seconds since the current hit began (beginCrush or a re-armed hit); car contact does not reset it. */
  sinceHit(): number {
    return this.elapsed - this.hitAt;
  }

  /** Throttle input within POWER_HOLD: the car is driven, not a sliding wreck. */
  get powered(): boolean {
    return this.elapsed - this.lastPower < POWER_HOLD;
  }

  cutDrive(dt: number): void {
    // A frozen wreck's hubs ride its frame: scaling their speed would move them against it (moveRelative), and nothing pins them back (clampLocal does not run).
    if (!this.massActive || this.drivetrainAlive || this.frozen) return;
    // Unpowered hubs only — cabin inertia keeps piling into the crumple.
    const k = Math.pow(0.55, Math.min(dt, 0.05));
    for (const m of this.masses) {
      if (!m.hub) continue;
      m.vel.x *= k;
      m.vel.z *= k;
    }
  }

  /**
   * Engine pushed back toward the cell along the hit; forward stretch is not a
   * dead block. `local` is the frame's: a live car's group sits on the cell, but a planted wreck's sits on
   * its hubs, so the cell's held offset in it (a flank scrape leaves the cabin 0.05–0.09 m back of the
   * wheels) is not the block's travel. A dead block keeps counting through the hit: the slice that kills it samples the block
   * mid-stroke, so its travel then would be the slice phase's, not the hit's.
   */
  updateDrivetrain(): void {
    if (!this.massActive || this.quietTime() > PACK_QUIET) return;
    const el = this.at.engineL;
    const er = this.at.engineR;
    // Only the block's travel along the car toward the cabin packs it into the firewall (measured along
    // the hit, a 45° corner counted the nose's sideways shove and killed at 52 km/h, below the
    // front-middle's 56). It counts whatever the current hit's direction: a side or rear hit on a nose an
    // earlier hit had packed returned early or measured the other way, and derby cars ran 0.25 m back alive.
    const noseHit = this.hitSpeed >= 0 && -this.impactInward.z > Math.abs(this.impactInward.x);
    // Outside a nose hit the block is read against the cabin, and only in a frame that sits on it (live, to
    // PLANT_QUIET). A touch that woke a planted wreck moved the frame from its hubs onto the cell, and the block
    // read the cabin's 0.05 m offset as travel (62-66 mm on the stunt crest, nothing near the block); the replant
    // after the touch pulled the cell 11 mm back against its cap in the hub frame, and the block read that. A nose
    // hit's calibrated kills (measured up to PACK_QUIET) ride on the cabin's shove in whatever frame the wreck is in.
    // What counts is the read less that offset, floored at zero; a block read forward stays as read, as before (the
    // wear kill below sums it as slack). Only within PACK_QUIET of the hit's start: a touch later wakes the quiet clock and the
    // lattice's own transient over a crest (the body follows the cell, the block 15 mm toward the cabin) is no hit's travel.
    const back = Math.max(el.rest.z - el.local.z, er.rest.z - er.local.z);
    const inHit = this.sinceHit() <= PACK_QUIET;
    let counted = 0;
    if (noseHit) counted = back;
    else if (this.quietTime() <= PLANT_QUIET && inHit) counted = back - Math.max(0, this.at.cell.rest.z - this.at.cell.local.z);
    let travel = Math.min(back, Math.max(0, counted));
    // A rear hit has to cross the cabin to get here: its push along the hit counts too, so the same travel
    // kills a nose around 50 km/h and a tail much later. A side hit shoves the block sideways only. Like the read
    // above it is the hit's own (within PACK_QUIET of its start): a touch later wakes the lattice, which sets on a bank
    // by 21 mm along the nose (cell down 60 mm, block 65 mm across) at roll 20 deg, and that is no hit's travel.
    if (inHit && this.impactInward.z > Math.abs(this.impactInward.x)) travel = Math.max(travel, el.local.z - el.rest.z, er.local.z - er.rest.z);
    // A nose hit moves the block as far as one hit at the nose's energy-equivalent speed (Σ EBS², rearmHit)
    // reaches: the stroke past the crumple, less a single hit's dynamic shortfall. A first hit counts its
    // geometric peak up to that, which kept single-hit kills monotone (0.4: 49.5 km/h peaked 0.155 m and
    // died, 50 km/h 0.139 m lived). A re-armed hit counts it outright: its own peak rides the packed nose's
    // springback and the clip, so three 35 km/h hits killed on the 4th at squash 0.32 (0.128 m at 60 km/h
    // equivalent) and on the 2nd at 0.4 (0.154 m at 49 km/h). So does a tyre's side hit: it meets the running gear
    // under the nose, whose crush reached the block 0.225 m at a monster's 55 m/s slab hit (alive at 0.58) where
    // its body's own hit on a wall packed it 0.54 m and killed it.
    if (noseHit) {
      const crumple = Math.min(this.at.bumperFL.rest.z, this.at.bumperFR.rest.z) - Math.max(el.rest.z, er.rest.z) - this.rig.packGap;
      const energy = this.hitStroke() - crumple - STROKE_SHORTFALL;
      travel = this.energyTravel ? energy : Math.min(travel, energy);
    }
    if (travel > this.engineTravel) this.engineTravel = travel;
    if (travel / this.killTravel + this.wreckShare() > 1) this.drivetrainAlive = false;
  }

  /** Share of `wreckEnergy` the hits so far have worn. */
  private wreckShare(): number {
    return this.wear / this.wreckEnergy;
  }

  /** 0–1 drivability of the engine block: 1 untouched, 0 dead (graded damage for the handling model). */
  get drivetrainHealth(): number {
    return this.drivetrainAlive ? THREE.MathUtils.clamp(1 - this.engineTravel / this.killTravel - this.wreckShare(), 0, 1) : 0;
  }

  /** Wheels still on their hubs (0–4). */
  get wheelsOn(): number {
    return (this.at.hubFL.popped ? 0 : 1) + (this.at.hubFR.popped ? 0 : 1) + (this.at.hubRL.popped ? 0 : 1) + (this.at.hubRR.popped ? 0 : 1);
  }

  /** Which wheels are still on their hubs, as bits: 1 front left, 2 front right, 4 rear left, 8 rear right (`vehicle/wheel-loss.ts`). */
  get wheelsOnMask(): number {
    return (this.at.hubFL.popped ? 0 : 1) | (this.at.hubFR.popped ? 0 : 2) | (this.at.hubRL.popped ? 0 : 4) | (this.at.hubRR.popped ? 0 : 8);
  }

  private massByName(name: MassName): MassNode {
    return this.byName.get(name) ?? this.at.cell;
  }

  /** How much of this mass belongs to the crumple zone facing the impact (0 = cell, 1 = bumper). */
  protected crumpleWeight(m: MassNode): number {
    if (m.name === "cell" || m.name === "roof") return 0;
    if (m.hub) return 0;
    const along = -(m.rest.x * this.impactInward.x + m.rest.z * this.impactInward.z);
    // A bumper is the facing crumple zone only at the struck end: the far end's bumpers ride with the cabin.
    if (m.bumper) return along > 0 ? 1 : 0;
    let w = THREE.MathUtils.clamp(along / 1.55, 0, 1);
    if (
      (m.name === "doorL" || m.name === "doorR") &&
      Math.abs(this.impactInward.z) > Math.abs(this.impactInward.x)
    ) {
      w = Math.min(w, 0.15);
    }
    return w;
  }

  nodePacked(m: MassNode): boolean {
    const travel = m.local.distanceTo(m.rest);
    if (travel >= m.bands.max * 0.97) return true;
    const ix = this.impactInward.x;
    const iz = this.impactInward.z;
    const alongM = -(m.rest.x * ix + m.rest.z * iz);
    const own = this.massBeams[m.index]!;
    for (let k = 0; k < own.length; k++) {
      const beam = this.beams[own[k]!]!;
      const other = beam.a === m.index ? this.masses[beam.b]! : this.masses[beam.a]!;
      const alongO = -(other.rest.x * ix + other.rest.z * iz);
      if (alongO >= alongM - 0.04) continue;
      if (!beam.alive) continue;
      const len = m.world.distanceTo(other.world);
      if (len <= beam.minLen + 0.03 || beam.plastic <= beam.minLen + 0.012) return true;
    }
    return false;
  }

  nodeTransfer(m: MassNode): number {
    return forceTransfer(m.local.distanceTo(m.rest), m.bands, this.nodePacked(m));
  }

  /** Weighted transfer of the crumple face currently taking the hit. */
  frontTransfer(): number {
    let sum = 0;
    let wsum = 0;
    for (let mi = 0; mi < this.masses.length; mi++) {
      const m = this.masses[mi]!;
      const w = this.impactWeight(m);
      if (w < 0.05) continue;
      sum += this.nodeTransfer(m) * w;
      wsum += w;
    }
    return wsum > MIN_WEIGHT_SUM ? sum / wsum : 0.1;
  }

  /** 1 at the hit corner, ~0 on the opposite side of the same axle. */
  protected cornerWeight(m: MassNode): number {
    const hitX = this.impactLocal.x;
    if (hitX !== this.massCornerX) this.fillCornerWeights(hitX);
    return this.massCornerW[m.index]!;
  }

  /**
   * `cornerWeight` of every mass for a hit at car-frame x `hitX`: it reads nothing else, and `exp` per mass per call was 6% of a derby-32 frame. A hit within
   * `CORNER_CENTRED` of the centre line crushes the whole width alike; the further out, the more it crushes only its own side, in full from
   * `CORNER_CENTRED + CORNER_BLEND`: a step at the first (a patch 1 cm either side of it crushed the nose 0.74 m or 0.45 m) moved a sedan's T-bone with
   * the step phase.
   */
  private fillCornerWeights(hitX: number): void {
    const side = THREE.MathUtils.clamp((Math.abs(hitX) - CORNER_CENTRED) / CORNER_BLEND, 0, 1);
    for (let mi = 0; mi < this.masses.length; mi++) {
      const m = this.masses[mi]!;
      const lat = Math.abs(m.rest.x - hitX);
      const hitSide = Math.sign(hitX);
      const nodeSide = Math.sign(m.rest.x);
      const opposite = nodeSide !== 0 && nodeSide !== hitSide;
      const own = Math.exp(-lat * (opposite ? 4.6 : 1.8)) * (opposite ? 0.06 : 1);
      this.massCornerW[mi] = 1 + side * (own - 1);
    }
    this.massCornerX = hitX;
  }

  protected impactWeight(m: MassNode): number {
    const far = m.rest.x * this.impactInward.x + m.rest.z * this.impactInward.z;
    if (!this.bidirectional && far > FAR_SIDE_DOT) return 0;
    return this.crumpleWeight(m) * this.cornerWeight(m);
  }

  protected isCageBeam(beam: Beam): boolean {
    const a = this.masses[beam.a]!.name;
    const b = this.masses[beam.b]!.name;
    return (
      a === "cell" ||
      b === "cell" ||
      a === "roof" ||
      b === "roof" ||
      a === "railL" ||
      a === "railR" ||
      b === "railL" ||
      b === "railR"
    );
  }

  /** A hit's own kick on the masses near `worldPoint`, closing at `closing` m/s along `worldNormal`; the lower the hit over the car's origin (its height `originY`), the more it lifts the tail. */
  impulseAt(worldPoint: THREE.Vector3, worldNormal: THREE.Vector3, closing: number, originY: number): void {
    if (!this.massActive) return;
    this.thaw();
    const seed = THREE.MathUtils.clamp(Math.abs(closing) * 0.0025 * this.squash, 0.01, 0.08);
    const kick = Math.abs(closing) * 0.45;
    const lift = Math.max(0.22, 0.82 - (worldPoint.y - originY)) * Math.abs(closing) * 0.55;
    const passFront = this.frontTransfer();
    for (const m of this.masses) {
      const zone = this.impactWeight(m);
      if (zone < MIN_IMPACT_ZONE) continue;
      const d = m.world.distanceTo(worldPoint);
      const reach = m.radius * 2.8;
      if (d > reach) continue;
      const w = (1 - d / reach) ** 2 * zone;
      const pass = this.crumpleWeight(m) < 0.45 ? passFront : 1;
      const into = 1;
      m.world.addScaledVector(worldNormal, into * seed * w * (0.5 + zone) * pass);
      m.vel.addScaledVector(worldNormal, (into * kick * w * 12 * pass) / m.mass);
      if (m.rest.z < -0.2) m.vel.y += lift * w * 0.12 * pass;
      else if (m.rest.z > 0.6) m.vel.y += lift * w * 0.02 * pass;
      clampSpeed(m.vel);
    }
  }

  /**
   * One fixed step of the crush: the sensors follow the masses, and the hit's window closes (here, in sim time, never
   * by the frame rate). The skin is baked (cluster fit, cage corners: `bakeSkin`) here, on every step of the window and on a
   * load crush's step, never by drawing: `update` writes the mesh from the last bake. The cage is fitted from that bake, so what a contact
   * reads is the body as the step's own crush left it, whatever the frame rate or what the camera drew.
   * Called once per fixed step (`settleStep`): a part's tear, a lamp's break and the glass depended on how often
   * the renderer drew, and a replay drew at another rate than the live sim it re-ran.
   */
  stepCrush(dt: number): void {
    let bake = false;
    // The step's last slice only: the slices before it read the sensors themselves (`stepCrushSlice`), each at its own rate cap.
    const read = this.sliceReadDt > 0 ? this.sliceReadDt : dt;
    this.sliceReadDt = 0;
    if (this.crushing) {
      this.pullSensorsFromMasses(read);

      let maxC = 0;
      for (let i = 0; i < this.sensors.length; i++) if (this.sensors[i]!.compression > maxC) maxC = this.sensors[i]!.compression;
      this.crushAmount = maxC;
      this.wrinkleAmp = THREE.MathUtils.clamp(maxC * (0.2 + this.buckle * 0.5), 0, 0.18 + this.buckle * 0.5);
      bake = true;
      // Plastic leftover (maxC) is not "still crushing". Keep skinning while
      // masses are live or contact is fresh — otherwise we rewrite the mesh
      // from a jittering polar every frame (flicker) and pay computeVertexNormals
      // through the slomo→1× handoff (hitch).
      // Contact window only. Residual bounce / cluster breathing is not crush —
      // reskinning it every frame is the polar snap-back flicker.
      this.crushing = this.bidirectional || this.quietTime() < 0.28;
      // Window closed with a deferred skin: write it at the next frame, from this bake — the pose an
      // always-skinned car freezes on. Later state drifts (cm), so a late catch-up would not match.
      if (!this.crushing) {
        this.skinFinal = true;
        this.cageExact = true;
      }
    } else if (this.loadDirty[0] !== 0 || this.skinDrifted()) {
      // Masses moved with no crash window open (load crush `bakeLoadCrush`, the seat in `followGroup`, a creep or settle after the window): skin once from them.
      bake = true;
    }
    this.loadDirty[0] = 0;
    if (bake) this.bakeSkin();
  }

  /** Whether any body mass stands more than `SKIN_DRIFT` off its place at the last bake (`massPos`); a hub rides its suspension, not a dent. */
  private skinDrifted(): boolean {
    if (!this.skinBaked) return false;
    const pos = this.massPos;
    for (let i = 0, r = 0; i < this.masses.length; i++, r += 3) {
      const m = this.masses[i]!;
      if (m.hub) continue;
      const p = m.local;
      if (Math.abs(p.x - pos[r]!) > SKIN_DRIFT || Math.abs(p.y - pos[r + 1]!) > SKIN_DRIFT || Math.abs(p.z - pos[r + 2]!) > SKIN_DRIFT) return true;
    }
    return false;
  }

  /**
   * A slice that is not its step's last: the sensors read the masses and the skin is baked as this slice's crush left them, as
   * `stepCrush` does once the step ends, so a hit cut in more slices sees the same body (its next slice's contact reads the cage this
   * bake fits) and the same peak (a transient the step's end never samples) as one cut at the fine floor. `stepCrush` then reads
   * the last slice at that slice's length: the sensors' rate cap (`pullSensorsFromMasses`) is per read, the same per second.
   * Returns whether it baked (a crash window is open).
   */
  stepCrushSlice(h: number): boolean {
    if (!this.crushing) return false;
    this.pullSensorsFromMasses(h);
    this.sliceReadDt = h;
    this.bakeSkin();
    return true;
  }

  /** The skin's solve from the masses as they are (cluster fit, cage corners): the mesh write is owed and the cage is due a fit (`cageDue`). A pure function of the masses and each cluster's last fit (`simState`); only the sim calls it. */
  bakeSkin(): void {
    this.bakeLocalSkin();
    this.solveCages();
    this.skinOwed = true;
    this.cageDue = true;
    this.skinBaked = true;
  }

  /**
   * Skins the masses a load crush just baked (`bakeLoadCrush`) at once, in the slice that crushed them: the car's cage, the surface other cars
   * stand on, is the drawn body, so it must be as crushed as the load has left it before the next slice reads it. Left to `stepCrush` (once per
   * step), a stack's roof stood where the last step left it while the weight above it sank on through every slice of this one: the crush
   * booked the same penetration again each slice (a roof 0.360 m under three cars at 60 Hz, 0.244 m at 240 Hz).
   */
  skinLoaded(): void {
    if (this.loadDirty[0] === 0) return;
    this.loadDirty[0] = 0;
    this.bakeSkin();
  }

  /** Per frame: write the mesh from the sim's last bake (a deferred skin waits unless the crush just ended). Never solves. */
  update(geometry: THREE.BufferGeometry): void {
    this.skinnedThisFrame = false;
    if (this.skinOwed && (!this.skinDeferred || this.skinFinal)) {
      this.skinFinal = false;
      this.flushSkin(geometry);
    }
    this.helper?.update();
    this.particleHelper?.update();
  }

  /** Skins vertices `[from, to)` of `geometry` (default all) to the cage `name`; the rest are left as they are. `normals` false leaves the normals to the caller. */
  skinPanel(geometry: THREE.BufferGeometry, rest: Float32Array, name: BodyPartName, origin: THREE.Vector3, from = 0, to?: number, normals = true): void {
    const cage = this.cageByPart.get(name);
    if (!cage) return;
    const attr = geometry.getAttribute("position") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const co = _panelCo;
    cageCoeffs(cage.corners, co, 0);
    co[0]! -= origin.x;
    co[8]! -= origin.y;
    co[16]! -= origin.z;
    const isx = 1 / (cage.size.x || 1);
    const isy = 1 / (cage.size.y || 1);
    const isz = 1 / (cage.size.z || 1);
    const ox = origin.x - cage.min.x;
    const oy = origin.y - cage.min.y;
    const oz = origin.z - cage.min.z;
    for (let r = from * 3, end = (to ?? attr.count) * 3; r < end; r += 3) {
      const u = THREE.MathUtils.clamp((rest[r]! + ox) * isx, -0.15, 1.15);
      const v = THREE.MathUtils.clamp((rest[r + 1]! + oy) * isy, -0.15, 1.15);
      const w = THREE.MathUtils.clamp((rest[r + 2]! + oz) * isz, -0.15, 1.15);
      arr[r] = cageAxis(co, 0, u, v, w);
      arr[r + 1] = cageAxis(co, 8, u, v, w);
      arr[r + 2] = cageAxis(co, 16, u, v, w);
    }
    attr.needsUpdate = true;
    geometry.boundingBox = null;
    if (normals) computeNormalsFast(geometry);
  }

  /**
   * A mesh outside the body skin written as the body paint is (A5, `bindPoints`): its rest points `rest`, in its own frame seated at car-frame
   * `origin`, ride their parent masses and cluster maps as of the last bake. The lattice mode skins it by its cage `name` (`skinPanel`), as it
   * skins the body by the cages.
   */
  skinPoints(geometry: THREE.BufferGeometry, rest: Float32Array, skin: PointSkin, name: BodyPartName, origin: THREE.Vector3): void {
    if (this.mode !== "shape") {
      this.skinPanel(geometry, rest, name, origin);
      return;
    }
    const attr = geometry.getAttribute("position") as THREE.BufferAttribute;
    this.carryPoints(rest, skin, origin, attr.array as Float32Array);
    attr.needsUpdate = true;
    geometry.boundingBox = null;
    computeNormalsFast(geometry);
  }

  /** `skinPoints`' points alone (shape mode), into `arr` in the mesh's frame. */
  private carryPoints(rest: Float32Array, skin: PointSkin, origin: THREE.Vector3, arr: Float32Array): void {
    const X = this.clusterXf;
    const pos = this.massPos;
    const { sN, sXf, sW, rJ, rW, rC } = skin;
    for (let i = 0, r = 0; i < skin.count; i++, r += 3) {
      const dx = rest[r]! + origin.x - rC[r]!;
      const dy = rest[r + 1]! + origin.y - rC[r + 1]!;
      const dz = rest[r + 2]! + origin.z - rC[r + 2]!;
      const packed = sN[i]!;
      const n = packed & SKIN_COUNT_MASK;
      let px = n > 0 ? 0 : dx,
        py = n > 0 ? 0 : dy,
        pz = n > 0 ? 0 : dz;
      for (let k = i * SKIN_K, e = k + n; k < e; k++) {
        const o = sXf[k]!;
        const w = sW[k]!;
        px += (X[o]! * dx + X[o + 1]! * dy + X[o + 2]! * dz) * w;
        py += (X[o + 3]! * dx + X[o + 4]! * dy + X[o + 5]! * dz) * w;
        pz += (X[o + 6]! * dx + X[o + 7]! * dy + X[o + 8]! * dz) * w;
      }
      if (n > 0) {
        const lever = (packed >> SKIN_COUNT_BITS) / SKIN_LEVER_STEPS;
        px = lever * px + (1 - lever) * dx;
        py = lever * py + (1 - lever) * dy;
        pz = lever * pz + (1 - lever) * dz;
      }
      for (let k = i * RES_SLOTS, e = k + RES_SLOTS; k < e; k++) {
        const j = rJ[k]!;
        const w = rW[k]!;
        px += pos[j]! * w;
        py += pos[j + 1]! * w;
        pz += pos[j + 2]! * w;
      }
      arr[r] = px - origin.x;
      arr[r + 1] = py - origin.y;
      arr[r + 2] = pz - origin.z;
    }
  }

  /**
   * Where one rest point of a panel mesh skinned about `origin` (`skinPanel`) stands now, in the mesh's own frame, into `out`: `skinPanel`'s map of a
   * single vertex. A panel whose cage is not built stays where it is.
   */
  panelPoint(name: BodyPartName, rest: THREE.Vector3, origin: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const cage = this.cageByPart.get(name);
    if (!cage) return out.copy(rest);
    const co = _panelCo;
    cageCoeffs(cage.corners, co, 0);
    co[0]! -= origin.x;
    co[8]! -= origin.y;
    co[16]! -= origin.z;
    const u = THREE.MathUtils.clamp((rest.x + origin.x - cage.min.x) / (cage.size.x || 1), -0.15, 1.15);
    const v = THREE.MathUtils.clamp((rest.y + origin.y - cage.min.y) / (cage.size.y || 1), -0.15, 1.15);
    const w = THREE.MathUtils.clamp((rest.z + origin.z - cage.min.z) / (cage.size.z || 1), -0.15, 1.15);
    return out.set(cageAxis(co, 0, u, v, w), cageAxis(co, 8, u, v, w), cageAxis(co, 16, u, v, w));
  }

  private createHelper(parent: THREE.Object3D): void {
    this.helper = new DeformRigHelper(parent, {
      cages: this.cages,
      sensors: this.sensors,
      masses: this.masses,
      beams: this.beams,
      clusters: this.clusters,
      mode: () => this.mode,
    });
    this.goalView = new Float64Array(this.masses.length * 3).fill(NaN);
    this.particleHelper = new DeformParticleHelper(parent, { particles: this.masses, goals: this.goalView });
  }

  setHelperVisible(v: boolean, parent: THREE.Object3D): void {
    if (v && !this.helper) this.createHelper(parent);
    this.helper?.setVisible(v);
  }

  setParticlesVisible(v: boolean, parent: THREE.Object3D): void {
    if (v && !this.helper) this.createHelper(parent);
    this.goalOut = v && this.particleHelper ? this.goalView : null;
    if (!v) this.goalView.fill(NaN);
    this.particleHelper?.setVisible(v);
  }

  disposeHelper(): void {
    this.helper?.dispose();
    this.helper = null;
    this.particleHelper?.dispose();
    this.particleHelper = null;
    this.goalOut = null;
  }

  get impulseValue(): number {
    return this.impulse;
  }

  /** Equivalent barrier speed of the hit that started this crash (m/s, −1 before any hit). */
  get hitSpeedValue(): number {
    return this.hitSpeed;
  }

  get crushElapsed(): number {
    return this.elapsed;
  }

  /** The sensors that read each cage, by cage name (built on first use). */
  private sensorsOfPart: Record<string, Int32Array> | null = null;
  private readonly strain = new CageStrain();

  partCompression(name: BodyPartName): number {
    this.sensorsOfPart ??= sensorsByPart(this.cages, this.sensors);
    return maxCompression(this.sensors, this.sensorsOfPart[name]);
  }

  /** A cage's frame strain (m): the largest change of any corner-to-corner distance from rest. Rigid motion reads 0 (`CageStrain`). */
  cageStrain(name: BodyPartName): number {
    const cage = this.cageByPart.get(name);
    return cage ? this.strain.measure(cage) : 0;
  }

  /** How far (m) the frame holding `name`'s pane has distorted: the largest corner displacement its rigid best fit leaves over (`CageStrain`); 0 for an unglazed cage. The windscreen reads its own frame (`glassFrame`), which leaves out the roof mass's lag behind the cabin. */
  glassDistortion(name: BodyPartName): number {
    const cage = name === "glassFront" ? this.glassFrame : this.cageByPart.get(name);
    return cage ? this.strain.aperture(cage) : 0;
  }

  /** What shatters a pane (`glassDistortion`, but the windscreen reads the contact cage, which rides the roof, once the roof is crushed past `ROOF_RACKS_SCREEN`). */
  shatterDistortion(name: BodyPartName): number {
    if (name === WINDSCREEN && this.crushBaked[FACE_TOP]! < ROOF_RACKS_SCREEN) return this.glassDistortion(name);
    const cage = this.cageByPart.get(name);
    return cage ? this.strain.aperture(cage) : 0;
  }

  /**
   * How far (m) a load has brought the roof's skin down past a pane's top edge `header` (rest points, x, y, z each), sunk or cut flat by a belly's imprint; 0 under a
   * roof no load crushed. A side pane (`cage` null) stands at rest under the crown's sink. A rear one rides the lattice of `cage`, against the skin bound at the same points
   * (`skin`, `bindPoints`): the roof's rear edge goes down with the pane on some bodies, so the crown's sink would read a gap that is not there.
   */
  roofPast(header: Float32Array, cage: BodyPartName | null, skin: PointSkin | null): number {
    const crushed = this.crushBaked[FACE_TOP]!;
    if (crushed === 0) return 0;
    const cut = this.netImpact;
    const bound = skin !== null && this.mode === "shape";
    if (bound) this.carryPoints(header, skin, _carOrigin, _headerSkin);
    let past = 0;
    for (let i = 0; i < header.length; i += 3) {
      _edge.set(header[i]!, header[i + 1]!, header[i + 2]!);
      let sunk = 0;
      if (cage === null) sunk = crushed * SKIN_STRAIN * faceFollow(this.rig.faceBands, FACE_TOP, _edge.x, _edge.y, _edge.z);
      else {
        this.panelPoint(cage, _edge, _carOrigin, _edge);
        if (bound) sunk = _edge.y - _headerSkin[i + 1]!;
      }
      past = Math.max(past, sunk, _edge.y - (cut[9]! + cut[10]! * _edge.x + cut[11]! * _edge.z));
    }
    return past;
  }

  sensorCompression(index: number): number {
    return this.sensors[index]?.compression ?? 0;
  }

  /** Write the current cage pose into the mesh if a skin is owed (or `force`). Returns true if it skinned. */
  flushSkin(geometry: THREE.BufferGeometry, force = false): boolean {
    if (!force && !this.skinOwed) return false;
    this.skinOwed = false;
    this.skin(geometry);
    return true;
  }

  /** The skin as the sim last baked it (never baked: the rest skin), with the normals of its own triangles, into `out`: what the sim reads of the body's shape. The drawn mesh, and what it is owed, stay. */
  readBakedSkin(out: THREE.BufferGeometry): void {
    if (!this.skinBaked) {
      ((out.getAttribute("position") as THREE.BufferAttribute).array as Float32Array).set(this.restPos);
      computeNormalsFast(out);
      return;
    }
    const drawnThisFrame = this.skinnedThisFrame;
    this.skin(out);
    this.skinnedThisFrame = drawnThisFrame;
  }

  /** The rest skin back in the mesh, with `normals` (the drawn rest normals, `bakeRestNormals`) as its normals, else the sim's own. */
  restoreRest(geometry: THREE.BufferGeometry, normals: Float32Array | null = null): void {
    const attr = geometry.getAttribute("position") as THREE.BufferAttribute;
    (attr.array as Float32Array).set(this.restPos);
    attr.needsUpdate = true;
    if (normals) {
      const drawn = geometry.getAttribute("normal") as THREE.BufferAttribute;
      (drawn.array as Float32Array).set(normals);
      drawn.needsUpdate = true;
    } else computeNormalsFast(geometry);
    this.skinOwed = false;
  }

  snapshot(): Record<string, unknown> {
    return {
      mode: this.mode,
      crush: round4(this.crushAmount),
      elapsed: round4(this.elapsed),
      quiet: round4(this.quietTime()),
      crushing: this.crushing,
      impulse: round4(this.impulse),
      massActive: this.massActive,
      drivetrainAlive: this.drivetrainAlive,
      squash: this.squash,
      buckle: this.buckle,
      impactInward: vec3(this.impactInward),
      impactLocal: vec3(this.impactLocal),
      masses: this.masses.map((m) => ({
        name: m.name,
        mass: m.mass,
        rest: vec3(m.rest),
        local: vec3(m.local),
        world: vec3(m.world),
        vel: vec3(m.vel),
        speed: round4(m.vel.length()),
        travel: round4(m.local.distanceTo(m.rest)),
        transfer: round4(this.nodeTransfer(m)),
        packed: this.nodePacked(m),
        popped: m.popped,
      })),
      beams: this.beams.map((beam) => {
        const a = this.masses[beam.a]!;
        const b = this.masses[beam.b]!;
        const len = a.world.distanceTo(b.world);
        return {
          a: a.name,
          b: b.name,
          rest: round4(beam.rest),
          plastic: round4(beam.plastic),
          minLen: round4(beam.minLen),
          alive: beam.alive,
          len: round4(len),
          strain: round4((len - beam.rest) / Math.max(beam.rest, 1e-4)),
        };
      }),
      sensors: this.sensors.map((s) => ({
        part: s.spec.part,
        compression: round4(s.compression),
      })),
      clusters: this.clusters.map((c, ci) => ({
        owner: this.clusterOwner[ci]!,
        n: c.idx.length,
        names: c.idx.map((i) => this.masses[i]!.name),
        cm: { x: round4(c.cmx), y: round4(c.cmy), z: round4(c.cmz) },
        plastic: round4(c.Sp[0]! + c.Sp[4]! + c.Sp[8]!),
      })),
    };
  }

  massMaxAbsZ(): number {
    let m = 0;
    for (const n of this.masses) {
      if (!n.dynamic) continue;
      m = Math.max(m, Math.abs(n.world.z) - n.radius * 0.72, Math.abs(n.local.z) - n.radius * 0.72);
    }
    return m;
  }

  cageMaxAbsZ(): number {
    let m = 0;
    for (const cage of this.cages) {
      for (const pt of cage.corners) m = Math.max(m, Math.abs(pt.z));
    }
    return m;
  }

  skinMaxAbsZ(geometry: THREE.BufferGeometry): number {
    const attr = geometry.getAttribute("position") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    let m = 0;
    for (let i = 0; i < attr.count; i++) m = Math.max(m, Math.abs(arr[i * 3 + 2]!));
    return m;
  }
}
