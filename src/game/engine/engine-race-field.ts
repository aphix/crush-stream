import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import * as THREE from "three";
import { carRuns, idleDrive, type DriveInput, type DriverSeat } from "../vehicle/car-drive.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { layOnGround } from "../vehicle/car-air-points.ts";
import { blankAiCar, type AiCar } from "../ai/derby-ai.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { activeGround, NO_FLOOR, setGround } from "../world/ground.ts";
import { postLift, propLift, type PropHits } from "../contact/prop-contact.ts";
import { Campaign } from "../match/campaign.ts";
import { colliderGap, placeCourse, propColliders, solidsOf, type Placed, type PropCollider } from "../world/placements.ts";
import { postOf, SIGNAL_POST_STYLE } from "../world/posts.ts";
import { type CourseKey, LEAN_ROW, MAX_LEANS, writeCourseKey } from "../net/course-key.ts";
import type { Writer } from "../net/codec.ts";
import { MovedProps } from "../net/moved-props.ts";
import { type Repairs, TAKEN_AWAY, writeRepairs } from "../net/props-link.ts";
import { armSolids, Surface } from "../world/surfaces.ts";
import { wallColliders } from "../world/track-sections.ts";
import { RaceBrain } from "../ai/race-ai.ts";
import { POLICE_CAP, PoliceBrain } from "../ai/police.ts";
import type { CopBrain, HunterWorld } from "../ai/cop-brain.ts";
import { HunterBrain, huntUnits } from "../ai/hunter.ts";
import { fieldAggression } from "../ai/ai-aggression.ts";
import { Obstacles } from "../ai/obstacles.ts";
import { BUST } from "../ai/constants.ts";
import { RaceSession } from "../match/session.ts";
import { SURVIVAL, humanSlot, settleRun } from "../match/survival.ts";
import { loadBest, saveBest } from "./survival-store.ts";
import { DORMANT, TrafficBrain } from "../ai/traffic.ts";
import type { TrackArt } from "../present/track-art.ts";
import type { DarkAt } from "../vehicle/street-lamps.ts";
import type { CourseHydrants } from "../present/hydrant-water.ts";
import type { ViewDistance } from "../present/player-quality.ts";
import type { DriverLook } from "../present/driver-look.ts";
import type { FigureStrike } from "../scenes/figure-strike.ts";
import { raceSight, sightLine, sightPosts, type Sight } from "../present/spectate-cam.ts";
import { inTheWay } from "../present/ragdoll-props.ts";
import { parseTrack, type TrackJson } from "../world/track-schema.ts";
import { PREFAB, SCENERY_ARM, type SceneryArm } from "../world/constants.ts";
import { Track, blankPoint, blankProjection, pointOn } from "../world/track.ts";
import { OFF_MENU, TRACKS } from "../world/tracks/index.ts";
import { HAVANA } from "../world/tracks/havana.ts";
import { carClass, classStats, HANDLING } from "../vehicle/vehicle-classes.ts";
import { FLIPPED_UP_Y } from "../vehicle/constants.ts";
import { courseLaps, DEFAULT_RACE_OPTIONS, type CarPose, type Entrant, type RaceMenu, type RaceOptions, type RaceSnapshot, type SurvivalHud, type TimeOfDay } from "../match/types.ts";
import { CrashRecorder } from "./engine-record.ts";
import { CarDamage, FinalDamage } from "./car-damage.ts";
import type { CourseMenu } from "../net/net-ports.ts";
import type { HighlightClip } from "../match/highlights.ts";
import { Hurdles } from "../ai/openworld-crime/hurdles.ts";
import type { FreeDrivers } from "../ai/openworld-traffic/openworld-traffic.ts";
import { type RoadSpot, roadSpotNear, solidNear } from "../world/road-spot.ts";
import { carGap, punchGap } from "../ai/civilians/civilian-contact.ts";
import type { LookRay } from "../ai/civilians/civilian-look.ts";
import { type PrefabId, PREFABS } from "../world/catalog.ts";
import type { Blow } from "../world/openworld/held-items.ts";
import { MAT, type MaterialId } from "../kernel/material-ids.ts";

/** The name a clip gives a car that is no racer (traffic, and the cops past it: `entrants` has no row for them). */
export const TRAFFIC_NAME = "Traffic";

/** A knocked prop's speed (m/s) is about this share of the closing speed it took from the car. */
const KNOCK_HEARD = 0.7;
/** `solidMet` tries a blow's way every so far (m). */
const SOLID_STEP = 0.08;

/** What the director needs from `CrashEngine`. */
interface RaceHost {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  /** The view distance: a course's far plane and fog are authored through it, drawn at the player's Draw distance. */
  readonly view: ViewDistance;
  readonly sun: THREE.DirectionalLight;
  /** The offset (m) from the sun's shadow box centre to the sun for the time of day (`WorldStage.sunOffset`). */
  readonly sunOffset: THREE.Vector3;
  readonly sunRight: THREE.Vector3;
  readonly sunUp: THREE.Vector3;
  /** Light the race's time of day (its sky, sun and night), or none: the race is over (headless: nothing to light). */
  setTimeOfDay(time: TimeOfDay | null): void;
  readonly seat: DriverSeat;
  /** Cars in play; index = car id. */
  live(): DeformableCar[];
  setCarCount(n: number): void;
  /**
   * Cars `from … from + count − 1` wear the police look; every police car below `from` goes back to
   * its fleet look (cars past the range keep theirs until a field needs them). Call before `setCarCount`.
   */
  setPolice(from: number, count: number): void;
  /** Apply the sandbox's deform settings to a freshly spawned car. */
  dress(car: DeformableCar): void;
  setPaused(on: boolean): void;
  /** Leave to the fleet (setup menu → Back; Quit or Leave in Survival). */
  leave(): void;
  /** Sparks / debris at a wall or prop hit. */
  hitFx(contact: THREE.Vector3, normal: THREE.Vector3, impulse: number): void;
  /** A guard's shot hit a car: a shower of sparks off its surface at `contact`, off the face's `normal` (no throttle: one poof a hit; headless: nothing). */
  shotFx(contact: THREE.Vector3, normal: THREE.Vector3): void;
  /** A wall or prop hit car `i`, closing at `closing` m/s: its view shakes if it is the watched car. */
  hit(i: number, closing: number): void;
  /** A course solid or knocked prop (`index` into `walls` or `placed`; `knocked`: a prop) hit car `car` at (x, z), closing at `impulse` m/s: audio hears it, resolving the material itself (headless: nothing). */
  heard(car: number, impulse: number, x: number, z: number, index: number, knocked: boolean): void;
  /** Knockable prop or broken post `index` knocked off its spot by car `car` at (vx, vy, vz) m/s, a post hit `at` m over its foot: drawn flying and tumbling (cosmetic; headless: nothing). */
  knockProp(index: number, car: number, vx: number, vy: number, vz: number, at?: number): void;
  /** Prop `index` stands on its spot again, drawn swinging up there (`swing`) or at once (headless: nothing). */
  mendProp(index: number, swing: boolean): void;
  /** Prop `index`, off its spot, is drawn no more and in nobody's reach (headless: nothing). */
  takePropAway(index: number): void;
  /** Whether `isThere` says so of the torso (m) of a body or a player on foot (headless: nobody); `lies`: he is not on his feet. */
  someoneAt(isThere: (x: number, y: number, z: number, lies: boolean) => boolean): boolean;
  /** Whether prop `index` is on a hook's cable, or the first end somebody holds. */
  hooked(index: number): boolean;
  /** The course's art (null headless: rules, AI, contacts and physics run without it), and the dummies' world dressed under the same bench scenery `arm`. */
  buildArt(track: Track, placed: readonly Placed[], drawn: readonly Placed[], arm: SceneryArm): TrackArt | null;
  /** The course's art has left the scene: dispose it (WebGPU: once no compile in flight still holds its batches; headless: nothing built it). */
  retireArt(art: TrackArt): void;
  /** Whether the art built for course `trackId` will draw the far scenery clumps (a desktop at the full scenery share): the load lays them only then. */
  drawsFar(trackId: string): boolean;
  /** Re-target the tyre-mark map to the course's bounds (headless: nothing to draw). */
  markBounds(minX: number, minZ: number, maxX: number, maxZ: number): void;
  /** The engine's wreck-slide rule is on (`settleStep`'s `bleed`): a highlight replays with the same. */
  bleeds(): boolean;
  /**
   * The race is over and its recording done (`CrashRecorder.over`): its highlights (best first; empty when nothing ranked)
   * for the results reel; `since`: wall s since the race ended.
   */
  reelReady(clips: readonly HighlightClip[], since: number): void;
  /** A run starts (start, retry, next, a campaign leg): the last run's torn parts, loose wheels, dummies and fx go (`CrashEngine.clearScene`). */
  clear(): void;
  /** A race starts with no car of ours: the spectator camera goes to Auto. */
  watchCam(): void;
  /** A passenger in `look` (the course's VIP) is thrown out of car `car` with its driver, just thrown (headless: nobody to throw). */
  throwPassenger(car: number, look: DriverLook): void;
  /** A figure a car ran down (a lawn guard, the VIP on his walk) is thrown as a dummy where he stood (headless: nobody to throw). */
  throwFigure(strike: FigureStrike): void;
  /** Car `i`'s boost meter as netplay heard it (a peer's own, from its input; on a client, the host's every car), null when nothing was heard. */
  heardMeter(i: number): number | null;
  /** This browser's player left car `i` on foot (`OnFootDirector.away`): the car stands on its brakes, as a human at the wheel with his foot down, and no rule sees an empty seat. */
  afoot(i: number): boolean;
  /** `car` was stood somewhere else. */
  carStood(car: DeformableCar): void;
  /** Car `i` is towed by the hook's cable. */
  roped(i: number): boolean;
  /** Car `i` is towed from the front, not pulling a load behind it: then where the cable that leads it goes, in `out`. */
  led(i: number, out: THREE.Vector3): number;
  /** Whether this browser runs the cars (solo, or a room's host): a guest draws the host's and records nothing. */
  runsCars(): boolean;
}

