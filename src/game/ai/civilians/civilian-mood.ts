import { SEAT_DRIVER } from "../../vehicle/car-seats.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import {
  AFRAID_FEAR,
  CAST_NAME_BASE,
  FLAG,
  HISTORY_FIELD,
  HISTORY_FIELDS,
  LOG_LINES,
  MOOD_NEED_LEVEL,
  NEED_COUNT,
  NO_PLACE,
  PURPOSE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SPECIES,
  TICKS_PER_GAME_HOUR,
} from "./civilian-constants.ts";
import { CAST } from "./civilian-cast.ts";
import { goesForIceCream } from "./ice-cream-line.ts";
import { goesByBus } from "./society-bus.ts";
import { carSeatOf } from "./society-cars.ts";
import {
  BUS_WORD,
  DRIVING_WORD,
  RIDING_WORD,
  EVENT_CODE,
  KIND_WORDS,
  MOOD,
  MOOD_WORDS,
  NEED_MOODS,
  moodHold,
  moodOfCode,
  PURPOSE_LABELS,
  PURPOSE_LOG_TEXT,
  VISIT_BASE,
  firstNameText,
  fullNameText,
  jobTitleText,
  packedNameText,
} from "./civilian-names.ts";
import { purposeNow } from "./civilian-leg.ts";
import { nameOfSubject, roleOf, roleOfSubject, successionOf, type Succession } from "./civilian-roles.ts";
import { ageOf, isRunDown, type CityState } from "./civilian-state.ts";
import { dogName } from "./dog-table.ts";
import { findLogLine, signCause, signsSeen, signWords } from "./feed-signs.ts";
import { isAway, offenceText } from "./society-custody.ts";
import { isOutOfDoors } from "./society-venues.ts";
import { isExpecting, isMourning } from "./society-family.ts";
import { topNeed } from "./needs.ts";
import { GROUP, groupOf } from "./society-groups.ts";
import { stressOf, workOutNeeds } from "./civilian-body.ts";
import { phoneWords } from "./society-phone.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";

/** Stress from this level on shows: the quarrelsome are annoyed by everything, the others worry. */
const STRESS_SHOWS = 0.7;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** The needs `moodOf` works out: its own, since a decision asks after friends' moods between working out its needs and keeping them. */
const needsNow = new Float32Array(NEED_COUNT);

/** "nowhere" for none, and for a number in a peer's life log that is no place. */
export function placeName(state: CityState, place: number): string {
  return state.map.places[place]?.name ?? "nowhere";
}

/** A resident's mood word's index (`MOOD`): hurt in hospital, the latest event's while it lasts, afraid out on the street at a feared door when she is one to be (inside, or for the calm, it is only a corner to go round), the mood of someone near the end of their rope, an urgent need's, else by where they are. A pure function of the row and the time. */
export function moodOf(state: CityState, resident: number, tick: number): number {
  const flags = intAt(state, resident, RESIDENT_INT.flags);
  if (flags & FLAG.hurt) return MOOD.hurt;
  const walking = tick < intAt(state, resident, RESIDENT_INT.arriveTick) && intAt(state, resident, RESIDENT_INT.pathCount) > 0;
  const place = intAt(state, resident, walking ? RESIDENT_INT.fromPlace : RESIDENT_INT.place);
  const code = intAt(state, resident, RESIDENT_INT.moodEvent);
  if (code !== EVENT_CODE.none && tick - intAt(state, resident, RESIDENT_INT.moodTick) < moodHold(code) && moodOfCode(code) !== -1) return moodOfCode(code);
  const outside = walking || isOutOfDoors(state, resident);
  if (outside && state.fear[state.index.doorNode[place]!]! * traitOf(state, resident, TRAIT.neuroticism) >= AFRAID_FEAR) return MOOD.afraid;
  workOutNeeds(state, resident, tick, needsNow);
  if (stressOf(state, resident, tick, needsNow) >= STRESS_SHOWS) return traitOf(state, resident, TRAIT.aggression) > traitOf(state, resident, TRAIT.neuroticism) ? MOOD.annoyed : MOOD.worried;
  const top = topNeed(needsNow, MOOD_NEED_LEVEL);
  if (top !== -1) return NEED_MOODS[top]!;
  if (state.index.kindOf[place] === PLACE_KIND.hangout) return MOOD.happy;
  return state.index.kindOf[place] === PLACE_KIND.work ? MOOD.busy : MOOD.fine;
}

