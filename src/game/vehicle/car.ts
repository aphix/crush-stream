import * as THREE from "three";
import { detAtan2 } from "../kernel/physics-core.js";
import type { DeformNetState } from "../deform/streamed-deform.ts";
import { applyGroundFriction, CRASH, hypot2 } from "../deform/physics-util.ts";
import { activeGround } from "../world/ground.ts";
import { CarParts } from "./car-parts.ts";
import { type DetachPart, END_WINDOW, PART_GONE, type PartNetState, POKE, REARM_QUIET_S, SHELLS, type ShellName, WHEEL_GONE } from "./car-core.ts";
import { REST_SPEED } from "../kernel/constants.ts";
import { HUBS, _s, S_LIFTING } from "./car-air-body.ts";
import { FLIGHT_ASLEEP, FLIGHT_BORNE, FLIGHT_BRAKES, FLIGHT_CONTACT, FLIGHT_DOWN, FLIGHT_DRIFT, FLIGHT_END_AGO, FLIGHT_END_REACH, FLIGHT_END_SQUEEZE, FLIGHT_EULER, FLIGHT_INV_YAW, FLIGHT_POSITION, FLIGHT_QUATERNION, FLIGHT_RAMPS, FLIGHT_REST, FLIGHT_RIDE, FLIGHT_SLEEP, FLIGHT_SPIN, FLIGHT_VELOCITY, FLIGHT_WHEEL_RATE, FLIGHT_WHEEL_SPIN } from "./car-flight.ts";
import { onWreckTop, readContact } from "./car-air-points.ts";
import { stepFree, wreckCentre, wreckInvI } from "./car-air.ts";
import { bodyLift, Suspension, UPRIGHT_UP_Y, tyresUnderSkin } from "./car-suspension.ts";
import { C_GRIP, C_NY, C_OWNER, HIT_SIZE, stirNear } from "../world/surfaces.ts";
import { carClass, CLASSES, hubRise } from "./vehicle-classes.ts";
import { TyreSkin } from "./car-tyre-skin.ts";
import { clearDents } from "./loose-dent.ts";
import { clearShape } from "./loose-step.ts";
import { REACH, type CarSurfaces } from "./car-surfaces.ts";
import type { CarCage } from "./car-cage.ts";
import { CageRig, cageLift, centreY } from "./car-cage-rig.ts";
import { PART_KIND, PartSeat } from "./part-geometry.ts";
import { CLASS_HUBS, CLASS_LIFT, LID } from "./constants.ts";
import { MAT, SCRATCH_CUT, TAKES_SCRATCH, type MaterialId } from "../kernel/material-ids.ts";
import { HUB_PIN_MAX, HUB_PULL_STEP } from "../deform/constants.ts";
import { passesFor, smoothingNow, smoothNormals } from "./normal-smooth.ts";
import { type Dint, dintPoke } from "./paint-hits.ts";
import { SCRATCH_MIN_SLIP } from "./paint-scrapes.ts";
import { SIDE_PANE_COLUMNS } from "./car-glass.ts";
import { ridePane, rideSkin } from "./trim-ride.ts";
import { rideCover } from "./bumper-ride.ts";
import { panelTiesOf, type SkinPart } from "./panel-ties.ts";
import { brakeLampUnit, drawnLamp, sideMarkerUnit } from "./part-variants.ts";
import { rideRim, SkinSink } from "./skin-sink.ts";
import { tornSkinFor } from "./car-panels.ts";
import { computeNormalsFast } from "../deform/fast-normals.ts";
import { CREASE_STRIDE, creaseStations, raiseRidge, ridgeHeight } from "./lid-fold.ts";
import { keepsSleeping, settleIntact } from "./car-rest.ts";

const _p = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _c = new THREE.Vector3();
const _r = new THREE.Vector3();
const _n = new THREE.Vector3();
const _v = new THREE.Vector3();
const _in = new THREE.Vector3();
const _zero = new THREE.Vector3();
const _wantQuaternion = new THREE.Quaternion();
const _restTurn = new THREE.Quaternion();
const _scrapeRest = new THREE.Vector3();
const _scrapeNormal = new THREE.Vector3();
const _scrapeSlide = new THREE.Vector3();
const _scrapeBand = new THREE.Vector2();
/** Numbers of a car's ride (`rideMoved`): each wheel's position, the class body's height, pitch and roll. */
const RIDE = 4 * 3 + 3;
const _ride = new Float64Array(RIDE);
/** A wheel or the body's ride (m, rad) this near where a guest's car was last skinned leaves its tyre hold as it is: half the step the hold reads a wheel to. */
const RIDE_STILL = 5e-4;
/** How far a bumper hangs off its pose is told to its cover's skin in steps this fine (m, and in unit rotation components). */
const HANG_STEP = 5e-4;
const _hung = new THREE.Matrix4();
/** A tail lamp lies this far (m) over skin sunk under a panel, and goes in with it by no more than the second: laid at the skin's full depth the sedan's edge went in under the lid, the monster's behind an inner wall of its shell. A head lamp's skin is sunk by less, and it lies right on it. */
const TAIL_PROUD_M = 0.0054;
const TAIL_DEEPEST_M = 0.028;
/** Where the boot lid and the front bumper stand among the panels on the body's skin (`ties`). */
const LID_AT = 1;
const BUMPERS_AT = 4;

/** A wreck rests this long (s) before it sleeps: a toppling pile pauses on the way over, and a monster settling on a bank creeps to its pose for most of a second after it first slows under `REST_SPEED`. */
export const WRECK_REST_S = 1;
/**
 * How deep (m) a wreck at rest may still stand in the world's ground and sleep. It parts from it at `GROUND_LIFT_V`, under
 * `REST_SPEED`: a monster rolled onto its side (its body's lift fading onto its frame, `cageLift`) slept rising at 5 cm/s with its
 * drawn body 18.6 cm in the ground.
 */
const SLEEP_SINK = 0.01;
/** Each wheel's contact standing on level road, as built and at a spawn (`resetContact`): no lift, the normal up, full grip, the world's. */
const STANDING = new Float64Array(4 * HIT_SIZE);
for (let i = 0; i < 4; i++) {
  STANDING[i * HIT_SIZE + C_NY] = 1;
  STANDING[i * HIT_SIZE + C_GRIP] = 1;
  STANDING[i * HIT_SIZE + C_OWNER] = -1;
}

export class DeformableCar extends CarParts {
  /** Derived each slice from the contacts: no wheel within its springs' reach of a surface and no hull point in one (flight). Drive and grip follow the wheels (`wheelsDown`), not this. */
  airborne = false;
  /** A parked car's tyres grip the ground both ways (their wheels do not turn): set where a scene stands a car, cleared by any drive input. */
  parked = false;
  /** The race put this car away (`EngineRaceField.putAway`): reset, hidden and still at its spot off the course until the race places it again; `stepWorld` leaves it unstepped (`EPICENTER.storedSkip`). */
  stored = false;
  /** Moved by the rigid contact solve (`stepFree`), not by its crush masses: derived, never stored. `velocity` is then its centre of mass's. */
  get rigid(): boolean {
    return !this.deform.massActive;
  }
  /** A wreck or a car carrying a load crush (a dent under the crash's depth, `SPRING_YIELD`): its panels, glass and tyre hold follow the dented body, and the cage's panels with them (`readCageLive`). An undamaged car's stand at rest. */
  get panelsFollow(): boolean {
    return this.crashed || this.deform.loadCrushed();
  }
  /** Faster than rest (`REST_SPEED`, m/s or rad/s) in translation or spin: what wakes a neighbour (`wakePair`) and what a sleeper's `stirNear` sees of a car top. */
  get moving(): boolean {
    const v = this.velocity;
    const w = this.angular;
    const r2 = REST_SPEED * REST_SPEED;
    return v.x * v.x + v.y * v.y + v.z * v.z >= r2 || w.x * w.x + w.y * w.y + w.z * w.z >= r2;
  }
  /** Set when `stir` woke this car at rest and kept its rest: `stepWorld` clears it before the slice and records the stir (`stirSlice`) when it is set after. */
  stirred = false;

