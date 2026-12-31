import { atan2At, hypot2At } from "../../kernel/physics-core.js";
import { ALARM_DELAY_STEPS_PER_SECOND, ASIDE_SECONDS, CAR_OUT_TICKS, CENTIMETRES_PER_METRE, COMES_OVER_MOST, COMES_OVER_MPS, DECISION_HZ, EVADE_HOLD_SECONDS, EVADE_LEAST_HOLD_SECONDS, EVADE_PACE_CALM, EVADE_PACE_JUMPY, EVADE_REACH, FIGHT_BACK_TICKS, FIGHT_TICKS, FLAG, LATERAL_FADE_DISTANCE, LATERAL_MAX, LEG_BEND_STRIDE, MAX_PATH_NODES, NEVER_TICK, OFF_STREET_TICKS, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import type { CityState } from "./civilian-state.ts";
import { noteNeuroticism } from "./civilian-traits.ts";
import { isCrossingBetween } from "./society-crossing.ts";

/** The ticks the car on `resident`'s leg stands with its doors open for all who go by it to get in, or out: twice the clip's where two of them take turns at one door. */
export function boardTicks(state: CityState, resident: number, clipTicks: number): number {
  return (state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! & FLAG.takesTurns) === 0 ? clipTicks : 2 * clipTicks;
}

/** Where a walker is and which way it faces (heading 0 = +Z, positive toward +X): the out parameter of the position functions. */
export class LegPose {
  x = 0;
  z = 0;
  dirX = 0;
  dirZ = 1;
  yaw = 0;
  /** Metres a second along `dirX`, `dirZ` (the way the path runs): the leg's pace, 0 while waiting, negative going back along it; and whether it is clearing a danger (so not as its schedule has it). */
  speed = 0;
  evading = false;
  /** Whether the walker is held at a kerb for a walk light (its speed then 0). */
  waiting = false;
  /** What `evadeAlarm` is given and hands back, as fields: a double passed to a call that is not inlined is boxed. */
  clock = 0;
  walked = 0;
  /** The nodes of the path she is between, the one she left and the one she walks to, and the share of the way between them behind her. */
  from = 0;
  to = 0;
  along = 0;
}

/**
 * The metres the leg's schedule has walked at `out.clock` (written to `out.walked`), with its waits at kerbs for a walk light: each holds the walker at its node while it lasts, and what is walked after it is that much later
 * (`out.waiting` says they are held now). A leg with a line in it (`goesForIceCream`) is two such walks, there and, from when she leaves the hatch, home. Held in fields, not arguments and a result: a double passed to or returned from a call that is not inlined is boxed.
 */
function waitedWalk(state: CityState, resident: number, out: LegPose): void {
  const { ints, floats, pathDistance } = state;
  const intBase = resident * RESIDENT_INT_STRIDE;
  const first = resident * MAX_PATH_NODES;
  const pace = floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  const leaveTick = ints[intBase + RESIDENT_INT.driveLeaveTick]!;
  const turn = ints[intBase + RESIDENT_INT.driveLast]!;
  const isBack = leaveTick !== NEVER_TICK && out.clock >= leaveTick / DECISION_HZ;
  const begins = isBack ? pathDistance[first + turn]! : 0;
  const elapsed = Math.max(0, out.clock - (isBack ? offTick(state, resident) : ints[intBase + RESIDENT_INT.departTick]!) / DECISION_HZ);
  const waits = ints[intBase + RESIDENT_INT.waitCount]!;
  let lost = 0;
  out.waiting = false;
  for (let wait = 0; wait < waits; wait++) {
    const index = ints[intBase + RESIDENT_INT.waitIndex0 + wait]!;
    if (leaveTick !== NEVER_TICK && isBack !== index >= turn) continue;
    const distance = pathDistance[first + index]!;
    const reach = (distance - begins) / pace + lost;
    const held = ints[intBase + RESIDENT_INT.waitTicks0 + wait]! / DECISION_HZ;
    if (elapsed < reach) {
      out.walked = begins + pace * (elapsed - lost);
      return;
    }
    if (elapsed < reach + held) {
      out.walked = distance;
      out.waiting = true;
      return;
    }
    lost += held;
  }
  out.walked = begins + pace * (elapsed - lost);
}

/** The tick she walks on at from where the ride on her leg, or the line in it, ends. */
function offTick(state: CityState, resident: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.driveParkTick]! + boardTicks(state, resident, CAR_OUT_TICKS);
}