export function residentFirstName(state: CityState, resident: number): string {
  return firstNameText(intAt(state, resident, RESIDENT_INT.gender), intAt(state, resident, RESIDENT_INT.firstName));
}

export function residentNameText(state: CityState, resident: number): string {
  return fullNameText(intAt(state, resident, RESIDENT_INT.gender), intAt(state, resident, RESIDENT_INT.firstName), intAt(state, resident, RESIDENT_INT.familyName));
}

/** Her name, behind the one her story is known by if it has one: "Rita Repo (Maria Price)". */
export function knownAs(state: CityState, resident: number): string {
  const name = residentNameText(state, resident);
  const stageName = successionOf(state, roleOf(state, resident))?.stageName;
  return stageName === undefined ? name : `${stageName} (${name})`;
}

/** What cat or dog `resident` of the cast is: "an orange cat". */
export function castDescription(state: CityState, resident: number): string {
  return CAST[intAt(state, resident, RESIDENT_INT.firstName) - CAST_NAME_BASE]?.description ?? "an animal";
}

/** The look-at line of a resident: "{name}, {age}, {job} at {workplace} - {purpose} -> {place}, feeling {mood}" (an animal: its kind in place of age and job; a child no job; in a fight no place; in hospital, so). */
export function civilianLine(state: CityState, resident: number, tick: number): string {
  const name = knownAs(state, resident);
  if (isRunDown(state, resident)) return `${name}, in the hospital - recovering, feeling ${MOOD_WORDS[MOOD.hurt]!}`;
  const mood = MOOD_WORDS[moodOf(state, resident, tick)]!;
  if (intAt(state, resident, RESIDENT_INT.flags) & FLAG.custody) {
    const days = dayOf(intAt(state, resident, RESIDENT_INT.nextDecisionTick), state.startHour) - dayOf(tick, state.startHour);
    if (isAway(state, resident)) return `${name}, away in the regional jail for ${days} more days`;
    return `${name}, in custody${days > 1 ? ` for ${days} more days` : days === 1 ? " until tomorrow" : ""}, feeling ${mood}`;
  }
  const legPurpose = purposeNow(state, resident);
  const inCar = !goesForIceCream(state, resident) && tick >= intAt(state, resident, RESIDENT_INT.driveLeaveTick) && tick < intAt(state, resident, RESIDENT_INT.driveParkTick);
  const purpose = inCar ? `${goesByBus(state, resident) ? BUS_WORD : carSeatOf(state, resident) === SEAT_DRIVER ? DRIVING_WORD : RIDING_WORD} for ${PURPOSE_LABELS[legPurpose]!}` : PURPOSE_LABELS[legPurpose]!;
  const group = groupOf(state, resident);
  const idea = group === null || group.lead === resident || group.kind !== GROUP.friends ? "" : `, ${residentFirstName(state, group.lead)}'s idea`;
  // A fight holds the walk she was on: its place is not where she fights.
  const destination = legPurpose === PURPOSE.fight ? "" : ` -> ${placeName(state, intAt(state, resident, RESIDENT_INT.place))}`;
  if (intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) return `${name}, ${castDescription(state, resident)} - ${purpose}${destination}, feeling ${mood}`;
  const age = ageOf(state, resident, dayOf(tick, state.startHour));
  const work = intAt(state, resident, RESIDENT_INT.work);
  const entry = work === NO_PLACE ? undefined : state.map.places[work]!;
  const job = entry === undefined ? "" : `, ${jobTitleText(entry.kind, entry.sector, intAt(state, resident, RESIDENT_INT.jobTitle))} at ${entry.name}`;
  const family = `${isExpecting(state, resident) ? ", expecting a baby" : ""}${isMourning(state, resident, tick) ? ", in mourning" : ""}`;
  return `${name}, ${age}${job}${family} - ${purpose}${idea}${destination}${phoneWords(state, resident, tick)}, feeling ${mood}`;
}

