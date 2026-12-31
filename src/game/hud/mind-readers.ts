import { activityLine } from "../ai/civilians/civilian-activity.ts";
import { ALONE_AGE } from "../ai/civilians/civilian-ages.ts";
import { drunkOf, fitnessOf, strengthOf, stressOf, weightOf, workOutNeeds } from "../ai/civilians/civilian-body.ts";
import { dayOf, gameHourAtMinute } from "../ai/civilians/civilian-clock.ts";
import {
  FLAG,
  HISTORY_FIELD,
  HISTORY_FIELDS,
  JOB_AGE,
  LOG_LINES,
  MINUTES_PER_GAME_HOUR,
  NEED,
  NEED_COUNT,
  NO_PLACE,
  PURPOSE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  RETIRE_AGE,
  SPECIES,
  TICKS_PER_GAME_MINUTE,
} from "../ai/civilians/civilian-constants.ts";
import { purposeNow } from "../ai/civilians/civilian-leg.ts";
import { MARK, marksWord } from "../ai/civilians/civilian-marks.ts";
import { castDescription, historyLines, knownAs, moodOf, residentFirstName, residentNameText } from "../ai/civilians/civilian-mood.ts";
import { EVENT_CODE, MOOD_WORDS, PURPOSE_LABELS, jobTitleText } from "../ai/civilians/civilian-names.ts";
import { holderOf, learnerOf, learnsOf, livesOffStory, roleOf, successionOf, tells } from "../ai/civilians/civilian-roles.ts";
import { ageOf, residentName, type CityState, type WeighedOption } from "../ai/civilians/civilian-state.ts";
import { newAppointmentSlot } from "../ai/civilians/civilian-story.ts";
import { nextAppointment } from "../ai/civilians/society-appointments.ts";
import { TRAIT, traitOf } from "../ai/civilians/civilian-traits.ts";
import { homeLeaveTick, isTooLateFor } from "../ai/civilians/civilian-plan.ts";
import { lastDecisionTick, weighLastDecision } from "../ai/civilians/civilian-weighed.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { NEEDS } from "../ai/civilians/resident-spine.ts";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { PLACE_KIND } from "../world/openworld/walk-graph.ts";
import { carSeatOf } from "../ai/civilians/society-cars.ts";
import { areChildrenAlone } from "../ai/civilians/society-children.ts";
import { isDogWaiting } from "../ai/civilians/society-dog-walks.ts";
import { radioRole } from "../ai/civilians/feed-signs.ts";
import { isMourning } from "../ai/civilians/society-family.ts";
import { shiftStartOf } from "../ai/civilians/society-hours.ts";
import { isEveningIn } from "../ai/civilians/society-nights-in.ts";
import { goesForIceCream } from "../ai/civilians/ice-cream-line.ts";
import { isOnWhim, optionName, optionText } from "../ai/civilians/society-ideas.ts";
import { showWords, sideOf } from "../ai/civilians/society-radio.ts";
import { INTERACTIONS } from "../ai/civilians/society-table.ts";
import type { ThoughtNow } from "../present/minds/ask-log.ts";
import type { MindNeedleHud } from "./needle-report.ts";
import { fmtClock12 } from "./race-clock.ts";

/** The label over one person's head: who she is, and one plain line: her thought, when she has had one this hour, else what she does and where. */
export type HeadHud = { id: number; name: string; line: string };

/** A bar of the debug panels, 0..1. */
export type LevelHud = { label: string; level: number };

/** One person's whole mind, as the debug panel shows it: the rules' side, and Needle's beside it. */
export type MindHud = {
  /** Whose mind it is. */
  id: number;
  title: string;
  levels: LevelHud[];
  facts: { label: string; text: string }[];
  plan: string[];
  feed: string[];
  /** Why she does what she does when that is not the first option below; null when it is. */
  verdict: string | null;
  options: { text: string; score: number; chosen: boolean }[];
  needle: MindNeedleHud | null;
};

