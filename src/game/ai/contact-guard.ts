import { hypot2, detSin, detCos, detAtan2 } from "../kernel/physics-core.js";
import type { DriveInput } from "../vehicle/car-drive.ts";
import { DERBY_RULES, type AiCar } from "./derby-ai.ts";
import { clamp } from "../kernel/scalar.ts";
import { GRIP_YAW_CAP } from "../vehicle/constants.ts";
import { CRAWL, GUARD_BRAKE_IDX, GUARD_CONTEST_IDX, GUARD_DT_IDX, GUARD_GRIP_IDX, GUARD_LEAD_IDX, GUARD_NEED_IDX, GUARD_PUSH_IDX, GUARD_RISK_IDX, GUARD_RIVALS_IDX, GUARD_STEER_NEED_IDX, GUARD_TURN_IDX } from "./constants.ts";
import { ARM_CLOSING } from "../contact/constants.ts";

/** Seconds ahead the guard looks for a contact, in steps of `STEP`. */
export const HORIZON = 1.5;
const STEP = 0.1;
/** Least speed (m/s) of a crossing racer contested, and of the racer contesting it: a car backing out, turning round or crawling from a wreck is given way to. */
const CONTEST_PACE = 8;
/** A contested rival crosses at least 60° off our way (the sine): a car turning a 90° corner beside us sweeps through shallower angles, and city's medium field contesting those jammed (1 of 8 home). */
const CONTEST_SIN = 0.87;
/** Half-axes (m) of the contact zone around a car, in its own frame (a car is 1.9 × 4.6 m: the zone is the car plus 0.5 m at the sides and 1.4 m at the ends). */
const LAT = 2.4;
const LON = 6;
/** Closing speed (m/s) a contact may still meet at: half the closing that arms a crash (`ARM_CLOSING`), the margin on the guard's straight-line read of it. */
const TAP = ARM_CLOSING / 2;
/** Sideways acceleration (m/s²) a car can steer away with. */
const STEER_ACC = 6;
/** Seconds before a contact it cannot steer clear of when the guard may still brake for a car it drives round (a wreck, a stopped police car or racer): the last instant, inside the owner's half second off the gas. */
const LAST_INSTANT = 0.4;
/** The most the guard moves the wheel (of full lock): a nudge to clear a side-swipe, never a swerve off the road or the route. */
const STEER_CAP = 0.35;
/** A yaw rate (rad/s) under this is a straight line. */
const STRAIGHT = 1e-3;
/** Seconds the steer push fades over once the look-ahead stops finding the contact: a grazing path flips contact/none on the 0.1 s grid, and an instant release rocked the wheel at the step rate. */
const PUSH_RELEASE_S = 0.3;
/** Share of full lock a second the push moves toward what the look-ahead asks. */
const PUSH_RATE = 3.5;
/** The braking demand comes at once and fades over `NEED_RELEASE_S`; the share of it that straightens the steer rises at `NEED_STEER_RATE` a second (instant, it flipped gas and brake 4 to 8 times a second). */
const NEED_RELEASE_S = 0.3;
const NEED_STEER_RATE = 4;
/** A held push or demand under this (of full lock or brake) is gone. */
const PUSH_FLOOR = 0.002;
/** A contact within this (m) of the path's centre line clears about as well to either side, so the push keeps the side it already steers to: at 55 m/s the look-ahead's lateral at 1.3 s swung ±0.6 m with the push's own yaw and flipped its side every 3 steps. */
const SIDE_BAND = LAT / 2;
/** A contact this close to the path's centre line (m) has no side to speak of even while the guard brakes: a push already steering keeps its side, or the sign of a few centimetres flipped it every step. */
export const GUARD_DEBUG = { on: false, a: -1, b: -1 };
const GV = Number(process.env.GV ?? 0);
const DEAD_AHEAD = 0.1;
/** A rival racer whose line cuts across ours at least this sine off (a figure-8's crossing, a junction) is not steered clear of: it enters the zone from the side and keeps moving across it, so the sideways room left at the contact (the zone's edge, by how it was found) says nothing of whether a nudge gets past it. Only braking does. */
const CROSS_STEER_SIN = 0.5;

/**
 * The look-ahead's sample times: 0 to `HORIZON` in steps of `STEP`, accumulated as the first version of the guard did. The last,
 * 1.5000000000000002 s, is not under `HORIZON`, so a contact first met there is not acted on: the guard acts on contacts within 1.4 s.
 */