/**
 * A walker on a road crossing when a hazard was seen near it (its row's `alarmTick`, the moment it noticed, and the spot): `out.walked` (on the schedule, at `out.clock`) is where it really is, clearing the road to the nearer
 * kerb at a hurry or a run by its neuroticism, `out.speed` how fast it goes (negative backwards) and `out.evading` that it is not on its schedule. Ahead: it runs to the kerb and waits for the schedule to come level. Behind: it
 * runs back, waits `EVADE_HOLD_SECONDS`, and runs forward to meet the schedule; it waits less where its walk ends soon, and where even `EVADE_LEAST_HOLD_SECONDS` does not fit it runs on across. A pure function of the row and the time.
 */
function evadeAlarm(state: CityState, resident: number, out: LegPose): void {
  const { ints, floats, pathNodes, pathDistance } = state;
  const { nodeX, nodeZ } = state.map.graph;
  const intBase = resident * RESIDENT_INT_STRIDE;
  const first = resident * MAX_PATH_NODES;
  const pace = floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  const count = ints[intBase + RESIDENT_INT.pathCount]!;
  const startSeconds = ints[intBase + RESIDENT_INT.alarmTick]! / DECISION_HZ + ints[intBase + RESIDENT_INT.alarmDelay]! / ALARM_DELAY_STEPS_PER_SECOND;
  const since = out.clock - startSeconds;
  // The walk she was on then: with a line in the leg the one there or the one home, and only while she still is on that one.
  const leaveTick = ints[intBase + RESIDENT_INT.driveLeaveTick]!;
  const isThere = leaveTick !== NEVER_TICK && startSeconds < leaveTick / DECISION_HZ;
  const isBack = leaveTick !== NEVER_TICK && !isThere;
  if (isThere && out.clock >= leaveTick / DECISION_HZ) return;
  const begins = isBack ? pathDistance[first + ints[intBase + RESIDENT_INT.driveLast]!]! : 0;
  const ends = pathDistance[first + (isThere ? ints[intBase + RESIDENT_INT.driveFirst]! : count - 1)]!;
  const departSeconds = (isBack ? offTick(state, resident) : ints[intBase + RESIDENT_INT.departTick]!) / DECISION_HZ;
  const endSeconds = (isThere ? leaveTick : ints[intBase + RESIDENT_INT.arriveTick]!) / DECISION_HZ;
  // A fight has held her walk since (`asideTick`): the schedule no longer says where she was then.
  if (since < 0 || startSeconds <= departSeconds || startSeconds < ints[intBase + RESIDENT_INT.asideTick]! / DECISION_HZ) return;
  let there = begins + pace * (startSeconds - departSeconds);
  if (ints[intBase + RESIDENT_INT.waitCount]! > 0) {
    const nowClock = out.clock;
    const nowWalked = out.walked;
    const nowWaiting = out.waiting;
    out.clock = startSeconds;
    waitedWalk(state, resident, out);
    there = out.walked;
    out.clock = nowClock;
    out.walked = nowWalked;
    out.waiting = nowWaiting;
  }
  if (there >= ends) return;
  let step = 0;
  while (step + 2 < count && pathDistance[first + step + 1]! <= there) step++;
  const from = pathNodes[first + step]!;
  const to = pathNodes[first + step + 1]!;
  if (!isCrossingBetween(state, from, to)) return;
  const kerbBehind = pathDistance[first + step]!;
  const kerbAhead = pathDistance[first + step + 1]!;
  const share = (there - kerbBehind) / (kerbAhead - kerbBehind);
  const hereX = nodeX[from]! + (nodeX[to]! - nodeX[from]!) * share;
  const hereZ = nodeZ[from]! + (nodeZ[to]! - nodeZ[from]!) * share;
  const alarmDx = hereX - ints[intBase + RESIDENT_INT.alarmX]! / CENTIMETRES_PER_METRE;
  const alarmDz = hereZ - ints[intBase + RESIDENT_INT.alarmZ]! / CENTIMETRES_PER_METRE;
  // Squared and in place: a double handed to `hypot2` is boxed whenever it is not inlined, and this runs every frame for every walker an alarm reaches.
  if (alarmDx * alarmDx + alarmDz * alarmDz > EVADE_REACH * EVADE_REACH) return;
  noteNeuroticism(state, resident);
  const run = pace * (EVADE_PACE_CALM + (EVADE_PACE_JUMPY - EVADE_PACE_CALM) * state.jumpy[resident]!);
  const backTime = (there - kerbBehind) / run;
  // What is left of its walk after running back and, at the same run, forward to its end. Running faster to make it, it went at up to 34 m/s; not making it, it was set down there from up to 18 m off.
  const forwardTime = (ends - kerbBehind) / run;
  const hold = Math.min(EVADE_HOLD_SECONDS, endSeconds - startSeconds - backTime - forwardTime);
  if (kerbAhead - there <= there - kerbBehind || hold < EVADE_LEAST_HOLD_SECONDS) {
    const dash = Math.min(kerbAhead, there + run * since);
    if (out.walked >= dash) return;
    out.walked = dash;
    out.speed = dash < kerbAhead ? run : 0;
    out.evading = true;
    return;
  }
  out.evading = true;
  if (since < backTime) {
    out.walked = there - run * since;
    out.speed = -run;
  } else if (since < backTime + hold) {
    out.walked = kerbBehind;
    out.speed = 0;
  } else {
    const caught = kerbBehind + run * (since - backTime - hold);
    if (caught >= out.walked) out.evading = false;
    else {
      out.walked = caught;
      out.speed = run;
    }
  }
}