/** Whom the readers below read, her needs worked out to `tick`. */
type Subject = { state: CityState; poses: CrowdPoses; resident: number; tick: number; needs: Float32Array };

const NEED_WORDS: Readonly<Record<keyof typeof NEEDS, string>> = { rest: "Tired", food: "Hungry", work: "Work due", social: "Lonely", errand: "Errands due", solitude: "Needs quiet" };
/** What a need is called beside its level, by `NEED` code. */
// The cast holds: Object.keys lists exactly the table's keys.
export const NEED_LABELS: readonly string[] = (Object.keys(NEEDS) as (keyof typeof NEEDS)[]).map((need) => NEED_WORDS[need]);

const MARK_WORDS: Readonly<Record<keyof typeof MARK, string>> = { blackEye: "a black eye", bandage: "a bandage", plaster: "a cast", mourning: "in mourning", expecting: "expecting a baby", paint: "paint on the clothes" };

/** What a fact about others says when there is none. */
export const NO_ONE = "nobody";

/** People this far (m) from her count as near. */
const NEAR_M = 30;
/** Names and options past these would push the panel off a phone. */
const NAMES_SHOWN = 4;
const OPTIONS_SHOWN = 5;
const FEED_SHOWN = 5;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** The game clock at `tick`, as the HUD's own clock is written. */
export function clockAt(state: CityState, tick: number): string {
  return fmtClock12(Math.round(gameHourAtMinute(tick / TICKS_PER_GAME_MINUTE, state.startHour) * MINUTES_PER_GAME_HOUR));
}

export function subjectOf(state: CityState, poses: CrowdPoses, resident: number, tick: number): Subject {
  const needs = new Float32Array(NEED_COUNT);
  workOutNeeds(state, resident, tick, needs);
  return { state, poses, resident, tick, needs };
}

function isUnderWay({ state, resident, tick }: Subject): boolean {
  return intAt(state, resident, RESIDENT_INT.pathCount) > 0 && tick < intAt(state, resident, RESIDENT_INT.arriveTick);
}

/** The interaction row behind a leg of `purpose` (-1: a need, a story or an event); where several rows share the purpose, the one she weighed highest. */
function rowBehind(state: CityState, resident: number, purpose: number): number {
  const rows = INTERACTIONS.flatMap((row, at) => (row.purpose === purpose ? [at] : []));
  if (rows.length < 2) return rows[0] ?? -1;
  return weighLastDecision(state, resident).find((option) => option.row >= 0 && option.purpose === purpose)?.row ?? rows[0]!;
}

/** The need or table row that has her where she is, and the place. */
function whyText(subject: Subject): string {
  const { state, resident, needs } = subject;
  const purpose = purposeNow(state, resident);
  if (purpose === PURPOSE.fight) return PURPOSE_LABELS[purpose]!;
  const place = intAt(state, resident, RESIDENT_INT.place);
  const where = `${isUnderWay(subject) ? "->" : "at"} ${state.map.places[place]!.name}`;
  // A stay with nowhere worth going is written as rest wherever she is; only at home is it one.
  if (purpose === NEED.rest && !isUnderWay(subject) && place !== intAt(state, resident, RESIDENT_INT.home)) return `Nothing pressing, ${where}`;
  if (purpose < NEED_COUNT) return `${NEED_LABELS[purpose]} ${Math.round(needs[purpose]! * 100)} % ${where}`;
  const row = rowBehind(state, resident, purpose);
  return `${row < 0 ? PURPOSE_LABELS[purpose]! : INTERACTIONS[row]!.name} ${where}`;
}

function doingText(subject: Subject): string {
  const { state, poses, resident, tick } = subject;
  const said = activityLine(poses.activity[resident]!);
  if (said !== null) return said;
  if (tick >= intAt(state, resident, RESIDENT_INT.driveLeaveTick) && tick < intAt(state, resident, RESIDENT_INT.driveParkTick)) return goesForIceCream(state, resident) ? "waiting in line" : "driving";
  return poses.speed[resident]! > 0 ? "walking" : "standing around";
}

