import { atan2At, detAtan2, detCos, detSin, hypot2, sinCosAt } from "../../kernel/physics-core.js";
import { HELD } from "../../world/openworld/held-items.ts";
import { ACTIVITY, ACTIVITY_OPEN_ENDED, ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { WALK_AGE } from "./civilian-ages.ts";
import { dayOf } from "./civilian-clock.ts";
import { tellsHers } from "./civilian-roles.ts";
import {
  ALARM_DELAY_STEPS_PER_SECOND,
  CENTIMETRES_PER_METRE,
  COMES_OVER_MOST,
  DECISION_HZ,
  DOOR_SPREAD,
  FIGHT_BACK_TICKS,
  FIGHT_PLAYER,
  FIGHT_TICKS,
  FLAG,
  KNOCKOUT_BLOW_SPAN,
  KNOCKOUT_MIN_BLOWS,
  KNOCKOUT_SHARE,
  LATERAL_MAX,
  NEVER_TICK,
  NO_BEARING,
  CAR_OUT_TICKS,
  NO_INDEX,
  NO_PLACE,
  NO_SEAT,
  PLAYER_STRIKE_REACH,
  PURPOSE,
  RECOIL_CALM_SHARE,
  RECOIL_STEP_METRES,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SITTER_CHAT_REACH,
  SPECIES,
  STOOP_DOOR_SPREAD,
  STREAM,
} from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { WALKER_BEARING_STEPS } from "./civilian-crowd-constants.ts";
import { comesOverSeconds, hasLeftStreet, legPoseAtClock } from "./civilian-leg.ts";
import { MEAL, readMeal } from "./civilian-meal.ts";
import { noteNeuroticism } from "./civilian-traits.ts";
import { ageOf, isOffStreet, type CityState } from "./civilian-state.ts";
import { FURNISHING, STOOP_SEAT_OUT, STOOP_SEAT_SPREAD } from "../../world/openworld/interior-kinds.ts";
import { hasStoop } from "../../world/openworld/openworld-facade-solids.ts";
import { COOK_SPOT, isByTheSpeaker } from "../../world/openworld/party-street.ts";
import { PARTY_FOOD_TICKS, SERVED_AFTER } from "./civilian-meal.ts";
import { MOURNER_WAY, mournerWay, mournerWays } from "../../world/openworld/graveyard.ts";
import { KERB_SEAT, kerbSeatOf } from "../../world/openworld/kerb-seat.ts";
import { BED_STRIDE, ROOF_SPOT_STRIDE, SEAT_STRIDE, STAIR_ENDS, TABLE, TABLE_STRIDE } from "../../world/openworld/walk-graph.ts";
import { isOutOfCar, readOutOfCar } from "./out-of-car.ts";
import { isAsleep } from "./society-awake.ts";
import { readRoomAct, readStreetAct, readWalkingAct } from "./society-act-reader.ts";
import { buyLaneSpot, isStaffIn, StandSpot, standSpotAt } from "./society-seats.ts";
import { AISLE_WALK, aimWalk, leftSpotAt, planRoom, ROOM, ROOM_END, WALK, walkOutTicks, walkRoom } from "./society-aisle.ts";
import { goesForIceCream, readLine } from "./ice-cream-line.ts";
import { goesByBus, readAway, readBusStop } from "./society-bus.ts";
import { getOutTick, satTick } from "./society-cars.ts";
import { NO_BALL } from "./society-catch.ts";
import { readCell } from "./society-cells.ts";
import { isDecksSpot } from "./society-decks.ts";
import { golfs, swingAt } from "./society-golf.ts";
import { readFidget } from "./society-idle.ts";
import { getsUp, readOpenAir } from "./society-open-air.ts";
import { paceOnCall, phoneOf } from "./society-phone.ts";
import { comesFromEasel, isAtEasel } from "./society-easel.ts";
import { LEFT_EASEL, LEFT_ROOF, readRoofStay, ROOF_STAY, ROOF_WALK_TICKS } from "./society-roof.ts";
import { readSofa, SOFA } from "./society-tv.ts";
import { VENUE, hasDoor, hasRoomFor, isOutdoorPurpose } from "./society-venues.ts";

/** What one resident is doing at a crowd time, for the crowd to copy into the drawn poses: `placed` says the brain gives their position (seated, at a counter, standing at a door, fighting) and `x`, `z`, `yaw` hold it; else they are on a leg (or inside) and the leg's pose applies. */
export class ActivityReading {
  /** The crowd second it is read at, for `readActivityAtClock` and every reader under it: handed down as an argument it was boxed, one object for each of them for every civilian every frame. */
  clock = 0;
  code: number = ACTIVITY.none;
  sinceSeconds = 0;
  leftSeconds = ACTIVITY_OPEN_ENDED;
  partner = -1;
  surfaceY = 0;
  /** How high (m) a placed body's feet are over the ground: she is up on a bench. */
  feetY = 0;
  /** How far (0..1) a placed body is up on the bonnet of the car nearest her, where one stands. */
  onCar = 0;
  /** A placed body walking (inside a room): how fast (m/s) and how far she has walked (m), for her stride. 0 when she stands. */
  speed = 0;
  walked = 0;
  placed = false;
  /** A placed body that must not give way (seated, at a counter, fighting): not one standing at a door or flinching, which the crowd keeps a body's width from the next. */
  fixed = false;
  /** A placed body on her feet: the walk-graph nodes she is between (both a door's when she is out at it), `NO_INDEX` for neither. Where they are a stoop's spur, her feet follow its treads. */
  fromNode = NO_INDEX;
  toNode = NO_INDEX;
  x = 0;
  z = 0;
  yaw = 0;
  /** The ball she plays catch with: 0 in her hand, up to 1 on its way from it to her partner's, `NO_BALL` when it is not hers to show. */
  ball = NO_BALL;
  /** World y of the floor under her bed or her chair: `abed` only. */
  floorY = 0;
  /** In her own home, whose floor is at `floorY`, asleep in bed, at table or before the TV: not one asleep out on a bench. */
  abed = false;
  /** There, but nobody sees her: a baby in the pram, or in a room with the grown-up who brought it. */
  hidden = false;
}

/** A fight is a cycle of four slots this long (s): the one who started swings and blocks, the other is hit and swings back. */
const FIGHT_SLOT_SECONDS = 0.6;
const FIGHT_SLOTS = 4;
const STARTER_SLOTS = [ACTIVITY.swing, ACTIVITY.block, ACTIVITY.swing, ACTIVITY.block] as const;
const OTHER_SLOTS = [ACTIVITY.hit, ACTIVITY.swing, ACTIVITY.hit, ACTIVITY.swing] as const;
const FULL_TURN = 2 * Math.PI;
/** A swing lands half way through its clip. */
const SWING_LAND_SECONDS = FIGHT_SLOT_SECONDS / 2;

/** Where a civilian's landed swing pushes the player: along (dirX, dirZ), from the fighter to him. */
export class WalkerStrike {
  dirX = 0;
  dirZ = 1;
}

/** A fight's bearing (`WALKER_BEARING_STEPS` of a turn, 0 = +z toward +x) as a yaw in (-pi, pi]; none faces +z. */
function bearingYaw(bearing: number): number {
  if (bearing === NO_BEARING) return 0;
  return ((bearing > WALKER_BEARING_STEPS / 2 ? bearing - WALKER_BEARING_STEPS : bearing) / WALKER_BEARING_STEPS) * FULL_TURN;
}

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/**
 * What the readers below share while one resident is read: the crowd second asked and its tick, seconds since the resident arrived and seconds of the stay left, and (for a flinch) seconds into it. Held here and not handed
 * down as arguments: a double passed to or returned from a call V8 does not inline is boxed, one object each, for every civilian every frame.
 */
class ReadScratch {
  clock = 0;
  tick = 0;
  age = 0;
  rest = 0;
  flinch = 0;
}

const scratch = new ReadScratch();
/** Where `standAt` and the buying lane put someone, before it is copied into the reading. */
const standing = new StandSpot();

/**
 * Per place: the sine and cosine of its yaw, the yaw facing the street from its door, which way along (sine, cosine) its front runs on from the door (1 or -1), and the yaw that looks back along it to the door, as those at doors
 * are placed, worked out once a map: a trig call's result is boxed, and those at doors are read every frame.
 */
const DOOR_FACINGS = new WeakMap<object, Float64Array>();
const FACING = 5;

function buildDoorFacings(state: CityState): Float64Array {
  const { places } = state.map;
  const table = new Float64Array(places.length * FACING);
  for (let place = 0; place < places.length; place++) {
    const { yaw, x, z, doorX, doorZ } = places[place]!;
    const sine = detSin(yaw);
    const cosine = detCos(yaw);
    const side = (x - doorX) * sine + (z - doorZ) * cosine > 0 ? 1 : -1;
    table.set([sine, cosine, detAtan2(cosine, -sine), side, detAtan2(-side * sine, -side * cosine)], place * FACING);
  }
  DOOR_FACINGS.set(state.map, table);
  return table;
}

/** Standing at a place's door on the street side, spread along the frontage by the resident's own lateral offset, facing the street. */
function standAtDoor(state: CityState, resident: number, place: number, out: ActivityReading): void {
  const entry = state.map.places[place]!;
  const facing = DOOR_FACINGS.get(state.map) ?? buildDoorFacings(state);
  const lateral = (state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral]! / LATERAL_MAX) * (hasStoop(entry) ? STOOP_DOOR_SPREAD : DOOR_SPREAD);
  out.placed = true;
  out.x = entry.doorX + facing[place * FACING]! * lateral;
  out.z = entry.doorZ + facing[place * FACING + 1]! * lateral;
  out.yaw = facing[place * FACING + 2]!;
  outAtDoor(entry.doorNode, out);
}