/**
 * Writes where resident `resident` stands on its leg at crowd time `seconds` into `out`; false when it is not on a leg then (not yet departed, arrived, no leg, or in the car). A pure function of the row and the time: any frame
 * rate, no allocation; its memos (`legYaw`, a segment's heading, and `legBend`, its two corners) give the same values whatever was asked before. A leg by car is a walk to it, standing at it getting in, the drive (nobody on foot), standing at it getting out and a walk from it; the metres walked are worked out here, not in a helper: a helper
 * that returns a number boxes it for every civilian every frame.
 * A fight holds the leg until `asideTick`: she goes back along it to where they met, then stands beside it (`asideX`, `asideZ`); from then on she walks it, coming back onto it over `ASIDE_SECONDS`.
 */
export function legPose(state: CityState, resident: number, seconds: number, out: LegPose): boolean {
  out.clock = seconds;
  return legPoseAtClock(state, resident, out);
}

/** A way (x, z) and its length (`hypot2At`) or, in its first slot, its angle (`atan2At`). */
const WAY = new Float64Array(3);

/** `legPose` at the crowd second in `out.clock`: for who works the time out first, which handed to a call that is not inlined is boxed. */
export function legPoseAtClock(state: CityState, resident: number, out: LegPose): boolean {
  const { ints, floats, pathNodes, pathDistance } = state;
  const { nodeX, nodeZ } = state.map.graph;
  const intBase = resident * RESIDENT_INT_STRIDE;
  const count = ints[intBase + RESIDENT_INT.pathCount]!;
  if (count === 0) return false;
  const fought = ints[intBase + RESIDENT_INT.asideTick] !== 0;
  // Through the slot for everyone: handed over, or put back for a fighter alone, the second is boxed.
  FOUGHT[0] = out.clock;
  if (fought) foughtWalk(state, resident);
  const seconds = FOUGHT[0]!;
  const departSeconds = ints[intBase + RESIDENT_INT.departTick]! / DECISION_HZ;
  if (seconds < departSeconds || seconds >= ints[intBase + RESIDENT_INT.arriveTick]! / DECISION_HZ) return false;
  const first = resident * MAX_PATH_NODES;
  const floatBase = resident * RESIDENT_FLOAT_STRIDE;
  const total = pathDistance[first + count - 1]!;
  const speed = floats[floatBase + RESIDENT_FLOAT.speed]!;
  const leaveTick = ints[intBase + RESIDENT_INT.driveLeaveTick]!;
  let walked = speed * (seconds - departSeconds);
  let atRest = false;
  out.waiting = false;
  const waits = ints[intBase + RESIDENT_INT.waitCount]! > 0;
  if (waits) {
    out.clock = seconds;
    waitedWalk(state, resident, out);
    walked = out.walked;
  }
  if (leaveTick !== NEVER_TICK) {
    const parkSeconds = ints[intBase + RESIDENT_INT.driveParkTick]! / DECISION_HZ;
    if (seconds < leaveTick / DECISION_HZ) {
      const toCar = pathDistance[first + ints[intBase + RESIDENT_INT.driveFirst]!]!;
      // At the car, or the stop, before it is time: she stands there.
      if (walked >= toCar) atRest = true;
      walked = Math.min(walked, toCar);
    }
    else if (seconds < parkSeconds) return false;
    else if (!waits) walked = pathDistance[first + ints[intBase + RESIDENT_INT.driveLast]!]! + speed * Math.max(0, seconds - offTick(state, resident) / DECISION_HZ);
  }
  out.speed = out.waiting || atRest ? 0 : speed;
  if (fought) out.speed *= FOUGHT[1]!;
  out.evading = false;
  // Who has a car or the bus to catch keeps to it; the line at the ice cream truck is no such thing.
  if (ints[intBase + RESIDENT_INT.alarmTick] !== NEVER_TICK && (leaveTick === NEVER_TICK || ints[intBase + RESIDENT_INT.legPurpose] === PURPOSE.iceCream)) {
    out.clock = seconds;
    out.walked = walked;
    evadeAlarm(state, resident, out);
    walked = out.walked;
  }
  walked = Math.min(total, walked);
  out.walked = walked;
  let step = 0;
  while (step + 2 < count && pathDistance[first + step + 1]! <= walked) step++;
  const from = pathNodes[first + step]!;
  const to = pathNodes[first + Math.min(step + 1, count - 1)]!;
  out.from = from;
  out.to = to;
  const spanX = nodeX[to]! - nodeX[from]!;
  const spanZ = nodeZ[to]! - nodeZ[from]!;
  WAY[0] = spanX;
  WAY[1] = spanZ;
  hypot2At(WAY, 0);
  const span = WAY[2]!;
  const segment = pathDistance[first + Math.min(step + 1, count - 1)]! - pathDistance[first + step]!;
  const along = segment > 0 ? Math.min(1, (walked - pathDistance[first + step]!) / segment) : 0;
  out.along = along;
  if (span > 0) {
    out.dirX = spanX / span;
    out.dirZ = spanZ / span;
  }
  const fade = Math.max(0, Math.min(1, walked / LATERAL_FADE_DISTANCE, (total - walked) / LATERAL_FADE_DISTANCE));
  const lateral = floats[floatBase + RESIDENT_FLOAT.lateral]!;
  const offset = lateral * fade;
  if (span === 0) {
    out.x = nodeX[from]! + out.dirZ * offset;
    out.z = nodeZ[from]! - out.dirX * offset;
    if (fought) drawAside(ints, intBase, out);
    return true;
  }
  // Her side of the walk is the offset line of each segment; at a corner two of them meet at their miter, so she runs from the miter at `from` to the one at `to` and keeps her side through the turn.
  const before = step > 0 ? pathNodes[first + step - 1]! : from;
  const after = step + 2 < count ? pathNodes[first + step + 2]! : to;
  const { legBend } = state;
  const bend = resident * LEG_BEND_STRIDE;
  // As with the heading's key: all four nodes 0 have no span, so a fresh table holds no stale corner.
  const isOther = legBend[bend] !== before * 131072 + from || legBend[bend + 1] !== to * 131072 + after;
  if (isOther) keepBend(state, bend, before, from, to, after);
  const startX = legBend[bend + 2]!;
  const startZ = legBend[bend + 3]!;
  // She faces where she goes: aslant of the way where one of its two corners has her nearer the middle than the other. Key 0 (node 0 to node 0) has no span and is never asked for, so a fresh table holds no stale heading.
  const key = from * 131072 + to * 2 + (out.speed < 0 ? 1 : 0);
  if (isOther || state.legYawKey[resident] !== key || legBend[bend + 6] !== lateral) {
    state.legYawKey[resident] = key;
    legBend[bend + 6] = lateral;
    const goesX = spanX + lateral * (legBend[bend + 4]! - startX);
    const goesZ = spanZ + lateral * (legBend[bend + 5]! - startZ);
    WAY[0] = out.speed < 0 ? -goesX : goesX;
    WAY[1] = out.speed < 0 ? -goesZ : goesZ;
    atan2At(WAY, 0);
    state.legYaw[resident] = WAY[0]!;
  }
  out.yaw = state.legYaw[resident]!;
  out.x = nodeX[from]! + spanX * along + offset * (startX + (legBend[bend + 4]! - startX) * along);
  out.z = nodeZ[from]! + spanZ * along + offset * (startZ + (legBend[bend + 5]! - startZ) * along);
  if (fought) drawAside(ints, intBase, out);
  return true;
}