export function headOf(subject: Subject, thought: ThoughtNow | null): HeadHud {
  const { state, resident } = subject;
  const place = state.map.places[intAt(state, resident, RESIDENT_INT.place)]!.name;
  return { id: resident, name: residentFirstName(state, resident), line: thought?.text ?? `${doingText(subject)}, ${isUnderWay(subject) ? "on the way to" : "at"} ${place}` };
}

function jobText({ state, resident, tick }: Subject): string {
  const work = intAt(state, resident, RESIDENT_INT.work);
  if (work !== NO_PLACE) {
    const { kind, sector, name } = state.map.places[work]!;
    const laidOff = (intAt(state, resident, RESIDENT_INT.flags) & FLAG.laidOff) !== 0;
    return `${jobTitleText(kind, sector, intAt(state, resident, RESIDENT_INT.jobTitle))} at ${name}${laidOff ? ", laid off while it is shut" : ""}`;
  }
  if (livesOffStory(state, resident)) return `self-employed: ${successionOf(state, roleOf(state, resident))!.what}`;
  const age = ageOf(state, resident, dayOf(tick, state.startHour));
  return age < JOB_AGE ? "too young to work" : age >= RETIRE_AGE ? "retired, on a pension" : "out of work";
}

function moneyText({ state, resident }: Subject): string {
  const flags = intAt(state, resident, RESIDENT_INT.flags);
  if ((flags & FLAG.broke) !== 0) return `broke, ${intAt(state, resident, RESIDENT_INT.joblessDays)} days without work`;
  return (flags & (FLAG.jobless | FLAG.laidOff)) !== 0 ? "no wage coming in" : "getting by";
}

function homeText({ state, resident }: Subject): string {
  const home = intAt(state, resident, RESIDENT_INT.home);
  const others = state.occupants[home]! - 1;
  return `${state.map.places[home]!.name}, ${others > 0 ? `with ${others} more` : "alone"}`;
}

function marksText({ state, resident, tick }: Subject): string | null {
  // Mourning is told by her clothes only once she has changed out of sight; the panel says it at once.
  const word = marksWord(state, resident, tick) | (isMourning(state, resident, tick) ? MARK.mourning : 0);
  // The cast holds: Object.keys lists exactly the table's keys.
  const shown = (Object.keys(MARK) as (keyof typeof MARK)[]).filter((mark) => (word & MARK[mark]) !== 0);
  return shown.length === 0 ? null : shown.map((mark) => MARK_WORDS[mark]).join(", ");
}

/** What one person is to another; the first that holds names the tie. */
type Tie = { word: string; holds(state: CityState, resident: number, other: number): boolean };

const FRIENDS: readonly Tie[] = [
  { word: "partner", holds: (state, resident, other) => intAt(state, resident, RESIDENT_INT.partner) === other },
  { word: "parent", holds: (state, resident, other) => intAt(state, resident, RESIDENT_INT.parent) === other },
  { word: "child", holds: (state, resident, other) => intAt(state, other, RESIDENT_INT.parent) === resident },
  { word: "housemate", holds: (state, resident, other) => intAt(state, resident, RESIDENT_INT.home) === intAt(state, other, RESIDENT_INT.home) },
  { word: "chatting", holds: (state, resident, other) => intAt(state, resident, RESIDENT_INT.companion) === other },
  { word: "workmate", holds: (state, resident, other) => intAt(state, resident, RESIDENT_INT.work) !== NO_PLACE && intAt(state, resident, RESIDENT_INT.work) === intAt(state, other, RESIDENT_INT.work) },
];

const ENEMIES: readonly Tie[] = [
  { word: "fighting", holds: (state, resident, other) => intAt(state, resident, RESIDENT_INT.fightPartner) === other },
  { word: "fought", holds: hasFought },
];

