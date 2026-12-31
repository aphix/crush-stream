import type { Obstacles } from "../ai/obstacles.ts";
import { actorOfAsk, actorOfChase, actorOfCopSubject, askSubject, CHASE_STEP_STRIDE, chaseSubject, copOfAsk, copOfCopSubject, EVENT_KIND, EVENT_TRIPLE, PLAYER_ACTORS, playerCopSubject, whyOfChase } from "../ai/civilians/civilian-constants.ts";
import type { CrowdWalkers } from "../ai/civilians/crowd-walkers.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import type { ChaseHud } from "../hud/hud-store.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { SEAT_DRIVER, seatDoorSide } from "../vehicle/car-seats.ts";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { EFFECT } from "../present/effect-synth.ts";
import type { CitySounds } from "./engine-audio-effects.ts";
import type { DarkAt } from "../vehicle/street-lamps.ts";
import type { SeatTable } from "../scenes/seat-table.ts";
import { CHASE_STEP, RUNG, WHY, WHY_TEXT } from "../ai/openworld-crime/chase-ladder.ts";
import { HOLD } from "../ai/openworld-crime/player-hold.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import type { FootLaw } from "../ai/openworld-crime/foot-law.ts";
import type { LookRay, Meeting } from "../ai/civilians/civilian-look.ts";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import type { MakeHunters } from "../ai/openworld-crime/chase-pack.ts";
import { CrimeScene } from "../ai/openworld-crime/crime-scene.ts";
import { COP_SIGHT, FACING_SPEED, FOOT_COP_COUNT, MAX_HELD, MAX_SUBJECTS } from "../ai/openworld-crime/crime-constants.ts";
import { addHidden, BODY_FLAG, BODY_KIND, type BodyFrame } from "../net/body-codec.ts";
import type { CityWorks } from "./city-works.ts";
import type { SavedSpot } from "./saved-spot.ts";
import type { OpenWorldBodies } from "./openworld-bodies.ts";
import { writePoseRows, type OpenWorldShared } from "./openworld-shared.ts";
import { idOf, kindOf, personOf } from "./people-index.ts";
import type { Hurdles } from "../ai/openworld-crime/hurdles.ts";
import type { FootArrestPorts, FootDoes, GetawayPorts, LineOfSight } from "../ai/openworld-crime/offence-source.ts";
import { NuisanceWatch } from "../ai/openworld-crime/nuisance-watch.ts";
import { StateOffenceSource } from "../ai/openworld-crime/state-offence-source.ts";
import { TrafficPatrolPorts, type TrafficApi } from "../ai/openworld-crime/traffic-patrol-ports.ts";
import { TrafficSignals } from "../ai/openworld-crime/traffic-signals.ts";
import { ArrestRides } from "./engine-openworld-arrest-rides.ts";
import { doorSpot } from "./onfoot-doors.ts";
import { LAYOUT } from "../world/openworld/openworld-constants.ts";
import { openWorldGeometry } from "../world/openworld/openworld-layout.ts";
import { buildRoadNetwork } from "../world/openworld/openworld-roads.ts";
import { SURVIVAL } from "../match/survival.ts";
import { dressOfRow } from "../present/civilian-dress.ts";
import type { DriverLook } from "../present/driver-look.ts";
import type { SightField } from "../present/openworld-sight.ts";
import type { CopFile } from "../hud/other-minds.ts";
import type { FigureStrike, StrikePoint } from "../scenes/figure-strike.ts";
import type { DrawnPeople } from "./drawn-met.ts";
import { TORSO_ABOVE_FEET } from "./body-follow.ts";
import { FIST } from "../world/openworld/held-items.ts";
import type { OpenWorldMap } from "../world/openworld/walk-graph.ts";
import * as THREE from "three";

const _door = new THREE.Vector3();
const _lies = { x: 0, y: 0, z: 0 };
const _torso = { x: 0, y: 0, z: 0 };

/** Where an actor on foot stands (m, the ground's height included), which way he faces (rad) and how he moves (m/s: his walker's own velocity, which the law judges his pace by). */
export type ActorPlace = { x: number; y: number; z: number; heading: number; velocityX: number; velocityZ: number };

/** A player whose torso is this far (m) over the ground a car stands on, within `ON_CAR_M` of its middle, is up on it. */
const ON_CAR_UP = 1.6;
const ON_CAR_M = 1.8;
/** A cop with his feet this far (m) up is in nobody's way in the street. */
const OVERHEAD = 2;
/** One who lies has his torso as low as somebody in the first steps of a cellar: down to this far (m) under his feet's place he is on the street. */
const LIES_LOW = 1.2;
/** Somebody this near (m) sees him play the fool, one of them every so often (s). */
const FOOL_SEEN_M = 14;
const FOOL_EVERY_S = 8;

/** The foot cops' drawing: the crowd art over their own poses. */
type CopArt = DrawnPeople & {
  update(poses: CrowdPoses, eyeX: number, eyeZ: number, sight: SightField, wallDt: number, held?: Uint8Array | null): void;
  dispose(): void;
};

/** The seconds into the arresting clip at which the one and the other handcuff close; one missed by more than this (s) is not heard any more. */
const CUFFS_CLOSE = [0.6, 1.05] as const;
const CUFF_LATE = 0.25;
/** A cop's hands and his radio are this high (m) over his feet. */
const COP_HANDS = 1;

