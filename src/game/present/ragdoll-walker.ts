import type { ImpulseJoint, Ray, RigidBody, World } from "@dimforge/rapier3d-simd";
import type { Rapier } from "../kernel/rapier.ts";
import { detAtan2, detCos, detSin, hypot2, hypot3 } from "../kernel/physics-core.js";
import { GRAVITY } from "../kernel/constants.ts";
import { weightShare } from "../scenes/figure-strike.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";
import { type Carry, HELD, heldItem, isSwung, isTasted } from "../world/openworld/held-items.ts";
import { SIP_SHORT } from "./civilian-anim-rig.ts";
import { raisedAt } from "./hand-grips.ts";
import { type Doll, PARTS, PERSON, TOTAL_MASS } from "./ragdoll-body.ts";
import { joinUp } from "./ragdoll-joints.ts";
import { chooseRoute, facingBearing, GETUP_ROUTES, type GetUpRoute, smooth, STAGE, stageAt, standingBearing } from "./walker-getup.ts";
import { Gait, GAIT } from "./walker-gait.ts";
import { FootLocks } from "./walker-feet.ts";
import { EDGE_DROP, TORSO_HEIGHT, WALK_STEP, WalkFloor } from "./walker-floor.ts";
import { Leap } from "./walker-leap.ts";
import { HANDS, HIPS, LEAP_END, RIDE_MOST } from "./walker-leap-moves.ts";
import { LeapPose } from "./walker-leap-pose.ts";
import { Reach } from "./walker-reach.ts";
import { Locomotion, WALK_SPEED } from "./walker-locomotion.ts";
import { ANG, FORCE_BASED, GETUP_GIMBAL, HOLD, limber, LIN, MOTOR_FLOOR, MOTORS, STAND_GIMBAL, turnDampingShare, turnShare } from "./walker-motors.ts";
import { leanedQuaternion, nlerp, pitchedQuaternion, spinBetween, uprightness, wrapAngle } from "./walker-math.ts";

/**
 * The player's body on foot: a dummy of the ragdoll pool held up and walked. His root is driven, not simulated: a kinematic frame moves at the speed
 * and facing `Locomotion` gives (a run in 0.3 s, a sprint in a second) and holds the torso through stiff linear and angular motors, with the weight and
 * the push fed forward, while every limb is a joint motor chasing the planted-foot gait of `walker-gait.ts`. The same ten Rapier bodies and nine joints
 * as a thrown driver, so a hit that changes his speed by more than he can brace for drops his strength (the motors weaken, he stumbles), and past a
 * tilt, or struck by a car (`struck`), he goes limp: a ragdoll. Once the player asks to walk again he funnels into a get-up (`walker-getup.ts`): by how he
 * lies he regrounds, rolls onto his stomach first, or pushes up from his hands and knees; the frame leans his torso through the stages while a bounded
 * lift takes most of his weight and the limb motors, ramped up from limp, reach each stage's pose and push on the ground. Then the root is seeded where
 * he stands and he walks on.
 */

/** At no strength a limb keeps this share of its stiffness: a stumble weakens him, it does not unstring him. */
const LIMP_LIMB_SHARE = 0.08;

/** A frame's change in his speed (m/s) beyond what walking and gravity make is a hit; the strength it costs grows over this span. */
const HIT_SPEED = 1;
const HIT_SPAN = 3;
/** The share of strength a full hit takes, and the seconds strength takes to come back. */
const HIT_DROP = 0.9;
const RECOVER_SECONDS = 0.6;
/** How his right arm strikes a blow: how long it takes (s), until when it is drawn back and until when it is out, and its shoulder's and elbow's targets then, how far (rad) it is spread from his side and how far it is turned about itself. */
type ArmPose = readonly [arm: number, elbow: number, spread: number, turn: number];
type Strike = { readonly seconds: number; readonly backBy: number; readonly outBy: number; readonly back: ArmPose; readonly out: ArmPose };
const PUNCH: Strike = { seconds: 0.45, backBy: 0.12, outBy: 0.22, back: [-0.6, -1.7, 0, 0], out: [-1.45, -0.1, 0, 0] };
/** The joints an `ArmPose` is for, in its order. */
const PUNCH_JOINTS = [GAIT.ARM_R, GAIT.ELBOW_R, GAIT.ARM_ROLL_R, GAIT.ARM_TURN_R] as const;
/** What is swung comes over his shoulder, clear of his head, and down across before him. Fitted on the standing body. */
const SWING: Strike = { seconds: 0.62, backBy: 0.13, outBy: 0.34, back: [-1, -2.2, 0, 0.3], out: [-0.45, 0, 0, -0.6] };
/** The same swing at what is low before him (a hood, a tire, a can), `LOW_RISE` m down a level metre or steeper: between the two his arm goes as far down as he strikes. Fitted on the standing body with a golf club: its head passes 1.3 m up in the one and 0.75 m in the other as the blow lands, a metre ahead of him. */
const SWING_LOW: ArmPose = [0.2, 0, 0, -0.6];
const LOW_RISE = -0.6;
/** Where his swing meets something hard it comes back this share of the way it came. */
const REBOUND = 0.45;
/** At a golf ball his arm has the club down before him, and goes this far back when it is wound up all the way. Tuned by eye. */
const AT_BALL: ArmPose = [-0.25, -0.55, -0.12, 0];
const WOUND_UP: ArmPose = [1.2, -1.1, 0.2, 0];
/** From there it goes through the ball and up, less than half a turn: past that the joint takes the short way, over his back. A putt goes only just past the ball. */
const DRIVE: Strike = { seconds: 0.88, backBy: 0, outBy: 0.42, back: [-1.6, -0.8, -0.1, 0], out: [-1.6, -0.8, -0.1, 0] };
const PUTT: Strike = { seconds: 0.82, backBy: 0, outBy: 0.3, back: [-0.55, -0.55, -0.12, 0], out: [-0.55, -0.55, -0.12, 0] };
/** How much stronger (times) the motors of an arm that strikes or holds something are. */
const PUNCH_STRENGTH = 4;
/** How his right arm holds what is in that hand, by how it is carried (`Carry`): its shoulder's and elbow's targets (rad): a gun held out toward its target (the thrown punch's, held), a cup level ahead of him, a phone at his ear, a broom's shaft before him; a bin's are both arms', which grip it before his chest. What hangs from the hand leaves the arm to the gait. Tuned by eye. */
const HOLD_ARM = { aimed: [-1.45, -0.1], upright: [-0.25, -1.4], front: [-0.5, -1], ear: [-0.75, -2.35], pole: [-0.45, -0.95], hanging: null, read: [-0.45, -1.5], shouldered: [-0.1, -2.15], lap: [-0.3, -1.35] } as const satisfies Record<Carry, readonly [number, number] | null>;
/** Its rim at his lips: `SIP` (`civilian-anim-rig.ts`) as this body's joints are driven, aimed past it by the arm's own weight on its motors: solved on the standing body, the elbow clear of its limit. */
const SIP_ARM = -1.27;
const SIP_TURN = -0.92;
const SIP_ROLL = 0.31;
const SIP_ELBOW = -1.91;
/** Both arms spread by this much (rad) to take the palms to a load's sides. Tuned by eye. */
const LOAD_SPREAD = 0.12;
/** The balance fades as he tips: full up to this tilt cosine (18°) and gone at the other (50°). */
const BALANCE_FULL = 0.95;
const BALANCE_GONE = 0.64;
/** Past this tilt cosine (60°), or this torso height (m, a grown-up's, as every length of a standing body here is), he has fallen. */
const FALL_UPRIGHT = 0.5;
const FALL_HEIGHT = 0.75;
/** The player's control is read as held this many seconds after the last ask (the walk reads it each frame). */
const ASK_HOLD = 0.25;
/** A hand given to him holds this long (s). */
const HELPED_HOLD = 2;
/** A body lies at least this long (s) after going down, and has been still this long (s), before it gets up on the player's ask. */
const MIN_LIE = 1;
const LIE_STILL = 0.3;
/** The get-up's strength ramp (s): limp to full, so the limbs converge on the pose rather than snap to it. */
const GETUP_RAMP = 0.5;
/** The lift's share of his weight, its stiffness (N/m) and damping (N·s/m) toward the stage's height, and the most it pulls (as weights). */
const LIFT_WEIGHT_SHARE = 0.7;
const LIFT_STIFFNESS = 3000;
const LIFT_DAMPING = 600;
const LIFT_MAX_WEIGHTS = 1.25;
const WEIGHT = TOTAL_MASS * GRAVITY;
/** Standing again needs this tilt cosine (32°) and torso height (m). */
const STANDING_UPRIGHT = 0.85;
const STANDING_HEIGHT = 0.95;
/** The longest control step (s): a hitch does not turn the motors' targets into a jump. */
const MAX_DT = 0.05;
/** The torso may lag the root this far (m) before the root is brought back to it (a wall stops the root with him), and he then runs no faster than he is going plus this (m/s). */
const LEASH = 0.08;
const BLOCKED_MARGIN = 1;
/** Held back by a wall's edge he can clear (`WalkFloor.edgeAhead`), he sidesteps it at this speed (m/s), a shuffle (tuned by feel). */
const SIDESTEP_SPEED = 1;
/** The upward speed (m/s) of his torso past the root that his own hop over a riser explains: 2.0 measured at the most on the flight, and half again for margin. */
const HOP_EXPLAINS = 3;
/** The speed (m/s) of his torso out along `getOut`'s carry that his own step out explains: 1.9 measured at the most past a newel post, and half again for margin. */
const CARRY_EXPLAINS = 3;
/** The hold's spring rate (rad/s) on his whole mass: displacement times it is the speed a displaced torso springs back at. */
const HOLD_RATE = Math.sqrt(HOLD.stiffness / TOTAL_MASS);
/** A hop out goes on at most this far (m, a stride) past the way out to find ground clear of everything to come down on. */
const HOP_ON = 0.5;
/** A floor the walk knows and one the dummies' world has are the same within this (m). */
const SAME_FLOOR = 0.15;
/** A course's wall stops him this far (m) off, his chest's depth and a hand, when his body does not meet it. */
const WALL_CLEAR = 0.25;
/** Half a shin's breadth (m). */
const SHIN = 0.04;
/** The first of his limbs' parts (`PARTS`): the torso and the head come before. */
const FIRST_LIMB = 2;
/** He leaps only with this much of his strength, and feels no blow for this long (s) after he lands: his knees take that up. */
const LEAP_STRENGTH = 0.5;
const LANDING_S = 0.15;
/** A climb that goes on more than this (m) from one frame to the next has gone through the dark under a roof. */
const HANGS_APART = 0.6;
/** Back out of a slot he hung in (`Leap.back`) he does not walk into it again: he stops with its edge this far (m) before him, for as long as he goes at it and this long (s) after. Only where he hung: this far (m) ahead of him at most, and no farther (m) to a side than his shoulder. */
const SLOT_TOES = 0.15;
const SLOT_S = 1;
const SLOT_AHEAD = 1;
const SLOT_ASIDE = 0.3;
/** In a leap his torso turns to its lean at this rate (1/s), and to the edge he caught at this one. */
const LEAP_TURN = 14;
const EDGE_TURN = 12;
/** His feet's parts (`PARTS`), and a foot's half extents. */
const FEET = [10, 11] as const;
const FOOT_HALF = PARTS[10].h;

