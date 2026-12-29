import { detCos, detSin } from "../../kernel/physics-core.js";
import { BACK_DOOR, frontBayWidth, SHOPFRONT, SIDE_DOORWAY, sideDoorAcross } from "../../world/openworld/interior-kinds.ts";
import { DOOR } from "../../world/openworld/openworld-facade-solids.ts";
import type { OpenWorldMap, Place } from "../../world/openworld/walk-graph.ts";
import { ANIMAL_CHEST_HEIGHT, CHEST_HEIGHT, LOOK, LOOK_RADIUS, LOOK_REACH, SEATED_CHEST_HEIGHT, STOREY_HEIGHT } from "./civilian-crowd-constants.ts";
import { SPECIES } from "./civilian-constants.ts";
import { ACTIVITY, ACTIVITY_SECONDS, activityLine } from "./civilian-activity.ts";
import { buildingLines, civilianLine, historyLines } from "./civilian-mood.ts";
import type { CityState } from "./civilian-state.ts";
import { sizeOf, type CrowdPoses } from "./crowd-poses.ts";

/** The eye and the way it looks (a unit vector), written by whoever owns the camera. */
export class LookRay {
  eyeX = 0;
  eyeY = 0;
  eyeZ = 0;
  dirX = 0;
  dirY = 0;
  dirZ = 1;
}

/** What the look-at panel shows: a title and its lines. */
export type LookText = { title: string; lines: string[] };

/** What the ray meets: its index (resident or place; -1 for nothing) and how far along the ray (m). */
export type Meeting = { index: number; along: number };

/** How far (0 to 1) through sitting down she is (1: sat; a seat's clip is its own length), through getting up (1 - that), or sat; 0 on her feet. */
function seatedShare(poses: Pick<CrowdPoses, "activity" | "activityClock">, figure: number): number {
  const code = poses.activity[figure]!;
  if (code === ACTIVITY.sit || code === ACTIVITY.sitSteps) return 1;
  if (code === ACTIVITY.sitDown) return Math.min(1, poses.activityClock[figure]! / ACTIVITY_SECONDS.sitDown);
  if (code === ACTIVITY.standUp) return Math.max(0, 1 - poses.activityClock[figure]! / ACTIVITY_SECONDS.standUp);
  return 0;
}

/** Where figure `figure`'s chest is (m): a person's over her feet, as high as she is tall, or, as she sits (blended through the clips that sit her down and get her up), over her seat's top; a cat's or dog's body. */
function chestY(poses: Pick<CrowdPoses, "feetY" | "look" | "age" | "activity" | "activityClock" | "surfaceY">, figure: number): number {
  if (poses.look[figure]! >>> LOOK.speciesShift !== SPECIES.person) return poses.feetY[figure]! + ANIMAL_CHEST_HEIGHT;
  const share = seatedShare(poses, figure);
  const size = sizeOf(poses, figure);
  return (1 - share) * (poses.feetY[figure]! + CHEST_HEIGHT * size) + share * (poses.surfaceY[figure]! + SEATED_CHEST_HEIGHT * size);
}

/** `residentMet`'s answer. */
const _residentMeeting: Meeting = { index: -1, along: Infinity };

/** The shown civilian whose chest (a cat's or dog's body: `ANIMAL_CHEST_HEIGHT`) the ray passes closest to, within `LOOK_RADIUS` of it and `reach` ahead: the look panel's person. One object for every call: read it before the next. */
export function residentMet(poses: CrowdPoses, ray: LookRay, reach: number = LOOK_REACH): Meeting {
  const met = _residentMeeting;
  met.index = -1;
  met.along = Infinity;
  let bestMiss = LOOK_RADIUS * LOOK_RADIUS;
  for (let resident = 0; resident < poses.count; resident++) {
    if (poses.shown[resident] === 0) continue;
    const toX = poses.x[resident]! - ray.eyeX;
    const toY = chestY(poses, resident) - ray.eyeY;
    const toZ = poses.z[resident]! - ray.eyeZ;
    const along = toX * ray.dirX + toY * ray.dirY + toZ * ray.dirZ;
    if (along <= 0 || along > reach) continue;
    const miss = toX * toX + toY * toY + toZ * toZ - along * along;
    if (miss >= bestMiss) continue;
    bestMiss = miss;
    met.index = resident;
    met.along = along;
  }
  return met;
}

/** The ray's eye and direction in a building's own frame, and the building's low and high corners: `placeMet`'s scratch, so a call allocates nothing. */
const _origin = new Float64Array(3);
const _direction = new Float64Array(3);
const _low = new Float64Array(3);
const _high = new Float64Array(3);
/** The look panel's building meeting (`lookAtOf`). */
const _placeMeeting: Meeting = { index: -1, along: Infinity };
/** Per place of a map: the cosine and sine of its yaw and how high (m) its roof is drawn, worked out once a map: a trig call's result is boxed, and a look turns into several buildings. */
const PLACE_BLOCKS = new WeakMap<object, Float64Array>();
const BLOCK_STRIDE = 3;