/** The subject of an `onWhim` line: where she went, and what for. */
export function whimSubject(state: CityState, place: number, purpose: number): number {
  return place + state.index.placeCount * purpose;
}

/** How the story a line's subject names is handed on; a peer's log may name none. */
function successionAt(state: CityState, subject: number): Succession | null {
  return successionOf(state, roleOfSubject(subject));
}

function storyWords(state: CityState, subject: number): string {
  return successionAt(state, subject)?.what ?? "a story";
}

export function historyText(state: CityState, code: number, subject: number): string {
  const place = () => placeName(state, subject);
  if (code >= VISIT_BASE) return `${PURPOSE_LOG_TEXT[code - VISIT_BASE]!} ${place()}`;
  switch (code) {
    case EVENT_CODE.arrived: return `moved into ${place()}`;
    case EVENT_CODE.born: return `was born to ${packedNameText(subject)}`;
    case EVENT_CODE.gotJob: return `got a job at ${place()}`;
    case EVENT_CODE.retired: return `retired from ${place()}`;
    case EVENT_CODE.fired: return `was fired from ${place()}`;
    case EVENT_CODE.promoted: return `was promoted at ${place()}`;
    case EVENT_CODE.relationship: return `started seeing ${packedNameText(subject)}`;
    case EVENT_CODE.breakup: return `broke up with ${packedNameText(subject)}`;
    case EVENT_CODE.married: return `married ${packedNameText(subject)}`;
    case EVENT_CODE.baby: return `had a baby: ${packedNameText(subject)}`;
    case EVENT_CODE.moved: return `moved to ${place()}`;
    case EVENT_CODE.injured: return "got hurt";
    case EVENT_CODE.cured: return "got better";
    case EVENT_CODE.knocked: return `was knocked down outside ${place()}`;
    case EVENT_CODE.backFromHospital: return "back from the hospital";
    case EVENT_CODE.workplaceClosed: return `${place()} shut down after the wreck`;
    case EVENT_CODE.workplaceReopened: return `back to work at ${place()}`;
    case EVENT_CODE.lostSomeone: return `lost ${packedNameText(subject)}`;
    case EVENT_CODE.familyKnocked: return `${packedNameText(subject)} was knocked down`;
    case EVENT_CODE.stoopWrecked: return `a car was wrecked into the stoop at ${place()}`;
    case EVENT_CODE.staticComplaint: return `the TV went to static again: ${packedNameText(subject)}'s radio`;
    case EVENT_CODE.heardShow: return `stayed up for ${packedNameText(subject)}'s radio show`;
    case EVENT_CODE.hungBanner: return `hung out a banner for ${packedNameText(subject)}'s radio`;
    case EVENT_CODE.pulledPlug: return `climbed up and pulled the plug on ${packedNameText(subject)}'s radio`;
    case EVENT_CODE.wasCutOff: return `was cut off mid-show by ${packedNameText(subject)}`;
    case EVENT_CODE.warnedRadio: return `warned ${packedNameText(subject)} that the police were coming`;
    case EVENT_CODE.laidLow: return `stayed off the air: ${packedNameText(subject)} brought a warning`;
    case EVENT_CODE.radioFined: return "got fined by the police: two nights off the air";
    case EVENT_CODE.toldOffChild: return `told ${packedNameText(subject)} off: the street lamps were on`;
    case EVENT_CODE.gotToldOff: return `got told off by ${packedNameText(subject)} for staying out after dark`;
    case EVENT_CODE.teaches: return `is teaching ${packedNameText(nameOfSubject(subject))} ${storyWords(state, subject)}`;
    case EVENT_CODE.learns: return `is learning ${storyWords(state, subject)} from ${packedNameText(nameOfSubject(subject))}`;
    case EVENT_CODE.toldAlone: return `${successionAt(state, subject)?.alone ?? "did it"} alone for the first time`;
    case EVENT_CODE.handedOn: return `handed ${storyWords(state, subject)} on to ${packedNameText(nameOfSubject(subject))}`;
    case EVENT_CODE.tookOver: return `took over ${storyWords(state, subject)} from ${packedNameText(nameOfSubject(subject))}`;
    case EVENT_CODE.tookUp: return `took up ${storyWords(state, subject)}: nobody else would`;
    case EVENT_CODE.carriedOn: return `carries on alone with ${storyWords(state, subject)}: nobody is left to teach it`;
    case EVENT_CODE.youngOne: return `took the place of ${packedNameText(subject)}, who died of old age`;
    case EVENT_CODE.backOnBus: return `got off the bus at ${place()}`;
    case EVENT_CODE.shoplifted: return `lifted something from ${place()}`;
    case EVENT_CODE.muggedSomeone: return subject < 0 ? "mugged someone" : `mugged ${packedNameText(subject)}`;
    case EVENT_CODE.brokeIntoCar: return `broke into a car outside ${place()}`;
    case EVENT_CODE.wasMugged: return `was mugged outside ${place()}`;
    case EVENT_CODE.carBrokenInto: return `had their car broken into outside ${place()}`;
    case EVENT_CODE.shopRobbed: return `${place()} was robbed`;
    case EVENT_CODE.reportedCrime: return `called the police about trouble outside ${place()}`;
    case EVENT_CODE.fledDanger: return `ran home from trouble outside ${place()}`;
    case EVENT_CODE.arrested: return `was arrested for ${offenceText(Math.floor(subject / state.index.placeCount))} outside ${placeName(state, subject % state.index.placeCount)}`;
    case EVENT_CODE.released: return "was let out of custody";
    case EVENT_CODE.fought: return `got into a fight with ${packedNameText(subject)}`;
    case EVENT_CODE.foughtStranger: return `squared up to a driver outside ${place()}`;
    case EVENT_CODE.foughtWalker: return `turned on someone who shoved them outside ${place()}`;
    case EVENT_CODE.jaywalkWarned: return "got a warning from the police for crossing against the light";
    case EVENT_CODE.toldPolice: return `called the police about ${subject < 0 ? "a stranger" : packedNameText(subject)}`;
    case EVENT_CODE.questioned: return "was asked by the police about what people say";
    case EVENT_CODE.jaywalkFined: return "was fined for crossing against the light again";
    case EVENT_CODE.sawDanger: return `saw trouble outside ${place()}`;
    case EVENT_CODE.calledAmbulance: return `called an ambulance for ${packedNameText(subject)}`;
    case EVENT_CODE.expecting: return `is expecting a baby with ${packedNameText(subject)}`;
    case EVENT_CODE.startedSchool: return "started school";
    case EVENT_CODE.leftSchool: return "finished school";
    case EVENT_CODE.leftHome: return `moved out of the parents' home to ${place()}`;
    case EVENT_CODE.takenIn: return `was taken in by ${packedNameText(subject)}`;
    case EVENT_CODE.fedStray: return `fed a stray dog outside ${place()}`;
    case EVENT_CODE.tookInDog: return `took in a stray and called it ${dogName(subject)}`;
    case EVENT_CODE.tookOverDog: return `looks after ${dogName(subject)} from now on`;
    case EVENT_CODE.calledForDog: return `called for help for ${dogName(subject)}, lying hurt`;
    case EVENT_CODE.dogKnocked: return `${dogName(subject)} was knocked down`;
    case EVENT_CODE.dogBack: return `${dogName(subject)} is back from the vet`;
    case EVENT_CODE.dogLost: return `${dogName(subject)} died at the vet's`;
    case EVENT_CODE.onWhim: return `on a whim, ${PURPOSE_LOG_TEXT[Math.floor(subject / state.index.placeCount)]!} ${placeName(state, subject % state.index.placeCount)}`;
    case EVENT_CODE.ranFromPolice: return "ran from the police";
    case EVENT_CODE.gotAway: return "got away from the police";
    case EVENT_CODE.foughtPolice: return "fought the police";
    case EVENT_CODE.brokeOut: return "climbed out of a crashed police car and ran";
    case EVENT_CODE.getaway: return "took off in a car with the police behind";
    case EVENT_CODE.carStolen: return "had the car stolen by somebody running from the police";
    case EVENT_CODE.towedOut: return "drove the garage's tow truck out";
    case EVENT_CODE.sweptOut: return "drove the street sweeper round";
    case EVENT_CODE.iceCreamOut: return "drove the ice cream truck round";
    case EVENT_CODE.repoFined: return "got fined by the police with somebody's car on the hook";
    case EVENT_CODE.wasTowed: return "had the car towed by Rita Repo for parking badly";
    case EVENT_CODE.repoedOut: return "went looking for badly parked cars with the tow truck";
    case EVENT_CODE.walkedOut: return `had enough and walked out of the job at ${place()}`;
    case EVENT_CODE.sawWalkout: return `saw ${packedNameText(subject)} walk out of the job`;
    case EVENT_CODE.stayedAway: return `stayed away from work at ${place()}`;
    case EVENT_CODE.hungover: return "woke with a hangover";
    case EVENT_CODE.partedFight: return `broke up a fight outside ${place()}`;
    case EVENT_CODE.keptAwake: return `was kept up by the party at ${place()}`;
    case EVENT_CODE.newFriend: return `made friends with ${packedNameText(subject)}`;
    case EVENT_CODE.stoodUp: return `waited at ${place()} for friends who never came`;
    case EVENT_CODE.wentWithout: return `gave up waiting for ${packedNameText(subject)}`;
    case EVENT_CODE.missedFriend: return `missed ${packedNameText(subject)}, who could not come`;
    case EVENT_CODE.treated: return `paid for everybody at ${place()}`;
    case EVENT_CODE.wasTreated: return `was treated by ${packedNameText(subject)}`;
    case EVENT_CODE.boughtRound: return `bought everybody at ${place()} a shot`;
    case EVENT_CODE.toasted: return `drank to ${packedNameText(subject)}'s good news`;
    case EVENT_CODE.gotTalking: return `got talking to ${packedNameText(subject)}`;
    case EVENT_CODE.turnedDown: return `was turned down by ${packedNameText(subject)}`;
    case EVENT_CODE.quarrelled: return `fell out with ${packedNameText(subject)}`;
    case EVENT_CODE.wonFight: return `won a fight with ${packedNameText(subject)}`;
    case EVENT_CODE.wonRace: return `won a race to ${place()}`;
    case EVENT_CODE.sang: return `sang out loud outside ${place()}`;
    case EVENT_CODE.dancedOnBench: return `danced on a bench outside ${place()}`;
    case EVENT_CODE.climbedCar: return `danced on a parked car outside ${place()}`;
    case EVENT_CODE.huggedPost: return `hugged a lamp post outside ${place()}`;
    case EVENT_CODE.woreBin: return `wore a trash can as a hat outside ${place()}`;
    case EVENT_CODE.sleptOnBench: return `fell asleep on a bench outside ${place()}`;
    case EVENT_CODE.howled: return `howled at the moon outside ${place()}`;
    case EVENT_CODE.sawAntics: return subject < 0 ? "laughed at somebody playing the fool" : `laughed at what ${packedNameText(subject)} got up to`;
    case EVENT_CODE.wokenUp: return subject < 0 ? "was woken by a stranger" : `was woken by ${packedNameText(subject)}`;
    case EVENT_CODE.helpedUp: return "was helped up off the street by a stranger";
    case EVENT_CODE.complained: return `called the police about ${packedNameText(subject)}'s noise`;
    case EVENT_CODE.toldToGoHome: return "was sent home by the police";
    case EVENT_CODE.embarrassed: return "would rather not think about last night";
    case EVENT_CODE.pulledFromCar: return "was pulled out of the car in the road";
    case EVENT_CODE.leftCar: return "left the car in the road and ran";
    case EVENT_CODE.turnedAway: return `was not let in at ${place()}`;
    case EVENT_CODE.wonCards: return `won at cards at ${place()}`;
    case EVENT_CODE.lostCards: return `lost at cards at ${place()}`;
    case EVENT_CODE.raided: return `ran for it when the police came to ${place()}`;
    case EVENT_CODE.lostHome: return "could not pay the rent anymore and is out on the street";
    case EVENT_CODE.foundHome: return `has a home again: ${place()}`;
    case EVENT_CODE.gotChange: return `was given some change outside ${place()}`;
    case EVENT_CODE.sackedAway: return `was fired from ${place()} for not showing up`;
    case EVENT_CODE.keptJob: return `still has the job at ${place()}`;
    case EVENT_CODE.letGo: return `had to let ${packedNameText(subject)} go`;
    case EVENT_CODE.rentWarning: return "could not pay the rent and got a warning";
    case EVENT_CODE.tookIn: return `took ${packedNameText(subject)} in`;
    case EVENT_CODE.gotLeftovers: return `was given something to eat by ${packedNameText(subject)}`;
    case EVENT_CODE.gaveLeftovers: return `gave ${packedNameText(subject)} what the kitchen had left`;
    case EVENT_CODE.ateFromBin: return `ate out of the trash by ${place()}`;
    case EVENT_CODE.sentAway: return "was put on the bus to the regional jail";
    case EVENT_CODE.cameBack: return "came back from the regional jail";
    case EVENT_CODE.backWithParent: return `is home again with ${packedNameText(subject)}`;
    case EVENT_CODE.gaveChange: return `gave ${packedNameText(subject)} some change`;
    case EVENT_CODE.upAllNight: return `played games half the night at ${place()}`;
    default: return "";
  }
}

