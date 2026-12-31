import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { LOOK } from "../civilians/civilian-crowd-constants.ts";
import { residentNameText } from "../civilians/civilian-mood.ts";
import { officerName } from "../civilians/civilian-names.ts";
import type { CityState } from "../civilians/civilian-state.ts";
import type { CrowdPoses } from "../civilians/crowd-poses.ts";
import { CASE_KIND } from "../openworld-crime/case-table.ts";
import { offenceOf, offenceText } from "../civilians/society-custody.ts";

/** Foot cop `cop`'s name, by what he or she is drawn as. */
export function officerText(state: CityState, cops: CrowdPoses, cop: number): string {
  return `Officer ${officerName(state.seed, cop, ((cops.look[cop]! >>> LOOK.womanShift) & 1) === 1)}`;
}

/** What a foot cop who does `activity` is about with `suspect` (`FootLaw.dealsWith`), whom and what for; null when he deals with nobody. */
export function policeWork(state: CityState, suspect: { subject: number; kind: number } | null, activity: number): string | null {
  if (suspect === null) return null;
  const verb = activity === ACTIVITY.escorting ? "leading away" : activity === ACTIVITY.arresting ? "arresting" : "talking to";
  // A player is no resident: the city holds no name of his and no offence.
  if (suspect.subject < 0) return `${verb} a player`;
  return `${verb} ${residentNameText(state, suspect.subject)} ${suspect.kind === CASE_KIND.jaywalk ? "about crossing against the light" : suspect.kind === CASE_KIND.asked ? "about what people say" : `for ${offenceText(offenceOf(state, suspect.subject))}`}`;
}
