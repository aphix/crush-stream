import { ACTIVITY, ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { drunkOf, noteMoment } from "./civilian-body.ts";
import { DECISION_HZ, EVENT_KIND, HISTORY_FIELD, HISTORY_FIELDS, LOG_LINES, NEED_COUNT, NEVER_TICK, NO_IDEA, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { whimSubject } from "./civilian-mood.ts";
import { EVENT_CODE, PURPOSE_LABELS } from "./civilian-names.ts";
import type { CityState, WeighedOption } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { startAct } from "./society-cues.ts";
import { INTERACTIONS } from "./society-table.ts";

/** What an idea can be: anything a decision weighs, a need (`NEED`) or, after those, an interaction row. */
const IDEA_COUNT = NEED_COUNT + INTERACTIONS.length;
/** An idea is for one decision: the event says which by her count of them, modulo this. With the resident and the idea it has to fit the wire's 16 bits. */
const DECISIONS_APART = 4;

/**
 * How far under her best option (utilities, 0..1) an idea may lie for her to act on it: `ear` for anybody, farther for whoever loves a thrill or has been drinking, less far for the disciplined; on an average, sober day about 0.17.
 * Needle's ideas lie 0.22 under the best in the middle (24 asked): without an `ear` hardly anybody ever took one.
 */
const GIVE = { ear: 0.12, thrill: 0.3, drunk: 0.3, discipline: 0.2 } as const;

/** She sings out as she sets off on a whim, once she is through the door, for less time than a cop on the corner lets such a thing go on. */
const SINGS_TICKS = 5;
const DOOR_TICKS = Math.ceil(ACTIVITY_SECONDS.door * DECISION_HZ);

/** What a person's character makes of an idea. */
export const IDEA_ANSWER = { agreed: 0, took: 1, refused: 2 } as const;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** An option in plain words: a need's purpose or an interaction row's name. */
export function optionName(option: WeighedOption): string {
  return option.row < 0 ? PURPOSE_LABELS[option.purpose]! : INTERACTIONS[option.row]!.name;
}

/** An option and where, for a person to read. */
export function optionText(state: CityState, option: WeighedOption): string {
  return `${optionName(option)} -> ${state.map.places[option.place]!.name}`;
}

/** What `resident` makes at `tick` of the idea `idea`, when `best` is what she would do of her own accord. */
export function answerIdea(state: CityState, resident: number, tick: number, best: WeighedOption, idea: WeighedOption): number {
  if (idea === best) return IDEA_ANSWER.agreed;
  const give = GIVE.ear + GIVE.thrill * traitOf(state, resident, TRAIT.thrill) + GIVE.drunk * drunkOf(state, resident, tick) - GIVE.discipline * traitOf(state, resident, TRAIT.discipline);
  return idea.score >= best.score - Math.max(0, give) ? IDEA_ANSWER.took : IDEA_ANSWER.refused;
}

/** The subject of the `idea` event by which `resident` takes `idea` at the decision she has next. */
export function ideaSubject(state: CityState, resident: number, idea: WeighedOption): number {
  const code = idea.row < 0 ? idea.need : NEED_COUNT + idea.row;
  return resident + state.capacity * (code + IDEA_COUNT * (intAt(state, resident, RESIDENT_INT.decisionCount) % DECISIONS_APART));
}

export function isIdeaSubject(state: CityState, subject: number): boolean {
  return subject < state.capacity * IDEA_COUNT * DECISIONS_APART;
}

/** The idea `resident` has for the decision she makes at `tick`: a need, or `NEED_COUNT` and a row's number; `NO_IDEA` for nearly everybody. */
export function ideaOf(state: CityState, resident: number, tick: number): number {
  const decision = intAt(state, resident, RESIDENT_INT.decisionCount) % DECISIONS_APART;
  for (let at = 0; at < state.events.length; at++) {
    const { kind, subject, reactionTick } = state.events[at]!;
    if (kind !== EVENT_KIND.idea || reactionTick > tick || subject % state.capacity !== resident) continue;
    const told = Math.floor(subject / state.capacity);
    if (Math.floor(told / IDEA_COUNT) === decision) return told % IDEA_COUNT;
  }
  return NO_IDEA;
}

/** Whether what `resident` does now was an idea she took: her log still says so. */
export function isOnWhim(state: CityState, resident: number): boolean {
  const subject = whimSubject(state, intAt(state, resident, RESIDENT_INT.place), intAt(state, resident, RESIDENT_INT.legPurpose));
  for (let line = 0; line < LOG_LINES; line++) {
    const at = RESIDENT_INT.history + line * HISTORY_FIELDS;
    if (intAt(state, resident, at + HISTORY_FIELD.code) === EVENT_CODE.onWhim && intAt(state, resident, at + HISTORY_FIELD.subject) === subject) return true;
  }
  return false;
}

/** `resident` chose `place` for `purpose` at `tick` because it was her idea: if nothing came before it and that is where she goes, her log says so, and one who sets off on foot sings out. */
export function noteWhim(state: CityState, resident: number, place: number, purpose: number, tick: number): void {
  if (intAt(state, resident, RESIDENT_INT.place) !== place || intAt(state, resident, RESIDENT_INT.legPurpose) !== purpose) return;
  noteMoment(state, resident, EVENT_CODE.onWhim, whimSubject(state, place, purpose), tick);
  if (intAt(state, resident, RESIDENT_INT.pathCount) === 0 || intAt(state, resident, RESIDENT_INT.driveLeaveTick) !== NEVER_TICK) return;
  const from = intAt(state, resident, RESIDENT_INT.departTick) + DOOR_TICKS;
  startAct(state, resident, ACTIVITY.sing, from, from + SINGS_TICKS);
}