/** On his feet; in a leap (`Leap`: off the ground, over something or up onto it); hung on a ladder (`hang`); a ragdoll; getting up. */
type WalkState = "stand" | "leap" | "climb" | "down" | "getUp";

const _rot = { x: 0, y: 0, z: 0, w: 1 };
const _spin = { x: 0, y: 0, z: 0 };
const _linear = { x: 0, y: 0, z: 0 };
const _force = { x: 0, y: 0, z: 0 };
const _point = { x: 0, y: 0, z: 0 };
const ZERO = { x: 0, y: 0, z: 0 };
const GIMBAL_AXIS = { x: 0, y: 0, z: 1 };
/** No axis of the gimbal is locked: only its motors act on the torso. */
const NO_LOCKED_AXES: number = 0;

/** What stands between these heights (m) over his feet he does not step on (`WALK_STEP` is the most he does): his legs or his chest would be in it. */
const FACE_FROM = WALK_STEP + 0.02;
const FACE_TO = 1.15;
/** On his feet he comes to be drawn on his soles over this long (s), and off them again: before a step and with one foot this much (m) over the other he is not, since the lower he is drawn the deeper a shoe is in the stairs. */
const SOLES_S = 0.2;
const UNEVEN = 0.05;
/** He looks this far (m) ahead for it, half his breadth (m) to either side, and again this far (m) before the end of what he saw, a sprint's room to slow. */
const LOOK = 1.5;
const ROOM_TO_SLOW = 0.8;
const HALF_BREADTH = 0.15;
/** He looks again too once he has turned by this much (rad), stands this much (m) higher or lower, or has been before a face for this long (s): it may have driven off. */
const TURNED = 0.1;
const STEPPED = 0.1;
const AGAIN = 0.5;
/** A face is read at his middle and shoulders this thinly (half, m), up to this far (m) beyond where he meets it, and as no nearer to his own way than this (cosine off square to it). */
const SLIT = 0.02;
const FALLS_AWAY = 0.6;
/** Past the end of what he goes along he keeps off it for as long as his shoulder is over it and once more, looking again this often (m): his leg would go through its corner. */
const PAST_END = 0.15;
const SQUARE_LEAST = 0.25;
/** The ground about a man just stood up comes into the dummies' world with him, and a sweep finds it only after a step: his first looks, this many, hold for a frame. */
const FIRST_LOOKS = 3;
/** His toes are this far (m) before his torso's middle, and the outer side of his foot this far beside it: his middle stays so far off it, however he goes at it. */
const TOES = PARTS[10].c[2] + PARTS[10].h[2];
const FOOT_ACROSS = PARTS[11].h[0];
const FOOT_SIDE = PARTS[11].c[0] + FOOT_ACROSS;
/** Beside a face his shin stands this much (m) nearer it than his shoe, and going on his knee swings ahead of his toes by this much (m) per m/s. Tuned on the city's low solids to keep a shin under 3 cm in. */
const SHIN_ASIDE = 0.07;
const KNEE_AHEAD = 0.025;
/** He comes to it at no more than this much (m/s) per m left. */
const SLOWS = 12;

/** Keeps a walker off what is too high to step on (a wall, a headstone, a low fence): he stops with his toes at its face, or goes along it. */
class FacesAhead {
  /** Where he last looked from (m), which way (rad), how long ago (s), and how far (m) he may go from there before he looks again. */
  private x = 0;
  private z = 0;
  private level = 0;
  private yaw = 0;
  private age = 0;
  private holds = 0;
  private firstLooks = 0;
  /** How far (m) he could go on from there, and how far off the face stood. */
  private free = 0;
  private gap = 0;
  /** A face is before him: how much of his way goes along it and how much at it, and the way (x, z) out from it. */
  private met = false;
  private along = 0;
  private at = 1;
  private outX = 0;
  private outZ = 0;

  /** He has been put somewhere: what he saw before is not before him now. */
  forget(): void {
    this.met = false;
    this.holds = 0;
    this.firstLooks = FIRST_LOOKS;
  }

  /** The face before him, if any, is what `gait`'s feet stay before. */
  limit(gait: Gait): void {
    gait.faceAt = -Infinity;
    if (!this.met) return;
    gait.faceX = this.outX;
    gait.faceZ = this.outZ;
    // His middle stands `FOOT_SIDE` off beside a face, an ankle only half its own shoe.
    gait.faceAt = this.x * this.outX + this.z * this.outZ - this.free * this.at - (FOOT_SIDE - FOOT_ACROSS) * this.along;
  }

  /** One frame of `dt` s of a man whose root is at (x, z), his feet on `floor`, going as `loco` has it and wanting `asked` m/s: he is slowed before a face, and what takes him out from it again goes into `out` (x, z m). */
  step(dt: number, reach: Reach, floor: WalkFloor, x: number, z: number, loco: Locomotion, asked: number, out: Float64Array): void {
    const { level } = floor;
    out[0] = out[1] = 0;
    if (loco.speed === 0) return;
    this.age += dt;
    const stale = hypot2(x - this.x, z - this.z) >= this.holds || Math.abs(level - this.level) > STEPPED || (this.met && this.age > AGAIN && !this.stillThere(reach));
    if (stale || Math.abs(wrapAngle(loco.yaw - this.yaw)) > TURNED) this.look(reach, floor, x, z, loco.yaw);
    if (!this.met) return;
    const free = this.free + ((x - this.x) * this.outX + (z - this.z) * this.outZ) / this.at - KNEE_AHEAD * loco.speed;
    const goes = loco.speed * dt;
    const most = Math.max(asked * this.along, SLOWS * free);
    if (loco.speed > most) {
      loco.speed = most;
      loco.accel = Math.min(loco.accel, 0);
    }
    if (free >= 0) return;
    // No faster than he walks: what comes at him moves him by its own touch.
    const back = Math.min(goes, -free * this.at);
    out[0] = this.outX * back;
    out[1] = this.outZ * back;
  }

  /** Whether the face is where it was when he looked. */
  private stillThere(reach: Reach): boolean {
    this.age = 0;
    return Math.abs(reach.ahead(this.x, this.z, this.yaw, this.level + FACE_FROM, this.level + FACE_TO, HALF_BREADTH, LOOK) - this.gap) < SLIT;
  }

  /** Whether a step he goes up onto is `ahead` m along his way and `across` m to its side: one he meets, or one only his floor knows. */
  private steps(reach: Reach, floor: WalkFloor, ahead: number, across: number): boolean {
    const x = this.x + detSin(this.yaw) * ahead + detCos(this.yaw) * across;
    const z = this.z + detCos(this.yaw) * ahead - detSin(this.yaw) * across;
    return Number.isFinite(reach.top(x, z, this.level + FACE_FROM, this.level + STEPPED)) || floor.under(x, z) > this.level + STEPPED;
  }

  /** He is past the end of the face he went along, `left` m from it: it is before him a little longer. */
  private keepOff(left: number): void {
    this.met = true;
    this.free = left;
    this.holds = PAST_END;
  }

