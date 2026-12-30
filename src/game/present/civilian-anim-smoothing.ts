import { TRAIT, traitOfLook } from "../ai/civilians/civilian-traits.ts";
import { CHANNELS } from "./civilian-anim-channels.ts";
import { readManner } from "./civilian-anim-manner.ts";
import { DRAWN_AT } from "./snow-steps.ts";
import { readStride, STRIDE_LENGTH, STRIDE_PACE, strideQuery } from "./civilian-anim-walk.ts";
import type { ActivityPose } from "./civilian-anim.ts";

/** A snap in her pose (a clip begun or cut off, a stop or a start) is paid back over this long: the share of it left falls by 1/e every `SNAP_SECONDS`. */
const SNAP_SECONDS = 0.18;
/** A frame this long (s) or longer is taken as this long: after a stall the snap does not vanish at once. */
const LONGEST_FRAME_SECONDS = 0.1;
/** The drawn spot closes on the brain's with this time constant (s), the drawn facing on its yaw with the other: the walk is the brain's seen through a short low-pass, so a 10 Hz brain does not step her. */
export const POS_TAU = 0.18;
export const YAW_TAU = 0.12;
/** The drawn spot is never further than this (m) behind the brain's as she walks; a gap past `TELEPORT` (m) is a jump, not a walk, and is taken at once. */
export const MAX_LAG = 0.3;
/** What the brain's spot moves in a frame past this speed (m/s, over any runner's) is no pace: a neighbour's push that begins or ends. She may be that much further behind, and makes it up at `CATCH_UP` m/s: within `MAX_LAG` at once, she was drawn up to 0.8 m aside in one frame. */
const FASTEST_PACE = 8;
const CATCH_UP = 2;
export const TELEPORT = 2;
/** The drawn facing turns at most this fast (rad/s). */
export const MAX_TURN_RATE = 10;
/** A whole turn (rad): the angle gap is wrapped inline (`wrapPi`'s floor form), as a double returned from a call that is not inlined is boxed on the heap. */
const TWO_PI = Math.PI * 2;
/** She backs away, and her legs step backward, when she moves this near (as a cosine) to straight against her facing: over 120 degrees off it. A sidestep or a turn as she sets off walks forward. */
const BACKING = -0.5;
/** Added to a divisor that may be 0 (a gap): no branch on a double is wanted here, as a ternary that picks a double boxes it on the heap every call. */
const STILL_SPEED = 1e-9;
/** Past the edge of a step the tread under a foot falls away no faster than this (m/s): a leg comes down onto the next one, it does not drop. */
const STEP_DOWN_RATE = 1.5;
/** As she sits down on a step the tread comes up under a foot no faster than this (m/s): she may stop with one already reaching for the step below, and it comes back up onto hers. */
const STEP_BACK_RATE = 2;
/** The clock of whoever has no clip. */
const NO_CLOCK = new Float64Array(1);
/** The frame a civilian is taken to have last been posed in before she was ever: no frame is one before the next. */
const NEVER_POSED = -(2 ** 30);

/**
 * What keeps a drawn civilian's pose from snapping: her last drawn channels, and what is left of the jump the last change of her activity, of her walk or of what she holds made. A change gives her the
 * old pose at once (her drawn pose is where it was) and the new one grows back over `SNAP_SECONDS`, so a clip cut off by its owner, a walk that starts or a stop crossfades, while a pose that
 * only moves on (a stride, a clip's own keys) is not touched: it is not delayed or flattened. Typed arrays sized at construction; nothing allocates after.
 */
export class PoseSmoothing {
  private readonly lastDrawn: Float64Array;
  private readonly leftOver: Float64Array;
  private readonly lastActivity: Uint8Array;
  private readonly lastMoving: Uint8Array;
  private readonly lastHeld: Uint8Array;
  /** Which side (0: -x, 1: +x) her clip's main limbs were on, and its clock (s). */
  private readonly lastSide: Uint8Array;
  private readonly lastClock: Float64Array;
  private readonly lastStamp: Int32Array;
  /** Per civilian the tread (m) her -x and +x foot last stood on. */
  private readonly lastTreads: Float64Array;
  /** Each civilian's jumpiness (`TRAIT.neuroticism` of the look word she was last read with), kept so the hash is made again only when her look changes. */
  readonly nerve: Float64Array;
  private readonly nerveLook: Uint32Array;
  private readonly brainX: Float64Array;
  private readonly brainZ: Float64Array;
  /** How much further (m) than `MAX_LAG` behind she may still be after a jump of the brain's spot. */
  private readonly jumpLeft: Float64Array;
  private readonly drawnX: Float64Array;
  private readonly drawnZ: Float64Array;
  private readonly drawnYaw: Float64Array;
  private readonly drawnSpeed: Float64Array;
  private readonly drawnPhase: Float64Array;
  /** The civilian whose owner moves her every frame (-1: none): her spot, facing, pace and stride are drawn as given. */
  steady = -1;
  private stamp = 0;
  private decay = 1;
  private frameSeconds = 0;
  private posShare = 0;
  private yawShare = 0;