  /**
   * Something that moves came within reach of this sleeping wreck (`stirNear`, or a replay's recorded stir). A wreck that itself moves is woken whole (`wake`); one at rest wakes to
   * take the slice's step with the rest it had: the neighbour that stirred it need not touch it, and a neighbour tipping across rest speed restarted a second of rest on each stir.
   */
  stir(): void {
    if (this.moving) {
      this.wake();
      return;
    }
    this.asleep = false;
    this.stirred = true;
  }
  /** Both doors, the hood and the trunk lid shut (`swing.latched`; a torn one is none): nothing of the car stands out past its hull and its mirrors; an unlatched door swings out up to its hinge plus its length, a lid past the tail or roof. */
  get hingesLatched(): boolean {
    return !this.swingFree();
  }
  /** The parts that sit on the body's skin (`partsOnSkin`). */
  private readonly onSkin = this.partsOnSkin();
  /** The panels on the body's skin (`panelTiesOf`), in this order: hood, boot lid, left and right door, front and rear bumper, then the parts on it. The lids' rims ride it; what they all hide of it is drawn sunk under them. */
  private readonly ties = panelTiesOf(
    this.style,
    [
      { geometry: this.hood.geometry, rest: this.hoodRest, origin: this.hoodOrigin, rides: true, slivers: false, inStep: false },
      { geometry: this.trunk.geometry, rest: this.trunkRest, origin: this.trunkOrigin, rides: true, slivers: true, inStep: false },
      { geometry: this.doorMeshL.geometry, rest: this.doorLRest, origin: this.doorLOrigin, rides: false, slivers: false, inStep: true },
      { geometry: this.doorMeshR.geometry, rest: this.doorRRest, origin: this.doorROrigin, rides: false, slivers: false, inStep: true },
      { geometry: this.bumperMeshes[0]!.geometry, rest: this.coverRides[0]!.rest, origin: this.bumperParts[0].restPos, rides: false, slivers: false, inStep: false },
      { geometry: this.bumperMeshes[1]!.geometry, rest: this.coverRides[1]!.rest, origin: this.bumperParts[1].restPos, rides: false, slivers: false, inStep: false },
    ],
    this.onSkin,
    this.body.geometry,
    this.deform.restSkin,
  );
  private readonly sink = new SkinSink(this.ties, this.body.geometry.getAttribute("position") as THREE.BufferAttribute, [
    { part: this.hoodPart, mesh: this.hood, pose: null },
    { part: this.lidPart, mesh: this.trunk, pose: null },
    { part: this.doorParts[0]!, mesh: this.doorMeshL, pose: null },
    { part: this.doorParts[1]!, mesh: this.doorMeshR, pose: null },
    { part: this.bumperParts[0], mesh: this.bumperMeshes[0]!, pose: this.coverHangs[0] },
    { part: this.bumperParts[1], mesh: this.bumperMeshes[1]!, pose: this.coverHangs[1] },
  ], this.onSkin, this);
  private cageRig: CageRig | null = null;
  /** The write of the drawn skin (`skinSerial`) the body's lamps stand on. */
  private lampsAt = -1;
  /** The change of the skin as drawn, sunk under its panels, their units were last laid on. */
  private bentAt = -1;
  /** The car's contact shape: its drawn body (`CarCage`), fitted by `refitCage`. */
  get cage(): CarCage {
    return (this.cageRig ??= new CageRig(this)).cage;
  }
  /** The cage's fields changed since a caller last asked (`refitCage`). */
  private cageChanged = false;
  /** Fits the cage to the body as the sim last baked its skin (`stepBreakage`: every step of a crush window); a car never baked, or just reset or restored from the net, gets its style's shared shape.
   *  Answers whether its fields changed since the last answer (`CarCage.refit`: not for a mass within `REFIT_EPSILON` of the last raster). Never solves the skin: drawing cannot reach the cage. */
  refitCage(): boolean {
    if (this.deform.cageDue) this.fitCage();
    const changed = this.cageChanged;
    this.cageChanged = false;
    return changed;
  }
  /** The cage fitted to the last bake (or to rest: never baked, the masses sit at rest and the skin tables are empty, so the body is its style's shared shape). */
  private fitCage(): void {
    const rig = (this.cageRig ??= new CageRig(this));
    this.deform.cageDue = false;
    const exact = this.deform.cageExact;
    this.deform.cageExact = false;
    if (this.deform.skinBaked ? rig.refit(exact) : rig.cage.reset()) this.cageChanged = true;
  }
  /** Numbers in a keyframe's solver state of this car: the deform's (`StreamedDeformation.simSize`) and its cage's fit history (`CarCage.stateSize`). */
  solverSize(): number {
    return this.deform.simSize() + (this.cageRig ??= new CageRig(this)).cage.stateSize();
  }
  /** The car's solver state into `buf` (`solverSize()` numbers), or with `write` restored from it: the deform's, then the cage's refit history (a restored car's cage is the recorded one, bit for bit). */
  solverState(buf: Float64Array, write: boolean): void {
    const rig = (this.cageRig ??= new CageRig(this));
    const n = this.deform.simSize();
    this.deform.simState(buf, write);
    const own = buf.subarray(n, n + rig.cage.stateSize());
    if (write) {
      rig.cage.readState(own);
      this.cageChanged = true;
      // What hands these over is `followGroup`, which a frozen wreck never runs: `rideBody` carries its masses on them and clears the driven body's spin on them.
      if (this.deform.massActive) {
        this.deform.bodyV = this.velocity;
        this.deform.bodyW = this.angular;
      }
    } else rig.cage.writeState(own);
  }
  /** The world's other-car tops this body can stand on (`stepWorld` sets it; null: the world's ground alone). */
  surfaces: CarSurfaces | null = null;
  /** This car's slot in the world's `cars` (`stepWorld` sets it; -1 in no world): its own roof is not under it. */
  slot = -1;
  /** The car whose top carries this one (`CarSurfaces.commit`), whose plan the SAT must not shove it off. */
  restsOn: DeformableCar | null = null;
  /** A face of this body (or of the car under it) is yielding to its load this slice (`CarSurfaces.commit`). */
  yielding = false;
  /** The last slice left a hard contact held or about to be: a hull point, a belly or a roof in a surface, or a tyre at its spring stop or closing through what is left of its travel within a slice. Derived each slice (`stepFree`); read by `contactHz` to cut the step. */
  hardTouch = false;
  /** A hard hit is about to land: this car is closing on a fixed solid (the course's collide pass) or on another car (`markApproaches`), within a step or two of travel of it, or driving into it. Not state: derived again every step, read by `stepWorld` to cut the step. */
  nearHit = false;
  /** Each wheel's last contact (`wheelContact`, `HIT_SIZE` doubles per wheel, `frame.wheels` order): the lift it needs, normal, grip, surface and owner. */
  readonly wheelHit = STANDING.slice();
  /** The wheels within their springs' reach of a surface, bit i: wheel i (`frame.wheels` order). Drive and traction follow them. */
  wheelsDown = 15;
  /** Slices in which the body slid on the world (ground, ramp, a prism's top), counted: the audio hears a slide when it grew. Not state, and a guest's cars never run it. */
  bodySlides = 0;
  /** The slice (s) `stepFree` moved this body in the slice under way; 0 once that slice's masses have stepped (`afterContacts`). */
  private flewDt = 0;
  /** The yaw inverse inertia per unit mass (`wreckInvI`) the last wreck step had; 0 off the masses. */
  private invYaw = 0;
  /** The drawn body's load transfer over the physics body, and its wheels' seats (drawn only). */
  readonly suspension = new Suspension(this.frame);
  private bodyTyres: TyreSkin | null = null;
  private nearView = true;
  /** The engine's verdict that no camera sees this car this frame (off every camera or wholly behind a solid): its tyre holds note a wheel's move and lay the lift when it is seen (`settleHold`). */
  private holdDeferred = false;
  private holdDrift = 0;
  private hoodTyres: TyreSkin | null = null;
  /** The parts the bonnet folds down onto, which its hold keeps under it: the cabin shell (its dash) and the engine bay. */
  private underHood: readonly PartSeat[] | null = null;
  /** The hood's crease line and edges (`creaseStations`), and the hinge value its skin was last written with its ridge at (`skinHood`): a skin written at another is stale. */
  private readonly hoodStations = new Float64Array(CREASE_STRIDE);
  private hoodRidgeAt = 0;
  /** Netplay client: the ride the skin was last drawn over (`drawNetSkin`), and the frames it has waited to be drawn again. */
  private readonly drawnRide = new Float64Array(RIDE).fill(NaN);
  private skinWait = 0;
  private classBody: THREE.Object3D | null = null;

  spawn(x: number, z: number, speed: number): void {
    this.resetVisual();
    this.group.position.set(x, 0, z);
    this.group.lookAt(0, 0, 0);
    this.refreshBasis();
    this.placeAt(x, z, detAtan2(this.forward.x, this.forward.z), speed, this.forward);
  }

  /** `keepTorn`: the parts and wheels already off the car stay in the world where they lie (a held reset), not back on it (`resetVisual`). */
  spawnFacing(x: number, z: number, yaw: number, speed: number, keepTorn = false): void {
    this.resetVisual(keepTorn);
    this.placeAt(x, z, yaw, speed, this.fwdFlat);
  }

  /**
   * The engine dies from outside the crash sim (a guard's gunfire, `LawnGuard`). The car becomes what a crash's kill leaves: a wreck (`crashed`, its
   * masses armed) with a dead drivetrain, so it rolls to a stop on dragged wheels and sleeps at rest (`integrateWreck`), and the recorder keys it
   * with its wreck sections (the dead engine rides them). No hit the replay re-runs did it, so the step counts as a kill (`kills`) the recorder keys.
   */
  disable(): void {
    if (!this.deform.massActive) this.deform.armMasses(this.group, this.velocity, this.angular);
    this.crashed = true;
    this.deform.drivetrainAlive = false;
    this.kills++;
    // Asleep under its brake it was held by it: a dead one lies on dragged tyres, which a steep bank pulls away.
    this.wake();
  }

  /** Upright at (x, z) facing `yaw`, moving at `speed` along `dir` (`forward` or `fwdFlat`, read after the basis refresh). */
  private placeAt(x: number, z: number, yaw: number, speed: number, dir: THREE.Vector3): void {
    this.placements++;
    this.yaw = yaw;
    this.group.position.set(x, 0, z);
    this.group.rotation.set(0, yaw, 0, "YXZ");
    this.roll = 0;
    this.pitch = 0;
    this.speed = speed;
    this.spawnSpeed = speed;
    this.parked = false;
    this.stopDrive();
    this.crashed = false;
    this.resetContact();
    this.suspension.reset();
    this.angular.set(0, 0, 0);
    this.refreshBasis();
    this.velocity.copy(dir).multiplyScalar(speed);
    this.deform.bindKinematic(this.group, this.velocity, this.angular);
    this.resetLamps();
    this.settleCasters();
  }