  private look(reach: Reach, floor: WalkFloor, x: number, z: number, yaw: number): void {
    const { level } = floor;
    const goesAlong = this.met && Math.abs(wrapAngle(yaw - this.yaw)) <= TURNED;
    const left = this.free + ((x - this.x) * this.outX + (z - this.z) * this.outZ) / this.at;
    const wasPast = this.holds === PAST_END;
    this.x = x;
    this.z = z;
    this.level = level;
    this.yaw = yaw;
    this.age = 0;
    this.holds = this.firstLooks > 0 ? 0 : LOOK - ROOM_TO_SLOW;
    this.firstLooks = Math.max(0, this.firstLooks - 1);
    this.met = false;
    const gap = reach.ahead(x, z, yaw, level + FACE_FROM, level + FACE_TO, HALF_BREADTH, LOOK);
    this.gap = gap;
    if (gap >= LOOK) {
      if (goesAlong && !wasPast) this.keepOff(left);
      return;
    }
    // A step before it takes him up: a stair, a slope.
    if (this.steps(reach, floor, gap - SLIT, 0)) return;
    // One level with it under his shoulder does so too (a stoop he goes across), for as long as it is there.
    if (this.steps(reach, floor, gap + SLIT, HALF_BREADTH) || this.steps(reach, floor, gap + SLIT, -HALF_BREADTH)) {
      this.holds = PAST_END;
      return;
    }
    const beside = gap + FALLS_AWAY;
    const middle = reach.ahead(x, z, yaw, level + FACE_FROM, level + FACE_TO, SLIT, beside);
    // His middle is in it: he was put there and is on his way out, whichever way he faces.
    if (middle === 0) {
      this.holds = 0;
      return;
    }
    // Only a shoulder brushes it: that turns him aside by itself.
    if (middle >= beside) {
      if (goesAlong) this.keepOff(left);
      return;
    }
    const one = reach.ahead(x + detCos(yaw) * HALF_BREADTH, z - detSin(yaw) * HALF_BREADTH, yaw, level + FACE_FROM, level + FACE_TO, SLIT, beside);
    const other = reach.ahead(x - detCos(yaw) * HALF_BREADTH, z + detSin(yaw) * HALF_BREADTH, yaw, level + FACE_FROM, level + FACE_TO, SLIT, beside);
    const turn = detAtan2((one < beside ? one : middle) - (other < beside ? other : middle), one < beside && other < beside ? 2 * HALF_BREADTH : HALF_BREADTH);
    this.met = true;
    this.along = Math.abs(detSin(turn));
    this.at = Math.max(SQUARE_LEAST, detCos(turn));
    this.outX = -detSin(yaw - turn);
    this.outZ = -detCos(yaw - turn);
    this.free = middle - (TOES * detCos(turn) + (FOOT_SIDE + SHIN_ASIDE) * this.along) / this.at;
  }
}

export class Walker {
  /** Where he is asked to face (rad about the vertical, 0 along +z) and how fast to go (m/s): the engine sets them each frame. */
  heading = 0;
  command = 0;
  state: WalkState = "stand";
  /** 0 limp to 1 at full strength. */
  strength = 1;
  /** How big he is to a grown-up (`Doll.size`). */
  private size = 1;
  /** On four legs: it is held up and moved as he is, but has no gait, no leap and no arms of its own (the crowd's drawing of it walks), and its torso stands this much (m) lower over its feet than his would at its size. */
  private onPaws = false;
  get hasGait(): boolean {
    return !this.onPaws;
  }
  private lower = 0;
  /** He may have been stood up in a wall: true until he has once been clear of all of them, so a wall he only brushes later is none he was put in. */
  private putInWall = false;
  /** How much of his torso's lag behind the root (m) his own travel explains: it grows as far as the root moves and is never more than the lag itself. */
  private slack = 0;
  /** Set each frame by the pool: another body stands within reach of him, so a lean can stagger but not fell him (`meetWalkers` decides). */
  beside = false;

  /** A shove he stays on his feet through: his strength is at most `share` at once and comes back as after any blow (`RECOVER_SECONDS`). */
  stagger(share: number): void {
    if (this.state === "stand") this.strength = Math.min(this.strength, share);
  }

  /** His root's own speed (m/s) along the level direction (nx, nz): his locomotion's, since the anchor's velocity jitters with each step. */
  rootSpeedAlong(nx: number, nz: number): number {
    return this.loco.speed * (detSin(this.loco.yaw) * nx + detCos(this.loco.yaw) * nz);
  }

  /** Seconds since a car struck him (`struck`). */
  sinceStruck = Infinity;
  /** The route and stage the get-up is on. */
  route: GetUpRoute = "reground";
  stage = 0;
  /** The root's motion and the gait's feet: what he does while he stands. */
  readonly loco = new Locomotion();
  readonly gait = new Gait();
  /** What his feet stand on: steps up to `WALK_STEP` are floor, and a building streams its boxes in through `floor.boxes`. */
  readonly floor = new WalkFloor();
  /** What stands round him, for what he can leap, get up on or stand on. */
  readonly reach = new Reach();
  /** What he does not step on stops him by this, which moves his root out from it (x, z m). */
  private readonly faces = new FacesAhead();
  private readonly off = new Float64Array(2);
  /** How fast (x, z m/s) that moved his root, fading as the hold brings his torso after it. */
  private readonly keptOff = new Float64Array(2);
  /** What he does off the ground, and how he holds himself there. */
  readonly leap = new Leap(this.reach);
  private readonly leapPose = new LeapPose();
  /** He has been off the ground since he was stood up. */
  private leapt = false;
  /** A leap is asked for: the next frame starts it. */
  private leaping = false;
  /** He sprints this frame (`sprints`), and a car's door is offered to him. */
  private sprinting = false;
  /** The jump control is down this frame (`holdsJump`). */
  private clinging = false;
  private atDoor = false;
  /** A hand of his holds on to what he goes over, and the seconds a landing still explains what his body feels. */
  private gripping = false;
  /** His limbs meet nothing now (`limbsPass`). */
  private passing = false;
  private landing = 0;
  /** Another player's walker in a leap of his: the leap (`Leap.word`, -1: none) and where his own machine has him (x, y, z, velocity and the way he faces). */
  private told = -1;
  private readonly toldAt = new Float64Array(7);
  private readonly ride = new Float64Array(2);
  /** Where he last hung in a slot (x, z m), how long (s) he still minds it, and whether it keeps him where he stands. */
  private readonly slot = new Float64Array(2);
  private slotFor = 0;
  private stays = false;
  /** Where the ladder has his torso's centre (m), and what his body touches when he is off it. */
  private readonly hung = new Float64Array(3);
  private touches = 0;
  private readonly feet = new FootLocks();
  private doll: Doll | null = null;
  private world: World | null = null;
  private rapier: Rapier | null = null;
  private anchor: RigidBody | null = null;
  private gimbal: ImpulseJoint | null = null;
  private yaw = 0;
  private asking = 0;
  private downFor = 0;
  private getUpFor = 0;
  /** The floor (m) he gets up from: a cellar's, a roof's, the street's. */
  private risesFrom = 0;
  /** How far (0 to 1) he is on his soles: at 1 he is drawn on them, not `HOVER` over the ground as his body is held. */
  onSoles = 0;
  /** He slows for a step he is on or comes to. */
  private nearsStep = false;
  private stageFor = 0;
  private framesOnFoot = 0;
  /** Seconds since his blow began (Infinity: none is under way), and how he strikes it. */
  private punchFor = Infinity;
  private strike = PUNCH;
  /** How much shorter (m) his arms are than the rig's (`DummyMesh.armShort`): the pool says so when he is stood up. */
  armShort = 0;
  /** What is in his hands (`HELD`), and how near his mouth it is (0 to 1). Set each frame by whoever decides it (`holds`). */
  private held: number = HELD.none;
  private raised = 0;
  /** `armShort` as what he holds has it: farther down the hand it comes to his lips as from a longer arm. */
  private sipShort = 0;
  private forcing = false;
  private readonly reference = new Float64Array(4);
  private readonly next = new Float64Array(4);
  private readonly target = new Float64Array(4);
  private readonly start = new Float64Array(4);
  private readonly spin = new Float64Array(3);
  private readonly stagePose = new Float64Array(GAIT.COUNT);
  private readonly stageValues = new Float64Array(STAGE.COUNT);
  private readonly anchorPos = new Float64Array(3);
  private readonly anchorVel = new Float64Array(3);
  private readonly push = new Float64Array(3);
  /** The level step (x, z m) `getOut` carried the root by last frame along the ground (0: no carry, or a hop). */
  private readonly carried = new Float64Array(2);
  /** The hop out of what he stands in (`out`): how high (m; 0: none) his feet rise, and the way (x, z m) still to go over it before they come down. */
  private hopUp = 0;
  private readonly hopWay = new Float64Array(2);
  /** How far (m) he has gone on past the way out looking for clear ground to come down on (`HOP_ON`). */
  private hopOn = 0;
  private ray: Ray | null = null;
  /** Ice takes his grip: the player's own body's. The others follow spots that know nothing of it. */
  private readonly slips: boolean;

  constructor(slips = false) {
    this.slips = slips;
  }

  /** The floor under (x, z) for a foot; inside a wall, or across one from his root (a banister's far side), the floor his feet stand on. */
  private readonly groundAt = (x: number, z: number): number => {
    const height = this.floor.walled(this.anchorPos[0]!, this.anchorPos[2]!, x, z) ? NO_FLOOR : this.floor.under(x, z);
    // Over an edge a foot is held at his own floor's height: he goes over it with his hips (`leavesGround`), not a leg at a time.
    return height > this.floor.level - EDGE_DROP ? height : this.floor.level;
  };

  get active(): boolean {
    return this.doll !== null;
  }

  /** He carries himself, on his feet or in a move of his own: no ragdoll, and not getting up. */
  get up(): boolean {
    return this.state === "stand" || this.state === "leap" || this.state === "climb";
  }

  /** The way he faces (rad about the vertical, 0 along +z). */
  get facing(): number {
    return this.up ? this.loco.yaw : this.yaw;
  }

  /** The way he faces, or the way his head points as he lies. */
  get pointing(): number {
    return this.state === "down" && this.doll !== null ? this.bearing(this.doll) : this.facing;
  }

  /** `facing` into `out`, for who asks every frame: handed back by a call it is boxed. */
  facesInto(out: { yaw: number }): void {
    if (this.up) out.yaw = this.loco.yaw;
    else out.yaw = this.yaw;
  }