/** What the law takes from the engine beyond the crowd's own ports. */
export type LawEnginePorts = {
  /** What the cops are heard by; absent: by nothing. */
  sounds?: CitySounds;
  /** The open world's shared people (null before the crowd's start): a guest draws the host's cops and people in hand from its frame. */
  shared(): OpenWorldShared | null;
  /** The wall clock (s) this machine's frames are heard on. */
  now(): number;
  makeArt(capacity: number): CopArt;
  /** The pool slot the figure was thrown into, -1 where none is known (the worker's world, or Rapier not up yet). */
  throwFigure(strike: FigureStrike, look: DriverLook): number;
  /** Person `person`'s body, if one stands for her, goes down by `strike` as the thrown figure she is from now on: its slot, -1 for none (`OpenWorldBodies.leave`). */
  leaveBody(person: number, strike: FigureStrike): number;
  /** The dummy in pool slot `slot` was thrown for person `person`: the engine's table of dummies records it. */
  threw(person: number, slot: number): void;
  /** Whether a player's car or walker, or this machine's eye, is within the art's range of (x, z): no ragdoll is thrown for a knock nobody could see. */
  anyoneNear(x: number, z: number): boolean;
  /** The open world's traffic, whose pool cars patrol cars are leased from and whose red-light runners the law hears; null: the law is on foot. */
  traffic(): TrafficApi | null;
  /** The course's solids the patrol cars bend round; null: they drive straight. */
  solids(): Obstacles | null;
  /** The course's low things a runner and the cops after her get over; none: they run through them. */
  hurdles?(): Hurdles | null;
  /** Survival's hunters on the city's course; none: a chase stays with the cars that follow. */
  hunters?: MakeHunters;
  /** The player (actor) at the wheel of car `carIndex`, -1 for none. */
  driverActor(carIndex: number): number;
  /** The resident at the wheel of car `carIndex` comes out by the driver's door, `how` (`OUT_HOW`): her id, -1 for nobody (`OpenWorldDirector.putOut`). */
  driverOut(carIndex: number, how: number): number;
  /** The cars suspects get away in (`getawayPorts`), and whose car car `carIndex` is (-1: nobody's). */
  getaway: GetawayPorts;
  ownerOf(carIndex: number): number;
  /** Whether a person at (ax, az) sees one at (bx, bz) past the course's buildings. */
  lineOfSight: LineOfSight;
  /** Whether the signals at the crossing at (x, z) have no power. */
  isDark: DarkAt;
  /** Turns the light bar of car `carIndex` of the engine's list on or off. */
  sirens(carIndex: number, on: boolean): void;
  /** Who sits where. */
  seatTable(): SeatTable;
  /** Whether there is no room to stand at car `carIndex`'s driver's door, or at the `far` one across from it. */
  doorBlocked(carIndex: number, far: boolean): boolean;
  /** The human's car was held slow by a patrol car for Survival's bust hold. */
  playerBusted(carIndex: number, seconds: number): void;
  /** Where actor `actor` (a car index) stands on foot into `out`; false while he is in a car (on the host, from the moment he has a seat in one), or is not known on this machine. */
  actorPlace(actor: number, out: ActorPlace): boolean;
  /** What actor `actor` on foot does that the law asks after, into `out`. */
  actorDoes(actor: number, out: FootDoes): void;
  /** Player `actor` on foot is thrown down, his body leaving at (vx, vy, vz) m/s: this machine's own at once, another's by his record. */
  fells(actor: number, vx: number, vy: number, vz: number): void;
  /** The actor (car index) this machine's own player is. */
  ownActor(): number;
  /** The host puts actor `actor`'s car fresh on the road nearest (x, z), facing `yaw`: where the law sets a released player down. False where there is no clear spot. */
  placeCarNear(actor: number, x: number, z: number, yaw: number): boolean;
  /** Player `actor` was just set down (`PlayerGrace`): small offences of his start no chase. */
  graced?(actor: number): boolean;
  /** What the engine does for this machine's own player once the cops have him (his walker led to a patrol car and the station, then set down): the host's own, or a guest's by the host's events. */
  footArrest: FootArrestPorts;
  /** The crew that mends the street, which draws its worker before the law looks at anybody; null on a guest. */
  crew?(): CityWorks | null;
  /** Whoever guards his parking spot, who may be out for his chair: drawn there before the law, the cars' hits and the bodies see him. */
  savedSpot?(): SavedSpot | null;
  /** The engine's cars, which run the foot cops down as they do civilians. */
  cars(): readonly DeformableCar[];
};

/**
 * The open world's police in the engine: the crime scene over the crowd's society, its foot cops drawn as a crowd of their own and standing in the crowd as bodies it steps round, a fighter taken
 * down or a cop run down thrown as a figure. Made with the crowd, gone with it.
 */
export class OpenWorldLaw {
  private readonly scene: CrimeScene;
  /** When each foot cop was last given a hand (crowd s), as heard in the log. */
  private readonly helpedAt = new Float64Array(FOOT_COP_COUNT).fill(-1);
  /** The foot side of the law. */
  get foot(): FootLaw {
    return this.scene.foot;
  }