/** Half-length and half-width (m) of a car (4.6 × 1.9 m), and the margin (m) the zone keeps at its sides. */
const HALF_LONG = 2.3;
const HALF_WIDE = 0.95;
const SIDE_MARGIN = 0.5;

/** Half-width (m) of the zone round a car for one turned `s` (|sin|) and `c` (|cos|) of the angle between the pair's axes: `LAT` side by side (both cars' half-widths and the margin), more as the pair turns across each other, one car's length reaching past the other's axis. */
function reachAcross(s: number, c: number): number {
  return SIDE_MARGIN + HALF_WIDE + HALF_LONG * s + HALF_WIDE * c;
}

const TIMES = sampleTimes();
const STEPS = TIMES.length;
/** Where the guarded car is (`DX`, `DZ`: its displacement), which way it points (`GX`, `GZ`) and how it moves (`VX`, `VZ`) at each sample time, filled once per call. */
const DX = new Float64Array(STEPS);
const DZ = new Float64Array(STEPS);
const GX = new Float64Array(STEPS);
const GZ = new Float64Array(STEPS);
const VX = new Float64Array(STEPS);
const VZ = new Float64Array(STEPS);

function sampleTimes(): Float64Array {
  const times: number[] = [];
  for (let t = 0; t <= HORIZON + 1e-9; t += STEP) times.push(t);
  return Float64Array.from(times);
}

/** Cars the per-car cache covers (ids 0 to this minus 1); another id is worked out afresh each call, in `UNCACHED_SLOT`. */
const CACHE_CARS = 256;
const UNCACHED_SLOT = CACHE_CARS;
/** The values of the other car the cache was filled for: it is valid while all four are unchanged (`Object.is`, which tells -0 from 0). */
const OTHER_VALID = new Uint8Array(CACHE_CARS + 1);
const OTHER_KEY_VX = new Float64Array(CACHE_CARS + 1);
const OTHER_KEY_VZ = new Float64Array(CACHE_CARS + 1);
const OTHER_KEY_YAW = new Float64Array(CACHE_CARS + 1);
const OTHER_KEY_LEAD = new Float64Array(CACHE_CARS + 1);
/** The unit vector of the line the other car keeps driving (its velocity's, or its nose's when it crawls). */
const OTHER_DIR_X = new Float64Array(CACHE_CARS + 1);
const OTHER_DIR_Z = new Float64Array(CACHE_CARS + 1);
/** How far the other car has travelled down that line at each sample time, braking at `lead` to a stop: `STEPS` values a car, car `slot` from `slot * STEPS`. */
const OTHER_SHED = new Float64Array((CACHE_CARS + 1) * STEPS);

/** The cache slot holding `o`'s direction and shed distances for this `lead` (`ospeed`: its speed), filled first when its key moved. Depends on nothing else, so the guarded cars of a step share it. */
function otherSlot(o: AiCar, ospeed: number, lead: number): number {
  const id = o.id;
  const slot = Number.isInteger(id) && id >= 0 && id < CACHE_CARS ? id : UNCACHED_SLOT;
  const vx = o.vx;
  const vz = o.vz;
  const yaw = o.yaw;
  if (slot !== UNCACHED_SLOT && OTHER_VALID[slot] === 1 && Object.is(OTHER_KEY_VX[slot]!, vx) && Object.is(OTHER_KEY_VZ[slot]!, vz) && Object.is(OTHER_KEY_YAW[slot]!, yaw) && Object.is(OTHER_KEY_LEAD[slot]!, lead)) return slot;
  OTHER_DIR_X[slot] = ospeed > 0.1 ? vx / ospeed : detSin(yaw);
  OTHER_DIR_Z[slot] = ospeed > 0.1 ? vz / ospeed : detCos(yaw);
  const stopTime = ospeed / lead;
  const shedBase = slot * STEPS;
  for (let i = 0; i < STEPS; i++) {
    const te = Math.min(TIMES[i]!, stopTime);
    OTHER_SHED[shedBase + i] = ospeed * te - 0.5 * lead * te * te;
  }
  if (slot !== UNCACHED_SLOT) {
    OTHER_KEY_VX[slot] = vx;
    OTHER_KEY_VZ[slot] = vz;
    OTHER_KEY_YAW[slot] = yaw;
    OTHER_KEY_LEAD[slot] = lead;
    OTHER_VALID[slot] = 1;
  }
  return slot;
}