  constructor(capacity: number) {
    this.lastDrawn = new Float64Array(capacity * CHANNELS);
    this.leftOver = new Float64Array(capacity * CHANNELS);
    this.lastActivity = new Uint8Array(capacity);
    this.lastMoving = new Uint8Array(capacity);
    this.lastHeld = new Uint8Array(capacity);
    this.lastSide = new Uint8Array(capacity);
    this.lastClock = new Float64Array(capacity);
    this.lastStamp = new Int32Array(capacity).fill(NEVER_POSED);
    this.lastTreads = new Float64Array(capacity * 2);
    this.nerve = new Float64Array(capacity);
    this.nerveLook = new Uint32Array(capacity);
    this.brainX = new Float64Array(capacity);
    this.brainZ = new Float64Array(capacity);
    this.jumpLeft = new Float64Array(capacity);
    this.drawnX = new Float64Array(capacity);
    this.drawnZ = new Float64Array(capacity);
    this.drawnYaw = new Float64Array(capacity);
    this.drawnSpeed = new Float64Array(capacity);
    this.drawnPhase = new Float64Array(capacity);
    for (let civilian = 0; civilian < capacity; civilian++) this.nerve[civilian] = traitOfLook(0, TRAIT.neuroticism);
  }

  /** `nerve[civilian]` is the jumpiness of her look word `looks[civilian]`. */
  refreshNerve(looks: Uint32Array, civilian: number): void {
    if (this.nerveLook[civilian] === looks[civilian]) return;
    this.nerveLook[civilian] = looks[civilian]!;
    this.nerve[civilian] = traitOfLook(looks[civilian]!, TRAIT.neuroticism);
  }

  /** Once a frame before the civilians are posed: this frame's number (one more than the last's, so a civilian posed in both is continuous) and the seconds since the last. */
  begin(stamp: number, frameSeconds: number): void {
    this.stamp = stamp;
    const seconds = Math.min(frameSeconds, LONGEST_FRAME_SECONDS);
    this.decay = Math.exp(-seconds / SNAP_SECONDS);
    this.frameSeconds = seconds;
    this.posShare = 1 - Math.exp(-seconds / POS_TAU);
    this.yawShare = 1 - Math.exp(-seconds / YAW_TAU);
  }

  /**
   * Civilian `civilian`'s brain pose (`pose`'s x, z, yaw, speed and stride) becomes what is drawn: her spot a low-pass of the brain's (never over `MAX_LAG` behind, but for a jump it made), her speed the metres that
   * drawn spot moved a second, her stride phase on by those metres (at the stride length she takes at that pace, `readStride`, as much shorter as she is smaller, or a child's feet would slide; back by them when she backs away), her facing turned at a limited rate, `pose.turnLeft` what is left of the turn. The first drawn frame, or a jump past `TELEPORT`, copies the brain's.
   * On a stoop's steps she sets off only as she comes to face her way: gliding backwards up them as she turns round took her feet through the next riser. Not on the flat, where the law's suspects are marked `onSpur` too.
   */
  walk(civilian: number, pose: ActivityPose): void {
    pose.turnLeft = 0;
    if (civilian === this.steady) return;
    const dx = pose.x - this.drawnX[civilian]!;
    const dz = pose.z - this.drawnZ[civilian]!;
    const gap = Math.sqrt(dx * dx + dz * dz);
    const wentX = pose.x - this.brainX[civilian]!;
    const wentZ = pose.z - this.brainZ[civilian]!;
    this.brainX[civilian] = pose.x;
    this.brainZ[civilian] = pose.z;
    if (((this.stamp - this.lastStamp[civilian]!) | 0) !== 1 || gap > TELEPORT) {
      this.jumpLeft[civilian] = 0;
      this.drawnX[civilian] = pose.x;
      this.drawnZ[civilian] = pose.z;
      this.drawnYaw[civilian] = pose.yaw;
      this.drawnSpeed[civilian] = pose.speed;
      this.drawnPhase[civilian] = pose.stride;
      return;
    }
    const off = pose.yaw - this.drawnYaw[civilian]!;
    const facing = pose.onSpur && pose.y > 0 ? Math.max(0, Math.cos(off)) : 1;
    const left = gap * (1 - this.posShare * facing);
    const jumped = Math.max(0, Math.sqrt(wentX * wentX + wentZ * wentZ) - FASTEST_PACE * this.frameSeconds);
    this.jumpLeft[civilian] = Math.max(0, this.jumpLeft[civilian]! + jumped - CATCH_UP * this.frameSeconds);
    const behind = Math.min(left, MAX_LAG + this.jumpLeft[civilian]!);
    const share = 1 - behind / (gap + STILL_SPEED);
    const stepX = dx * share;
    const stepZ = dz * share;
    this.drawnX[civilian]! += stepX;
    this.drawnZ[civilian]! += stepZ;
    const metres = Math.sqrt(stepX * stepX + stepZ * stepZ);
    if (this.frameSeconds > 0) this.drawnSpeed[civilian]! += (metres / this.frameSeconds - this.drawnSpeed[civilian]!) * this.posShare;
    const speed = this.drawnSpeed[civilian]!;
    const faces = this.drawnYaw[civilian]!;
    const way = stepX * Math.sin(faces) + stepZ * Math.cos(faces) < BACKING * metres ? -1 : 1;
    strideQuery[STRIDE_PACE] = speed;
    readManner(pose);
    readStride();
    this.drawnPhase[civilian]! += (way * metres * TWO_PI) / (strideQuery[STRIDE_LENGTH]! * pose.size);
    const reach = MAX_TURN_RATE * this.frameSeconds;
    const away = off - TWO_PI * Math.floor((off + Math.PI) / TWO_PI);
    const turned = Math.max(-reach, Math.min(reach, away * this.yawShare));
    this.drawnYaw[civilian]! += turned;
    pose.turnLeft = away - turned;
    pose.x = this.drawnX[civilian]!;
    pose.z = this.drawnZ[civilian]!;
    pose.yaw = this.drawnYaw[civilian]!;
    pose.speed = speed;
    pose.stride = this.drawnPhase[civilian]!;
  }