/** Which way somebody by a door looks: at the street, along the front to the door, or at the door. */
const LOOKS = { street: 0, along: 1, door: 2 } as const;

/** A spot of its own by a door: so far (m) along the front and out from it, up to `spread` m farther along by her own number; what she does there, and how high (m) she sits or lies. */
type DoorStay = { readonly along: number; readonly spread: number; readonly out: number; readonly looks: number; readonly code: number; readonly top: number };

/** How far (m) along a front from its door somebody with no home lies or sits: the signs `bedroll` and `crate` are drawn there. */
const PITCH_ALONG = 1.5;
const PITCH_OUT = 0.45;
/** The top (m) of the crate somebody sits on. */
const CRATE_TOP = 0.42;

const DOOR_STAYS: Readonly<Record<number, DoorStay | undefined>> = {
  [PURPOSE.clubQueue]: { along: 1.2, spread: 3, out: 0.6, looks: LOOKS.along, code: ACTIVITY.idle, top: 0 },
  [PURPOSE.knock]: { along: 0, spread: 0, out: 0.6, looks: LOOKS.door, code: ACTIVITY.idle, top: 0 },
  [PURPOSE.keepDoor]: { along: 0.75, spread: 0, out: 0.35, looks: LOOKS.street, code: ACTIVITY.idle, top: 0 },
  [PURPOSE.sleepRough]: { along: PITCH_ALONG, spread: 0, out: PITCH_OUT, looks: LOOKS.along, code: ACTIVITY.asleep, top: 0.12 },
  [PURPOSE.askChange]: { along: PITCH_ALONG, spread: 0, out: PITCH_OUT, looks: LOOKS.street, code: ACTIVITY.sit, top: CRATE_TOP },
  [PURPOSE.leftovers]: { along: 0.9, spread: 1.2, out: 0.7, looks: LOOKS.door, code: ACTIVITY.idle, top: 0 },
};

/** Whoever is at a door for less than this (s) is only passing: she does not settle there. */
const PASSING_SECONDS = 2;

function readDoorStay(state: CityState, resident: number, place: number, stay: DoorStay, out: ActivityReading): void {
  if (scratch.age + scratch.rest < PASSING_SECONDS) return;
  const entry = state.map.places[place]!;
  const row = place * FACING;
  const facing = DOOR_FACINGS.get(state.map) ?? buildDoorFacings(state);
  const own = (state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral]! / LATERAL_MAX + 1) / 2;
  const along = facing[row + 3]! * (stay.along + stay.spread * own);
  const street = facing[row + 2]!;
  out.placed = true;
  out.fixed = stay.spread === 0;
  out.x = entry.doorX + facing[row]! * along + facing[row + 1]! * stay.out;
  out.z = entry.doorZ + facing[row + 1]! * along - facing[row]! * stay.out;
  out.yaw = stay.looks === LOOKS.street ? street : stay.looks === LOOKS.along ? facing[row + 4]! : street > 0 ? street - Math.PI : street + Math.PI;
  out.surfaceY = stay.top;
  outAtDoor(entry.doorNode, out);
  out.code = stay.code;
  out.sinceSeconds = scratch.age;
  out.leftSeconds = scratch.rest;
  if (intAt(state, resident, RESIDENT_INT.pathCount) > 0) walkOver(state, resident, place, out);
}

/** The way (x, z) somebody goes in, its angle out (`atan2At`). */
const heads = new Float64Array(2);

/** Her walk ended at the door of `place`, and `out` has her on her own spot by it: until she has walked over there at her own pace she is on the way. */
function walkOver(state: CityState, resident: number, place: number, out: ActivityReading): void {
  const { doorX, doorZ } = state.map.places[place]!;
  const wayX = out.x - doorX;
  const wayZ = out.z - doorZ;
  const metres = Math.sqrt(wayX * wayX + wayZ * wayZ);
  const speed = state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  const walked = scratch.age * speed;
  if (walked >= metres) return;
  out.x = doorX + (walked / metres) * wayX;
  out.z = doorZ + (walked / metres) * wayZ;
  heads[0] = wayX;
  heads[1] = wayZ;
  atan2At(heads, 0);
  out.yaw = heads[0]!;
  out.code = ACTIVITY.none;
  out.speed = speed;
  out.walked = walked;
  out.surfaceY = 0;
  out.fixed = false;
}

function outAtDoor(doorNode: number, out: ActivityReading): void {
  out.fromNode = doorNode;
  out.toNode = doorNode;
}

/** The person they talk with if they are still out at a door in chatting distance at `scratch.tick`, else -1. */
function companionIsHere(state: CityState, resident: number): number {
  const companion = intAt(state, resident, RESIDENT_INT.companion);
  if (companion < 0 || intAt(state, companion, RESIDENT_INT.alive) === 0 || !isOutdoorPurpose(intAt(state, companion, RESIDENT_INT.legPurpose)) || isOffStreet(state, companion, scratch.tick)) return -1;
  if (intAt(state, companion, RESIDENT_INT.arriveTick) > scratch.tick || scratch.tick >= intAt(state, companion, RESIDENT_INT.nextDecisionTick)) return -1;
  const { placeX, placeZ } = state.index;
  const here = intAt(state, resident, RESIDENT_INT.place);
  const there = intAt(state, companion, RESIDENT_INT.place);
  return hypot2(placeX[here]! - placeX[there]!, placeZ[here]! - placeZ[there]!) <= SITTER_CHAT_REACH ? companion : -1;
}

/** The tick `resident`'s fight is over: the end of her stay at the door, or of what holds her walk. */
export function fightEndTick(state: CityState, resident: number): number {
  return intAt(state, resident, intAt(state, resident, RESIDENT_INT.pathCount) > 0 ? RESIDENT_INT.asideTick : RESIDENT_INT.nextDecisionTick);
}

/** Whether `resident`, in a fight with `partner`, is the one who swings: who started it (the lower id of a pair), who takes on the player or a driver, or who joined in, since the one they went for fights somebody else. */
function isStriker(state: CityState, resident: number, partner: number): boolean {
  return partner < 0 || resident < partner || intAt(state, partner, RESIDENT_INT.fightPartner) !== resident;
}

/** A fight's clips from its first blow on, `FIGHT_TICKS` before its end; until then she comes back for it along her walk, or waits at her door for the one who does. */
function readFight(state: CityState, resident: number, out: ActivityReading): void {
  const partner = intAt(state, resident, RESIDENT_INT.fightPartner);
  // The other one knocked out or arrested is gone at once, her row's fight a few seconds later.
  const fighting = intAt(state, resident, RESIDENT_INT.fightTick) !== NEVER_TICK && scratch.tick < intAt(state, resident, RESIDENT_INT.fightPartedTick) && !(partner >= 0 && isOffStreet(state, partner, scratch.tick));
  const starter = isStriker(state, resident, partner);
  const since = scratch.clock - (fightEndTick(state, resident) - FIGHT_TICKS) / DECISION_HZ;
  const slot = Math.floor(since / FIGHT_SLOT_SECONDS) % FIGHT_SLOTS;
  const inSlot = since % FIGHT_SLOT_SECONDS;
  out.placed = true;
  out.fixed = true;
  out.x = intAt(state, resident, RESIDENT_INT.fightX) / CENTIMETRES_PER_METRE;
  out.z = intAt(state, resident, RESIDENT_INT.fightZ) / CENTIMETRES_PER_METRE;
  out.yaw = bearingYaw(intAt(state, resident, RESIDENT_INT.fightBearing));
  out.partner = partner >= 0 ? partner : -1;
  if (intAt(state, resident, RESIDENT_INT.pathCount) === 0) outAtDoor(state.map.places[intAt(state, resident, RESIDENT_INT.place)]!.doorNode, out);
  else {
    const { pose } = state;
    pose.clock = out.clock;
    legPoseAtClock(state, resident, pose);
    out.fromNode = pose.from;
    out.toNode = pose.to;
    if (since < 0) {
      out.x = pose.x;
      out.z = pose.z;
      const asideX = intAt(state, resident, RESIDENT_INT.asideX);
      const asideZ = intAt(state, resident, RESIDENT_INT.asideZ);
      if (pose.speed < 0) out.yaw = pose.yaw;
      out.speed = pose.speed < 0 ? -pose.speed : (Math.sqrt(asideX * asideX + asideZ * asideZ) / CENTIMETRES_PER_METRE) * (DECISION_HZ / FIGHT_BACK_TICKS);
      out.walked = out.speed * (since + FIGHT_BACK_TICKS / DECISION_HZ);
      out.fixed = false;
      return;
    }
  }
  if (!fighting || since < 0) {
    out.code = ACTIVITY.idle;
    out.sinceSeconds = since + FIGHT_BACK_TICKS / DECISION_HZ;
    out.leftSeconds = ACTIVITY_OPEN_ENDED;
  } else {
    out.code = (starter ? STARTER_SLOTS : OTHER_SLOTS)[slot]!;
    out.sinceSeconds = inSlot;
    out.leftSeconds = FIGHT_SLOT_SECONDS - inSlot;
  }
}