  private readonly crowd: CivilianCrowd;
  private readonly ports: LawEnginePorts;
  readonly art: CopArt;
  private readonly unlisten: (() => void) | null;
  /** A client's view of the host's patrol cars (it has no traffic); null where the law has the traffic's own. */
  private readonly rides: ArrestRides | null;
  private readonly does: FootDoes = { lies: false, strains: false, leaps: false, armed: false };
  private readonly place: ActorPlace = { x: 0, y: 0, z: 0, heading: 0, velocityX: 0, velocityZ: 0 };
  /** Per actor, the way he last moved (a unit vector): which way he faces while he stands still. */
  private readonly facingX = new Float64Array(PLAYER_ACTORS);
  private readonly facingZ = new Float64Array(PLAYER_ACTORS).fill(1);
  private readonly nuisances: NuisanceWatch;
  /** Per player: the crowd second of the last `chaseStep` of him this peer took. */
  private readonly stepHeardAt = new Float64Array(PLAYER_ACTORS).fill(-1);
  /** Per player: the crowd second of the log's last word of him as this law was made, where that has the police after him still: another host's police, who are gone (`endOldChases`). NaN for none. */
  private readonly oldChaseAt = new Float64Array(PLAYER_ACTORS).fill(NaN);
  /** The crowd second somebody last saw a player play the fool. */
  private fooledAt = -Infinity;
  private shoveSeconds: number;
  /** The crowd second of the newest word a cop had with this machine's player, and the cop until it is taken (`takeAsker`), -1. */
  private askSeconds: number;
  private asker = -1;
  /** The seconds of the shoves the log had as this law was made and its city has not come to yet: a host's, whose room was left while its city was still being caught up with. */
  private readonly shovesAhead = new Set<number>();
  /** By foot cop, how many handcuffs of the pair he has closed on whoever he arrests now. */
  private readonly cuffsClosed = new Uint8Array(FOOT_COP_COUNT);
  /** The crowd second of the last overlay: the stride of a drawn cop advances by the time since. */
  private lastOverlay = 0;