/** Seconds upside down before a car counts as dead. */
const FLIP_DEAD = 2.5;
/** Seconds a car no human drives and no stall rule resets (a rival in a no-reset race, traffic) sits still mid-race before it counts as dead. */
const STILL_DEAD = 8;
/**
 * A car the race AI drives (a rival, or the player's car while its seat isn't driving) that gains
 * less than `STALL_GAIN` m of track in `STALL_WINDOW` s (wedged on a wall, shoving a stopped car, two
 * wrecks hooked together) takes the reset a player has on R.
 */
const STALL_WINDOW = 8;
const STALL_GAIN = 25;
/** A police car is touching another when a car in play is within `CONTACT` m of it. */
const CONTACT = 5;
/** Seconds a dead traffic car stays put before the bubble puts it away. */
const TRAFFIC_DEAD = 6;
/** Where put-away traffic waits (far off every course): car `i`'s spot is (`parkX(i)`, `PARK_Z`). */
const PARK_X = 4000;
const PARK_Z = 4000;
const parkX = (i: number): number => PARK_X + i * 12;
/** A Survival drop-in must be this many metres outside the camera's view (or behind a solid): the view swings while the cop is already on the road. */
const HIDE_MARGIN = 8;
/** A car put on the road near a spot (`placeNear`) keeps this far (m) from every other car's centre: a car's length and a gap. */
const CAR_GAP = 6;
/** Nor is it put where one that drives comes within this far (m) of it in the next seconds. */
const DRIVES_BY = 3;
const DRIVES_BY_SECONDS = 2;
/** A car whose middle is within this far (m) of a lobby spawn stands on it: the next spawn is 5.5 m off. */
const ON_SPAWN = 4;
/** The lobby spawns a reset looks through for a free one: a full room's. */
const LOBBY_SPAWNS = 8;
/** A reset at the road's side keeps this far (m) from a solid: half a car's width and a hand. */
const SPOT_ROOM = 1.4;
const _c = new THREE.Vector3();
const _roadPt = blankPoint();

const NONE_MOVED = new MovedProps();
const NO_REPAIRS: Repairs = new Map();
/** A prop needs this much room (m) from a car's body to stand up, read this often (m) along its longer side; no car is taller (m) than this. */
const CAR_CLEAR = 0.15;
const CAR_READ = 0.4;
const CAR_TALL = 2.5;
/** A guest's prop flies from the nearest car drawn within this far (m) of it, a post as hit this high (m) over its foot. */
const KNOCKER_NEAR = 5;
const BUMPER_UP = 0.5;

/** Whether prop `i` is in `bits` (bit q of byte b: prop 8b + q). */
function holds(bits: Uint8Array, i: number): boolean {
  return ((bits[i >> 3] ?? 0) & (1 << (i & 7))) !== 0;
}

/** Whether prop `i` is among the leaning posts `leans`. */
function named(leans: Float32Array, i: number): boolean {
  for (let at = 0; at < leans.length; at += LEAN_ROW) if (leans[at] === i) return true;
  return false;
}

/**
 * The race field: course loading (track, art, ground, props), the grid, spawns and respawns, the traffic bubble and
 * the wall / prop contacts. `RaceDirector` extends it with the rules glue, menus, netplay and the HUD read model.
 */
export abstract class RaceField {
  active = false;
  /**
   * The lobby (`RaceDirector.showLobby`): the Survival course is up with no session, no rules and no hunters; every car drives freely from a spawn
   * on the course's start anchor until the host's game starts.
   */
  free = false;
  /** Whoever drives the lobby's cars that no human does (the open world's traffic); null: they stand on their brakes, as in every other lobby. The cars they own are theirs to place. */
  freeDrivers: FreeDrivers | null = null;
  menu: RaceMenu = null;
  options: RaceOptions = { ...DEFAULT_RACE_OPTIONS };
  /** The player picked a lap count of his own: it stays when the course changes, and every round of a campaign runs it. Setting the course's own count is no pick: it follows the course again. */
  protected lapsPicked = false;
  /** What a run reads: the user's `options`, or with a program (the bench, a weak public host) its rules laid over them; the user's own are never written. */
  rules: RaceOptions = this.options;
  private program: Partial<RaceOptions> | null = null;
  setProgram(program: Partial<RaceOptions> | null): void {
    this.program = program;
    this.syncRules();
  }
  protected syncRules(): void {
    this.rules = this.program ? { ...this.options, ...this.program } : this.options;
  }
  /** Full sandbox HUD and hotkeys (true) or the race focus view (false). */
  fullUi = false;
  /** The car this browser drives: 0 on a host or offline, the host-assigned car on a netplay client. */
  self = 0;
  /** This browser's player's name on the standings (`CrashEngine.setDriver`, already clean). */
  playerName = "You";
  /**
   * Seed of the field's random picks (each rival's aggression roll, `fieldAggression`). Every new
   * field (setup, start, campaign) bumps it, so each race rolls afresh; `reseed` pins it.
   */
  protected seed = 0;
  /**
   * The field's driver-look seed (`driverLook`: tees, hair, women): rolled with each new field, so the drivers keep
   * their look through the race (resets, re-throws, its replays). Presentation only: the sim never reads it. The
   * netplay host sends it with the race state and a client adopts it.
   */
  look = 0;
  /** Cars driven by network peers and their names (netplay host, `setSeats`): `remote` slots in the next field. */
  protected seats: ReadonlyMap<number, string> = new Map();
  /** The player (an actor) at the wheel of car `car` in the free roam, -1 for none: the open world's seat table. Null: each peer drives the car of its own number. */
  drivers: ((car: number) => number) | null = null;

  /** The network peer (its car number) whose input drives car `i` in the free roam, -1 for none. */
  protected peerDriving(i: number): number {
    if (this.drivers === null) return this.seats.has(i) ? i : -1;
    const actor = this.drivers(i);
    return actor >= 0 && this.seats.has(actor) ? actor : -1;
  }

  /** Traffic cars put away by the observer bubble. */
  protected readonly dormant = new Uint8Array(MAX_CARS);
  protected bubbleAcc = 0;
  /** Crash highlights (docs/HIGHLIGHTS.md): records each race this browser simulates. */
  readonly recorder = new CrashRecorder({
    recall: (i, out) => {
      out[0] = this.seg[i]!;
    },
    knocks: () => this.knocked,
    posts: () => this.solids.posts,
  });
  /** A wall or solid prop hit car `i` closing at `closing` m/s at (x, z): the recorder, or a highlight replay while one runs. */
  onWallHit: (i: number, closing: number, x: number, z: number) => void = (i, closing, x, z) => this.recorder.wallHit(i, closing, x, z);
  /** A post broke or stood up again since the course's sight (shared by every race on it) was last read. */
  private sightStale = false;
  /** The capture tool is on: free roam is recorded too (`RaceDirector.drive`). */
  keepsLast = false;
  /** Moves when a prop is knocked, leans or stands up again, or `moved` changes: a host's guests are told then (`NetRace.propsSerial`). */
  propsSerial = 0;
  /** The bins and boxes off their spots: whose hands they are in and where they lie (`OpenWorldLoads` keeps it at the host). */
  readonly moved = new MovedProps();

  tellMoved(): void {
    this.propsSerial++;
  }

  private propsMoved(): void {
    this.sightStale = true;
    this.propsSerial++;
  }

  /** The course's walls and props as the shared rule meets them (`courseContact`): the recorder and the art hear a knock, a solid hit is a wall hit. */
  protected readonly propHits: PropHits = {
    knock: (index, car, vx, vy, vz, at) => {
      this.propsMoved();
      this.recorder.knock(index, car);
      this.host.knockProp(index, car, vx, vy, vz, at);
      this.hydrants?.burst(index);
      this.host.heard(car, hypot2(vx, vz) * KNOCK_HEARD, 0, 0, index, true);
    },
    lean: (index, x, z) => {
      this.propsSerial++;
      this.art?.props.lean(index, x, z);
    },
    fx: (at, n, closing) => this.host.hitFx(at, n, closing),
    wall: (index, i, closing, x, z) => {
      this.onWallHit(i, closing, x, z);
      this.host.hit(i, closing);
      this.host.heard(i, closing, x, z, index, false);
    },
  };

  /** The material of what a hit met: a knocked prop `index`'s own, else the course solid `index` a hit at (x, z) met: wall pieces and props number from 0 each (`solidsOf`), so the one that stands nearer the point. */
  heardMaterial(index: number, x: number, z: number, knocked: boolean): MaterialId {
    const prop = this.placed[index];
    if (knocked) return prop ? PREFABS[prop.prefab].material : MAT.TRACK_WALL;
    const wall = this.walls[index];
    const wallGap = wall ? colliderGap(wall, x, z) : Infinity;
    const propGap = prop ? Math.max(0, hypot2(x - prop.x, z - prop.z) - PREFABS[prop.prefab].foot) : Infinity;
    return prop && propGap < wallGap ? PREFABS[prop.prefab].material : MAT.TRACK_WALL;
  }

  /** The course in play, null when none. */
  get courseId(): string | null {
    return this.track?.id ?? null;
  }

  /** The race's light. */
  get timeOfDay(): TimeOfDay {
    return this.rules.timeOfDay;
  }

