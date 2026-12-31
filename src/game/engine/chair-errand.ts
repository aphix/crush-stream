import { ACTIVITY, ACTIVITY_OPEN_ENDED, ACTIVITY_SECONDS } from "../ai/civilians/civilian-activity.ts";
import { DECISION_HZ, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import type { CrowdWalkers } from "../ai/civilians/crowd-walkers.ts";
import { FootWalkers } from "../ai/openworld-crime/foot-walkers.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { BODY_KIND, type BodyFrame } from "../net/body-codec.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { writePoseRows } from "./openworld-shared.ts";

/** His chair: whether it is still where he goes for it, taking it, setting it up at the kerb, and letting it stand where he is. */
type ErrandChair = {
  isThere(): boolean;
  take(): void;
  setUp(): void;
  drop(x: number, z: number): void;
};

type ErrandCrowd = Pick<CivilianCrowd, "state" | "poses" | "putOut" | "dress" | "befell">;

/** What he is at: on his way to the chair, down to it, on his way to the kerb with it, setting it up there, and after his own row, which has gone on meanwhile. */
const STAGE = { none: 0, go: 1, lift: 2, bring: 3, setUp: 4, follow: 5 } as const;
const HIM = 0;
const WALK = 1.5;
/** He catches up with where his row has him at this pace (m/s). */
const HURRY = 2.2;
/** How near (m) he goes to the chair and to its spot at the kerb, and to where his row has him before it takes over. */
const REACH = 0.65;
const CAUGHT_UP = 0.15;
/** He goes for a chair no farther off than this (m). */
const FETCHES_WITHIN = 30;
/** Within this (m) of his door he is on its steps. */
const ON_HIS_STEPS_M = 2.2;
/** This near (m) to the chair or its spot at the kerb a body of his would shove it. */
const AT_CHAIR_M = 1.5;
/** So far into the clip (s) his hand is at the chair. */
const TAKES_AT = 0.8;
/** After a fall or a hit he does not set out again for this long (s): he may lie for 8 s of it. */
const SHAKEN_S = 12;
/** No stage goes on longer than this (s). */
const STAGE_MOST = 60;
const ANY_WAY = { x: 0, z: 0 };

/**
 * Whoever guards his parking spot is home, his chair is in his space yet, and somebody watches: he goes and fetches it, sets it up at the kerb and goes on with his day. On the machine that has the city; `SavedSpot` says when.
 * He is drawn where his row does not have him, as `CityWorks`' worker is; whatever ends it (hit, shot) puts him out there (`comeOff`).
 */
export class ChairErrand {
  private readonly crowd: ErrandCrowd;
  private readonly chair: ErrandChair;
  private readonly walkers: FootWalkers;
  private readonly spot = { x: 0, y: 0, z: 0 };
  private readonly sent = Int32Array.of(-1);
  private stage: number = STAGE.none;
  private clock = 0;
  private owner = NO_PLACE;
  private chairX = 0;
  private chairZ = 0;
  private seatX = 0;
  private seatZ = 0;
  private doorX = 0;
  private doorZ = 0;
  private hasChair = false;
  private shakenTill = 0;

  constructor(crowd: ErrandCrowd, chair: ErrandChair) {
    this.crowd = crowd;
    this.chair = chair;
    this.walkers = new FootWalkers(crowd.state.map.graph, 1, null);
    const others = crowd.befell;
    crowd.befell = (resident, how) => {
      if (this.isOut && resident === this.owner) this.comeOff(how);
      else others?.(resident, how);
    };
  }

  /** Whether he is at it, till his row has him again. */
  get isOut(): boolean {
    return this.stage !== STAGE.none;
  }

  /** Whether he was broken off just now, and goes for it again in a while. */
  get isShaken(): boolean {
    return this.crowd.state.nextTick < this.shakenTill;
  }

  /** He, while he is out and right at the chair or at its spot at the kerb; -1 otherwise. */
  get atChair(): number {
    const x = this.walkers.x[HIM]!;
    const z = this.walkers.z[HIM]!;
    const isNear = hypot2(x - this.chairX, z - this.chairZ) < AT_CHAIR_M || hypot2(x - this.seatX, z - this.seatZ) < AT_CHAIR_M;
    return this.isOut && isNear ? this.owner : NO_PLACE;
  }

  /** Resident `owner`, who is home, goes for the chair at (x, z) and brings it to (seatX, seatZ): from where he is, or out of his door. False when he is neither near nor indoors at home. */
  start(owner: number, x: number, z: number, seatX: number, seatZ: number): boolean {
    const { poses, state } = this.crowd;
    const base = owner * RESIDENT_INT_STRIDE;
    const isDrawn = poses.shown[owner] === 1;
    const home = state.ints[base + RESIDENT_INT.home]!;
    const isIndoors = state.ints[base + RESIDENT_INT.place] === home && state.ints[base + RESIDENT_INT.arriveTick]! <= state.nextTick;
    if (isDrawn ? hypot2(poses.x[owner]! - x, poses.z[owner]! - z) > FETCHES_WITHIN : !isIndoors) return false;
    const { doorX, doorZ } = state.map.places[home]!;
    this.doorX = doorX;
    this.doorZ = doorZ;
    this.walkers.place(HIM, isDrawn ? poses.x[owner]! : doorX, isDrawn ? poses.z[owner]! : doorZ);
    if (isDrawn) this.walkers.yaw[HIM] = poses.yaw[owner]!;
    else this.crowd.dress(owner);
    this.owner = owner;
    this.chairX = x;
    this.chairZ = z;
    this.seatX = seatX;
    this.seatZ = seatZ;
    this.hasChair = false;
    this.enter(STAGE.go);
    return true;
  }

  /** Once a crowd step, after everybody is placed by their rows and before anything else looks at where they are. */
  step(dt: number): void {
    if (!this.isOut) return;
    if (!this.isAlive()) {
      this.stop();
      return;
    }
    this.clock += dt;
    if (this.stage === STAGE.go && !this.chair.isThere()) this.enter(STAGE.follow);
    if (this.stage === STAGE.go) {
      if (this.walkTo(this.chairX, this.chairZ, REACH, WALK, dt)) this.enter(STAGE.lift);
    } else if (this.stage === STAGE.lift) this.lift();
    else if (this.stage === STAGE.bring) {
      if (this.walkTo(this.seatX, this.seatZ, REACH, WALK, dt)) this.enter(STAGE.setUp);
    } else if (this.stage === STAGE.setUp) this.setUp();
    else this.follow(dt);
  }

  /** He is a body the others step round and cars stop for. */
  feed(walkers: CrowdWalkers): void {
    if (!this.isOut) return;
    const { x, z, yaw, speed } = this.walkers;
    walkers.addBody(x[HIM]!, z[HIM]!, detSin(yaw[HIM]!) * speed[HIM]!, detCos(yaw[HIM]!) * speed[HIM]!);
  }

  /** His record for the guests, under his own number. */
  writePoses(out: BodyFrame, poses: CrowdPoses): void {
    this.sent[0] = this.isOut ? this.owner : -1;
    writePoseRows(out, BODY_KIND.civilian, poses, this.sent, 1);
  }

  private isAlive(): boolean {
    return this.crowd.state.ints[this.owner * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] === 1;
  }

  /** It is broken off: he is on his feet there, on every machine, and so is the chair he had. */
  private comeOff(how: number): void {
    const { spot, walkers } = this;
    this.stop();
    this.shakenTill = this.crowd.state.nextTick + SHAKEN_S * DECISION_HZ;
    spot.x = walkers.x[HIM]!;
    spot.z = walkers.z[HIM]!;
    if (this.isAlive()) this.crowd.putOut(this.owner, how, spot, ANY_WAY);
  }

  private stop(): void {
    this.stage = STAGE.none;
    if (this.hasChair) this.chair.drop(this.walkers.x[HIM]!, this.walkers.z[HIM]!);
    this.hasChair = false;
  }

  private enter(stage: number): void {
    this.stage = stage;
    this.clock = 0;
  }

  private lift(): void {
    this.walkers.face(HIM, this.chairX, this.chairZ);
    if (!this.hasChair && this.clock >= TAKES_AT && this.chair.isThere()) {
      this.chair.take();
      this.hasChair = true;
    }
    this.pose(ACTIVITY.pickUp, ACTIVITY_SECONDS.pickUp - this.clock);
    if (this.clock >= ACTIVITY_SECONDS.pickUp) this.enter(this.hasChair ? STAGE.bring : STAGE.follow);
  }

  private setUp(): void {
    this.walkers.face(HIM, this.seatX, this.seatZ);
    if (this.hasChair && this.clock >= TAKES_AT) {
      this.chair.setUp();
      this.hasChair = false;
    }
    this.pose(ACTIVITY.pickUp, ACTIVITY_SECONDS.pickUp - this.clock);
    if (this.clock >= ACTIVITY_SECONDS.pickUp) this.enter(STAGE.follow);
  }

  /** After his row, which has him at his seat or off to something else; indoors: to his door. */
  private follow(dt: number): void {
    const { poses } = this.crowd;
    const { owner } = this;
    const isRowOut = poses.shown[owner] === 1;
    if (this.walkTo(isRowOut ? poses.x[owner]! : this.doorX, isRowOut ? poses.z[owner]! : this.doorZ, CAUGHT_UP, HURRY, dt)) this.stop();
  }

  /** On to (x, z); whether he is within `reach` m of it, or has tried for too long. */
  private walkTo(x: number, z: number, reach: number, pace: number, dt: number): boolean {
    const { walkers } = this;
    const gap = hypot2(x - walkers.x[HIM]!, z - walkers.z[HIM]!);
    const isThere = gap <= reach || this.clock > STAGE_MOST;
    if (isThere) walkers.carry(HIM, 0, dt);
    else walkers.moveToward(HIM, x, z, Math.min(pace * dt, gap), dt);
    this.pose(ACTIVITY.none, ACTIVITY_OPEN_ENDED);
    return isThere;
  }

  /** He is drawn where he is, doing `activity` for `left` s more, the chair in his hand while he has it. */
  private pose(activity: number, left: number): void {
    const { owner, walkers } = this;
    const { poses } = this.crowd;
    poses.shown[owner] = 1;
    poses.abed[owner] = 0;
    poses.lying[owner] = 0;
    poses.x[owner] = walkers.x[HIM]!;
    poses.z[owner] = walkers.z[HIM]!;
    poses.yaw[owner] = walkers.yaw[HIM]!;
    poses.speed[owner] = walkers.speed[HIM]!;
    poses.stride[owner] = walkers.stride[HIM]!;
    // On his own steps he is lifted onto them (`liftWalkers`); any others he is kept out of.
    poses.feetY[owner] = 0;
    poses.surfaceY[owner] = 0;
    poses.floorY[owner] = 0;
    poses.onSpur[owner] = hypot2(walkers.x[HIM]! - this.doorX, walkers.z[HIM]! - this.doorZ) < ON_HIS_STEPS_M ? 1 : 0;
    poses.partner[owner] = -1;
    poses.activity[owner] = activity;
    poses.activityClock[owner] = activity === ACTIVITY.none ? 0 : this.clock;
    poses.activityLeft[owner] = left;
    poses.held[owner] = this.hasChair ? HELD.lawnChair : 0;
  }
}
