import { ACTIVITY, ACTIVITY_OPEN_ENDED, ACTIVITY_SECONDS, isHop } from "../civilians/civilian-activity.ts";
import type { Stoops } from "../../world/openworld/openworld-stoops.ts";
import { CAR_STYLES } from "../../vehicle/car-variants.ts";
import { carDoorSpot, type DoorSpot } from "../civilians/civilian-car-door.ts";
import { OUT_OF_STEP } from "../civilians/civilian-crowd-constants.ts";
import { colouringOf } from "../civilians/civilian-descent.ts";
import { officerDescent } from "../civilians/civilian-names.ts";
import { createCrowdPoses, type CrowdPoses } from "../civilians/crowd-poses.ts";
import { SUBJECT_MODE } from "./case-table.ts";
import { BUST_REACH, CAR_COP, COP_LOOK, COP_PHONE_SECONDS, CRIME_STEP_SECONDS, FOOT_COP_COUNT, GRIP_SECONDS, HOLD_HEIGHT, SUBJECTS_PER_CASE } from "./crime-constants.ts";
import { climbClock, onLadder } from "../../world/openworld/openworld-ways-up.ts";
import { COP_MODE } from "./foot-cops.ts";
import type { FootLaw } from "./foot-law.ts";
import { HOLD } from "./player-hold.ts";

/** The driver's door of a patrol car on the flat street the law walks: its seat's height and its floor's are what a cop and his suspect get in and out by. */
const PATROL_DOOR: DoorSpot = { x: 0, z: 0, yaw: 0, feetY: 0, surfaceY: 0, floorY: 0 };
carDoorSpot(0, 0, 0, 0, CAR_STYLES.police, PATROL_DOOR);

/** A pose set for the foot cops of the city of seed `seed`: drawn by a crowd art of their own, dressed by `COP_LOOK`, each in the skin that goes with his name. The only seat a cop takes is a patrol car's. */
export function newCopPoses(seed: number): CrowdPoses {
  const poses = createCrowdPoses(FOOT_COP_COUNT);
  poses.look.fill(COP_LOOK);
  for (let cop = 0; cop < FOOT_COP_COUNT; cop++) {
    poses.colouring[cop] = colouringOf(officerDescent(seed, cop));
    // A guest hears no strides of the host's cops: they go on from here.
    poses.stride[cop] = cop * OUT_OF_STEP;
  }
  poses.surfaceY.fill(PATROL_DOOR.surfaceY);
  poses.floorY.fill(PATROL_DOOR.floorY);
  return poses;
}

/** Whether a suspect in `mode` stands before the cop: her hands out, talking back, or fighting him. */
function facesCop(mode: number): boolean {
  return mode === SUBJECT_MODE.surrendered || mode === SUBJECT_MODE.arguing || mode === SUBJECT_MODE.fighting;
}

/** Whether a suspect in `mode` is drawn by the law (running, before the cop, gripped and not thrown down, led, boarding or alighting), where she is not the crowd's. */
function drawnByLaw(mode: number, tookDown: number): boolean {
  if (mode === SUBJECT_MODE.gripped) return tookDown !== 1;
  return mode === SUBJECT_MODE.fleeing || facesCop(mode) || mode === SUBJECT_MODE.escorted || mode === SUBJECT_MODE.boarding || mode === SUBJECT_MODE.alighting;
}

/** Suspect `index` is given the patrol car's seat and floor, for the ride she may get into, and stands at the height of the stoop under her (`stoops`: none, the street's). The law walks her along the walk graph, where only a door's spur meets a stoop, so she is marked `onSpur`: the crowd keeps her on the steps and does not move her off them as it does a lane walker. */
function standOnStoop(poses: CrowdPoses, index: number, stoops: Stoops | null): void {
  poses.surfaceY[index] = PATROL_DOOR.surfaceY;
  poses.floorY[index] = PATROL_DOOR.floorY;
  poses.onSpur[index] = 1;
  if (stoops !== null) stoops.liftFeet(poses.x, poses.z, poses.feetY, index);
}