  /** Whether car `i`'s last road projection is under a tunnel roof. */
  inTunnel(i: number): boolean {
    const segment = this.seg[i] ?? -1;
    return this.track !== null && segment >= 0 && this.track.path.tunnel[segment] === 1;
  }
  private readonly observers: AiCar[] = [];
  private readonly viewProj = new THREE.Matrix4();
  private readonly frustum = new THREE.Frustum();
  private readonly sphere = new THREE.Sphere();
  protected readonly host: RaceHost;
  private readonly survivalJson: unknown;
  /** The Survival course the next run, and a hosted room's lobby, is on: one of `survivalCourses` (`RaceDirector.enter(true)` starts the run on it). The `#` follows it (`engine-share.ts`). */
  survivalId: string;
  readonly courses: { id: string; name: string; blurb: string }[];
  /** The courses Survival can be played on (those with `survival` anchors): the constructor's own first, then the menu's. */
  readonly survivalCourses: { id: string; name: string; blurb: string }[];
  private readonly tracks = new Map<string, Track>();
  protected track: Track | null = null;
  protected art: TrackArt | null = null;
  /** What stands of the course's art, null without a course (and headless). */
  get courseGroup(): THREE.Group | null {
    return this.art?.group ?? null;
  }
  /** The water of the course's broken hydrants, null where no course with one is drawn. */
  get hydrants(): CourseHydrants | null {
    return this.art?.hydrants ?? null;
  }
  /** The course's puffed-away bushes back, its leaves and its hydrants' water gone (`clearTransients`); none before a course stands. */
  readonly foliage = {
    reset: (): void => {
      this.art?.foliage.reset();
      this.hydrants?.reset();
    },
  };
  private isDark: DarkAt | null = null;
  private poles: readonly number[] = [];
  private trackDebug = false;
  /** The Konami code has been typed on this course (`RaceDirector.revealSecret`): its secret sky is out, its VIP walks, its guards stand down. */
  protected secretOut = false;
  private placed: Placed[] = [];
  protected colliders: PropCollider[] = [];
  /** `colliders` on a grid, and the array it was made from. */
  private obstacles: Obstacles | null = null;
  private obstaclesOf: PropCollider[] | null = null;
  /** The course's walls, piece by piece (`wallColliders`), and its walls and props as one surface of prisms (`solidsOf`): what a car meets. */
  protected walls: PropCollider[] = [];
  protected solids: Surface = solidsOf([], []);
  protected knocked = new Uint8Array(0);
  /** Per prop, how often it stood up again and whether it is taken away (`Repairs`): a guest who missed a mend tells by it that the prop fell a second time. */
  private repairs = new Uint8Array(0);
  protected session: RaceSession | null = null;
  /** NPC world traffic (courses with `traffic`); its cars follow the racers in car index order. */
  protected traffic: TrafficBrain | null = null;
  /** Police chase (`options.police`): its cars are ids `policeFrom…`, after the racers and traffic; `policeFrom` is the car count without police. */
  protected police: CopBrain | null = null;
  protected policeFrom = MAX_CARS;
  /** Survival (docs/SURVIVAL.md): the next `start` is a run on the Survival course with the hunters, not a race. */
  survival = false;
  /** This course's best Survival time before this run (s, null: none), and the run's result once it is over. */
  protected bestBefore: number | null = null;
  protected run: SurvivalHud["result"] = null;
  /** A netplay client's Survival pack read, as the host's snapshot gave it (cops chasing, cops wrecked); null on the host and outside Survival. */
  protected pack: RaceSnapshot["pack"] = null;
  /** Per racer id: still racing, so the police chase it; refreshed each patrol. */
  private readonly hunt = new Uint8Array(MAX_CARS);
  private readonly patrolWorld: HunterWorld = {
    park: (id, x, y, z, yaw) => {
      const car = this.host.live()[id]!;
      this.dormant[id] = 0;
      this.deadFor[id] = 0;
      this.flipFor[id] = 0;
      this.seg[id] = -1;
      car.group.visible = true;
      this.place(car, x, z, yaw, y);
    },
    store: (id) => this.putAway(id, this.host.live()[id]!),
    hidden: (x, z) => this.hidden(x, z),
    down: (id) => this.deadFor[id]! > 0,
    speed: (id) => this.host.live()[id]!.velocity.length(),
    sirens: (id, on) => {
      const car = this.host.live()[id]!;
      if (car.sirens !== on) car.setSirens(on);
    },
  };
  /** Seconds a traffic car has been dead (put away after `TRAFFIC_DEAD`). */
  protected readonly deadFor = new Float64Array(MAX_CARS);
  protected brain: RaceBrain | null = null;
  protected campaign: Campaign | null = null;
  /** Index = car id. */
  protected entrants: Entrant[] = [];
  /** Car ids in grid order for the current race. */
  protected grid: number[] = [];
  /** Car id → row in `session.cars`. */
  protected readonly rowOf = new Int16Array(MAX_CARS);
  protected spectating = false;
  protected overFor = -1;
  /** Per car, the road segment its last course contact projected it on (−1: none, as after a placement): the projection hint. A keyframe carries it (`CourseMemory`). */
  protected readonly seg = new Int32Array(MAX_CARS).fill(-1);
  private readonly flipFor = new Float64Array(MAX_CARS);
  private readonly stillFor = new Float64Array(MAX_CARS);
  /** Per AI racer: race time and track progress where it last gained `STALL_GAIN` m (the start of its stall window). */
  private readonly markTime = new Float64Array(MAX_CARS);
  private readonly markProgress = new Float64Array(MAX_CARS);
  /** Per police car id: the race time (−1: not driving) and spot where it last gained `STALL_GAIN` m. */
  private readonly copTime = new Float64Array(MAX_CARS).fill(-1);
  private readonly copX = new Float64Array(MAX_CARS);
  private readonly copZ = new Float64Array(MAX_CARS);
  protected readonly snaps: AiCar[] = [];
  protected readonly poses: CarPose[] = [];
  /** Per car id: last input received for a remote slot. */
  protected readonly remote: DriveInput[] = Array.from({ length: MAX_CARS }, () => idleDrive());
  /** Per car id: the AI racer's last think, held between thinks (`RaceBrain.due`). */
  protected readonly held: DriveInput[] = Array.from({ length: MAX_CARS }, () => idleDrive());
  protected readonly cruise: DriveInput = idleDrive();
  protected readonly hold: DriveInput = { ...idleDrive(), brake: 1 };
  protected readonly proj = blankProjection();
  /** The sandbox's scene as `enter` found it; `far` and `density` are its authored far plane and fog density (`ViewDistance`), not the Draw distance's. */
  protected saved: { background: THREE.Color | THREE.Texture | null; fog: THREE.Fog | THREE.FogExp2 | null; far: number; density: number } | null = null;

  /** `survivalCourse`: the Survival course's file (a test passes a variant); it is not in `TRACKS`, so the race menu never lists it. */
  constructor(host: RaceHost, survivalCourse: unknown = HAVANA) {
    this.host = host;
    this.survivalJson = survivalCourse;
    const own = parseTrack(survivalCourse);
    this.survivalId = own.id;
    const menu = TRACKS.map((json) => parseTrack(json));
    const summary = (t: TrackJson) => ({ id: t.id, name: t.name, blurb: t.blurb });
    this.courses = menu.map(summary);
    this.survivalCourses = [own, ...menu].filter((t) => t.survival).map(summary);
  }

  /** The next Survival run (and a lobby) is on course `id`; false when Survival is not played on it. */
  pickSurvivalCourse(id: string): boolean {
    if (!this.survivalCourses.some((c) => c.id === id)) return false;
    this.survivalId = id;
    return true;
  }

  /** The courses a host picks from (netplay's hosting panel reads them before race mode is on): the race menu's, and the ones Survival is played on. */
  courseMenu(): CourseMenu {
    return { courses: this.courses, survival: this.survivalCourses };
  }

  /** A bench-only course (`?bench=strip`): found by its id like the off-menu ones, listed nowhere, replaced by the next call. */
  loadBenchCourse(json: unknown): void {
    this.benchJson = json;
    this.tracks.delete(parseTrack(json).id);
  }
  private benchJson: unknown = null;
  /** The scenery arm of a bench page's `?scenery=` (`enterBenchScene`): how the next course is dressed (`placeCourse`). Nothing else writes it. */
  scenery: SceneryArm = SCENERY_ARM.on;

  /** The loaded course's solid props on a grid for a pursuit to bend round (built once per course); null off a course. */
  courseObstacles(): Obstacles | null {
    if (!this.track) return null;
    if (this.obstaclesOf !== this.colliders) {
      this.obstacles = new Obstacles(this.colliders, this.knocked);
      this.obstaclesOf = this.colliders;
    }
    return this.obstacles;
  }

  /** The loaded course's low things a runner of the open world gets over; null off a course. */
  courseHurdles(): Hurdles | null {
    return this.track ? new Hurdles(this.colliders, this.placed, this.knocked) : null;
  }

  /** Survival's hunters on the loaded course for the open world's police: `units` cars after `racers` hunted, in a list of their own. Null on a course with no survival anchors. */
  courseHunters(racers: number, units: number): HunterBrain | null {
    return this.track?.survival ? new HunterBrain(this.track, this.colliders, racers, racers, units, this.seed, this.knocked) : null;
  }

  /** The loaded course's solids for the spectator cams' sight lines (built once per course); null off a race. */
  courseSight(): Sight | null {
    if (!this.track) return null;
    const sight = raceSight(this.track, this.placed);
    if (this.sightStale) sightPosts(sight, this.colliders, this.knocked);
    this.sightStale = false;
    return sight;
  }

  /** Where placement `index` stands (m, plan) and how high its top is (m, world), null when it is no post. */
  postAt(index: number): { x: number; z: number; top: number } | null {
    const p = this.placed[index];
    return p === undefined || postOf(p.prefab, p.style) === undefined ? null : { x: p.x, z: p.z, top: p.y + PREFABS[p.prefab].size[1] * p.sy };
  }

  /** The loaded course's bounds (m); null off a race. */
  courseBounds(): Track["bounds"] | null {
    return this.track?.bounds ?? null;
  }