function buildPlaceBlocks({ places, roofs }: OpenWorldMap): Float64Array {
  const table = new Float64Array(places.length * BLOCK_STRIDE);
  const tops = new Map((roofs ?? []).map(({ roof }) => [`${roof.x},${roof.z}`, roof.top]));
  for (const [place, entry] of places.entries()) table.set([detCos(entry.yaw), detSin(entry.yaw), tops.get(`${entry.x},${entry.z}`) ?? entry.storeys * STOREY_HEIGHT], place * BLOCK_STRIDE);
  PLACE_BLOCKS.set(places, table);
  return table;
}

/** A point this near (m) a building's street face is on it. */
const FACE_SLACK = 0.01;

/**
 * Whether the point `at` m along the ray (in the building's own frame: `_origin`, `_direction`) lies in a doorway of `entry`: in the back door's of a house that has one (`BACK_DOOR`), or on the street face (local x = depth / 2), within a doorway's
 * width of its centre across the face, and between its sill and its top. The doorways are the ones the facade and the room are cut with (`SHOPFRONT`: one set a frontage bay, by the kind of room;
 * a rowhome's sill is its stoop's landing), and the side door to a room of its own in the building or to its flats (`SIDE_DOORWAY`). Only a building with rooms has any.
 */
function inDoorway(entry: Place, at: number): boolean {
  if (entry.interior === undefined) return false;
  const out = _origin[0]! + _direction[0]! * at;
  const sill = entry.interior === "rowhome" ? DOOR.sill : 0;
  const y = _origin[1]! + _direction[1]! * at - sill;
  if (y < 0) return false;
  const across = _origin[2]! + _direction[2]! * at;
  if (entry.backDoor === true && Math.abs(out + entry.depth / 2) <= FACE_SLACK) return y <= BACK_DOOR.top && Math.abs(across - BACK_DOOR.centre) <= BACK_DOOR.width / 2;
  if (Math.abs(out - entry.depth / 2) > FACE_SLACK) return false;
  if (entry.sideDoor === true && y <= SIDE_DOORWAY.top && Math.abs(across - sideDoorAcross(entry.width)) <= SIDE_DOORWAY.width / 2) return true;
  // The lofts have no other.
  if (entry.interior === "lofts") return false;
  const doorways = SHOPFRONT[entry.interior];
  const bayWidth = frontBayWidth(entry.interior);
  const bays = Math.max(1, Math.round(entry.width / bayWidth));
  for (let bay = 0; bay < bays; bay++) {
    const bayCentre = (bay - (bays - 1) / 2) * bayWidth;
    for (let door = 0; door < doorways.length; door++) {
      const opening = doorways[door]!;
      if (y <= opening.top && Math.abs(across - bayCentre - opening.centre) <= opening.width / 2) return true;
    }
  }
  return false;
}

/**
 * The building (inside the walls) whose box the ray enters first within `reach`, into `out` (index -1, along Infinity: none): the slab test in the building's own frame (local x its depth, local z its width), ground to roof.
 * A look passes out of the building its eye is in (its windows). `shot`: a bullet's test, where walls are solid from both sides: a ray that starts inside a building meets the wall it leaves by, and a ray through a
 * door's opening (`inDoorway`) passes: out into the street or the yard, or in to the wall it then leaves by. Allocates nothing.
 */
export function placeMet(map: OpenWorldMap, ray: LookRay, reach: number, out: Meeting, shot = false): Meeting {
  out.index = -1;
  out.along = Infinity;
  const origin = _origin;
  const direction = _direction;
  const low = _low;
  const high = _high;
  const flat = ray.dirX * ray.dirX + ray.dirZ * ray.dirZ;
  const blocks = PLACE_BLOCKS.get(map.places) ?? buildPlaceBlocks(map);
  for (let place = 0; place < map.places.length; place++) {
    const entry = map.places[place]!;
    if (entry.doorNode < 0 || entry.host !== undefined) continue;
    const fromX = ray.eyeX - entry.x;
    const fromZ = ray.eyeZ - entry.z;
    // The ray's level path, within `reach`, never comes within half the building's depth and width of its middle: it cannot enter, so it skips the slab test.
    const nearest = flat > 0 ? Math.max(0, Math.min(reach, -(fromX * ray.dirX + fromZ * ray.dirZ) / flat)) : 0;
    const gapX = fromX + nearest * ray.dirX;
    const gapZ = fromZ + nearest * ray.dirZ;
    const half = (entry.depth + entry.width) / 2;
    if (gapX * gapX + gapZ * gapZ > half * half) continue;
    const cos = blocks[place * BLOCK_STRIDE]!;
    const sin = blocks[place * BLOCK_STRIDE + 1]!;
    origin[0] = fromX * cos - fromZ * sin;
    origin[1] = ray.eyeY;
    origin[2] = fromX * sin + fromZ * cos;
    direction[0] = ray.dirX * cos - ray.dirZ * sin;
    direction[1] = ray.dirY;
    direction[2] = ray.dirX * sin + ray.dirZ * cos;
    low[0] = -entry.depth / 2;
    low[1] = 0;
    low[2] = -entry.width / 2;
    high[0] = entry.depth / 2;
    high[1] = blocks[place * BLOCK_STRIDE + 2]!;
    high[2] = entry.width / 2;
    let enter = 0;
    let leave = Infinity;
    for (let axis = 0; axis < 3 && enter < leave; axis++) {
      if (direction[axis] === 0) {
        if (origin[axis]! < low[axis]! || origin[axis]! > high[axis]!) leave = -Infinity;
        continue;
      }
      const near = (low[axis]! - origin[axis]!) / direction[axis]!;
      const far = (high[axis]! - origin[axis]!) / direction[axis]!;
      enter = Math.max(enter, Math.min(near, far));
      leave = Math.min(leave, Math.max(near, far));
    }
    if (enter >= leave) continue;
    let hit = enter;
    if (enter <= 0) {
      if (!shot || inDoorway(entry, leave)) continue;
      hit = leave;
    } else if (shot && inDoorway(entry, enter)) hit = leave;
    if (hit >= out.along || hit > reach) continue;
    out.index = place;
    out.along = hit;
  }
  return out;
}

