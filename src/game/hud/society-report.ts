import { workOutNeeds } from "../ai/civilians/civilian-body.ts";
import { dayOf, hourOfDay } from "../ai/civilians/civilian-clock.ts";
import {
  FLAG,
  HISTORY_FIELD,
  HISTORY_FIELDS,
  JOB_AGE,
  LOG_LINES,
  NEED_COUNT,
  NEVER_TICK,
  NO_PLACE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  RETIRE_AGE,
  SPECIES,
  EVENT_KIND,
  TICKS_PER_GAME_HOUR,
} from "../ai/civilians/civilian-constants.ts";
import { historyText, moodOf, residentNameText } from "../ai/civilians/civilian-mood.ts";
import { EVENT_CODE, MOOD_WORDS, PURPOSE_LABELS, VISIT_BASE } from "../ai/civilians/civilian-names.ts";
import { ageOf, isHomeless, isRunDown, residentName, type CityState } from "../ai/civilians/civilian-state.ts";
import { isGettingAway } from "../ai/civilians/society-chase.ts";
import { isOnTowDuty } from "../ai/civilians/society-tow.ts";
import { ACTIVITIES } from "../ai/civilians/resident-spine.ts";
import { isAsleep } from "../ai/civilians/society-awake.ts";
import { isWanted } from "../ai/civilians/society-crime.ts";
import { isAway } from "../ai/civilians/society-custody.ts";
import { NEED_LABELS, clockAt, type LevelHud } from "./mind-readers.ts";
import type { NeedleHud } from "./needle-report.ts";
import type { RankingHud } from "./people-stats.ts";

type CountHud = { label: string; count: number };

/** The society at one tick, as the debug panel shows it. `whereabouts` adds up to `alive`; an event is whose it is and what the line says. */
export type SocietyHud = {
  day: number;
  alive: number;
  whereabouts: CountHud[];
  law: CountHud[];
  needs: LevelHud[];
  moods: CountHud[];
  chosen: CountHud[];
  today: CountHud[];
  events: { resident: number; text: string }[];
  needle: NeedleHud | null;
  /** Whom the player has lined up by a stat, null while he has not. */
  ranking: RankingHud | null;
};

const LISTED = 4;
const EVENTS_SHOWN = 6;

type Group = { label: string; holds(state: CityState, resident: number, tick: number): boolean };

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function isInside(state: CityState, resident: number, field: number, tick: number): boolean {
  return tick >= intAt(state, resident, RESIDENT_INT.arriveTick) && intAt(state, resident, RESIDENT_INT.place) === intAt(state, resident, field);
}

/** Where people are: the first that holds counts a person, and the last holds of anybody, so everyone alive is counted once. */
const WHEREABOUTS: readonly Group[] = [
  { label: "in the hospital", holds: isRunDown },
  { label: "in regional jail", holds: isAway },
  { label: "in the cells", holds: (state, resident) => (intAt(state, resident, RESIDENT_INT.flags) & FLAG.custody) !== 0 },
  { label: "getting away by car", holds: isGettingAway },
  { label: "out with the tow truck", holds: (state, resident, tick) => isOnTowDuty(state, resident, tick) },
  { label: "out with the street sweeper", holds: (state, resident, tick) => isOnTowDuty(state, resident, tick, EVENT_KIND.sweepOut) },
  { label: "out with the ice cream truck", holds: (state, resident, tick) => isOnTowDuty(state, resident, tick, EVENT_KIND.iceOut) },
  { label: "out with her own tow truck", holds: (state, resident, tick) => isOnTowDuty(state, resident, tick, EVENT_KIND.repoOut) },
  { label: ACTIVITIES.asleep.words, holds: isAsleep },
  { label: "at home", holds: (state, resident, tick) => isInside(state, resident, RESIDENT_INT.home, tick) },
  { label: "at work", holds: (state, resident, tick) => isInside(state, resident, RESIDENT_INT.work, tick) },
  { label: "on the way", holds: (state, resident, tick) => tick < intAt(state, resident, RESIDENT_INT.arriveTick) },
  { label: "out", holds: () => true },
];

const isOfWorkingAge = (state: CityState, resident: number, tick: number): boolean => {
  const age = ageOf(state, resident, dayOf(tick, state.startHour));
  return age >= JOB_AGE && age < RETIRE_AGE;
};

/** Who is in trouble, or has been: everyone in as many of these as hold. */
const TROUBLE: readonly Group[] = [
  { label: "wanted by the police", holds: isWanted },
  { label: "with a record", holds: (state, resident) => intAt(state, resident, RESIDENT_INT.holds) > 0 },
  { label: "without a job", holds: (state, resident, tick) => isOfWorkingAge(state, resident, tick) && intAt(state, resident, RESIDENT_INT.work) === NO_PLACE },
  { label: "without a home", holds: isHomeless },
];

/** The day's news by the life log's codes; the dead are counted apart, since they keep no log. */
const TODAY: readonly { label: string; code: number; also?: number }[] = [
  { label: "born", code: EVENT_CODE.born },
  { label: "moved in", code: EVENT_CODE.arrived },
  { label: "got a job", code: EVENT_CODE.gotJob },
  { label: "lost a job", code: EVENT_CODE.fired, also: EVENT_CODE.sackedAway },
  { label: "promoted", code: EVENT_CODE.promoted },
  { label: "retired", code: EVENT_CODE.retired },
  { label: "arrested", code: EVENT_CODE.arrested },
  { label: "let out", code: EVENT_CODE.released },
  { label: "warned", code: EVENT_CODE.jaywalkWarned },
  { label: "fined", code: EVENT_CODE.jaywalkFined },
];

