import { LADDER } from "../world/openworld/openworld-roofs.ts";
import { CHANNEL, MAIN, OTHER } from "./civilian-anim-channels.ts";
import { armPart, BLEND, type ClipSpec, hold, legPart, loop, PLANTED_THROUGHOUT, type TrackSpec } from "./civilian-anim-tracks.ts";

/** One turn of the climb lifts him two rungs (m), so each hand and foot takes every other one; its clock is a turn a second and starts this many turns in, so it counts up however far under the top he hangs. */
export const CLIMB_CYCLE = { rise: 2 * LADDER.rung, ahead: 64 } as const;

/** The share of a turn a limb holds its rung; the rest it goes up to the one after next. */
const HOLDS = 0.6;
/** The middle keys of a hold, so it runs straight down with the ladder though keys are eased between. */
const HOLD_KEYS = 6;
/** Where a hand and a foot take their rung (m over his feet at that instant): each lands on the rungs' grid, at the turn's start or half way through it. */
const HAND_TAKES = 1.8;
const FOOT_TAKES = 0.3;
/** The rungs are this far (m) ahead of his middle; an ankle is this much short of the ball of its foot on the rung, a hand's middle this much short of its fingers round it. */
const RUNGS_AHEAD = LADDER.climber - LADDER.off;
const ANKLE_SHORT = 0.1;
const PALM_SHORT = 0.02;
/** A limb going up swings back off the ladder by this (m). */
const SWINGS_BACK = 0.09;
const HAND_OUT = 0.16;

/** `heights` for a limb that takes its rung `from` m up at turn `start`, and `ahead` its distance to the ladder. */
function limb(height: number, ahead: number, start: number, from: number, reach: number): TrackSpec[] {
  const turns: [number, number][] = [];
  for (let key = 0; key <= HOLD_KEYS; key++) turns.push([start + (HOLDS * key) / HOLD_KEYS, from - CLIMB_CYCLE.rise * HOLDS * (key / HOLD_KEYS)]);
  const middle = start + HOLDS + (1 - HOLDS) / 2;
  return [loop(height, 1, ...around(turns)), loop(ahead, 1, ...around([[start, reach], [start + HOLDS, reach], [middle, reach - SWINGS_BACK]]))];
}

/** Keys that run past the end of the turn, brought back into it, with the value at the turn's seam on both its ends. */
function around(turns: readonly (readonly [number, number])[]): number[] {
  const inside = turns.map(([time, value]): [number, number] => [time % 1, value]).sort((a, b) => a[0] - b[0]);
  const first = inside[0]!;
  const last = inside[inside.length - 1]!;
  const gap = first[0] + 1 - last[0];
  const seam = gap === 0 ? first[1] : last[1] + ((first[1] - last[1]) * (1 - last[0])) / gap;
  const body = first[0] === 0 ? inside.slice(1) : inside;
  return [0, first[0] === 0 ? first[1] : seam, ...body.flat(), 1, first[0] === 0 ? first[1] : seam];
}

const hand = (group: number, start: number): TrackSpec[] => [hold(armPart(group, "hand"), 1), hold(armPart(group, "handOut"), HAND_OUT), ...limb(armPart(group, "handY"), armPart(group, "handZ"), start, HAND_TAKES, RUNGS_AHEAD - PALM_SHORT)];
const foot = (group: number, start: number): TrackSpec[] => limb(legPart(group, "raise"), legPart(group, "footZ"), start, FOOT_TAKES, RUNGS_AHEAD - ANKLE_SHORT);

/** Up or down a ladder, one hand and the other side's foot at a time. */
export const CLIMB: ClipSpec = {
  blendIn: BLEND.usual,
  blendOut: BLEND.usual,
  side: "left",
  tracks: [
    hold(CHANNEL.plant, PLANTED_THROUGHOUT),
    hold(CHANNEL.pelvisDrop, 0.08),
    hold(CHANNEL.pelvisForward, -0.03),
    hold(CHANNEL.torsoPitch, 0.08),
    hold(CHANNEL.headPitch, -0.25),
    loop(CHANNEL.pelvisSide, 1, 0, -0.02, 0.5, 0.02, 1, -0.02),
    ...hand(MAIN, 0),
    ...foot(OTHER, 0),
    ...hand(OTHER, 0.5),
    ...foot(MAIN, 0.5),
  ],
};