  /** Take over `doll` (standing, facing `yaw`) in `world`: hang its torso off a frame, widen its hips for a stride and set every motor. */
  attach(rapier: Rapier, world: World, doll: Doll, yaw: number): void {
    this.rapier = rapier;
    this.world = world;
    this.doll = doll;
    this.size = this.gait.size = this.floor.size = this.leap.size = doll.size;
    this.onPaws = doll.rig !== PERSON;
    this.lower = (TORSO_HEIGHT - doll.rig.parts[0]!.c[1]) * doll.size;
    doll.driven = true;
    const raw = world.impulseJoints.raw;
    doll.fall.end();
    limber(world, doll.joints);
    this.anchor = world.createRigidBody(rapier.RigidBodyDesc.kinematicVelocityBased());
    this.gimbal = world.createImpulseJoint(rapier.JointData.generic(ZERO, ZERO, GIMBAL_AXIS, NO_LOCKED_AXES), this.anchor, doll.bodies[0]!, true);
    for (const axis of [...ANG, ...LIN]) raw.jointConfigureMotorModel(this.gimbal.handle, axis, FORCE_BASED);
    this.feet.attach(rapier, world, doll.bodies, doll.size);
    this.ray = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    this.reach.load(rapier, world);
    this.leaping = false;
    this.heading = yaw;
    pitchedQuaternion(this.reference, yaw, 0);
    this.setAnchor(this.reference);
    this.enterStand(doll, yaw);
    this.strength = 1;
    this.onSoles = this.onPaws ? 0 : 1;
    this.punchFor = Infinity;
    this.held = HELD.none;
    this.raised = 0;
    this.downFor = this.getUpFor = this.stageFor = this.asking = 0;
    this.sinceStruck = Infinity;
  }

  /** Let go of the doll: the frame goes and the doll gets its thrown-dummy joints back (limits and motors as the pool built them). */
  detach(): void {
    const doll = this.doll;
    if (doll === null) return;
    this.touchAgain();
    this.limbsPass(false);
    doll.bodies[0]!.resetForces(false);
    this.world!.removeRigidBody(this.anchor!);
    this.feet.detach();
    for (const joint of doll.joints) this.world!.removeImpulseJoint(joint, false);
    doll.joints = joinUp(this.rapier!, this.world!, doll.bodies, doll.size, doll.rig);
    doll.driven = false;
    doll.loose = false;
    doll.fall.end();
    this.forcing = false;
    this.doll = this.world = this.rapier = this.anchor = this.gimbal = null;
  }

  /** The player is asking him to move: a body that has lain long enough gets up. */
  ask(): void {
    this.asking = ASK_HOLD;
  }

  /** Somebody gives him a hand: he gets up as soon as he lies still. */
  helpUp(): void {
    this.asking = HELPED_HOLD;
  }

  /** Off his feet, a ragdoll that goes down as `Fall` has it: a fall, or a blow (`cold`: to his head). Struck again as he lies, he only flops. */
  drop(cold = false): void {
    this.touchAgain();
    if (this.state !== "down") this.doll?.fall.begin(cold || this.onPaws, this.state === "leap" && !cold ? this.leapPose.clock : 0);
    this.state = "down";
    this.leaping = false;
    this.limbsPass(false);
    this.strength = 0;
    this.downFor = 0;
    this.asking = 0;
    this.punchFor = Infinity;
  }

  /** How far (0 to 1) he has wound up at the golf ball he stands at, -1 at none (`OnFootGolf`). */
  wound = -1;

  /** Whether his club is down at a golf ball: he stands at one, or his stroke is not over. */
  get isAtBall(): boolean {
    return this.wound >= 0 || (this.punchFor < Infinity && (this.strike === DRIVE || this.strike === PUTT));
  }

  /** How far down his swing goes (0: level, 1: `SWING_LOW`), and whether it has met something hard. */
  private low = 0;
  private stopped = false;

  /** He strikes with his right arm, by what is in that hand and whether he is at a golf ball (`putts`: one on the felt, gently), at what is `rise` m up a level metre from his fist; false when he cannot (not on his feet, or a blow is under way). */
  punch(putts = false, rise = 0): boolean {
    if (this.doll === null || this.state !== "stand" || this.punchFor < Infinity) return false;
    this.punchFor = 0;
    this.stopped = false;
    this.low = Math.max(0, Math.min(1, rise / LOW_RISE));
    this.strike = this.wound >= 0 ? (putts ? PUTT : DRIVE) : isSwung(this.held) ? SWING : PUNCH;
    return true;
  }

  /** His blow has landed on something hard: the swing ends there and comes back a little. */
  stopSwing(): void {
    if (this.strike === SWING && this.punchFor < Infinity) this.stopped = true;
  }

  /** Whether he can leap: on his feet, not too weak from a blow, no punch under way. */
  private get mayLeap(): boolean {
    return this.doll !== null && this.state === "stand" && this.strength >= LEAP_STRENGTH && this.punchFor === Infinity;
  }

  /** He leaps from the next frame on, by what is ahead of him (`Leap`): false when he cannot (`mayLeap`). */
  jump(): boolean {
    if (!this.mayLeap) return false;
    this.leaping = true;
    return true;
  }

  /**
   * He is on a ladder: his body is held upright with its torso's centre at (x, y, z), facing `yaw`, and touches nothing (a hatch's shaft is drawn, its hole is not cut in the roof's solids). Asked every frame until
   * `stepOff`. Nothing of it is seen: his climbing figure is drawn in its place.
   */
  hang(x: number, y: number, z: number, yaw: number): void {
    const { doll } = this;
    if (doll === null || !this.up) return;
    if (this.state !== "climb") {
      this.state = "climb";
      this.leaping = false;
      this.limbsPass(false);
      this.touches = doll.bodies[0]!.collider(0).collisionGroups();
      this.touch(doll, 0);
    }
    this.loco.reset(yaw);
    this.hung[0] = x;
    this.hung[1] = y;
    this.hung[2] = z;
  }

  /** Off the ladder and on his feet, or free to `fall`: his body touches the world again. */
  stepOff(): void {
    if (this.doll === null || this.state !== "climb") return;
    this.touchAgain();
    this.enterStand(this.doll, this.loco.yaw);
  }

  private touchAgain(): void {
    if (this.state === "climb") this.touch(this.doll!, this.touches);
  }

  private touch(doll: Doll, groups: number): void {
    for (let part = 0; part < doll.bodies.length; part++) doll.bodies[part]!.collider(0).setCollisionGroups(groups);
  }

  /** On the ladder: his body goes where his climb is, in one step where that is through the dark under a roof. */
  private follow(doll: Doll, dt: number): void {
    const { hung, anchorPos } = this;
    if (Math.abs(hung[1]! - anchorPos[1]!) > HANGS_APART) {
      for (let part = 0; part < doll.bodies.length; part++) {
        const body = doll.bodies[part]!;
        const at = body.translation();
        _point.x = at.x + hung[0]! - anchorPos[0]!;
        _point.y = at.y + hung[1]! - anchorPos[1]!;
        _point.z = at.z + hung[2]! - anchorPos[2]!;
        body.setTranslation(_point, true);
      }
      anchorPos.set(hung);
      _point.x = hung[0]!;
      _point.y = hung[1]!;
      _point.z = hung[2]!;
      this.anchor!.setTranslation(_point, false);
    }
    this.gait.targets.fill(0);
    this.gait.rates.fill(0);
    this.moveAnchor(dt, hung);
  }

  /** He sprints, which holds the jump down: for the next frame he takes what he runs at, if a press would and it is not to hurt him (`LeapPlan.planSprint`). `atDoor`: a car's door is offered to him. */
  sprints(atDoor: boolean): void {
    this.sprinting = true;
    this.atDoor = atDoor;
  }

  /** The jump control is held: for the next frame he catches an edge before him in the air whatever way he steers. */
  holdsJump(): void {
    this.clinging = true;
  }

  /** What holds him up is gone or let go of: he falls from where his torso is, going (vx, vz) m/s over the ground. */
  fall(vx: number, vz: number): void {
    if (this.doll === null || !this.up) return;
    this.touchAgain();
    const at = this.anchorPos;
    this.leap.drop(at[0]!, at[1]!, at[2]!, this.loco.yaw, vx, vz, this.freeHands);
    this.leaves();
  }

  /** Another player's walker: on his own machine he is in the leap `word` (`Leap.word`) at `to`, or, -1, in none any more: then he comes down here by himself. */
  mirrors(to: { x: number; y: number; z: number; vx: number; vy: number; vz: number; heading: number }, word: number): void {
    if (this.doll === null || (word < 0 && this.told < 0)) return;
    if (word < 0) this.leap.comesDown();
    else if (this.state === "stand") this.fall(to.vx, to.vz);
    this.told = this.state === "leap" ? word : -1;
    this.toldAt[0] = to.x;
    this.toldAt[1] = to.y;
    this.toldAt[2] = to.z;
    this.toldAt[3] = to.vx;
    this.toldAt[4] = to.vy;
    this.toldAt[5] = to.vz;
    this.toldAt[6] = to.heading;
  }

  /** What his hands are free to do (`HANDS`). */
  private get freeHands(): number {
    if (this.held === HELD.none) return HANDS.both;
    return heldItem(this.held).hands === 2 ? HANDS.full : HANDS.one;
  }

  /** While `on` his limbs meet nothing, so a hand or a knee going round an edge does not catch on it; his torso and head are as solid as ever. */
  private limbsPass(on: boolean): void {
    if (this.passing === on || this.doll === null) return;
    this.passing = on;
    const { bodies } = this.doll;
    const solid = bodies[0]!.collider(0).collisionGroups();
    const passes = solid & ~0xffff;
    for (let k = FIRST_LIMB; k < bodies.length; k++) {
      const limb = bodies[k]!.collider(0);
      // A blow that felled him has given his limbs their groups already.
      if (on || limb.collisionGroups() === passes) limb.setCollisionGroups(on ? passes : solid);
    }
  }

  /** Off the ground: `leap` has him from here. */
  private leaves(): void {
    this.state = "leap";
    this.told = -1;
    this.leaping = this.gripping = false;
    this.leapPose.begin(this.loco.pitch, this.loco.roll);
  }