  /**
   * Metres of the race car `i` has left on the lap that ends it (a lap race, the car racing, past the line once, on the last lap);
   * NaN otherwise: before then, finished or out, a car that is no racer, and Survival, which has no laps.
   */
  lastLapLeft(i: number): number {
    const s = this.session;
    const c = s && this.entrants[i] ? s.cars[this.rowOf[i]!] : undefined;
    if (!s || !c || s.endless || s.phase !== "racing" || c.status !== "racing" || !c.armed || c.lap !== s.laps - 1) return NaN;
    return s.laps * s.track.length - c.progress;
  }

  /**
   * The point `behind` m before the finish line on the road's run-in and `margin` m outside its edge on `side` (-1 or 1: the road's two
   * sides), on the ground there, into `out`. False off a course.
   */
  roadsideAt(behind: number, side: number, margin: number, out: THREE.Vector3): boolean {
    const tr = this.track;
    if (!tr) return false;
    const p = pointOn(tr.path, tr.length - behind, _roadPt);
    const lateral = (p.half + margin) * side;
    out.x = p.x + p.tz * lateral;
    out.z = p.z - p.tx * lateral;
    const ground = tr.ground().heightAt(out.x, out.z, p.y + 1);
    out.y = ground === NO_FLOOR ? p.y : ground;
    return true;
  }


  /**
   * Player plus `aiCount` cars; ids are car indices, this browser's car is `self` (0). Cars seated by
   * `setSeats` are network peers' (`remote`); the AI fills the rest, each rolling its aggression in [0, slider].
   * Spectate (`options.spectate`): this browser's car is one more AI racer, so there is no player car.
   */
  protected field(): Entrant[] {
    let n = this.survival ? 1 : this.rules.aiCount + 1;
    for (const id of this.seats.keys()) n = Math.max(n, id + 1);
    this.host.setPolice(n, 0);
    this.host.setCarCount(n);
    const cars = this.host.live();
    this.seed++;
    this.look = (Math.random() * 0x100000000) >>> 0;
    return cars.map((car, i): Entrant => {
      if (i === this.self && (this.survival || !this.rules.spectate)) return { id: i, name: this.playerName, kind: "player", aggression: 0 };
      const peer = this.seats.get(i);
      if (peer !== undefined) return { id: i, name: peer, kind: "remote", aggression: 0 };
      return { id: i, name: car.paint.name, kind: "ai", aggression: fieldAggression(this.rules.aggression, this.seed, i) };
    });
  }

  /**
   * The seed car `slot`'s rival spray is drawn from (`RivalLooks.of`): this field's `look` while the slot is an AI racer of a live,
   * non-survival race, else null. AI racers only: the player's, a netplay peer's, the cops' and the traffic cars never wear one.
   */
  rivalSeed(slot: number): number | null {
    return this.active && this.session !== null && !this.survival && this.entrants[slot]?.kind === "ai" ? this.look : null;
  }

  /** Single race: the AI field in car order, then the network peers, this browser's car (if it races) at the back. */
  protected defaultGrid(): number[] {
    const ai = this.entrants.filter((e) => e.kind === "ai").map((e) => e.id);
    const remote = this.entrants.filter((e) => e.kind === "remote").map((e) => e.id);
    return this.entrants[this.self]?.kind === "player" ? [...ai, ...remote, this.self] : [...ai, ...remote];
  }

  protected start(trackId: string, grid: readonly number[]): void {
    this.host.clear();
    const tr = this.load(trackId);
    // Quitting to the menu comes back to the course the player just raced; a campaign's rounds and a program's course are not the player's pick.
    if (!this.survival && !this.campaign && this.rules === this.options) {
      this.options.trackId = tr.id;
      if (!this.lapsPicked) this.options.laps = courseLaps(tr.id);
    }
    const sv = this.survival ? tr.survival : null;
    if (this.survival && !sv) throw new Error(`${tr.id} has no survival anchors`);
    const racers = this.entrants.length;
    const traffic = !sv && tr.json.traffic ? new TrafficBrain(tr, racers, this.seed) : null;
    const tcount = traffic ? Math.min(traffic.count, MAX_CARS - racers) : 0;
    this.traffic = tcount > 0 ? traffic : null;
    this.policeFrom = racers + tcount;
    const pcount = sv ? huntUnits(this.entrants.filter((e) => e.kind !== "ai").length, MAX_CARS - this.policeFrom) : this.rules.police ? Math.min(POLICE_CAP, MAX_CARS - this.policeFrom) : 0;
    this.host.setPolice(this.policeFrom, pcount);
    this.host.setCarCount(this.policeFrom + pcount);
    this.grid = [...grid];
    const ordered = this.grid.map((id) => this.entrants[id]!);
    // A program that names no laps (a weak public host's) leaves the count to the player or the course.
    const laps = !this.lapsPicked && this.program?.laps === undefined ? courseLaps(tr.id) : this.rules.laps;
    this.session = new RaceSession(tr, ordered, { laps, noReset: sv ? true : this.rules.noReset, survival: sv ? SURVIVAL : undefined, bustRespawns: !sv && this.rules.bustRespawns === true });
    this.session.about = { cars: this.snaps, solidAt: (x, y, z) => solidNear(this.colliders, x, y, z, SPOT_ROOM) };
    this.brain = new RaceBrain(tr, racers);
    this.brain.guarded = this.policeFrom;
    this.police = sv ? new HunterBrain(tr, this.colliders, racers, this.policeFrom, pcount, this.seed, this.knocked) : pcount > 0 ? new PoliceBrain(tr, this.brain, this.policeFrom, pcount, this.seed, Uint8Array.from(this.entrants, (e) => (e.kind === "remote" ? 1 : 0))) : null;
    const n = this.policeFrom + pcount;
    while (this.snaps.length < n) this.snaps.push(blankAiCar(this.snaps.length));
    while (this.poses.length < racers) this.poses.push({ x: 0, z: 0, yaw: 0, vx: 0, vz: 0, alive: true });
    this.snaps.length = n;
    this.poses.length = racers;
    const cars = this.host.live();
    this.dormant.fill(0);
    this.deadFor.fill(0);
    this.bubbleAcc = 0;
    if (this.traffic) {
      for (const [k, spot] of this.traffic.spawns().slice(0, tcount).entries()) {
        const car = cars[racers + k]!;
        car.group.visible = true;
        this.place(car, spot.x, spot.z, spot.yaw, spot.y);
        this.traffic.setClass(racers + k, classStats(carClass(car)));
      }
    }
    for (let i = this.policeFrom; i < n; i++) {
      this.putAway(i, cars[i]!);
      this.police!.setClass(i, classStats(carClass(cars[i]!)));
    }
    // A Survival run seats its humans abreast at the start (`humanSlot`); a car no human drives (a peer left its place) is put away.
    let human = 0;
    for (const [k, id] of this.grid.entries()) {
      this.rowOf[id] = k;
      const car = cars[id]!;
      if (sv && this.entrants[id]!.kind === "ai") {
        this.putAway(id, car);
        continue;
      }
      const slot = sv ? { ...humanSlot(sv.start, human++, sv.seats), y: 0 } : tr.gridSlot(k);
      this.place(car, slot.x, slot.z, slot.yaw, slot.y);
      this.brain!.setAggression(id, this.entrants[id]!.aggression);
      this.brain!.setDifficulty(id, this.rules.aiDifficulty);
      this.held[id] = idleDrive();
      this.brain!.setClass(id, classStats(carClass(car)));
    }
    if (this.police instanceof HunterBrain) {
      this.police.launch(this.patrolWorld);
      this.bestBefore = loadBest(tr.id);
      this.run = null;
      this.pack = null;
    }
    this.seg.fill(-1);
    this.flipFor.fill(0);
    this.stillFor.fill(0);
    this.markTime.fill(0);
    this.markProgress.fill(0);
    this.copTime.fill(-1);
    this.resetProps();
    this.overFor = 0;
    this.ended.clear();
    this.menu = null;
    const seat = this.host.seat;
    if (this.entrants[this.self]?.kind === "player") {
      this.spectating = false;
      seat.focus(this.self);
      seat.mode = "drive";
      seat.boost = 1;
    } else {
      // Spectator race: no car of ours; the camera follows pole (Q/E, LB/RB, standings switch cars).
      this.spectating = true;
      seat.focus(this.grid[0]!);
    }
    this.host.setPaused(false);
    this.recorder.begin(tr.id, HANDLING.realism, this.host.bleeds(), racers, (i) => this.entrants[i]?.name ?? TRAFFIC_NAME, this.look);
    // Tens of MB, which a guest would never use.
    if (this.host.runsCars()) this.recorder.reserve(cars);
  }

  /** Every knocked prop back on its spot for the rules (a race start, each highlight clip; the drawn ones go back with the scene's `clear`). */
  resetProps(): void {
    for (let i = 0; i < this.knocked.length; i++) if (this.knocked[i] === 1) this.countMend(i);
    this.knocked.fill(0);
    this.solids.standPosts();
    this.propsMoved();
  }

  private countMend(i: number): void {
    this.repairs[i] = (this.repairs[i]! + 2) & ~TAKEN_AWAY;
  }

  /** Prop `i`, off its spot or leaning, stands there whole again, the same on host and guest; `swing`: drawn swinging up. A host asks `canStand` first. */
  mend(i: number, swing = true): void {
    const { solids } = this;
    const slot = solids.posts?.slotOf(i) ?? -1;
    if (this.knocked[i] === 1) this.countMend(i);
    else if (slot < 0 || !solids.posts!.leans(slot)) return;
    this.knocked[i] = 0;
    if (slot >= 0) {
      solids.posts!.leanTo(slot, 0, 0, 0);
      solids.fellPost(slot, true);
      if (solids.rasterShort) solids.rasterBuilt = false;
    }
    this.dropRow(i);
    this.host.mendProp(i, swing);
    this.hydrants?.mend(i);
    this.propsMoved();
  }