/** Sitting down, sitting, standing up at the seat `seat` of `place`: the clip by how far into the stay (`scratch.age`) and how much of it is left (`scratch.rest`). */
function readSitting(state: CityState, place: number, seat: number, out: ActivityReading, sitting: number): void {
  readSeatAt(state.map.places[place]!.seats!, seat * SEAT_STRIDE, out, sitting);
}

/** The seat whose row (x, z, yaw, top) starts at `at` in `seats`. */
function readSeatAt(seats: Float32Array, at: number, out: ActivityReading, sitting: number): void {
  out.placed = true;
  out.fixed = true;
  out.x = seats[at]!;
  out.z = seats[at + 1]!;
  out.yaw = seats[at + 2]!;
  out.surfaceY = seats[at + 3]!;
  if (scratch.age < ACTIVITY_SECONDS.sitDown) {
    out.code = ACTIVITY.sitDown;
    out.sinceSeconds = scratch.age;
    out.leftSeconds = ACTIVITY_SECONDS.sitDown - scratch.age;
  } else if (scratch.rest < ACTIVITY_SECONDS.standUp) {
    out.code = ACTIVITY.standUp;
    out.sinceSeconds = ACTIVITY_SECONDS.standUp - scratch.rest;
    out.leftSeconds = scratch.rest;
  } else {
    out.code = sitting;
    out.sinceSeconds = scratch.age - ACTIVITY_SECONDS.sitDown;
    out.leftSeconds = scratch.rest;
  }
}

/** A stoop sitter crosses the landing to a spot this far (m) out from the door, on her seat's own line, then goes straight down the steps to it: sliding across them would put a foot in a riser. */
const STOOP_LANDING_OUT = 0.25;
/** Her pace (m/s) between the door and the seat, and how far (m) into her stride she sets off: every stoop is the same, so with these her feet pass the nosings on the way down and do not come down in one. */
const STOOP_PACE = 1.2;
const STOOP_STRIDE_START = 0.5;
const LANDING_METRES = Math.sqrt(STOOP_SEAT_SPREAD * STOOP_SEAT_SPREAD + STOOP_LANDING_OUT * STOOP_LANDING_OUT);
const STEPS_METRES = STOOP_SEAT_OUT - STOOP_LANDING_OUT;
const STOOP_WALK_METRES = LANDING_METRES + STEPS_METRES;
const STOOP_WALK_SECONDS = STOOP_WALK_METRES / STOOP_PACE;
/** How far (rad) crossing the landing turns her off facing the street. */
const LANDING_TURN = Math.PI / 2 - detAtan2(STOOP_LANDING_OUT, STOOP_SEAT_SPREAD);
/** A stay shorter than this (s) has no time for the walks: she is at her seat throughout. */
const STOOP_WALKS_FIT_SECONDS = 2 * STOOP_WALK_SECONDS + ACTIVITY_SECONDS.sitDown + ACTIVITY_SECONDS.standUp;

/** A stay on stoop seat `seat` of `place`: she walks from the door to it, sits, and at the stay's end gets up and walks back to the door, where her next leg starts. */
function readStoopSitting(state: CityState, place: number, seat: number, out: ActivityReading): void {
  if (scratch.age + scratch.rest >= STOOP_WALKS_FIT_SECONDS) {
    if (scratch.age < STOOP_WALK_SECONDS) {
      walkStoop(state, place, seat, false, out);
      return;
    }
    if (scratch.rest < STOOP_WALK_SECONDS) {
      walkStoop(state, place, seat, true, out);
      return;
    }
    scratch.age -= STOOP_WALK_SECONDS;
    scratch.rest -= STOOP_WALK_SECONDS;
  }
  readSitting(state, place, seat, out, ACTIVITY.sitSteps);
}

/** A stay on his own chair at the kerb before the door of `place` (`kerbSeatOf`): he walks from the door to it, sits, and at the stay's end walks back; one too short for that he stands at the door. */
function readKerbSeat(state: CityState, resident: number, place: number, out: ActivityReading): void {
  const seat = kerbSeatOf(state.map, place);
  const metres = seat[KERB_SEAT.metres]!;
  const walk = metres / STOOP_PACE;
  if (scratch.age + scratch.rest < 2 * walk + ACTIVITY_SECONDS.sitDown + ACTIVITY_SECONDS.standUp) {
    standAtDoor(state, resident, place, out);
    out.code = ACTIVITY.idle;
    out.sinceSeconds = scratch.age;
    out.leftSeconds = scratch.rest;
    return;
  }
  const back = scratch.rest < walk;
  if (scratch.age >= walk && !back) {
    scratch.age -= walk;
    scratch.rest -= walk;
    readSeatAt(seat, 0, out, ACTIVITY.sit);
    return;
  }
  const { doorX, doorZ, doorNode } = state.map.places[place]!;
  const fromDoor = (back ? scratch.rest : scratch.age) * STOOP_PACE;
  const turnAt = seat[KERB_SEAT.turnAt]!;
  const isPastTurn = fromDoor >= turnAt;
  const fromX = isPastTurn ? seat[KERB_SEAT.turnX]! : doorX;
  const fromZ = isPastTurn ? seat[KERB_SEAT.turnZ]! : doorZ;
  const toX = seat[isPastTurn ? KERB_SEAT.x : KERB_SEAT.turnX]!;
  const toZ = seat[isPastTurn ? KERB_SEAT.z : KERB_SEAT.turnZ]!;
  const share = isPastTurn ? (fromDoor - turnAt) / (metres - turnAt) : fromDoor / turnAt;
  out.placed = true;
  out.fixed = true;
  out.x = fromX + (toX - fromX) * share;
  out.z = fromZ + (toZ - fromZ) * share;
  out.yaw = back ? detAtan2(fromX - toX, fromZ - toZ) : detAtan2(toX - fromX, toZ - fromZ);
  outAtDoor(doorNode, out);
  out.speed = STOOP_PACE;
  out.walked = STOOP_STRIDE_START + (back ? 2 * metres - fromDoor : fromDoor);
}

/** Her walk between the door and stoop seat `seat`, `scratch.age` seconds into it going down, or (`back`) `scratch.rest` seconds from the door coming back. */
function walkStoop(state: CityState, place: number, seat: number, back: boolean, out: ActivityReading): void {
  const entry = state.map.places[place]!;
  const seats = entry.seats!;
  const at = seat * SEAT_STRIDE;
  const facing = DOOR_FACINGS.get(state.map) ?? buildDoorFacings(state);
  const sine = facing[place * FACING]!;
  const cosine = facing[place * FACING + 1]!;
  // Out to the street is (cosine, -sine) and along the front (sine, cosine), as `standAtDoor` has them.
  const lineX = seats[at]! - cosine * STEPS_METRES;
  const lineZ = seats[at + 1]! + sine * STEPS_METRES;
  const fromDoor = (back ? scratch.rest : scratch.age) * STOOP_PACE;
  const onLanding = fromDoor < LANDING_METRES;
  if (onLanding) {
    const share = fromDoor / LANDING_METRES;
    out.x = entry.doorX + (lineX - entry.doorX) * share;
    out.z = entry.doorZ + (lineZ - entry.doorZ) * share;
  } else {
    out.x = lineX + cosine * (fromDoor - LANDING_METRES);
    out.z = lineZ - sine * (fromDoor - LANDING_METRES);
  }
  // A greater yaw turns her toward the front's lesser end.
  const side = (lineX - entry.doorX) * sine + (lineZ - entry.doorZ) * cosine > 0 ? -1 : 1;
  const yaw = facing[place * FACING + 2]! + (onLanding ? side * LANDING_TURN : 0);
  out.yaw = back ? (yaw > 0 ? yaw - Math.PI : yaw + Math.PI) : yaw;
  out.placed = true;
  out.fixed = true;
  outAtDoor(entry.doorNode, out);
  out.speed = STOOP_PACE;
  out.walked = STOOP_STRIDE_START + (back ? 2 * STOOP_WALK_METRES - fromDoor : fromDoor);
}

/** Turns `out` to face the hazard the resident last saw. */
function faceHazard(state: CityState, resident: number, out: ActivityReading): void {
  const toX = intAt(state, resident, RESIDENT_INT.alarmX) / CENTIMETRES_PER_METRE - out.x;
  const toZ = intAt(state, resident, RESIDENT_INT.alarmZ) / CENTIMETRES_PER_METRE - out.z;
  if (toX !== 0 || toZ !== 0) out.yaw = detAtan2(toX, toZ);
}