/** The resident's life log, newest first, up to `LOG_LINES`. */
export function historyLines(state: CityState, resident: number): string[] {
  const base = resident * RESIDENT_INT_STRIDE;
  const head = state.ints[base + RESIDENT_INT.historyHead]!;
  const lines: string[] = [];
  for (let back = 1; back <= Math.min(head, LOG_LINES); back++) {
    const line = base + RESIDENT_INT.history + ((head - back) % LOG_LINES) * HISTORY_FIELDS;
    lines.push(historyText(state, state.ints[line + HISTORY_FIELD.code]!, state.ints[line + HISTORY_FIELD.subject]!));
  }
  return lines;
}

/** A building's line names this many people, and lists this many visits. */
const LISTED_NAMES = 4;
const LISTED_VISITS = 4;

function namesOf(state: CityState, residents: readonly number[]): string {
  const shown = residents.slice(0, LISTED_NAMES).map((resident) => residentNameText(state, resident));
  return residents.length > LISTED_NAMES ? `${shown.join(", ")} and ${residents.length - LISTED_NAMES} more` : shown.join(", ");
}

function agoText(ticks: number): string {
  const hours = Math.floor(ticks / TICKS_PER_GAME_HOUR);
  return hours === 0 ? "less than an hour ago" : hours === 1 ? "an hour ago" : `${hours} hours ago`;
}