  /** What is in his hands this frame (`HELD`), and how far through a use of it he is (`CrowdPoses.use`): his arms hold it. */
  holds(id: number, use: number): void {
    this.held = id;
    this.raised = isTasted(id) ? raisedAt(use) : 0;
    this.sipShort = this.armShort + heldItem(id).grip[1];
  }

  /** His arms' targets for what he holds, null while they are the gait's. */
  private get hold(): readonly [number, number] | null {
    return this.held === HELD.none ? null : HOLD_ARM[heldItem(this.held).carry];
  }

  /** A car struck him (`RagdollSystem.knockWalker` has launched the bodies), or a blow landed (on his head: `cold`): he goes limp, and is not struck again for a moment. */
  struck(cold = false): void {
    this.drop(cold);
    this.sinceStruck = 0;
  }

  /** One frame of `dt` sim seconds: read where the body is, decide what he can do, and set the frame, the forces and every motor for the steps to come. `out` (x, z m at `at`: `Untangle.carry`) is his stuck part's way out. */
  control(dt: number, out: ArrayLike<number>, at: number): void {
    const doll = this.doll;
    if (doll === null || dt <= 0) return;
    const step = Math.min(dt, MAX_DT);
    const upright = uprightness(doll.cur, 3);
    this.sinceStruck += step;
    this.asking = Math.max(0, this.asking - step);
    this.slotFor = Math.max(0, this.slotFor - step);
    doll.bodies[0]!.wakeUp();
    this.feelHits(doll, step);
    this.decideState(doll, upright, doll.cur[1]! + this.lower, step);
    if (this.state === "stand") this.leavesGround();
    const settles = step / SOLES_S;
    this.onSoles = Math.max(0, Math.min(1, this.onSoles + (this.state === "stand" && !this.onPaws && !this.nearsStep && this.floor.rise < UNEVEN ? settles : -settles)));
    this.sprinting = false;
    if (this.state === "climb") this.follow(doll, step);
    if (this.state === "leap") this.fly(doll, step);
    this.clinging = false;
    // A leap that has just ended has him on his feet: he walks on this same frame, or he would hang still for it.
    if (this.state === "stand") this.walk(doll, step, out, at);
    this.steer(step);
    this.driveGimbal(upright);
    this.driveMotors(step);
    this.feet.update(step, this.gait, this.state === "stand" && !this.onPaws, this.strength);
    this.holdUp(doll);
  }

  /** On his feet: a leap that was asked for starts, or he goes over the edge of what he stands on (`EDGE_DROP`). */
  private leavesGround(): void {
    this.stays = false;
    const { yaw, speed } = this.loco;
    const at = this.anchorPos;
    if (this.leaping) this.leap.begin(at[0]!, at[1]!, at[2]!, yaw, this.floor.level, speed, this.command, this.freeHands);
    if (this.leaping || (this.sprinting && this.mayLeap && this.leap.takes(at[0]!, at[1]!, at[2]!, yaw, this.floor.level, speed, this.freeHands, this.atDoor))) {
      this.leap.lead = this.gait.planted[0] === 1 ? 1 : 0;
      this.leaves();
      return;
    }
    const x = this.gait.pathX;
    const z = this.gait.pathZ;
    if (this.slotFor > 0 && this.slotAhead(x, z, yaw)) {
      this.stays = true;
      this.slotFor = SLOT_S;
      this.loco.speed = this.loco.accel = 0;
      return;
    }
    const under = this.floor.under(x, z);
    if (under === NO_FLOOR || under > this.floor.level - EDGE_DROP) return;
    // What stands up beside him on a car is its own cabin, which keeps him from nothing.
    const onCar = this.floor.perch !== null;
    // A car or a crate stands where the floor he knows ends: he walks on onto it.
    if (this.perches(x, z, yaw, this.floor.level + WALK_STEP, onCar ? this.floor.level : NO_FLOOR) !== NO_FLOOR) return;
    if (!onCar && this.keptFrom(x, z)) {
      this.loco.speed = this.loco.accel = 0;
      return;
    }
    if (this.onPaws) this.drop();
    else this.fall(detSin(yaw) * speed, detCos(yaw) * speed);
  }

  /** Whether, on his way along `yaw` from (x, z), the slot he hung in is before him and its edge at his toes. */
  private slotAhead(x: number, z: number, yaw: number): boolean {
    const sin = detSin(yaw);
    const cos = detCos(yaw);
    const dx = this.slot[0]! - x;
    const dz = this.slot[1]! - z;
    const ahead = dx * sin + dz * cos;
    if (ahead <= 0 || ahead > SLOT_AHEAD || Math.abs(dx * cos - dz * sin) > SLOT_ASIDE) return false;
    return this.floor.under(x + sin * SLOT_TOES, z + cos * SLOT_TOES) < this.floor.level - EDGE_DROP;
  }

  /** Whether something his foot does not step over (a parapet) stands between the foot he is on and (x, z): his chest leans out over it, he does not go. */
  private keptFrom(x: number, z: number): boolean {
    const { plant, planted } = this.gait;
    const foot = planted[0] === 1 ? 0 : 3;
    const fromX = plant[foot]!;
    const fromZ = plant[foot + 2]!;
    return this.reach.sweep(fromX, this.floor.level + WALK_STEP + 2 * SHIN, fromZ, 0, SHIN, SHIN, SHIN, x - fromX, 0, z - fromZ) < 1;
  }

  /** The top (m) of something the walk does not know (a car, a crate) that holds his feet at (x, z), facing `yaw`, under height `from`: its tops are his floor from here. `NO_FLOOR` where nothing does. With his soles at height `soles` his heel or his toe on it is enough, no more than a step over them: a bench he only stands at is not under him. */
  private perches(x: number, z: number, yaw: number, from: number, soles: number): number {
    this.floor.perch = null;
    const to = Math.max(this.floor.level - EDGE_DROP, this.floor.under(x, z) + SAME_FLOOR);
    let top = this.reach.top(x, z, from, to);
    if (top === Infinity) top = NO_FLOOR;
    if (soles + WALK_STEP > to) top = Math.max(top, this.reach.footing(x, z, yaw, soles + WALK_STEP, to));
    if (top !== NO_FLOOR) this.floor.perch = this.reach;
    return top;
  }

  /** What he stands on moves (a car): it takes him along, up and down too, or, faster than `RIDE_MOST` or turning over, it throws him off his feet. Off it, the floors he knows are enough again. */
  private rides(dt: number): void {
    const { floor, ride } = this;
    if (floor.perch === null) return;
    const x = this.gait.pathX;
    const z = this.gait.pathZ;
    floor.perch = null;
    if (Math.abs(floor.under(x, z) - floor.level) < SAME_FLOOR) return;
    floor.perch = this.reach;
    const carried = this.reach.drift(x, floor.level, z, ride);
    if (hypot2(ride[0]!, ride[1]!) > RIDE_MOST || (carried && this.reach.tips(x, floor.level, z))) {
      this.drop();
      return;
    }
    this.gait.shift(ride[0]! * dt, ride[1]! * dt);
    const { plant, planted } = this.gait;
    // Its own rise at each foot, not the height there read anew: that jumps under a foot on its toe or over an edge.
    for (let f = 0; carried && f < 2; f++) if (planted[f] === 1) plant[f * 3 + 1]! += this.reach.riseAt(plant[f * 3]!, plant[f * 3 + 1]!, plant[f * 3 + 2]!) * dt;
    this.feet.shift(ride[0]! * dt, 0, ride[1]! * dt, dt);
  }

  /** He has leapt since he was stood up, so he may stand higher than a course's wall, where nothing his body meets keeps him in: he stops at it. */
  private staysIn(dt: number): void {
    if (!this.leapt || this.loco.speed === 0) return;
    const x = this.anchorPos[0]!;
    const z = this.anchorPos[2]!;
    const way = WALL_CLEAR + this.loco.speed * dt;
    if (this.reach.walled(x, z, x + detSin(this.loco.yaw) * way, z + detCos(this.loco.yaw) * way)) this.loco.speed = this.loco.accel = 0;
  }

  /** Off the ground: the frame follows the leap, his limbs its pose, until he has a floor under his feet or his legs give. */
  private fly(doll: Doll, dt: number): void {
    const { leap } = this;
    if (this.told >= 0) leap.mirror(dt, this.toldAt, this.told, this.floor.level);
    const end = this.told >= 0 ? LEAP_END.none : leap.step(dt, doll.cur, this.heading, this.command, this.clinging);
    if (end === LEAP_END.felled) {
      this.drop();
      return;
    }
    if (end === LEAP_END.landed) {
      this.land(doll);
      return;
    }
    if (leap.caught >= 0) this.loco.yaw += wrapAngle(leap.yaw - this.loco.yaw) * Math.min(1, EDGE_TURN * dt);
    this.limbsPass(leap.rounds);
    this.gripping = this.leapPose.hold(dt, leap, doll.cur, 3, this.gait.targets, this.gait.rates);
    if (this.hold !== null) this.heldArm();
    this.moveAnchor(dt, leap.at);
  }

  /** His feet are on something: he stands or runs on, his knees taking it up, weaker for as hard as it was. */
  private land(doll: Doll): void {
    const { leap, loco } = this;
    const { pitch, roll } = this.leapPose;
    const left = leap.left;
    this.limbsPass(false);
    // He has come down on it, however deep his knees go.
    this.enterStand(doll, loco.yaw, HIPS);
    loco.speed = leap.level;
    loco.pitch = pitch;
    loco.roll = roll;
    this.gait.touchDown(-leap.speed[1]!, pitch, loco.speed, leap.lead);
    this.anchorVel.set(leap.speed);
    this.landing = LANDING_S;
    this.leapt = true;
    this.stagger(left);
    if (!leap.back) return;
    this.slot[0] = leap.from[0]!;
    this.slot[1] = leap.from[2]!;
    this.slotFor = SLOT_S;
  }