/** The recoil's angle in, its [sin, cos] out (`sinCosAt`: no boxed argument or result, the same bits as `detSin`). */
const recoilTrig = new Float64Array(2);

/** A flinch, `scratch.flinch` seconds into it: a step back from the hazard, out and back over the recoil clip, `RECOIL_STEP_METRES` at most (the calm take `RECOIL_CALM_SHARE` of it). */
function stepBack(state: CityState, resident: number, out: ActivityReading): void {
  const toX = intAt(state, resident, RESIDENT_INT.alarmX) / CENTIMETRES_PER_METRE - out.x;
  const toZ = intAt(state, resident, RESIDENT_INT.alarmZ) / CENTIMETRES_PER_METRE - out.z;
  const distance = hypot2(toX, toZ);
  if (distance === 0) return;
  recoilTrig[0] = (Math.PI * scratch.flinch) / ACTIVITY_SECONDS.recoil;
  sinCosAt(recoilTrig, 0);
  noteNeuroticism(state, resident);
  const step = recoilTrig[0]! * RECOIL_STEP_METRES * (RECOIL_CALM_SHARE + (1 - RECOIL_CALM_SHARE) * state.jumpy[resident]!);
  out.x -= (toX / distance) * step;
  out.z -= (toZ / distance) * step;
}

/** Someone walking who saw a hazard flinches for the recoil clip's length from the moment they noticed it (the hazard's tick and their own delay), stepping back from it and facing it, then walks on. */
function readFlinch(state: CityState, resident: number, out: ActivityReading): void {
  if (intAt(state, resident, RESIDENT_INT.alarmTick) === NEVER_TICK) return;
  scratch.flinch = scratch.clock - intAt(state, resident, RESIDENT_INT.alarmTick) / DECISION_HZ - intAt(state, resident, RESIDENT_INT.alarmDelay) / ALARM_DELAY_STEPS_PER_SECOND;
  if (scratch.flinch < 0 || scratch.flinch >= ACTIVITY_SECONDS.recoil) return;
  state.pose.clock = out.clock;
  if (!legPoseAtClock(state, resident, state.pose) || state.pose.evading) return;
  out.placed = true;
  out.x = state.pose.x;
  out.z = state.pose.z;
  out.fromNode = state.pose.from;
  out.toNode = state.pose.to;
  out.partner = intAt(state, resident, RESIDENT_INT.alarmVictim);
  faceHazard(state, resident, out);
  stepBack(state, resident, out);
  out.code = ACTIVITY.recoil;
  out.sinceSeconds = scratch.flinch;
  out.leftSeconds = ACTIVITY_SECONDS.recoil - scratch.flinch;
}

/** Out at a door watching trouble: until they notice it they stand as they were; then a flinch and a step back, then standing looking at it; the one who phones for the ambulance stands on the phone, glancing at who is down. */
function readWatcher(state: CityState, resident: number, purpose: number, out: ActivityReading): void {
  if (purpose === PURPOSE.callAmbulance) {
    out.partner = intAt(state, resident, RESIDENT_INT.alarmVictim);
    faceHazard(state, resident, out);
    out.code = ACTIVITY.phoneCall;
    out.sinceSeconds = scratch.age;
    out.leftSeconds = scratch.rest;
    return;
  }
  scratch.flinch = scratch.age - intAt(state, resident, RESIDENT_INT.alarmDelay) / ALARM_DELAY_STEPS_PER_SECOND;
  if (scratch.flinch < 0) {
    out.code = ACTIVITY.idle;
    out.sinceSeconds = scratch.age;
    out.leftSeconds = scratch.rest;
    return;
  }
  out.partner = intAt(state, resident, RESIDENT_INT.alarmVictim);
  faceHazard(state, resident, out);
  if (scratch.flinch < ACTIVITY_SECONDS.recoil) {
    stepBack(state, resident, out);
    out.code = ACTIVITY.recoil;
    out.sinceSeconds = scratch.flinch;
    out.leftSeconds = ACTIVITY_SECONDS.recoil - scratch.flinch;
  } else {
    out.code = ACTIVITY.idle;
    out.sinceSeconds = scratch.flinch;
    out.leftSeconds = scratch.rest;
  }
}

/** At a funeral: up the graveyard's path from its gate, along the row to her spot, there until it is over with bowed head, and back the same way to be at the gate as her stay ends. */
function readGraveside(state: CityState, resident: number, place: number, out: ActivityReading): void {
  const ways = mournerWays(state.map.places[place]!);
  const way = mournerWay(intAt(state, resident, RESIDENT_INT.funeral), intAt(state, resident, RESIDENT_INT.funeralSpot));
  const pace = state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!;
  const path = ways[way + MOURNER_WAY.pathMetres]!;
  const whole = path + ways[way + MOURNER_WAY.rowMetres]!;
  const leaving = scratch.rest < scratch.age && scratch.rest * pace < whole;
  const fromGate = Math.min(whole, (leaving ? scratch.rest : scratch.age) * pace);
  out.placed = true;
  if (fromGate >= whole) {
    out.fixed = true;
    out.x = ways[way + MOURNER_WAY.x]!;
    out.z = ways[way + MOURNER_WAY.z]!;
    out.yaw = ways[way + MOURNER_WAY.stoneYaw]!;
    out.code = ACTIVITY.mourn;
    out.sinceSeconds = scratch.age - whole / pace;
    out.leftSeconds = scratch.rest - whole / pace;
    return;
  }
  const onPath = fromGate < path;
  const share = onPath ? fromGate / path : (fromGate - path) / (whole - path);
  const { doorX, doorZ } = state.map.places[place]!;
  const turnX = ways[way + MOURNER_WAY.turnX]!;
  const turnZ = ways[way + MOURNER_WAY.turnZ]!;
  out.x = onPath ? doorX + (turnX - doorX) * share : turnX + (ways[way + MOURNER_WAY.x]! - turnX) * share;
  out.z = onPath ? doorZ + (turnZ - doorZ) * share : turnZ + (ways[way + MOURNER_WAY.z]! - turnZ) * share;
  const yaw = ways[way + (onPath ? MOURNER_WAY.pathYaw : MOURNER_WAY.rowYaw)]!;
  out.yaw = leaving ? (yaw > 0 ? yaw - Math.PI : yaw + Math.PI) : yaw;
  out.speed = pace;
  out.walked = leaving ? 2 * whole - fromGate : fromGate;
}

function readOutdoor(state: CityState, resident: number, purpose: number, place: number, out: ActivityReading): void {
  const companion = companionIsHere(state, resident);
  const seat = intAt(state, resident, RESIDENT_INT.seat);
  out.partner = companion;
  if (purpose === PURPOSE.funeral && intAt(state, resident, RESIDENT_INT.funeral) !== NO_PLACE) {
    readGraveside(state, resident, place, out);
    return;
  }
  if (purpose === PURPOSE.stoopSit && seat !== NO_SEAT) {
    readStoopSitting(state, place, seat, out);
    return;
  }
  // There is one chair: whoever learns it from him stands by the door.
  if (purpose === PURPOSE.guardSpot && tellsHers(state, resident)) {
    readKerbSeat(state, resident, place, out);
    return;
  }
  const stay = DOOR_STAYS[purpose];
  if (stay !== undefined) {
    readDoorStay(state, resident, place, stay, out);
    return;
  }
  standAtDoor(state, resident, place, out);
  // She bends for them as her stay ends: they are gone then.
  if ((purpose === PURPOSE.bottles || purpose === PURPOSE.binFood) && scratch.rest < ACTIVITY_SECONDS.pickUp) {
    out.code = ACTIVITY.pickUp;
    out.sinceSeconds = ACTIVITY_SECONDS.pickUp - scratch.rest;
    out.leftSeconds = scratch.rest;
    return;
  }
  if (purpose === PURPOSE.lookOn || purpose === PURPOSE.callAmbulance) {
    readWatcher(state, resident, purpose, out);
    return;
  }
  const talking = companion >= 0 && (purpose === PURPOSE.stoopTalk || purpose === PURPOSE.argue || purpose === PURPOSE.stoopSit || purpose === PURPOSE.partFight || purpose === PURPOSE.meetUp || purpose === PURPOSE.race);
  out.code = talking ? ACTIVITY.talk : ACTIVITY.idle;
  out.sinceSeconds = scratch.age;
  out.leftSeconds = scratch.rest;
}

/** A way to the side longer than this (m) is gone on foot, not in a step. */
const RUNS_OVER = 1.2;