/**
 * The last rule of every racing drive: do not drive into a car you are closing on. The guarded car is followed at its
 * speed round the arc its steer asks for (`turn`: yaw rate at full lock, rad/s), each car of `cars` (ids below `count`) that
 * is not `spare[id]` (the ones the driver means to hit) in the line it is driving, shedding speed at `lead` (m/s²: the leader's whole class brake, the hardest it can shed
 * speed, which only raises the closing speed); `HORIZON` s on, the first moment the
 * guarded car and the other overlap, each wearing the contact zone, is the contact. The soonest contact is steered clear of
 * (by its off-centre share, or in full while there is time to move sideways out of the zone: `STEER_ACC`) and every contact
 * ahead that steering cannot clear is braked for, at the deceleration that takes the closing speed off, down to a `TAP`,
 * in the time left (`brake`, m/s²). A pair already touching and moving apart is left to the physics. No allocation.
 * `brake`, `lead` and `turn` come in the `tune` buffer (`GUARD_*_IDX`). A trailing racer's will to win (`GUARD_RISK_IDX`) contests a crossing racer it reaches
 * the crossing with (`contests`): that car is neither braked nor steered for. Every car on its own way (the one it follows above all) is guarded as before. `steer`: the wheel the driver asked for, which the arc is
 * worked out on; `out.steer` is where its hands have the wheel now (`InputFade` lags the ask), and an arc on it reached a car
 * the driver was steering into 0.05 s late.
 *
 * Cost: the guarded car's own arc is worked out once, and only when some other car is near enough to reach it: a pair
 * whose centres are further apart than the zone plus what the two cars can close in `HORIZON` s (their speeds added) cannot touch.
 * What a pair needs of the other car (its direction and shed distances) is cached per car id, keyed on its vx, vz, yaw and `lead`, so the guarded calls of a step after the first reuse it.
 */