/** Whether `resident`'s life log still holds a fight with `other`. */
function hasFought(state: CityState, resident: number, other: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.history;
  const name = residentName(state, other);
  for (let line = 0; line < Math.min(LOG_LINES, intAt(state, resident, RESIDENT_INT.historyHead)); line++) {
    const at = base + line * HISTORY_FIELDS;
    if (state.ints[at + HISTORY_FIELD.code] === EVENT_CODE.fought && state.ints[at + HISTORY_FIELD.subject] === name) return true;
  }
  return false;
}

function tiesNear({ state, poses, resident }: Subject, ties: readonly Tie[]): string {
  const near: string[] = [];
  for (let other = 0; other < poses.count && near.length < NAMES_SHOWN; other++) {
    if (other === resident || poses.shown[other] === 0 || intAt(state, other, RESIDENT_INT.species) !== SPECIES.person) continue;
    if ((poses.x[other]! - poses.x[resident]!) ** 2 + (poses.z[other]! - poses.z[resident]!) ** 2 > NEAR_M * NEAR_M) continue;
    const tie = ties.find((candidate) => candidate.holds(state, resident, other));
    if (tie !== undefined) near.push(`${residentNameText(state, other)} (${tie.word})`);
  }
  return near.length === 0 ? NO_ONE : near.join(", ");
}

function stayText(subject: Subject): string {
  const { state, resident } = subject;
  const place = state.map.places[intAt(state, resident, RESIDENT_INT.place)]!.name;
  const until = clockAt(state, intAt(state, resident, RESIDENT_INT.nextDecisionTick));
  return isUnderWay(subject) ? `reaches ${place} at ${clockAt(state, intAt(state, resident, RESIDENT_INT.arriveTick))}, there until ${until}` : `at ${place} until ${until}`;
}

function shiftText({ state, resident }: Subject): string | null {
  const work = intAt(state, resident, RESIDENT_INT.work);
  if (work === NO_PLACE || (intAt(state, resident, RESIDENT_INT.flags) & FLAG.laidOff) !== 0) return null;
  return `shift from ${fmtClock12(shiftStartOf(state, resident) * MINUTES_PER_GAME_HOUR)} at ${state.map.places[work]!.name}`;
}

/** The story she has or learns, and with whom. */
function storyText({ state, resident }: Subject): string | null {
  const role = roleOf(state, resident);
  const learns = learnsOf(state, resident);
  const what = (story: number): string => successionOf(state, story)?.what ?? "a story";
  if (learns !== NO_PLACE) return `learning ${what(learns)}${withWhom(state, holderOf(state, learns), "from")}`;
  if (role === NO_PLACE || successionOf(state, role) === null) return null;
  return `has ${what(role)}${withWhom(state, learnerOf(state, role), "and is teaching")}`;
}

function withWhom(state: CityState, other: number, how: string): string {
  return other === NO_PLACE ? "" : ` ${how} ${residentNameText(state, other)}`;
}

/** Where she stands on the pirate radio; whoever does the show, what it is. */
function radioText({ state, resident, tick }: Subject): string | null {
  const role = radioRole(state);
  if (role === NO_PLACE) return null;
  if (tells(state, resident, role)) return `plays ${showWords(state, resident)}`;
  const host = holderOf(state, role);
  const side = host === NO_PLACE ? 0 : sideOf(state, resident, host, dayOf(tick, state.startHour));
  return side === 0 ? null : side > 0 ? "for it" : "against it: it costs sleep";
}

function appointmentText({ state, resident, tick }: Subject): string | null {
  const slot = newAppointmentSlot();
  if (!nextAppointment(state, resident, tick, slot) || dayOf(slot.arriveTick, state.startHour) !== dayOf(tick, state.startHour)) return null;
  return `${PURPOSE_LABELS[slot.purpose]!} at ${clockAt(state, slot.arriveTick)}, ${state.map.places[slot.place]!.name}`;
}