  resetVisual(keepTorn = false): void {
    this.wake();
    // Where the wreck fell asleep is no part of a car put back: a new car has slept nowhere, and its flight block (`FLIGHT_SLEEP`) would carry the old spot on.
    this.sleepX = 0;
    this.sleepZ = 0;
    // A new car has seen no wreck step: `integrateWreck` turns the spin by the change of this inertia.
    this.invYaw = 0;
    this.vaporized = false;
    this.falling = false;
    this.ghost = false;
    this.driverOut = null;
    this.group.scale.setScalar(1);
    this.deform.reset();
    // Its style's shared shape at once, not at the next `refitCage`: a reader ahead of one saw the last life's crush.
    if (this.cageRig?.cage.reset()) this.cageChanged = true;
    this.scratches.clear();
    this.hits.clear();
    // Before the rest restores below: a dent's saved copy may be a crumpled skin the rest restore then overwrites.
    for (const p of this.parts) if (!keepTorn || !p.detached) clearDents(p.dent);
    this.unfoldBar(keepTorn);
    this.raiseSkin();
    this.deform.restoreRest(this.body.geometry, this.drawnRest("body"));
    this.skinRewritten();
    this.restoreRest(this.hood.geometry, this.hoodRest, this.drawnRest("hood"));
    this.restoreRest(this.trunk.geometry, this.trunkRest, this.drawnRest("trunk"));
    this.posePlate(); // On a torn lid too: a held reset flattens its skin where it lies.
    this.restoreRest(this.doorMeshL.geometry, this.doorLRest, this.drawnRest("doorL"));
    this.restoreRest(this.doorMeshR.geometry, this.doorRRest, this.drawnRest("doorR"));
    this.resetTrims();
    this.seatDoorCards();
    if (this.lightBar) this.restoreRest(this.lightBar.geometry, this.lightBarRest!);
    this.wheelSpin.fill(0);
    this.wheelRate.fill(0);
    this.airThrottle = 0;
    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i]!;
      const loose = this.looseWheels[i]!;
      if (keepTorn && loose.loose) continue;
      if (loose.loose) {
        this.world.remove(w);
        this.hubParent().add(w);
        loose.loose = false;
        loose.velocity.set(0, 0, 0);
        loose.angular.set(0, 0, 0);
      }
      clearShape(loose.shape);
      const rest = this.frame.wheels[i]!;
      w.position.set(rest[0], rest[1], rest[2]);
      w.rotation.set(0, 0, 0);
      w.visible = true;
    }
    this.setPaintRoughness(0.42);
    this.group.rotation.set(0, 0, 0);
    this.interior.scale.set(1, 1, 1);
    this.interior.position.set(0, 0, 0);
    this.cabin.fit(null, 0);
    this.cabin.squeezeUnderRoof(null);

    this.endAgo.fill(9);
    this.endReach = Infinity;
    this.partWrites++;
    this.wait.owed = false;
    this.poseSig = null;
    this.endSqueeze = false;
    for (const p of this.parts) {
      if (keepTorn && p.detached) continue;
      if (p.detached) {
        this.world.remove(p.object);
        if (p.name === "mirrorL") this.doorL.add(p.object);
        else if (p.name === "mirrorR") this.doorR.add(p.object);
        else if (!p.region) this.bodyParent().add(p.object);
      }
      if (p.region) this.closePanel(p);
      if (p.bare) this.unbare(p);
      p.detached = false;
      p.folding = false;
      p.hingeT = 0;
      p.hingeMax = 1;
      p.fatigue = 0;
      if (p.swing) {
        p.swing.theta = 0;
        p.swing.omega = 0;
        p.swing.latched = true;
        p.swing.load = 0;
        p.swing.mirrorFold = 0;
      }
      p.object.position.copy(p.restPos);
      p.object.quaternion.copy(p.restQuat);
      p.object.rotation.set(0, 0, 0);
      p.object.scale.copy(p.restScale);
      if (p.bumper) this.restCover(p);
      p.object.visible = true;
      p.velocity.set(0, 0, 0);
      p.angular.set(0, 0, 0);
      clearShape(p.shape);
    }
    this.resetWear();
    for (const g of this.glassPanes) this.resetGlass(g);
    this.resetLamps();
  }
  /** `impulse` is the closing speed (FX, glass); `ebs` the equivalent barrier speed that sizes the crush; `tyreSide`, a tyre met a solid's side (`beginCrush`); `pair`, the pair contact arms it (a harder contact in the hit's first slices takes it over: `rearmHit`). The first hit starts the crash; on a wreck a fresh, hard enough contact re-arms a new hit (`rearmHit`). Returns whether the hit armed. */
  applyImpact(worldPoint: THREE.Vector3, worldInward: THREE.Vector3, impulse: number, ebs: number, tyreSide = false, pair = false): boolean {
    const rigid = this.rigid;
    if (rigid) {
      // A rigid body (`stepFree`) takes the hit on its masses: its centre's velocity carried to the group's origin, as `land` does, and a wreck's masses keep their dents. Its masses fly it on (`syncPose`)
      // and hand it back to `stepFree` once their contact window closes; left rigid, nothing ever landed it and its drive stayed idled (8 s, stopped, on the stunt course).
      this.velocity.sub(_v.crossVectors(this.angular, _p.set(0, centreY(this), 0).applyQuaternion(this.group.quaternion)));
      if (this.crashed) {
        this.deform.armMasses(this.group, this.velocity, this.angular);
        this.deform.unstep(this.flewDt);
      }
    }
    const localP = this.worldToLocalPoint(worldPoint, _p);
    _in.copy(worldInward);
    _in.y = 0;
    _v.copy(this.group.position).sub(worldPoint);
    _v.y = 0;
    if (_v.lengthSq() > 1e-8) {
      _v.normalize();
      if (_in.dot(_v) < 0) _in.negate();
    }
    const localN = this.worldToLocalDir(_in, _n);
    const rough = Math.min(0.82, 0.42 + impulse * 0.012);
    if (this.crashed && this.deform.massActive) {
      if (!this.deform.rearmHit(localP, localN, impulse, ebs, pair)) return false;
      this.setPaintRoughness(Math.max(this.bodyMat.roughness, rough));
    } else {
      this.crashed = true;
      this.ride(0);
      this.deform.beginCrush(localP, localN, impulse, ebs, this.group, this.velocity, this.angular, tyreSide);
      if (rigid) {
        this.deform.unstep(this.flewDt);
      }
      this.setPaintRoughness(rough);
    }
    this.deform.markMotion();
    this.deform.impulseAt(worldPoint, _in, impulse, this.group.position.y);
    this.deform.takeMotion(this.velocity, this.angular);
    return true;
  }

  syncPose(dt: number): void {
    this.deform.followGroup(this.group, this.velocity, this.angular, dt);
    this.yaw = this.group.rotation.y;
    this.roll = this.group.rotation.z;
    this.pitch = this.group.rotation.x;
    this.refreshBasis();
  }

  /**
   * What a netplay pose rounds or leaves out, `FLIGHT` doubles into `buf` at `o`, or with `write` from it: the spins, the Euler angles the drive turns and the quaternion the rigid step turns (each the other's derived copy only up to rounding; the drive reads the heading off the quaternion before it sets it from the Euler), velocity and position whole (the wire rounds them: a first impact 0.5 m/s off), the squeeze clocks, the drift state, the weight a rider that stepped after this car left has borne on it (the step's input as much as the velocity is), the drawn wheels' turn and rate (a popped wheel leaves at its turn) and a wreck's rest timer and sleep spot (set last: a wreck that was asleep sleeps again, stirred about the spot it fell asleep at, which a steer that turned it where it lay has moved its body off). What the body touches is read again (`restoreContact`).
   */
  flight(buf: Float64Array, o: number, write: boolean): void {
    if (write) {
      this.wake();
      this.angular.fromArray(buf, o);
      this.pitch = buf[o + FLIGHT_EULER]!;
      this.yaw = buf[o + FLIGHT_EULER + 1]!;
      this.roll = buf[o + FLIGHT_EULER + 2]!;
      this.group.rotation.set(this.pitch, this.yaw, this.roll, "YXZ");
      // The rigid step moved the quaternion after the drive set it from the Euler angles: the angles are then its derived copy.
      if (!this.group.quaternion.equals(_wantQuaternion.fromArray(buf, o + FLIGHT_QUATERNION))) this.group.quaternion.copy(_wantQuaternion);
      this.velocity.fromArray(buf, o + FLIGHT_VELOCITY);
      this.group.position.fromArray(buf, o + FLIGHT_POSITION);
      this.endAgo.set(buf.subarray(o + FLIGHT_END_AGO, o + FLIGHT_END_AGO + 2));
      this.endReach = buf[o + FLIGHT_END_REACH]!;
      this.endSqueeze = buf[o + FLIGHT_END_SQUEEZE] !== 0;
      this.drive.drift = buf[o + FLIGHT_DRIFT]!;
      this.drive.ebrakeK = buf[o + FLIGHT_RAMPS]!;
      this.drive.boostK = buf[o + FLIGHT_RAMPS + 1]!;
      this.drive.spinSpeed = buf[o + FLIGHT_SPIN]!;
      this.wheelSpin.set(buf.subarray(o + FLIGHT_WHEEL_SPIN, o + FLIGHT_WHEEL_SPIN + 4));
      this.wheelRate.set(buf.subarray(o + FLIGHT_WHEEL_RATE, o + FLIGHT_WHEEL_RATE + 4));
      for (let i = 0; i < this.wheels.length; i++) if (!this.looseWheels[i]!.loose) this.wheels[i]!.rotation.x = this.wheelSpin[i]!;
      this.surfaces?.borneState(this.slot, buf, o + FLIGHT_BORNE, true);
      this.restoreContact();
      this.contact(buf, o, true);
      this.invYaw = buf[o + FLIGHT_INV_YAW]!;
      this.restS = buf[o + FLIGHT_REST]!;
      this.asleep = buf[o + FLIGHT_ASLEEP] !== 0;
      this.sleepX = buf[o + FLIGHT_SLEEP]!;
      this.sleepZ = buf[o + FLIGHT_SLEEP + 1]!;
      this.suspension.state(this.group, buf, o + FLIGHT_RIDE, true);
      this.drive.brake = buf[o + FLIGHT_BRAKES]!;
      this.drive.ebrake = buf[o + FLIGHT_BRAKES + 1] !== 0;
      return;
    }
    this.angular.toArray(buf, o);
    buf[o + FLIGHT_EULER] = this.pitch;
    buf[o + FLIGHT_EULER + 1] = this.yaw;
    buf[o + FLIGHT_EULER + 2] = this.roll;
    this.group.quaternion.toArray(buf, o + FLIGHT_QUATERNION);
    this.velocity.toArray(buf, o + FLIGHT_VELOCITY);
    this.group.position.toArray(buf, o + FLIGHT_POSITION);
    buf.set(this.endAgo, o + FLIGHT_END_AGO);
    buf[o + FLIGHT_END_REACH] = this.endReach;
    buf[o + FLIGHT_END_SQUEEZE] = this.endSqueeze ? 1 : 0;
    buf[o + FLIGHT_DRIFT] = this.drive.drift;
    if (this.surfaces) this.surfaces.borneState(this.slot, buf, o + FLIGHT_BORNE, false);
    else buf.fill(0, o + FLIGHT_BORNE, o + FLIGHT_CONTACT);
    this.contact(buf, o, false);
    buf[o + FLIGHT_INV_YAW] = this.invYaw;
    buf[o + FLIGHT_REST] = this.restS;
    buf[o + FLIGHT_RAMPS] = this.drive.ebrakeK;
    buf[o + FLIGHT_RAMPS + 1] = this.drive.boostK;
    buf[o + FLIGHT_SPIN] = this.drive.spinSpeed;
    buf[o + FLIGHT_SLEEP] = this.sleepX;
    buf[o + FLIGHT_SLEEP + 1] = this.sleepZ;
    buf.set(this.wheelSpin, o + FLIGHT_WHEEL_SPIN);
    buf.set(this.wheelRate, o + FLIGHT_WHEEL_RATE);
    buf[o + FLIGHT_ASLEEP] = this.asleep ? 1 : 0;
    this.suspension.state(this.group, buf, o + FLIGHT_RIDE, false);
    buf[o + FLIGHT_BRAKES] = this.drive.brake;
    buf[o + FLIGHT_BRAKES + 1] = this.drive.ebrake ? 1 : 0;
  }

  /**
   * The wheel contacts the last rigid slice left (`wheelHit`, shifted by that slice's lift, and what was derived from them) as the
   * flight block holds them, or with `write` put back from it. The drive of the next step reads them (the wheels it grips with), and
   * a fresh read of the pose (`restoreContact`) is not them: a car on another's roof had one wheel less.
   */
  contact(buf: Float64Array, o: number, write: boolean): void {
    const at = o + FLIGHT_CONTACT;
    const down = o + FLIGHT_DOWN;
    if (!write) {
      buf.set(this.wheelHit, at);
      buf[down] = this.wheelsDown;
      buf[down + 1] = this.airborne ? 1 : 0;
      buf[down + 2] = this.hardTouch ? 1 : 0;
      buf[down + 3] = this.yielding ? 1 : 0;
      return;
    }
    this.wheelHit.set(buf.subarray(at, at + 4 * HIT_SIZE));
    this.wheelsDown = buf[down]!;
    this.airborne = buf[down + 1] !== 0;
    this.hardTouch = buf[down + 2] !== 0;
    this.yielding = buf[down + 3] !== 0;
  }

  /** A wreck flying as a rigid body (`stepFree`) with three wheels on the world goes back to its masses (`armed`), taking its centre's velocity less the spin's carry (a body crushed only by a load has no masses and stands on its wheels). */
  private landWreck(): void {
    this.velocity.sub(_v.crossVectors(this.angular, _p.set(0, centreY(this), 0).applyQuaternion(this.group.quaternion)));
    this.angular.set(0, this.angular.y, 0);
    this.speed = hypot2(this.velocity.x, this.velocity.z);
    this.deform.armMasses(this.group, this.velocity, this.angular);
    // `stepStructure` retakes the part of the slice the flight already moved it.
    this.deform.unstep(this.flewDt);
  }

  /** On the road at a spawn: its four wheels stand on it, and none of the last slice's contact state applies. */
  private resetContact(): void {
    this.airborne = false;
    this.wheelsDown = 15;
    this.restsOn = null;
    this.yielding = false;
    this.hardTouch = false;
    this.wheelHit.set(STANDING);
  }

  /** What the body touches, read again where no slice carried it (a keyframe restored): off its pose, or its masses (`readContact`). */
  restoreContact(): void {
    readContact(this);
  }

  afterContacts(dt: number): void {
    this.flewDt = 0;
    this.endAgo[0] += dt;
    this.endAgo[1] += dt;
    const d = this.deform;
    if (this.endSqueeze && Math.max(this.endAgo[0]!, this.endAgo[1]!) > END_WINDOW) {
      this.endSqueeze = false;
      d.bidirectional = false;
      d.deepCrush = false;
    }
    if (this.endReach < Infinity && d.quietTime() > REARM_QUIET_S && Math.min(this.endAgo[0]!, this.endAgo[1]!) > END_WINDOW) this.endReach = Infinity;
    if (this.swingFree()) this.swingHinges(dt);
    else this.sampleMotion();
  }

  /** Shared crash rule for every contact path (car-car, press, pistons): `end` (+1 front, −1 rear) is being struck, the striker's face `reach` m from the car's centre along its length.
   *  Both ends struck within `END_WINDOW` is a squeeze: both become crumple zones (`bidirectional`), and a face inboard of the wheel centres lets the cage yield (`deepCrush`). Both clear after `REARM_QUIET_S` of quiet. */
  noteContactEnd(end: 1 | -1, reach: number): void {
    this.endAgo[end > 0 ? 0 : 1] = 0;
    this.endReach = Math.min(this.endReach, reach);
    if (this.endAgo[0]! < END_WINDOW && this.endAgo[1]! < END_WINDOW) {
      this.endSqueeze = true;
      this.deform.bidirectional = true;
    }
    if (this.endSqueeze && this.endReach < this.frame.halfBase) this.deform.deepCrush = true;
  }

  step(dt: number): void {
    this.integrate(dt);
    this.stepBreakage(dt);
    this.updateSkin();
  }

  /**
   * A wreck is the rigid body's (`stepFree`): the masses' motion relative to the body is the crush (`moveRelative`), the body steps, and the masses are carried to where it put them. Its wheels, ride and loose parts step once per slice, here.
   * A wreck at rest (`asleep`) skips the rigid step until it is moved (`wake`, or a velocity at or above rest written to it: the speed it slept under) or something that moves comes
   * within `REACH` of where it lies (`stirNear`); its drawn ride goes on settling. A contact's nudge under rest speed is dropped, as the rest that put it to sleep dropped its own.
   */
  private integrateWreck(dt: number): void {
    if (this.asleep) {
      if (!this.moving && !stirNear(this.sleepX, this.sleepZ, REACH, this.slot, this.surfaces?.cars ?? null)) {
        this.velocity.set(0, 0, 0);
        this.angular.set(0, 0, 0);
        this.nudgeWheels(dt);
        this.ride(dt);
        this.stepLooseParts(dt, this.slot, this.surfaces);
        return;
      }
      this.stir();
    }
    if (this.deform.frozenReady) {
      this.integrateFrozen(dt);
      return;
    }
    const g = this.group;
    const ms = this.deform.masses;
    g.updateWorldMatrix(false, false);
    _c.copy(wreckCentre(this)).applyMatrix4(g.matrixWorld);
    this.deform.moveRelative(dt, this.velocity, this.angular, _c);
    const toLocal = _m.copy(g.matrixWorld).invert();
    // The slice a freeze starts in (`DeformFreeze.settleFreeze` set `frozen`, the rigid step has not cached it yet): a hub that stands far off the car-frame place its clamp pinned keeps that place, which is what the whole path
    // draws (a wheel sits at its hub's frame x and z). Re-derived from its world place, as every other mass is, a wreck that spins on a running drivetrain has hubs standing up to 1.5 m off the frame (planted where the world
    // left them), and the frozen wreck kept them there for good: a wheel drawn at the other end of the car. A hub within `HUB_PIN_MAX` of its pin in plan (the 2 cm a planted hub stands off it in a quiet wreck; the tether
    // (`DeformSolve.tetherHub`) holds one there, to a step's slack) is re-derived like every other mass: it stays where the whole path leaves it, whatever its height.
    const pin = this.deform.frozen && !this.deform.frozenReady;
    for (const m of ms) {
      if (pin && m.hub && !m.popped) {
        const at = _r.copy(m.world).applyMatrix4(toLocal);
        const keep = hypot2(at.x - m.local.x, at.z - m.local.z) > HUB_PIN_MAX + HUB_PULL_STEP;
        if (keep) continue;
      }
      m.local.copy(m.world).applyMatrix4(toLocal);
    }
    const centre = wreckCentre(this);
    _c.copy(centre).applyMatrix4(g.matrixWorld);
    for (const m of ms) {
      _r.copy(m.world).sub(_c);
      m.vel.sub(this.velocity).sub(_v.crossVectors(this.angular, _r));
    }
    // Crush moves the masses in or out, so the wreck's yaw inertia changes: its spin keeps the angular momentum.
    if (this.invYaw > 0 && wreckInvI.y > 0) this.angular.y *= wreckInvI.y / this.invYaw;
    this.invYaw = wreckInvI.y;
    this.flewDt = dt;
    stepFree(this, dt);
    this.restOrSleep(dt);
    this.yaw = g.rotation.y;
    this.pitch = g.rotation.x;
    this.roll = g.rotation.z;
    g.updateWorldMatrix(false, false);
    // The masses go back about the centre at the body's new pose: a lifted wreck's (`centreLift`) moves along its frame as the body tips.
    // `velocity` is its centre of mass's, which that inner shift leaves as it was. Carried to the new centre (`velocity` += ω × the shift),
    // a monster wreck tumbling at 9 rad/s gained 6.1 m/s upward in free fall as its lift faded. An unlifted one's stays where it was (its
    // masses stand still in the frame through the step), so it is not read again.
    const turned = CLASSES[carClass(this)].lift === 0 ? centre : wreckCentre(this);
    _c.copy(turned).applyMatrix4(g.matrixWorld);
    for (const m of ms) {
      m.world.copy(m.local).applyMatrix4(g.matrixWorld);
      _r.copy(m.world).sub(_c);
      m.vel.add(this.velocity).add(_v.crossVectors(this.angular, _r));
    }
    // A frozen wreck (`EPICENTER`) keeps what this step read: its masses stand still in the frame from here on.
    if (this.deform.frozen) {
      this.deform.frozenCentre.copy(turned);
      this.deform.frozenInvI.copy(wreckInvI);
      this.deform.frozenReady = true;
    }
    this.refreshBasis();
    this.nudgeWheels(dt);
    this.ride(dt);
    this.stepLooseParts(dt, this.slot, this.surfaces);
  }

  /**
   * A wreck at rest for `WRECK_REST_S` on two contact rows or more and not crushing falls asleep where it lies, once out of the ground
   * (`SLEEP_SINK`): its rest runs while it rises out (under `REST_SPEED`), so a shallow sink costs it no time and a deep one keeps it awake.
   * Two rows, as a loose part on two points (`TWO_POINT_REST_S`): a wreck on its flank rocks under rest speed between its rows for good.
   */
  private restOrSleep(dt: number): void {
    if (!this.deform.crushing && this.contacts >= 2 && !this.moving) {
      if ((this.restS += dt) >= WRECK_REST_S && _s[S_LIFTING]! <= SLEEP_SINK) {
        this.velocity.set(0, 0, 0);
        this.angular.set(0, 0, 0);
        this.asleep = true;
        this.sleepX = this.group.position.x;
        this.sleepZ = this.group.position.z;
      }
    } else this.restS = 0;
  }

  /**
   * `integrateWreck` for a frozen wreck whose centre and inertia are cached (`wreckCentre`): its masses stand still in the car's frame, so there is no motion
   * relative to the body to take (`moveRelative`) and the frame places them (`world = local x matrixWorld`) with the body's rigid velocity field (what the
   * carry gave them when the relative velocity was nothing). `local` is never written: a writer thaws first.
   */
  private integrateFrozen(dt: number): void {
    const g = this.group;
    const d = this.deform;
    g.updateWorldMatrix(false, false);
    this.invYaw = d.frozenInvI.y;
    this.flewDt = dt;
    stepFree(this, dt);
    this.restOrSleep(dt);
    this.yaw = g.rotation.y;
    this.pitch = g.rotation.x;
    this.roll = g.rotation.z;
    g.updateWorldMatrix(false, false);
    _c.copy(d.frozenCentre).applyMatrix4(g.matrixWorld);
    const ms = d.masses;
    for (let i = 0; i < ms.length; i++) {
      const m = ms[i]!;
      m.world.copy(m.local).applyMatrix4(g.matrixWorld);
      _r.copy(m.world).sub(_c);
      m.vel.copy(this.velocity).add(_v.crossVectors(this.angular, _r));
    }
    this.refreshBasis();
    this.nudgeWheels(dt);
    this.ride(dt);
    this.stepLooseParts(dt, this.slot, this.surfaces);
  }

  /** One step of the rigid body, its wheels' and its loose parts' flight (`stepLooseParts`, on every path it takes). */
  integrate(dt: number): void {
    if (this.vaporized) return;
    if (this.deform.massActive) {
      this.integrateWreck(dt);
      return;
    }
    if (this.asleep && keepsSleeping(this)) return;
    this.invYaw = 0;
    if (!this.falling) this.spinWheels(dt, !this.airborne);
    this.flewDt = dt;
    const landed = stepFree(this, dt);
    if (this.falling) {
      this.stepLooseParts(dt, this.slot, this.surfaces);
      return;
    }
    // The drive turns the stored pose each slice (`applyDrive`): it is what the rigid body is now, or the turn undoes its tumble.
    this.yaw = this.group.rotation.y;
    this.pitch = this.group.rotation.x;
    this.roll = this.group.rotation.z;
    if (landed && this.crashed && this.deform.armed) this.landWreck();
    this.refreshBasis();
    this.ride(dt);
    if (!this.crashed) this.deform.bindKinematic(this.group, this.velocity, this.angular);
    this.stepLooseParts(dt, this.slot, this.surfaces);
    settleIntact(this, dt);
  }

  /** One fixed step of what the crash does to the car's parts (`settleStep`): sensors follow the masses, hinges move, parts tear off, lamps break, glass cracks.
   *  Drawing never decides any of it: at 60, 144 or 240 Hz the same crash tears the same parts at the same step, and a replay re-running the steps does too. */
  stepBreakage(dt: number): void {
    if (this.vaporized || this.falling) return;
    this.deform.stepCrush(dt);
    this.settleLidStrike();
    if (this.crashed) {
      // A hinged shell is posed on the skin itself.
      this.raiseSkin();
      this.syncAttachedParts(dt);
      this.evaluateBreakage(this.deform.impulseValue, dt);
    }
    this.barForce = 0;
    // The cage takes the bake of this step with the parts as this step left them: a pure function of the sim's state.
    if (this.deform.cageDue && this.deform.skinBaked) this.fitCage();
  }

  /** Between two slices of one `stepWorld` step: a crushing car's sensors read and skin bake (`stepCrushSlice`), then its cage is fitted from the bake, as `stepBreakage` does when the step ends. */
  bakeBetweenSlices(h: number): void {
    if (this.vaporized || this.falling || !this.deform.massActive) return;
    if (this.deform.stepCrushSlice(h)) this.fitCage();
  }

  /** Per rendered frame: the mesh follows the solve (skin, lamps, panels, glass, interior); nothing here changes the sim. `skinWritten`: the body's skin was just written, by a guest (`drawNetSkin`), and the rest follows it. */
  updateSkin(skinWritten = false): void {
    if (this.vaporized || this.falling) return;
    this.raiseSkin();
    this.followContourStrength();
    if (!skinWritten) {
      if (this.panelsFollow && !this.hoodPart.detached && this.hoodPart.hingeT !== this.hoodRidgeAt) this.deform.skinOwed = true;
      this.deform.update(this.body.geometry);
    }
    // A load crushes the roof's skin with the masses at rest: the headliner follows it too. Before the panels: the bonnet's hold reads the shell and the bay.
    if (this.deform.massActive || this.deform.skinnedThisFrame) this.fitInterior();
    let lifted = false;
    if (this.panelsFollow) {
      if (this.deform.skinnedThisFrame) this.skinPanels();
      lifted = this.holdSkinOffTyres(this.deform.skinnedThisFrame);
    }
    // A hold that re-lifted the skin on a frame it was not written rewrote the normals round the tyres flat: those shells are drawn round again
    // from their raw normals (`HeldRound`), on a near car only (a far one is drawn at strength 0 and is skinned and rounded when it comes near: `setNearView`).
    const heldRewrote = this.holdRewroteNormals();
    if (this.deform.skinnedThisFrame) {
      this.smoothDrawnSkin();
      if (this.panelsFollow) this.poseOpenShells();
    } else {
      if (heldRewrote && this.nearView) this.roundHeldShells();
      if (lifted) this.bendOpenShells();
    }
    if (this.panelsFollow) this.followParts();
    this.finishSkin();
    if (this.hullHelper?.visible) this.updateHullHelper();
    this.settleCasters();
  }

  /** What the car binds to its body's skin: each bumper's grille or plate, the lamps (each as built, at its seat), the side markers and a high brake lamp. A lid's lamps are left out: the lid already hides the skin under them. */
  private partsOnSkin(): SkinPart[] {
    const fittings = [0, 1].flatMap((i): SkinPart[] => {
      const { fitting } = this.coverRides[i]!;
      const seat = this.fittingOf(i);
      return fitting === null ? [] : [{ geometry: seat.drawn, seat, on: fitting.onLid ? LID_AT : BUMPERS_AT + i, stands: this.fittingOnBody(i) === null ? null : this.coverPoses[i]! }];
    });
    const lamps = this.lamps.map(({ seat, kind, side }): SkinPart => ({ geometry: drawnLamp(this.style, kind, side).geometry, seat, on: -1, stands: null }));
    const markers = this.lampFittings.filter(({ lid }) => lid === null).map(({ seat, kind }): SkinPart => ({ geometry: kind === "brake" ? brakeLampUnit() : sideMarkerUnit(), seat, on: -1, stands: null }));
    return [...fittings, ...lamps, ...markers];
  }

  /** Last of every write of the drawn skin or of a panel over it: each bumper cover laid on it and hung, then what the panels of a dented car hide of it sunk under them (`SkinSink`). Whoever reads or writes that skin raises it first. */
  private finishSkin(): void {
    this.seatLamps();
    // A bumper hangs by its cover's lowest point over the road: laid on another skin, it is hung again.
    for (let i = 0; i < 2; i++) if (this.coverStale(i)) this.posePart(this.bumperParts[i]!);
    if (this.panelsFollow) this.sink.lay(this.deform.skinOwed);
    // Last: a lens lies on the skin that is drawn, and a panel beside it sinks that by up to 4 cm.
    const drawn = this.skinSerial + this.sink.finds;
    if (drawn === this.bentAt) return;
    this.bentAt = drawn;
    this.bendLamps("head");
    this.sink.stand(TAIL_PROUD_M, TAIL_DEEPEST_M);
    this.bendLamps("tail");
    this.sink.stand(0, Infinity);
  }

  /** LoD catch-up once the camera has moved: write a deferred dent before this car is drawn. */
  flushDeferredSkin(): void {
    this.deform.skinDeferred = false;
    if (!this.deform.skinOwed) {
      this.settleHold();
      return;
    }
    this.raiseSkin();
    this.deform.flushSkin(this.body.geometry);
    this.fitInterior();
    if (this.panelsFollow) {
      this.skinPanels();
      this.holdSkinOffTyres(true);
    }
    this.smoothDrawnSkin();
    if (this.panelsFollow) this.poseOpenShells();
    this.finishSkin();
  }

  /** The engine's LoD verdict: only a car skinned every frame (near or big on screen) is drawn round; one coming into that range is re-skinned once so it arrives smoothed. */
  setNearView(near: boolean): void {
    if (near === this.nearView) return;
    this.nearView = near;
    if (near && this.crashed && this.deform.skinBaked) this.deform.skinOwed = true;
  }

  /** The engine's verdict that no camera sees this car (`holdDeferred`), and how far (m) its wheels may move before its skin is held off them again (`TyreSkin.drift`). */
  setHoldDeferred(hidden: boolean, unseen = false, drift = 0): void {
    this.holdDeferred = hidden;
    this.holdDrift = drift;
    this.setPartsUnseen(unseen);
  }

  /** Whether a tyre hold's lift waits to be laid on a mesh, or let a wheel's move pass that a nearer camera would see (`settleHold`). */
  get holdOwed(): boolean {
    return this.holdIgnored > 0 || this.bodyTyres?.owes === true || (this.hoodTyres?.owes === true && !this.hoodOff());
  }

  /** The furthest a wheel stands from where a tyre hold last read it (`TyreSkin.ignored`). */
  private get holdIgnored(): number {
    return Math.max(this.bodyTyres?.ignored ?? 0, this.hoodOff() ? 0 : (this.hoodTyres?.ignored ?? 0));
  }

  /** Lays on the meshes the lifts their holds noted, and finds them again where a wheel's move they let pass is over `holdDrift` now (a paused game's camera came near), unless no camera sees the car: before it is drawn. */
  settleHold(): void {
    if (this.holdDeferred || !this.holdOwed) return;
    this.raiseSkin();
    const again = this.holdIgnored > this.holdDrift;
    if (again) this.holdSkinOffTyres(false);
    this.layOwedHold();
    // `layOwedHold` bends them for a lift that was owed; one found again here leaves none owed.
    if (again) this.bendOpenShells();
    this.finishSkin();
  }

  protected override settleOwed(): void {
    this.raiseSkin();
    super.settleOwed();
    this.finishSkin();
  }

  /** The body's own skin back in its mesh, before anything reads or writes it: first what was written, if a blend between two frames is on show, then the places sunk under the panels. */
  private raiseSkin(): void {
    this.shownBlend?.putBack();
    this.sink.raise();
  }

  /** The body's own skin, nothing of it sunk, and the bonnet's, for `read` to copy. */
  readSkins(read: (body: THREE.Mesh, hood: THREE.Mesh) => void): void {
    this.raiseSkin();
    read(this.body, this.hood);
    this.finishSkin();
  }

  /** The body's and the bonnet's skins written by `write` from what `readSkins` handed out of a car of the same body: this car's covers are laid on them, and its panels sink what they hide. */
  wearSkins(write: (body: THREE.Mesh, hood: THREE.Mesh) => void): void {
    this.raiseSkin();
    write(this.body, this.hood);
    this.deform.skinWrites++;
    this.finishSkin();
  }

  /** The body's lamps on its drawn skin as it was last written, the tyres' hold on it included: a fender lifted off its tyre after its lamp was seated stood 5 cm over the lens. */
  private seatLamps(): void {
    if (this.lampsAt === this.skinSerial) return;
    this.lampsAt = this.skinSerial;
    this.poseLamps();
  }

  /** Counts the writes of the body's drawn skin: a dent's, a reset's, a state's off the wire, a tyre hold's lift. The mesh's version counts more: the sinking and the blend between two frames move it too. */
  get skinSerial(): number {
    return this.deform.skinWrites + (this.bodyTyres?.relifts ?? 0);
  }

  /** Counts the writes of the panels' meshes over that skin: they are skinned with it, and a hold lifts the bonnet or a cover is laid on their own. */
  get panelSerial(): number {
    return this.deform.skinWrites + (this.hoodTyres?.relifts ?? 0) + this.coverWrites;
  }

  protected override shellSkin(): THREE.BufferGeometry {
    this.raiseSkin();
    return this.body.geometry;
  }

  protected override fitCover(p: DetachPart, drawn: boolean): void {
    const i = p === this.bumperParts[0] ? 0 : 1;
    const pose = this.coverPoses[i]!;
    if (!pose.equals(p.object.matrix)) {
      pose.copy(p.object.matrix);
      this.forgetCover(i);
    }
    if (drawn) {
      if (!this.coverStale(i)) return;
      this.raiseSkin();
      const skin = this.body.geometry.getAttribute("position").array as Float32Array;
      if (!this.coverLies(i, skin)) this.layCover(i, skin);
      this.coverSkins[i] = this.skinSerial;
      return;
    }
    // A torn one leaves from the sim's bake.
    this.forgetCover(i);
    if (!this.deform.skinBaked) return;
    const geometry = tornSkinFor(this.body.geometry);
    this.deform.readBakedSkin(geometry);
    this.layCover(i, geometry.getAttribute("position").array as Float32Array);
  }

  /** Bumper `i`'s cover on `skin` (the drawn one or the sim's bake), and with the front one its push bar. */
  private layCover(i: number, skin: Float32Array): void {
    this.coverWrites++;
    const ahead = rideCover(this.bumperMeshes[i]!.geometry, this.coverRides[i]!, skin, this.coverPoses[i]!);
    this.poseFitting(i, skin);
    if (i === 0) this.standBar(ahead);
  }

  /** Whether bumper `i` is on the car with its cover posed since it was laid, or laid on an older skin than the drawn one: a tyre hold moves that skin too, so the cover is the same however long ago the skin was held. */
  private coverStale(i: number): boolean {
    return this.deform.skinBaked && !this.bumperParts[i]!.detached && this.coverSkins[i] !== this.skinSerial;
  }

  /** Its pose, to which the cover is laid, as it is; how it hangs off that pose rounded to `HANG_STEP`: a wreck that rolls on its springs over a low bumper moves nothing under it until the bumper has moved. */
  protected override noteHang(p: DetachPart): void {
    const i = p === this.bumperParts[0] ? 0 : 1;
    p.object.updateMatrix();
    const off = _hung.copy(this.coverPoses[i]).invert().multiply(p.object.matrix).elements;
    for (let k = 0; k < off.length; k++) off[k] = Math.round(off[k]! / HANG_STEP) * HANG_STEP;
    this.coverHangs[i].multiplyMatrices(this.coverPoses[i], _hung);
  }

  protected override skinTorn(p: DetachPart): void {
    if (!this.panelsFollow || !this.deform.skinBaked) return;
    const strength = this.nearView ? smoothingNow() : 0;
    if (p === this.hoodPart) {
      this.skinHood(true);
      smoothNormals(this.hood.geometry, this.hoodRest, strength, this.drawnRest("hood"));
    } else if (p === this.lidPart) {
      this.skinTrunk(true);
      smoothNormals(this.trunk.geometry, this.trunkRest, strength, this.drawnRest("trunk"));
      // The pane a roof-hinged gate carries is part of its loose shape, shattered or not.
      for (const g of this.glassPanes) {
        if (g.mesh.parent !== this.trunk || !g.skin) continue;
        this.deform.skinPanel(g.mesh.geometry, g.restVerts, g.skin, _zero);
      }
    } else if (p === this.lightBarPart) this.skinLightBar();
    else return;
    this.poseLidFittings();
  }

  protected override layOwedHold(): void {
    this.raiseSkin();
    const owed = this.bodyTyres?.owes === true;
    this.noteRoundFollows(true);
    this.bodyTyres?.settle();
    if (!this.hoodOff()) this.hoodTyres?.settle();
    if (this.holdRewroteNormals() && this.nearView) this.roundHeldShells();
    if (owed) this.bendOpenShells();
  }

  /** The shells a tyre hold lifts (the body, and the bonnet while it follows the skin) drawn round again after a hold with no skin written (`HeldRound`). */
  private roundHeldShells(): void {
    const strength = smoothingNow();
    if (strength <= 0) return;
    this.bodyTyres!.drawRound(strength, this.drawnRest("body"));
    if (this.panelsFollow && this.skinFollows("hood")) this.hoodTyres!.drawRound(strength, this.drawnRest("hood"));
  }

  /** Whether either tyre hold moved a mesh whose normals are not drawn round since this was last asked. */
  private holdRewroteNormals(): boolean {
    const body = this.bodyTyres?.takeNormalsStale() ?? false;
    const hood = this.hoodTyres?.takeNormalsStale() ?? false;
    return body || hood;
  }

  /** Tells the tyre holds whether `roundHeldShells` follows what they lay next: not under a skin just written (`alone` false), which `smoothDrawnSkin` draws round from the holds' own normals. */
  private noteRoundFollows(alone: boolean): void {
    const follows = alone && this.nearView && smoothingNow() > 0;
    if (this.bodyTyres) this.bodyTyres.roundFollows = follows;
    if (this.hoodTyres) this.hoodTyres.roundFollows = follows;
  }

  /** Whether a hinged panel's shell is posed on the drawn body skin each frame (`poseParts`), so on a car in view the skin it reads must be held; one no camera sees is bent again once its hold is laid (`bendOpenShells`). */
  private shellsReadSkin(): boolean {
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i]!;
      if (p.region && !p.detached && (p.folding || p.open)) return true;
    }
    return false;
  }

  /** A new Car contour strength re-bakes the rest normals when its relax passes differ, and draws them on the shells at rest; the crashed cars re-skin once, so their dented skins follow the slider. */
  private followContourStrength(): void {
    const strength = smoothingNow();
    if (strength === this.smoothedWith) return;
    if (passesFor(strength) === passesFor(this.smoothedWith)) {
      this.smoothedWith = strength;
      return;
    }
    this.bakeRestNormals(strength);
    this.paintRestNormals(SHELLS.filter((name) => !this.panelsFollow || !this.skinFollows(name)));
    if (this.crashed && this.deform.skinBaked) this.deform.skinOwed = true;
  }

  /** Whether the shell is on the car and follows its dent (the body always; a lid or door until it is torn off). */
  private skinFollows(name: ShellName): boolean {
    if (name === "hood") return !this.hoodOff();
    if (name === "trunk") return !this.parts.some((p) => p.detached && p.name === LID.trunk);
    if (name === "doorL") return !this.doorParts[0]!.detached;
    if (name === "doorR") return !this.doorParts[1]!.detached;
    return true;
  }

  /** A crushed skin drawn over a standing tyre stands on it (`TyreSkin`); a thrown wheel is the world's. Returns whether it moved the body's skin, on which a hinged panel's shell is bent (`bendOpenShells`). */
  private holdSkinOffTyres(skinWritten: boolean): boolean {
    if (!tyresUnderSkin(carClass(this))) return false;
    this.bodyTyres ??= new TyreSkin(this.frame, this.body, this.deform.restSkin, true);
    this.hoodTyres ??= new TyreSkin(this.frame, this.hood, this.hoodRest, false);
    let gone = 0;
    for (let i = 0; i < this.wheels.length; i++) if (this.looseWheels[i]!.loose) gone |= 1 << i;
    const lift = CLASSES[carClass(this)].lift;
    // In view, laid only with its skin, a pickup's fender over the tyre went 5.3 mm up and down (1 mm held every frame).
    const defer = !skinWritten && this.holdDeferred && (this.unseen || !this.shellsReadSkin());
    const { relifts } = this.bodyTyres;
    const seats = this.deform.massActive ? this.suspension.hubPlace : null;
    this.bodyTyres.drift = this.holdDrift;
    this.hoodTyres.drift = this.holdDrift;
    this.noteRoundFollows(!skinWritten);
    this.bodyTyres.hold(this.group, this.wheels, gone, lift, skinWritten, undefined, defer, seats);
    this.underHood ??= this.partSeats.filter((s) => s.kind === PART_KIND.interior || s.kind === PART_KIND.engineBay);
    if (!this.hoodOff()) this.hoodTyres.hold(this.group, this.wheels, gone, lift, skinWritten, this.underHood, defer, seats);
    return this.bodyTyres.relifts !== relifts;
  }

  /** The skins were rewritten outside `updateSkin` (a reset, a net or replay state): the tyre holds start their next hold from them. */
  private skinRewritten(): void {
    this.hoodRidgeAt = 0;
    this.drawnRide.fill(NaN);
    this.bodyTyres?.rewritten();
    this.hoodTyres?.rewritten();
  }

  /** The body, bonnet, boot lid and door skins, just skinned and held off the tyres, drawn round: the vertices the crush moved pulled toward their neighbours' (`smoothNormals`), the rest at their baked rest normals. A lid or door that is off the car keeps its own. */
  private smoothDrawnSkin(): void {
    // Drawn round now, whatever a hold rewrote before this is redone with it.
    this.holdRewroteNormals();
    const strength = this.nearView ? smoothingNow() : 0;
    smoothNormals(this.body.geometry, this.deform.restSkin, strength, this.drawnRest("body"));
    if (!this.panelsFollow) return;
    if (this.skinFollows("hood")) smoothNormals(this.hood.geometry, this.hoodRest, strength, this.drawnRest("hood"));
    if (this.skinFollows("trunk")) smoothNormals(this.trunk.geometry, this.trunkRest, strength, this.drawnRest("trunk"));
    if (this.skinFollows("doorL")) smoothNormals(this.doorMeshL.geometry, this.doorLRest, strength, this.drawnRest("doorL"));
    if (this.skinFollows("doorR")) smoothNormals(this.doorMeshR.geometry, this.doorRRest, strength, this.drawnRest("doorR"));
  }

  /** The bonnet on the body's lattice, its rim on the skin it is shut on (`rideRim`), buckled into its ridge at the crease line by the crush its hinge value holds (`ridgeHeight`); the cage's hood stands the same (`readCageLive`). `torn`: as the sim's own lattice has it, the loose part's shape. */
  private skinHood(torn = false): void {
    const spec = this.hoodPart.swing!.spec;
    this.hoodRidgeAt = this.hoodPart.hingeT;
    const height = ridgeHeight(spec, this.hoodRidgeAt);
    const position = this.hood.geometry.getAttribute("position").array as Float32Array;
    this.deform.skinPanel(this.hood.geometry, this.hoodRest, "bonnet", this.hoodOrigin, 0, undefined, false, !torn);
    if (!torn) rideRim(position, this.ties.rims[0]!, this.body.geometry.getAttribute("position").array as Float32Array);
    if (height > 0) {
      creaseStations(spec, this.hoodOrigin.z, this.hoodStations, 0);
      raiseRidge(position, this.hoodRest, this.hoodOrigin.z, this.hoodStations, height);
    }
    computeNormalsFast(this.hood.geometry);
  }

  /** The boot lid, hatch or tailgate as `skinHood` skins the bonnet; it does not buckle. */
  private skinTrunk(torn = false): void {
    // The gate's frame and spoiler (from `surround`) dent with the rear glass; the boot cage's ±15 % clamp would flatten them.
    const surround = this.trunk.geometry.userData.surround as number | undefined;
    this.deform.skinPanel(this.trunk.geometry, this.trunkRest, "boot", this.trunkOrigin, 0, surround, false, !torn);
    if (surround !== undefined) this.deform.skinPanel(this.trunk.geometry, this.trunkRest, "glassRear", this.trunkOrigin, surround, undefined, false);
    if (!torn) rideRim(this.trunk.geometry.getAttribute("position").array as Float32Array, this.ties.rims[1]!, this.body.geometry.getAttribute("position").array as Float32Array);
    computeNormalsFast(this.trunk.geometry);
    this.posePlate();
  }

  private skinLightBar(): void {
    this.deform.skinPanel(this.lightBar!.geometry, this.lightBarRest!, "roof", this.lightBarOrigin);
  }

  /** Bonnet, boot lid, door skins, the police light bar, the skinned glass and the chrome trims follow the body skin; a door's hinge pose turns its skin after. */
  private skinPanels(): void {
    let hood = true;
    let trunk = true;
    for (const p of this.parts) {
      if (!p.detached) continue;
      if (p.name === LID.hood) hood = false;
      else if (p.name === LID.trunk) trunk = false;
    }
    if (hood) this.skinHood();
    if (trunk) this.skinTrunk();
    if (!this.doorParts[0]!.detached) this.deform.skinPoints(this.doorMeshL.geometry, this.doorLRest, this.doorLSkin, "doorLeft", this.doorLOrigin);
    if (!this.doorParts[1]!.detached) this.deform.skinPoints(this.doorMeshR.geometry, this.doorRRest, this.doorRSkin, "doorRight", this.doorROrigin);
    this.seatDoorCards();
    const body = this.body.geometry.getAttribute("position").array as Float32Array;
    if (this.lightBar && !this.lightBarPart!.detached) this.skinLightBar();
    for (const g of this.glassPanes) {
      if (g.state === "shattered") continue;
      if (g.skin) this.deform.skinPanel(g.mesh.geometry, g.restVerts, g.skin, _zero);
      else if (g.rim) ridePane(g.mesh.geometry, g.restVerts, g.rim, SIDE_PANE_COLUMNS, body);
      else if (g.paint && !this.doorParts[g.paint.door]!.detached) this.deform.skinPoints(g.mesh.geometry, g.restVerts, g.paint.table, g.parts[0]!, g.paint.origin);
      if (g.name === "windshield") this.seatWipers(g);
    }
    for (const t of this.trims) {
      if (t.door !== null && this.doorParts[t.door]!.detached) continue;
      if (t.ride) rideSkin(t.mesh.geometry, t.ride, body, t.origin);
      else if (t.paint) this.deform.skinPoints(t.mesh.geometry, t.rest, t.paint, t.cage, t.origin);
      else this.deform.skinPanel(t.mesh.geometry, t.rest, t.cage, t.origin);
    }
    this.poseLidFittings();
  }

  /** Each hinged panel's shell, posed on the body skin as the tyres hold it (`holdSkinOffTyres`): posed on the skin before the hold, an arch flare's lip stood in its tyre. */
  private poseOpenShells(): void {
    for (const p of this.parts) if (p.region && p.open && !p.detached) this.shellPose(p);
  }

  /** `drop`: a popped hub throws its wheel (host); a netplay client takes loose wheels from snapshots. */
  private nudgeWheels(dt: number, drop = true): void {
    this.spinWheels(dt, true);
    this.followHubs(drop);
  }

  /** Each wheel still on the car at its hub's place (a crushed hub carries it off its rest seat), `drop` as `nudgeWheels`. A car posed from a net state and never stepped (the podium's) calls it once. */
  followHubs(drop = true): void {
    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i]!;
      if (this.looseWheels[i]!.loose) continue;
      const rest = this.frame.wheels[i]!;
      if (!this.deform.massActive) {
        w.position.set(rest[0], rest[1], rest[2]);
        continue;
      }
      const hub = this.deform.massLocal(HUBS[i]!);
      if (!this.deform.hubPopped(HUBS[i]!)) {
        // Follows its hub along the car (a face's shove, or a squeeze past the hubs, moves it off rest) at the rest ride's height, where
        // the body's tyre rows hold it (`stepFree`).
        w.position.set(hub.x, rest[1], hub.z);
        w.visible = true;
        continue;
      }
      if (drop) this.dropWheel(i, HUBS[i]!);
    }
  }

  setRigVisible(v: boolean): void {
    this.deform.setHelperVisible(v, this.group);
    if (this.hullHelper) this.hullHelper.visible = v;
    if (v) this.updateHullHelper();
  }

  /** Takes the car out of its scene, its loose parts too, which live in the world, and frees nothing yet (`dispose`). */
  leaveScene(): void {
    for (const p of this.parts) p.object.removeFromParent();
    this.group.removeFromParent();
  }

  dispose(): void {
    this.deform.disposeHelper();
    const free = (obj: THREE.Object3D) => {
      // Meshes, lines and points alike: the hull overlay is a LineSegments, and freeing meshes alone left its buffer for good.
      const drawn = obj as THREE.Mesh | THREE.Line | THREE.Points;
      if (!(obj instanceof PartSeat)) drawn.geometry?.dispose();
      for (const m of [drawn.material].flat()) if (m && !m.userData.shared) m.dispose();
      // three's WebGPU renderer keeps every draw of a mesh in a shared material, and through it the whole car, until the mesh itself is disposed.
      obj.dispose();
    };
    // Loose parts live in the world, attached ones in the group: free each part before it leaves either.
    for (const p of this.parts) {
      p.object.traverse(free);
      p.object.removeFromParent();
    }
    this.group.traverse(free);
  }

  /** The meshes a player's look recolours (`car-look.ts`): the body (on the body paint), the lids, the door skins, the glass panes and the front and rear bumpers. */
  lookMeshes(): { body: THREE.Mesh; bodyPaint: THREE.MeshPhysicalMaterial; hood: THREE.Mesh; trunk: THREE.Mesh; doors: readonly THREE.Mesh[]; glass: readonly THREE.Mesh[]; bumpers: readonly THREE.Mesh[] } {
    return { body: this.body, bodyPaint: this.bodyMat, hood: this.hood, trunk: this.trunk, doors: [this.doorMeshL, this.doorMeshR], glass: this.glassPanes.map((g) => g.mesh), bumpers: this.bumperMeshes };
  }

  /** The rest skins of `lookMeshes`' painted shells in their own mesh frames, in the order body, hood, trunk, left and right door skin: what the drawn skin is dented from. */
  shellRests(): readonly Float32Array[] {
    return [this.deform.restSkin, this.hoodRest, this.trunkRest, this.doorLRest, this.doorRRest];
  }

  /** Painted shell `k`'s skin (`shellRests` order) before the drawn tyre hold, which each peer lays over its own drawn wheels; null where nothing holds it: the drawn skin is that. */
  unheldSkin(k: number): Float32Array | null {
    if (k === 0) return this.bodyTyres?.unheld ?? null;
    return k === 1 && !this.hoodOff() ? (this.hoodTyres?.unheld ?? null) : null;
  }

  /** Painted shell `k`'s `unheldSkin` replacement count, -1 where it has none (then its drawn skin's version stands for it). */
  unheldSerial(k: number): number {
    if (k === 0) return this.bodyTyres?.unheldSerial() ?? -1;
    return k === 1 && !this.hoodOff() ? (this.hoodTyres?.unheldSerial() ?? -1) : -1;
  }

  /** The meshes the crush skin writes (`updateSkin`): the body, the lids, the door skins, the light bar, the panes and the bumpers, whose covers ride the body's (`rideCover`). */
  skinGeometries(): THREE.BufferGeometry[] {
    const geometries = [this.body.geometry, this.hood.geometry, this.trunk.geometry, this.doorMeshL.geometry, this.doorMeshR.geometry];
    if (this.lightBar) geometries.push(this.lightBar.geometry);
    for (const pane of this.glassPanes) geometries.push(pane.mesh.geometry);
    for (const mesh of this.bumperMeshes) geometries.push(mesh.geometry);
    return geometries;
  }

  /** The car put in a state read off a car (`readNetState`), its skins written whatever the LoD says: a keyframe's restore, a carried damage. */
  writeNetState(deform: DeformNetState, parts: PartNetState): void {
    this.takeNetState(deform, parts, false);
    this.raiseSkin();
    if (this.deform.skinnedThisFrame) {
      this.skinPanels();
      this.smoothDrawnSkin();
    }
    this.followParts();
    this.fitInterior();
    this.finishSkin();
    if (this.hullHelper?.visible) this.updateHullHelper();
  }

  /**
   * Netplay client: take the host's deform and part state with no physics, breakage, launch or FX,
   * so the hulls, parts, lamps and glass match the host's. Set the pose first. `owe`: the skin waits for its turn
   * (`drawNetSkin`): written here without its tyre hold, it would drop onto the wheels and rise again.
   */
  takeNetState(deform: DeformNetState, parts: PartNetState, owe = true): void {
    this.raiseSkin();
    this.deform.writeNetState(deform, this.group, this.body.geometry, this.drawnRest("body"), owe);
    if (!owe || !this.deform.skinBaked) this.skinRewritten();
    this.restoreWear();
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i]!;
      const f = parts.flags[i]!;
      const loose = (f & 1) !== 0;
      p.hingeT = parts.hinge[i * 3]!;
      if (loose !== p.detached) {
        // The host tore it off: this client throws its own copy (debris is per player; the host's pose is not sent).
        if (loose) this.detachPart(p, 0);
        else {
          p.object.removeFromParent();
          if (p.region) this.closePanel(p);
          else if (p.name === "mirrorL") this.doorL.add(p.object);
          else if (p.name === "mirrorR") this.doorR.add(p.object);
          else this.bodyParent().add(p.object);
          if (p.bare) this.unbare(p);
          p.object.visible = true;
          p.detached = false;
        }
      }
      if (loose && (f & PART_GONE) !== 0) p.object.visible = false;
      p.folding = (f & 2) !== 0;
      if (p.swing) {
        p.swing.theta = parts.hinge[i * 3 + 1]!;
        p.swing.mirrorFold = parts.hinge[i * 3 + 2]!;
        p.swing.latched = (f & 4) !== 0;
        p.swing.omega = 0;
      } else {
        p.fatigue = parts.hinge[i * 3 + 1]!;
        p.hingeMax = 1 - parts.hinge[i * 3 + 2]!;
      }
    }
    // Mirrors pose on their door, which shares their swing: every swing is set before any pose.
    for (let i = 0; i < this.parts.length; i++) if (!this.parts[i]!.detached) this.posePart(this.parts[i]!);

    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i]!;
      const lw = this.looseWheels[i]!;
      const loose = ((parts.wheelLoose >> i) & 1) !== 0;
      if (loose !== lw.loose) {
        // Back under the class hub group (assignClass), as resetVisual puts it.
        if (loose) this.world.add(w);
        else {
          this.hubParent().add(w);
          // It lay in the world at any turn: left flat, its upright axle has no tyre top for the hold to read.
          w.rotation.set(0, 0, 0);
        }
        lw.loose = loose;
        lw.velocity.set(0, 0, 0);
        lw.angular.set(0, 0, 0);
      }
      if (!loose) continue;
      w.position.fromArray(parts.wheels, i * 7);
      w.quaternion.fromArray(parts.wheels, i * 7 + 3);
      w.visible = ((parts.wheelLoose >> (i + WHEEL_GONE)) & 1) === 0;
    }

    let relight = false;
    for (let i = 0; i < this.lamps.length; i++) if ((parts.lamps >> i) & 1 && !this.lamps[i]!.intact) relight = true;
    if (relight) this.resetLamps();
    for (let i = 0; i < this.lamps.length; i++) if (!((parts.lamps >> i) & 1) && this.lamps[i]!.intact) this.breakLamp(this.lamps[i]!);

    for (let i = 0; i < this.glassPanes.length; i++) {
      const g = this.glassPanes[i]!;
      const want = (parts.glass >> (i * 2)) & 3;
      const have = g.state === "intact" ? 0 : g.state === "cracked" ? 1 : 2;
      if (want === have) continue;
      if (want < have) this.resetGlass(g);
      if (want >= 1 && g.state === "intact") this.crackGlass(g, parts.glassAt[i]!);
      if (want === 2) {
        g.state = "shattered";
        g.mesh.visible = false;
      }
    }

    if (owe && this.deform.skinBaked && !this.hoodPart.detached && this.hoodPart.hingeT !== this.hoodRidgeAt) this.deform.skinOwed = true;
    this.scratches.load(parts.scrapes, parts.scrapeCount);
    this.hits.load(parts.dints, parts.dintCount);
    // A bumper the host tore off or bent open bares its crash bar, and no skin need be owed that would fit it (`drawNetSkin`).
    if (this.deform.massActive && this.cabin.barWaits()) this.fitInterior();
    this.finishSkin();
  }

  /** Netplay client, every frame: wheels spin and ride their hubs as `afterContacts` does on the host; the torn parts fly in the client's own world (the wheels' poses come on the wire). */
  netFrame(dt: number): void {
    this.nudgeWheels(dt, false);
    this.ride(dt);
    this.flutterParts(dt);
    // A shell bent or a cover laid took the sinking back.
    this.finishSkin();
    this.stepLooseParts(dt, this.slot, this.surfaces, false);
    // Every frame, as on the host: a car repaired, or whole but for an open door, has no skin to draw (`drawNetSkin`).
    this.settleCasters();
  }

  /** Netplay client, once a frame: the frames this car has waited to be drawn again (`drawNetSkin`), its skin owed or its wheels moved under the hold; 0 when it need not be, or the LoD says not now. */
  waitForSkin(): number {
    const due = !this.vaporized && !this.falling && (this.deform.skinOwed || (this.panelsFollow && this.rideMoved(false)));
    this.skinWait = due ? this.skinWait + 1 : 0;
    return this.deform.skinDeferred || this.holdDeferred ? 0 : this.skinWait;
  }

  /** Netplay client: the car's skin drawn as the host draws his (`updateSkin`: skin, hold, smooth, parts). Until its turn it keeps its last one, held as it was. */
  drawNetSkin(): void {
    this.skinWait = 0;
    const owed = this.deform.skinOwed;
    this.raiseSkin();
    if (owed) this.deform.flushSent(this.body.geometry);
    this.updateSkin(owed);
    this.rideMoved(true);
  }

  /**
   * Netplay client: this car's skin is owed and a camera has just come to see it: drawn now, not at its turn. `held`: whole, as at its turn;
   * else (more of them than a frame may hold) without its tyre hold, which its next turn lays.
   */
  enterNetView(held: boolean): void {
    this.deform.skinDeferred = false;
    if (held) {
      this.drawNetSkin();
      return;
    }
    this.raiseSkin();
    this.deform.flushSent(this.body.geometry);
    this.skinRewritten();
    this.fitInterior();
    if (this.panelsFollow) this.skinPanels();
    this.smoothDrawnSkin();
    this.seatLamps();
    if (!this.panelsFollow) return;
    this.poseOpenShells();
    this.followParts();
    this.finishSkin();
  }

  /** Whether the wheels or the body's ride stand off where the skin was last drawn over them (`drawnRide`) by more than its hold lets pass (`holdDrift`); `drawn`: it is drawn over them now. */
  private rideMoved(drawn: boolean): boolean {
    for (let i = 0; i < 4; i++) this.wheels[i]!.position.toArray(_ride, i * 3);
    const body = this.classBodyObject();
    _ride[RIDE - 3] = body === null ? 0 : body.position.y;
    _ride[RIDE - 2] = body === null ? 0 : body.rotation.x;
    _ride[RIDE - 1] = body === null ? 0 : body.rotation.z;
    const still = Math.max(RIDE_STILL, this.holdDrift);
    let moved = false;
    for (let k = 0; k < RIDE && !moved; k++) moved = !(Math.abs(_ride[k]! - this.drawnRide[k]!) <= still);
    if (drawn) this.drawnRide.set(_ride);
    return moved;
  }

  /** The torn parts and popped wheels are not drawn: a car shown with no world for them to fall in (the podium's) is missing them, rather than trailed by them hanging where they came off. `resetVisual` brings them back. */
  hideLoose(): void {
    for (const p of this.parts) if (p.detached) p.object.visible = false;
    for (let i = 0; i < this.wheels.length; i++) if (this.looseWheels[i]!.loose) this.wheels[i]!.visible = false;
  }

  /**
   * The body on its springs (`Suspension`) over this slice's ground pose: no input while flying or not upright
   * (tumbling, on the roof); a crashed car's body back on its stock ride.
   */
  private ride(dt: number): void {
    const cls = carClass(this);
    const upY = this.group.matrixWorld.elements[5]!;
    const air = this.airborne || upY < UPRIGHT_UP_Y;
    const lift = bodyLift(CLASSES[cls].lift, upY);
    let gone = 0;
    let unheld = 0;
    const cars = this.surfaces?.cars;
    for (let i = 0; i < 4; i++) {
      if (this.looseWheels[i]!.loose) gone |= 1 << i;
      if (cars !== undefined && onWreckTop(this, cars, i)) unheld |= 1 << i;
    }
    const wreck = this.deform.massActive;
    if (wreck) for (let i = 0; i < 4; i++) this.deform.hubTravel(HUBS[i]!, this.suspension.hubPlace, i * 2);
    this.suspension.step(this.group, this.wheels, cls, lift, !this.crashed || wreck, air, gone, unheld, this.wheelHit, dt, wreck, this.drive.slide, this.drive.spinSpeed);
  }

  /** The class body the ride moves (`null` for a car with no class), found once. */
  private classBodyObject(): THREE.Object3D | null {
    return (this.classBody ??= this.group.getObjectByName(CLASS_LIFT) ?? null);
  }

  /**
   * Where a part put back on goes: the class body it rode before it tore off (`assignClass`), or the group of a car with no class. Put
   * on the group, a monster's re-attached part stood 0.87 m under its body until something re-dressed the car.
   */
  private bodyParent(): THREE.Object3D {
    return this.classBodyObject() ?? this.group;
  }

  /**
   * Where a wheel put back on goes: the class's hub group, raised by its bigger tyres (`assignClass`), or the group of a car with no
   * class. Put on the group, a monster's re-attached wheel was drawn 26 cm under its hub, its tread in the ground.
   */
  private hubParent(): THREE.Object3D {
    return this.group.getObjectByName(CLASS_HUBS) ?? this.group;
  }

  /**
   * Into `out` from index `n` on: the objects the ride writes every slice while they are on the car, its class body (heave, pitch and
   * roll from the load transfer, `Suspension.pose`) and the four wheels still on it (`seatWheels`). Returns the count past the last.
   */
  rideObjects(out: THREE.Object3D[], n: number): number {
    const body = this.classBodyObject();
    if (body) out[n++] = body;
    for (let i = 0; i < this.wheels.length; i++) if (!this.looseWheels[i]!.loose) out[n++] = this.wheels[i]!;
    return n;
  }

  /**
   * `world` in the rest frame (`ensureRestFrame`'s: the group's, the class lift taken off), less the crush of the body mass nearest it, into `out`:
   * where on the undented car that point of the dented one sits. The lift is the pose's (`cageLift`), never the drawn body's ride, which no keyframe carries.
   */
  restPointOf(world: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    out.copy(world).sub(this.group.position).applyQuaternion(_restTurn.copy(this.group.quaternion).invert());
    out.y -= cageLift(this);
    const masses = this.deform.masses;
    let nearest = -1;
    let best = Infinity;
    for (let i = 0; i < masses.length; i++) {
      const m = masses[i]!;
      const d = m.local.distanceToSquared(out);
      if (m.hub || d >= best) continue;
      best = d;
      nearest = i;
    }
    if (nearest < 0) return out;
    const m = masses[nearest]!;
    return out.set(out.x - m.local.x + m.rest.x, out.y - m.local.y + m.rest.y, out.z - m.local.z + m.rest.z);
  }

  /** The material at rest point `rest` (`restPointOf`): an attached bumper's inside its rest box, a tyre's on a wheel still on, else the body's paint. */
  surfaceAt(rest: THREE.Vector3): MaterialId {
    for (let i = 0; i < 2; i++) if (!this.bumperParts[i]!.detached && this.bumperBoxes[i]!.containsPoint(rest)) return this.bumperMaterials[i]!;
    const scale = this.wheels[0]!.scale.x;
    const r = this.frame.rig.tyre.r * scale;
    const rise = hubRise(this.frame.rig.tyre.r, scale);
    const halfW = this.frame.rig.tyre.halfW * scale;
    const liftY = cageLift(this);
    for (let i = 0; i < 4; i++) {
      if (this.looseWheels[i]!.loose) continue;
      const hub = this.frame.wheels[i]!;
      const dy = rest.y - hub[1] - rise + liftY;
      const dz = rest.z - hub[2];
      if (dy * dy + dz * dz < r * r && Math.abs(rest.x) > Math.abs(hub[0]) - halfW) return MAT.TYRE;
    }
    return MAT.CAR_PAINT;
  }

  /** Something small has struck its paint at rest point `rest`: the dent or the hole `dint` it leaves, and the recorder hears of it. Authority only: it rides the net's part state. */
  dint(rest: THREE.Vector3Like, dint: Dint): void {
    if (this.poked !== null) {
      const [a, b, c] = dintPoke(rest.x, rest.y, rest.z, dint);
      this.poked(this, POKE.dint, a, b, c);
    }
    this.hits.strike(rest.x, rest.y, rest.z, dint);
  }

  /** How hard this car cuts paint where it touches at world `point` (`SCRATCH_CUT` of its surface there): a chrome bumper 1, a tyre 0. */
  cutAt(point: THREE.Vector3): number {
    return SCRATCH_CUT.get(this.surfaceAt(this.restPointOf(point, _scrapeRest))) ?? 0;
  }

  /**
   * A striker slides on this car at world `point`, pressing along `inward` (unit) at `strength` m/s over a patch `half` m
   * long either side, moving `slide` (m/s, world) against it, with cut `cut`: a scratch on its paint where that surface takes one, its
   * lines over the world heights `band` (low, high) the two bodies share there; none, the point's height alone.
   */
  scrape(point: THREE.Vector3, inward: THREE.Vector3, slide: THREE.Vector3, half: number, strength: number, cut: number, band?: THREE.Vector2): void {
    if (cut <= 0 || slide.lengthSq() < SCRATCH_MIN_SLIP * SCRATCH_MIN_SLIP) return;
    const rest = this.restPointOf(point, _scrapeRest);
    if (!TAKES_SCRATCH.has(this.surfaceAt(rest))) return;
    _restTurn.copy(this.group.quaternion).invert();
    const n = _scrapeNormal.copy(inward).negate().applyQuaternion(_restTurn);
    const t = _scrapeSlide.copy(slide).applyQuaternion(_restTurn);
    const along = hypot2(t.x, t.z);
    if (along === 0) return;
    // The band rides the point's rest height: the heights are the world's, the same offsets from it on the undented car.
    _scrapeBand.set(band === undefined ? rest.y : rest.y + band.x - point.y, band === undefined ? rest.y : rest.y + band.y - point.y);
    this.scratches.scrape(rest, n, t.set(t.x / along, 0, t.z / along), _scrapeBand, half, strength, cut);
  }

}

