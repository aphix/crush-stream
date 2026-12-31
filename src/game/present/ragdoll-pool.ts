import * as THREE from "three";
import type { Collider, World } from "@dimforge/rapier3d-simd";
import type { DeformableCar } from "../vehicle/car.ts";
import { activeGround, type Ground } from "../world/ground.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import type { SceneryArm } from "../world/constants.ts";
import type { Track } from "../world/track.ts";
import type { Placed } from "../world/placements.ts";
import { disable, loadRapier, type Rapier } from "../kernel/rapier.ts";
import { FADE_SECONDS, type FadeDoors } from "./fade-doors.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";
import { CHEST, RoomPeople } from "./room-people.ts";
import { EYES_KEPT } from "./dummy-eyes.ts";
import { isUnderAge } from "./dummy-person.ts";
import { dummyGeometry } from "./dummy-skin.ts";
import { type DriverLook, driverLook, ownLook, statureOf } from "./driver-look.ts";
import type { PersonPick } from "../match/look-data.ts";
import type { SprayBitmap } from "./spray.ts";
import { Purses } from "./ragdoll-purse.ts";
import type { DrawnFloor } from "./civilian-pose.ts";
import { askStreet, LIFTED, POINT } from "./street-lift.ts";
import { TORSO_HEIGHT } from "./walker-floor.ts";
import { HOVER } from "./walker-rocker.ts";
import { type PropDraw, PropBodies } from "./ragdoll-props.ts";
import { BoxPile } from "./ragdoll-boxes.ts";
import { CarProxies, PROP_BAND_HIGH, PROP_BAND_LOW } from "./ragdoll-cars.ts";
import { packBoxes, type PartHeard, type PartHit } from "./ragdoll-wire.ts";
import { LooseProxies } from "./ragdoll-loose.ts";
import { BASE_SLOTS, dollGroups, FIXED_GROUPS, knockedGroups, propGroups, SLOTS, STEP, thrownGroups } from "./ragdoll-config.ts";
import { RagdollDebug } from "./ragdoll-debug.ts";
import { RagdollRemote, type PostTraffic } from "./ragdoll-remote.ts";
import { Ropes } from "./ragdoll-ropes.ts";
import { ROPE_FLOATS } from "./ragdoll-wire.ts";
import { RideAlong } from "./ragdoll-ride.ts";
import { AIR_ANGULAR, AIR_LINEAR, ARM, MASS, blendPose, type Doll, headToEyes, JOINTS, limp, PARTS, partDensity, PERSON, readPose, resize, SHOULDER_Y } from "./ragdoll-body.ts";
import { RIGS } from "./ragdoll-rigs.ts";
import { brace, joinUp, loosen } from "./ragdoll-joints.ts";
import { Fall } from "./ragdoll-fall.ts";
import { Walker } from "./ragdoll-walker.ts";
import { limber } from "./walker-motors.ts";
import { Untangle } from "./ragdoll-untangle.ts";
import { boxesOf, groundColliders, GroundHold, GroundTiles, type Pole } from "./ragdoll-ground.ts";
import { boxColliders, courseSolids, removeColliders, type Solid } from "./ragdoll-solids.ts";
import type { FloorBox } from "./walker-floor.ts";
import { NO_STAIRS, type StairField } from "../world/stairs.ts";
import { hypot2, hypot3 } from "../kernel/physics-core.js";
import { GRAVITY, MAX_TETHERS } from "../kernel/constants.ts";

const _q = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _qx = new THREE.Quaternion();
const _arm = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
const _p = new THREE.Vector3();
const _half = new THREE.Vector3();
const _s = new THREE.Vector3();
const _r = new THREE.Vector3();
const _v = { x: 0, y: 0, z: 0 };
const Y = new THREE.Vector3(0, 1, 0);
const _w = new THREE.Vector3();
const _qs = new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0);
const _near = new THREE.Vector3();

/** A seated driver's upper arms point this far (rad) from hanging, forward and a little low (hands at the wheel's bottom), and his elbows are bent this much: his forearms up from them. */
const ARM_SEATED = 1.2;
const ELBOW_SEATED = 0.8;

/** How far (rad, about his lateral axis, growing toward the nose) each part turns from standing when a driver leaves still seated: arms forward at the wheel, thighs forward as far as the hips allow (30 of their 35 degrees), shins and feet folded back under them (the knee's 90 of its 120 degrees). */
const SEATED_TURN = [0, 0, -ARM_SEATED, -ARM_SEATED - ELBOW_SEATED, -ARM_SEATED, -ARM_SEATED - ELBOW_SEATED, -0.5236, 1.0472, -0.5236, 1.0472, 1.0472, 1.0472] as const;

/** Part `k`'s centre from the torso's (torso frame, m) with each joint on its way down turned by `SEATED_TURN`: the chain of joints from the torso to `k`, each segment turned by the part it carries. */
function seatedOffset(k: number, out: THREE.Vector3): THREE.Vector3 {
  if (k === 0) return out.set(0, 0, 0);
  const chain: number[] = [];
  for (let part = k; part !== 0; ) {
    const j = JOINTS.findIndex((joint) => joint[1] === part);
    chain.unshift(j);
    part = JOINTS[j]![0];
  }
  const t0 = PARTS[0]!.c;
  out.set(JOINTS[chain[0]!]![2] - t0[0], JOINTS[chain[0]!]![3] - t0[1], JOINTS[chain[0]!]![4] - t0[2]);
  for (let i = 0; i < chain.length; i++) {
    const here = JOINTS[chain[i]!]!;
    const next = chain[i + 1];
    const to = next === undefined ? PARTS[k]!.c : [JOINTS[next]![2], JOINTS[next]![3], JOINTS[next]![4]];
    _s.set(to[0]! - here[2], to[1]! - here[3], to[2]! - here[4]).applyQuaternion(_qs.setFromAxisAngle(X, SEATED_TURN[here[1]]!));
    out.add(_s);
  }
  return out;
}

/** His centre of mass from the torso's (torso frame, m) as he leaves seated. */
export function seatedCom(out: THREE.Vector3): THREE.Vector3 {
  out.set(0, 0, 0);
  let mass = 0;
  for (let k = 0; k < PARTS.length; k++) {
    out.addScaledVector(seatedOffset(k, _near), MASS[k]!);
    mass += MASS[k]!;
  }
  return out.divideScalar(mass);
}