/** Someone at a place who comes from where a fight had her, or to it (`setAside`), is drawn on the way. */
function stepAside(state: CityState, resident: number, out: ActivityReading): void {
  const since = scratch.clock - intAt(state, resident, RESIDENT_INT.asideTick) / DECISION_HZ;
  // Asked of everybody who ever came over, every frame: the way itself only while one may still be on it.
  if (since >= COMES_OVER_MOST) return;
  const takes = comesOverSeconds(state, resident);
  if (since >= takes) return;
  const wayX = intAt(state, resident, RESIDENT_INT.asideX) / CENTIMETRES_PER_METRE;
  const wayZ = intAt(state, resident, RESIDENT_INT.asideZ) / CENTIMETRES_PER_METRE;
  const share = 1 - Math.max(0, since) / takes;
  out.x += share * wayX;
  out.z += share * wayZ;
  const metres = Math.sqrt(wayX * wayX + wayZ * wayZ);
  if (metres < RUNS_OVER || since < 0 || state.map.places[intAt(state, resident, RESIDENT_INT.place)]!.openAir === undefined) return;
  // Farther than a step or two in the open: she runs over.
  out.code = ACTIVITY.none;
  out.yaw = detAtan2(-wayX, -wayZ);
  out.speed = metres / takes;
  out.walked = metres * (1 - share);
  out.surfaceY = 0;
  out.fixed = false;
}

/** Where `spot` of the owner table of `place` is (a customer's standing spot or a clerk's), into `into`. */
function spotOf(state: CityState, place: number, spot: number, into: StandSpot): void {
  const { seatCount, standCount } = state.venues;
  const own = spot - seatCount[place]!;
  const clerk = own >= standCount[place]!;
  standSpotAt(state, place, clerk ? own - standCount[place]! : own, clerk, into);
}

/** A resident held to `spot` of the owner table of `place` stands there (a customer's at the counter, a clerk's behind it): into `out`, fixed (the spots are a body's width apart). */
function standAt(state: CityState, place: number, spot: number, out: ActivityReading): void {
  spotOf(state, place, spot, standing);
  out.placed = true;
  out.fixed = true;
  out.x = standing.x;
  out.z = standing.z;
  out.yaw = standing.yaw;
  out.surfaceY = standing.surfaceY;
}

/** Where she leaves from, and the door. */
const target = new StandSpot();
const doorway = new StandSpot();

/** A stay in a room with an aisle (`planRoom`): walked in from the door to where she buys, then on to her seat or spot, where she stays (her walk out belongs to leaving: `readLeaving`). False: nothing to draw. */
function readRoom(state: CityState, resident: number, place: number, worker: boolean, spot: number, out: ActivityReading): boolean {
  AISLE_WALK[WALK.stay] = scratch.age + scratch.rest;
  if (!planRoom(state, resident, place, worker, spot)) return false;
  const aisle = state.map.places[place]!.aisle!;
  const atLane = scratch.age - ROOM.walkIn;
  const atEnd = atLane - ROOM.buy;
  if (atLane < 0) {
    aimWalk(ROOM.from, ROOM.lane);
    AISLE_WALK[WALK.share] = scratch.age / ROOM.walkIn;
    AISLE_WALK[WALK.seconds] = ROOM.walkIn;
    return walkRoom(aisle, out);
  }
  if (atLane < ROOM.buy) return readBuying(out);
  if (atEnd < ROOM.walkOn) {
    aimWalk(ROOM.lane, ROOM.end);
    AISLE_WALK[WALK.share] = atEnd / ROOM.walkOn;
    AISLE_WALK[WALK.seconds] = ROOM.walkOn;
    return walkRoom(aisle, out);
  }
  const sitting = ROOM.walkIn + ROOM.buy + ROOM.walkOn === 0 ? ACTIVITY_SECONDS.sitDown : 0;
  scratch.age = atEnd - ROOM.walkOn + sitting;
  if (ROOM.kind === ROOM_END.seat) {
    // She stands up as she leaves (`readLeaving`), not at the stay's end: another round may follow.
    scratch.rest = ACTIVITY_OPEN_ENDED;
    readSitting(state, place, spot, out, ACTIVITY.sit);
    return true;
  }
  placeAt(ROOM.end, ROOM.kind === ROOM_END.spot, out);
  // At the club whoever has a spot on the floor dances, to what somebody at the decks plays.
  if (isDecksSpot(state, place, spot)) out.code = ACTIVITY.mix;
  else if (spot === COOK_SPOT && intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.blockParty) out.code = ACTIVITY.grill;
  else if (isByTheSpeaker(spot) && intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.blockParty && scratch.age * DECISION_HZ > SERVED_AFTER + PARTY_FOOD_TICKS) out.code = ACTIVITY.dance;
  else out.code = ROOM.kind === ROOM_END.loose && spot !== NO_SEAT && intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.clubNight ? ACTIVITY.dance : ACTIVITY.idle;
  out.sinceSeconds = scratch.age;
  out.leftSeconds = scratch.rest;
  return true;
}

/** Buying at her lane: fixed at a spot of her own, loose on the lane. */
function readBuying(out: ActivityReading): boolean {
  placeAt(ROOM.lane, ROOM.kind === ROOM_END.spot, out);
  out.code = ACTIVITY.buy;
  out.sinceSeconds = scratch.age - ROOM.walkIn;
  out.leftSeconds = ROOM.buy - out.sinceSeconds;
  return true;
}

function placeAt(spot: StandSpot, fixed: boolean, out: ActivityReading): void {
  out.placed = true;
  out.fixed = fixed;
  out.x = spot.x;
  out.z = spot.z;
  out.yaw = spot.yaw;
  out.surfaceY = spot.surfaceY;
}

/** She walks out of the room she was in (`RESIDENT_INT.fromPlace`) and reaches its door at tick `doorTick`: until then she stands up from her seat and walks from where she was (`RESIDENT_INT.leftSpot`) to the door. */
function readLeaving(state: CityState, resident: number, doorTick: number, out: ActivityReading): void {
  const place = intAt(state, resident, RESIDENT_INT.fromPlace);
  const left = intAt(state, resident, RESIDENT_INT.leftSpot);
  const ticks = walkOutTicks(state, resident, place, left);
  const since = scratch.clock - (doorTick - ticks) / DECISION_HZ;
  if (ticks === 0) {
    // At its point already, waiting for company or for a bus.
    if (state.map.places[place]!.openAir === undefined) return;
    standAtDoor(state, resident, place, out);
    out.code = ACTIVITY.idle;
    return;
  }
  const { roofSpots, roofWays } = state.map.places[place]!;
  if (left <= LEFT_ROOF && roofWays !== undefined && since < ROOF_WALK_TICKS / DECISION_HZ) {
    scratch.age = ACTIVITY_OPEN_ENDED;
    scratch.rest = ROOF_WALK_TICKS / DECISION_HZ - Math.max(0, since);
    readRoofSpot(roofSpots!, roofWays, (LEFT_ROOF - left) * ROOF_SPOT_STRIDE, true, out);
    return;
  }
  if (left <= LEFT_ROOF || left === LEFT_EASEL) {
    out.hidden = true;
    return;
  }
  const seat = leftSpotAt(state, resident, place, left, target);
  if (since < 0) {
    // One of a pair who leave together (`planLeg`) has the shorter way to the door: she stays where she was until it is time.
    scratch.age = ACTIVITY_OPEN_ENDED;
    scratch.rest = ACTIVITY_OPEN_ENDED;
    if (seat) readSitting(state, place, left, out, ACTIVITY.sit);
    else {
      placeAt(target, false, out);
      out.code = ACTIVITY.idle;
    }
    return;
  }
  const standing = seat ? ACTIVITY_SECONDS.standUp : 0;
  if (since < standing) {
    scratch.age = ACTIVITY_OPEN_ENDED;
    scratch.rest = standing - since;
    readSitting(state, place, left, out, ACTIVITY.sit);
    return;
  }
  const entry = state.map.places[place]!;
  doorway.x = entry.doorX;
  doorway.z = entry.doorZ;
  doorway.yaw = target.yaw > 0 ? target.yaw - Math.PI : target.yaw + Math.PI;
  AISLE_WALK[WALK.seconds] = doorTick / DECISION_HZ - (scratch.clock - since) - standing;
  aimWalk(target, doorway);
  AISLE_WALK[WALK.share] = (since - standing) / AISLE_WALK[WALK.seconds]!;
  walkRoom(entry.aisle!, out);
}

/** Off the line of a room's own stair by more than this (m), she is on the room's floor. */
const STAIR_HALF = 0.7;

/** Her feet in a place with a room of its own (`Place.stair`), where she is placed: on its floor, on the stair to it or on the landing at its street door. In any other they stay as they are. */
function standOnOwnFloor(state: CityState, place: number, out: ActivityReading): void {
  const { stair } = state.map.places[place]!;
  if (stair === undefined || !out.placed) return;
  const alongX = stair[STAIR_ENDS.roomX]! - stair[STAIR_ENDS.streetX]!;
  const alongZ = stair[STAIR_ENDS.roomZ]! - stair[STAIR_ENDS.streetZ]!;
  const fromX = out.x - stair[STAIR_ENDS.streetX]!;
  const fromZ = out.z - stair[STAIR_ENDS.streetZ]!;
  const square = alongX * alongX + alongZ * alongZ;
  const off = Math.abs(fromX * alongZ - fromZ * alongX) / Math.sqrt(square);
  const share = off > STAIR_HALF ? 1 : Math.max(0, Math.min(1, (fromX * alongX + fromZ * alongZ) / square));
  out.feetY = stair[STAIR_ENDS.streetY]! + (stair[STAIR_ENDS.roomY]! - stair[STAIR_ENDS.streetY]!) * share;
}