/** The second `legPose` was asked for, and what a fight makes of the walk at it: the second of her walk she is at, the share of her pace she goes at (negative: back along it), how far she is drawn beside it (per cm of `asideX`, `asideZ`) and how long she takes to come over. A scratch, as `MITER`. */
const FOUGHT = new Float64Array(4);

/** How long (s) `resident` takes to come from where `setAside` found her to where her row has her: `ASIDE_SECONDS`, or as long as a run there takes. */
export function comesOverSeconds(state: CityState, resident: number): number {
  comeOver(state, resident);
  return FOUGHT[3]!;
}

/** `comesOverSeconds` into `FOUGHT[3]`. */
function comeOver(state: CityState, resident: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  FOUGHT[3] = Math.max(ASIDE_SECONDS, Math.sqrt(state.ints[base + RESIDENT_INT.asideX]! ** 2 + state.ints[base + RESIDENT_INT.asideZ]! ** 2) / CENTIMETRES_PER_METRE / COMES_OVER_MPS);
}

/** Works `FOUGHT` out for a walker whom a fight held (`asideTick`), from the second in its slot 0: out of line, so that nobody else's frame pays for it. */
function foughtWalk(state: CityState, resident: number): void {
  const intBase = resident * RESIDENT_INT_STRIDE;
  const seconds = FOUGHT[0]!;
  const asideSeconds = state.ints[intBase + RESIDENT_INT.asideTick]! / DECISION_HZ;
  if (seconds >= asideSeconds) {
    FOUGHT[1] = 1;
    FOUGHT[2] = 0;
    if (seconds >= asideSeconds + COMES_OVER_MOST) return;
    comeOver(state, resident);
    FOUGHT[2] = Math.max(0, 1 - (seconds - asideSeconds) / FOUGHT[3]!) / CENTIMETRES_PER_METRE;
    return;
  }
  const back = state.ints[intBase + RESIDENT_INT.fightBack]!;
  const toGo = Math.max(0, Math.min(1, ((asideSeconds - seconds) * DECISION_HZ - FIGHT_TICKS) / FIGHT_BACK_TICKS));
  FOUGHT[0] = asideSeconds + (toGo * back) / DECISION_HZ;
  FOUGHT[1] = toGo > 0 ? -back / FIGHT_BACK_TICKS : 0;
  FOUGHT[2] = (1 - toGo) / CENTIMETRES_PER_METRE;
}