/** Seconds a dummy lies about before it goes. */
export const LIFE = 10;
/** Seconds after the throw the dummy ignores his own car (`thrownGroups`): he starts inside its cabin, over its lower box. */
export const GRACE = 0.35;
/** Dummy friction against anything (the lower of the pair counts): low, so it slides a good way (owner, 2026-10-02). */
const SLIDE = 0.12;
/** The pool slot the player's walker takes: the last of the base pool, so a throw that takes the oldest slot finds him driven and passes him by, and the draw ends after his slot when he is the only one out. */
export const WALKER_SLOT = BASE_SLOTS - 1;
/** The pool's drawn dummies: the one `DummyMesh` whose instance is a pool slot (the crowd, the guards and the seated drivers draw theirs on others). */
export const RAGDOLLS_MESH_NAME = "ragdolls";
/** Rapier's solver iterations (default 4); no CCD on the parts (it tears the joints: 11–28 cm apart vs 0.9 cm at 8 iterations of 1/120). At 1/960 four hold a joint to 0.1 cm; two kicked one to 125 rad/s. */
export const ITERATIONS = 4;
/** Rapier's internal solver passes per iteration (default 1): at the first touch of a 29 m/s throw one pass rose energy 75–325 J in a frame at 1/120 and 26–30 J (1 of 5 runs) at 1/480 and 1/960; two at most 0.6 J over 60 runs (60/144/240 Hz). */
export const INTERNAL_PASSES = 2;
/** A throw, placed: car (-1: none, `place`; else the one he ignores for `GRACE` s), torso point and orientation, linear and angular velocity (world), sim seconds waiting, a police driver, whether the ride-along may frame him, whether his purse flies too (unset: when his look is a woman's), arms hanging (a figure thrown standing) instead of raised, a look of his own (unset: his car's driver's), and whether his limbs leave loose (`limp`: a driver thrown out of a car). */
export type Throw = { car: number; p: THREE.Vector3; q: THREE.Quaternion; v: THREE.Vector3; w: THREE.Vector3; age: number; cop: boolean; rides: boolean; purse?: boolean; armsDown?: boolean; look?: DriverLook; loose?: boolean; seated?: boolean; /** He keeps his slot when others are thrown (`Doll.kept`). */ kept?: boolean; life?: number; /** Whose body he has (`SPECIES`), said with `size`. */ species?: number; /** How big he is to a grown-up, said by who sent him to the worker (unset: his look's `statureOf`). */ size?: number };

/** What a dummy sent to the worker looks like, applied (`mesh.dress`, `spray`, `Purses.paint`) once the worker says which slot he took. */
type Dressing = { cop: boolean; look: DriverLook; spray: SprayBitmap | null; purse: boolean; car: number; seed: number; kept: boolean };

/** `world.step()` timings kept (the newest): a 30 s window steps the world at most a few thousand times. */
export const STEP_LOG = 8192;

/** The cosmetic world's cost so far: `world.step()` calls, the ring of their wall ms (the call `n` is at `log[n % log.length]`), the world's size. */
export interface RagdollStats {
  steps: number;
  log: Float64Array;
  colliders: number;
  bodies: number;
}

/** Two colliders stand on one spot within this (m, plan): a float32 of the course's coordinates. */
const SAME_SPOT = 1e-3;
/** Off its course the ground carries nothing but itself. */
const NO_SOLIDS: readonly Solid[] = [];

/** How willingly a throw takes a dummy's slot: 0 a free one, 1 one a rope holds or a replay looks through (`kept`), 2 one a walker's motors hold up (`driven`). */
function evictRank(d: Doll): number {
  return d.driven ? 2 : d.ropes > 0 || d.kept ? 1 : 0;
}

/** The dummies' pool layer: Rapier world, the doll, prop, box and proxy state, and what spawns, places and removes a dummy. The stepper, thrower and `RagdollSystem` build on it. */
export abstract class RagdollPool {
  /** The sandbox's lamp posts: the standing ones are fixed colliders in the run's statics (set by the engine). */
  poles: readonly Pole[] = [];
  /**
   * The solids a throw collides with while `ground` is the active one: a race course's walls and solids (`setCourse`), or a
   * scene's own (`setSolids`, no track).
   */
  protected course: { ground: Ground; track: Track | null; placed: readonly Placed[]; arm: SceneryArm } | null = null;
  /** The course's `courseSolids` (`listSolids`), or the scene's own. */
  protected solids: readonly Solid[] | null = null;
  protected readonly mesh: DummyMesh;
  /** Per slot, seconds its dead dummy is still drawn for, fading (`despawn`). */
  protected readonly leaving = new Float32Array(SLOTS);
  /** The HUD's Rig and Particles views of the dummies (`set`). */
  readonly debug: RagdollDebug;
  protected readonly onThrow: (car: number) => void;
  /** The look seed (`driverLook`) the engine sets each frame: a driver keeps his tee and hair through a race. */
  lookSeed = 0;
  /** A player's own driver for car `car` (the engine's looks: this browser's, or a netplay peer's), null for a drawn one. */
  lookOf: (car: number) => { person: PersonPick; personSpray: SprayBitmap } | null = () => null;
  /** Each car's driver look as `carDriverLook` last built it, with what it was built from. */
  protected readonly carLooks = new Map<number, { seed: number; person: PersonPick | null; look: DriverLook }>();
  /** The look of the resident of the open world at the wheel of car `car`, null for a driver who is nobody's; none set outside it. */
  cityLook: ((car: number) => DriverLook | null) | null = null;
  /** The look of the player who is actor `actor` (this browser's, or a netplay peer's), null for none: how a seated player is dressed (`riderLook`). */
  actorLookOf: (actor: number) => { person: PersonPick; personSpray: SprayBitmap } | null = () => null;
  protected readonly riderLooks = new Map<number, { seed: number; person: PersonPick | null; look: DriverLook }>();
  protected purses: Purses | null = null;
  /** The course's terrain and solids in the world, under and round every dummy and knocked prop out (`holdGround`). */
  protected readonly tiles = new GroundTiles();
  /** The course's or the scene's knockable props: standing fixed on their spots, knocked ones tumbling (`knockProp`); a car's front meets one over its lower box's height. */
  protected readonly props = new PropBodies(knockedGroups, FIXED_GROUPS, GRACE, PROP_BAND_LOW, PROP_BAND_HIGH, this.tiles, (hold, x, z) => this.holdGround(hold, x, z));
  /** The range minigames' cardboard boxes (`setBoxes`): dynamic cuboids in this world, asleep until hit. */
  protected readonly boxes = new BoxPile();
  /** Parts stuck inside another collider, eased out (`Untangle`). */
  protected readonly untangle = new Untangle();
  /** Seconds a thrown dummy lies about (`LIFE`; for ever between `holdThrown` and `releaseThrown`). */
  protected thrownLife = LIFE;
  protected readonly onExit: (at: THREE.Vector3, frame: THREE.Quaternion, inherit: THREE.Vector3) => void;
  protected R: Rapier | null = null;
  protected world: World | null = null;
  /** `world.step()` calls so far and the wall ms of the latest `STEP_LOG` of them (`stats`): what the bench reads, nothing else does. In the worker's world they are the worker's, as it reports them. */
  protected steps = 0;
  protected readonly stepMs = new Float64Array(STEP_LOG);
  protected readonly remoteSize = { colliders: 0, bodies: 0 };
  /** The Rapier world's cost so far (`RagdollStats`): steps run, their ms ring, and how many colliders and bodies the world holds. */
  get stats(): RagdollStats {
    if (this.mode === "remote") return { steps: this.steps, log: this.stepMs, ...this.remoteSize };
    return { steps: this.steps, log: this.stepMs, colliders: this.world?.colliders.len() ?? 0, bodies: this.world?.bodies.len() ?? 0 };
  }