  /** Civilian `civilian` as `walk` drew her last, into `out` (`DRAWN`). */
  drawnInto(civilian: number, out: Float64Array): void {
    out[DRAWN_AT.x] = this.drawnX[civilian]!;
    out[DRAWN_AT.z] = this.drawnZ[civilian]!;
    out[DRAWN_AT.yaw] = this.drawnYaw[civilian]!;
    out[DRAWN_AT.stride] = this.drawnPhase[civilian]!;
    out[DRAWN_AT.speed] = this.drawnSpeed[civilian]!;
  }

  /** The lowest tread (m) each foot of civilian `civilian` can be on this frame, into `treads`, and after them the highest, for one who sits down; `keepTreads` hands back what they stood on. */
  limitTreads(civilian: number, sitsDown: boolean, treads: Float64Array): void {
    if (((this.stamp - this.lastStamp[civilian]!) | 0) !== 1) return;
    for (let side = 0; side < 2; side++) {
      const last = this.lastTreads[civilian * 2 + side]!;
      treads[side] = Math.max(0, last - STEP_DOWN_RATE * this.frameSeconds);
      if (sitsDown) treads[side + 2] = last + STEP_BACK_RATE * this.frameSeconds;
    }
  }

  keepTreads(civilian: number, treads: Float64Array): void {
    this.lastTreads[civilian * 2] = treads[0]!;
    this.lastTreads[civilian * 2 + 1] = treads[1]!;
  }

  /** The side civilian `civilian` goes on with clip `activity` on: the one she began it on, though whom she passes in it is on her other side by now. */
  sideBegun(civilian: number, activity: number, side: number): number {
    return ((this.stamp - this.lastStamp[civilian]!) | 0) === 1 && activity === this.lastActivity[civilian] ? this.lastSide[civilian]! : side;
  }

  /** Civilian `civilian`'s channels (target pose, in place) become what is drawn: the target plus what is left of the last snap. `moving`: 1 when she walks; `held`: what is in her hand; `side`: the one her clip's main limbs are on; `clocks[at]`: the clip's clock, which goes back as one begins again. */
  apply(civilian: number, activity: number, moving: number, channels: Float64Array, held = 0, side = 0, clocks = NO_CLOCK, at = 0): void {
    const base = civilian * CHANNELS;
    const continuous = ((this.stamp - this.lastStamp[civilian]!) | 0) === 1;
    const snapped = continuous && (activity !== this.lastActivity[civilian] || moving !== this.lastMoving[civilian] || held !== this.lastHeld[civilian] || side !== this.lastSide[civilian] || clocks[at]! < this.lastClock[civilian]!);
    for (let channel = 0; channel < CHANNELS; channel++) {
      const left = !continuous ? 0 : snapped ? this.lastDrawn[base + channel]! - channels[channel]! : this.leftOver[base + channel]! * this.decay;
      this.leftOver[base + channel] = left;
      const drawn = channels[channel]! + left;
      this.lastDrawn[base + channel] = drawn;
      channels[channel] = drawn;
    }
    this.lastActivity[civilian] = activity;
    this.lastMoving[civilian] = moving;
    this.lastHeld[civilian] = held;
    this.lastSide[civilian] = side;
    this.lastClock[civilian] = clocks[at]!;
    this.lastStamp[civilian] = this.stamp;
  }
}