type Entry = { resident: number; tick: number; code: number; subject: number };

/** Everything the society's logs hold of today, tallied in one pass over the rows. */
class DayTally {
  readonly today = new Int32Array(VISIT_BASE);
  readonly chosen = new Int32Array(PURPOSE_LABELS.length);
  /** Names, not rows: a newcomer may have the dead one's row, and a family mourns one person many times. */
  readonly dead = new Set<number>();
  readonly latest: Entry[] = [];

  read(state: CityState, resident: number, dayStart: number, hourStart: number): void {
    const base = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.history;
    const lines = Math.min(LOG_LINES, intAt(state, resident, RESIDENT_INT.historyHead));
    for (let line = 0; line < lines; line++) {
      const at = base + line * HISTORY_FIELDS;
      const code = state.ints[at + HISTORY_FIELD.code]!;
      const tick = state.ints[at + HISTORY_FIELD.tick]!;
      const subject = state.ints[at + HISTORY_FIELD.subject]!;
      if (code >= VISIT_BASE) {
        if (tick >= hourStart) this.chosen[code - VISIT_BASE]!++;
        continue;
      }
      if (tick >= dayStart) this.today[code]!++;
      if (tick >= dayStart && code === EVENT_CODE.lostSomeone) this.dead.add(subject);
      this.keepLatest(tick, resident, code, subject);
    }
  }

  private keepLatest(tick: number, resident: number, code: number, subject: number): void {
    if (this.latest.length === EVENTS_SHOWN && tick <= this.latest[EVENTS_SHOWN - 1]!.tick) return;
    const at = this.latest.findIndex((entry) => entry.tick < tick);
    this.latest.splice(at < 0 ? this.latest.length : at, 0, { resident, tick, code, subject });
    if (this.latest.length > EVENTS_SHOWN) this.latest.pop();
  }
}

/** The `LISTED` highest of `counts`, zeroes left out. */
function highest(counts: Int32Array, labels: readonly string[]): CountHud[] {
  return Array.from(counts, (count, at) => ({ label: labels[at]!, count }))
    .filter((entry) => entry.count > 0)
    .sort((first, second) => second.count - first.count)
    .slice(0, LISTED);
}

/** Reads every row of `state` once. Pure in the rows and `tick`, so a guest's copy of the society says what the host's does; `needle` is this machine's own. */
export function societyReport(state: CityState, tick: number, needle: NeedleHud | null): SocietyHud {
  const hourStart = tick - (tick % TICKS_PER_GAME_HOUR);
  const dayStart = hourStart - hourOfDay(tick, state.startHour) * TICKS_PER_GAME_HOUR;
  const counts = new Int32Array(WHEREABOUTS.length);
  const trouble = new Int32Array(TROUBLE.length);
  const moods = new Int32Array(MOOD_WORDS.length);
  const needs = new Float32Array(NEED_COUNT);
  const sums = new Float64Array(NEED_COUNT);
  const tally = new DayTally();
  let alive = 0;
  for (let resident = 0; resident < state.capacity; resident++) {
    if (intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) continue;
    if (intAt(state, resident, RESIDENT_INT.alive) === 0) {
      // Only a row someone died in waits for a decision that never comes; one never lived in is all zeroes.
      if (intAt(state, resident, RESIDENT_INT.nextDecisionTick) === NEVER_TICK && intAt(state, resident, RESIDENT_INT.departTick) >= dayStart) tally.dead.add(residentName(state, resident));
      continue;
    }
    alive++;
    counts[WHEREABOUTS.findIndex((where) => where.holds(state, resident, tick))]!++;
    for (let at = 0; at < TROUBLE.length; at++) if (TROUBLE[at]!.holds(state, resident, tick)) trouble[at]!++;
    moods[moodOf(state, resident, tick)]!++;
    workOutNeeds(state, resident, tick, needs);
    for (let need = 0; need < NEED_COUNT; need++) sums[need] = sums[need]! + needs[need]!;
    tally.read(state, resident, dayStart, hourStart);
  }
  return {
    day: dayOf(tick, state.startHour),
    alive,
    whereabouts: WHEREABOUTS.map(({ label }, at) => ({ label, count: counts[at]! })),
    law: TROUBLE.map(({ label }, at) => ({ label, count: trouble[at]! })),
    needs: NEED_LABELS.map((label, need) => ({ label, level: Math.round((sums[need]! / Math.max(1, alive)) * 100) / 100 })),
    moods: highest(moods, MOOD_WORDS),
    chosen: highest(tally.chosen, PURPOSE_LABELS),
    today: [...TODAY.map(({ label, code, also }) => ({ label, count: tally.today[code]! + (also === undefined ? 0 : tally.today[also]!) })), { label: "died", count: tally.dead.size }],
    events: tally.latest.map(({ resident, tick: at, code, subject }) => ({ resident, text: `${clockAt(state, at)} ${residentNameText(state, resident)} ${historyText(state, code, subject)}` })),
    needle,
    ranking: null,
  };
}