/** Moves `out` beside the walk by `FOUGHT[2]` of the row's `asideX`, `asideZ`. */
function drawAside(ints: Int32Array, intBase: number, out: LegPose): void {
  out.x += FOUGHT[2]! * ints[intBase + RESIDENT_INT.asideX]!;
  out.z += FOUGHT[2]! * ints[intBase + RESIDENT_INT.asideZ]!;
}

/** Writes the nodes of a segment and its two corners' miters into `legBend` from slot `bend`: five roots and twelve divisions for each walker a frame, kept until she is on another segment. */
function keepBend(state: CityState, bend: number, before: number, from: number, to: number, after: number): void {
  const { nodeX, nodeZ } = state.map.graph;
  const { legBend } = state;
  const spanX = nodeX[to]! - nodeX[from]!;
  const spanZ = nodeZ[to]! - nodeZ[from]!;
  legBend[bend] = before * 131072 + from;
  legBend[bend + 1] = to * 131072 + after;
  MITER[0] = nodeX[from]! - nodeX[before]!;
  MITER[1] = nodeZ[from]! - nodeZ[before]!;
  MITER[2] = spanX;
  MITER[3] = spanZ;
  cornerMiter();
  legBend[bend + 2] = MITER[4]!;
  legBend[bend + 3] = MITER[5]!;
  MITER[0] = spanX;
  MITER[1] = spanZ;
  MITER[2] = nodeX[after]! - nodeX[to]!;
  MITER[3] = nodeZ[after]! - nodeZ[to]!;
  cornerMiter();
  legBend[bend + 4] = MITER[4]!;
  legBend[bend + 5] = MITER[5]!;
}