/** Whether the level point (x, z) lies inside the footprint of place `place` of the map (the box `placeMet` enters). Allocates nothing. */
export function insidePlace(map: OpenWorldMap, place: number, x: number, z: number): boolean {
  const entry = map.places[place]!;
  const blocks = PLACE_BLOCKS.get(map.places) ?? buildPlaceBlocks(map);
  const cos = blocks[place * BLOCK_STRIDE]!;
  const sin = blocks[place * BLOCK_STRIDE + 1]!;
  const fromX = x - entry.x;
  const fromZ = z - entry.z;
  const across = fromX * cos - fromZ * sin;
  const along = fromX * sin + fromZ * cos;
  return Math.abs(across) <= entry.depth / 2 && Math.abs(along) <= entry.width / 2;
}

/** The shown figure among the first `count` of `poses`, not marked in `skip`, whose chest (a cat's or dog's body: `ANIMAL_CHEST_HEIGHT`) the ray passes within `radius` m (a grown-up's; anybody smaller's is as much less), the nearest, nearer than `reach` m: its index and the distance along the ray into `out` (index -1, `reach`: none). A bullet's test, as `residentMet` is the look's (`peopleOnly`: a cat or dog is passed, as the hook does). Allocates nothing. */
export function chestMet(poses: Pick<CrowdPoses, "x" | "z" | "feetY" | "shown" | "look" | "age" | "activity" | "activityClock" | "surfaceY">, count: number, skip: Uint8Array | null, ray: LookRay, radius: number, reach: number, out: Meeting, peopleOnly = false): Meeting {
  out.index = -1;
  out.along = reach;
  for (let figure = 0; figure < count; figure++) {
    if (poses.shown[figure] === 0 || (skip !== null && skip[figure] === 1)) continue;
    const isPerson = poses.look[figure]! >>> LOOK.speciesShift === SPECIES.person;
    if (peopleOnly && !isPerson) continue;
    // `radius` in neither branch: a double that is either it or a product is boxed for every person.
    const wide = radius * (isPerson ? sizeOf(poses, figure) : 1);
    const px = poses.x[figure]! - ray.eyeX;
    const py = chestY(poses, figure) - ray.eyeY;
    const pz = poses.z[figure]! - ray.eyeZ;
    const along = px * ray.dirX + py * ray.dirY + pz * ray.dirZ;
    if (along <= 0 || along >= out.along || px * px + py * py + pz * pz - along * along > wide * wide) continue;
    out.index = figure;
    out.along = along;
  }
  return out;
}

/**
 * The panel's text for what the eye rests on within `reach` m (a car the caller met first cuts it short): the civilian in front of it (their line, what they are doing when the line does not say it, and their life log),
 * else the building the ray meets (its kind, who lives or works there, its comings and goings), else nothing; whichever is nearer along the ray. `shown.index` is the civilian it is about, -1 for none.
 */
export function lookAtOf(state: CityState, poses: CrowdPoses, tick: number, ray: LookRay, reach = LOOK_REACH, shown: Meeting | null = null): LookText | null {
  const resident = residentMet(poses, ray, reach);
  const place = placeMet(state.map, ray, reach, _placeMeeting);
  const about = resident.index >= 0 && resident.along <= place.along;
  if (shown !== null) shown.index = about ? resident.index : -1;
  if (about) {
    const doing = activityLine(poses.activity[resident.index]!);
    const history = historyLines(state, resident.index);
    return { title: civilianLine(state, resident.index, tick), lines: doing === null ? history : [doing, ...history] };
  }
  return place.index >= 0 ? buildingLines(state, place.index, tick) : null;
}