/** An artist in at her own house with a studio paints at its easel (`isAtEasel`); nobody else awake at home who is not at a meal or before the TV is drawn. */
function readAtEasel(state: CityState, resident: number, place: number, out: ActivityReading): void {
  if (!isAtEasel(state, resident, place, Math.floor(scratch.tick))) return;
  const posts = state.map.places[place]!.posts!;
  out.placed = true;
  out.fixed = true;
  out.x = posts[0]!;
  out.z = posts[1]!;
  out.yaw = posts[2]!;
  out.feetY = posts[3]! - FURNISHING.easel.height;
  out.code = ACTIVITY.paint;
  out.sinceSeconds = scratch.age;
  out.leftSeconds = scratch.rest;
}

/** A stay at a place in the open: on a spot of her own, walked to from the place's point on the walk graph as a seat in a room is from its door. Whoever has none (another place was wrecked under her) stands at that point. */
function readOnSpot(state: CityState, resident: number, place: number, purpose: number, out: ActivityReading): void {
  const spot = intAt(state, resident, RESIDENT_INT.seat);
  if (spot !== NO_SEAT && purpose === PURPOSE.busAway && readAway(state, resident, place, spot, out)) return;
  const { age, rest } = scratch;
  if (spot === NO_SEAT || !readRoom(state, resident, place, false, spot, out)) {
    standAtDoor(state, resident, place, out);
    out.code = ACTIVITY.idle;
    out.sinceSeconds = scratch.age;
    out.leftSeconds = scratch.rest;
    return;
  }
  if (purpose !== PURPOSE.lookOn && purpose !== PURPOSE.callAmbulance) {
    readOpenAir(state, resident, place, spot, out);
    return;
  }
  scratch.age = age;
  scratch.rest = rest;
  if (out.code !== ACTIVITY.none && out.code !== ACTIVITY.sitDown && !getsUp(state, resident, out)) readWatcher(state, resident, purpose, out);
}

function readIndoors(state: CityState, resident: number, place: number, out: ActivityReading): void {
  const venue = state.venues.venueOf[place]!;
  const worker = isStaffIn(state, resident, place);
  if (!worker && !hasRoomFor(venue)) {
    readAtEasel(state, resident, place, out);
    return;
  }
  const spot = intAt(state, resident, RESIDENT_INT.seat);
  const { seatCount } = state.venues;
  if (state.map.places[place]!.aisle !== undefined && readRoom(state, resident, place, worker, spot, out)) return;
  if (worker) {
    if (spot === NO_SEAT) return;
    standAt(state, place, spot, out);
    out.code = ACTIVITY.idle;
    out.sinceSeconds = scratch.age;
    out.leftSeconds = scratch.rest;
    return;
  }
  const hasCounter = state.venues.standCount[place]! > 0;
  if (hasCounter && scratch.age < ACTIVITY_SECONDS.buy) {
    if (spot !== NO_SEAT && spot >= seatCount[place]!) standAt(state, place, spot, out);
    else {
      buyLaneSpot(state, place, resident, standing);
      out.placed = true;
      out.x = standing.x;
      out.z = standing.z;
      out.yaw = standing.yaw;
      out.surfaceY = standing.surfaceY;
    }
    out.code = ACTIVITY.buy;
    out.sinceSeconds = scratch.age;
    out.leftSeconds = ACTIVITY_SECONDS.buy - scratch.age;
    return;
  }
  if (spot === NO_SEAT) return;
  if (spot >= seatCount[place]!) {
    standAt(state, place, spot, out);
    out.code = ACTIVITY.idle;
    out.sinceSeconds = scratch.age;
    out.leftSeconds = scratch.rest;
    return;
  }
  if (hasCounter) scratch.age -= ACTIVITY_SECONDS.buy;
  readSitting(state, place, spot, out, ACTIVITY.sit);
}

/** She goes over the roof by `ways` between its hatch and the spot whose row (x, z, yaw) starts at `at` in `spots`, `WALK.share` of the way there, or (`back`) to the hatch, in `WALK.seconds`. */
function walkRoof(ways: Float32Array, spots: Float32Array, at: number, back: boolean, out: ActivityReading): void {
  doorway.x = ways[0]!;
  doorway.z = ways[1]!;
  doorway.yaw = spots[at + 2]!;
  target.x = spots[at]!;
  target.z = spots[at + 1]!;
  target.yaw = spots[at + 2]!;
  if (back) aimWalk(target, doorway);
  else aimWalk(doorway, target);
  walkRoom(ways, out);
}

/** On a roof, `scratch.age` seconds since she came out of its hatch and `scratch.rest` until she goes in by it (`goesIn`; else she stays on past that): walking to the spot whose row starts at `at`, there, or walking back. */
function readRoofSpot(spots: Float32Array, ways: Float32Array | undefined, at: number, goesIn: boolean, out: ActivityReading): void {
  const top = spots[at + 3]!;
  const walk = ROOF_WALK_TICKS / DECISION_HZ - (top > 0 ? ACTIVITY_SECONDS.standUp : 0);
  if (ways !== undefined && scratch.age < walk) {
    AISLE_WALK[WALK.seconds] = walk;
    AISLE_WALK[WALK.share] = scratch.age / walk;
    walkRoof(ways, spots, at, false, out);
  } else if (ways !== undefined && goesIn && scratch.rest < walk) {
    AISLE_WALK[WALK.seconds] = walk;
    AISLE_WALK[WALK.share] = 1 - scratch.rest / walk;
    walkRoof(ways, spots, at, true, out);
  } else {
    if (ways !== undefined) scratch.age -= walk;
    scratch.rest = goesIn ? scratch.rest - walk : ACTIVITY_OPEN_ENDED;
    readSeatAt(spots, at, out, ACTIVITY.sit);
    if (top === 0) {
      out.surfaceY = 0;
      out.code = ACTIVITY.idle;
      out.sinceSeconds = scratch.age;
      out.leftSeconds = scratch.rest;
    }
  }
  out.feetY = spots[at + 4]!;
}

/** What `swingAt` is asked with, and answers in. */
const swing = new Float64Array(3);

/** She is up on the roof (`readRoofStay`): in a chair there, or at the parapet; on the inner stairs, up or down, nobody sees her. */
function readOnRoof(state: CityState, resident: number, place: number, out: ActivityReading): boolean {
  if (!readRoofStay(state, resident, place, Math.floor(scratch.tick))) return false;
  scratch.age = scratch.clock - ROOF_STAY.upTick / DECISION_HZ;
  scratch.rest = ROOF_STAY.downTick / DECISION_HZ - scratch.clock;
  if (scratch.age < 0 || scratch.rest <= 0) {
    out.hidden = true;
    return true;
  }
  const { roofSpots, roofWays } = state.map.places[place]!;
  // At her stay's end she may stay on: her way back is part of her leaving (`readLeaving`).
  readRoofSpot(roofSpots!, roofWays, ROOF_STAY.spot * ROOF_SPOT_STRIDE, ROOF_STAY.downTick !== intAt(state, resident, RESIDENT_INT.nextDecisionTick), out);
  if (out.code !== ACTIVITY.idle || !golfs(intAt(state, resident, RESIDENT_INT.legPurpose))) return true;
  swing[0] = scratch.clock;
  swing[1] = scratch.age;
  swing[2] = ROOF_STAY.downTick / DECISION_HZ - scratch.clock;
  if (!swingAt(ROOF_STAY.spot, swing)) return true;
  out.code = ACTIVITY.teeOff;
  out.sinceSeconds = swing[0]!;
  out.leftSeconds = ACTIVITY_SECONDS.teeOff - swing[0]!;
  return true;
}

/** She lies in her own bed (`RESIDENT_INT.bed`), her head on its pillow; one whose home has no bed for her is not drawn. */
function readAsleep(state: CityState, resident: number, place: number, out: ActivityReading): void {
  const bed = intAt(state, resident, RESIDENT_INT.bed);
  const beds = state.map.places[place]!.beds;
  if (bed === NO_SEAT || beds === undefined) return;
  const at = bed * BED_STRIDE;
  out.placed = true;
  out.fixed = true;
  out.x = beds[at]!;
  out.z = beds[at + 1]!;
  out.yaw = beds[at + 2]!;
  out.surfaceY = beds[at + 3]!;
  out.floorY = beds[at + 4]!;
  out.abed = true;
  out.code = ACTIVITY.asleep;
  out.sinceSeconds = scratch.age;
  out.leftSeconds = scratch.rest;
}

/** She is at the table of her own home, through the meal `readMeal` has just found. */
function readAtTable(state: CityState, place: number, out: ActivityReading): void {
  const { seats, tables } = state.map.places[place]!;
  // Drawn in her chair from the first bite to the last: nobody at home is drawn on the way to it.
  scratch.age = ACTIVITY_SECONDS.sitDown + scratch.clock - MEAL.from / DECISION_HZ;
  scratch.rest = ACTIVITY_SECONDS.standUp + MEAL.until / DECISION_HZ - scratch.clock;
  readSeatAt(seats!, MEAL.seat * SEAT_STRIDE, out, ACTIVITY.sit);
  out.floorY = tables![MEAL.seat * TABLE_STRIDE + TABLE.floor]!;
  out.abed = true;
}

