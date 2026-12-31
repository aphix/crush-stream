import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { blankStrike, CAR_REACH_SQUARED, felled, FLYING_NOTES, flyingNear, noteFlying, RUN_DOWN, runDownBy, thrownBy, type FigureStrike, type StrikePoint } from "../../scenes/figure-strike.ts";
import { LOOSE_BODIES } from "../../vehicle/part-state.ts";
import type { DeformableCar } from "../../vehicle/car.ts";
import type { OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import { packCity } from "./city-snapshot.ts";
import { tickAt } from "./civilian-clock.ts";
import { ACTIVITY, ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { newsSubjects } from "./society-rumors.ts";
import { dart } from "./animal-spot.ts";
import { ADULT_AGE } from "./civilian-ages.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_TRIPLE, NEVER_TICK, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "./civilian-constants.ts";
import { carGap, punchGap } from "./civilian-contact.ts";
import {
  BODY_GAP,
  BUMP_CLOSING_SPEED,
  BUMP_COOLDOWN_SECONDS,
  BUMP_DISTANCE,
  CAR_NUDGE_GAP,
  CAR_NUDGE_SPEED,
  CRASH_LOCKOUT_SECONDS,
  CRASH_NODE_REACH,
  DANGER_MIN_SPEED,
  HARD_CLOSING_SPEED,
  HARD_DISTANCE,
  NOT_A_CIVILIAN,
  PRAM_AHEAD,
  PUSH_LOCKOUT_SECONDS,
  STAGGER_DISTANCE,
  WALKER_BEARING_STEPS,
  WALKER_CAPACITY,
  WALKER_PUSH_CLOSING_SPEED,
  WALKER_PUSH_DISTANCE,
  WRECK_LOCKOUT_SECONDS,
  WRECK_SPEED,
} from "./civilian-crowd-constants.ts";
import { outSubject, spotSubject } from "./civilian-events.ts";
import { writeHand, writeTasting } from "./civilian-held.ts";
import type { CivilianRemote } from "./civilian-remote.ts";
import { CrowdSeparation } from "./civilian-separation.ts";
import type { CityState, WeighedOption } from "./civilian-state.ts";
import { CivilianBlow, findCivilianBlow, knockoutBlow, readActivityAtClock } from "./society-activity.ts";
import { CrimeDesk } from "./society-crime.ts";
import { ideaSubject } from "./society-ideas.ts";
import { HABITS } from "./society-idle.ts";
import { CrowdAftermath } from "./crowd-aftermath.ts";
import { CrowdEventLog, NO_EVENTS } from "./crowd-event-log.ts";
import { felledBy, groundUnder, HeardKnocks } from "./crowd-knocks.ts";
import { buildingAt, nearestNode, nodeToward } from "./crowd-places.ts";
import { type Bonnets, CrowdPlacing, keepOverlaidOut, liftWalkers, type DriverDoors } from "./crowd-placing.ts";
import { CrowdWalkers } from "./crowd-walkers.ts";
import { createCrowdPoses, sizeOf, type CrowdPoses } from "./crowd-poses.ts";
import { DogPlacing } from "./dog-spot.ts";
import { dogOutWith } from "./society-dog-walks.ts";
import { OUT_HOW } from "./out-of-car.ts";
import { FIST } from "../../world/openworld/held-items.ts";
import type { Stoops } from "../../world/openworld/openworld-stoops.ts";
import { keepOffScreens } from "../../world/openworld/street-screens.ts";

/** Changes the crowd's poses after its own placing: the poses, the crowd time, whether this crowd is the host's. */
type CrowdOverlay = (poses: CrowdPoses, crowdSeconds: number, authority: boolean) => void;

const NO_STRIKES: readonly FigureStrike[] = [];
const STAGGER_SQUARED = STAGGER_DISTANCE * STAGGER_DISTANCE;
/** Both clips a contact plays, `bump` and `brush`, are this long (s). */
const CONTACT_SECONDS = ACTIVITY_SECONDS.bump;
/** A guest whose crowd is behind the host's clock steps at most this many ticks in a frame: a crowd minute, about 10 ms with 300 people on a desktop. */
const CATCH_UP_TICKS = 120;

/** What somebody breaks off for a moment when something hits her, beside the small things (`HABITS`): standing about, talking, a hand or a leash she holds. */
const DROPS_WHEN_HIT: ReadonlySet<number> = new Set([ACTIVITY.idle, ACTIVITY.talk, ACTIVITY.leadChild, ACTIVITY.ledByHand, ACTIVITY.leadDog]);

/**
 * The drawn crowd on the main thread: the brain's civilians (`CivilianRemote`) placed on their legs at the sim's crowd time, the cars' hits on them and the buildings' wrecks as host events, and the host's events heard on a client.
 * `poses` is read by the drawing: a civilian's drawn spot is the brain's (a pure function of its rows and the crowd time) pushed off the others by at most `MAX_OFFSET`.
 * The cars' hits are found on the drawn spots; a bump or push is the brain walking two bodies through each other, so it is found on the brain's.
 */
export class CivilianCrowd {
  readonly poses: CrowdPoses;
  /** The law's: run once a step after the civilians are placed and before the cars' hits are found, so a hit meets where a fleeing suspect is drawn. */
  overlay: CrowdOverlay | null = null;
  /** Where a resident the society has getting into or out of her car stands (the traffic's car, the body style's door): none set, and she is not drawn. Every peer fills the same spot: it is a pure function of the brain's rows and the parking space. */
  driverDoors: DriverDoors | null = null;
  /** The parked cars' bonnets, for whoever dances on one: none set, she dances beside it. */
  bonnets: Bonnets | null = null;
  /** The rowhomes' stoops: a civilian walking out of or into a door on one is lifted to its step (`feetY`), the same on every peer. None set, the ground is flat. */
  stoops: Stoops | null = null;
  /** Host: something befell `resident`, told before it enters the log: one who is out on street repairs comes off them there, `how` (`OUT_HOW`). */
  befell: ((resident: number, how: number) => void) | null = null;
  /** What the society says each resident is doing: its own reader, set by a test that needs one the brain does not give yet. */
  activityReader = readActivityAtClock;
  /** Who is in danger of a car and who is down awaiting an ambulance; its `onAmbulanceCall` is called on the host. */
  readonly aftermath: CrowdAftermath;
  readonly dogs: DogPlacing;
  readonly walkers = new CrowdWalkers();
  readonly separation: CrowdSeparation;
  private readonly remote: CivilianRemote;
  private readonly map: OpenWorldMap;
  private readonly log: CrowdEventLog;
  private readonly placing: CrowdPlacing;
  private readonly knocks = new HeardKnocks();
  private advancedThrough = -1;
  private seconds = 0;
  private authority = false;
  private started = false;
  private struck: FigureStrike[] = [];
  private struckSpare: FigureStrike[] = [];
  private readonly wreckedAt: Float64Array;
  private readonly bumpSince: Float64Array;
  /** What each last played on a contact: `ACTIVITY.bump` or `ACTIVITY.brush`. */
  private readonly bumpCode: Uint8Array;
  private readonly hitSince: Float64Array;
  private readonly bumpPartner: Int32Array;
  private readonly pushedAt: Float64Array;
  private lastCrashSeconds = -Infinity;
  private readonly crimeDesk: CrimeDesk;
  private readonly crimesDue: Int32Array;
  private readonly blows: Uint8Array;
  private readonly blowsFight: Int32Array;
  /** Per victim, the landing second of the latest swing counted in the fight `blowsFight` names: a swing is counted once however many steps look at its window. */
  private readonly blowsLanded: Float64Array;
  /** Per victim, the blow that knocks her out in the fight `blowsFight` names (0: none), drawn once a fight. */
  private readonly knockoutAt: Uint8Array;
  /** The crowd second of the step before this one: where the blows `findPunches` looks for begin. */
  private blowsFrom = 0;
  private heldTick = -1;
  private readonly blow = new CivilianBlow();
  /** The flying bodies of the car `findHits` is at. */
  private readonly flying = new Float64Array(FLYING_NOTES);

  /** `city`: the host's as he packed it (`packed`), for a guest who joined it late: this crowd goes on from there. Without one, or with one that is no good, it begins at the city's first tick. */
  constructor(map: OpenWorldMap, seed: number, playableResidents: number, remote: CivilianRemote, signals = false, city: Uint8Array | null = null) {
    const log = remote.init(seed, map, playableResidents, signals, city);
    this.remote = remote;
    this.map = map;
    const { capacity } = remote.state;
    const { dogs } = remote.state;
    this.poses = createCrowdPoses(capacity, dogs.capacity);
    this.separation = new CrowdSeparation(capacity);
    this.dogs = new DogPlacing(dogs.capacity, remote.state.map.places, this.poses);
    this.log = new CrowdEventLog(capacity, remote);
    this.placing = new CrowdPlacing(capacity);
    this.aftermath = new CrowdAftermath(this.poses.bodies);
    this.bumpSince = new Float64Array(capacity).fill(-Infinity);
    this.bumpCode = new Uint8Array(capacity);
    this.hitSince = new Float64Array(capacity).fill(-Infinity);
    this.bumpPartner = new Int32Array(capacity).fill(-1);
    this.pushedAt = new Float64Array(capacity).fill(-Infinity);
    this.crimeDesk = new CrimeDesk(capacity);
    this.crimesDue = new Int32Array(capacity);
    this.blows = new Uint8Array(capacity);
    this.blowsFight = new Int32Array(capacity).fill(NEVER_TICK);
    this.knockoutAt = new Uint8Array(capacity);
    this.blowsLanded = new Float64Array(capacity).fill(-Infinity);
    this.wreckedAt = new Float64Array(map.places.length).fill(-Infinity);
    if (log === null) return;
    this.log.adopt(log);
    this.placing.wearAsHost(this.state, this.poses);
    this.started = true;
    this.advancedThrough = remote.state.nextTick - 1;
    this.seconds = this.advancedThrough / DECISION_HZ;
  }

  /** The city as it stands, for who joins now: its rows and tables after the last tick taken, the events told and not yet come true, and the log they are in. Null before the first step. */
  packed(): Uint8Array<ArrayBuffer> | null {
    if (!this.started) return null;
    this.placing.noteWorn(this.state, this.poses);
    return packCity(this.state, this.log.view());
  }

  get state(): CityState {
    return this.remote.state;
  }

  get usingWorker(): boolean {
    return this.remote.usingWorker;
  }

  /** The crowd time of the last step. */
  get crowdSeconds(): number {
    return this.seconds;
  }

  /** One step at crowd time `crowdSeconds`: every decision tick passed is advanced, the people placed (animals walk in the brain but are not shown until there is art for them), and on the host (`authority`) the cars' hits on them found; a client throws the knocks it heard. */
  step(crowdSeconds: number, cars: readonly DeformableCar[], authority: boolean): void {
    this.blowsFrom = this.seconds;
    this.authority = authority;
    this.advanceBrain(tickAt(crowdSeconds));
    this.seconds = crowdSeconds;
    this.placing.fillPoses(crowdSeconds, this.remote.state, this.poses, this.separation, this.driverDoors, this.bonnets, this.stoops, this.activityReader);
    this.separate(crowdSeconds);
    if (this.overlay !== null) {
      this.overlay(this.poses, crowdSeconds, authority);
      keepOverlaidOut(this.stoops, this.poses, this.separation);
    }
    liftWalkers(this.stoops, this.poses, this.separation);
    this.dogs.fill(crowdSeconds, this.remote.state, this.poses, this.walkers, this.stoops);
    if (authority) {
      this.findPunches();
      this.findHits(cars, crowdSeconds);
      this.aftermath.raiseDangers(crowdSeconds, cars, this.poses, this.map, this.log);
      this.aftermath.raiseAmbulanceCalls(crowdSeconds, this.remote.state, this.log);
      this.log.postBatch();
    } else this.knocks.throwDue(this.seconds, this.remote.state, cars, this.poses, this.struck);
  }

  /** A solid met by a car closing at `closing` m/s at (x, z): hard enough on a building's footprint, it is a wreck event (the host only). */
  noteWallHit(closing: number, x: number, z: number): void {
    if (!this.authority || closing < WRECK_SPEED) return;
    const place = buildingAt(this.map, x, z);
    if (place === NO_PLACE) {
      this.noteCrash(x, z);
      return;
    }
    if (this.seconds - this.wreckedAt[place]! < WRECK_LOCKOUT_SECONDS) return;
    this.wreckedAt[place] = this.seconds;
    this.log.appendLog(EVENT_KIND.wreck, place, this.seconds);
    this.log.queueForBrain(EVENT_KIND.wreck, place, this.seconds);
    this.log.postBatch();
  }

  /** A hard hit of a car on something that is no building's, near enough a street, is a crash for those who see it: one in `CRASH_LOCKOUT_SECONDS`. */
  private noteCrash(x: number, z: number): void {
    if (this.seconds - this.lastCrashSeconds >= CRASH_LOCKOUT_SECONDS && this.alarm(x, z)) this.lastCrashSeconds = this.seconds;
  }

  /** Something frightening happens at (x, z) that hurts nobody on foot (a crash, somebody shot in a car): those who see it take fright. False too far from any street, or without authority. */
  alarm(x: number, z: number): boolean {
    const node = nearestNode(this.map, x, z);
    if (!this.authority || node === NO_PLACE) return false;
    const { nodeX, nodeZ } = this.map.graph;
    if (hypot2(nodeX[node]! - x, nodeZ[node]! - z) > CRASH_NODE_REACH) return false;
    this.log.logHostEvent(EVENT_KIND.danger, node, this.seconds);
    this.log.postBatch();
    return true;
  }

  /** A host event the crowd does not decide itself (a bust, say) enters the log and the brain's next plan; a client's call does nothing. Whether it is in the log. */
  raiseEvent(kind: number, subject: number, seconds = this.seconds): boolean {
    if (!this.authority) return false;
    this.log.logHostEvent(kind, subject, seconds);
    this.log.postBatch();
    return true;
  }

  /** Host: a player phones for an ambulance for `victim`, who lies at (x, z) (`CrowdAftermath.callNow`); a client's call does nothing. */
  callAmbulance(victim: number, x: number, z: number): void {
    if (!this.authority) return;
    this.aftermath.callNow(victim, x, z, this.seconds, this.log);
    this.log.postBatch();
  }

  /** Host: something happened that people will talk about, done by `about` (a resident, `playerOwner(actor)`, `NOBODY`) at `place`: `putNews`, on every machine 6 s from now. Once a deed. Whether it is in the log. */
  raiseNews(news: number, about: number, place: number, isTrue = true): boolean {
    const subjects = this.authority ? newsSubjects(this.state, news, about, place, isTrue) : null;
    if (subjects === null) return false;
    for (const [at, kind] of [EVENT_KIND.news, EVENT_KIND.newsWho, EVENT_KIND.newsAt].entries()) this.log.logHostEvent(kind, subjects[at]!, this.seconds);
    this.log.postBatch();
    return true;
  }

  /** A host event between two civilians (`first` the victim, `second` the other; -1 for none) enters the log as a triple for each and the brain's next plan; a client's call does nothing. */
  raisePair(kind: number, first: number, second: number, seconds = this.seconds): void {
    if (!this.authority) return;
    this.log.logPair(kind, first, second, seconds);
    this.log.postBatch();
  }

  /** Resident `resident` takes `idea` at the decision she has next (`society-ideas.ts`); a client's call does nothing. */
  raiseIdea(resident: number, idea: WeighedOption): void {
    if (!this.authority) return;
    this.log.logHostEvent(EVENT_KIND.idea, ideaSubject(this.state, resident, idea), this.seconds);
    this.log.postBatch();
  }

  /** A player left litter at (x, z) (`litterDown`, `what` its `litterSubject`) or picked it up (`litterUp`); a client's call does nothing. */
  raiseLitter(kind: number, what: number, x: number, z: number): void {
    this.raiseAt(kind, what, x, z);
  }

  /** A golf ball is on its way to a player's head at (x, z) (`golfHead`, `what` its mat and height); false for a client. */
  raiseGolfHead(what: number, x: number, z: number): boolean {
    return this.raiseAt(EVENT_KIND.golfHead, what, x, z);
  }

  /** A player struck or shot a window `height` centimetres up at (x, z) (`paneHit`); false for a client. */
  raisePane(height: number, x: number, z: number): boolean {
    return this.raiseAt(EVENT_KIND.paneHit, height, x, z);
  }

  /** `resident`'s body fell to the ground at (x, z) with no knock of the crowd's (`EVENT_KIND.fell`): she gets up and goes on from there. `isForWitnesses`: a player ran into her and no cop saw it, so whoever stands there may phone it in (a `walker` triple after its spot). Whether it is in the log: a client's call does nothing, nor one for a dog that is no resident, whose row goes with whoever has it and whose body runs after it. */
  raiseFall(resident: number, x: number, z: number, isForWitnesses = false): boolean {
    if (resident >= this.poses.count) return false;
    this.befell?.(resident, OUT_HOW.work);
    return this.raiseAt(EVENT_KIND.fell, resident, x, z, isForWitnesses);
  }

  /** `resident`, who is led away at the police's pace from here on, has the cuffs on at (x, z): the dog she is out with is on its own. Nothing for somebody with no dog, nor on a client. */
  cuffed(resident: number, x: number, z: number): void {
    if (dogOutWith(this.state, resident) >= 0) this.raiseAt(EVENT_KIND.cuffed, resident, x, z);
  }

  /** The host's event `kind` with subject `subject` at (x, z): it and its spot go into the log; false for a client. */
  private raiseAt(kind: number, subject: number, x: number, z: number, byPlayer = false): boolean {
    if (!this.authority) return false;
    this.log.logHostEvent(kind, subject, this.seconds);
    this.log.logHostEvent(EVENT_KIND.spotX, spotSubject(x), this.seconds);
    this.log.logHostEvent(EVENT_KIND.spotZ, spotSubject(z), this.seconds);
    if (byPlayer) this.log.logHostEvent(EVENT_KIND.walker, 0, this.seconds);
    this.log.postBatch();
    return true;
  }

  /** `resident` came out of a car at `spot`, `how` (`OUT_HOW`), the car behind her as she looks along `away`: the event, and she is drawn there from this instant. A client's call does nothing. */
  putOut(resident: number, how: number, spot: { x: number; y: number; z: number }, away: { x: number; z: number }): void {
    if (!this.authority) return;
    this.log.logHostEvent(EVENT_KIND.outOfCar, outSubject(resident, how), this.seconds);
    this.log.logHostEvent(EVENT_KIND.spotX, spotSubject(spot.x), this.seconds);
    this.log.logHostEvent(EVENT_KIND.spotZ, spotSubject(spot.z), this.seconds);
    this.log.logHostEvent(EVENT_KIND.outWay, nodeToward(this.map, spot.x, spot.z, away.x, away.z), this.seconds);
    this.log.postBatch();
    this.placing.standOut(resident, this.seconds, this.remote.state, this.poses, spot.y, this.activityReader);
  }

  /** `resident` is drawn where her row does not have her: `CrowdPlacing.dress`. */
  dress(resident: number): void {
    this.placing.dress(resident, this.seconds, this.state, this.poses);
  }

  /** Host: `resident`, just put out of a car (`putOut`), is down there: a knock like a car's, thrown by `strike`; `thrown`: she lies there already and no figure is thrown for her. */
  fellOut(resident: number, strike: FigureStrike, thrown: boolean): void {
    if (!this.authority) return;
    this.knockDown(resident, this.seconds, strike);
    if (thrown) this.struck.pop();
    this.log.postBatch();
  }

  /** The host's event log (kind, subject, crowd seconds triples), a view of the live one. */
  eventLog(): Float64Array {
    return this.log.view();
  }

  /** The host's log as it stands: the events after the last one this crowd has are new (the log only grows), given to the brain and, for a knock, to the ragdoll throw. */
  hear(events: Float64Array): void {
    for (let at = this.log.firstNew(events); at + EVENT_TRIPLE <= events.length; at += EVENT_TRIPLE) {
      const kind = events[at]!;
      const subject = events[at + 1]!;
      const seconds = events[at + 2]!;
      this.log.appendLog(kind, subject, seconds);
      if (this.started) this.log.queueForBrain(kind, subject, seconds);
      this.knocks.hear(events, at, kind, subject, seconds, this.poses);
    }
    if (this.started) this.log.postBatch();
  }

  /** The civilians run down since the last call, oldest first; the array is the crowd's own, valid until the next call that has any. */
  takeStrikes(): readonly FigureStrike[] {
    if (this.struck.length === 0) return NO_STRIKES;
    const out = this.struck;
    this.struck = this.struckSpare;
    this.struck.length = 0;
    this.struckSpare = out;
    return out;
  }

  dispose(): void {
    this.remote.dispose();
  }

  /**
   * Solo's time skip: the society lives through the ticks before the one `crowdSeconds` falls in, a tick at a time as the sim steps would (a crime due is raised and posted as it comes), so the next `step` at `crowdSeconds` has one tick left to take.
   * The skipped time is asked nothing of the cars, the cops or the player: no hit, danger or ambulance call is raised in it. False, and nothing done, for a crowd that is not the authority (a client's, or one not stepped yet).
   */
  skipThrough(crowdSeconds: number): boolean {
    if (!this.authority) return false;
    const last = tickAt(crowdSeconds) - 1;
    while (this.advancedThrough < last) {
      this.advanceBrain(this.advancedThrough + 1);
      this.log.postBatch();
    }
    this.seconds = crowdSeconds;
    return true;
  }

  /**
   * A guest's way to crowd second `crowdSeconds`, a part a frame: whether the next `step` may take what is left. More than `CATCH_UP_TICKS` behind, that many are taken, with the events the log has for them, and the answer is no.
   * He may have missed days, and then he gets there; or the host's clock names a second nobody lives to, and then it costs him no more a frame than that.
   */
  catchUp(crowdSeconds: number): boolean {
    if (tickAt(crowdSeconds) - this.advancedThrough <= CATCH_UP_TICKS) return true;
    this.takeTicks(this.advancedThrough + CATCH_UP_TICKS);
    this.seconds = this.advancedThrough / DECISION_HZ;
    return false;
  }

  private advanceBrain(tick: number): void {
    this.takeTicks(tick);
    if (!this.started) {
      this.started = true;
      this.log.queueUnreplayed();
    }
  }

  private takeTicks(tick: number): void {
    while (this.advancedThrough < tick) {
      const next = this.advancedThrough + 1;
      this.remote.advance(next, this.started ? NO_EVENTS : this.log.replayDue(next));
      this.advancedThrough = next;
      if (this.authority) this.raiseCrimes(next);
    }
  }

  /** The crimes the brain has come to the point of committing at `tick`: each is a host event, so a cop can stop it before the brain commits it. */
  private raiseCrimes(tick: number): void {
    const due = this.crimeDesk.collect(this.remote.state, tick, this.crimesDue);
    for (let at = 0; at < due; at++) this.log.logHostEvent(EVENT_KIND.crime, this.crimesDue[at]!, tick / DECISION_HZ);
  }

  /** A body ahead of whoever pushes a pram, where the front steps let her be drawn, joins those on foot, for people to walk round. */
  private addPrams(): void {
    const { x, z, activity, shown, yaw } = this.poses;
    const { brainX, brainZ, velocityX, velocityZ } = this.separation;
    const { laneWalking, wayX, wayZ } = this.placing;
    for (let resident = 0; resident < this.separation.capacity; resident++) {
      if (activity[resident] !== ACTIVITY.pushPram || shown[resident] === 0) continue;
      x[resident] = brainX[resident]!;
      z[resident] = brainZ[resident]!;
      if (laneWalking[resident] === 1) this.stoops?.keepOut(x, z, resident, wayX, wayZ);
      this.walkers.addPram(resident, PRAM_AHEAD, x, z, yaw, velocityX, velocityZ);
    }
  }

  /** Tells the separation who goes hand in hand: the two are pushed as one. */
  private joinHands(): void {
    const { activity, partner, shown } = this.poses;
    const { together, capacity } = this.separation;
    together.fill(-1);
    for (let child = 0; child < capacity; child++) {
      if (activity[child] !== ACTIVITY.ledByHand || shown[child] === 0) continue;
      const lead = partner[child]!;
      if (lead < 0 || shown[lead] === 0 || activity[lead] !== ACTIVITY.leadChild) continue;
      together[child] = lead;
      together[lead] = child;
    }
  }

  /** Of every two who go hand in hand, the longer of their moves from (`fromX`, `fromZ`) to (`toX`, `toZ`) goes to both: they stay side by side, and no farther off than one alone may be. */
  private moveTogether(fromX: Float32Array, fromZ: Float32Array, toX: Float32Array, toZ: Float32Array): void {
    const { activity, partner, shown } = this.poses;
    for (let child = 0; child < this.separation.capacity; child++) {
      if (activity[child] !== ACTIVITY.ledByHand || shown[child] === 0) continue;
      const lead = partner[child]!;
      if (lead < 0 || shown[lead] === 0 || activity[lead] !== ACTIVITY.leadChild) continue;
      const childX = toX[child]! - fromX[child]!;
      const childZ = toZ[child]! - fromZ[child]!;
      const leadX = toX[lead]! - fromX[lead]!;
      const leadZ = toZ[lead]! - fromZ[lead]!;
      if (childX * childX + childZ * childZ > leadX * leadX + leadZ * leadZ) {
        toX[lead] = fromX[lead]! + childX;
        toZ[lead] = fromZ[lead]! + childZ;
      } else {
        toX[child] = fromX[child]! + leadX;
        toZ[child] = fromZ[child]! + leadZ;
      }
    }
  }

  /** The drawn spots: the brain's, with the players on foot and the prams as bodies that do not give way, pushed apart, two who go hand in hand always together; then the bumps and pushes the closing pairs make. */
  private separate(seconds: number): void {
    const separation = this.separation;
    const walkers = this.walkers;
    const afoot = walkers.count;
    this.addPrams();
    for (let walker = 0; walker < WALKER_CAPACITY; walker++) {
      const body = separation.capacity + walker;
      const there = walker < walkers.count;
      separation.present[body] = there ? 1 : 0;
      separation.fixed[body] = 1;
      if (!there) continue;
      separation.brainX[body] = walkers.x[walker]!;
      separation.brainZ[body] = walkers.z[walker]!;
      separation.velocityX[body] = walkers.velocityX[walker]!;
      separation.velocityZ[body] = walkers.velocityZ[walker]!;
    }
    walkers.count = afoot;
    separation.now[0] = seconds;
    this.joinHands();
    separation.resolve();
    const { x, z, shown, onSpur } = this.poses;
    const { laneWalking, doorStanding, wayX, wayZ, spurLeft } = this.placing;
    const stoops = this.stoops;
    const { screens } = this.map;
    for (let resident = 0; resident < separation.capacity; resident++) {
      if (shown[resident] === 0) continue;
      x[resident] = separation.drawX[resident]!;
      z[resident] = separation.drawZ[resident]!;
      if (screens !== undefined && separation.fixed[resident] === 0) keepOffScreens(screens, x, z, resident, separation.brainX, separation.brainZ);
      if (stoops === null) continue;
      if (laneWalking[resident] === 1) stoops.keepOut(x, z, resident, wayX, wayZ);
      else if (doorStanding[resident] === 1) {
        const pushed = x[resident] !== separation.brainX[resident] || z[resident] !== separation.brainZ[resident];
        stoops.keepOn(x, z, resident, pushed ? BODY_GAP : 0);
      } else if (onSpur[resident] === 1 && spurLeft[resident]! >= 0) stoops.leadOut(x, z, resident, spurLeft);
    }
    this.moveTogether(separation.drawX, separation.drawZ, x, z);
    this.noteContacts(seconds);
    this.writeActivity(seconds);
    this.writeHeld(seconds);
  }

  /** What each one has in the hand, read from the rows once a tick, and how far through a sip or a bite of it. */
  private writeHeld(seconds: number): void {
    const { held, use } = this.poses;
    const tick = tickAt(seconds);
    const ticked = tick !== this.heldTick;
    this.heldTick = tick;
    for (let resident = 0; resident < this.separation.capacity; resident++) {
      if (ticked) writeHand(this.state, resident, tick, this.poses);
      if (held[resident] === 0) use[resident] = 0;
      else writeTasting(held[resident]!, resident, seconds, use);
    }
  }

  /** Pairs whose brain spots touch turn a shoulder to each other, or stagger when they are drawn into each other hard (every peer draws it); on the host, a hard collision or a player's shove is a push event. */
  private noteContacts(seconds: number): void {
    const separation = this.separation;
    const { pairFirst, pairSecond, pairDistance, pairClosing, brainX, brainZ, drawX, drawZ, velocityX, velocityZ } = separation;
    const prams = separation.capacity + this.walkers.count;
    for (let at = 0; at < separation.pairCount; at++) {
      const distance = pairDistance[at]!;
      if (distance >= BUMP_DISTANCE) continue;
      const closing = pairClosing[at]!;
      const first = pairFirst[at]!;
      const second = pairSecond[at]!;
      const byWalker = second >= separation.capacity;
      if (second >= prams || separation.fixed[first] === 1 || (!byWalker && separation.fixed[second] === 1)) continue;
      if (closing >= BUMP_CLOSING_SPEED) {
        const drawnX = drawX[first]! - drawX[second]!;
        const drawnZ = drawZ[first]! - drawZ[second]!;
        const code = closing >= HARD_CLOSING_SPEED && drawnX * drawnX + drawnZ * drawnZ < STAGGER_SQUARED ? ACTIVITY.bump : ACTIVITY.brush;
        this.startBump(first, byWalker ? NOT_A_CIVILIAN : second, code, seconds);
        if (!byWalker) this.startBump(second, first, code, seconds);
      }
      if (!this.authority) continue;
      if (byWalker) {
        if (this.walkers.shoves[second - separation.capacity] === 0) continue;
        if (distance < WALKER_PUSH_DISTANCE && closing >= WALKER_PUSH_CLOSING_SPEED) this.raiseBearingPush(first, brainX[second]!, brainZ[second]!, seconds, EVENT_KIND.walker);
        continue;
      }
      if (distance >= HARD_DISTANCE || closing < HARD_CLOSING_SPEED) continue;
      const apartX = brainX[first]! - brainX[second]!;
      const apartZ = brainZ[first]! - brainZ[second]!;
      const firstIntoSecond = -(velocityX[first]! * apartX + velocityZ[first]! * apartZ);
      const secondIntoFirst = velocityX[second]! * apartX + velocityZ[second]! * apartZ;
      if (firstIntoSecond > secondIntoFirst) this.raisePush(second, first, seconds);
      else this.raisePush(first, second, seconds);
    }
  }

  private startBump(resident: number, partner: number, code: number, seconds: number): void {
    const isHarder = code === ACTIVITY.bump && this.bumpCode[resident] === ACTIVITY.brush;
    if (!isHarder && seconds - this.bumpSince[resident]! < CONTACT_SECONDS + BUMP_COOLDOWN_SECONDS) return;
    this.bumpSince[resident] = seconds;
    this.bumpCode[resident] = code;
    this.bumpPartner[resident] = partner;
  }

  /** A civilian with nothing of the brain's to do bumps for the clip's length after a bump. */
  private writeActivity(seconds: number): void {
    const { shown, activity, activityClock, activityLeft, partner } = this.poses;
    for (let resident = 0; resident < this.separation.capacity; resident++) {
      if (shown[resident] === 0) continue;
      const hitAge = seconds - this.hitSince[resident]!;
      if (this.state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.species] !== SPECIES.person) {
        dart(this.poses, resident, this.hitSince, this.separation.now);
        continue;
      }
      const isAtEase = activity[resident] === ACTIVITY.none || HABITS.has(activity[resident]!);
      const isHitAtEase = isAtEase || DROPS_WHEN_HIT.has(activity[resident]!);
      if (isHitAtEase && hitAge >= 0 && hitAge < ACTIVITY_SECONDS.hit) {
        activity[resident] = ACTIVITY.hit;
        activityClock[resident] = hitAge;
        activityLeft[resident] = ACTIVITY_SECONDS.hit - hitAge;
        partner[resident] = NOT_A_CIVILIAN;
        continue;
      }
      // A child rubs its head after that, walking or not.
      const rubbed = hitAge - ACTIVITY_SECONDS.hit;
      if (isHitAtEase && rubbed >= 0 && rubbed < ACTIVITY_SECONDS.wipeSweat && this.poses.age[resident]! < ADULT_AGE) {
        activity[resident] = ACTIVITY.wipeSweat;
        activityClock[resident] = rubbed;
        activityLeft[resident] = ACTIVITY_SECONDS.wipeSweat - rubbed;
        partner[resident] = NOT_A_CIVILIAN;
        continue;
      }
      const age = seconds - this.bumpSince[resident]!;
      if (!isAtEase || age < 0 || age >= CONTACT_SECONDS) continue;
      activity[resident] = this.bumpCode[resident]!;
      activityClock[resident] = age;
      activityLeft[resident] = CONTACT_SECONDS - age;
      partner[resident] = this.bumpPartner[resident]!;
    }
  }

  /** Whether a push may be logged: at most one for a resident (as victim or pusher) in `PUSH_LOCKOUT_SECONDS`; a push let through locks its residents out. */
  private mayPush(victim: number, pusher: number, seconds: number): boolean {
    if (seconds - this.pushedAt[victim]! < PUSH_LOCKOUT_SECONDS) return false;
    if (pusher !== NOT_A_CIVILIAN && seconds - this.pushedAt[pusher]! < PUSH_LOCKOUT_SECONDS) return false;
    this.pushedAt[victim] = seconds;
    if (pusher !== NOT_A_CIVILIAN) this.pushedAt[pusher] = seconds;
    return true;
  }

  /** A push by a civilian or (`NOT_A_CIVILIAN`) a car, on the host. */
  private raisePush(victim: number, pusher: number, seconds: number): void {
    if (this.mayPush(victim, pusher, seconds)) this.logPush(victim, pusher, seconds);
  }

  /** A player on foot at (`walkerX`, `walkerZ`) shoved `victim`: the push triple, then a `walker` triple of the bearing from the victim's brain spot to him, so the brain tells a shove from a car's nudge and turns the fight his way. */
  /** A push by a body at (x, z) that is not a civilian, logged with the bearing to it (`party`: `EVENT_KIND.walker` for the player on foot, `EVENT_KIND.car` for a car): the one pushed turns on it. */
  private raiseBearingPush(victim: number, x: number, z: number, seconds: number, party: number): void {
    // A dog of the table has no row that could turn on anybody.
    if (victim >= this.poses.count || !this.mayPush(victim, NOT_A_CIVILIAN, seconds)) return;
    this.befell?.(victim, OUT_HOW.work);
    const { separation, poses } = this;
    const placed = separation.present[victim] === 1;
    const turns = detAtan2(x - (placed ? separation.brainX : poses.x)[victim]!, z - (placed ? separation.brainZ : poses.z)[victim]!) / (2 * Math.PI);
    this.log.logHostEvent(EVENT_KIND.push, victim, seconds);
    this.log.logHostEvent(party, Math.round(turns * WALKER_BEARING_STEPS) & (WALKER_BEARING_STEPS - 1), seconds);
  }

  /** The victim's triple, then the pusher's `alongside` triple when the pusher is a civilian (a car, or a knock, has none): the wire's subject is 16 bits. */
  private logPush(victim: number, pusher: number, seconds: number): void {
    this.log.logPair(EVENT_KIND.push, victim, pusher, seconds);
  }

  /** The shown civilian nearest a blow struck at (x, z), his feet at `feet` m, along (dirX, dirZ), within its `reach` m and arc, whom no body stands for (`held`) and who is not `spared`; -1 for none, or without authority. */
  punchTarget(x: number, feet: number, z: number, dirX: number, dirZ: number, held: Uint8Array | null, reach = FIST.reach, spared: ((who: number) => boolean) | null = null): number {
    if (!this.authority) return -1;
    const { x: px, z: pz, shown, feetY } = this.poses;
    let nearest = -1;
    let nearestGap = Infinity;
    for (let resident = 0; resident < this.poses.bodies; resident++) {
      if (shown[resident] === 0 || (held !== null && held[resident] === 1) || spared?.(resident) === true) continue;
      const gap = punchGap(x, z, dirX, dirZ, px[resident]!, pz[resident]!, feetY[resident]! - feet, reach);
      if (gap < 0 || gap >= nearestGap) continue;
      nearestGap = gap;
      nearest = resident;
    }
    return nearest;
  }

  /** Whether `who` of the drawn is a grown-up resident: no child, no animal. */
  isGrownUp(who: number): boolean {
    const { count, age } = this.poses;
    return who < count && age[who]! >= ADULT_AGE && this.state.ints[who * RESIDENT_INT_STRIDE + RESIDENT_INT.species] === SPECIES.person;
  }

  /** Whether `who` of the drawn is a child: a resident, and no animal. */
  isChild(who: number): boolean {
    const { count, age } = this.poses;
    return who < count && age[who]! < ADULT_AGE && this.state.ints[who * RESIDENT_INT_STRIDE + RESIDENT_INT.species] === SPECIES.person;
  }

  /** Host: a bat or a club swung from (x, z), his feet at `feet` m, along (dirX, dirZ) goes past every child within its `reach` m and arc, and each runs from it (`EVENT_KIND.scared`). */
  scareChildren(x: number, feet: number, z: number, dirX: number, dirZ: number, reach: number): void {
    const { count, shown, x: px, z: pz, feetY } = this.poses;
    for (let who = 0; who < count; who++) {
      if (shown[who] === 1 && this.isChild(who) && punchGap(x, z, dirX, dirZ, px[who]!, pz[who]!, feetY[who]! - feet, reach) >= 0) this.raiseEvent(EVENT_KIND.scared, who);
    }
  }

  /** The player's punch from (x, z) landed on `resident`: she may turn on him (the push a walker's bump raises) and plays the hit clip. */
  punched(resident: number, x: number, z: number, seconds: number): void {
    if (!this.authority) return;
    this.raiseBearingPush(resident, x, z, seconds, EVENT_KIND.walker);
    this.hitSince[resident] = seconds;
    this.log.postBatch();
  }

  /** Whether `who` is a cat, or a dog of the table. */
  isAnimal(who: number): boolean {
    return who >= this.poses.count || this.state.ints[who * RESIDENT_INT_STRIDE + RESIDENT_INT.species] !== SPECIES.person;
  }

  /** Something small has hit `who` on its way (dirX, dirZ), level and a unit: she plays the hit clip, with nobody to turn on, a child rubs its head after it, an animal makes off. Nobody is hurt. Drawing only, so every machine says it for itself. */
  stung(who: number, seconds: number, dirX: number, dirZ: number): void {
    if (who >= this.poses.count) this.dogs.shy(who - this.poses.count, seconds, dirX, dirZ);
    else this.hitSince[who] = seconds;
  }

  /** Host: `resident` has a score to settle with the player at (x, z): she may turn on him, as after a shove. */
  goFor(resident: number, x: number, z: number, seconds: number): void {
    if (!this.authority) return;
    this.raiseBearingPush(resident, x, z, seconds, EVENT_KIND.walker);
    this.log.postBatch();
  }

  /** The player's blow fells `resident` (a knock-out): hidden, thrown along (dirX, dirZ), the knock in the log. */
  knockOut(resident: number, seconds: number, dirX: number, dirZ: number): void {
    if (!this.authority || this.poses.shown[resident] === 0) return;
    const x = this.poses.x[resident]!;
    const z = this.poses.z[resident]!;
    this.knockDown(resident, seconds, felled(resident, x, groundUnder(this.poses, resident, x, z), z, dirX, dirZ, blankStrike()));
    // A punch lands between steps: posted now, the brain hides her before the next step's poses (as `noteWallHit` posts), not a frame after.
    this.log.postBatch();
  }

  /** Host: a bullet takes drawn resident `resident`, at `point`: she is knocked down along it, as by a car's knock; without a point she is launched whole at `speed` m/s. */
  shoot(resident: number, seconds: number, dirX: number, dirZ: number, speed: number, point?: StrikePoint): void {
    if (!this.authority || this.poses.shown[resident] === 0) return;
    const x = this.poses.x[resident]!;
    const z = this.poses.z[resident]!;
    const strike = felled(resident, x, groundUnder(this.poses, resident, x, z), z, dirX, dirZ, blankStrike());
    strike.vx = Math.fround(dirX * speed);
    strike.vz = Math.fround(dirZ * speed);
    strike.point = point;
    this.knockDown(resident, seconds, strike);
    // A shot lands between steps: posted now, as `knockOut` posts.
    this.log.postBatch();
  }

  /** The host's hits meet the body the player sees. The separation is a pure function of the brain's spots and the fixed bodies, and a client hears the knock as an event, so the host's drawn spots are the authority; a client's own walker shifts only its drawn spots, never a hit. */
  private findHits(cars: readonly DeformableCar[], seconds: number): void {
    const { x, z, yaw, shown, bodies } = this.poses;
    for (let carIndex = 0; carIndex < cars.length; carIndex++) {
      const car = cars[carIndex]!;
      const carX = car.group.position.x;
      const carZ = car.group.position.z;
      const carSpeed = hypot2(car.velocity.x, car.velocity.z);
      const flying = noteFlying(car, this.flying);
      const coming = carSpeed >= DANGER_MIN_SPEED;
      for (let resident = 0; resident < bodies; resident++) {
        if (shown[resident] === 0) continue;
        const spotX = x[resident]!;
        const spotZ = z[resident]!;
        if (coming) this.aftermath.watchApproach(resident, carIndex, spotX - carX, spotZ - carZ, car.velocity.x, car.velocity.z, carSpeed, seconds);
        const apartX = carX - spotX;
        const apartZ = carZ - spotZ;
        const near = apartX * apartX + apartZ * apartZ <= CAR_REACH_SQUARED;
        const partNear = flying > 0 && flyingNear(this.flying, flying, spotX, spotZ);
        if (!near && !partNear) continue;
        const spotY = groundUnder(this.poses, resident, spotX, spotZ);
        const by = runDownBy(car, spotX, spotZ, spotY, partNear ? 0 : LOOSE_BODIES, sizeOf(this.poses, resident));
        if (by !== RUN_DOWN.no) this.knockDown(resident, seconds, thrownBy(by, car, carIndex, resident, spotX, spotY, spotZ, detSin(yaw[resident]!), detCos(yaw[resident]!), blankStrike()));
        else if (near && carSpeed >= CAR_NUDGE_SPEED && carGap(car, spotX, spotZ) < CAR_NUDGE_GAP) this.raiseBearingPush(resident, carX, carZ, seconds, EVENT_KIND.car);
      }
    }
  }

  /** Host: the fights' blows that landed since the last step (`blowsFrom` to `seconds`, handed over in the blow's fields so no double crosses a call boxed). The blow that reaches its victim's knock-out count fells her as a car's knock does, with the striker named. */
  private findPunches(): void {
    const state = this.remote.state;
    const blow = this.blow;
    blow.fromSeconds = this.blowsFrom;
    blow.toSeconds = this.seconds;
    for (let from = 0; ; ) {
      const striker = findCivilianBlow(state, from, blow);
      if (striker < 0) return;
      from = striker + 1;
      const victim = blow.victim;
      const fightTick = state.ints[victim * RESIDENT_INT_STRIDE + RESIDENT_INT.fightTick]!;
      if (this.blowsFight[victim] !== fightTick) {
        this.blowsFight[victim] = fightTick;
        this.blows[victim] = 0;
        this.blowsLanded[victim] = -Infinity;
        this.knockoutAt[victim] = knockoutBlow(state.seed, victim, fightTick);
      }
      if (blow.landing <= this.blowsLanded[victim]!) continue;
      this.blowsLanded[victim] = blow.landing;
      this.blows[victim] = this.blows[victim]! + 1;
      const knockout = this.knockoutAt[victim]!;
      if (knockout === 0 || this.blows[victim] !== knockout || this.poses.shown[victim] === 0) continue;
      this.knockDown(victim, this.seconds, felledBy(this.poses, victim, striker, blankStrike()), striker);
    }
  }

  private knockDown(resident: number, seconds: number, strike: FigureStrike, by = NOT_A_CIVILIAN): void {
    this.befell?.(resident, OUT_HOW.fell);
    this.aftermath.knockedDown(resident, seconds, this.poses);
    this.poses.shown[resident] = 0;
    this.struck.push(strike);
    this.log.logHostEvent(EVENT_KIND.knock, resident, seconds);
    if (resident < this.poses.count) {
      this.logPush(resident, by, seconds);
      return;
    }
    // No row says where a dog of the table is.
    this.log.logHostEvent(EVENT_KIND.spotX, spotSubject(this.poses.x[resident]!), seconds);
    this.log.logHostEvent(EVENT_KIND.spotZ, spotSubject(this.poses.z[resident]!), seconds);
  }
}