/** The corner `cornerMiter` reads (the way in x, z, the way out x, z) and the miter it writes (x, z), per metre of offset to the right of the way walked: a scratch, so no double is boxed to cross the call. */
const MITER = new Float64Array(6);
/** A corner's miter is at most 1 / this of the offset out (2x, at turns sharper than 120 deg): a hairpin's would run off to infinity. Tuned by feel. */
const MITER_FLOOR = 0.5;
/** Round the outside of a corner a stretch gets longer by at most this share of itself: at a short one she draws in to the middle of the way instead of hurrying. 0.2 left people at 1.4 times their pace. */
const LONGER_ROUND = 0.1;

/** The miter at a corner from the way in (none: straight on) into the way out, each as long as its stretch, from and into `MITER`: the sum of the two right-hand normals over 1 + their dot, less where a stretch is short (`LONGER_ROUND`). */
function cornerMiter(): void {
  WAY[0] = MITER[0]!;
  WAY[1] = MITER[1]!;
  hypot2At(WAY, 0);
  const inLength = WAY[2]!;
  WAY[0] = MITER[2]!;
  WAY[1] = MITER[3]!;
  hypot2At(WAY, 0);
  const outLength = WAY[2]!;
  const ux = inLength > 0 ? MITER[0]! / inLength : MITER[2]! / outLength;
  const uz = inLength > 0 ? MITER[1]! / inLength : MITER[3]! / outLength;
  const vx = outLength > 0 ? MITER[2]! / outLength : ux;
  const vz = outLength > 0 ? MITER[3]! / outLength : uz;
  let scale = 1 / Math.max(MITER_FLOOR, 1 + ux * vx + uz * vz);
  // How much longer (m) the outermost walker's way is than the path's on each side of the corner: she has the path's time for it.
  const longer = scale * Math.abs(ux * vz - uz * vx) * LATERAL_MAX;
  const most = LONGER_ROUND * Math.min(inLength, outLength);
  if (longer > most) scale *= most / longer;
  MITER[4] = (uz + vz) * scale;
  MITER[5] = -(ux + vx) * scale;
}

/** Whether what has `resident` off the street in this tick (`isOffStreet`) has happened yet at crowd second `seconds`, for whoever draws her: a guest, whose clock runs behind the host's, hears of it before, and sees her until then. */
export function hasLeftStreet(state: CityState, resident: number, seconds: number): boolean {
  let isToCome = false;
  for (let at = 0; at < state.events.length; at++) {
    const event = state.events[at]!;
    if (event.subject !== resident || OFF_STREET_TICKS[event.kind] === undefined) continue;
    if (event.seconds <= seconds) return true;
    isToCome = true;
  }
  return !isToCome;
}

/** `legPose` for a walker the crowd shows: also false while the resident is dead or off the street run down (a knock hides them from its second on, before any answer says so). */
export function legPositionAt(state: CityState, resident: number, seconds: number, out: LegPose): boolean {
  out.clock = seconds;
  return legPositionAtClock(state, resident, out);
}

/** `legPositionAt` at the crowd second in `out.clock`, for who asks it of everybody in every frame (`legPoseAtClock`). */
export function legPositionAtClock(state: CityState, resident: number, out: LegPose): boolean {
  if (state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] === 0) return false;
  const tick = out.clock * DECISION_HZ;
  if (tick >= state.hiddenFromTick[resident]! && tick < state.hiddenUntilTick[resident]! && hasLeftStreet(state, resident, out.clock)) return false;
  return legPoseAtClock(state, resident, out);
}

/** What `resident` is about: the fight she is in, else what her leg or stay is for. */
export function purposeNow(state: CityState, resident: number): number {
  const base = resident * RESIDENT_INT_STRIDE;
  return state.ints[base + RESIDENT_INT.fightTick] !== NEVER_TICK ? PURPOSE.fight : state.ints[base + RESIDENT_INT.legPurpose]!;
}

/** The place resident `resident` is in or at, at decision tick `tick`: the one her leg sets out from while she is still walking out of it (before its `departTick`), else her row's place. */
export function placeNow(state: CityState, resident: number, tick: number): number {
  const base = resident * RESIDENT_INT_STRIDE;
  return state.ints[base + RESIDENT_INT.pathCount]! > 0 && tick < state.ints[base + RESIDENT_INT.departTick]! ? state.ints[base + RESIDENT_INT.fromPlace]! : state.ints[base + RESIDENT_INT.place]!;
}
