import { ADULT_AGE } from "./civilian-ages.ts";
import { noteEvent } from "./civilian-body.ts";
import { dayOf } from "./civilian-clock.ts";
import { FLAG, NEWS, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, STREAM } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { ageOf, residentName, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { NOBODY } from "./dog-table.ts";
import { NEWS_KINDS, type NewsRow } from "./resident-spine.ts";
import { GROWN_MOST, learn, MEMORIES, memoryAt, worthOf, type Memory } from "./rumor-memory.ts";
import { RUMOR } from "./rumor-table.ts";
import { isAsleep } from "./society-awake.ts";
import { bondOf, coolTo, FRIEND_SLOTS, friendAt, warmTo } from "./society-friends.ts";
import { PASTIME, pastimeOf } from "./society-idle.ts";
import { isDwelling } from "./society-reactions.ts";
import { putNews, TELLING_AGE } from "./society-rumors.ts";

/** Everybody is asked this often (ticks), each at her own tick, whether she talks with somebody right now. */
const ASKED_EVERY = 60;
/** The chance that she then has a word with one of those she works with, lives with or is out with: they are together for hours. Tuned so that somewhat under half of a city of 300 knows something at noon. */
const WORD_CHANCE = 0.1;
/** The chance that somebody passes on the best she knows: this for the most withdrawn, and as much more for the most sociable. */
const TELLS_LEAST = 0.3;
const TELLS_MORE = 0.7;
/** The chance that a telling changes the story: this with the calmest teller, and as much more with the most nervous; so much of it is growing, the rest is a wrong name. */
const TWISTS_LEAST = 0.3;
const TWISTS_MORE = 0.2;
const GROWS = 0.7;
/** The share of quarrels after which somebody makes something up about the other, and what. */
const LIES_SHARE = 0.5;
const LIES = [NEWS.cheats, NEWS.owesMoney, NEWS.stealsAtWork];
/** What a bad story takes from a bond and a good one adds: a fifth of what makes a friend, and less. Once a rumor, so nobody loses a friend over one. */
const COOLS = 5;
const WARMS = 2;
/** A crime is told to the police once it has grown this often, that is by who heard more than was true, with this chance by the calmest who hears it and as much more by the most nervous. */
const CALLS_FROM = 1;
const CALLS_LEAST = 0.1;
const CALLS_MORE = 0.4;
/** The draw streams a resident has in a tick: for telling, for a line of her log, for a lie. */
const DRAWS_A_TICK = 3;
/** How many people a kind's `share` is for: a smaller city has less to say, so more of it is talked about. */
const SHARE_OF = 300;

const ROWS: readonly NewsRow[] = Object.values(NEWS_KINDS);

/** The kinds of news the city makes itself, by the code of the life log's line they come from. */
const FROM_LOG = new Map<number, { readonly news: number; readonly row: NewsRow }>();
for (const [news, [name, row]] of Object.entries<NewsRow>(NEWS_KINDS).entries()) {
  if (row.share === undefined) continue;
  const code = Object.entries(EVENT_CODE).find(([key]) => key === name)?.[1];
  if (code === undefined) throw new Error(`news ${name} comes from no line of the life log`);
  FROM_LOG.set(code, { news, row });
}

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** `resident` fell out with whoever is called `name` and is there with her: she may make something up about them, which she tells from now on. */
function slander(state: CityState, resident: number, name: number, tick: number): void {
  const draw = residentDraws(state.seed, resident, STREAM.rumor, tick * DRAWS_A_TICK + 2);
  if (draw() >= LIES_SHARE) return;
  const place = intAt(state, resident, RESIDENT_INT.place);
  for (let other = 0; other < state.capacity; other++) {
    if (other === resident || intAt(state, other, RESIDENT_INT.alive) === 0 || intAt(state, other, RESIDENT_INT.place) !== place || residentName(state, other) !== name) continue;
    putNews(state, LIES[Math.floor(draw() * LIES.length)]!, other, NO_PLACE, tick, resident, false);
    return;
  }
}

/** The lines the life logs got in this tick that people talk about: a bad deed is known to who saw it, anything else she tells of herself. */
function noteLines(state: CityState, tick: number): void {
  const { linesLogged } = state;
  for (let at = 0; at < linesLogged.length; at += 3) {
    const resident = linesLogged[at]!;
    const code = linesLogged[at + 1]!;
    if (code === EVENT_CODE.quarrelled) slander(state, resident, linesLogged[at + 2]!, tick);
    const kind = FROM_LOG.get(code);
    if (kind === undefined || intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) continue;
    const { news, row } = kind;
    if (residentDraws(state.seed, resident, STREAM.rumor, tick * DRAWS_A_TICK + 1)() >= (row.share! * SHARE_OF) / state.alive) continue;
    putNews(state, news, resident, intAt(state, resident, RESIDENT_INT.place), tick, row.tone === "bad" ? NOBODY : resident);
  }
}

/** Whether `other` is somebody one can talk to at `tick`. */
function isUp(state: CityState, other: number, tick: number): boolean {
  if (intAt(state, other, RESIDENT_INT.alive) === 0 || intAt(state, other, RESIDENT_INT.species) !== SPECIES.person || (intAt(state, other, RESIDENT_INT.flags) & (FLAG.hurt | FLAG.custody)) !== 0) return false;
  return !isAsleep(state, other, tick);
}

/** One of those at the same place whom `resident` works with, lives with or is out with, each as likely; -1 for none. */
function oneOfHers(state: CityState, resident: number, tick: number, draw: () => number): number {
  const place = intAt(state, resident, RESIDENT_INT.place);
  const lead = intAt(state, resident, RESIDENT_INT.groupLead);
  const isWork = intAt(state, resident, RESIDENT_INT.work) === place;
  const isHome = intAt(state, resident, RESIDENT_INT.home) === place;
  let found = -1;
  let count = 0;
  for (let other = 0; other < state.capacity; other++) {
    if (other === resident || intAt(state, other, RESIDENT_INT.place) !== place || !isDwelling(state, other, tick)) continue;
    const isHers = (isWork && intAt(state, other, RESIDENT_INT.work) === place) || (isHome && intAt(state, other, RESIDENT_INT.home) === place) || (lead !== NO_PLACE && intAt(state, other, RESIDENT_INT.groupLead) === lead);
    if (isHers && isUp(state, other, tick) && draw() * ++count < 1) found = other;
  }
  return found;
}

/** Whom `resident` talks to at `tick`, -1 for nobody: the one she stands or sits with, a friend on the phone, or now and then one of those about her. */
function talksTo(state: CityState, resident: number, tick: number, draw: () => number): number {
  if (isDwelling(state, resident, tick)) {
    const other = intAt(state, resident, RESIDENT_INT.companion);
    if (other >= 0 && isDwelling(state, other, tick) && isUp(state, other, tick)) return other;
    if (draw() < WORD_CHANCE) return oneOfHers(state, resident, tick, draw);
  }
  if (pastimeOf(state, resident, tick) !== PASTIME.call) return -1;
  const friend = friendAt(state, resident, Math.floor(draw() * FRIEND_SLOTS));
  return friend >= 0 && isUp(state, friend, tick) ? friend : -1;
}

const told: Memory = { slot: -1, grown: 0, about: NOBODY, from: NOBODY };
const best: Memory = { slot: -1, grown: 0, about: NOBODY, from: NOBODY };

function knows(state: CityState, resident: number, slot: number): boolean {
  for (let at = 0; at < MEMORIES; at++) if (memoryAt(state, resident, at, told).slot === slot) return true;
  return false;
}

/** What becomes of `best` as `teller` tells it: mostly nothing; it may grow, or be about somebody else (a grown-up, not `hearer`, nor herself), sooner with the nervous. */
function twist(state: CityState, teller: number, hearer: number, tick: number, draw: () => number): void {
  const unit = draw();
  const lean = TWISTS_LEAST + TWISTS_MORE * traitOf(state, teller, TRAIT.neuroticism);
  if (unit < lean * GROWS) best.grown = Math.min(GROWN_MOST, best.grown + 1);
  else if (unit < lean) {
    const other = Math.floor(draw() * state.capacity);
    if (other === hearer || other === teller || intAt(state, other, RESIDENT_INT.alive) === 0 || intAt(state, other, RESIDENT_INT.species) !== SPECIES.person) return;
    if (ageOf(state, other, dayOf(tick, state.startHour)) >= ADULT_AGE) best.about = other;
  }
}

/** What `hearer` makes of `best`, new to her: she likes whoever it is about less for a bad deed and a little more for a good one, and with a crime that has grown big enough she may call the police, once a rumor. */
function takeIn(state: CityState, hearer: number, tick: number, draw: () => number): void {
  const { slot, grown, about } = best;
  const { rumors } = state;
  const { tone, isCrime } = ROWS[rumors.get(slot, RUMOR.news)]!;
  if (about >= 0 && tone === "bad") coolTo(state, hearer, about, COOLS);
  else if (about >= 0 && tone === "good" && bondOf(state, hearer, about) > 0) warmTo(state, hearer, about, WARMS);
  if (isCrime !== true || grown < CALLS_FROM || about === NOBODY || rumors.get(slot, RUMOR.called) === 1 || draw() >= CALLS_LEAST + CALLS_MORE * traitOf(state, hearer, TRAIT.neuroticism)) return;
  if (ageOf(state, hearer, dayOf(tick, state.startHour)) < ADULT_AGE || about === hearer) return;
  rumors.set(slot, RUMOR.called, 1);
  rumors.set(slot, RUMOR.suspect, about);
  noteEvent(state, hearer, EVENT_CODE.toldPolice, about < 0 ? NO_PLACE : residentName(state, about), tick);
}

/** `teller` passes on to `hearer` the best she knows that is not about the hearer and new to him, as she tells it. */
function passOn(state: CityState, teller: number, hearer: number, tick: number, draw: () => number): void {
  let most = 0;
  best.slot = -1;
  for (let at = 0; at < MEMORIES; at++) {
    const { slot, grown, about } = memoryAt(state, teller, at, told);
    const worth = worthOf(state, slot, grown, tick);
    if (worth <= most || about === hearer || knows(state, hearer, slot)) continue;
    most = worth;
    best.slot = slot;
    best.grown = grown;
    best.about = about;
  }
  if (best.slot < 0) return;
  best.from = teller;
  twist(state, teller, hearer, tick, draw);
  if (learn(state, hearer, best, tick)) takeIn(state, hearer, tick, draw);
}

/** At every tick: what the life logs just got becomes news, and whoever talks with somebody may pass on what she has heard. */
export function stepGossip(state: CityState, tick: number): void {
  noteLines(state, tick);
  const today = dayOf(tick, state.startHour);
  for (let resident = tick % ASKED_EVERY; resident < state.capacity; resident += ASKED_EVERY) {
    if (state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.rumor0]! === 0 || !isUp(state, resident, tick) || ageOf(state, resident, today) < TELLING_AGE) continue;
    const draw = residentDraws(state.seed, resident, STREAM.rumor, tick * DRAWS_A_TICK);
    if (draw() >= TELLS_LEAST + TELLS_MORE * traitOf(state, resident, TRAIT.sociability)) continue;
    const other = talksTo(state, resident, tick, draw);
    if (other >= 0 && ageOf(state, other, today) >= TELLING_AGE) passOn(state, resident, other, tick, draw);
  }
}