/** One bar: its name and how full it is, 0..1. */
export type LevelReader = { label: string; read(subject: Subject): number };

/** What an animal of the cast has a word for among them: it has no job, no money and no stories. */
const ANIMAL_LEVELS: ReadonlySet<string> = new Set([NEED_LABELS[NEED.rest]!, NEED_LABELS[NEED.food]!]);
const ANIMAL_FACTS: ReadonlySet<string> = new Set(["Feels", "Why", "Doing", "Shows"]);

/** The panel's bars, facts and plan lines: a new thing to know about a person is one line in one of these. */
export const LEVELS: readonly LevelReader[] = [
  ...NEED_LABELS.map((label, need) => ({ label, read: ({ needs }: Subject) => needs[need]! })),
  { label: "Stress", read: ({ state, resident, tick }) => stressOf(state, resident, tick) },
  { label: "Drunk", read: ({ state, resident, tick }) => drunkOf(state, resident, tick) },
  { label: "Weight", read: ({ state, resident }) => weightOf(state, resident) },
  { label: "Strength", read: ({ state, resident }) => strengthOf(state, resident) },
  { label: "Fitness", read: ({ state, resident }) => fitnessOf(state, resident) },
  ...Object.entries(TRAIT).map(([trait, code]) => ({ label: trait, read: ({ state, resident }: Subject) => traitOf(state, resident, code) })),
];

const FACTS: readonly { label: string; read(subject: Subject): string | null }[] = [
  { label: "Feels", read: ({ state, resident, tick }) => MOOD_WORDS[moodOf(state, resident, tick)]! },
  { label: "Why", read: whyText },
  { label: "Doing", read: doingText },
  { label: "Shows", read: marksText },
  { label: "Job", read: jobText },
  { label: "Story", read: storyText },
  { label: "Midnight radio", read: radioText },
  { label: "Money", read: moneyText },
  { label: "Home", read: homeText },
  { label: "Friends near", read: (subject) => tiesNear(subject, FRIENDS) },
  { label: "Enemies near", read: (subject) => tiesNear(subject, ENEMIES) },
];

const PLANS: readonly ((subject: Subject) => string | null)[] = [stayText, shiftText, appointmentText];

/** Why what she does is not the option that scored best (`taken`: which of `options` it is, -1 for none); null when it is. */
function verdictOf({ state, resident, tick: now }: Subject, options: readonly WeighedOption[], taken: number): string | null {
  if (taken === 0) return null;
  if (isOnWhim(state, resident)) return "On a whim: it was Needle's idea";
  const purpose = purposeNow(state, resident);
  const isSentHome = purpose === NEED.rest && intAt(state, resident, RESIDENT_INT.pathCount) > 0;
  // Nobody weighs these: a grown-up takes the small child she is out with home, and the child goes along.
  if (isSentHome && (intAt(state, resident, RESIDENT_INT.charge) !== NO_PLACE || ageOf(state, resident, dayOf(now, state.startHour)) < ALONE_AGE)) return "The small child is taken home";
  if (isSentHome && areChildrenAlone(state, intAt(state, resident, RESIDENT_INT.home), now, resident)) return "Small children are alone at home";
  // Whoever drives the same way takes her along (`offerSeats`, `shareTheWay`): she weighed nothing.
  if (intAt(state, resident, RESIDENT_INT.carOwner) !== NO_PLACE && carSeatOf(state, resident) !== SEAT_DRIVER) return "Got a ride: somebody was driving the same way";
  if (isSentHome && options.length > 0) {
    const best = options[0]!;
    const from = intAt(state, resident, RESIDENT_INT.fromPlace);
    const tick = lastDecisionTick(state, resident);
    if (isEveningIn(state, resident, tick)) return "Their evening in together: home for it";
    if (isTooLateFor(state, resident, tick, from, best.place, best.purpose)) return `${optionName(best)} won, but it was too late for it: home before bedtime`;
    if (tick >= homeLeaveTick(state, resident, from, tick, tick)) return "Bedtime";
    if (isDogWaiting(state, intAt(state, resident, RESIDENT_INT.home), tick)) return "The dog has been in for hours: home to it";
    // She would have stayed on where she was; only a place that shut or filled up sends her home from it.
    if (best.place === from) return `${optionName(best)} won, but ${state.map.places[best.place]!.name} had shut or was full: home`;
    if (state.index.kindOf[from] === PLACE_KIND.shop) return "Done shopping, and nothing else was worth the walk: home";
  }
  if (purpose === NEED.food && intAt(state, resident, RESIDENT_INT.pathCount) === 0 && intAt(state, resident, RESIDENT_INT.place) === intAt(state, resident, RESIDENT_INT.home)) return "Hungry: a meal at home comes first";
  // A shift that is due is not weighed against anything, though work may be among the options.
  if (purpose === NEED.work) return "The shift was due";
  if (taken > 0) return "Weighed again now the first line wins: things have moved on, or there was no way there";
  if (purpose >= NEED_COUNT) return roleOf(state, resident) !== NO_PLACE || learnsOf(state, resident) !== NO_PLACE ? "An appointment was due" : "Something happened";
  return "Nothing was worth leaving for";
}