  /** Prop `i`, off its spot, in nobody's hands and on no hook, is taken away: down, drawn no more and in nobody's reach until `mend`. */
  takeAway(i: number): void {
    this.repairs[i] = this.repairs[i]! | TAKEN_AWAY;
    // Its row would have the bin brought back to where it lay.
    this.dropRow(i);
    this.host.takePropAway(i);
    this.propsSerial++;
  }

  private isPassing(i: number): boolean {
    return PREFABS[this.placed[i]!.prefab].passing === true;
  }

  /** The props brought only for a while (`PrefabSpec.passing`), in the course's order. */
  passing(): number[] {
    return Array.from(this.placed, (_, i) => i).filter((i) => this.isPassing(i));
  }

  /** Prop `i`, standing or not, is taken away (`takeAway`). */
  takeAwayWhole(i: number): void {
    this.takeProp(i);
    this.takeAway(i);
  }

  private dropRow(i: number): void {
    const row = this.moved.find(i);
    if (row >= 0) this.moved.remove(row);
  }

  /** Every prop that is off its spot or leaning and is somebody's to mend, by number, into `out`; how many. */
  broken(out: Int32Array): number {
    const { knocked } = this;
    const { posts } = this.solids;
    let count = 0;
    for (let i = 0; i < knocked.length; i++) if (knocked[i] === 1 && !this.isPassing(i)) out[count++] = i;
    if (posts !== null) for (let slot = 0; slot < posts.count; slot++) if (posts.leans(slot) && knocked[posts.prop[slot]!] === 0) out[count++] = posts.prop[slot]!;
    return count;
  }

  isTakenAway(i: number): boolean {
    return (this.repairs[i]! & TAKEN_AWAY) !== 0;
  }

  /** Whether prop `i` is in somebody's hands or on a hook. */
  isHeld(i: number): boolean {
    const row = this.moved.find(i);
    return (row >= 0 && this.moved.who[row]! < MAX_CARS) || this.host.hooked(i);
  }

  /** How far (m) prop `i` reaches from its middle while it stands. */
  reachOf(i: number): number {
    const { prefab, sx, sz } = this.placed[i]!;
    return PREFABS[prefab].foot * Math.max(sx, sz);
  }

  /** Whether prop `i` can stand on its spot: it is in nobody's hands and on no hook, and no car, body or player on foot is there. */
  canStand(i: number): boolean {
    if (this.isHeld(i)) return false;
    return !this.colliders.some((c) => c.index === i && (this.carOn(c) || this.host.someoneAt((x, y, z, lies) => inTheWay(c, x, y, z, lies))));
  }

  private carOn(c: PropCollider): boolean {
    const isWide = c.hx >= c.hz;
    const long = Math.max(c.hx, c.hz);
    const alongX = isWide ? detCos(c.yaw) : detSin(c.yaw);
    const alongZ = isWide ? -detSin(c.yaw) : detCos(c.yaw);
    const reads = Math.ceil(long / CAR_READ);
    for (const car of this.host.live()) {
      const { y } = car.group.position;
      if (car.stored || car.vaporized || y > c.top || y + CAR_TALL < c.base) continue;
      for (let read = -reads; read <= reads; read++) {
        const out = (long * read) / reads;
        if (carGap(car, c.x + alongX * out, c.z + alongZ * out) < Math.min(c.hx, c.hz) + CAR_CLEAR) return true;
      }
    }
    return false;
  }

  /** Every prop that is off its spot, taken away or leaning stands up again, but those that cannot now (`canStand`). */
  mendAll(): void {
    const { posts } = this.solids;
    for (let i = 0; i < this.knocked.length; i++) {
      const slot = posts?.slotOf(i) ?? -1;
      if ((this.knocked[i] === 1 || (slot >= 0 && posts!.leans(slot))) && this.canStand(i)) this.mend(i);
    }
  }

  /** `note` hears of each pole that carries power: where it stands, and whether it is down. */
  forPoles(note: (x: number, z: number, isDown: boolean) => void): void {
    for (let at = 0; at < this.poles.length; at++) {
      const index = this.poles[at]!;
      note(this.placed[index]!.x, this.placed[index]!.z, this.knocked[index] === 1);
    }
  }

  /** Whether prop `index` carries a block's power. */
  isPole(index: number): boolean {
    return this.placed[index]?.prefab === PREFAB.utilityPole;
  }

  /** The lamps where `isDark` says so are out, until told again. */
  darken(isDark: DarkAt): void {
    this.isDark = isDark;
    this.art?.darken(isDark);
  }

  /** `told` hears of every post of the course that is broken (its number among the props) or stands again. */
  followPosts(told: (index: number, broken: boolean) => void): void {
    this.art?.props.followers.push((index, _by, broken) => told(index, broken));
  }

  /** The traffic signals drawn on the course's signal poles go where their poles do: `move(head, by, broken)`, a head for every pole in the course's order. */
  followSignals(move: (head: number, by: THREE.Matrix4 | null, broken: boolean) => void): void {
    const heads = new Map<number, number>();
    for (let index = 0; index < this.placed.length; index++) if (this.placed[index]!.style === SIGNAL_POST_STYLE) heads.set(index, heads.size);
    this.art?.props.followers.push((index, by, broken) => {
      const head = heads.get(index);
      if (head !== undefined) move(head, by, broken);
    });
  }

  /** The course's loose dressing, once a drawn frame: the posts that lean sway to rest. Every car through a bush or flower bed of the course puffs it; its leaves in the air age by `dt` s (`density`: the fx density). */
  foliageFrame(cars: readonly DeformableCar[], dt: number, density: number): void {
    this.art?.foliage.frame(cars, dt, density);
    this.art?.props.frame(dt);
  }

  /**
   * Car `i`'s road projection hint as a keyframe held it (`MEMORY` doubles at `at` in `mem`, the order `CourseMemory.recall`
   * writes): what a highlight replay's car must carry on from its record, not forget.
   */
  remember(i: number, mem: Float64Array, at: number): void {
    this.seg[i] = mem[at]!;
  }

  /**
   * The props a keyframe held knocked (bit q of byte b: prop 8b + q): any not yet knocked here is now, toppled where it
   * stood (its flight in the live race is not carried), so a replay's cars meet the props the live ones met.
   */
  knockTo(bits: Uint8Array): void {
    for (let i = 0; i < this.knocked.length; i++) {
      if (!holds(bits, i) || this.knocked[i]) continue;
      this.fell(i);
      this.host.knockProp(i, -1, 0, 0, 0);
      if (this.isPassing(i)) this.host.takePropAway(i);
    }
  }

  /** The course in play, null while none is laid out. */
  get course(): Track | null {
    return this.track;
  }

  /** The course's placed props: a new list for each course. */
  get props(): readonly Placed[] {
    return this.placed;
  }

  /** Prop `i` is off its spot for the rules; the art hears of it from the caller. */
  private fell(i: number): void {
    this.knocked[i] = 1;
    this.propsMoved();
    const post = this.solids.posts?.slotOf(i) ?? -1;
    if (post >= 0) this.solids.fellPost(post);
  }

  writeProps(w: Writer): void {
    writeCourseKey(w, this.knocked, this.solids.posts);
    this.moved.write(w);
    writeRepairs(w, this.knocked, this.repairs);
  }

  /** `NetRace.hearProps`. */
  hearProps({ knocked, leans }: CourseKey, moved = NONE_MOVED, fresh = false, repairs = NO_REPAIRS): void {
    const n = this.knocked.length;
    // Another build's course: nothing of it fits here.
    if (knocked.length !== (n + 7) >> 3) return;
    const { posts } = this.solids;
    for (let i = 0; i < n; i++) {
      const here = this.repairs[i]!;
      const there = repairs.get(i) ?? 0;
      const isDown = holds(knocked, i);
      // Down on both, yet it stood there in between: from its spot it falls again.
      const stood = here !== there && (here | TAKEN_AWAY) !== there;
      if (this.knocked[i] === 1 && (!isDown || stood)) this.mend(i, fresh && !isDown);
      if (isDown) this.hearDown(i, there, fresh, moved);
    }
    // A full list leaves leaning posts out: one missing from it says nothing.
    if (posts !== null && leans.length < MAX_LEANS * LEAN_ROW) for (let slot = 0; slot < posts.count; slot++) if (posts.leans(slot) && !holds(knocked, posts.prop[slot]!) && !named(leans, posts.prop[slot]!)) this.mend(posts.prop[slot]!, fresh);
    this.leanTo(leans, false);
    this.moved.copy(moved);
  }

  /** Client: prop `i` is off its spot on the host, `word` its `Repairs` there. */
  private hearDown(i: number, word: number, fresh: boolean, moved: MovedProps): void {
    if (PREFABS[this.placed[i]!.prefab].body !== "knock" && (this.solids.posts?.slotOf(i) ?? -1) < 0) return;
    const isAway = (word & TAKEN_AWAY) !== 0;
    if (this.knocked[i] === 0) {
      // One the table has is put where it says, and one taken away is nowhere: no car sent it.
      if (isAway || moved.find(i) >= 0) this.fell(i);
      else this.flyFrom(i);
      if (fresh && !isAway) this.hydrants?.burst(i);
    }
    if (word === this.repairs[i]) return;
    this.repairs[i] = word;
    if (isAway) this.takeAway(i);
  }

  /** Client: prop `i` was knocked on the host: it flies as the nearest car drawn here would send it, or topples where it stood when none is near (a guest who joined after). */
  private flyFrom(i: number): void {
    this.fell(i);
    const p = this.placed[i]!;
    const cars = this.host.live();
    let car = -1;
    let gap = KNOCKER_NEAR;
    for (let c = 0; c < cars.length; c++) {
      const at = cars[c]!.group.position;
      const d = hypot2(at.x - p.x, at.z - p.z);
      if (d >= gap || Math.abs(at.y - p.y) > KNOCKER_NEAR) continue;
      gap = d;
      car = c;
    }
    if (car < 0) {
      this.host.knockProp(i, -1, 0, 0, 0);
      return;
    }
    const v = cars[car]!.velocity;
    const speed = hypot2(v.x, v.z);
    if ((this.solids.posts?.slotOf(i) ?? -1) >= 0) this.host.knockProp(i, car, v.x, postLift(speed), v.z, BUMPER_UP);
    else this.host.knockProp(i, car, v.x * 1.1, propLift(speed), v.z * 1.1);
  }