  constructor(map: OpenWorldMap, crowd: CivilianCrowd, ports: LawEnginePorts, seed: number) {
    this.crowd = crowd;
    this.ports = ports;
    // A law made over a city already under way answers no shove its log has.
    this.shoveSeconds = this.askSeconds = crowd.crowdSeconds;
    const log = crowd.eventLog();
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) {
      if (log[at] === EVENT_KIND.walker && log[at + 2]! > this.shoveSeconds) this.shovesAhead.add(log[at + 2]!);
      if (log[at] === EVENT_KIND.chaseStep) this.oldChaseAt[actorOfChase(log[at + 1]!)] = log[at + 1]! % CHASE_STEP_STRIDE === CHASE_STEP.none ? NaN : log[at + 2]!;
    }
    const traffic = ports.traffic();
    this.rides = traffic === null ? new ArrestRides(() => ports.cars()) : null;
    this.scene = new CrimeScene(
      map,
      new StateOffenceSource(crowd, map),
      {
        bust: (resident, seconds) => crowd.raiseEvent(EVENT_KIND.bust, resident, seconds),
        cuffed: (resident, x, z) => crowd.cuffed(resident, x, z),
        jaywalked: (resident, seconds) => crowd.raiseEvent(EVENT_KIND.jaywalk, resident, seconds),
        asked: (resident, seconds) => crowd.raiseEvent(EVENT_KIND.asked, resident, seconds),
        playerAsked: (actor, cop, seconds) => crowd.raiseEvent(EVENT_KIND.askedPlayer, askSubject(actor, cop), seconds),
        copDown: (cop, seconds) => crowd.raiseEvent(EVENT_KIND.copDown, cop, seconds),
        spared: (resident, seconds) => crowd.raiseEvent(EVENT_KIND.spared, resident, seconds),
        ran: (resident, seconds) => crowd.raiseEvent(EVENT_KIND.ran, resident, seconds),
        gotAway: (resident, seconds) => crowd.raiseEvent(EVENT_KIND.gotAway, resident, seconds),
        resisted: (resident, seconds) => crowd.raiseEvent(EVENT_KIND.resisted, resident, seconds),
        carComes: (resident, carIndex, seconds) => this.logRide(EVENT_KIND.arrestCar, resident, carIndex, seconds),
        rode: (resident, carIndex, seconds) => this.logRide(EVENT_KIND.arrestRide, resident, carIndex, seconds),
        alighted: (resident, carIndex, seconds) => this.logRide(EVENT_KIND.arrestAlight, resident, carIndex, seconds),
        wrecked: (resident, carIndex, seconds) => this.logRide(EVENT_KIND.arrestWreck, resident, carIndex, seconds),
        brokeOut: (resident, seconds) => crowd.raiseEvent(EVENT_KIND.brokeOut, resident, seconds),
        droveOff: (resident, carIndex, seconds) => {
          crowd.raiseEvent(EVENT_KIND.getaway, resident, seconds);
          // The event hides her from the next step on; in this one the crowd has placed her already.
          crowd.poses.shown[resident] = 0;
          const owner = ports.ownerOf(carIndex);
          if (owner >= 0 && owner !== resident) crowd.raiseEvent(EVENT_KIND.carStolen, owner, seconds);
        },
        getaway: ports.getaway,
        footChased: (actor, cop, seconds) => crowd.raiseEvent(EVENT_KIND.footChase, playerCopSubject(actor, cop), seconds),
        footFelled: (actor, vx, vy, vz) => ports.fells(actor, vx, vy, vz),
        footGripped: (actor, cop, seconds) => crowd.raiseEvent(EVENT_KIND.footGrip, playerCopSubject(actor, cop), seconds),
        footArrested: (actor, cop, seconds) => crowd.raiseEvent(EVENT_KIND.footArrest, playerCopSubject(actor, cop), seconds),
        chaseStep: (actor, step, seconds, why) => crowd.raiseEvent(EVENT_KIND.chaseStep, chaseSubject(actor, step, why), seconds),
        driverActor: (carIndex) => ports.driverActor(carIndex),
        carOfActor: (actor) => this.carOfActor(actor),
        driverDoor: (carIndex, out) => {
          const car = ports.cars()[carIndex];
          if (car === undefined) return false;
          doorSpot(car, _door);
          out.x = _door.x;
          out.z = _door.z;
          return true;
        },
        driverOut: (carIndex, pulled) => ports.driverOut(carIndex, pulled ? OUT_HOW.pulled : OUT_HOW.fled) >= 0,
        hunters: ports.hunters ?? null,
        self: () => ports.ownActor(),
        graced: (actor) => ports.graced?.(actor) === true,
        // A released player's car goes near the drop-off, or back to its spawn when no clear spot is found there.
        placeCarNear: (actor, x, z, yaw) => {
          const placed = ports.placeCarNear(actor, x, z, yaw);
          if (!placed) ports.playerBusted(actor, 0);
          return placed;
        },
        footArrest: ports.footArrest,
        // Every peer builds the signals from the layout (the traffic is the host's only), so every peer's cops see the same jaywalkers.
        signals: new TrafficSignals(buildRoadNetwork(openWorldGeometry(LAYOUT)), ports.isDark),
        playerBusted: ports.playerBusted, cars: traffic === null ? null : new TrafficPatrolPorts(traffic, ports.sirens, ports.doorBlocked), rides: this.rides, obstacles: ports.solids(), hurdles: ports.hurdles?.() ?? null, playerBustSeconds: SURVIVAL.bustTime,
        lineOfSight: ports.lineOfSight,
      },
      seed,
    );
    this.nuisances = new NuisanceWatch({
      state: crowd.state,
      poses: crowd.poses,
      cops: this.scene.copPoses,
      copSees: (x, z) => this.scene.foot.copWhoSees(x, z) >= 0,
      sentHome: (resident, seconds) => crowd.raiseEvent(EVENT_KIND.sentHome, resident, seconds),
    });
    this.unlisten = traffic?.onRedLightRun((carIndex, x, z) => void this.scene.reportRedLight(carIndex, x, z)) ?? null;
    this.art = ports.makeArt(FOOT_COP_COUNT);
    crowd.overlay = (poses, crowdSeconds, authority) => {
      if (authority) {
        ports.crew?.()?.step(crowdSeconds);
        ports.savedSpot?.()?.step(crowdSeconds);
      }
      this.hearCopDowns();
      this.hearHelped(crowdSeconds);
      this.hearSpared();
      this.hearFootEvents(authority);
      if (authority) this.endOldChases(crowdSeconds);
      this.feedFoot();
      this.hearShoves(authority);
      const shared = ports.shared();
      const heard = !authority && shared !== null && shared.fresh(ports.now());
      this.scene.heardPoses = heard;
      this.scene.stoops = crowd.stoops;
      this.scene.step(crowdSeconds, authority, poses, ports.cars());
      if (authority) {
        this.nuisances.step(crowdSeconds);
        this.noteFooling(crowdSeconds);
      }
      if (heard) {
        const dt = Math.max(0, crowdSeconds - this.lastOverlay);
        this.dressHeard(shared.frame);
        shared.poseRows(shared.frame, BODY_KIND.civilian, poses, false, crowdSeconds, dt);
        shared.poseRows(shared.frame, BODY_KIND.cop, this.scene.copPoses, true, crowdSeconds, dt);
        this.scene.markHeardCops();
        shared.hide(shared.frame, poses);
        this.scene.liftHeard(poses);
      }
      this.lastOverlay = crowdSeconds;
    };
  }

  /** Guest: whoever the host draws and her row here does not was perhaps never drawn on this machine: she gets her own look. */
  private dressHeard(frame: BodyFrame): void {
    const { shown, count } = this.crowd.poses;
    for (let at = 0; at < frame.count; at++) {
      const id = frame.id[at]!;
      if (frame.kind[at] === BODY_KIND.civilian && (frame.state[at]! & BODY_FLAG.pose) !== 0 && id < count && shown[id] === 0) this.crowd.dress(id);
    }
  }

  /** Host: the foot cops, the people in their hands, the worker on street repairs and the civilians drawn by nobody written into `out` as pose records and the hidden list (`MSG.bodies`). */
  writePoses(out: BodyFrame, crowdPoses: CrowdPoses): void {
    this.ports.crew?.()?.writePoses(out, crowdPoses);
    writePoseRows(out, BODY_KIND.cop, this.scene.copPoses, null, 0);
    const { table, climbs } = this.scene.foot;
    for (let at = 0; at < out.count; at++) if (out.kind[at] === BODY_KIND.cop) out.vel[3 * at + 1] = climbs.paceOf(out.id[at]!);
    writePoseRows(out, BODY_KIND.civilian, crowdPoses, table.resident, MAX_SUBJECTS);
    for (let at = 0; at < MAX_SUBJECTS; at++) {
      const resident = table.resident[at]!;
      if (resident >= 0 && crowdPoses.shown[resident] === 0) addHidden(out, resident);
    }
    for (let at = 0; at < MAX_HELD; at++) {
      const held = table.heldResident[at]!;
      if (held >= 0) addHidden(out, held);
    }
  }

  /** The foot cops' poses, as drawn: where each is, what he is doing. */
  get copPoses(): CrowdPoses {
    return this.scene.copPoses;
  }

  /** The cop who has just had a word with this machine's player over what people say, once; -1 for none. */
  takeAsker(): number {
    const cop = this.asker;
    this.asker = -1;
    return cop;
  }

  /** Whom foot cop `cop` deals with (`FootLaw.dealsWith`). */
  suspectOf(cop: number): { subject: number; kind: number } | null {
    return this.scene.foot.dealsWith(cop);
  }

  /** What the law knows of foot cop `cop`; a guest's machine draws the host's cops and is not told what they are on. */
  fileOf(cop: number): CopFile {
    const suspect = this.suspectOf(cop);
    if (this.scene.heardPoses) return { suspect, duty: null };
    const { cops } = this.scene.foot;
    const onCase = cops.caseOf[cop]!;
    const partners = onCase < 0 ? [] : Array.from(cops.caseOf.keys()).filter((other) => other !== cop && cops.caseOf[other] === onCase && cops.onStreet(other));
    return { suspect, duty: { mode: cops.mode[cop]!, partners } };
  }

  /** Whether the police have the traffic's cars to patrol in (false: they are on foot). */
  get patrolling(): boolean {
    return this.scene.patrolling;
  }

  /** After the crowd's step (the law advanced and overlaid the crowd's poses inside it, before the cars' hits): throws the fighters it took down and the cops run down, each as drawn. */
  throwTakedowns(): void {
    const strikes = this.scene.takeStrikes();
    const copStrikes = this.scene.takeCopStrikes();
    // A guest with the host's frame throws none: the host's ragdolls come in its records (lists still drained).
    if (this.scene.heardPoses) return;
    for (let at = 0; at < strikes.length; at++) this.throwDressed(strikes[at]!, BODY_KIND.civilian, this.crowd.poses);
    for (let at = 0; at < copStrikes.length; at++) this.throwDressed(copStrikes[at]!, BODY_KIND.cop, this.scene.copPoses);
  }

  /** Before each crowd step: every foot cop on the street, and the worker on repairs, is a body the civilians step round (he gives no way and shoves nobody), where he was drawn last. */
  feedCops(walkers: CrowdWalkers): void {
    this.ports.crew?.()?.feed(walkers);
    const poses = this.scene.copPoses;
    for (let cop = 0; cop < FOOT_COP_COUNT; cop++) {
      if (poses.shown[cop] === 0 || poses.feetY[cop]! > OVERHEAD) continue;
      const speed = poses.speed[cop]!;
      walkers.addBody(poses.x[cop]!, poses.z[cop]!, detSin(poses.yaw[cop]!) * speed, detCos(poses.yaw[cop]!) * speed);
    }
  }

  /** Whether wanted player `actor` sits beside a cop, in a police car the law has: for the law he stands at that seat's door (into `out`), so the cop gets out, comes round and arrests him there. */
  private sitsByCop(actor: number, out: ActorPlace): boolean {
    if (this.scene.foot.ladder.step[RUNG.player + actor] === CHASE_STEP.none || this.scene.foot.players[actor]!.isArrested) return false;
    const table = this.ports.seatTable();
    const at = table.carOf(actor);
    const car = this.ports.cars()[at];
    const seat = table.seatOf(actor);
    if (car === undefined || seat === SEAT_DRIVER || this.scene.patrol?.holds(at) !== true) return false;
    doorSpot(car, _door, seatDoorSide(seat), seat);
    out.x = _door.x;
    out.y = _door.y + TORSO_ABOVE_FEET;
    out.z = _door.z;
    out.heading = car.yaw;
    out.velocityX = car.velocity.x;
    out.velocityZ = car.velocity.z;
    return true;
  }

  /** Before the law's step: where each actor on foot stands and moves (`actorPlace`, his walker's own velocity: a displacement over the crowd's step is cut unevenly by the physics slices), for the law to judge on the host and to follow the host's events elsewhere. */
  private feedFoot(): void {
    const { place, does, facingX, facingZ } = this;
    for (let actor = 0; actor < PLAYER_ACTORS; actor++) {
      const there = this.ports.actorPlace(actor, place) || this.sitsByCop(actor, place);
      const speed = hypot2(place.velocityX, place.velocityZ);
      if (there) {
        this.ports.actorDoes(actor, does);
        // Standing, or lying, he faces where his body has him, not the way he went last.
        const goes = speed > FACING_SPEED && !does.lies;
        facingX[actor] = goes ? place.velocityX / speed : detSin(place.heading);
        facingZ[actor] = goes ? place.velocityZ / speed : detCos(place.heading);
      }
      const feet = place.y - TORSO_ABOVE_FEET;
      this.scene.setFoot(there, place.x, place.z, facingX[actor]!, facingZ[actor]!, there ? speed : 0, actor, feet < 0 && feet > -LIES_LOW ? 0 : feet, does);
    }
  }

  /** Host: a player up on a car makes a fool of himself, and the walker nearest him sees it (`EVENT_KIND.antics`): she joins in, or laughs. */
  private noteFooling(seconds: number): void {
    if (seconds - this.fooledAt < FOOL_EVERY_S) return;
    const { place } = this;
    const cars = this.ports.cars();
    for (let actor = 0; actor < PLAYER_ACTORS; actor++) {
      if (!this.ports.actorPlace(actor, place)) continue;
      let isUp = false;
      for (let at = 0; at < cars.length && !isUp; at++) {
        const { position } = cars[at]!.group;
        isUp = !cars[at]!.stored && place.y - position.y > ON_CAR_UP && hypot2(position.x - place.x, position.z - place.z) < ON_CAR_M;
      }
      const witness = isUp ? this.nearestWalker(place.x, place.z) : -1;
      if (witness < 0) continue;
      this.fooledAt = seconds;
      this.crowd.raiseEvent(EVENT_KIND.antics, witness, seconds);
      return;
    }
  }

  /** The civilian on foot nearest (x, z) within `FOOL_SEEN_M`, -1 for none. */
  private nearestWalker(x: number, z: number): number {
    const { poses } = this.crowd;
    let nearest = -1;
    let nearestGap = FOOL_SEEN_M;
    for (let resident = 0; resident < poses.count; resident++) {
      if (poses.shown[resident] === 0 || poses.speed[resident]! <= 0) continue;
      const gap = hypot2(poses.x[resident]! - x, poses.z[resident]! - z);
      if (gap >= nearestGap) continue;
      nearestGap = gap;
      nearest = resident;
    }
    return nearest;
  }

  /** The crowd's log's shoves by players on foot (a `walker` triple follows the push it belongs to) since the last one this law answered: a cop who sees one comes for the one who shoved. And what a cop had to say to this machine's player. */
  private hearShoves(authority: boolean): void {
    const log = this.crowd.eventLog();
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) {
      if (log[at] === EVENT_KIND.askedPlayer && log[at + 2]! > this.askSeconds && actorOfAsk(log[at + 1]!) === this.scene.ownActor()) {
        this.askSeconds = log[at + 2]!;
        this.asker = copOfAsk(log[at + 1]!);
      }
      if (log[at] !== EVENT_KIND.walker || log[at + 2]! <= this.shoveSeconds || this.shovesAhead.has(log[at + 2]!)) continue;
      this.shoveSeconds = log[at + 2]!;
      if (!authority) continue;
      const actor = this.shoverOf(log, at);
      if (this.ports.graced?.(actor) !== true) this.scene.playerShoved(this.shoveSeconds, actor);
    }
  }

  /** The actor who shoved the civilian the push before the `walker` triple at `at` names: the one on foot nearest her, else this machine's own. */
  private shoverOf(log: Float64Array, at: number): number {
    const poses = this.crowd.poses;
    const victim = at >= EVENT_TRIPLE && log[at - EVENT_TRIPLE] === EVENT_KIND.push ? log[at - EVENT_TRIPLE + 1]! : -1;
    const near = victim >= 0 && victim < poses.count ? this.scene.footActorNear(poses.x[victim]!, poses.z[victim]!) : -1;
    return near >= 0 ? near : this.scene.ownActor();
  }

  /** The host's chases and arrests of players on foot in the crowd's event log, for the scene of every peer but the host to apply once each. */
  private hearFootEvents(authority: boolean): void {
    if (authority) return;
    const log = this.crowd.eventLog();
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) {
      const kind = log[at]!;
      const subject = log[at + 1]!;
      if (kind === EVENT_KIND.chaseStep) this.hearChaseStep(subject, log[at + 2]!);
      if (kind === EVENT_KIND.footChase) this.scene.hearFootChase(actorOfCopSubject(subject), copOfCopSubject(subject), log[at + 2]!);
      else if (kind === EVENT_KIND.footGrip) this.scene.hearFootGrip(actorOfCopSubject(subject), copOfCopSubject(subject), log[at + 2]!);
      else if (kind === EVENT_KIND.footArrest) this.scene.hearFootArrest(actorOfCopSubject(subject), copOfCopSubject(subject), log[at + 2]!);
    }
  }

  /** Host: a chase the log has from the host before ended with his police, and nobody has said so: who joins now would take it for one of this law's. Said after that word's second, or it would be heard before it. */
  private endOldChases(crowdSeconds: number): void {
    const { ladder } = this.scene.foot;
    for (let actor = 0; actor < PLAYER_ACTORS; actor++) {
      if (!(this.oldChaseAt[actor]! < crowdSeconds) || ladder.step[RUNG.player + actor] !== CHASE_STEP.none) continue;
      this.oldChaseAt[actor] = NaN;
      this.crowd.raiseEvent(EVENT_KIND.chaseStep, chaseSubject(actor, CHASE_STEP.none, WHY.unknown), crowdSeconds);
    }
  }

  /** The host's word of a chase's step, taken once, when this peer's clock reaches it. */
  private hearChaseStep(subject: number, seconds: number): void {
    const actor = actorOfChase(subject);
    if (seconds <= this.stepHeardAt[actor]! || seconds > this.scene.foot.seconds) return;
    this.stepHeardAt[actor] = seconds;
    this.scene.hearChaseStep(actor, subject % CHASE_STEP_STRIDE, whyOfChase(subject));
  }

  /** A dummy for `strike` of somebody of `kind`, dressed as her row of `poses` is drawn, reported to the engine as hers (`LawEnginePorts.threw`); its slot, -1 for none. */
  private throwDressed(strike: FigureStrike, kind: number, poses: CrowdPoses): number {
    const person = personOf(kind, strike.guard, this.crowd.poses.bodies);
    let slot = kind === BODY_KIND.cop ? this.ports.leaveBody(person, strike) : -1;
    if (slot < 0) {
      if (!this.ports.anyoneNear(strike.x, strike.z)) return -1;
      const look: DriverLook = { woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false };
      dressOfRow(poses, strike.guard, look);
      slot = this.ports.throwFigure(strike, look);
    }
    if (slot >= 0) this.ports.threw(person, slot);
    return slot;
  }

  /** Player `actor` has taken shown foot cop `cop` with the hook at crowd second `seconds` (`CrimeScene.hookCop`): he has a body of his own now. */
  hookCop(cop: number, seconds: number, actor = this.ports.ownActor()): void {
    this.scene.hookCop(cop, seconds, actor);
  }

  /** Host, once a step: the cops whose bodies stand in `bodies` are where those are. */
  keepOn(bodies: OpenWorldBodies): void {
    for (let cop = 0; cop < FOOT_COP_COUNT; cop++) {
      const person = personOf(BODY_KIND.cop, cop, this.crowd.poses.bodies);
      if (!bodies.torsoOf(person, _torso)) this.scene.keepNowhere(cop);
      else this.scene.keepAt(cop, _torso.x, _torso.y - TORSO_ABOVE_FEET, _torso.z, bodies.standing(person), bodies.ropedPerson(person));
    }
  }

  /** The hook took `resident` from the police: the host logs it (`EVENT_KIND.spared`), and every peer's law, this one too, lets her go from the log (`hearSpared`): an arrest is broken off, and the law's next poll, finding her still wanted, sends a cop after her. Nothing on a client. */
  releaseSuspect(resident: number): void {
    this.crowd.raiseEvent(EVENT_KIND.spared, resident, this.crowd.crowdSeconds);
  }

  /** The host's releases in the crowd's event log, for the scene to apply once each. */
  private hearSpared(): void {
    const log = this.crowd.eventLog();
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) {
      if (log[at] === EVENT_KIND.spared || log[at] === EVENT_KIND.getaway) this.scene.hearSpared(log[at + 1]!, log[at + 2]!);
    }
  }

  /** The host's knocks of foot cops in the crowd's event log (heard on a client, its own on the host), for the scene to apply once each. */
  private hearCopDowns(): void {
    const log = this.crowd.eventLog();
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) {
      if (log[at] === EVENT_KIND.copDown) this.scene.hearCopDown(log[at + 1]!, log[at + 2]!);
    }
  }

  /** Host: a player gave foot cop `cop`, who lies knocked down, a hand: it goes into the log, and every machine's law has him get up (`hearHelped`). */
  helpCop(cop: number): void {
    this.crowd.raiseEvent(EVENT_KIND.helped, personOf(BODY_KIND.cop, cop, this.crowd.poses.bodies));
  }

  /** The cops who were given a hand by crowd second `seconds`: each gets up where he lies, once, and the dummy that lay for him goes. */
  private hearHelped(seconds: number): void {
    const log = this.crowd.eventLog();
    const { bodies } = this.crowd.poses;
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) {
      const person = log[at + 1]!;
      const when = log[at + 2]!;
      if (log[at] !== EVENT_KIND.helped || kindOf(person, bodies) !== BODY_KIND.cop || when > seconds) continue;
      const cop = idOf(person, bodies);
      if (when <= this.helpedAt[cop]!) continue;
      this.helpedAt[cop] = when;
      if (!this.scene.isCopDown(cop)) continue;
      const shared = this.ports.shared();
      const { walkers } = this.scene.foot;
      const lies = shared !== null && shared.dummyAt(person, _lies);
      this.scene.helpCop(cop, lies ? _lies.x : walkers.x[cop]!, lies ? _lies.z : walkers.z[cop]!, when);
      shared?.took(person);
    }
  }

  /** A client, once a frame: the host's patrol car rides and alightings in the crowd's log, which seat and unseat the pairs its own law is walking to the station. */
  hearRides(): void {
    this.rides?.hear(this.crowd.eventLog(), this.scene.foot.arrests, this.scene.foot.seconds);
  }

  /** The host's ride or alighting in the crowd's log: the arrested resident, then the car (two entries of `kind` at one crowd second), which a client pairs. */
  private logRide(kind: number, resident: number, carIndex: number, seconds: number): void {
    this.crowd.raiseEvent(kind, resident, seconds);
    this.crowd.raiseEvent(kind, carIndex, seconds);
  }

  /** Draws the foot cops but those a body stands for (`held`), and has their handcuffs and radios heard. */
  frame(eyeX: number, eyeZ: number, sight: SightField, wallDt: number, held: Uint8Array | null = null): void {
    this.art.update(this.scene.copPoses, eyeX, eyeZ, sight, wallDt, held);
    for (let cop = 0; cop < FOOT_COP_COUNT; cop++) this.hearArrest(cop);
  }

  /** Foot cop `cop` closes each cuff as his hands do, and calls it in as he leads whoever it is away. */
  private hearArrest(cop: number): void {
    const { activity, activityClock, shown, x, z, feetY } = this.scene.copPoses;
    const closed = this.cuffsClosed[cop]!;
    const y = feetY[cop]! + COP_HANDS;
    if (shown[cop] === 0 || activity[cop] !== ACTIVITY.arresting) {
      this.cuffsClosed[cop] = 0;
      if (closed === CUFFS_CLOSE.length && shown[cop] === 1 && activity[cop] === ACTIVITY.escorting) this.ports.sounds?.cityEffect(EFFECT.radio, 1, x[cop]!, y, z[cop]!);
      return;
    }
    const late = closed < CUFFS_CLOSE.length ? activityClock[cop]! - CUFFS_CLOSE[closed]! : -1;
    if (late < 0) return;
    this.cuffsClosed[cop] = closed + 1;
    if (late < CUFF_LATE) this.ports.sounds?.cityEffect(EFFECT.cuff, 1, x[cop]!, y, z[cop]!);
  }

  /** Player `actor` took car `carIndex` from whoever drove it, at crowd second `seconds` (the host's call): the police are after it once a cop sees it or the one put out has told them. */
  carTaken(carIndex: number, seconds: number, actor = this.ports.ownActor()): void {
    this.scene.carTaken(carIndex, seconds, actor);
  }

  /** Whether this machine's player sits, arrested, in a police car that has crashed and stands: he can climb out. */
  canBreakOut(): boolean {
    return this.scene.foot.players[this.ports.ownActor()]?.canBreakOut() === true;
  }

  /** Host: player `actor` climbs out of the crashed police car he sits in, arrested; nothing in any other state. */
  breakOut(actor: number): void {
    this.scene.foot.players[actor]?.breakOut(this.scene.foot.seconds);
  }

  private carOfActor(actor: number): number {
    const count = this.ports.cars().length;
    for (let car = 0; car < count; car++) if (this.ports.driverActor(car) === actor) return car;
    return -1;
  }

  /** The arrested resident on the back seat of police car `carIndex`, on her way to the station; -1 for none. She is drawn on foot again in the step it turns -1. */
  riderOf(carIndex: number): number {
    return this.scene.foot.arrests.riderOf(carIndex);
  }

  /** Whether the cop of police car `carIndex` is out of it, so nobody sits at its wheel. */
  isLeftByCop(carIndex: number): boolean {
    return this.scene.isLeftByCop(carIndex);
  }

  /** See `PatrolCars.modeOf`. */
  patrolModeOf(carIndex: number): string | null {
    return this.scene.patrol?.modeOf(carIndex) ?? null;
  }

  /** The pursuit strip's numbers for player `actor` on foot into `out`: see `PlayerLaw.chaseOf`. */
  footChaseOf(out: ChaseHud, actor = this.ports.ownActor()): boolean {
    return this.scene.footChaseOf(out, actor);
  }

  /** How many seconds of chase player `actor` has behind him (`ChaseLadder.secondsOf`), -1 while nobody is after him or once he is caught. */
  chasedFor(actor: number): number {
    const { ladder, players } = this.scene.foot;
    return players[actor]?.isArrested === false ? ladder.secondsOf(RUNG.player + actor) : -1;
  }

  /** Whether a cop has hold of player `actor`, or has him in custody. */
  isHeld(actor: number): boolean {
    const player = this.scene.foot.players[actor];
    return player !== undefined && (player.isArrested || player.hold.kind !== HOLD.none);
  }

  /** The pursuit strip's numbers for car `carIndex` into `out`: see `PatrolCars.chaseOf`. */
  chaseOf(carIndex: number, out: ChaseHud): boolean {
    return this.scene.chaseOf(carIndex, out);
  }

  /** A civilian the crowd ran down (its strike): a suspect of the law's is let go at once, and the third run down in a minute by one car has a patrol car sent after it. */
  noteStrike(strike: FigureStrike): void {
    this.scene.foot.spare(strike.guard);
    if (!strike.loose) this.scene.noteKnock(strike.car, strike.x, strike.z);
  }

  /** Host: whether a cop on his beat or in a patrol car, with nobody to see to, sees the car that stands at (x, z): he sends for the tow truck. */
  reportsStray(x: number, z: number): boolean {
    const { foot, patrol } = this.scene;
    const cop = foot.copWhoSees(x, z);
    if (cop < 0) return patrol?.sees(x, z, COP_SIGHT, this.ports.lineOfSight, true) === true;
    foot.cops.phone(cop, foot.seconds);
    return true;
  }

  /** Whether a foot cop sees what happens at (x, z). */
  sees(x: number, z: number): boolean {
    return this.scene.foot.copSees(x, z, COP_SIGHT);
  }

  /** Player `actor`'s punch lands on a foot cop (the scene refuses without authority). */
  punchCop(x: number, feet: number, z: number, dirX: number, dirZ: number, seconds: number, actor = this.ports.ownActor(), blow = FIST): boolean {
    return this.scene.punchCop(x, feet, z, dirX, dirZ, seconds, actor, blow);
  }

  /** Player `actor`'s punch landed on a civilian: the law hears of a blow, or (`grave`, a knock-out) knows of the fight at once. */
  playerStruck(seconds: number, grave: boolean, actor = this.ports.ownActor()): void {
    if (grave) this.scene.playerFought(seconds, actor);
    else this.scene.playerStruck(seconds, actor);
  }

  /** Player `actor` sat down beside a cop in his car, who takes him for a threat: the law knows at once. */
  satByCop(seconds: number, actor: number): void {
    this.scene.playerFought(seconds, actor, WHY.inCopCar);
  }

  copMet(ray: LookRay, radius: number, reach: number, out: Meeting): Meeting {
    return this.scene.copMet(ray, radius, reach, out);
  }

  shootCop(cop: number, dirX: number, dirZ: number, seconds: number, point?: StrikePoint): void {
    this.scene.shootCop(cop, dirX, dirZ, seconds, point);
  }

  /** Player `actor`'s shot was fired: the law knows at once, seen or not. */
  playerFired(seconds: number, actor = this.ports.ownActor()): void {
    this.scene.playerFought(seconds, actor, WHY.fired);
  }

  /** What this machine's player was arrested for, in words; empty when nobody has said. */
  arrestedFor(): string {
    return WHY_TEXT[this.scene.foot.ladder.why[RUNG.player + this.ports.ownActor()]!] ?? "";
  }

  dispose(): void {
    this.crowd.overlay = null;
    this.unlisten?.();
    this.art.dispose();
  }
}