/** The crowd's poses after the law's say (`share` of the way through the grid step after the last one taken): a suspect running, being cuffed or led away cuffed is where the law has them (acting it) at the height of the stoop under her, a hider, one driven off in the patrol car or a fighter thrown down is not drawn, and a resident held off the street stays hidden. Run after the crowd's own step. */
export function overlaySuspects(law: FootLaw, poses: CrowdPoses, share: number, stoops: Stoops | null): void {
  const { table, walkers } = law;
  for (let at = 0; at < table.heldResident.length; at++) {
    const held = table.heldResident[at]!;
    if (held >= 0) poses.shown[held] = 0;
  }
  for (let slot = 0; slot < table.resident.length; slot++) {
    const resident = table.resident[slot]!;
    if (resident < 0) continue;
    const mode = table.mode[slot]!;
    if (mode === SUBJECT_MODE.hidden || mode === SUBJECT_MODE.fallen || mode === SUBJECT_MODE.conveyed || (mode === SUBJECT_MODE.gripped && table.tookDown[slot] === 1)) {
      poses.shown[resident] = 0;
      continue;
    }
    if (!drawnByLaw(mode, table.tookDown[slot]!)) continue;
    const walker = law.walkerOf(slot);
    poses.shown[resident] = 1;
    poses.x[resident] = walkers.drawnX(walker, share);
    poses.z[resident] = walkers.drawnZ(walker, share);
    poses.yaw[resident] = walkers.drawnYaw(walker, share);
    poses.stride[resident] = walkers.drawnStride(walker, share);
    poses.speed[resident] = walkers.speed[walker]!;
    poses.partner[resident] = -1;
    if (mode === SUBJECT_MODE.fleeing && law.getaways.poseIn(slot, law.seconds + share * CRIME_STEP_SECONDS, poses, resident)) continue;
    if (atCarDoor(mode)) law.arrests.poseAtDoor(slot, true, law.seconds + share * CRIME_STEP_SECONDS, poses, resident);
    else if (mode === SUBJECT_MODE.fighting) writeBlow(law, slot, true, poses, resident);
    else writeArrestActivity(law, slot, suspectActivity(mode), poses, resident);
    standOnStoop(poses, resident, stoops);
    if (walkers.isOver(walker)) writeHop(law, walker, poses, resident);
  }
}

/** Walker `walker`, pose `index`, is drawn over what she runs over. */
function writeHop(law: FootLaw, walker: number, poses: CrowdPoses, index: number): void {
  poses.yaw[index] = law.walkers.yaw[walker]!;
  law.walkers.hurdles!.pose(poses, index);
}

/** A guest's pose `index`, over something in the host's record, is drawn over it as on the host; with nothing there here, running on. */
function hopHeard(law: FootLaw, poses: CrowdPoses, index: number): void {
  if (law.walkers.hurdles?.pose(poses, index) !== true) poses.activity[index] = ACTIVITY.none;
}

/** A guest drew the host's poses over `crowdPoses` and `copPoses` (`OpenWorldShared.poseRows`): the cops and the suspects the law draws stand at the height of the stoop under them as on the host, from the spots the records gave. */
export function liftHeard(law: FootLaw, crowdPoses: CrowdPoses, copPoses: CrowdPoses, stoops: Stoops | null): void {
  liftHeardCops(law, copPoses, stoops);
  liftHeardSuspects(law, crowdPoses, stoops);
  for (let row = 0; row < crowdPoses.count; row++) if (crowdPoses.shown[row] === 1 && isHop(crowdPoses.activity[row]!)) hopHeard(law, crowdPoses, row);
}

function liftHeardSuspects(law: FootLaw, crowdPoses: CrowdPoses, stoops: Stoops | null): void {
  if (stoops === null) return;
  const { table } = law;
  for (let slot = 0; slot < table.resident.length; slot++) {
    const resident = table.resident[slot]!;
    if (resident >= 0 && crowdPoses.shown[resident] === 1 && drawnByLaw(table.mode[slot]!, table.tookDown[slot]!)) standOnStoop(crowdPoses, resident, stoops);
  }
}

/** Whether a suspect in `mode` and her cop are getting into the patrol car or out of it. */
function atCarDoor(mode: number): boolean {
  return mode === SUBJECT_MODE.boarding || mode === SUBJECT_MODE.alighting;
}

/** What a suspect in `mode` acts away from the car: being cuffed, cuffed, holding out her hands or talking back. */
function suspectActivity(mode: number): number {
  if (mode === SUBJECT_MODE.gripped) return ACTIVITY.cuffing;
  if (mode === SUBJECT_MODE.surrendered) return ACTIVITY.handsUp;
  if (mode === SUBJECT_MODE.arguing) return ACTIVITY.talk;
  return mode === SUBJECT_MODE.escorted ? ACTIVITY.cuffed : ACTIVITY.none;
}

/** The blows of a struggle, one every clip of `ACTIVITY.swing`: she (`suspect`) hits, he blocks, he hits, she takes it. */
const BLOWS = { hers: [ACTIVITY.swing, ACTIVITY.block, ACTIVITY.swing, ACTIVITY.hit], his: [ACTIVITY.block, ACTIVITY.swing, ACTIVITY.block, ACTIVITY.swing] } as const;

