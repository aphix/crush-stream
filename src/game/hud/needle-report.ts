import type { NeedleAsk, ThoughtNow } from "../present/minds/ask-log.ts";
import type { CrowdMinds } from "../present/minds/crowd-minds.ts";
import { VERDICT, VERDICT_WORDS } from "../present/minds/thought-tools.ts";
import { IDEA_ANSWER } from "../ai/civilians/society-ideas.ts";

/** Needle's part in the society panel: whether it can answer and why not, its totals, and its latest asks. */
export type NeedleHud = { status: string; totals: string; asks: NeedleAsk[] };

/** Needle's part in one person's mind: her thought and whose it is, its idea for her next step, and the newest ask of each kind about her. */
export type MindNeedleHud = { status: string; thought: ThoughtNow | null; idea: ThoughtNow | null; asks: NeedleAsk[] };

const ASKS_SHOWN = 5;

/** The middle time (s) of the asks that were answered; null when none was. */
function medianSeconds(asks: readonly NeedleAsk[]): number | null {
  const times = asks.flatMap((ask) => (ask.answer === null ? [] : [ask.seconds])).sort((first, second) => first - second);
  return times.length === 0 ? null : (times[Math.floor((times.length - 1) / 2)]! + times[Math.floor(times.length / 2)]!) / 2;
}

function totalsText(minds: CrowdMinds): string {
  const { asked, verdicts, log, ideas } = minds;
  const refused = VERDICT_WORDS.flatMap((word, verdict) => (verdict === VERDICT.taken || verdicts[verdict] === 0 ? [] : [`${verdicts[verdict]} ${word}`]));
  const median = medianSeconds(log.asks);
  const took = median === null ? [] : [`median ${median.toFixed(1)} s`];
  const { answers } = ideas;
  const hadIdeas = `ideas: ${ideas.asked} asked, ${answers[IDEA_ANSWER.agreed]} agreed, ${answers[IDEA_ANSWER.took]} taken`;
  return [`thoughts: ${asked} asked`, `${verdicts[VERDICT.taken]} taken, ${log.differed} unlike the rules`, ...refused, hadIdeas, ...took].join(" · ");
}

export function needleReport(minds: CrowdMinds, status: string): NeedleHud {
  return { status, totals: totalsText(minds), asks: minds.log.asks.slice(0, ASKS_SHOWN) };
}

export function needleOn(minds: CrowdMinds, status: string, resident: number): MindNeedleHud {
  return { status, thought: minds.thoughtNow(resident), idea: minds.ideaNow(resident), asks: minds.log.latestOf(resident) };
}
