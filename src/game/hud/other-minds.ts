import { ACTIVITY, activityLine } from "../ai/civilians/civilian-activity.ts";
import { NEVER_TICK } from "../ai/civilians/civilian-constants.ts";
import { residentNameText } from "../ai/civilians/civilian-mood.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { HUNGRY_AFTER_TICKS, WALK_EVERY_TICKS } from "../ai/civilians/dog-homes.ts";
import { DOG, dogName, NOBODY, ownerPlayer, STREET } from "../ai/civilians/dog-table.ts";
import { officerText, policeWork } from "../ai/openworld-auto/cop-words.ts";
import { COP_RUN_SPEED } from "../ai/openworld-crime/crime-constants.ts";
import { COP_MODE } from "../ai/openworld-crime/foot-cops.ts";
import { clockAt, NO_ONE, type LevelHud, type MindHud } from "./mind-readers.ts";

/** What the law knows of a foot cop beside his pose: whom he deals with (`FootLaw.dealsWith`), and what he is on (`COP_MODE`) with which other cops; `duty` is null on a guest's machine, which is not told. */
export type CopFile = { suspect: { subject: number; jaywalk: boolean } | null; duty: { mode: number; partners: number[] } | null };

const DUTIES: Readonly<Record<keyof typeof COP_MODE, string>> = {
  patrol: "on patrol, walking the beat",
  respond: "on the way to a call",
  grip: "making an arrest",
  returning: "done with a call, back to the beat",
  off: "off duty",
  escort: "taking somebody in",
  down: "knocked down",
  riding: "in the patrol car",
  tackle: "bringing down somebody who runs",
  climb: "climbing after somebody",
  roof: "after somebody over the roofs",
  inside: "in a house after somebody",
  gettingOut: "getting out of the patrol car",
  rising: "getting up off the street",
};
// The cast holds: Object.keys lists exactly the table's keys.
const DUTY_WORDS = (Object.keys(COP_MODE) as (keyof typeof COP_MODE)[]).map((mode) => DUTIES[mode]);

/** The panel of somebody who weighs nothing: no options, no plan, no Needle. A fact that is null is not shown. */
function plainMind(title: string, levels: LevelHud[], facts: Record<string, string | null>): MindHud {
  const known = Object.entries(facts).flatMap(([label, text]) => (text === null ? [] : [{ label, text }]));
  return { id: NOBODY, title, levels, facts: known, plan: [], feed: [], verdict: null, options: [], needle: null };
}

/** What the game knows of foot cop `cop`, drawn as `cops` has him. */
export function copMind(state: CityState, cops: CrowdPoses, cop: number, { suspect, duty }: CopFile): MindHud {
  const activity = cops.activity[cop]!;
  const speed = cops.speed[cop]!;
  return plainMind(officerText(state, cops, cop), [], {
    Duty: duty === null ? null : DUTY_WORDS[duty.mode]!,
    With: policeWork(state, suspect, activity) ?? NO_ONE,
    Doing: activityLine(activity) ?? (speed >= COP_RUN_SPEED ? "running" : speed > 0 ? "walking" : "standing"),
    "On the same case": duty === null || duty.partners.length === 0 ? null : duty.partners.map((partner) => officerText(state, cops, partner)).join(", "),
    Condition: activity === ACTIVITY.hit ? "has just taken a blow" : "unhurt",
  });
}

/** What the game knows of the city's dog `dog` (`DogTable`), drawn as body `state.capacity + dog` of `poses`. */
export function dogMind(state: CityState, poses: CrowdPoses, dog: number, tick: number): MindHud {
  const { dogs } = state;
  const body = state.capacity + dog;
  const owner = dogs.get(dog, DOG.owner);
  const isStray = owner === STREET;
  const out = dogs.get(dog, DOG.out);
  const fed = dogs.get(dog, DOG.fedTick);
  const walked = dogs.get(dog, DOG.walkedTick);
  const friend = dogs.get(dog, DOG.friend);
  const hurt = dogs.get(dog, DOG.hurtTick);
  const share = (since: number, every: number): number => Math.max(0, Math.min(1, (tick - since) / every));
  const nameOf = (who: number): string => (ownerPlayer(who) >= 0 ? "a player" : residentNameText(state, who));
  const level = isStray ? { label: "Hungry", level: share(fed, HUNGRY_AFTER_TICKS) } : { label: "Wants a walk", level: out === NOBODY ? share(walked, WALK_EVERY_TICKS) : 0 };
  return plainMind(dogName(dogs.get(dog, DOG.name)), [level], {
    Owner: isStray ? "nobody, a stray" : nameOf(owner),
    Home: owner >= 0 ? state.map.places[dogs.get(dog, DOG.home)]!.name : null,
    Doing: activityLine(poses.activity[body]!) ?? (poses.speed[body]! > 0 ? "trotting along" : "resting"),
    "Out with": out !== NOBODY ? `${nameOf(out)}, ${dogs.get(dog, DOG.leashed) === 1 ? "on the leash" : "off the leash"}` : dogs.get(dog, DOG.loose) === 1 ? "nobody: it got loose and goes home by itself" : null,
    // Before the city's first tick stands a drawn start, no walk or meal anybody gave it.
    "Last walk": isStray || walked < 0 ? null : clockAt(state, walked),
    "Last fed": !isStray || fed < 0 ? null : clockAt(state, fed),
    Friend: isStray && friend !== NOBODY ? `${nameOf(friend)}, who has fed it ${dogs.get(dog, DOG.trust)} times` : null,
    Condition: hurt === NEVER_TICK ? "well" : `knocked down at ${clockAt(state, hurt)}`,
  });
}