  /** The posts a keyframe held leaning (`LEAN_ROW` numbers each: prop, lean, bending), leaning here as they did; what is no standing post of this course is passed over. `settled`: drawn there at once, not easing there. */
  leanTo(leans: Float32Array, settled = true): void {
    const { posts } = this.solids;
    if (posts === null) return;
    for (let at = 0; at < leans.length; at += LEAN_ROW) {
      const index = leans[at]!;
      const slot = posts.slotOf(index);
      if (slot < 0 || this.knocked[index] === 1 || (posts.leanX[slot] === leans[at + 1] && posts.leanZ[slot] === leans[at + 2] && posts.bent[slot] === leans[at + 3])) continue;
      posts.leanTo(slot, leans[at + 1]!, leans[at + 2]!, leans[at + 3]!);
      this.propsSerial++;
      this.art?.props.lean(index, leans[at + 1]!, leans[at + 2]!, settled);
    }
  }

  /** Solid prop `index` stands on its spot, or is not there (yet): then no car meets it. */
  propStands(index: number, stands: boolean): void {
    for (let k = 0; k < this.colliders.length; k++) if (this.colliders[k]!.index === index) this.solids.standPrism(this.walls.length + k, stands);
  }

  /** Whether a prop of kind `prefab` stands on its spot within `reach` m of (x, z): there, and not knocked over. From the course's end, where the things of the block party are. */
  hasStanding(prefab: PrefabId, x: number, z: number, reach: number): boolean {
    for (let i = this.placed.length - 1; i >= 0; i--) {
      const prop = this.placed[i]!;
      if (prop.prefab === prefab && this.knocked[i] === 0 && hypot2(prop.x - x, prop.z - z) <= reach) return true;
    }
    return false;
  }

  /** Whether car contact has knocked placed prop `i` off its spot. */
  propKnocked(i: number): boolean {
    return this.knocked[i] === 1;
  }

  /** Knockable prop `i` leaves its spot in a player's hands, marked as a car's hit marks one; one already off it stays so. Who has it goes in `moved`, and `tellMoved` tells both. */
  takeProp(i: number): void {
    if (this.knocked[i] === 1) return;
    this.knocked[i] = 1;
    this.recorder.knock(i, -1);
  }

  /** Knockable prop `i` is tied to a hook's cable, which pulls it off its spot (the dummies' world draws that): marked as a car's hit marks one, and the guests are told. */
  hookProp(i: number): void {
    if (this.knocked[i] === 1) return;
    this.takeProp(i);
    this.propsSerial++;
  }

  /** The player's `blow` from (x, z), his feet at `feet` m, along (dirX, dirZ): the nearest standing knockable prop in reach and arc is knocked off its spot as a car's hit marks it, and flung along the blow. Its index, -1 for none. */
  punchProp(x: number, feet: number, z: number, dirX: number, dirZ: number, blow: Blow): number {
    let best = -1;
    let bestGap = Infinity;
    for (let k = 0; k < this.colliders.length; k++) {
      const c = this.colliders[k]!;
      if (c.body !== "knock" || this.knocked[c.index] === 1) continue;
      const gap = punchGap(x, z, dirX, dirZ, c.x, c.z, c.base - feet, blow.reach);
      if (gap < 0 || gap >= bestGap) continue;
      bestGap = gap;
      best = c.index;
    }
    if (best < 0) return -1;
    this.knocked[best] = 1;
    this.propsSerial++;
    this.recorder.knock(best, -1);
    this.host.knockProp(best, -1, dirX * blow.speed, 1, dirZ * blow.speed);
    return best;
  }

  /** What the thing `solidMet` found last is made of. */
  solidMaterial: MaterialId = MAT.TRACK_WALL;

  /** How far (m) along `ray` the nearest prop that stands fast (a post, a tree, a wall's piece) nearer than `limit` m is, Infinity for none; one the ray starts in is none. For a blow's short reach: it goes along the ray by `SOLID_STEP`. */
  solidMet(ray: LookRay, limit: number): number {
    let nearest = Infinity;
    for (let k = 0; k < this.colliders.length; k++) {
      const c = this.colliders[k]!;
      if (c.body !== "solid" || c.prefab === null || c.prefab === PREFAB.invisibleWall) continue;
      const size = c.kind === "circle" ? c.r : hypot2(c.hx, c.hz);
      if (hypot2(c.x - ray.eyeX, c.z - ray.eyeZ) > size + limit || colliderGap(c, ray.eyeX, ray.eyeZ) === 0) continue;
      for (let along = SOLID_STEP; along < Math.min(limit, nearest); along += SOLID_STEP) {
        const y = ray.eyeY + along * ray.dirY;
        if (y < c.base || y > c.top || colliderGap(c, ray.eyeX + along * ray.dirX, ray.eyeZ + along * ray.dirZ) > 0) continue;
        nearest = along;
        this.solidMaterial = PREFABS[c.prefab].material;
      }
    }
    return nearest;
  }

  /** A bullet's ray against the standing knockable props: the nearest whose column (0.35 m round, 1.2 m tall) the ray meets nearer than `limit` m is knocked at (vx, 1, vz) as a punch knocks one; how far along the ray it stood, Infinity for none. */
  shootProp(ray: LookRay, limit: number, vx: number, vz: number): number {
    const best = this.nearestProp(ray, limit);
    if (best < 0) return Infinity;
    this.knocked[best] = 1;
    this.propsSerial++;
    this.recorder.knock(best, -1);
    this.host.knockProp(best, -1, vx, 1, vz);
    return this.propAlong;
  }

  /** How far along `ray` the nearest standing knockable prop nearer than `limit` m is (`shootProp`'s test), Infinity for none; nothing is knocked. */
  propMet(ray: LookRay, limit: number): number {
    return this.nearestProp(ray, limit) < 0 ? Infinity : this.propAlong;
  }

  /** How far along the last ray `nearestProp` found its prop (m). */
  private propAlong = 0;

  /** The index of the nearest standing knockable prop whose column the ray meets nearer than `limit` m (its distance in `propAlong`), -1 for none. */
  private nearestProp(ray: LookRay, limit: number): number {
    const flat = ray.dirX * ray.dirX + ray.dirZ * ray.dirZ;
    if (flat < 1e-9) return -1;
    let best = -1;
    let bestAlong = limit;
    for (let k = 0; k < this.colliders.length; k++) {
      const c = this.colliders[k]!;
      if (c.body !== "knock" || this.knocked[c.index] === 1) continue;
      const along = ((c.x - ray.eyeX) * ray.dirX + (c.z - ray.eyeZ) * ray.dirZ) / flat;
      if (along <= 0 || along >= bestAlong) continue;
      if (hypot2(ray.eyeX + ray.dirX * along - c.x, ray.eyeZ + ray.dirZ * along - c.z) > 0.35) continue;
      const up = ray.eyeY + ray.dirY * along - activeGround().heightAt(c.x, c.z);
      if (up < 0 || up > 1.2) continue;
      best = c.index;
      bestAlong = along;
    }
    this.propAlong = bestAlong;
    return best;
  }

  /** Where car `k` stands in the lobby: abreast on the course's start anchor like a hosted Survival run's humans (a course without one: its grid). */
  private lobbySlot(k: number): { x: number; z: number; yaw: number; y: number } {
    const tr = this.track!;
    return tr.survival ? { ...humanSlot(tr.survival.start, k, tr.survival.seats), y: 0 } : tr.gridSlot(k);
  }

  /** Lobby: car `id` back at its spawn, repaired (`place` dresses it afresh), upright and at rest; `midPlay`: with the others driving, so at the next spawn nobody stands on or drives at. */
  protected placeLobby(id: number, midPlay = false): void {
    const car = this.host.live()[id];
    if (!car || !this.track || this.freeDrivers?.owns(id)) return;
    car.stored = false;
    let slot = this.lobbySlot(id);
    for (let next = 1; midPlay && next < LOBBY_SPAWNS && (this.carNear(id, slot.x, slot.z, ON_SPAWN) || this.carDrivesBy(id, slot.x, slot.z)); next++) slot = this.lobbySlot((id + next) % LOBBY_SPAWNS);
    car.group.visible = true;
    this.place(car, slot.x, slot.z, slot.yaw, slot.y);
  }

  /**
   * Car `id` fresh (repaired, at rest, drawn) on the road nearest (`x`, `z`), facing along it the way nearer `facing` (rad), clear of the other cars and of
   * the course's solids (`roadSpotNear`). False with no course loaded or no clear spot near.
   */
  placeNear(id: number, x: number, z: number, facing: number): boolean {
    const car = this.host.live()[id];
    if (!car || !this.track) return false;
    const isTaken = (sx: number, sz: number): boolean => this.carNear(id, sx, sz);
    const isDangerous = (sx: number, sz: number): boolean => isTaken(sx, sz) || this.carDrivesBy(id, sx, sz);
    // In a busy street every spot may be on somebody's way: then the nearest one nobody stands on.
    if (!roadSpotNear(this.track, x, z, facing, this.colliders, isDangerous, this.nearSpot) && !roadSpotNear(this.track, x, z, facing, this.colliders, isTaken, this.nearSpot)) return false;
    car.stored = false;
    car.group.visible = true;
    this.place(car, this.nearSpot.x, this.nearSpot.z, this.nearSpot.yaw, this.nearSpot.y);
    return true;
  }