/** Pose `index` acts its side of the struggle of subject slot `slot` with a cop. */
function writeBlow(law: FootLaw, slot: number, suspect: boolean, poses: CrowdPoses, index: number): void {
  const clock = Math.max(0, law.seconds - law.table.since[slot]!);
  const blow = Math.floor(clock / ACTIVITY_SECONDS.swing);
  const side = suspect ? BLOWS.hers : BLOWS.his;
  poses.activity[index] = side[blow % side.length]!;
  poses.activityClock[index] = clock - blow * ACTIVITY_SECONDS.swing;
  poses.activityLeft[index] = ACTIVITY_SECONDS.swing - poses.activityClock[index]!;
}

/** Pose `index` acts `activity`, `clock` s into it, for as long as it is written. */
function writeOn(poses: CrowdPoses, index: number, activity: number, clock: number): void {
  poses.activity[index] = activity;
  poses.activityClock[index] = clock;
  poses.activityLeft[index] = ACTIVITY_OPEN_ENDED;
}

/** The cops with their hands on a player on foot, and the ones he has just shaken off. */
function writeHolds(law: FootLaw, poses: CrowdPoses): void {
  const { cops, tackles, seconds } = law;
  for (let cop = 0; cop < FOOT_COP_COUNT; cop++) if (cops.onStreet(cop) && cops.isDazed(cop, seconds)) writeOn(poses, cop, ACTIVITY.hit, cops.dazedFor(cop, seconds));
  for (let actor = 0; actor < law.players.length; actor++) {
    const { kind, hands, gripAt } = law.players[actor]!.hold;
    const { outBy } = law.players[actor]!;
    if (outBy >= 0 && cops.onStreet(outBy)) {
      const since = law.players[actor]!.outFor(seconds);
      if (since < ACTIVITY_SECONDS.swing) writeOn(poses, outBy, ACTIVITY.swing, since);
      else writeOn(poses, outBy, ACTIVITY.kneel, since - ACTIVITY_SECONDS.swing);
      continue;
    }
    const drags = law.players[actor]!.draggedBy;
    if (drags >= 0) writeOn(poses, drags, ACTIVITY.drag, seconds);
    if (kind === HOLD.none) continue;
    for (let which = 0; which < hands.length; which++) {
      if (hands[which]! < 0 || gripAt[which] === Infinity) continue;
      writeOn(poses, hands[which]!, kind === HOLD.ground ? ACTIVITY.kneel : which === 0 ? ACTIVITY.arresting : ACTIVITY.escorting, seconds - gripAt[which]!);
    }
  }
  // Off the street he dived onto he comes to his knee over the one he has, or to his feet.
  for (let cop = 0; cop < FOOT_COP_COUNT; cop++) if (cops.onStreet(cop) && tackles.divedFor(cop, seconds) !== Infinity) writeOn(poses, cop, ACTIVITY.tackle, tackles.divedFor(cop, seconds));
}

/** Pose `index` acts `activity` on the clock of subject slot `slot`'s phase (the grip, or the walk away): the grip's clips end with the cuffs, the walk's loop. */
function writeArrestActivity(law: FootLaw, slot: number, activity: number, poses: CrowdPoses, index: number): void {
  poses.activity[index] = activity;
  const gripping = activity === ACTIVITY.cuffing || activity === ACTIVITY.arresting;
  const clock = activity === ACTIVITY.none ? 0 : law.seconds - law.table.since[slot]!;
  poses.activityClock[index] = clock;
  poses.activityLeft[index] = gripping ? Math.max(0, GRIP_SECONDS - clock) : ACTIVITY_OPEN_ENDED;
}

