import { hypot2 } from "../../kernel/physics-core.js";
import { ALONE_AGE, ADULT_AGE, TEEN_AGE } from "./civilian-ages.ts";
import { noteEvent } from "./civilian-body.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { NEED, NO_PLACE, PURPOSE, RADIO_BLOCKS, RADIO_HOUR, RENT, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, STREAM, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { sendResidentTo, shiftIsDue } from "./civilian-plan.ts";
import { holderOf } from "./civilian-roles.ts";
import { ageOf, markDirty, residentName, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { SIGN } from "./feed-shown.ts";
import { isSignUp, lowerSign, radioHome, radioRole } from "./feed-signs.ts";
import { GROWN_MOST, knowersOf, learn, worthOf } from "./rumor-memory.ts";
import { RUMOR, RUMOR_SLOTS } from "./rumor-table.ts";
import type { AirStory } from "./rumor-words.ts";
import { hostOnAir, hostTonight, isAsleep } from "./society-awake.ts";
import { isInAt } from "./society-children.ts";
import { befriend } from "./society-day.ts";
import { bondOf, coolTo } from "./society-friends.ts";
import { shiftStartOf } from "./society-hours.ts";
import { isFreePerson } from "./society-reactions.ts";

/** A show is what its host is most, in `TRAIT` order: in words, and how much of a listener's sleep it costs. */
const SHOWS = [
  { words: "slow songs for people who can't sleep", loud: 0.25 },
  { words: "rants about city hall", loud: 0.8 },
  { words: "call-ins and dance records", loud: 0.6 },
  { words: "the news on the hour", loud: 0.35 },
  { words: "requests all night", loud: 0.5 },
  { words: "loud guitars", loud: 1 },
] as const;

/** From here on (either way) somebody takes a side; in the middle, about half, nobody cares. */
const SIDE = 0.2;
/** Everybody starts out a little for it: a neighborhood's own radio. */
const GOOD_WILL = 0.5;
/** What a friend of the host's leaves out of the sleep it costs, and what having to be up early or a small child adds to it. */
const FRIENDLY = 0.5;
const TIRED = 0.2;
const EARLY_SHIFT = 8;
/** The mast is heard this far (m), less and less. */
export const HEARD_METRES = 200;

/** Game hours: signatures and banners after work, the police call before the show. */
const HOUR = { petition: 17, banner: 18, police: 22 } as const;
/** The chance a day of each, once there are `PEOPLE` who want it: a thing or two a week, tuned by feel. */
const CHANCE = { petition: 0.3, banner: 0.2, climb: 0.25, police: 0.35 } as const;
const PEOPLE = 3;
/** Only somebody quarrelsome or reckless climbs a roof at night. */
const CLIMBS_FROM = 1.1;
/** Stays (game minutes): the climb's holds a whole hour, since it is on the hour that it is seen to. */
const STAY = { petition: 150, climb: 75, warn: 25 } as const;
const WARNED_BOND = 30;
const GRUDGE = 40;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** What `host` plays: the strongest of the traits. */
function showOf(state: CityState, host: number): (typeof SHOWS)[number] {
  let best = 0;
  for (let trait = 1; trait < SHOWS.length; trait++) if (traitOf(state, host, trait) > traitOf(state, host, best)) best = trait;
  return SHOWS[best]!;
}

export function showWords(state: CityState, host: number): string {
  return showOf(state, host).words;
}

/** Where `resident` stands on `host`'s show: over `SIDE` for it, under -`SIDE` against it, by character, friendship and the sleep it costs. 0 for who does not hear it, or is too small to have a say. */
function stanceOf(state: CityState, resident: number, host: number, day: number): number {
  const home = intAt(state, resident, RESIDENT_INT.home);
  if (resident === host || intAt(state, resident, RESIDENT_INT.alive) === 0 || intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) return 0;
  if (!RADIO_BLOCKS.some((block) => block === state.index.blockOf[home]) || ageOf(state, resident, day) < TEEN_AGE) return 0;
  const { placeX, placeZ } = state.index;
  const mast = radioHome(state);
  const near = Math.max(0, 1 - hypot2(placeX[home]! - placeX[mast]!, placeZ[home]! - placeZ[mast]!) / HEARD_METRES);
  const isEarly = intAt(state, resident, RESIDENT_INT.work) !== NO_PLACE && shiftStartOf(state, resident) <= EARLY_SHIFT;
  const sleepLost = showOf(state, host).loud * near + (isEarly ? TIRED : 0) + (hasSmallChild(state, home, day) ? TIRED : 0);
  const taste = traitOf(state, resident, TRAIT.thrill) + traitOf(state, resident, TRAIT.sociability) - traitOf(state, resident, TRAIT.neuroticism) - traitOf(state, resident, TRAIT.discipline);
  return taste + GOOD_WILL - sleepLost + (bondOf(state, resident, host) > 0 ? FRIENDLY : 0);
}

/** 1 for somebody on `host`'s side, -1 for one against her, 0 for one who does not care. */
export function sideOf(state: CityState, resident: number, host: number, day: number): number {
  const stance = stanceOf(state, resident, host, day);
  return Math.abs(stance) < SIDE ? 0 : Math.sign(stance);
}

function hasSmallChild(state: CityState, home: number, day: number): boolean {
  for (let child = 0; child < state.capacity; child++) {
    if (intAt(state, child, RESIDENT_INT.home) === home && intAt(state, child, RESIDENT_INT.alive) === 1 && intAt(state, child, RESIDENT_INT.species) === SPECIES.person && ageOf(state, child, day) < ALONE_AGE) return true;
  }
  return false;
}

/** How many are for and against `host`'s show, and the keenest of either side who is a free grown-up in at home with time to go out; one object, filled anew by each call. */
const camps = { fans: 0, foes: 0, fan: NO_PLACE, foe: NO_PLACE };

function countCamps(state: CityState, host: number, tick: number): typeof camps {
  const day = dayOf(tick, state.startHour);
  camps.fans = camps.foes = 0;
  camps.fan = camps.foe = NO_PLACE;
  let warmest = 0;
  let coldest = 0;
  for (let resident = 0; resident < state.capacity; resident++) {
    const stance = stanceOf(state, resident, host, day);
    if (Math.abs(stance) < SIDE) continue;
    if (stance > 0) camps.fans++;
    else camps.foes++;
    const home = intAt(state, resident, RESIDENT_INT.home);
    if ((stance > 0 ? stance <= warmest : stance >= coldest) || !isFreePerson(state, resident) || ageOf(state, resident, day) < ADULT_AGE || !isInAt(state, resident, home, tick) || intAt(state, resident, RESIDENT_INT.legPurpose) !== NEED.rest || shiftIsDue(state, resident, home, tick)) continue;
    if (stance > 0) {
      warmest = stance;
      camps.fan = resident;
    } else {
      coldest = stance;
      camps.foe = resident;
    }
  }
  return camps;
}

function goTo(state: CityState, resident: number, tick: number, purpose: number, minutes: number): boolean {
  return sendResidentTo(state, resident, tick, radioHome(state), purpose, minutes * TICKS_PER_GAME_MINUTE);
}

/** The show comes on: who is for it is up for it, who is against it cannot sleep. */
function hearShow(state: CityState, host: number, tick: number): void {
  const day = dayOf(tick, state.startHour);
  const name = residentName(state, host);
  for (let resident = 0; resident < state.capacity; resident++) {
    const side = sideOf(state, resident, host, day);
    if (side !== 0) noteEvent(state, resident, side > 0 ? EVENT_CODE.heardShow : EVENT_CODE.staticComplaint, name, tick);
  }
}

/** So many must know of a thing before it is told on the air. */
const KNOWN_BY = 5;

/** How much a story told on the air at `tick` has grown: once at least, for a show it has to be good. */
function airGrown(state: CityState, tick: number): number {
  return 1 + Math.floor(residentDraws(state.seed, state.capacity, STREAM.rumor, tick)() * GROWN_MOST);
}

/** Whether `resident` hears `host` tell the rumor in `slot` at `tick`: whoever is for the show and awake, but not the one it is about. */
export function hearsStory(state: CityState, resident: number, host: number, slot: number, tick: number): boolean {
  return resident !== state.rumors.get(slot, RUMOR.about) && sideOf(state, resident, host, dayOf(tick, state.startHour)) > 0 && !isAsleep(state, resident, tick);
}

/** Every hour of the show `host` tells what the city talks about most that she has not told yet, and is not about herself; her listeners have it from her (`hearsStory`). */
function tellTalkOfTown(state: CityState, host: number, tick: number): void {
  const { rumors } = state;
  let most = 0;
  let slot = -1;
  for (let at = 0; at < RUMOR_SLOTS; at++) {
    if (!rumors.isTold(at) || rumors.get(at, RUMOR.about) === host || rumors.get(at, RUMOR.aired) !== 0) continue;
    const knowers = knowersOf(state, at);
    const talk = knowers * worthOf(state, at, 0, tick);
    if (knowers < KNOWN_BY || talk <= most) continue;
    most = talk;
    slot = at;
  }
  if (slot < 0) return;
  rumors.set(slot, RUMOR.aired, tick);
  const heard = { slot, grown: airGrown(state, tick), about: rumors.get(slot, RUMOR.about), from: host };
  for (let resident = 0; resident < state.capacity; resident++) if (hearsStory(state, resident, host, slot, tick)) learn(state, resident, heard, tick);
}

/** What is told on the pirate radio at `tick`: by whom, which rumor, how much it has grown and when she told it; null while it is silent or plays records. */
export function storyOnAir(state: CityState, tick: number): AirStory | null {
  const host = hostOnAir(state, tick);
  if (host === NO_PLACE) return null;
  for (let slot = 0; slot < RUMOR_SLOTS; slot++) {
    const aired = state.rumors.get(slot, RUMOR.aired);
    if (state.rumors.isTold(slot) && aired > 0 && aired <= tick && tick - aired < TICKS_PER_GAME_HOUR) return { host, slot, grown: airGrown(state, aired), tick: aired };
  }
  return null;
}

/** Whoever climbed up for it and is by the mast now pulls the plug: the rest of the night is quiet, and so is the next. */
function pullPlugs(state: CityState, host: number, tick: number): void {
  for (let resident = 0; resident < state.capacity; resident++) {
    if (intAt(state, resident, RESIDENT_INT.legPurpose) !== PURPOSE.pullPlug || intAt(state, resident, RESIDENT_INT.arriveTick) > tick || intAt(state, resident, RESIDENT_INT.nextDecisionTick) <= tick) continue;
    // The lit lamp would not give way to the dark one: its anger draws neighbors.
    lowerSign(state, radioHome(state), SIGN.onAir);
    noteEvent(state, resident, EVENT_CODE.pulledPlug, residentName(state, host), tick);
    noteEvent(state, host, EVENT_CODE.wasCutOff, residentName(state, resident), tick);
    coolTo(state, host, resident, GRUDGE);
    return;
  }
}

/** The signatures reach the police. With a fan to warn her the host lays low for a night and has a new friend; else they find her on the roof: a fine, and two nights off the air. */
function callPolice(state: CityState, host: number, fan: number, tick: number): void {
  lowerSign(state, radioHome(state), SIGN.petition);
  if (fan !== NO_PLACE && goTo(state, fan, tick, PURPOSE.warnRadio, STAY.warn)) {
    noteEvent(state, fan, EVENT_CODE.warnedRadio, residentName(state, host), tick);
    noteEvent(state, host, EVENT_CODE.laidLow, residentName(state, fan), tick);
    befriend(state, host, fan, WARNED_BOND, tick);
    befriend(state, fan, host, WARNED_BOND, tick);
    return;
  }
  noteEvent(state, host, EVENT_CODE.radioFined, NO_PLACE, tick);
  // What she owes is not the police's: a fine takes only what she has.
  const row = host * RESIDENT_INT_STRIDE + RESIDENT_INT.purse;
  if (state.ints[row]! > 0) state.ints[row] = Math.max(0, state.ints[row]! - RENT / 2);
  markDirty(state, host);
}

/** At an hour tick: the radio's neighbors have their say, each side in its hour. */
export function takeSides(state: CityState, tick: number): void {
  const hour = hourOfDay(tick, state.startHour);
  const role = radioRole(state);
  if (role === NO_PLACE) return;
  // Midnight strikes while the host may still be on her way: the show is heard from the first hour there is one, as its sign has it.
  const onAir = hostTonight(state, tick);
  if (onAir !== NO_PLACE && !isSignUp(state, radioHome(state), SIGN.onAir, tick)) hearShow(state, onAir, tick);
  else if (onAir !== NO_PLACE) pullPlugs(state, onAir, tick);
  // The plug may just have been pulled.
  if (onAir !== NO_PLACE && hostOnAir(state, tick) !== NO_PLACE) tellTalkOfTown(state, onAir, tick);
  const host = holderOf(state, role);
  if (host === NO_PLACE || (hour !== HOUR.petition && hour !== HOUR.banner && hour !== HOUR.police && hour !== RADIO_HOUR)) return;
  const draw = residentDraws(state.seed, state.capacity + hour, STREAM.heir, dayOf(tick, state.startHour))();
  const { fans, foes, fan, foe } = countCamps(state, host, tick);
  const isSigned = isSignUp(state, radioHome(state), SIGN.petition, tick);
  if (hour === HOUR.petition && !isSigned && foes >= PEOPLE && foe !== NO_PLACE && draw < CHANCE.petition) goTo(state, foe, tick, PURPOSE.petition, STAY.petition);
  // A petition brings out the other side.
  else if (hour === HOUR.banner && fans >= PEOPLE && fan !== NO_PLACE && draw < CHANCE.banner * (isSigned ? 2 : 1)) noteEvent(state, fan, EVENT_CODE.hungBanner, residentName(state, host), tick);
  else if (hour === HOUR.police && isSigned && foes > fans && draw < CHANCE.police) callPolice(state, host, fan, tick);
  else if (hour === RADIO_HOUR && onAir !== NO_PLACE && isSigned && foe !== NO_PLACE && draw < CHANCE.climb && traitOf(state, foe, TRAIT.aggression) + traitOf(state, foe, TRAIT.thrill) >= CLIMBS_FROM) goTo(state, foe, tick, PURPOSE.pullPlug, STAY.climb);
}