export function guardContact(self: AiCar, cars: readonly AiCar[], count: number, spare: Uint8Array, tune: Float64Array, out: DriveInput, steer = out.steer): void {
  const brake = tune[GUARD_BRAKE_IDX]!;
  const lead = tune[GUARD_LEAD_IDX]!;
  const turn = tune[GUARD_TURN_IDX]!;
  const risk = tune[GUARD_RISK_IDX]!;
  const rivals = tune[GUARD_RIVALS_IDX]!;
  const late = tune[GUARD_CONTEST_IDX]!;
  const nose = self.yaw;
  const sx = self.vx;
  const sz = self.vz;
  const speed = hypot2(sx, sz);
  // At a crawl under a touch, its own motion arms no crash.
  if (speed <= TAP) {
    tune[GUARD_PUSH_IDX] = 0;
    tune[GUARD_NEED_IDX] = 0;
    tune[GUARD_STEER_NEED_IDX] = 0;
    return;
  }
  const heading = detAtan2(sx, sz);
  // The wheel's yaw rate as the drive turns the car: held to `GRIP_YAW_CAP` grip / speed by its tyres (no cap with no grip given).
  const grip = tune[GUARD_GRIP_IDX]!;
  const cap = grip > 0 ? (GRIP_YAW_CAP * grip) / speed : Infinity;
  const omega = clamp(steer * turn, -cap, cap);
  const straight = Math.abs(omega) < STRAIGHT;
  const last = TIMES[STEPS - 1]!;
  let arc = false;
  let soonest = HORIZON;
  let lateral = 0;
  let offset = 0;
  let steerable = false;
  // The hardest braking any car ahead calls for, as a share of `brake`: the deceleration that takes its closing speed off in the time left.
  let need = 0;
  let braking = false;
  /** Lock side (-1 right, 1 left) of a handbrake flick away from a live car it drives round and cannot steer clear of; 0 none. */
  let flick = 0;
  for (let k = 0; k < cars.length; k++) {
    const o = cars[k]!;
    if (GUARD_DEBUG.on && (self.id === GUARD_DEBUG.a || self.id === GUARD_DEBUG.b) && (o.id === GUARD_DEBUG.a || o.id === GUARD_DEBUG.b) && o.id !== self.id) console.log(`   S self ${self.id} o ${o.id} spared ${spare[o.id]} dist ${hypot2(o.x - self.x, o.z - self.z).toFixed(1)} gapOK ${hypot2(o.x - self.x, o.z - self.z) - (speed + hypot2(o.vx, o.vz)) * last < LON}`);
    if (o.id === self.id || spare[o.id] === 1) continue;
    // Past `count` are the police: a moving live one is the racer's to be rammed by; a dead or stopped one, like a dead car, is a wreck to steer round at speed, never a reason to brake (`soft`). So is a stopped or crawling racer (under `CRAWL`): it is driven round on the gas, never queued behind (owner: route round anything that holds you back and slam the gas).
    const ospeed = hypot2(o.vx, o.vz);
    const soft = !o.alive || k >= count || (k < rivals && ospeed < CRAWL);
    if (k >= count && o.alive && ospeed > DERBY_RULES.hitSpeed) continue;
    // Out of reach: the two centres are further apart than the zone and the most they can close in `HORIZON` s.
    const gap = hypot2(o.x - self.x, o.z - self.z) - (speed + ospeed) * last;
    if (gap >= LON) continue;
    if (!arc) {
      arc = true;
      // Each step's heading and nose are the start's turned by `turned`: one sine and cosine of the turn per step, rotated in by the
      // angle-sum identities, instead of a sine and cosine for every sum.
      const ch = detCos(heading);
      const sh = detSin(heading);
      const cosNose = detCos(nose);
      const sinNose = detSin(nose);
      for (let i = 0; i < STEPS; i++) {
        const t = TIMES[i]!;
        const turned = omega * t;
        const ct = detCos(turned);
        const st = detSin(turned);
        const sinH = sh * ct + ch * st;
        const cosH = ch * ct - sh * st;
        DX[i] = straight ? sx * t : (speed / omega) * (ch - cosH);
        DZ[i] = straight ? sz * t : (speed / omega) * (sinH - sh);
        GX[i] = sinNose * ct + cosNose * st;
        GZ[i] = cosNose * ct - sinNose * st;
        VX[i] = straight ? sx : speed * sinH;
        VZ[i] = straight ? sz : speed * cosH;
      }
    }
    // `prev`: the zone metric at the last step (2 = outside before the first); `tc` < 0 until a contact is found.
    let prev = 2;
    let tc = -1;
    let cn = 0;
    let cl = 0;
    let cw = 0;
    let ca = LAT;
    let n0 = 0;
    let l0 = 0;
    let reach = 0;
    if (k < rivals && contests(self, o, risk, late)) continue;
    const crossRival = !soft && k < rivals && ospeed >= CONTEST_PACE && Math.abs(sx * o.vz - sz * o.vx) >= CROSS_STEER_SIN * speed * ospeed;
    const slot = otherSlot(o, ospeed, GV >= 1 && crossRival ? 0 : lead);
    const ox = OTHER_DIR_X[slot]!;
    const oz = OTHER_DIR_Z[slot]!;
    const shedBase = slot * STEPS;
    for (let i = 0; i < STEPS; i++) {
      const t = TIMES[i]!;
      const shed = OTHER_SHED[shedBase + i]!;
      const rx = o.x + ox * shed - self.x - DX[i]!;
      const rz = o.z + oz * shed - self.z - DZ[i]!;
      const pn = rx * GX[i]! + rz * GZ[i]!;
      const pl = rx * GZ[i]! - rz * GX[i]!;
      // The zone is a car-shaped ellipse around either car: crossing traffic is long across the guarded car's path. A stopped car lies at any angle (a wreck in the road), and one turned across the guarded car's way reaches further past its axis than one beside it (`reachAcross`).
      const qn = -(rx * ox + rz * oz);
      const ql = -(rx * oz - rz * ox);
      const across = ospeed > 0.1 ? LAT : reachAcross(Math.abs(GX[i]! * oz - GZ[i]! * ox), Math.abs(GX[i]! * ox + GZ[i]! * oz));
      const ahead = ospeed > 0.1 ? 0 : HALF_LONG * Math.abs(GX[i]! * ox + GZ[i]! * oz) + HALF_WIDE * Math.abs(GX[i]! * oz - GZ[i]! * ox);
      const m = Math.min((pl / across) ** 2 + (pn / LON) ** 2, (ql / across) ** 2 + (qn / LON) ** 2);
      if (i === 0) {
        n0 = pn;
        l0 = pl;
      }
      if (prev < 1) {
        // Inside at t = 0: a contact now if it is still closing a step on, else the physics' business.
        if (m < prev) {
          tc = 0;
          cn = n0;
          cl = l0;
          cw = hypot2(ox * ospeed - VX[0]!, oz * ospeed - VZ[0]!);
          ca = across;
          reach = ahead;
        }
        break;
      }
      if (i > 0 && m < 1) {
        // The closing speed at the contact: the other's speed then, against the guarded car's.
        const ov = Math.max(0, ospeed - lead * t);
        tc = t;
        cn = pn;
        cl = pl;
        cw = hypot2(ox * ov - VX[i]!, oz * ov - VZ[i]!);
        ca = across;
        reach = ahead;
        break;
      }
      // Moving apart from outside the zone: nothing further out is a contact.
      if (i > 0 && m > prev) break;
      prev = m;
    }
    if (tc < 0) continue;
    // The sideways room the car can make by then: a contact it can steer clear of is not braked for. Only a car ahead is braked for (`ahead`: a stopped car's near end counts, it lies across the way).
    const room = 0.5 * STEER_ACC * tc * tc;
    const crossing = GV >= 2 && crossRival;
    if (GUARD_DEBUG.on && (self.id === GUARD_DEBUG.a || self.id === GUARD_DEBUG.b)) console.log(`   G self ${self.id} o ${o.id} tc ${tc.toFixed(2)} cn ${cn.toFixed(1)} cl ${cl.toFixed(2)} cw ${cw.toFixed(1)} ca ${ca.toFixed(1)} reach ${reach.toFixed(1)} room ${room.toFixed(2)} soft ${soft} crossRival ${crossRival} speed ${speed.toFixed(1)} ospeed ${ospeed.toFixed(1)}`);
    const clear = room >= ca - Math.abs(cl) && !crossing;
    // A car it drives round (a wreck, a stopped police car, a stopped racer) is never braked for (owner: never more than half a second off the gas). A live one it cannot steer clear of within `LAST_INSTANT` s
    // gets a handbrake flick with lock away from it instead, the gas kept on (owner: handbrake turns to cut round, or to swing the tail in and spare the engine).
    if (!soft && cn + reach > 0 && !clear) need = Math.max(need, Math.max(0, cw - TAP) / (2 * Math.max(tc, 0.05) * brake));
    else if (soft && o.alive && tc < LAST_INSTANT && cn + reach > 0 && !clear) flick = cl >= 0 ? -1 : 1;
    if (!soft && tc <= 0) braking = true;
    if (tc < soonest) {
      soonest = tc;
      lateral = cl;
      offset = clamp(Math.abs(cl) / ca, 0, 1);
      steerable = clear;
    }
  }
  if (soonest >= HORIZON) {
    releasePush(tune, out);
    return;
  }
  need = holdNeed(tune, clamp(need, 0, 1));
  const steerNeed = riseNeed(tune, need);
  // Braking hard is straight-line work (a steered, locked car sheds speed slowly), so the steer-away gives way to it, and a
  // steer toward the car (against `away`) is straightened out as the braking gets harder.
  const u = STEER_CAP * clamp(2 * (1 - soonest / HORIZON), 0, 1) * (steerable ? 1 : offset) * (1 - need);
  const held = tune[GUARD_DT_IDX]! > 0 ? tune[GUARD_PUSH_IDX]! : 0;
  // A braking guard takes the side away from the contact: a held side would steer toward a car crossing the centre line.
  const away = held !== 0 && Math.abs(lateral) < (need === 0 ? SIDE_BAND : DEAD_AHEAD) ? Math.sign(held) : lateral >= 0 ? -1 : 1;
  const toward = out.steer * away < 0;
  const target = away * u;
  const push = tune[GUARD_DT_IDX]! > 0 ? holdPush(tune, target) : target;
  tune[GUARD_PUSH_IDX] = push;
  out.steer = clamp((toward ? out.steer * (1 - steerNeed) : out.steer) * (1 - Math.abs(push)) + push, -1, 1);
  brakeFor(out, need, braking);
  if (flick !== 0 && need === 0) {
    out.ebrake = true;
    out.steer = flick;
  }
}