  /**
   * On his feet, his torso moving more than `HIT_SPEED` (m/s) differently from the root that holds it is a blow (the root's own acceleration is no hit, nor is a wall, a
   * stair or a banister holding him: `blowSpeed`): it takes strength in proportion, past `HIT_SPAN` more it knocks him down, and strength comes back
   * over `RECOVER_SECONDS`. Lag his own travel explains (`slack`) is no blow, and beside another body a lean cannot fell him.
   */
  private feelHits(doll: Doll, dt: number): void {
    if (this.state !== "stand") return;
    this.landing = Math.max(0, this.landing - dt);
    if (this.framesOnFoot++ > 0 && this.landing === 0) {
      const own = hypot3(this.anchorVel[0]!, this.anchorVel[1]!, this.anchorVel[2]!);
      let hit = Math.max(0, this.blowSpeed(doll, own * dt) - HIT_SPEED * Math.max(1, dt * 60));
      if (this.beside) hit = Math.min(hit, 0.8 * HIT_SPAN);
      if (hit >= HIT_SPAN) {
        this.drop();
        return;
      }
      this.strength = Math.min(this.strength, 1 - HIT_DROP * Math.min(1, hit / HIT_SPAN));
    }
    this.strength = Math.min(1, this.strength + dt / RECOVER_SECONDS);
  }

  /**
   * How hard (m/s) his torso is moved off the root (its relative speed plus the hold's spring speed for the displacement his travel does not explain), less
   * what only the fixed world explains: a stop of the root's own motion.
   */
  private blowSpeed(doll: Doll, travelled: number): number {
    const held = this.anchorVel;
    const lx = doll.cur[0]! - this.anchorPos[0]!;
    const ly = doll.cur[1]! - this.anchorPos[1]!;
    const lz = doll.cur[2]! - this.anchorPos[2]!;
    const lag = hypot3(lx, ly, lz);
    this.slack = Math.min(lag, this.slack + travelled);
    const keep = lag > 0 ? (lag - this.slack) / lag : 0;
    let dx = doll.vel[0]! - held[0]! + HOLD_RATE * lx * keep;
    let dy = doll.vel[1]! - held[1]! + HOLD_RATE * ly * keep;
    let dz = doll.vel[2]! - held[2]! + HOLD_RATE * lz * keep;
    // Mid-hop (`hopUp`) his torso springing up past the root is his own hop, not a blow: up to what a hop explains, only a drop is read.
    if (this.hopUp > 0) dy = dy > 0 ? Math.max(0, dy - HOP_EXPLAINS) : dy;
    // A carry under way (`carried`): his torso going out along it is his own step out of what he was caught in, not a blow, up to what a step out explains.
    const carry = hypot2(this.carried[0]!, this.carried[1]!);
    const out = carry > 0 ? Math.min(CARRY_EXPLAINS, Math.max(0, (dx * this.carried[0]! + dz * this.carried[1]!) / carry)) / carry : 0;
    dx -= out * this.carried[0]!;
    dz -= out * this.carried[1]!;
    // Kept off a face (`keptOff`), his root goes out from it at once and the hold swings his torso after it and past it: that much, either way along it, is his own doing.
    const kept = hypot2(this.keptOff[0]!, this.keptOff[1]!);
    const swung = kept > 0 ? Math.max(-kept, Math.min(kept, (dx * this.keptOff[0]! + dz * this.keptOff[1]!) / kept)) / kept : 0;
    dx -= swung * this.keptOff[0]!;
    dz -= swung * this.keptOff[1]!;
    // A wall ahead takes any amount off his way; any other solid only stops the root's own motion: a change inside the ball whose diameter is that velocity reversed.
    const sin = detSin(this.loco.yaw);
    const cos = detCos(this.loco.yaw);
    const along = Math.min(0, dx * sin + dz * cos);
    const ahead = hypot3(dx - along * sin, dy, dz - along * cos);
    const half = hypot3(held[0]!, held[1]!, held[2]!) / 2;
    const stopped = Math.max(0, hypot3(dx + held[0]! / 2, dy + held[1]! / 2, dz + held[2]! / 2) - half);
    return Math.min(ahead, stopped);
  }

  private decideState(doll: Doll, upright: number, height: number, dt: number): void {
    if (this.state === "stand") {
      // On his feet his height is read over the floor under them (`WalkFloor.level`), so a fall on an upper floor is seen as one on the street is; a foot planted a tread up raises that floor before his torso follows (`rise`).
      if (upright < FALL_UPRIGHT || height - this.floor.level < FALL_HEIGHT * this.size - this.floor.rise) this.drop();
      return;
    }
    if (this.state === "climb") return;
    if (this.state === "leap") {
      if (upright < FALL_UPRIGHT) this.drop();
      return;
    }
    if (this.state === "down") {
      this.downFor += dt;
      if (this.asking > 0 && this.downFor >= MIN_LIE && doll.still >= LIE_STILL) this.beginGetUp(doll);
      return;
    }
    this.getUpFor += dt;
    this.stageFor += dt;
    this.strength = Math.min(1, this.getUpFor / GETUP_RAMP);
    const stages = GETUP_ROUTES[this.route];
    if (this.stageFor < stages[this.stage]!.seconds) return;
    this.stageFor = 0;
    if (++this.stage < stages.length) return;
    this.finishGetUp(doll, upright, height);
  }

  /** Funnel into a route by how he lies, facing the way his head points: the frame starts from his torso as it is. */
  private beginGetUp(doll: Doll): void {
    doll.fall.end();
    this.state = "getUp";
    this.route = this.onPaws ? "onPaws" : chooseRoute(doll.cur, 3);
    this.stage = 0;
    this.getUpFor = this.stageFor = 0;
    this.floor.level = doll.cur[1]!;
    const under = this.floor.under(doll.cur[0]!, doll.cur[2]!);
    this.floor.level = this.risesFrom = under === NO_FLOOR ? 0 : under;
    this.yaw = this.bearing(doll);
    for (let i = 0; i < 4; i++) this.start[i] = doll.cur[3 + i]!;
    this.reference.set(this.start);
    this.setAnchor(this.start);
  }

  /** The way he will stand facing. */
  private bearing(doll: Doll): number {
    return this.onPaws ? facingBearing(doll.cur, 3, this.yaw) : standingBearing(doll.cur, 3, this.yaw);
  }

  /** The last stage has run: standing means he walks on from where he stands, anything else is a fall to try again. */
  private finishGetUp(doll: Doll, upright: number, height: number): void {
    if (upright > STANDING_UPRIGHT && height - this.risesFrom > STANDING_HEIGHT * this.size) {
      this.state = "stand";
      this.heading = this.yaw;
      this.enterStand(doll, this.yaw);
      return;
    }
    this.drop();
    this.downFor = MIN_LIE;
    this.yaw = this.bearing(doll);
  }

  /** The root starts from where the torso is, standing still on both feet, facing `yaw`. A top less than `under` m (a grown-up's) under his torso's centre is no floor of his but something he was stood up in (a bench, a car's bonnet), which `getOut` has him out of. */
  private enterStand(doll: Doll, yaw: number, under = FALL_HEIGHT): void {
    const at = doll.bodies[0]!.translation();
    const y = at.y + this.lower;
    this.yaw = yaw;
    this.state = "stand";
    this.loco.reset(yaw);
    this.framesOnFoot = 0;
    this.putInWall = true;
    this.faces.forget();
    this.hopUp = 0;
    this.floor.perch = null;
    this.floor.reset(at.x, y, at.z);
    const held = this.perches(at.x, at.z, yaw, y - under * this.size, y - TORSO_HEIGHT * this.size);
    if (held !== NO_FLOOR) this.floor.reset(at.x, y, at.z, held);
    // The root first: the gait's floor reads (`groundAt`, `WalkFloor.walled`) ask from it.
    this.anchorPos[0] = at.x;
    this.anchorPos[1] = at.y;
    this.anchorPos[2] = at.z;
    this.gait.seed(at.x, y, at.z, yaw, this.groundAt);
    if (this.onPaws) this.limbsPass(true);
    this.anchorVel.fill(0);
    this.slack = 0;
    this.push.fill(0);
    this.carried.fill(0);
    this.keptOff.fill(0);
    _point.x = at.x;
    _point.y = at.y;
    _point.z = at.z;
    this.anchor!.setTranslation(_point, false);
    this.anchor!.setLinvel(ZERO, false);
  }

  /** On his feet: the root's speed and facing follow the controls, the gait follows the root, and the frame moves to where the gait puts his torso. `out` at `at`: `control`'s. */
  private walk(doll: Doll, dt: number, out: ArrayLike<number>, at: number): void {
    this.holdRootToBody(doll, dt);
    this.rides(dt);
    this.getOut(dt, out, at);
    const pace = this.stays ? 0 : this.floor.pace(this.anchorPos[0]!, this.anchorPos[2]!, this.loco.yaw, this.command);
    this.nearsStep = !this.stays && pace < this.command;
    // Ice is out of doors, and one who slows for a step has reckoned with it.
    const isSliding = this.slips && pace === this.command && !this.floor.indoors(this.gait.pathX, this.floor.level, this.gait.pathZ);
    this.loco.grip = isSliding ? activeGround().slick : 1;
    this.loco.update(dt, this.heading, pace);
    this.staysIn(dt);
    if (this.onPaws) this.off.fill(0);
    else this.faces.step(dt, this.reach, this.floor, this.gait.pathX, this.gait.pathZ, this.loco, this.command, this.off);
    this.gait.pathX += this.off[0]!;
    this.gait.pathZ += this.off[1]!;
    const fades = Math.exp(-HOLD_RATE * dt);
    const fresh = hypot2(this.off[0]!, this.off[1]!) / dt >= hypot2(this.keptOff[0]!, this.keptOff[1]!) * fades;
    for (let i = 0; i < 2; i++) this.keptOff[i] = fresh ? this.off[i]! / dt : this.keptOff[i]! * fades;
    this.faces.limit(this.gait);
    if (this.gait.standing && !this.loco.asked) this.feet.tell(this.gait);
    this.gait.update(dt, this.loco, this.groundAt, doll.cur, 3);
    this.heldArm();
    this.punchArm(dt);
    if (this.onPaws) {
      this.gait.targets.fill(0);
      this.gait.rates.fill(0);
    }
    this.floor.stand(this.gait.planted, this.gait.plant, this.anchorPos[0]!, this.anchorPos[2]!);
    this.moveAnchor(dt, this.gait.anchor);
  }

