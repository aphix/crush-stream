import { gameHourAtMinute, gameMinuteAt, secondsOfGameMinutes } from "./civilian-clock.ts";
import { MINUTES_PER_GAME_DAY, MINUTES_PER_GAME_HOUR, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";

const EVENING_HOUR = 23;
const FIRST_STEP = 1 / 64;
const WARM_STEP = 1 / 16;

/** Takes a new crowd to eleven at night and steps it `warmSeconds` on from there; the crowd second of the decision tick it is in then. */
export function lateEvening(crowd: CivilianCrowd, warmSeconds: number): number {
  crowd.step(FIRST_STEP, [], true);
  const now = gameHourAtMinute(gameMinuteAt(FIRST_STEP), crowd.state.startHour) * MINUTES_PER_GAME_HOUR;
  let at = Math.floor(secondsOfGameMinutes((EVENING_HOUR * MINUTES_PER_GAME_HOUR - now + MINUTES_PER_GAME_DAY) % MINUTES_PER_GAME_DAY) * 2) / 2;
  crowd.skipThrough(at);
  for (let frame = 0; frame < warmSeconds / WARM_STEP; frame++) crowd.step((at += WARM_STEP), [], true);
  return Math.floor(at * 2) / 2;
}

/** Whoever stays in, or walks out of, a room with aisles at crowd second `at`. */
export function whoIsInRooms({ state }: CivilianCrowd, at: number): number[] {
  const tick = at * 2;
  const { ints, map } = state;
  const hasAisle = (place: number): boolean => map.places[place]?.aisle !== undefined;
  return Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => {
    const base = resident * RESIDENT_INT_STRIDE;
    const leaving = ints[base + RESIDENT_INT.pathCount]! > 0 && tick < ints[base + RESIDENT_INT.departTick]! && hasAisle(ints[base + RESIDENT_INT.fromPlace]!);
    return leaving || (hasAisle(ints[base + RESIDENT_INT.place]!) && tick >= ints[base + RESIDENT_INT.arriveTick]! && tick < ints[base + RESIDENT_INT.nextDecisionTick]!);
  });
}