/**
 * Whether a racer at will to win `risk` goes for the crossing with rival `o` crossing its way, instead of giving way: both racing (`CONTEST_PACE`, the rival
 * nose first), `risk` above 0 (never the leader), and it reaches the point where their headings meet no later than `late` s after `o` does (it thinks it can make it).
 */
export function contests(self: AiCar, o: AiCar, risk: number, late: number): boolean {
  const speed = hypot2(self.vx, self.vz);
  const ospeed = hypot2(o.vx, o.vz);
  if (risk <= 0 || !o.alive || o.crashed || speed < CONTEST_PACE || ospeed < CONTEST_PACE || o.vx * detSin(o.yaw) + o.vz * detCos(o.yaw) <= 0) return false;
  const fx = self.vx / speed;
  const fz = self.vz / speed;
  const ox = o.vx / ospeed;
  const oz = o.vz / ospeed;
  const sin = fx * oz - fz * ox;
  if (Math.abs(sin) < CONTEST_SIN) return false;
  const dx = o.x - self.x;
  const dz = o.z - self.z;
  const mine = (dx * oz - dz * ox) / sin;
  const its = (dx * fz - dz * fx) / sin;
  return mine >= 0 && its >= 0 && mine / speed <= its / ospeed + late;
}

/** The steer push held from the calls before, faded by this call's step; a one-off call (step 0) holds nothing, or a wreck would steer on its last contact's push for good. */
function heldPush(tune: Float64Array): number {
  const dt = tune[GUARD_DT_IDX]!;
  return dt > 0 ? tune[GUARD_PUSH_IDX]! * Math.exp(-dt / PUSH_RELEASE_S) : 0;
}