/** She sits before the TV of the home she is in, where `readSofa` has just found her: nobody at home is drawn on the way there either. */
function readOnSofa(state: CityState, place: number, out: ActivityReading): void {
  const { seats, tables } = state.map.places[place]!;
  scratch.age += ACTIVITY_SECONDS.sitDown;
  scratch.rest += ACTIVITY_SECONDS.standUp;
  readSeatAt(seats!, SOFA.seat * SEAT_STRIDE, out, SOFA.plays ? ACTIVITY.play : ACTIVITY.watch);
  out.floorY = tables![SOFA.seat * TABLE_STRIDE + TABLE.floor]!;
  out.abed = true;
}

/** Whether `child` and the grown-up `minder` walk the same leg side by side now: neither held up by a fight. */
function walkTogether(state: CityState, minder: number, child: number): boolean {
  if (intAt(state, minder, RESIDENT_INT.charge) !== child || intAt(state, child, RESIDENT_INT.guardian) !== minder || intAt(state, minder, RESIDENT_INT.alive) === 0 || isOffStreet(state, minder, scratch.tick)) return false;
  if (intAt(state, minder, RESIDENT_INT.asideTick) !== 0 || intAt(state, child, RESIDENT_INT.asideTick) !== 0) return false;
  return intAt(state, minder, RESIDENT_INT.departTick) === intAt(state, child, RESIDENT_INT.departTick) && intAt(state, minder, RESIDENT_INT.arriveTick) === intAt(state, child, RESIDENT_INT.arriveTick) && intAt(state, minder, RESIDENT_INT.place) === intAt(state, child, RESIDENT_INT.place);
}

function isBaby(state: CityState, resident: number): boolean {
  return (intAt(state, resident, RESIDENT_INT.flags) & FLAG.cast) === 0 && ageOf(state, resident, dayOf(scratch.tick, state.startHour)) < WALK_AGE;
}

/** A grown-up walking with a small child: by the hand, or a baby in a pram; and the child by hers. */
function readHand(state: CityState, resident: number, out: ActivityReading): void {
  const child = intAt(state, resident, RESIDENT_INT.charge);
  const minder = intAt(state, resident, RESIDENT_INT.guardian);
  if (child !== NO_PLACE && walkTogether(state, resident, child)) {
    out.code = isBaby(state, child) ? ACTIVITY.pushPram : ACTIVITY.leadChild;
    out.partner = child;
  } else if (minder !== NO_PLACE && walkTogether(state, minder, resident)) {
    out.code = ACTIVITY.ledByHand;
    out.partner = minder;
  } else if (intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.walkDog) out.code = ACTIVITY.leadDog;
  else return;
  out.sinceSeconds = scratch.clock - intAt(state, resident, RESIDENT_INT.departTick) / DECISION_HZ;
  out.leftSeconds = intAt(state, resident, RESIDENT_INT.arriveTick) / DECISION_HZ - scratch.clock;
}

function opensDoor(state: CityState, place: number): boolean {
  return hasDoor(state.map.places[place]!, state.venues.venueOf[place]!);
}

/** Door clips: the first and last `ACTIVITY_SECONDS.door` of a walk that leaves or enters a building. A leg by car is a walk to it, getting in (a clip, standing at it), the drive (nobody is seen), getting out (a clip) and a walk from it. */
function readWalk(state: CityState, resident: number, out: ActivityReading): void {
  const seconds = scratch.clock;
  let from = intAt(state, resident, RESIDENT_INT.departTick) / DECISION_HZ;
  let to = intAt(state, resident, RESIDENT_INT.arriveTick) / DECISION_HZ;
  const leaveTick = intAt(state, resident, RESIDENT_INT.driveLeaveTick);
  if (leaveTick === NEVER_TICK && seconds - from >= ACTIVITY_SECONDS.door && to - seconds >= ACTIVITY_SECONDS.door) return;
  if (goesForIceCream(state, resident)) {
    const servedTick = intAt(state, resident, RESIDENT_INT.driveParkTick);
    if (readLine(state, resident, leaveTick, servedTick, out)) return;
    const joins = leaveTick / DECISION_HZ;
    const served = servedTick / DECISION_HZ;
    if (seconds < joins) to = joins;
    else from = served + CAR_OUT_TICKS / DECISION_HZ;
  } else if (leaveTick !== NEVER_TICK) {
    const leaveSeconds = leaveTick / DECISION_HZ;
    const parkTick = intAt(state, resident, RESIDENT_INT.driveParkTick);
    const parkSeconds = parkTick / DECISION_HZ;
    const byBus = goesByBus(state, resident);
    if (byBus && readBusStop(state, resident, leaveTick, parkTick, out)) return;
    const satSeconds = byBus ? leaveSeconds : satTick(state, resident) / DECISION_HZ;
    const gotInSeconds = satSeconds - ACTIVITY_SECONDS.carIn;
    const opensSeconds = byBus ? parkSeconds : getOutTick(state, resident) / DECISION_HZ;
    const gotOutSeconds = opensSeconds + ACTIVITY_SECONDS.carOut;
    if (!byBus && seconds >= gotInSeconds && seconds < satSeconds) {
      out.code = ACTIVITY.carIn;
      out.sinceSeconds = seconds - gotInSeconds;
      out.leftSeconds = satSeconds - seconds;
      return;
    }
    // On the bench already while the one in front gets in at her door, or still while he gets out at it.
    if (seconds >= satSeconds && seconds < opensSeconds) {
      out.hidden = true;
      return;
    }
    if (!byBus && seconds >= opensSeconds && seconds < gotOutSeconds) {
      out.code = ACTIVITY.carOut;
      out.sinceSeconds = seconds - opensSeconds;
      out.leftSeconds = gotOutSeconds - seconds;
      return;
    }
    if (seconds < leaveSeconds) to = gotInSeconds;
    else from = gotOutSeconds;
  }
  const doorSeconds = ACTIVITY_SECONDS.door;
  const since = seconds - from;
  const toEnd = to - seconds;
  if (to - from <= 2 * doorSeconds) return;
  if (since < doorSeconds && from === intAt(state, resident, RESIDENT_INT.departTick) / DECISION_HZ && (intAt(state, resident, RESIDENT_INT.flags) & FLAG.fromOutside) === 0 && opensDoor(state, intAt(state, resident, RESIDENT_INT.fromPlace))) {
    out.code = ACTIVITY.door;
    out.sinceSeconds = since;
    out.leftSeconds = doorSeconds - since;
  // A walk with no dwell after it ended at a shut door (`planLeg`): she does not go in.
  } else if (toEnd < doorSeconds && to === intAt(state, resident, RESIDENT_INT.arriveTick) / DECISION_HZ && intAt(state, resident, RESIDENT_INT.nextDecisionTick) > intAt(state, resident, RESIDENT_INT.arriveTick) && opensDoor(state, intAt(state, resident, RESIDENT_INT.place))) {
    out.code = ACTIVITY.door;
    out.sinceSeconds = doorSeconds - toEnd;
    out.leftSeconds = toEnd;
  }
}

/** Fills `out` with what resident `resident` is doing at crowd time `seconds`: for one question. Whoever asks of everybody in every frame sets `out.clock` and asks `readActivityAtClock`. */
export function readActivity(state: CityState, resident: number, seconds: number, out: ActivityReading): void {
  out.clock = seconds;
  readActivityAtClock(state, resident, out);
}