/** The lines that say what happened outside a place, each its victim's own. */
const TROUBLE_AT_PLACE: readonly number[] = [EVENT_CODE.wasMugged, EVENT_CODE.carBrokenInto, EVENT_CODE.shopRobbed];

/** Why the sign in `slot` is up, as " (…)": whose doing it is and since when, and with what somebody called the police about, or ran from, the trouble itself. Whoever sees a crime or a fight is told of it at the tick its victim is. "" where nobody's log says. */
function signWhy(state: CityState, slot: number, tick: number): string {
  const cause = signCause(state, slot);
  if (cause === null) return "";
  const { resident, code, subject } = cause;
  const who = residentNameText(state, resident);
  const ago = agoText(tick - cause.tick);
  if (code !== EVENT_CODE.reportedCrime && code !== EVENT_CODE.fledDanger) return ` (${ago}: ${who} ${historyText(state, code, subject)})`;
  const trouble = findLogLine(state, cause.tick, (line) => TROUBLE_AT_PLACE.includes(line.code) && line.subject === subject) ?? findLogLine(state, cause.tick, (line) => line.code === EVENT_CODE.fought);
  if (trouble === null) return ` (${ago}: ${who} ${historyText(state, code, subject)})`;
  // A robbery is in the log of everybody who works there: the shop's, not one clerk's.
  const what = `${trouble.code === EVENT_CODE.shopRobbed ? "" : `${residentNameText(state, trouble.resident)} `}${historyText(state, trouble.code, trouble.subject)}`;
  return ` (${ago}: ${what}, and ${who} ${code === EVENT_CODE.reportedCrime ? "called the police" : "ran home"})`;
}