/**
 * Start the fake fall: the soft body stops (`massActive` off; its state is left as it is) and the car flies on as the rigid step
 * flies every body, off the world's ground, with the `angular` it has and the `velocity` it has at its own centre (`centreY`; a wreck's body
 * turned about its masses' centroid, so the spin carries the difference). `keepMotion`: a replay or netplay client has set the pose,
 * `velocity` and `angular` already.
 */
export function beginFakeFall(car: DeformableCar, keepMotion = false): void {
  if (car.deform.massActive && !keepMotion) {
    car.group.updateMatrixWorld(false);
    _p.copy(wreckCentre(car)).applyMatrix4(car.group.matrixWorld);
    _c.set(0, centreY(car), 0).applyQuaternion(car.group.quaternion).add(car.group.position);
    car.velocity.add(_v.crossVectors(car.angular, _c.sub(_p)));
  }
  car.deform.massActive = false;
  car.falling = true;
}

/**
 * A massless crashed car's slide after the hit (`CrashEngine.tickInner`): tyre-style friction on the group. A wreck on its masses
 * slides on the friction of its tyre rows and belly (`stepFree`). A driven car does not slide: its tyres are applyDrive's.
 */
export function bleedAfterSlide(car: DeformableCar, dt: number): void {
  if (!car.crashed || car.deform.massActive || ((car.drive.throttle !== 0 || car.drive.neutral) && car.deform.drivetrainAlive)) return;
  const q = car.deform.quietTime();
  const p = car.group.position;
  // × the course surface's friction where the wreck slides (1 on the flat sandbox ground).
  const mu = (q < 0.15 ? CRASH.muScuff : CRASH.muSlide * (1 + Math.min(1.4, q))) * activeGround().frictionAt(p.x, p.z, p.y);
  applyGroundFriction(car.velocity, dt, mu, true);
}