  /** Where this run's dummies are simulated: the worker (`remote`), this thread (`inline`) or not yet chosen (`none`): the bench card says whether the page's worker was in use. */
  get placement(): "remote" | "inline" | "none" {
    return this.mode ?? "none";
  }

  /** The slots built so far (`BASE_SLOTS` at load, then one more whenever every one is live and the capacity allows). */
  protected readonly dolls: Doll[] = [];
  /** How many dummies each slot has held: the count a table of dummies records, so a slot a later spawn took is told from the one it knew. */
  protected readonly spawns = new Uint32Array(SLOTS);
  /** The most dummies out at once (`setCapacity`). */
  protected capacity = BASE_SLOTS;
  protected live = 0;
  /** Throws judged before Rapier was in (`PENDING_MAX`). */
  protected readonly pending: Throw[] = [];
  protected readonly next: Throw = { car: 0, p: new THREE.Vector3(), q: new THREE.Quaternion(), v: new THREE.Vector3(), w: new THREE.Vector3(), age: 0, cop: false, rides: true };
  /** Per car, the throw of the driver thrown out of it this run (`launch`) until his passenger is thrown with him (`throwPassenger`): later throws of other cars' drivers do not take it. */
  protected readonly driverThrows: (Throw | undefined)[] = [];
  /** The figure being thrown (`throwFigure`): its own record, not the driver's (`next`). */
  protected readonly figure: Throw = { car: 0, p: new THREE.Vector3(), q: new THREE.Quaternion(), v: new THREE.Vector3(), w: new THREE.Vector3(), age: 0, cop: false, rides: false, purse: false, armsDown: true };
  /** Fixed colliders every dummy shares off a course (pad or disc with its ramps, corkscrew, poles), built at the run's first throw: Rapier's step allocates per collider (0.31 KB, RapierEval). */
  protected readonly statics: Collider[] = [];
  /** The boxes a building streams in (`setFixedBoxes`), kept across runs and replaced whole each call, and their fixed colliders in this world. */
  protected boxList: readonly FloorBox[] = [];
  private readonly boxBuilt: Collider[] = [];
  /** The course's or scene's flights of stairs (`setCourse`, `setSolids`): every walker's floor reads them. */
  protected flights: StairField = NO_STAIRS;
  /** A scene's ground and every solid of it (`setSolids`), built once for every dummy there: a scene's solids stand where they do whoever is thrown, and a patch of the same floor per dummy made 32 dummies cost twice what the first one did. Empty until a dummy is out. */
  private scenePatch: Collider[] = [];
  protected disposed = false;
  /** Rapier's load, started once: a second `preload` while it runs (the engine's, a test's) is the same one. */
  protected loading: Promise<void> | null = null;
  /** The world's worker (null: none, or it failed). */
  protected remote: RagdollRemote | null = null;
  /** What this system has posted to its worker (messages, array bytes): the bench reads the difference over its window. */
  readonly traffic: PostTraffic = { messages: 0, bytes: 0 };
  /** Where this run's dummies are, chosen at its first throw or knock (`pick`): this thread's world or the worker's. Null: not yet. */
  protected mode: "inline" | "remote" | null = null;
  /** How high the city's street is drawn over the ground the bodies lie on, null where it is drawn as it is; set by the engine. */
  drawnFloor: DrawnFloor | null = null;
  /** The light of the city's rooms on those of the pool in them; the engine gives it the rooms and begins its frames. */
  readonly people = new RoomPeople(SLOTS);
  /** The course's props as drawn (`setCourse`): where the worker's world has them, `adopt` places them. */
  protected tumble: PropDraw | null = null;
  /** How each throw sent to the worker is dressed, until the worker says which slot it took (`adopt`). */
  protected readonly dressing = new Map<number, Dressing>();
  /** This system is the world's worker's (`host`): it draws nothing and reports the cars it `wanted` cages of. */
  protected hosted = false;
  /** Per car, nonzero when a dummy, purse thing or knocked prop may reach it within `FIT_AHEAD` frames (set by `stepWorld`; hosted, the cars the main thread sends cages of), `WANT_PARTS` when a knocked prop or awake carton may: the cars whose parts that stand out are recorded (`recordLoose`). */
  readonly wanted = new Uint8Array(MAX_CARS);
  /** Busy frames stepped this run (the world's worker is told its frame's number, `RagdollRemote`'s count): a strike is applied to the cars `LAG` frames after its frame. */
  frameNo = 0;
  /** Panes and parts struck here and not yet applied to the cars (`applyStruck`), with the frame struck in. */
  protected readonly struck: (PartHit & { frame: number })[] = [];
  /** Told of each hit applied to a car (the race recorder's `partHit`); null: nobody. */
  onPartHit: PartHeard | null = null;
  protected cars: readonly DeformableCar[] = [];
  protected authority = true;
  /** Neither a race nor a derby: only here does `onThrow` fire. */
  protected sandbox = true;
  /** Sim seconds the world has not stepped yet (under a step after each frame), and how far into the next step the draw is; the step of the frame that last stepped (`STEP` with a dummy out, else `PROP_STEP`). */
  protected acc = 0;
  protected step = STEP;
  /** Steps since the first dummy out: every `WATCH_EVERY`th one the skin, spin limit and purses are watched. */
  protected tick = 0;
  protected alpha = 0;
  /** The last frame stepped nothing (`dormant`), so the proxies are where the cars were when it began. */
  protected slept = false;
  /** Each part's velocity at the end of the last step, and a flag (0 none, 1 hit last step, 3 just spawned), 4 numbers per part per slot: `hits`. */
  protected readonly vel = new Float32Array(SLOTS * PARTS.length * 4);
  protected lastSlot = 0;
  /** The cars' proxies in the dummies' world. */
  protected readonly proxies = new CarProxies(this.dolls, this.untangle.held);
  /** A walker struck hard enough (`knocksDown`) by a loose part or a knocked prop goes limp: the walker of pool slot `slot` (`cold`: struck on the head). */
  protected readonly goLimp = (slot: number, cold = false): void => this.walkers[slot]!.struck(cold);
  /** The sim's loose car parts and wheels in the dummies' world: slow ones block them, fast ones strike them (`goLimp`). Near a knocked prop or carton, they and the parts that stand out of a car's body meet it. */
  protected readonly loose = new LooseProxies(this.goLimp, this.proxies.strikes, (x, y, z, r) => this.props.touches(_near.set(x, y, z), r, 0, 0) || this.boxes.touches(_near, r));
  /** The tether's cables that end in this world (`Ropes`), and where they stood after the last frame (`command`: how many rope commands this world has heard). */
  protected readonly ropes = new Ropes(this.dolls, this.props, this.boxes);
  readonly ropeReport = { command: 0, floats: new Float32Array(MAX_TETHERS * ROPE_FLOATS) };
  /** The ride-along camera over the dummies (`follow`, `frameCamera`). */
  protected readonly ride = new RideAlong();
  /** One walker per slot: a dummy of the pool (`startWalker`) held up and walked by motors, in this world with the cars and the ground. The player on foot is the one in `WALKER_SLOT`. The base slots' exist from construction; a slot built later (`buildDoll`) brings its own. */
  private readonly walkerList: Walker[] = Array.from({ length: BASE_SLOTS }, (_, slot) => new Walker(slot === WALKER_SLOT));
  readonly walkers: readonly Walker[] = this.walkerList;