/** Fills `out` with what resident `resident` is doing at crowd time `out.clock`, from their row alone: a pure function of the row and the time (any frame rate, no allocation). */
export function readActivityAtClock(state: CityState, resident: number, out: ActivityReading): void {
  const seconds = out.clock;
  out.code = ACTIVITY.none;
  out.sinceSeconds = 0;
  out.leftSeconds = ACTIVITY_OPEN_ENDED;
  out.partner = -1;
  out.surfaceY = 0;
  out.feetY = 0;
  out.onCar = 0;
  out.speed = 0;
  out.walked = 0;
  out.placed = false;
  out.fixed = false;
  out.fromNode = NO_INDEX;
  out.toNode = NO_INDEX;
  out.ball = NO_BALL;
  out.floorY = 0;
  out.abed = false;
  out.hidden = false;
  const { ints } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  if (ints[base + RESIDENT_INT.alive] === 0 || ints[base + RESIDENT_INT.species] !== SPECIES.person) return;
  // Whole, as every tick it is held against is: V8 hands a whole number down unboxed.
  const tick = Math.floor(seconds * DECISION_HZ);
  if ((ints[base + RESIDENT_INT.flags]! & FLAG.custody) !== 0) {
    readCell(state, resident, out);
    return;
  }
  if ((ints[base + RESIDENT_INT.flags]! & FLAG.hurt) !== 0 || (tick >= state.hiddenFromTick[resident]! && tick < state.hiddenUntilTick[resident]! && hasLeftStreet(state, resident, seconds))) return;
  if (tick < state.outOfCars.untilTick[resident]! && isOutOfCar(state, resident, seconds)) {
    readOutOfCar(state, resident, out);
    return;
  }
  scratch.clock = seconds;
  scratch.tick = tick;
  const arriveTick = ints[base + RESIDENT_INT.arriveTick]!;
  if (ints[base + RESIDENT_INT.place] !== ints[base + RESIDENT_INT.home] || tick < arriveTick) {
    out.hidden = isBaby(state, resident);
    if (out.hidden) return;
  }
  if (ints[base + RESIDENT_INT.pathCount]! > 0 && tick < ints[base + RESIDENT_INT.asideTick]!) {
    if (ints[base + RESIDENT_INT.act] === ACTIVITY.none) readFight(state, resident, out);
    else readStreetAct(state, resident, out);
    return;
  }
  if (ints[base + RESIDENT_INT.pathCount]! > 0 && tick >= ints[base + RESIDENT_INT.departTick]! && tick < arriveTick) {
    readWalk(state, resident, out);
    if (out.code === ACTIVITY.idle) readFidget(state, resident, out);
    if (out.code === ACTIVITY.none) readFlinch(state, resident, out);
    if (out.code === ACTIVITY.none) readHand(state, resident, out);
    if (out.code === ACTIVITY.none) readWalkingAct(state, resident, out);
    if (out.code === ACTIVITY.none && ints[base + RESIDENT_INT.handTick] === NEVER_TICK && phoneOf(state, resident, tick) === HELD.none) readFidget(state, resident, out);
    return;
  }
  if (ints[base + RESIDENT_INT.pathCount]! > 0 && tick < ints[base + RESIDENT_INT.departTick]!) {
    readLeaving(state, resident, ints[base + RESIDENT_INT.departTick]!, out);
    standOnOwnFloor(state, ints[base + RESIDENT_INT.fromPlace]!, out);
    if (ints[base + RESIDENT_INT.asideTick] !== 0) stepAside(state, resident, out);
    return;
  }
  const nextTick = ints[base + RESIDENT_INT.nextDecisionTick]!;
  // A stay out at the door of the room she is in starts once she has walked out to it (`stayPut`).
  if (tick < arriveTick && ints[base + RESIDENT_INT.pathCount] === 0) {
    readLeaving(state, resident, arriveTick, out);
    standOnOwnFloor(state, ints[base + RESIDENT_INT.fromPlace]!, out);
  }
  if (tick < arriveTick || tick >= nextTick) return;
  const place = ints[base + RESIDENT_INT.place]!;
  if (place === NO_PLACE) return;
  scratch.age = seconds - arriveTick / DECISION_HZ;
  scratch.rest = nextTick / DECISION_HZ - seconds;
  const purpose = ints[base + RESIDENT_INT.legPurpose]!;
  const isOpenAir = state.map.places[place]!.openAir !== undefined;
  if (purpose === PURPOSE.fight) readFight(state, resident, out);
  else if (isOpenAir && (!isOutdoorPurpose(purpose) || ints[base + RESIDENT_INT.seat] !== NO_SEAT)) readOnSpot(state, resident, place, purpose, out);
  else if (isOutdoorPurpose(purpose)) readOutdoor(state, resident, purpose, place, out);
  else if (comesFromEasel(state, resident, place, tick)) return;
  else if (isAsleep(state, resident, tick)) readAsleep(state, resident, place, out);
  else if (!readOnRoof(state, resident, place, out)) {
    if (state.venues.venueOf[place] === VENUE.home && readMeal(state, resident, tick)) readAtTable(state, place, out);
    else if (state.venues.venueOf[place] === VENUE.home && readSofa(state, resident, tick)) readOnSofa(state, place, out);
    else readIndoors(state, resident, place, out);
    standOnOwnFloor(state, place, out);
    if (out.placed && !out.abed) readRoomAct(state, resident, place, out);
  }
  if (out.code === ACTIVITY.idle) {
    if (isOutdoorPurpose(purpose) && !isOpenAir && !hasStoop(state.map.places[place]!)) paceOnCall(state, resident, out);
    if (!isOpenAir || tick >= ints[base + RESIDENT_INT.handTick]! || ints[base + RESIDENT_INT.handTick] === NEVER_TICK) readFidget(state, resident, out);
  }
  if (ints[base + RESIDENT_INT.asideTick] !== 0) stepAside(state, resident, out);
}

/** The latest moment a fighter whose fight is over at tick `endTick`, or parted at tick `partedTick`, lands a swing in (fromSeconds, toSeconds], or -1: the one who started (or turned on the player) swings every other slot. */
function swingLandingIn(endTick: number, partedTick: number, fromSeconds: number, toSeconds: number): number {
  const blowsSeconds = (endTick - FIGHT_TICKS) / DECISION_HZ;
  let slot = Math.floor((toSeconds - blowsSeconds - SWING_LAND_SECONDS) / FIGHT_SLOT_SECONDS);
  if (slot >= 0 && STARTER_SLOTS[slot % FIGHT_SLOTS] !== ACTIVITY.swing) slot--;
  if (slot < 0) return -1;
  const landing = blowsSeconds + slot * FIGHT_SLOT_SECONDS + SWING_LAND_SECONDS;
  return landing > fromSeconds && landing < Math.min(endTick, partedTick) / DECISION_HZ ? landing : -1;
}

/**
 * A civilian who turned on the player lands a swing in crowd time (fromSeconds, toSeconds] with him at (walkerX, walkerZ) within `PLAYER_STRIKE_REACH` of their spot: true, the push's direction in `out`. Pure in the rows
 * and the times; it is the host's own walker who shoved them, so the host asks it of its own.
 */
export function findWalkerStrike(state: CityState, fromSeconds: number, toSeconds: number, walkerX: number, walkerZ: number, out: WalkerStrike): boolean {
  const { ints } = state;
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    if (ints[base + RESIDENT_INT.alive] === 0 || ints[base + RESIDENT_INT.fightPartner] !== FIGHT_PLAYER || ints[base + RESIDENT_INT.fightTick] === NEVER_TICK) continue;
    if (swingLandingIn(fightEndTick(state, resident), ints[base + RESIDENT_INT.fightPartedTick]!, fromSeconds, toSeconds) < 0 || isOffStreet(state, resident, toSeconds * DECISION_HZ)) continue;
    const towardX = walkerX - ints[base + RESIDENT_INT.fightX]! / CENTIMETRES_PER_METRE;
    const towardZ = walkerZ - ints[base + RESIDENT_INT.fightZ]! / CENTIMETRES_PER_METRE;
    const reach = hypot2(towardX, towardZ);
    if (reach > PLAYER_STRIKE_REACH) continue;
    const yaw = bearingYaw(ints[base + RESIDENT_INT.fightBearing]!);
    out.dirX = reach > 0 ? towardX / reach : detSin(yaw);
    out.dirZ = reach > 0 ? towardZ / reach : detCos(yaw);
    return true;
  }
  return false;
}

/** A blow one civilian lands on another in a fight, and the crowd time `findCivilianBlow` searches: fields, since a double passed to a call that is not inlined is boxed. */
export class CivilianBlow {
  striker = -1;
  victim = -1;
  /** Crowd second the swing lands. */
  landing = 0;
  /** The window searched: (fromSeconds, toSeconds]. */
  fromSeconds = 0;
  toSeconds = 0;
}

/**
 * The first fighter at or after `firstResident` whose swing lands on a civilian partner in crowd time (`out.fromSeconds`, `out.toSeconds`]: his index, with the pair in `out`; -1 when none does.
 * Only the one who started the fight swings (the lower id of the pair, as `readFight` casts them), so the victim is his partner. Pure in the rows and the times.
 */
export function findCivilianBlow(state: CityState, firstResident: number, out: CivilianBlow): number {
  const { ints } = state;
  for (let resident = firstResident; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    const partner = ints[base + RESIDENT_INT.fightPartner]!;
    if (ints[base + RESIDENT_INT.alive] === 0 || partner < 0 || !isStriker(state, resident, partner) || ints[base + RESIDENT_INT.fightTick] === NEVER_TICK) continue;
    const landing = swingLandingIn(fightEndTick(state, resident), ints[base + RESIDENT_INT.fightPartedTick]!, out.fromSeconds, out.toSeconds);
    if (landing < 0 || isOffStreet(state, resident, landing * DECISION_HZ)) continue;
    out.striker = resident;
    out.victim = partner;
    out.landing = landing;
    return resident;
  }
  return -1;
}

/** Which of a fight's blows, counted on `victim`, knocks her out: 0 for a fight that ends with nobody down. One seeded draw per victim and fight, so every peer agrees. */
export function knockoutBlow(seed: number, victim: number, fightTick: number): number {
  const draw = residentDraws(seed, victim, STREAM.punch, fightTick)();
  return draw >= KNOCKOUT_SHARE ? 0 : KNOCKOUT_MIN_BLOWS + Math.floor((draw / KNOCKOUT_SHARE) * KNOCKOUT_BLOW_SPAN);
}