  private readonly nearSpot: RoadSpot = { x: 0, z: 0, y: 0, yaw: 0 };

  /** Whether a car but `id` (drawn, not blown away) stands within `CAR_GAP` m of (`x`, `z`): a car put there would be in it. */
  carNear(id: number, x: number, z: number, gap = CAR_GAP): boolean {
    const cars = this.host.live();
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i]!;
      if (i === id || !car.group.visible || car.vaporized) continue;
      if (hypot2(car.group.position.x - x, car.group.position.z - z) < gap) return true;
    }
    return false;
  }

  /** Whether a car but `id` drives through (`x`, `z`) in the next `DRIVES_BY_SECONDS`, if it goes on as it goes. */
  private carDrivesBy(id: number, x: number, z: number): boolean {
    const cars = this.host.live();
    for (let i = 0; i < cars.length; i++) {
      const { group, velocity, stored } = cars[i]!;
      const speed = hypot2(velocity.x, velocity.z);
      if (i === id || stored || speed < 1) continue;
      const dx = x - group.position.x;
      const dz = z - group.position.z;
      const ahead = (dx * velocity.x + dz * velocity.z) / speed;
      if (ahead > 0 && ahead < speed * DRIVES_BY_SECONDS + CAR_GAP && Math.abs(dx * velocity.z - dz * velocity.x) / speed < DRIVES_BY) return true;
    }
    return false;
  }

  /** Lobby: every car back at its spawn and every knocked prop back on its spot (the drawn ones go back with the scene's `clear`). */
  protected lobbyScene(): void {
    for (let i = 0; i < this.host.live().length; i++) this.placeLobby(i);
    this.resetProps();
    // Not in `resetProps`: a highlight clip calls that, and hands go on holding what they hold.
    this.moved.count = 0;
  }

  /** The field parked for the menu: on the race's grid, or (the Survival menu) abreast on the Survival course's start like the run's. */
  protected park(): void {
    const tr = this.load(this.survival ? this.survivalId : this.rules.trackId);
    this.entrants = this.field();
    this.grid = this.defaultGrid();
    const cars = this.host.live();
    for (const [k, id] of this.grid.entries()) {
      this.rowOf[id] = k;
      const slot = this.survival ? this.lobbySlot(k) : tr.gridSlot(k);
      this.place(cars[id]!, slot.x, slot.z, slot.yaw, slot.y);
    }
  }

  /** Build (or reuse) the course: art, colliders, sky, fog, far plane, ground. */
  protected load(trackId: string): Track {
    if (this.track?.id === trackId) return this.track;
    this.unload();
    let tr = this.tracks.get(trackId);
    if (!tr) {
      const json = [...TRACKS, this.survivalJson, ...OFF_MENU, ...(this.benchJson ? [this.benchJson] : [])].find((j) => parseTrack(j).id === trackId) ?? TRACKS[0]!;
      tr = new Track(json);
      this.tracks.set(trackId, tr);
    }
    this.track = tr;
    const course = placeCourse(tr, this.scenery, this.host.drawsFar(tr.id));
    this.placed = course.placed;
    this.poles = this.placed.flatMap(({ prefab }, index) => (prefab === PREFAB.utilityPole ? [index] : []));
    this.colliders = propColliders(this.placed);
    this.walls = wallColliders(tr);
    this.solids = solidsOf(this.walls, this.colliders);
    armSolids(this.solids);
    this.knocked = new Uint8Array(this.placed.length);
    this.repairs = new Uint8Array(this.placed.length);
    this.propsMoved();
    // The race's own sky and fog stand before its art lights the scene (`WorldStage.look` recolours them, so they must not be the sandbox's, kept whole for `exit`); the time of day recolours them after.
    const env = tr.json.environment;
    const sky = new THREE.Color(env.sky);
    this.host.scene.background = sky;
    this.host.scene.fog = new THREE.FogExp2(sky.getHex(), env.fog);
    this.art = this.host.buildArt(tr, this.placed, course.drawn, this.scenery);
    if (this.art) {
      this.host.scene.add(this.art.group);
      this.art.setTrackDebug(this.trackDebug);
      if (this.isDark !== null) this.art.darken(this.isDark);
    }
    this.host.view.author(env.far, env.fog);
    this.host.setTimeOfDay(this.rules.timeOfDay);
    setGround(tr.ground());
    // Tyre marks cover the course instead of the sandbox disc.
    const b = tr.bounds;
    this.host.markBounds(b.minX, b.minZ, b.maxX, b.maxZ);
    this.seg.fill(-1);
    // Made here, not by the first look a camera takes along it: about 10 ms in a race's first frame.
    raceSight(tr, this.placed);
    return tr;
  }

  /** The Track debug view (node indices, checkpoint gates); kept across courses. */
  setTrackDebug(on: boolean): void {
    this.trackDebug = on;
    this.art?.setTrackDebug(on);
  }

  protected unload(): void {
    this.secretOut = false;
    this.host.setTimeOfDay(null);
    if (this.art) {
      this.host.scene.remove(this.art.group);
      this.host.retireArt(this.art);
    }
    this.art = null;
    this.track = null;
    this.moved.count = 0;
    this.placed = [];
    this.knocked = new Uint8Array(0);
    this.colliders = [];
    this.walls = [];
    this.solids = solidsOf([], []);
    armSolids(null);
    setGround(null);
    this.host.markBounds(-48, -48, 48, 48);
  }

  /** Handle the rules' events: respawn teleports, the dead menu, the end. */
  protected drain(): void {
    const s = this.session;
    if (!s) return;
    const cars = this.host.live();
    const events = s.events();
    for (let n = 0; n < events.length; n++) {
      const e = events[n]!;
      if (e.type === "respawn") {
        const car = cars[e.id];
        if (!car) continue;
        // Back on the layer it was racing on (decks): the path height where it went down.
        const k = this.track!.project(e.x, e.z, this.seg[e.id]!, this.proj).k;
        if (e.keep) this.placeKeeping(car, e.x, e.z, e.yaw, this.track!.path.y[k]!);
        else this.place(car, e.x, e.z, e.yaw, this.track!.path.y[k]!);
        this.brain?.respawned(e.id, e.seg);
        this.police?.respawned?.(e.id, s.time);
        this.seg[e.id] = e.seg;
        this.flipFor[e.id] = 0;
        this.stillFor[e.id] = 0;
        this.markTime[e.id] = s.time;
        this.markProgress[e.id] = s.cars[this.rowOf[e.id]!]!.progress;
      } else if (e.type === "out" && e.id === this.self && this.entrants[this.self]?.kind === "player") {
        if (s.phase !== "finished") this.menu = "dead";
      } else if (e.type === "over") {
        this.overFor = 0;
        if (this.survival) this.settle(s);
        this.recorder.over();
        this.reelIfRecorded();
      }
    }
  }

  /** The recording ran out (`CrashRecorder.over`, then the steps it records on): the reel goes out. */
  protected reelIfRecorded(): void {
    if (!this.recorder.on) this.host.reelReady(this.recorder.ledger.kept, this.overFor);
  }

  /**
   * Traffic bubble round the observers (every racer still on track): cars far from all of them, dead
   * for a while, or off the end of an open street are put away; put-away cars wake on their lane
   * out of the local player's view.
   */
  protected bubble(): void {
    const traffic = this.traffic;
    if (!traffic) return;
    const cars = this.host.live();
    const racers = this.entrants.length;
    const observers = this.observers;
    observers.length = 0;
    for (let i = 0; i < racers; i++) {
      const st = this.session?.cars[this.rowOf[i]!]?.status;
      if (st === "racing" || st === "respawning") observers.push(this.snaps[i]!);
    }
    if (observers.length === 0) return;
    for (let i = racers; i < this.policeFrom; i++) {
      const car = cars[i]!;
      if (this.dormant[i]) {
        const spot = traffic.spawnPoint(i, observers, this.snaps, this.seen);
        if (!spot) continue;
        this.dormant[i] = 0;
        car.group.visible = true;
        this.place(car, spot.x, spot.z, spot.yaw, spot.y);
        traffic.respawned(i);
        // The next car woken this pass keeps clear of this one (`spawnPoint` reads the snaps, refreshed only at the next drive step).
        this.snaps[i]!.x = spot.x;
        this.snaps[i]!.z = spot.z;
        continue;
      }
      const p = car.group.position;
      let near = Infinity;
      for (let q = 0; q < observers.length; q++) near = Math.min(near, hypot2(observers[q]!.x - p.x, observers[q]!.z - p.z));
      if (near > DORMANT || this.deadFor[i]! > TRAFFIC_DEAD || traffic.atEnd(i, p.x, p.z)) this.putAway(i, car);
    }
  }

  /** Police patrol beat (`dt` s): knock-outs, wake-ups, pursuits, reinforcements and stakeouts (`PoliceBrain.update`). */
  protected patrol(dt: number): void {
    const police = this.police;
    const s = this.session;
    if (!police || !s) return;
    let lead = 0;
    for (let i = 0; i < this.entrants.length; i++) {
      const rec = s.cars[this.rowOf[i]!]!;
      this.hunt[i] = rec.status === "racing" ? 1 : 0;
      lead = Math.max(lead, rec.progress);
    }
    police.update(s.time, dt, this.snaps, this.hunt, lead, this.patrolWorld);
  }

  /** Park a traffic car off the course, hidden and still, until the bubble wakes it. */
  private putAway(i: number, car: DeformableCar): void {
    this.dormant[i] = 1;
    this.deadFor[i] = 0;
    car.spawnFacing(parkX(i), PARK_Z, 0, 0);
    car.group.visible = false;
    this.snaps[i]!.x = parkX(i);
    this.snaps[i]!.z = PARK_Z;
  }

  /** Whether car `slot` standing at (x, z) is put away (`putAway`: hidden where it waits): a replay of a clip that holds it keeps it hidden there until a keyframe puts it on the road (`ReplayScene.stored`). */
  stored(slot: number, x: number, z: number): boolean {
    return Math.abs(x - parkX(slot)) < 1 && Math.abs(z - PARK_Z) < 1;
  }

  /** True when (x, z) is inside the local camera's view (traffic never pops in there). */
  private readonly seen = (x: number, z: number, radius = 3): boolean => {
    const cam = this.host.camera;
    cam.updateMatrixWorld();
    this.viewProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewProj);
    _c.set(x, (this.track?.ground().heightAt(x, z) ?? 0) + 0.8, z);
    this.sphere.set(_c, radius);
    return this.frustum.intersectsSphere(this.sphere);
  };

  /**
   * True when a car at (x, z) cannot be seen from the local camera: `HIDE_MARGIN` m outside its view, or behind the course's
   * solids (terrain, buildings, props) from the eye to both its belly and its roof. What a Survival drop-in must satisfy.
   */
  private hidden(x: number, z: number): boolean {
    if (!this.seen(x, z, HIDE_MARGIN)) return true;
    const sight = this.courseSight();
    if (!sight) return false;
    const eye = this.host.camera.position;
    const y = (this.track?.ground().heightAt(x, z) ?? 0) + 0.4;
    return sightLine(sight, eye.x, eye.y, eye.z, x, y, z) < 0 && sightLine(sight, eye.x, eye.y, eye.z, x, y + 0.9, z) < 0;
  }

  /** A Survival run is over: its time, the best (kept when beaten) and why it ended. */
  protected settle(s: RaceSession): void {
    const me = s.cars[this.rowOf[this.self]!]!;
    // The team's run lasts until its last human falls; a lone player's is its own.
    const time = s.team() ? s.time : (me.outTime ?? s.time);
    const { best, isNew } = settleRun(this.bestBefore, time);
    if (isNew) saveBest(s.track.id, time);
    const cause = this.pack?.cause ?? (me.bustedAt != null ? "busted" : me.status === "out" ? "wrecked" : "ended");
    this.run = { time, best, isNew, cause, wrecked: this.pack?.wrecked ?? (this.police instanceof HunterBrain ? this.police.stats.disabled : 0) };
  }

  /** Survival's part of the HUD read model (null in a race). */
  protected survivalHud(): SurvivalHud | null {
    const s = this.session;
    if (!this.survival || !s) return null;
    const hunter = this.police instanceof HunterBrain ? this.police : null;
    return {
      cops: this.pack?.cops ?? hunter?.hunting ?? 0,
      wrecked: this.pack?.wrecked ?? hunter?.stats.disabled ?? 0,
      best: this.bestBefore,
      result: this.run,
    };
  }

  /** Spawn a car at (x, z) facing `yaw` (moving `speed` m/s that way), standing on the ground layer nearest `y`, dressed; `keepTorn`: what is off it stays where it lies (`spawnFacing`). */
  private place(car: DeformableCar, x: number, z: number, yaw: number, y: number, speed = 0, keepTorn = false): void {
    car.spawnFacing(x, z, yaw, speed, keepTorn);
    car.group.position.y = this.track ? this.track.ground().heightAt(x, z, y + 0.5) : 0;
    if (this.track) layOnGround(car);
    this.host.carStood(car);
    this.host.dress(car);
  }

  /**
   * The bench's scripted crash (`engine-bench.ts`): the first two cars of the grid put head-on on the start line, `gap` m apart (centre to
   * centre) and each driving at `speed` m/s toward the other, the second `offset` m to the first's right, whichever course it is. False when
   * there is no course or fewer than two cars on the grid.
   */
  crashAtStart(gap: number, speed: number, offset = 0): boolean {
    const track = this.track;
    const cars = this.host.live();
    if (!track || this.grid.length < 2) return false;
    const a = cars[this.grid[0]!];
    const b = cars[this.grid[1]!];
    if (!a || !b) return false;
    const s = track.gridSlot(0);
    const sin = detSin(s.yaw);
    const cos = detCos(s.yaw);
    this.place(a, s.x, s.z, s.yaw, s.y, speed);
    this.place(b, s.x + sin * gap + cos * offset, s.z + cos * gap - sin * offset, s.yaw + Math.PI, s.y, speed);
    return true;
  }

  /** The scratch a held reset captures a car's damage into (`placeKeeping`). */
  private readonly kept = new CarDamage();
  /** The racers' damage as the race ended: what the podium shows (`FinalDamage`). */
  protected readonly ended = new FinalDamage();

  /** Put a car at (x, z) facing `yaw` at rest with its damage as it is (`CarDamage.carry`). */
  private placeKeeping(car: DeformableCar, x: number, z: number, yaw: number, y: number, speed = 0): void {
    this.kept.carry(car, () => this.place(car, x, z, yaw, y, speed, true));
  }

  /** Car `id`, only drawn here while a host ran it, is this machine's to simulate: upright where it is, its damage and its forward speed kept. */
  takeOver(id: number): void {
    const car = this.host.live()[id];
    if (!car) return;
    const { x, y, z } = car.group.position;
    car.stored = false;
    this.placeKeeping(car, x, z, car.yaw, y, Math.max(0, car.velocity.dot(car.forward)));
  }

  /** This browser's driver has car `i` (its own car, in drive mode, not spectating); otherwise the race AI or a peer does. */
  protected seatDrives(i: number): boolean {
    const seat = this.host.seat;
    return this.entrants[i]?.kind === "player" && !this.spectating && seat.mode === "drive" && seat.carIndex === i;
  }

  /** A human has car `i`: this browser's driver (at the wheel or out walking) or a netplay peer (who can press R too). Only the AI needs the rules' automatic resets. */
  private humanDrives(i: number): boolean {
    return this.seatDrives(i) || this.host.afoot(i) || this.entrants[i]?.kind === "remote";
  }

  /** The race AI drives car `i`: an AI rival, or the player's car while its seat isn't driving and he is not out walking. */
  protected aiDrives(i: number): boolean {
    const kind = this.entrants[i]?.kind;
    return kind === "ai" || (kind === "player" && !this.seatDrives(i) && !this.host.afoot(i));
  }

  /** Cars the race AI drives that gained under `STALL_GAIN` m of track in the `STALL_WINDOW` s since they last gained that much ask for a respawn (a pin is met `STALL_WINDOW` s after its start, not up to twice that, as a fixed grid of windows would meet it); police cars out driving that stood still over it are put away (`copStalls`). */
  protected stalls(s: RaceSession): void {
    for (let i = 0; i < this.entrants.length; i++) {
      if (!this.aiDrives(i)) continue;
      const rec = s.cars[this.rowOf[i]!]!;
      const gained = rec.progress - this.markProgress[i]! >= STALL_GAIN;
      if (!gained && s.time - this.markTime[i]! < STALL_WINDOW) continue;
      if (!gained && rec.status === "racing") s.requestRespawn(i);
      this.markTime[i] = s.time;
      this.markProgress[i] = rec.progress;
    }
    this.copStalls(s);
  }

  /** A police car out driving that stays within `STALL_GAIN` m of where it last gained that much for `STALL_WINDOW` s, and is not excused (`excused`), is put away (`CopBrain.recall`): a crashed wreck on the throttle sits in place for ever. */
  private copStalls(s: RaceSession): void {
    const police = this.police;
    if (!police) return;
    for (let id = police.first; id < police.first + police.count; id++) {
      const c = this.snaps[id]!;
      if (this.dormant[id] || this.deadFor[id]! > 0 || !police.drives(id)) {
        this.copTime[id] = -1;
        continue;
      }
      const t = this.copTime[id]!;
      if (t < 0 || hypot2(c.x - this.copX[id]!, c.z - this.copZ[id]!) >= STALL_GAIN) {
        this.copTime[id] = s.time;
        this.copX[id] = c.x;
        this.copZ[id] = c.z;
      } else if (s.time - t >= STALL_WINDOW && !this.excused(c, s)) {
        police.recall(id, this.patrolWorld);
        this.copTime[id] = -1;
      }
    }
  }

  /** A police car is excused while a car is touching it (within `CONTACT` m) or a racer held slow is within `BUST.near` m of it: waiting beside it is the bust's work. */
  private excused(c: AiCar, s: RaceSession): boolean {
    for (const o of this.snaps) if (o !== c && !this.dormant[o.id] && hypot2(o.x - c.x, o.z - c.z) < CONTACT) return true;
    for (let i = 0; i < this.entrants.length; i++) {
      const o = this.snaps[i]!;
      if (s.cars[this.rowOf[i]!]!.status === "racing" && hypot2(o.x - c.x, o.z - c.z) <= BUST.near && hypot2(o.vx, o.vz) * 3.6 < BUST.kph) return true;
    }
    return false;
  }

  /**
   * Alive for the rules: a driver in the car, a running engine, not upside down for long, not parked for long unless a human
   * (this browser's driver or a netplay peer) has it. A thrown-out driver (`driverOut`) is a wreck like a dead engine, whoever's car it is: the
   * Respawn race's reset timer or the No-reset race's elimination follow.
   */
  protected judge(i: number, car: DeformableCar, dt: number, racing: boolean): boolean {
    if (!carRuns(car)) return false;
    const upY = car.group.matrixWorld.elements[5]!;
    this.flipFor[i] = upY < FLIPPED_UP_Y ? this.flipFor[i]! + dt : 0;
    if (this.flipFor[i]! > FLIP_DEAD) return false;
    // A still AI racer gains no track: its reset is the stall rule's, which this one's 3 s death would otherwise pre-empt at the same 8 s.
    const stallResets = this.aiDrives(i) && this.session?.noReset === false;
    const still = racing && !this.humanDrives(i) && !stallResets && car.velocity.lengthSq() < 0.36;
    this.stillFor[i] = still ? this.stillFor[i]! + dt : 0;
    return this.stillFor[i]! <= STILL_DEAD;
  }

}