/** Everything the panel says of `subject`; `options` is `weighLastDecision`'s answer for her last decision. */
export function mindOf(subject: Subject, options: readonly WeighedOption[], needle: MindNeedleHud | null): MindHud {
  const { state, resident, tick } = subject;
  const place = intAt(state, resident, RESIDENT_INT.place);
  const purpose = purposeNow(state, resident);
  const taken = options.findIndex((option) => option.purpose === purpose && option.place === place);
  return {
    id: resident,
    title: `${knownAs(state, resident)}, ${ageOf(state, resident, dayOf(tick, state.startHour))}`,
    levels: LEVELS.map(({ label, read }) => ({ label, level: Math.round(read(subject) * 100) / 100 })),
    facts: FACTS.flatMap(({ label, read }) => {
      const text = read(subject);
      return text === null ? [] : [{ label, text }];
    }),
    plan: PLANS.flatMap((read) => read(subject) ?? []),
    feed: historyLines(state, resident).slice(0, FEED_SHOWN),
    verdict: verdictOf(subject, options, taken),
    options: options.slice(0, OPTIONS_SHOWN).map((option, at) => ({
      text: optionText(state, option),
      score: Math.round(option.score * 100),
      chosen: at === taken,
    })),
    needle,
  };
}

/** Everything the panel says of a cat or dog of the cast: whose or what it is, and of a person's lines the ones that hold for it. */
export function animalMind(subject: Subject): MindHud {
  const { state, resident } = subject;
  const known = FACTS.flatMap(({ label, read }) => {
    const text = ANIMAL_FACTS.has(label) ? read(subject) : null;
    return text === null ? [] : [{ label, text }];
  });
  const home = state.map.places[intAt(state, resident, RESIDENT_INT.home)]!.name;
  return {
    id: resident,
    title: residentNameText(state, resident),
    levels: LEVELS.filter(({ label }) => ANIMAL_LEVELS.has(label)).map(({ label, read }) => ({ label, level: Math.round(read(subject) * 100) / 100 })),
    facts: [{ label: "Is", text: castDescription(state, resident) }, ...known, { label: "Lives at", text: home }],
    plan: [stayText(subject)],
    feed: historyLines(state, resident).slice(0, FEED_SHOWN),
    verdict: null,
    options: [],
    needle: null,
  };
}

/** Whether resident `resident` is one of the cast's cats and dogs. */
export function isAnimal(state: CityState, resident: number): boolean {
  return intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person;
}

/** Whether resident `resident` is a living person: the only ones with a mind to show. */
export function hasMind(state: CityState, resident: number): boolean {
  return intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.species) === SPECIES.person;
}