/** A building's look-at lines: its kind and name, who lives or works there, the signs seen there and why each is up, and the latest comings and goings (walks to it in the residents' logs, newest first). */
export function buildingLines(state: CityState, place: number, tick: number): { title: string; lines: string[] } {
  const entry = state.map.places[place]!;
  const people = entry.kind === PLACE_KIND.home ? RESIDENT_INT.home : RESIDENT_INT.work;
  const here: number[] = [];
  const visits: { tick: number; text: string }[] = [];
  for (let resident = 0; resident < state.capacity; resident++) {
    if (intAt(state, resident, RESIDENT_INT.alive) === 0) continue;
    if (intAt(state, resident, people) === place) here.push(resident);
    const head = intAt(state, resident, RESIDENT_INT.historyHead);
    for (let back = 1; back <= Math.min(head, LOG_LINES); back++) {
      const line = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.history + ((head - back) % LOG_LINES) * HISTORY_FIELDS;
      if (state.ints[line + HISTORY_FIELD.code]! < VISIT_BASE || state.ints[line + HISTORY_FIELD.subject] !== place) continue;
      visits.push({ tick: state.ints[line + HISTORY_FIELD.tick]!, text: `${residentNameText(state, resident)} ${PURPOSE_LOG_TEXT[state.ints[line + HISTORY_FIELD.code]! - VISIT_BASE]!} ${entry.name}` });
    }
  }
  const lines: string[] = [KIND_WORDS[entry.kind]!];
  if (here.length > 0) lines.push(`${entry.kind === PLACE_KIND.home ? "lives here" : "works here"}: ${namesOf(state, here)}`);
  if (!(state.closedUntilTick[place]! <= tick)) lines.push("closed after a wreck");
  const upstairs: number[] = [];
  for (let resident = 0; resident < state.capacity; resident++) {
    const home = intAt(state, resident, RESIDENT_INT.home);
    if (intAt(state, resident, RESIDENT_INT.alive) === 1 && home !== NO_PLACE && state.map.places[home]!.host === place && home !== state.index.shelter) upstairs.push(resident);
  }
  if (upstairs.length > 0) lines.push(`lives over it: ${namesOf(state, upstairs)}`);
  const hour = hourOfDay(tick, state.startHour);
  for (let unit = 0; unit < state.map.places.length; unit++) {
    if (unit !== place && state.map.places[unit]!.host !== place) continue;
    for (const slot of signsSeen(state, unit, tick, hour)) lines.push(`${signWords(state, slot)}${signWhy(state, slot, tick)}`);
  }
  visits.sort((first, second) => second.tick - first.tick);
  for (const visit of visits.slice(0, LISTED_VISITS)) lines.push(visit.text);
  return { title: entry.name, lines };
}