  /** The blow's arm and elbow targets over the gait's: drawn back, out, then eased back to the gait's (`Strike`); their rates are zeroed so the motors do not lead a target that jumps. */
  private punchArm(dt: number): void {
    if (this.punchFor === Infinity) return;
    this.punchFor += dt;
    const { seconds, backBy, outBy, back, out } = this.strike;
    if (this.punchFor >= seconds) {
      this.punchFor = Infinity;
      return;
    }
    const targets = this.gait.targets;
    const eased = Math.max(0, (this.punchFor - outBy) / (seconds - outBy));
    const isBack = this.punchFor < backBy;
    const low = this.strike === SWING ? this.low : 0;
    const joints = this.strike === PUNCH ? 2 : PUNCH_JOINTS.length;
    for (let at = 0; at < joints; at++) {
      const joint = PUNCH_JOINTS[at]!;
      const landed = out[at]! + low * (SWING_LOW[at]! - out[at]!);
      const pose = isBack ? back[at]! : this.stopped ? landed + REBOUND * (back[at]! - landed) : landed;
      targets[joint] = pose + (targets[joint]! - pose) * eased;
    }
    this.gait.rates[GAIT.ARM_R] = 0;
    this.gait.rates[GAIT.ELBOW_R] = 0;
  }

  /** The arms' targets over the gait's (the right arm's turn and both arms' roll are not the gait's: 0 empty-handed) while something is held; a punch in flight takes them over (`punchArm`). Their rates are zeroed so the motors do not lead a target that jumps. */
  private heldArm(): void {
    const targets = this.gait.targets;
    targets[GAIT.ARM_TURN_R] = targets[GAIT.ARM_ROLL_L] = targets[GAIT.ARM_ROLL_R] = 0;
    const { hold, raised } = this;
    if (hold === null) return;
    targets[GAIT.ARM_R] = hold[0] + raised * (SIP_ARM + this.sipShort * SIP_SHORT.swing - hold[0]);
    targets[GAIT.ELBOW_R] = hold[1] + raised * (SIP_ELBOW + this.sipShort * SIP_SHORT.elbow - hold[1]);
    targets[GAIT.ARM_TURN_R] = raised * (SIP_TURN + this.sipShort * SIP_SHORT.sweep);
    targets[GAIT.ARM_ROLL_R] = raised * SIP_ROLL;
    if (this.wound >= 0) {
      targets[GAIT.ARM_R] = AT_BALL[0] + this.wound * (WOUND_UP[0] - AT_BALL[0]);
      targets[GAIT.ELBOW_R] = AT_BALL[1] + this.wound * (WOUND_UP[1] - AT_BALL[1]);
      targets[GAIT.ARM_ROLL_R] = AT_BALL[2] + this.wound * (WOUND_UP[2] - AT_BALL[2]);
    }
    if (heldItem(this.held).hands === 2) {
      targets[GAIT.ARM_ROLL_L] = -LOAD_SPREAD;
      targets[GAIT.ARM_ROLL_R] = LOAD_SPREAD;
      targets[GAIT.ARM_L] = hold[0];
      targets[GAIT.ELBOW_L] = hold[1];
      this.gait.rates[GAIT.ARM_L] = 0;
      this.gait.rates[GAIT.ELBOW_L] = 0;
    }
    this.gait.rates[GAIT.ARM_R] = 0;
    this.gait.rates[GAIT.ELBOW_R] = 0;
  }

  /**
   * A part stuck in something (`out` at `at`: `Untangle.carry`, the way along the ground and the lift over it) is carried out at a walk, root and planted
   * feet together (his anchors are kinematic: a push on the part dies in them). Where it can be lifted over, he hops: feet up, over, and down where
   * nothing lies under them, for a foot dragged along the ground levers whatever limb lies in its way. Else he steps out along the ground.
   */
  private getOut(dt: number, out: ArrayLike<number>, at: number): void {
    const pace = WALK_SPEED * dt;
    let x = out[at]!;
    let z = out[at + 1]!;
    // Found, or still rising: as high and as far as any of his parts found stuck so far needs.
    if (out[at + 2]! > 0 && (x !== 0 || z !== 0) && (this.hopUp === 0 || this.gait.hop < this.hopUp)) {
      if (this.hopUp === 0) this.hopOn = 0;
      this.hopUp = Math.max(this.hopUp, out[at + 2]!);
      if (hypot2(x, z) > hypot2(this.hopWay[0]!, this.hopWay[1]!)) {
        this.hopWay[0] = x;
        this.hopWay[1] = z;
      }
    }
    let y = 0;
    if (this.hopUp > 0) {
      this.carried.fill(0);
      x = this.hopWay[0]!;
      z = this.hopWay[1]!;
      const far = hypot2(x, z);
      if (far > 0 && this.gait.hop < this.hopUp) {
        y = Math.min(pace, this.hopUp - this.gait.hop);
        x = z = 0;
      } else if (far > 0) {
        const share = Math.min(1, pace / far);
        x *= share;
        z *= share;
        this.hopWay[0]! -= x;
        this.hopWay[1]! -= z;
        // Over: on to where his feet come down on nothing but the ground.
        if (share === 1 && this.hopOn < HOP_ON && this.landsOnSomething()) {
          this.hopWay[0] = (x / far) * pace;
          this.hopWay[1] = (z / far) * pace;
          this.hopOn += pace;
        }
      } else {
        y = -Math.min(pace, this.gait.hop);
        x = z = 0;
        if (this.gait.hop + y <= 0) this.hopUp = 0;
      }
    } else {
      const far = hypot2(x, z);
      const share = far > 0 ? Math.min(1, pace / far) : 0;
      x *= share;
      z *= share;
      // A part pressed through a thin solid (a banister) reads its way out flipping as it crosses the middle: a carry under way keeps its way (this frame's length, last frame's direction), so the root does not jerk back and forth.
      if (x * this.carried[0]! + z * this.carried[1]! < 0) {
        // The dot is negative only when both steps have length: no zero to divide by.
        const keep = hypot2(x, z) / hypot2(this.carried[0]!, this.carried[1]!);
        x = this.carried[0]! * keep;
        z = this.carried[1]! * keep;
      }
      this.carried[0] = x;
      this.carried[1] = z;
    }
    this.gait.hop += y;
    this.gait.shift(x, z);
    this.feet.shift(x, y, z, dt);
  }

  /** Whether a foot set down from its hop would land on something but the ground: rays down from points along each sole. */
  private landsOnSomething(): boolean {
    const ray = this.ray!;
    const flags = this.rapier!.QueryFilterFlags.EXCLUDE_FIXED | this.rapier!.QueryFilterFlags.EXCLUDE_SENSORS;
    const groups = this.doll!.bodies[FEET[0]]!.collider(0).collisionGroups();
    // Everything his feet hit but him: the filter half without his own bit.
    const query = groups & ~(groups >>> 16);
    const long = FOOT_HALF[2] * this.size;
    const sole = FOOT_HALF[1] * this.size;
    for (const k of FEET) {
      const foot = this.doll!.bodies[k]!;
      const p = foot.translation();
      const q = foot.rotation();
      // The foot's long axis (its local z) in the world.
      const ax = 2 * (q.x * q.z + q.w * q.y);
      const ay = 2 * (q.y * q.z - q.w * q.x);
      const az = 1 - 2 * (q.x * q.x + q.y * q.y);
      for (let s = -1; s <= 1; s += 0.5) {
        ray.origin.x = p.x + ax * s * long;
        ray.origin.y = p.y + ay * s * long - sole;
        ray.origin.z = p.z + az * s * long;
        // Down to a sole's thickness over where it lands: lower than that is the ground's own bumps.
        if (this.world!.castRay(ray, this.gait.hop - sole, true, flags, query) !== null) return true;
      }
    }
    return false;
  }

  /** A torso held back by the world (a wall, a car) brings the root back to within `LEASH` of it, and he goes no faster than he is moving; held by an edge he can clear, he sidesteps it. A torso the world pushes out of a wall he was put in takes the root all the way with it: left in the wall, the root's distance would read as a blow. */
  private holdRootToBody(doll: Doll, dt: number): void {
    const dx = this.anchorPos[0]! - doll.cur[0]!;
    const dz = this.anchorPos[2]! - doll.cur[2]!;
    const slip = hypot2(dx, dz);
    const inWall = this.putInWall && this.reach.inWall(this.anchorPos[0]!, this.floor.level, this.anchorPos[2]!, this.loco.yaw);
    if (this.framesOnFoot > FIRST_LOOKS) this.putInWall = inWall;
    const leash = inWall ? 0 : LEASH * this.size;
    if (slip <= leash) return;
    const back = (slip - leash) / slip;
    const sin = detSin(this.loco.yaw);
    const cos = detCos(this.loco.yaw);
    const edge = this.floor.edgeAhead(doll.cur[0]!, doll.cur[2]!, sin, cos);
    const aside = Math.max(-SIDESTEP_SPEED * dt, Math.min(SIDESTEP_SPEED * dt, edge));
    const moveX = -dx * back + aside * cos;
    const moveZ = -dz * back - aside * sin;
    this.gait.shift(moveX, moveZ);
    this.anchorPos[0]! += moveX;
    this.anchorPos[2]! += moveZ;
    _point.x = this.anchorPos[0]!;
    _point.y = this.anchorPos[1]!;
    _point.z = this.anchorPos[2]!;
    this.anchor!.setTranslation(_point, false);
    const along = doll.vel[0]! * sin + doll.vel[2]! * cos;
    this.loco.speed = Math.min(this.loco.speed, Math.max(0, along) + BLOCKED_MARGIN);
  }

