import { CRIME_KIND, DECISION_HZ, EVENT_LEAD_TICKS, NEED, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_MINUTE } from "../../ai/civilians/civilian-constants.ts";
import { shiftIsDue } from "../../ai/civilians/civilian-plan.ts";
import type { CityState, WeighedOption } from "../../ai/civilians/civilian-state.ts";
import { PURPOSE_LABELS } from "../../ai/civilians/civilian-names.ts";
import { weighNextDecision } from "../../ai/civilians/civilian-weighed.ts";
import type { CrowdPoses } from "../../ai/civilians/crowd-poses.ts";
import { crimeKindOf } from "../../ai/civilians/society-crime.ts";
import { isFuneralDay } from "../../ai/civilians/society-funerals.ts";
import { IDEA_ANSWER, answerIdea, optionName, optionText } from "../../ai/civilians/society-ideas.ts";
import { isFighter } from "../../ai/civilians/society-reactions.ts";
import type { NeedleAsk } from "./ask-log.ts";
import { readResident, type MindsWorld } from "./minds-read.ts";
import { Situation } from "./thought-situation.ts";
import { VERDICT, VERDICT_WORDS, calledName, type ToolJson } from "./thought-tools.ts";

/** Somebody this near the eye (m) may be asked about: as far as one sees what she does about it (tuned by feel). */
const REACH_METRES = 40;
/** Her next decision is within a game half hour, and no sooner than an answer (6 s at the slowest measured) and the event after it take. */
const ANSWER_SECONDS = 6;
const SOONEST_TICKS = ANSWER_SECONDS * DECISION_HZ + EVENT_LEAD_TICKS;
const LATEST_TICKS = 30 * TICKS_PER_GAME_MINUTE;
/** Needle chooses among this many of the things she weighs, the best of those she would do (`answerIdea`) but for work, a duty, and crimes, which nobody puts into her head. With one alone she has made up her mind, and somebody else is asked about. */
const OPTIONS_MIN = 2;
const OPTIONS_MAX = 6;
/** Nobody, or no decision yet. */
const NONE = -1;

const WORD_OF: Readonly<Record<keyof typeof IDEA_ANSWER, string>> = { agreed: "agreed", took: "took it", refused: "too careful for that" };
/** Her answer in the debug view's words, by `IDEA_ANSWER`. */
const ANSWER_WORDS: readonly string[] = Object.values(WORD_OF);

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** The question about her: an order and her mood, in the options' own words. Needle was made for orders to a phone; a name, an age, an hour or what she has heard it takes for numbers to dial. */
function ideaQuery(sit: Situation): string {
  const wish = sit.topNeed < 0 || sit.topNeed === NEED.work ? "something to do" : PURPOSE_LABELS[sit.topNeed]!;
  return `Get me ${wish}. I'm ${sit.feeling}.`;
}

/** The name Needle calls an option by. */
function toolNameOf(option: WeighedOption): string {
  return optionName(option).toLowerCase().replaceAll(/[^a-z0-9]+/g, "_");
}

/** The options as tools without arguments, by name as Needle is given its tools: their order does not say which is best. */
function toolsOf(state: CityState, options: readonly WeighedOption[]): string {
  const tools = options.map((option): ToolJson => ({ name: toolNameOf(option), description: `${optionName(option)} at ${state.map.places[option.place]!.name}`, parameters: { type: "object", properties: {}, required: [] } }));
  return JSON.stringify(tools.sort((first, second) => (first.name < second.name ? -1 : 1)));
}

/** Whether `resident`'s next decision is her own to make: grown up, free, in no fight, at no shift and due at none, with nobody to bury. */
function isHerOwn(state: CityState, resident: number, tick: number): boolean {
  if (!isFighter(state, resident, tick) || intAt(state, resident, RESIDENT_INT.legPurpose) === NEED.work) return false;
  const next = intAt(state, resident, RESIDENT_INT.nextDecisionTick);
  return !isFuneralDay(state, resident, next) && !shiftIsDue(state, resident, intAt(state, resident, RESIDENT_INT.place), next);
}

/**
 * Asks Needle what one person near the eye does next where it is a close call: out of the things she weighs herself, those her character would let her do (`answerIdea`).
 * What she would not have done anyway goes to the city, as one event; so Needle decides nothing out of character and the brain stays the same everywhere.
 */