  /**
   * `onThrow(car)`: a sandbox driver just left car `car` (the engine decides whether the camera follows).
   * `onExit(at, frame, inherit)`: any driver is being thrown; his way out is centred on `at`, `frame`'s z out of the
   * pane, and his car moves at `inherit` (the engine covers it with a burst).
   */
  constructor(scene: THREE.Scene, onThrow: (car: number) => void, onExit: (at: THREE.Vector3, frame: THREE.Quaternion, inherit: THREE.Vector3) => void) {
    this.onThrow = onThrow;
    this.onExit = onExit;
    this.mesh = new DummyMesh(SLOTS, true, dummyGeometry(), BASE_SLOTS);
    this.debug = new RagdollDebug(scene, PARTS, JOINTS, SLOTS);
    this.mesh.name = RAGDOLLS_MESH_NAME;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    // Shown only while a dummy is out; the boot warm-up draws hidden meshes too, so its programs link there.
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** A new run: the system implements it; the thrower's `fallBack` calls it. */
  abstract reset(): void;

  /** The world's worker failed: the thrower implements it; `load` hands it to the worker. */
  protected abstract fallBack(err: Error): void;

  protected async load(): Promise<void> {
    if (!this.hosted) this.remote ??= RagdollRemote.open((err) => this.fallBack(err), this.traffic);
    // The page's first scene is set before its worker is up: without its course a driver thrown there flies through the walls.
    const { course } = this;
    if (course?.track) this.remote?.setCourse(course.track.json, course.arm);
    if (this.boxList.length > 0) this.remote?.setBoxes(packBoxes(this.boxList));
    for (const index of this.tiles.absent) this.remote?.standProp(index, false);
    const R = await loadRapier();
    if (this.disposed) return;
    this.R = R;
    const world = new R.World({ x: 0, y: -GRAVITY, z: 0 });
    this.world = world;
    world.timestep = STEP;
    world.numSolverIterations = ITERATIONS;
    world.integrationParameters.numInternalPgsIterations = INTERNAL_PASSES;
    this.untangle.load(R);
    this.tiles.load(R, world);
    this.proxies.load(R, world);
    this.loose.load(R, world);
    for (let s = 0; s < BASE_SLOTS; s++) this.buildDoll();
    // A child of the dummies' mesh, so the scene root keeps its one `ragdolls` child and the props draw only while a dummy is out.
    this.mesh.add((this.purses = this.proxies.purses = new Purses(R, world, SLOTS, this.dolls.length, propGroups, GRACE, this.tiles, (hold, x, z) => this.holdGround(hold, x, z))).mesh);
    this.props.load(R, world);
    this.boxes.load(R, world);
    this.ropes.load(R, world);
    // One step with a dummy out, far below the world: links the step path before a crash needs it.
    const d = this.dolls[0]!;
    for (const b of d.bodies) b.setEnabled(true);
    world.step();
    for (const b of d.bodies) disable(b);
    this.buildFixedBoxes();
  }

  /** Walker `walker` reads the boxes streamed in, the flights of the course, and the loose parts lying still. */
  protected equipFloor(walker: Walker): void {
    walker.floor.boxes = this.boxList;
    walker.floor.stairs = this.flights;
    walker.floor.parts = this.loose;
  }

  /** The streamed boxes (`boxList`) as fixed colliders in this world, those of the list before out of it; none while Rapier is still loading (`load` builds them). */
  protected buildFixedBoxes(): void {
    if (!this.world || !this.R) return;
    removeColliders(this.world, this.boxBuilt);
    this.boxBuilt.push(...boxColliders(this.R, this.world, this.boxList));
    // A dummy asleep on a box that is gone would hang there: the world only reads the removal in a step, and it does not step while every dummy sleeps.
    for (const d of this.dolls) if (d.live) for (const b of d.bodies) b.wakeUp();
  }

  /** Builds the next slot at the end of the pool: ten parts and their joints parked disabled far below the world, its walker and its purse set. A slot past `BASE_SLOTS` wears no spray (`DummyMesh`'s atlas holds the first four). */
  private buildDoll(): void {
    const R = this.R!;
    const world = this.world!;
    const s = this.dolls.length;
    const bodies = PARTS.map((p, k) => {
      const body = world.createRigidBody(
        R.RigidBodyDesc.dynamic().setTranslation(p.c[0], p.c[1] - 200, p.c[2]).setLinearDamping(AIR_LINEAR).setAngularDamping(AIR_ANGULAR).setEnabled(false),
      );
      world.createCollider(
        R.ColliderDesc.cuboid(p.h[0], p.h[1], p.h[2])
          .setDensity(partDensity(k))
          .setFriction(SLIDE)
          .setFrictionCombineRule(R.CoefficientCombineRule.Min)
          .setRestitution(0)
          .setRestitutionCombineRule(R.CoefficientCombineRule.Min)
          .setCollisionGroups(dollGroups(s)),
        body,
      );
      return body;
    });
    const joints = joinUp(R, world, bodies, 1);
    this.dolls.push({ size: 1, rig: PERSON, bodies, joints, loose: false, braced: false, fall: new Fall(), live: false, age: 0, life: LIFE, still: 0, under: new GroundHold(), car: -1, rides: false, prev: new Float32Array(PARTS.length * 7), cur: new Float32Array(PARTS.length * 7), ground: false, settled: false, calm: 0, speed: 0, vel: new Float32Array(3), driven: false, ropes: 0, kept: false, apart: -1, early: false, stepped: false });
    if (this.walkerList.length <= s) this.walkerList.push(new Walker());
    this.equipFloor(this.walkerList[s]!);
    this.purses?.build();
  }

  /** Part `k` of `d` as drawn: `alpha` of the way from its pose one step before the last to the last. */
  protected blend(d: Doll, k: number, p: THREE.Vector3, q: THREE.Quaternion): void {
    blendPose(d.prev, d.cur, 7 * k, this.alpha, p, q);
  }

  protected capture(d: Doll, into: Float32Array): void {
    for (let k = 0; k < PARTS.length; k++) readPose(d.bodies[k]!, into, 7 * k);
  }

  /** How throw `t` is dressed: `dressed`, else the look of his own (`t.look`), else his car's driver's (`carDriverLook`) with a player's own spray. */
  protected dressingOf(t: Throw, dressed: DriverLook | null): { look: DriverLook; spray: SprayBitmap | null } {
    const given = dressed ?? t.look ?? null;
    if (given) return { look: given, spray: null };
    return { look: this.carDriverLook(t.car), spray: this.lookOf(t.car)?.personSpray ?? null };
  }

  /** Whether the person in car `car` wears the police uniform: a patrol car's own driver does, a player who took the car does not. */
  uniformOn(car: number, cop: boolean): boolean {
    return cop && this.lookOf(car) === null;
  }

  /** Car `car`'s driver as he sits in it and is thrown from it: a player's own look when his car is a player's (`ownLook`, the same in every scene and seed), else the seed's drawn one. Kept per car while its seed and pick stand (picks are replaced, never mutated): the seated drivers ask every frame. */
  carDriverLook(car: number): DriverLook {
    const resident = this.cityLook?.(car) ?? null;
    if (resident !== null) return resident;
    const person = this.lookOf(car)?.person ?? null;
    const kept = this.carLooks.get(car);
    if (kept && kept.seed === this.lookSeed && kept.person === person) return kept.look;
    const look = person ? ownLook(person) : driverLook(this.lookSeed, car);
    this.carLooks.set(car, { seed: this.lookSeed, person, look });
    return look;
  }

  /** Player `actor` as he sits in any seat of a car: his own look (`ownLook`, from `actorLookOf`), else the seed's drawn one for his number. Kept while its seed and pick stand. */
  riderLook(actor: number): DriverLook {
    const person = this.actorLookOf(actor)?.person ?? null;
    const kept = this.riderLooks.get(actor);
    if (kept && kept.seed === this.lookSeed && kept.person === person) return kept.look;
    const look = person ? ownLook(person) : driverLook(this.lookSeed, actor);
    this.riderLooks.set(actor, { seed: this.lookSeed, person, look });
    return look;
  }

  /**
   * A dummy of the scene's own, with no car (the Lab's, the showcase's): torso at `p` turned `q` (standing upright at identity, arms up),
   * moving at `v` and spinning at `w` (world), lying about `life` sim s, in slot `slot` (-1: a free one, else the oldest). With a `dress`
   * he is a figure thrown standing, as `throwFigure` throws one: arms hanging, in that dress.
   * Nobody is thrown: no exit, no throw hook, no ride-along. Returns his slot; -1 while Rapier is still loading.
   */
  place(p: THREE.Vector3, q: THREE.Quaternion, v: THREE.Vector3, w: THREE.Vector3, life: number, slot: number, dress?: { cop: boolean; look: DriverLook }): number {
    if (!this.world) return -1;
    const t = dress ? this.figure : this.next;
    t.p.copy(p);
    t.q.copy(q);
    t.v.copy(v);
    t.w.copy(w);
    t.car = -1;
    t.age = 0;
    t.cop = dress?.cop ?? false;
    t.look = dress?.look;
    t.rides = false;
    t.loose = false;
    t.seated = false;
    return this.spawn(t, slot, life);
  }

  /** Where the driver a crash threw out of car `car` is now (his torso) into `p`; false when none is about. One the car ran down is not taken for him. */
  thrownFrom(car: number, p: THREE.Vector3): boolean {
    const slot = this.thrownSlot(car);
    return slot >= 0 && this.torso(slot, p, null);
  }

  /** Whether `isThere` says so of the torso (m) of a dummy that is out; `lies`: no walker holds him up. */
  someoneAt(isThere: (x: number, y: number, z: number, lies: boolean) => boolean): boolean {
    return this.dolls.some((d) => d.live && isThere(d.cur[0]!, d.cur[1]!, d.cur[2]!, !d.driven));
  }

  /** The slot of the driver a crash threw out of car `car`, who lies there for `life` more seconds (none given: for as long as he would); -1 when none is about. */
  thrownSlot(car: number, life?: number): number {
    for (let s = 0; s < this.dolls.length; s++) {
      const doll = this.dolls[s];
      if (doll?.car !== car || !doll.braced) continue;
      if (life !== undefined) doll.life = doll.age + life;
      return s;
    }
    return -1;
  }

  /** Slot `s`'s torso centre after the last step into `p`, and its velocity (world) into `v` unless null; false while no dummy is out in it. */
  torso(s: number, p: THREE.Vector3, v: THREE.Vector3 | null): boolean {
    const d = this.dolls[s];
    if (!d?.live) return false;
    p.set(d.cur[0]!, d.cur[1]!, d.cur[2]!);
    if (v) {
      // The worker moves its own bodies: this thread's lie unused.
      if (this.mode === "remote") v.fromArray(d.vel);
      else {
        const u = d.bodies[0]!.linvel();
        v.set(u.x, u.y, u.z);
      }
    }
    return true;
  }

  /** The eyes of the thrown driver a replay looks through (`Throw.kept`), just before his face as his head is drawn now, into `at` and (a camera's) `turn`: how long (s) he has lain still, -1 while none is about. */
  keptEyes(at: THREE.Vector3, turn: THREE.Quaternion): number {
    const slot = this.dolls.findIndex((doll) => doll.live && doll.kept);
    if (slot < 0) return -1;
    this.mesh.partPose(slot, 1, at, turn);
    headToEyes(at, turn);
    return this.dolls[slot]!.still;
  }

  /** The dummy a replay looked through is one like any other: another is looked through from now on. */
  protected releaseKept(): void {
    for (const doll of this.dolls) doll.kept = false;
  }

  /** Slot `s`'s dummy leaves from where he is, turned as he is, moving at `v` (world) and spinning at none. */
  leave(s: number, v: THREE.Vector3): void {
    const d = this.dolls[s];
    if (!d?.live) return;
    this.place(_p.set(d.cur[0]!, d.cur[1]!, d.cur[2]!), _q.set(d.cur[3]!, d.cur[4]!, d.cur[5]!, d.cur[6]!), v, _w.set(0, 0, 0), Infinity, s);
  }

  /** Slot `s`'s dummy `d` is drawn where his body is. The mesh draws a grown-up's parts, so whoever is smaller has them posed as far apart as a grown-up's about his torso, and the slot drawn as small as he is about that same point. */
  protected draw(s: number, d: Doll): void {
    const { cur, size } = d;
    this.mesh.keepEyes(s, d.driven && this.walkers[s]!.state !== "down" ? EYES_KEPT.awake : EYES_KEPT.out);
    for (let k = 0; k < PARTS.length; k++) {
      this.blend(d, k, _p, _q);
      if (this.debug.on && d.rig === PERSON) this.debug.pose(s, k, _p, _q, size);
      if (size !== 1) _p.set(cur[0]! + (_p.x - cur[0]!) / size, cur[1]! + (_p.y - cur[1]!) / size, cur[2]! + (_p.z - cur[2]!) / size);
      this.mesh.pose(s, k, _p, _q);
    }
    for (let axis = 0; axis < 3; axis++) CHEST[axis] = cur[axis]!;
    this.mesh.light(s, this.people.lightOf(s));
    this.mesh.sizeAbout(s, cur[0]!, cur[1]!, cur[2]!);
    this.standOnStreet(s, d);
  }

  /**
   * Slot `s` is drawn as much higher as his lowest point lacks to the street as drawn: his planted soles' while he is on his feet (between two treads as his torso is), else that of any part of him.
   * On his feet his body is held `HOVER` over the ground: drawn that much lower, he stands on it.
   */
  private standOnStreet(s: number, { cur, size }: Doll): void {
    const { drawnFloor, mesh } = this;
    const walker = this.walkers[s]!;
    POINT[LIFTED] = walker.active ? -HOVER * size * walker.onSoles : 0;
    if (drawnFloor !== null) {
      if (walker.active && walker.state === "stand") {
        const { level, rise } = walker.floor;
        POINT[0] = cur[0]!;
        POINT[1] = Math.max(level - rise, Math.min(level, cur[1]! - TORSO_HEIGHT * size)) + HOVER * size;
        POINT[2] = cur[2]!;
        askStreet(drawnFloor);
      } else {
        for (let k = 0; k < PARTS.length; k++) this.askPart(s, k, drawnFloor);
      }
    }
    mesh.lift(s, POINT[LIFTED]!);
  }

  /** The street under the lowest corner of slot `s`'s part `k`. */
  private askPart(s: number, k: number, floor: DrawnFloor): void {
    this.mesh.partPose(s, k, _p, _q);
    this.mesh.partHalf(s, k, _half);
    _p.y -= this.mesh.raised(s);
    const { x, y, z, w } = _q;
    // The part's own axes' heights: the corner that is down along each.
    if (x * y + w * z > 0) _half.x *= -1;
    if (1 - 2 * (x * x + z * z) > 0) _half.y *= -1;
    if (y * z - w * x > 0) _half.z *= -1;
    _p.add(_half.applyQuaternion(_q));
    POINT[0] = _p.x;
    POINT[1] = _p.y;
    POINT[2] = _p.z;
    askStreet(floor);
  }

  /** The dummies' instanced mesh: what a press picks a dummy from (its instance is his pool slot). */
  get pickMesh(): DummyMesh {
    return this.mesh;
  }

  /** The player on foot: his walker. */
  get walker(): Walker {
    return this.walkers[WALKER_SLOT]!;
  }

  /** How many slots are built: a snapshot's records (`snapshot`). */
  get builtSlots(): number {
    return this.dolls.length;
  }

  /** The first slot at or after `from` no dummy is out in, within the capacity, or -1. A slot not built yet counts: `spawn` builds it. */
  freeSlot(from = 0): number {
    for (let s = from; s < this.dolls.length && s < this.capacity; s++) if (!this.dolls[s]!.live) return s;
    const next = Math.max(this.dolls.length, from);
    return next < this.capacity ? next : -1;
  }

  /**
   * The most dummies the pool holds, `BASE_SLOTS` to `SLOTS`: a scene that wants more (the showcase) raises it and the pool builds slots as throws fill it.
   * A dummy out past a lowered capacity goes. shortcut: the slots built stay built (disabled), until the world is freed.
   */
  setCapacity(slots: number): void {
    if (!Number.isInteger(slots) || slots < BASE_SLOTS || slots > SLOTS) throw new RangeError(`a dummy pool holds ${BASE_SLOTS} to ${SLOTS} dummies, not ${slots}`);
    this.capacity = slots;
    for (let s = slots; s < this.dolls.length; s++) if (this.dolls[s]!.live) this.despawn(s);
  }

  /** The slot a throw takes when none is free: the oldest dummy out that no walker's motors hold up, no rope holds and no replay looks through (such a one only when every other is held up too; slot 0 when all are). */
  private oldestSlot(): number {
    let oldest = 0;
    for (let s = 1; s < this.dolls.length && s < this.capacity; s++) {
      const d = this.dolls[s]!;
      const kept = this.dolls[oldest]!;
      if (evictRank(d) < evictRank(kept) || (!d.driven && evictRank(d) === evictRank(kept) && d.age > kept.age)) oldest = s;
    }
    return oldest;
  }

  /** `d` is in the air, or on his feet: the damping of whoever has come down (`GROUND_LINEAR`) is off him. */
  protected leaveGround(d: Doll): void {
    if (!d.ground) return;
    d.ground = false;
    d.settled = false;
    for (const b of d.bodies) {
      b.setLinearDamping(AIR_LINEAR);
      b.setAngularDamping(AIR_ANGULAR);
    }
  }

  /** Throw `t`'s dummy into slot `at` (-1: a free slot, else the oldest one's), to lie about `life` sim s (the throw's own `life`, else the pool's), in `dressed` (none: his car's driver's look); returns the slot. */
  spawn(t: Throw, at = -1, life = t.life ?? this.thrownLife, dressed: DriverLook | null = null): number {
    if (t.kept) this.releaseKept();
    let slot = at >= 0 ? at : this.freeSlot();
    if (slot < 0) slot = this.oldestSlot();
    if (slot >= this.capacity) throw new RangeError(`dummy slot ${slot} is past the pool's capacity of ${this.capacity}`);
    while (this.dolls.length <= slot) this.buildDoll();
    this.despawn(slot);
    const d = this.dolls[slot]!;
    const { look, spray } = this.dressingOf(t, dressed);
    const size = t.size ?? statureOf(look);
    const rig = RIGS[t.species ?? look.species ?? 0]!;
    if (d.size !== size || d.rig !== rig) resize(d, size, rig);
    const t0 = rig.parts[0]!.c;
    const groups = thrownGroups(slot, t.car);
    for (let k = 0; k < PARTS.length; k++) {
      const b = d.bodies[k]!;
      const c = rig.parts[k]!.c;
      // A raised arm is the hanging one turned over about its shoulder.
      const y = ARM(k) && !t.armsDown ? 2 * SHOULDER_Y - c[1] : c[1];
      if (t.seated) seatedOffset(k, _r);
      else _r.set(c[0] - t0[0], y - t0[1], c[2] - t0[2]);
      _r.multiplyScalar(size).applyQuaternion(t.q);
      _v.x = t.p.x + _r.x;
      _v.y = t.p.y + _r.y;
      _v.z = t.p.z + _r.z;
      b.setTranslation(_v, false);
      _qx.copy(t.q);
      if (t.seated) _qx.multiply(_qs.setFromAxisAngle(X, SEATED_TURN[k]!));
      else if (ARM(k) && !t.armsDown) _qx.multiply(_arm);
      b.setRotation(_qx, false);
      // Rigid motion: v + ω × r.
      _s.copy(t.w).cross(_r);
      _v.x = t.v.x + _s.x;
      _v.y = t.v.y + _s.y;
      _v.z = t.v.z + _s.z;
      b.setLinvel(_v, false);
      _v.x = t.w.x;
      _v.y = t.w.y;
      _v.z = t.w.z;
      b.setAngvel(_v, false);
      b.collider(0).setCollisionGroups(groups);
      b.setEnabled(true);
      b.wakeUp();
    }
    if (t.loose) {
      // A seated driver leaves with his arms and legs already bent; the joints' give (`loosen`) lets them flop, and no spin that bends them would move his centre of mass off the throw's line.
      if (!t.seated) limp(d.bodies, _w.set(1, 0, 0).applyQuaternion(t.q), size);
      loosen(this.world!, d.joints);
      brace(this.world!, d.joints, true);
    } else if (d.loose) {
      for (const joint of d.joints) this.world!.removeImpulseJoint(joint, false);
      d.joints = joinUp(this.R!, this.world!, d.bodies, size, rig);
    }
    const onFeet = t.armsDown === true && t.loose !== true;
    if (onFeet) {
      limber(this.world!, d.joints);
      // On four legs it has no arms to put out.
      d.fall.begin(rig !== PERSON);
    } else d.fall.end();
    d.apart = t.car;
    d.early = t.seated === true;
    d.stepped = false;
    d.braced = t.loose === true;
    d.loose = t.loose === true || onFeet;
    this.buildGround();
    this.holdGround(d.under, t.p.x, t.p.z);
    d.live = true;
    this.spawns[slot] = this.spawns[slot]! + 1;
    d.age = 0;
    d.life = life;
    d.still = 0;
    d.car = t.car;
    d.rides = t.rides;
    d.kept = t.kept === true;
    d.calm = 0;
    d.speed = hypot3(t.v.x, t.v.y, t.v.z);
    d.vel[0] = t.v.x;
    d.vel[1] = t.v.y;
    d.vel[2] = t.v.z;
    this.proxies.release(slot);
    for (let k = 0; k < PARTS.length; k++) this.vel[(slot * PARTS.length + k) * 4 + 3] = 3;
    this.leaveGround(d);
    // The pose one step before the release, along his launch motion: from the first frame he is drawn moving out of the
    // pane, one step behind the sim as on every later frame, not held at it until his first step (4 frames at 0.03× and
    // 60 Hz, 16 at 240).
    this.capture(d, d.cur);
    const spin = t.w.length();
    _qx.setFromAxisAngle(spin > 0 ? _s.copy(t.w).divideScalar(spin) : Y, -spin * STEP);
    for (let k = 0; k < PARTS.length; k++) {
      const v = d.bodies[k]!.linvel();
      const o = 7 * k;
      d.prev[o] = d.cur[o]! - v.x * STEP;
      d.prev[o + 1] = d.cur[o + 1]! - v.y * STEP;
      d.prev[o + 2] = d.cur[o + 2]! - v.z * STEP;
      _qb.set(d.cur[o + 3]!, d.cur[o + 4]!, d.cur[o + 5]!, d.cur[o + 6]!).premultiply(_qx);
      d.prev[o + 3] = _qb.x;
      d.prev[o + 4] = _qb.y;
      d.prev[o + 5] = _qb.z;
      d.prev[o + 6] = _qb.w;
    }
    this.mesh.dress(slot, t.cop, look);
    this.mesh.spray(slot, spray);
    if (t.purse ?? (look.woman && !t.cop && !isUnderAge(look))) this.purses?.launch(slot, t.car, t.p, t.v, this.lookSeed);
    this.wake();
    this.live++;
    this.lastSlot = slot;
    this.mesh.visible = true;
    this.ride.exit(t.car, hypot2(t.v.x, t.v.z), t.p);
    if (this.sandbox && t.car >= 0) this.onThrow(t.car);
    return slot;
  }

  /** Nothing was out: the stepping starts afresh (no leftover from an earlier throw shifts the first step), the proxies jump to the cars, and what stands again is solid: nobody is in its way. */
  protected wake(): void {
    if (this.live > 0 || this.props.count > 0) return;
    this.props.harden(this.dolls, Infinity);
    this.acc = this.tick = 0;
    this.proxies.teleport = true;
  }

  /** The ground that stands in the world whole, whoever is on it, for the first dummy out: a scene's (`buildScenePatch`), or off a course the active surface's pads, prisms and the sandbox's posts. */
  private buildGround(): void {
    const c = this.course;
    if (c === null || activeGround() !== c.ground) {
      if (this.statics.length === 0) this.statics.push(...groundColliders(this.R!, this.world!, NO_SOLIDS, this.poles));
    } else if (c.track === null) this.buildScenePatch();
  }

  /** Where the camera's last sweep from the player on foot ended (`sightClear`), once he is out and swept from: his ground reaches to it, so a wall between the two is in the world. */
  protected readonly eye = { on: false, x: 0, z: 0 };

  /** The ground under dummy `s`, before a frame's steps. */
  protected holdDollGround(s: number, d: Doll): void {
    const x = d.cur[0]!;
    const z = d.cur[2]!;
    if (s === WALKER_SLOT && this.eye.on) this.holdGround(d.under, x, z, this.eye.x, this.eye.z);
    else this.holdGround(d.under, x, z);
  }

  /** The body of `hold` is at (x, z): the active ground's tiles there, and on to (eyeX, eyeZ), are in the world (`GroundTiles.hold`). None in a scene, whose ground stands whole. */
  protected holdGround(hold: GroundHold, x: number, z: number, eyeX = x, eyeZ = z): void {
    const c = this.course;
    const ground = activeGround();
    const here = c !== null && ground === c.ground;
    if (here) this.listSolids();
    this.tiles.lay(ground, here && c.track !== null ? this.solids! : NO_SOLIDS);
    if (!here || c.track !== null) this.tiles.hold(hold, x, z, eyeX, eyeZ);
  }

  /** The scene's ground and solids (`setSolids`) in the world once, whoever stands on them. */
  protected buildScenePatch(): void {
    if (this.scenePatch.length > 0) return;
    this.scenePatch = groundColliders(this.R!, this.world!, this.solids!.filter((solid) => solid.post === undefined || !this.tiles.broken.has(solid.post)), this.poles);
    this.tiles.scene = boxesOf(this.R!, this.scenePatch);
  }

  /** The scene's patch out of the world (its solids changed, or the scene is left); the next dummy builds it again. */
  protected freeScenePatch(): void {
    if (this.scenePatch.length === 0) return;
    for (const c of this.scenePatch) this.world?.removeCollider(c, false);
    this.scenePatch = [];
    this.tiles.scene = null;
  }

  /** Lists the course's solids and which tiles of ground each touches, if nobody has yet: the city's 9 ms are spent as it is built, not in the frame a player gets out of his car. Nothing off a course. */
  listSolids(): void {
    const c = this.course;
    if (c === null || c.track === null || this.solids !== null) return;
    this.solids = courseSolids(c.track, c.placed);
    this.tiles.lay(c.ground, this.solids);
  }

  /** Solid prop `index` of the course, a headstone's, stands on its spot, or is not there (yet). */
  standProp(index: number, stands: boolean): void {
    this.tiles.standProp(index, stands);
    this.remote?.standProp(index, stands);
  }

  /** Post `index` is broken: its colliders go from the world, and what leant on them is woken. */
  protected breakPost(index: number): void {
    if (this.tiles.broken.has(index)) return;
    this.tiles.broken.add(index);
    if (this.solids === null || this.world === null) return;
    this.tiles.breakPost(index);
    if (this.scenePatch.length > 0) for (const solid of this.solids) if (solid.post === index) this.takeOut(this.scenePatch, solid);
  }

  /** The collider `solid` made, out of `colliders` and the world: the one standing on its very spot. */
  private takeOut(colliders: Collider[], solid: Solid): void {
    for (let k = colliders.length - 1; k >= 0; k--) {
      const collider = colliders[k]!;
      if (collider.shapeType() !== this.R!.ShapeType.Cylinder && collider.shapeType() !== this.R!.ShapeType.Cuboid) continue;
      const at = collider.translation();
      if (hypot2(at.x - solid.x, at.z - solid.z) > SAME_SPOT) continue;
      this.world!.removeCollider(collider, true);
      colliders.splice(k, 1);
    }
  }

  /** The dummy in slot `s` is gone; `isSeen`: his time was up as he lay there, so he is drawn on as he fades (`fadeFrame`). */
  protected despawn(s: number, isSeen = false): void {
    const d = this.dolls[s]!;
    this.ropes.drop("doll", s);
    if (d.driven) this.walkers[s]!.detach();
    if (d.live) this.live--;
    d.live = false;
    for (const b of d.bodies) disable(b);
    this.tiles.drop(d.under);
    if (s === WALKER_SLOT) this.eye.on = false;
    this.leaving[s] = isSeen ? FADE_SECONDS : 0;
    if (!isSeen) this.mesh.hide(s);
    this.purses?.clear(s);
    this.debug.hide(s);
    if (this.live === 0 && !isSeen) this.mesh.visible = false;
  }

  /** One drawn frame of the dummies that fade where they lay, each behind its door. */
  fadeFrame(dt: number, doors: FadeDoors): void {
    for (let s = 0; s < this.dolls.length; s++) {
      if (this.leaving[s] === 0) continue;
      const left = (this.leaving[s] = Math.max(0, this.leaving[s]! - dt));
      if (left === 0) {
        this.mesh.hide(s);
        this.mesh.visible = this.mesh.count > 0;
        continue;
      }
      this.mesh.door(s, doors, 1 - left / FADE_SECONDS);
    }
  }
}