/** The foot cops' own poses, blended as the suspects': a cop holding a suspect for the cuffs acts the arrest, one leading her away the escort. A cop stands at the height of the stoop under his drawn spot (`stoops`: none, the street's): he walks the graph, so on a door's spur he is on the steps, and past them he is on the street. */
export function fillCopPoses(law: FootLaw, poses: CrowdPoses, share: number, stoops: Stoops | null): void {
  const { cops, walkers, table } = law;
  for (let cop = 0; cop < FOOT_COP_COUNT; cop++) {
    poses.shown[cop] = cops.onStreet(cop) ? 1 : 0;
    poses.x[cop] = walkers.drawnX(cop, share);
    poses.z[cop] = walkers.drawnZ(cop, share);
    poses.yaw[cop] = walkers.drawnYaw(cop, share);
    poses.stride[cop] = walkers.drawnStride(cop, share);
    poses.speed[cop] = walkers.speed[cop]!;
    const up = walkers.drawnY(cop, share);
    if (up > 0) poses.feetY[cop] = up;
    else if (stoops !== null) stoops.liftFeet(poses.x, poses.z, poses.feetY, cop);
    else poses.feetY[cop] = 0;
    poses.floorY[cop] = PATROL_DOOR.floorY;
    writeArrestActivity(law, 0, ACTIVITY.none, poses, cop);
    const phoneLeft = cops.phoneLeft(cop, law.seconds);
    if (phoneLeft > 0) writeOn(poses, cop, ACTIVITY.phoneCall, COP_PHONE_SECONDS - phoneLeft);
    const rising = cops.risingAt(cop, law.seconds + share * CRIME_STEP_SECONDS);
    if (rising >= 0) writeOn(poses, cop, ACTIVITY.tackle, rising);
    if (walkers.isOver(cop)) writeHop(law, cop, poses, cop);
  }
  writeGettingOut(law, poses, law.seconds + share * CRIME_STEP_SECONDS);
  for (let slot = 0; slot < table.mode.length; slot++) {
    const mode = table.mode[slot]!;
    if (mode === SUBJECT_MODE.arguing || mode === SUBJECT_MODE.fighting) {
      const walker = law.walkerOf(slot);
      const facer = cops.nearestOfCase(table, Math.floor(slot / SUBJECTS_PER_CASE), walkers.x[walker]!, walkers.z[walker]!);
      if (facer < 0 || cops.nearestGap > BUST_REACH) continue;
      if (mode === SUBJECT_MODE.fighting) writeBlow(law, slot, false, poses, facer);
      else writeArrestActivity(law, slot, ACTIVITY.talk, poses, facer);
      continue;
    }
    const holder = table.holder[slot]!;
    if (holder < 0 || table.tookDown[slot] === 1) continue;
    if (mode === SUBJECT_MODE.gripped) writeArrestActivity(law, slot, ACTIVITY.arresting, poses, holder);
    else if (mode === SUBJECT_MODE.escorted) writeArrestActivity(law, slot, ACTIVITY.escorting, poses, holder);
    else if (atCarDoor(mode)) law.arrests.poseAtDoor(slot, false, law.seconds + share * CRIME_STEP_SECONDS, poses, holder);
  }
  for (let actor = 0; actor < law.words.length; actor++) {
    const { cop } = law.words[actor]!;
    if (cop >= 0) writeOn(poses, cop, ACTIVITY.talk, law.words[actor]!.saidFor(law.seconds));
  }
  writeHolds(law, poses);
  writeClimbs(law, poses);
}

/** The car's cop on his way out by its door. */
function writeGettingOut(law: FootLaw, poses: CrowdPoses, seconds: number): void {
  const clock = law.cops.gettingOutFor(seconds);
  if (clock < 0) return;
  writeOn(poses, CAR_COP, ACTIVITY.carOut, clock);
  poses.activityLeft[CAR_COP] = ACTIVITY_SECONDS.carOut - clock;
}

/** The cops on a ladder, hands and feet on its rungs. */
function writeClimbs(law: FootLaw, poses: CrowdPoses): void {
  for (let cop = 0; cop < FOOT_COP_COUNT; cop++) if (law.cops.mode[cop] === COP_MODE.climb) holdRungs(law, poses, cop);
}

/** Cop `cop` is drawn climbing by how high he hangs, if he does. */
function holdRungs(law: FootLaw, poses: CrowdPoses, cop: number): void {
  const { ways } = law.climbs.routes;
  for (let at = 0; at < ways.length; at++) {
    if (!onLadder(ways[at]!, poses.x[cop]!, poses.feetY[cop]!, poses.z[cop]!)) continue;
    writeOn(poses, cop, ACTIVITY.climb, climbClock(ways[at]!, poses.feetY[cop]!));
    return;
  }
}

/** A guest's cops from the host's records: each in the street stands on the stoop under him, one on a ladder has his hands on its rungs (a record's clock is too short a count for them). */
function liftHeardCops(law: FootLaw, poses: CrowdPoses, stoops: Stoops | null): void {
  for (let cop = 0; cop < FOOT_COP_COUNT; cop++) {
    if (poses.shown[cop] === 0) continue;
    poses.floorY[cop] = PATROL_DOOR.floorY;
    if (isHop(poses.activity[cop]!)) hopHeard(law, poses, cop);
    if (poses.activity[cop] === ACTIVITY.climb) holdRungs(law, poses, cop);
    else if (poses.feetY[cop]! <= HOLD_HEIGHT && stoops !== null) stoops.liftFeet(poses.x, poses.z, poses.feetY, cop);
  }
}