  /** The frame's velocity that takes it to `target`, where his torso's centre is to be (or, on paws, `lower` under it), over `dt`, and the push (m/s²) that velocity changes by, which `holdUp` feeds forward. */
  private moveAnchor(dt: number, target: ArrayLike<number>): void {
    for (let i = 0; i < 3; i++) {
      const to = i === 1 ? target[i]! - this.lower : target[i]!;
      const velocity = (to - this.anchorPos[i]!) / dt;
      this.push[i] = (velocity - this.anchorVel[i]!) / dt;
      this.anchorVel[i] = velocity;
      this.anchorPos[i] = to;
    }
    _linear.x = this.anchorVel[0]!;
    _linear.y = this.anchorVel[1]!;
    _linear.z = this.anchorVel[2]!;
    this.anchor!.setLinvel(_linear, false);
  }

  /** The frame's turn: the root's lean and facing on his feet, the body's own while he lies, and the get-up's stages. */
  private steer(dt: number): void {
    const doll = this.doll!;
    if (this.state === "down") {
      for (let i = 0; i < 4; i++) this.next[i] = doll.cur[3 + i]!;
    } else if (this.state === "climb") {
      pitchedQuaternion(this.next, this.loco.yaw, 0);
    } else if (this.state === "stand") {
      leanedQuaternion(this.next, this.loco.yaw + this.gait.twist, this.loco.pitch, this.loco.roll);
    } else if (this.state === "leap") {
      leanedQuaternion(this.target, this.loco.yaw, this.leapPose.pitch, this.leapPose.roll);
      nlerp(this.next, this.reference, this.target, Math.min(1, LEAP_TURN * dt));
    } else {
      this.stageValuesNow();
      pitchedQuaternion(this.target, this.yaw, this.stageValues[STAGE.PITCH]!);
      if (this.stage === 0) nlerp(this.next, this.start, this.target, smooth(0, 1, Math.min(1, this.stageFor / GETUP_ROUTES[this.route][0]!.seconds)));
      else this.next.set(this.target);
    }
    this.setAnchor(this.reference);
    spinBetween(this.spin, this.reference, this.next, dt);
    this.reference.set(this.next);
    _spin.x = this.spin[0]!;
    _spin.y = this.spin[1]!;
    _spin.z = this.spin[2]!;
    this.anchor!.setAngvel(_spin, false);
  }

  /** The get-up's stage values now (pitch, height, limb targets, grip) into `stageValues`. */
  private stageValuesNow(): void {
    const stages = GETUP_ROUTES[this.route];
    stageAt(stages, this.stage, Math.min(1, this.stageFor / stages[this.stage]!.seconds), this.stageValues);
  }

  private setAnchor(q: Float64Array): void {
    _rot.x = q[0]!;
    _rot.y = q[1]!;
    _rot.z = q[2]!;
    _rot.w = q[3]!;
    this.anchor!.setRotation(_rot, false);
  }

  /** The balance and the hold: the gimbal's stiffness follows his strength (his root's hold is linear, the balance angular), and fades as he tips past recovery; the get-up and a leap hold it whatever his tilt, since the frame leans him. */
  private driveGimbal(upright: number): void {
    const raw = this.world!.impulseJoints.raw;
    const handle = this.gimbal!.handle;
    const standing = this.up;
    const gimbal = standing ? STAND_GIMBAL : GETUP_GIMBAL;
    const tipped = this.state === "getUp" || this.state === "leap" || (standing && this.strength >= 1) ? 1 : Math.max(0, Math.min(1, (upright - BALANCE_GONE) / (BALANCE_FULL - BALANCE_GONE)));
    const k = Math.max(MOTOR_FLOOR, gimbal.stiffness * this.strength * tipped) * turnShare(this.size);
    const d = Math.max(MOTOR_FLOOR, gimbal.damping * this.strength * tipped) * turnDampingShare(this.size);
    for (let i = 0; i < ANG.length; i++) raw.jointConfigureMotorPosition(handle, ANG[i]!, 0, k, d);
    const hold = standing ? this.strength : 0;
    const weight = weightShare(this.size);
    for (let i = 0; i < LIN.length; i++) raw.jointConfigureMotorPosition(handle, LIN[i]!, 0, Math.max(MOTOR_FLOOR, HOLD.stiffness * hold) * weight, Math.max(MOTOR_FLOOR, HOLD.damping * hold) * weight);
  }

  /** Every limb motor: the gait's targets on his feet, the stage's pose in the get-up, each at the strength he has; going down, `Fall`'s. */
  private driveMotors(dt: number): void {
    const doll = this.doll!;
    if (this.state === "down") {
      if (!doll.fall.active) return;
      const under = this.floor.under(doll.cur[0]!, doll.cur[2]!);
      doll.fall.drive(this.world!, doll, dt, doll.cur[1]! - (under === NO_FLOOR ? this.floor.level : under));
      return;
    }
    const raw = this.world!.impulseJoints.raw;
    const joints = doll.joints;
    const walking = this.up;
    if (this.state === "getUp") this.poseFromStage();
    const targets = this.state === "getUp" ? this.stagePose : this.gait.targets;
    const limb = LIMP_LIMB_SHARE + (1 - LIMP_LIMB_SHARE) * this.strength;
    const grip = this.state === "getUp" ? this.stageValues[STAGE.GRIP]! : 1;
    const holding = this.hold !== null;
    const turn = turnShare(this.size);
    const ease = turnDampingShare(this.size);
    const { carry, hands } = heldItem(this.held);
    for (let i = 0; i < MOTORS.length; i++) {
      const row = MOTORS[i]!;
      const target = row.target < 0 ? 0 : targets[row.target]!;
      const rightDriven = (this.punchFor < Infinity || holding) && (row.target === GAIT.ARM_R || row.target === GAIT.ELBOW_R);
      const bothDriven = holding && carry !== "aimed" && row.target >= GAIT.ARM_TURN_R;
      const armDriven = walking && (rightDriven || bothDriven || (this.state === "leap" && this.gripping) || (hands === 2 && (row.target === GAIT.ARM_L || row.target === GAIT.ELBOW_L)));
      const share = (row.arm ? limb * grip : limb) * (armDriven ? PUNCH_STRENGTH : 1);
      const stiffness = walking ? row.walkStiffness : row.stiffness;
      const damping = walking ? row.walkDamping : row.damping;
      const lead = walking && row.target >= 0 ? this.gait.rates[row.target]! : 0;
      raw.jointConfigureMotor(joints[row.joint]!.handle, row.axis, target - lead * dt * 0.6, lead, Math.max(MOTOR_FLOOR, stiffness * share) * turn, Math.max(MOTOR_FLOOR, damping * share) * ease);
    }
  }

  /** Both arms, both legs at the stage's pose. */
  private poseFromStage(): void {
    const s = this.stageValues;
    const g = this.stagePose;
    g[GAIT.HIP_L] = g[GAIT.HIP_R] = s[STAGE.HIP]!;
    g[GAIT.KNEE_L] = g[GAIT.KNEE_R] = s[STAGE.KNEE]!;
    g[GAIT.ARM_L] = g[GAIT.ARM_R] = s[STAGE.ARM]!;
    g[GAIT.ELBOW_L] = g[GAIT.ELBOW_R] = s[STAGE.ELBOW]!;
    g[GAIT.ROLL_L] = g[GAIT.ROLL_R] = 0;
    g[GAIT.NECK_TURN] = g[GAIT.NECK_NOD] = 0;
  }

  /**
   * A force on the torso that carries what the root's motion asks of the body: on his feet his weight and the push of the root's acceleration (the
   * hold then only corrects), in the get-up a bounded lift of `LIFT_WEIGHT_SHARE` of his weight pulling him to the stage's height; otherwise none.
   */
  private holdUp(doll: Doll): void {
    const torso = doll.bodies[0]!;
    if (this.state === "down") {
      if (this.forcing) torso.resetForces(false);
      this.forcing = false;
      return;
    }
    const { size } = this;
    if (this.up) {
      const share = TOTAL_MASS * weightShare(size) * this.strength;
      _force.x = share * this.push[0]!;
      _force.y = share * (GRAVITY + this.push[1]!);
      _force.z = share * this.push[2]!;
    } else {
      // The lift's height is his own, and what pulls him to it by his weight: as far under it, in heights of his, as a grown-up, he is pulled by the same share of it.
      const weight = WEIGHT * weightShare(size);
      const pull = LIFT_WEIGHT_SHARE * weight + LIFT_STIFFNESS * size * size * (this.risesFrom + this.stageValues[STAGE.HEIGHT]! * size - this.lower - doll.cur[1]!) - LIFT_DAMPING * size * size * Math.sqrt(size) * doll.vel[1]!;
      _force.x = _force.z = 0;
      _force.y = Math.max(0, Math.min(LIFT_MAX_WEIGHTS * weight, pull));
    }
    torso.resetForces(false);
    torso.addForce(_force, true);
    this.forcing = true;
  }
}