export class IdeaAsker {
  /** Ideas asked for, and what people made of them by `IDEA_ANSWER`. */
  asked = 0;
  readonly answers = new Int32Array(ANSWER_WORDS.length);
  /** Whom the question that is out is about, -1 for none, and which of her decisions it is for. */
  resident = NONE;
  private decision = NONE;
  /** All she weighs, best first, and what of it Needle may choose from. */
  private weighed: readonly WeighedOption[] = [];
  private options: readonly WeighedOption[] = [];
  private readonly sit = new Situation();
  /** Per resident, the decision she was last picked for: nobody is picked twice for one. */
  private readonly pickedFor: Int32Array;

  constructor(capacity: number) {
    this.pickedFor = new Int32Array(capacity).fill(NONE);
  }

  /** A question about the nearest person who has a decision of her own coming, or null: nobody has, or she has too little to choose from. */
  next(world: MindsWorld): { query: string; tools: string } | null {
    const { state, poses } = world;
    if (state === null || poses === null) return null;
    const resident = this.nearest(world, state, poses);
    if (resident === NONE) return null;
    const decision = intAt(state, resident, RESIDENT_INT.decisionCount);
    this.pickedFor[resident] = decision;
    const weighed = weighNextDecision(state, resident);
    const at = intAt(state, resident, RESIDENT_INT.nextDecisionTick);
    const isOpen = (option: WeighedOption): boolean => option.purpose !== NEED.work && crimeKindOf(option.purpose) === CRIME_KIND.none && answerIdea(state, resident, at, weighed[0]!, option) !== IDEA_ANSWER.refused;
    const options = weighed.filter(isOpen).slice(0, OPTIONS_MAX);
    if (options.length < OPTIONS_MIN) return null;
    readResident(this.sit, world, state, poses, resident);
    this.resident = resident;
    this.decision = decision;
    this.options = options;
    this.weighed = weighed;
    this.asked++;
    return { query: ideaQuery(this.sit), tools: toolsOf(state, options) };
  }

  /** The question that is out gets `text` for an answer after `seconds` (null: none in time); what became of it, for the log. */
  settle(world: MindsWorld, state: CityState, text: string | null, seconds: number): NeedleAsk {
    const { resident, decision, options, sit } = this;
    const call = text === null ? VERDICT.late : calledName(text);
    const idea = options.find((option) => toolNameOf(option) === call);
    const became = idea === undefined ? VERDICT_WORDS[typeof call === "number" ? call : VERDICT.unknownTool]! : this.answer(world, state, idea);
    this.resident = NONE;
    return {
      kind: "decision",
      resident,
      decision,
      who: sit.who,
      query: ideaQuery(sit),
      choices: options.map((option) => optionText(state, option)).join("; "),
      answer: text,
      pick: idea === undefined ? null : optionText(state, idea),
      rules: optionText(state, this.weighed[0]!),
      became,
      differs: became === WORD_OF.took,
      seconds,
    };
  }

  /** What she makes of `idea`, in words; one she takes goes to the city, one that comes when she has decided already, or is about to, goes nowhere. */
  private answer(world: MindsWorld, state: CityState, idea: WeighedOption): string {
    const { resident } = this;
    const next = intAt(state, resident, RESIDENT_INT.nextDecisionTick);
    if (intAt(state, resident, RESIDENT_INT.decisionCount) !== this.decision || next - world.tick < EVENT_LEAD_TICKS || !isHerOwn(state, resident, world.tick)) return VERDICT_WORDS[VERDICT.late]!;
    const answer = answerIdea(state, resident, next, this.weighed[0]!, idea);
    this.answers[answer]!++;
    if (answer === IDEA_ANSWER.took) world.ideas?.raiseIdea(resident, idea);
    return ANSWER_WORDS[answer]!;
  }

  private nearest(world: MindsWorld, state: CityState, poses: CrowdPoses): number {
    const { tick, eyeX, eyeZ } = world;
    let nearest = NONE;
    let square = REACH_METRES * REACH_METRES;
    for (let resident = 0; resident < poses.count; resident++) {
      if (poses.shown[resident] === 0) continue;
      const dx = poses.x[resident]! - eyeX;
      const dz = poses.z[resident]! - eyeZ;
      if (dx * dx + dz * dz >= square) continue;
      const ahead = intAt(state, resident, RESIDENT_INT.nextDecisionTick) - tick;
      if (ahead < SOONEST_TICKS || ahead > LATEST_TICKS || this.pickedFor[resident] === intAt(state, resident, RESIDENT_INT.decisionCount) || !isHerOwn(state, resident, tick)) continue;
      nearest = resident;
      square = dx * dx + dz * dz;
    }
    return nearest;
  }
}