/** The push this call steers with: it moves toward `target` at `PUSH_RATE`, a smaller one on the same side is only reached as the held push fades, so the wheel never jumps by the look-ahead's grid. */
function holdPush(tune: Float64Array, target: number): number {
  const held = heldPush(tune);
  if (held * target >= 0 && Math.abs(target) <= Math.abs(held)) return held;
  const step = PUSH_RATE * tune[GUARD_DT_IDX]!;
  return Math.abs(target - held) <= step ? target : held + Math.sign(target - held) * step;
}

/** No contact ahead: what is left of the held push still steers, and fades. */
function releasePush(tune: Float64Array, out: DriveInput): void {
  const held = heldPush(tune);
  const push = Math.abs(held) < PUSH_FLOOR ? 0 : held;
  tune[GUARD_PUSH_IDX] = push;
  if (push !== 0) out.steer = clamp(out.steer * (1 - Math.abs(push)) + push, -1, 1);
  const need = holdNeed(tune, 0);
  tune[GUARD_STEER_NEED_IDX] = 0;
  brakeFor(out, need, false);
}

/** Throttle off and brake on for a braking demand `need`; a real stop (over half) or any demand `now` takes the brake and the gas off, a braking car gives up its boost. */
function brakeFor(out: DriveInput, need: number, now: boolean): void {
  if (need <= 0) return;
  out.throttle *= 1 - need;
  if (need > 0.5 || now) {
    out.brake = Math.max(out.brake, need);
    out.throttle = 0;
  }
  if (need > 0.1) out.boost = false;
}

/** The demand this call acts on: `need` at once if above the held one, else the held one faded; with no step to fade by, `need` itself. */
function holdNeed(tune: Float64Array, need: number): number {
  const dt = tune[GUARD_DT_IDX]!;
  const held = dt > 0 ? tune[GUARD_NEED_IDX]! * Math.exp(-dt / NEED_RELEASE_S) : 0;
  const next = Math.max(need, held < PUSH_FLOOR ? 0 : held);
  tune[GUARD_NEED_IDX] = next;
  return next;
}

/** The share of the demand the steer is straightened by: falls at once, rises at `NEED_STEER_RATE` a second. */
function riseNeed(tune: Float64Array, need: number): number {
  const dt = tune[GUARD_DT_IDX]!;
  const held = tune[GUARD_STEER_NEED_IDX]!;
  const next = dt > 0 && need > held ? Math.min(need, held + NEED_STEER_RATE * dt) : need;
  tune[GUARD_STEER_NEED_IDX] = next;
  return next;
}
