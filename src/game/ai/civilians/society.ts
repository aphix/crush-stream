import { hypot2 } from "../../kernel/physics-core.js";
import { PLACE_KIND, type OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import { ADULT_AGE, birthDayFor, paceShareOf } from "./civilian-ages.ts";
import { CAST } from "./civilian-cast.ts";
import { dayOf, startHourOf } from "./civilian-clock.ts";
import {
  ADULT_AGE_MAX,
  ADULT_AGE_MIN,
  ADULT_AGE_RANGE,
  CAR_SHARE,
  CAST_NAME_BASE,
  CHILD_AGE_LIMIT,
  COFFEE_FAN_SHARE,
  COUPLE_SHARE,
  DAYS_PER_WEEK,
  DRINKER_SHARE,
  EMPLOYMENT_RATE,
  FAVOURITE_POOL,
  FEMALE_SHARE,
  FLAG,
  GENDER,
  GROWTH_HEADROOM,
  INITIAL_SPREAD_TICKS,
  JOB_AGE,
  LATERAL_MAX,
  MIN_SPARE_SLOTS,
  MOOD_HOLD_TICKS,
  NEED,
  NEVER_TICK,
  NO_BEARING,
  NO_CELL,
  NO_INDEX,
  NO_PLACE,
  NO_SEAT,
  PARENT_AGE_MAX,
  PARENT_AGE_MIN,
  PARTNER_AGE_GAP,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  RETIRE_AGE,
  SHIFT_START_MIN,
  SHIFT_START_SPAN,
  SPECIES,
  SPECIES_SPEED,
  STREAM,
  TICKS_PER_GAME_DAY,
  WALK_SPEED_SPREAD,
  RENT,
} from "./civilian-constants.ts";
import { childDescent, descentDraws, drawDescent, drawFamilyName, drawFirstName } from "./civilian-descent.ts";
import { residentDraws, residentPick } from "./civilian-draws.ts";
import { buildMapIndex } from "./civilian-map-index.ts";
import { NAME_NONE, castTitleIndex, jobTitlesOf, packName } from "./civilian-names.ts";
import { admits, ageOf, CityState, commitResident, isHomeless, retractResident } from "./civilian-state.ts";
import { castHomesOf, resolveCast } from "./civilian-story.ts";
import { raiseStandingSigns } from "./feed-signs.ts";
import { rollNeeds } from "./needs.ts";
import { giveBody } from "./civilian-body.ts";
import type { PedestrianSignals } from "./civilian-signals.ts";
import { VENUE } from "./society-venues.ts";
import type { CityTransit } from "./city-transit.ts";
import { startingCrime } from "./society-crime.ts";
import { giveStartingDogs } from "./dog-homes.ts";
import { titleOnHire } from "./club-dj.ts";
import { claimBed } from "./society-family.ts";
import { clearFriends, giveStartingFriends } from "./society-friends.ts";
import { forgetRumorsOf } from "./rumor-memory.ts";
import { digGrave } from "./society-funerals.ts";

/** What a new resident is born, moves in or starts out as: the fields a row is made from. */
type ResidentSpec = { species: number; gender: number; firstName: number; familyName: number; descent: number; birthDay: number; home: number; parent: number; partner: number; flags: number; paceFactor: number };

/** A row's job: the place (or none) and the title step; the headcounts follow. */
export function setWork(state: CityState, resident: number, place: number, title: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  retractResident(state, resident);
  state.ints[base + RESIDENT_INT.work] = place;
  state.ints[base + RESIDENT_INT.jobTitle] = title;
  state.ints[base + RESIDENT_INT.flags] &= ~FLAG.jobless;
  commitResident(state, resident);
}

/** A place nobody is served in (the church, a park, a back room) counts as having this many more staff than it has: the counters are staffed before it, each for all its shifts. */
const NO_COUNTER_STAFF = 2;
/** With room for fewer people than this (a phone's city) an office counts as having this many fewer than it has: whoever is no clerk there is out on business, and drives about town. With everybody seen at a counter or in the park by day, nobody would. */
const SHIFTS_FROM = 120;
const SMALL_CITY_OFFICE = -5;

/** Whether the studio takes `resident`: one artist from each house with a studio room of its own (`Place.studio`), so an artist's home always shows it. */
function isStudiosArtist(state: CityState, resident: number, studio: number): boolean {
  const home = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.home]!;
  if (home === NO_PLACE || state.map.places[home]!.studio !== true) return false;
  for (let other = 0; other < state.capacity; other++) {
    const base = other * RESIDENT_INT_STRIDE;
    if (state.ints[base + RESIDENT_INT.alive] === 1 && state.ints[base + RESIDENT_INT.home] === home && state.ints[base + RESIDENT_INT.work] === studio) return false;
  }
  return true;
}

/** The workplace with a free job for `resident` on game day `day` that has the fewest staff, of equals the first from a drawn start, or none: drawn alone, a shop could be left without anybody to open it. */
export function findWorkplace(state: CityState, resident: number, day: number, draw: () => number): number {
  const list = state.index.workplaces;
  const { headcount } = state;
  const isSmall = state.capacity < SHIFTS_FROM;
  const start = Math.floor(draw() * list.length);
  let best = NO_PLACE;
  let fewest = Infinity;
  for (let step = 0; step < list.length; step++) {
    const place = list[(start + step) % list.length]!;
    // A church's altar and the card room's bar have a clerk's spots, but nobody waits to be served there.
    const venue = state.venues.venueOf[place]!;
    const serves = state.venues.clerkCount[place]! > 0 && venue !== VENUE.church && venue !== VENUE.cardRoom;
    const staff = headcount[place]! + (isSmall && state.map.places[place]!.interior === "office" ? SMALL_CITY_OFFICE : serves ? 0 : NO_COUNTER_STAFF);
    const isFull = headcount[place]! >= state.index.jobCapacity[place]!;
    if (state.venues.venueOf[place] === VENUE.studio) {
      if (!isFull && isStudiosArtist(state, resident, place)) return place;
      continue;
    }
    if (staff >= fewest || isFull || !admits(state, resident, place, day)) continue;
    fewest = staff;
    best = place;
  }
  return best;
}

/** A starting job title rank at a place: low ranks are common (a squared draw). */
export function startingTitle(state: CityState, place: number, draw: () => number): number {
  const entry = state.map.places[place]!;
  const titles = jobTitlesOf(entry.kind, entry.sector);
  const unit = draw();
  return titleOnHire(state, place, Math.floor(unit * unit * titles.length));
}

export function drawGender(draw: () => number): number {
  return draw() < FEMALE_SHARE ? GENDER.female : GENDER.male;
}

/** The place a resident will favour of a kind: one of the `FAVOURITE_POOL` nearest to home, by a draw. */
function favouriteNear(state: CityState, kind: number, home: number, draw: () => number): number {
  const { placeX, placeZ } = state.index;
  const awayFromHome = (place: number) => hypot2(placeX[place]! - placeX[home]!, placeZ[place]! - placeZ[home]!);
  const ranked = Array.from(state.index.byKind[kind]!).sort((first, second) => awayFromHome(first) - awayFromHome(second) || first - second);
  return ranked.length === 0 ? NO_PLACE : ranked[Math.floor(draw() * Math.min(FAVOURITE_POOL, ranked.length))]!;
}

/** A person's coffee and drink habits, and (an adult who is not a named one: they keep to their stories on foot) a car at their home's kerb: drawn once from their own stream so no other draw moves. */
function giveTraits(state: CityState, id: number, spec: ResidentSpec, tick: number): void {
  const base = id * RESIDENT_INT_STRIDE;
  const draw = residentDraws(state.seed, id, STREAM.trait, 0);
  const age = ageOf(state, id, dayOf(tick, state.startHour));
  if (draw() < COFFEE_FAN_SHARE) state.ints[base + RESIDENT_INT.flags] |= FLAG.coffeeFan;
  if (draw() < DRINKER_SHARE) state.ints[base + RESIDENT_INT.flags] |= FLAG.drinker;
  if (draw() >= CAR_SHARE || age < JOB_AGE || (spec.flags & FLAG.cast) !== 0) return;
  state.ints[base + RESIDENT_INT.flags] |= FLAG.hasCar;
  state.ints[base + RESIDENT_INT.carPlace] = spec.home;
}

/** What a grown-up who comes to live here has put by: from a quarter of a rent to one and a half. */
function startingPurse(seed: number, resident: number): number {
  return Math.round(RENT * (0.25 + 1.25 * residentDraws(seed, resident, STREAM.money, 0)()));
}

/** Writes a whole new row for resident `id` (a start resident, a birth or a newcomer) at `tick`, living at home with a first decision soon; the slot's old row is gone. */
export function createResident(state: CityState, id: number, spec: ResidentSpec, tick: number): void {
  const base = id * RESIDENT_INT_STRIDE;
  const floatBase = id * RESIDENT_FLOAT_STRIDE;
  const { ints, floats } = state;
  retractResident(state, id);
  ints.fill(0, base, base + RESIDENT_INT_STRIDE);
  floats.fill(0, floatBase, floatBase + RESIDENT_FLOAT_STRIDE);
  const draw = residentDraws(state.seed, id, STREAM.create, 0);
  const favourites = residentDraws(state.seed, id, STREAM.create, 1);
  const person = spec.species === SPECIES.person;
  ints[base + RESIDENT_INT.alive] = 1;
  ints[base + RESIDENT_INT.species] = spec.species;
  ints[base + RESIDENT_INT.firstName] = spec.firstName;
  ints[base + RESIDENT_INT.who] = residentPick(state.seed, id, STREAM.who, tick, NEVER_TICK);
  ints[base + RESIDENT_INT.descent] = spec.descent;
  ints[base + RESIDENT_INT.familyName] = spec.familyName;
  ints[base + RESIDENT_INT.gender] = spec.gender;
  ints[base + RESIDENT_INT.birthDay] = spec.birthDay;
  ints[base + RESIDENT_INT.home] = spec.home;
  ints[base + RESIDENT_INT.work] = NO_PLACE;
  ints[base + RESIDENT_INT.shiftStart] = SHIFT_START_MIN + Math.floor(draw() * SHIFT_START_SPAN);
  ints[base + RESIDENT_INT.partner] = spec.partner;
  ints[base + RESIDENT_INT.parent] = spec.parent;
  ints[base + RESIDENT_INT.flags] = spec.flags;
  ints[base + RESIDENT_INT.moodTick] = -2 * MOOD_HOLD_TICKS;
  ints[base + RESIDENT_INT.favouriteFood] = person ? favouriteNear(state, PLACE_KIND.food, spec.home, favourites) : NO_PLACE;
  ints[base + RESIDENT_INT.favouriteHangout] = person ? favouriteNear(state, PLACE_KIND.hangout, spec.home, favourites) : NO_PLACE;
  ints[base + RESIDENT_INT.favouriteShop] = person ? favouriteNear(state, PLACE_KIND.shop, spec.home, favourites) : NO_PLACE;
  ints[base + RESIDENT_INT.fromPlace] = spec.home;
  ints[base + RESIDENT_INT.place] = spec.home;
  ints[base + RESIDENT_INT.departTick] = tick;
  ints[base + RESIDENT_INT.arriveTick] = tick;
  ints[base + RESIDENT_INT.nextDecisionTick] = tick + Math.floor(draw() * INITIAL_SPREAD_TICKS);
  ints[base + RESIDENT_INT.legPurpose] = NEED.rest;
  ints[base + RESIDENT_INT.storyTick] = -1;
  ints[base + RESIDENT_INT.role] = -1;
  ints[base + RESIDENT_INT.seat] = NO_SEAT;
  ints[base + RESIDENT_INT.companion] = NO_PLACE;
  ints[base + RESIDENT_INT.crimeTick] = NEVER_TICK;
  ints[base + RESIDENT_INT.crimePlace] = NO_PLACE;
  ints[base + RESIDENT_INT.crimeVictim] = NO_PLACE;
  ints[base + RESIDENT_INT.fightTick] = NEVER_TICK;
  ints[base + RESIDENT_INT.fightPartner] = NO_PLACE;
  ints[base + RESIDENT_INT.fightBearing] = NO_BEARING;
  ints[base + RESIDENT_INT.fightPartedTick] = NEVER_TICK;
  ints[base + RESIDENT_INT.carPlace] = NO_PLACE;
  ints[base + RESIDENT_INT.carTo] = NO_PLACE;
  ints[base + RESIDENT_INT.carLeaveTick] = NEVER_TICK;
  ints[base + RESIDENT_INT.carParkTick] = NEVER_TICK;
  ints[base + RESIDENT_INT.carOwner] = NO_PLACE;
  ints[base + RESIDENT_INT.driveFirst] = NO_INDEX;
  ints[base + RESIDENT_INT.driveLast] = NO_INDEX;
  ints[base + RESIDENT_INT.driveLeaveTick] = NEVER_TICK;
  ints[base + RESIDENT_INT.driveParkTick] = NEVER_TICK;
  ints[base + RESIDENT_INT.alarmTick] = NEVER_TICK;
  ints[base + RESIDENT_INT.handTick] = NEVER_TICK;
  ints[base + RESIDENT_INT.alarmVictim] = NO_PLACE;
  ints[base + RESIDENT_INT.bed] = NO_SEAT;
  ints[base + RESIDENT_INT.expecting] = NO_PLACE;
  ints[base + RESIDENT_INT.guardian] = NO_PLACE;
  ints[base + RESIDENT_INT.charge] = NO_PLACE;
  ints[base + RESIDENT_INT.funeral] = NO_PLACE;
  ints[base + RESIDENT_INT.cell] = NO_CELL;
  if (person && spec.home !== state.index.shelter && ageOf(state, id, dayOf(tick, state.startHour)) >= ADULT_AGE) ints[base + RESIDENT_INT.purse] = startingPurse(state.seed, id);
  clearFriends(state, id);
  forgetRumorsOf(state, id);
  ints[base + RESIDENT_INT.groupLead] = NO_PLACE;
  ints[base + RESIDENT_INT.groupMeet] = NO_PLACE;
  ints[base + RESIDENT_INT.groupPlace] = NO_PLACE;
  ints[base + RESIDENT_INT.groupTick] = tick - 2 * TICKS_PER_GAME_DAY;
  ints[base + RESIDENT_INT.cueTick] = NEVER_TICK;
  if (person) {
    giveTraits(state, id, spec, tick);
    giveBody(state, id, tick);
    claimBed(state, id);
  }
  rollNeeds(floats, floatBase, draw);
  const ageShare = person ? paceShareOf(ageOf(state, id, dayOf(tick, state.startHour))) : 1;
  const pace = SPECIES_SPEED[spec.species]! * spec.paceFactor * ageShare * (1 + (draw() * 2 - 1) * WALK_SPEED_SPREAD);
  floats[floatBase + RESIDENT_FLOAT.pace] = pace;
  floats[floatBase + RESIDENT_FLOAT.speed] = pace;
  floats[floatBase + RESIDENT_FLOAT.lateral] = (draw() * 2 - 1) * LATERAL_MAX;
  state.hiddenFromTick[id] = NEVER_TICK;
  state.hiddenUntilTick[id] = NEVER_TICK;
  commitResident(state, id);
}

/** The stones that stand in the graveyard when a city begins, of people who died in the years before. */
const OLD_STONES = 14;
const OLD_STONE_YEARS = 40;
const OLD_STONE_AGE = 60;
const OLD_STONE_AGE_SPAN = 35;

function layOldStones(state: CityState): void {
  for (let stone = 0; stone < OLD_STONES; stone++) {
    const draw = residentDraws(state.seed, stone, STREAM.grave, 0);
    const gender = drawGender(draw);
    const descent = drawDescent(residentDraws(state.seed, stone, STREAM.grave, 1));
    const name = packName(gender, drawFirstName(descent, gender, draw), drawFamilyName(descent, draw));
    const died = birthDayFor(((OLD_STONES - stone) * OLD_STONE_YEARS) / OLD_STONES, 0);
    digGrave(state, name, birthDayFor(OLD_STONE_AGE + draw() * OLD_STONE_AGE_SPAN, died), died, -1, NO_PLACE);
  }
}

function adultSpec(draw: () => number, home: number, age: number, gender: number, descent: number): ResidentSpec {
  return { species: SPECIES.person, gender, firstName: drawFirstName(descent, gender, draw), familyName: drawFamilyName(descent, draw), descent, birthDay: birthDayFor(age, 0), home, parent: NO_PLACE, partner: NO_PLACE, flags: 0, paceFactor: 1 };
}

/** The golden section: steps of it round a circle never come close together. */
const AGE_STEP = 0.618034;

/**
 * One household of `size` at `home`, made from its own draws: an adult, a partner (half the time) or a flatmate, then children of a parent in the years for it, else more adults. Three and more are led by somebody of those years: they
 * are the families, and with too few children at first the city is full of old people all at once some weeks later. Returns the next free resident id.
 */
function composeHousehold(state: CityState, firstId: number, home: number, size: number): number {
  const draw = residentDraws(state.seed, home, STREAM.create, 2);
  // Each next grown-up a golden-section step on through the years, so that no city begins with many of one age, all old at once later.
  const spread = residentDraws(state.seed, 0, STREAM.create, 6)();
  let grownUps = 0;
  const adultAge = () => ADULT_AGE_MIN + Math.floor(((spread + (firstId + grownUps++) * AGE_STEP) % 1) * ADULT_AGE_RANGE);
  let id = firstId;
  const leadAge = size > 2 ? PARENT_AGE_MIN + Math.floor(draw() * (PARENT_AGE_MAX - PARENT_AGE_MIN)) : adultAge();
  const lead = adultSpec(draw, home, leadAge, drawGender(draw), drawDescent(descentDraws(state.seed, firstId, 0)));
  const adults = [lead];
  const ages = [leadAge];
  if (size >= 2) {
    const coupled = draw() < COUPLE_SHARE;
    const age = coupled ? Math.min(ADULT_AGE_MAX, Math.max(ADULT_AGE_MIN, leadAge + Math.floor((draw() * 2 - 1) * PARTNER_AGE_GAP))) : adultAge();
    const second = adultSpec(draw, home, age, coupled ? 1 - lead.gender : drawGender(draw), drawDescent(descentDraws(state.seed, firstId + 1, 0), coupled ? lead.descent : null));
    if (coupled) {
      const mansFamily = lead.gender === GENDER.male ? lead.familyName : second.familyName;
      lead.familyName = mansFamily;
      second.familyName = mansFamily;
      lead.partner = firstId + 1;
      second.partner = firstId;
    }
    adults.push(second);
    ages.push(age);
  }
  const mother = adults.findIndex((adult) => adult.gender === GENDER.female);
  const father = lead.partner === NO_PLACE ? 0 : adults[1 - mother]!.descent;
  const parentAge = mother === -1 ? 0 : ages[mother]!;
  const hasChildren = mother !== -1 && parentAge >= PARENT_AGE_MIN && parentAge <= PARENT_AGE_MAX;
  for (const adult of adults) createResident(state, id++, adult, 0);
  for (let member = adults.length; member < size; member++) {
    const age = hasChildren ? Math.floor(draw() * Math.min(CHILD_AGE_LIMIT, parentAge - ADULT_AGE)) : adultAge();
    const birthDraws = descentDraws(state.seed, id, 0);
    const spec = adultSpec(draw, home, age, drawGender(draw), hasChildren ? childDescent(adults[mother]!.descent, father, birthDraws) : drawDescent(birthDraws));
    if (hasChildren) {
      spec.parent = firstId + mother;
      spec.familyName = adults[mother]!.familyName;
      state.ints[(firstId + mother) * RESIDENT_INT_STRIDE + RESIDENT_INT.childCount]++;
    }
    createResident(state, id++, spec, 0);
  }
  return id;
}

function createCastMembers(state: CityState): void {
  const slots = new Map<string, number>();
  for (let id = 0; id < state.cast.length; id++) slots.set(state.cast[id]!.member.key, id);
  for (let id = 0; id < state.cast.length; id++) {
    const resolved = state.cast[id]!;
    const { member } = resolved;
    const castIndex = CAST.indexOf(member);
    const partner = member.partner === null ? undefined : slots.get(member.partner);
    const parent = member.parent === null ? undefined : slots.get(member.parent);
    const spec = {
      species: member.species,
      gender: member.gender,
      firstName: CAST_NAME_BASE + castIndex,
      familyName: member.family === "" ? NAME_NONE : CAST_NAME_BASE + castIndex,
      descent: member.descent,
      birthDay: -member.age,
      home: resolved.home,
      parent: parent ?? NO_PLACE,
      partner: partner ?? NO_PLACE,
      flags: FLAG.cast,
      paceFactor: member.paceFactor,
    };
    createResident(state, id, spec, 0);
    state.ints[id * RESIDENT_INT_STRIDE + RESIDENT_INT.role] = id + 1;
    if (resolved.workplace !== NO_PLACE) setWork(state, id, resolved.workplace, castTitleIndex(member));
    if (parent !== undefined) state.ints[parent * RESIDENT_INT_STRIDE + RESIDENT_INT.childCount]++;
  }
}

function giveStartingJobs(state: CityState, firstGenerated: number, end: number): void {
  for (let id = firstGenerated; id < end; id++) {
    const base = id * RESIDENT_INT_STRIDE;
    const age = ageOf(state, id, 0);
    if (age < JOB_AGE || age >= RETIRE_AGE) continue;
    const draw = residentDraws(state.seed, id, STREAM.create, 3);
    const place = draw() < EMPLOYMENT_RATE && !isHomeless(state, id) ? findWorkplace(state, id, 0, draw) : NO_PLACE;
    if (place === NO_PLACE) state.ints[base + RESIDENT_INT.flags] |= FLAG.jobless;
    else setWork(state, id, place, startingTitle(state, place, draw));
  }
}

function giveStartingCriminals(state: CityState, firstGenerated: number, end: number): void {
  for (let id = firstGenerated; id < end; id++) startingCrime(state, id, ageOf(state, id, 0), residentDraws(state.seed, id, STREAM.crime, 0)());
}

/** The share of the people who have no home but the shelter when a city begins. */
const HOMELESS_SHARE = 0.02;

function createHomeless(state: CityState, firstId: number, people: number): number {
  for (let id = firstId; id < firstId + people; id++) {
    const draw = residentDraws(state.seed, id, STREAM.street, 0);
    createResident(state, id, adultSpec(draw, state.index.shelter, ADULT_AGE_MIN + Math.floor(draw() * ADULT_AGE_RANGE), drawGender(draw), drawDescent(descentDraws(state.seed, id, 0))), 0);
  }
  return firstId + people;
}

/** The chance a household begins with 1, 2, 3, 4 or 5 people, cumulative: most who live alone or as two are in the flats, the families in the houses. */
const START_HOUSEHOLD = { flat: [0.8, 1], house: [0.08, 0.28, 0.52, 0.78, 1] } as const;

/** The seed moves a home's turn by up to this many turns either way. */
const RANK_SHUFFLE = 10;

/** The homes the city's first households take, near one another (`MapIndex.homesByRank`, stirred a little by the seed), and how many people each has: drawn sizes, larger only where the homes would run out. */
function startingHouseholds(seed: number, map: OpenWorldMap, homes: Int32Array, homeRoom: Uint8Array, people: number): { home: number; size: number }[] {
  const ranked = Array.from(homes, (home, turn) => ({ home, rank: turn + residentDraws(seed, home, STREAM.create, 4)() * RANK_SHUFFLE })).sort((first, second) => first.rank - second.rank || first.home - second.home);
  const out: { home: number; size: number }[] = [];
  let left = people;
  for (let at = 0; at < ranked.length && left > 0; at++) {
    const { home } = ranked[at]!;
    const sizeDraw = residentDraws(seed, home, STREAM.create, 5)();
    const drawn = 1 + (map.places[home]!.host === undefined ? START_HOUSEHOLD.house : START_HOUSEHOLD.flat).findIndex((chance) => sizeDraw < chance);
    const size = Math.min(left, homeRoom[home]!, Math.max(drawn, Math.ceil(left / (ranked.length - at))));
    out.push({ home, size });
    left -= size;
  }
  return out;
}

/**
 * The people of the neighbourhood from a seed and the map, at crowd time 0: the named cast (animals too), then `playableResidents` people in all (the cast counts among them) spread
 * over the homes, adults in work at the start in the proportion `EMPLOYMENT_RATE`. Nobody lives, works or goes beyond the walls.
 */
export function createCityState(seed: number, map: OpenWorldMap, playableResidents: number, signals: PedestrianSignals | null = null, transit: CityTransit | null = null): CityState {
  const index = buildMapIndex(map);
  const cast = resolveCast(index);
  const castHomes = castHomesOf(cast);
  const homes = index.homesByRank.filter((home) => !castHomes.has(home));
  const castPeople = cast.filter((resolved) => resolved.member.species === SPECIES.person).length;
  const generated = homes.length === 0 ? 0 : Math.max(0, playableResidents - castPeople);
  const capacity = cast.length + generated + Math.ceil(generated * GROWTH_HEADROOM) + MIN_SPARE_SLOTS;
  const startWeekday = Math.floor(residentDraws(seed, 0, STREAM.week, 0)() * DAYS_PER_WEEK);
  const state = new CityState(seed, map, index, cast, startHourOf(seed), startWeekday, capacity, castPeople + generated);
  state.signals = signals;
  state.transit = transit;
  state.targetPopulation = castPeople + generated;
  createCastMembers(state);
  let id = cast.length;
  const homeless = index.shelter === NO_PLACE ? 0 : Math.round(HOMELESS_SHARE * generated);
  for (const { home, size } of startingHouseholds(seed, map, homes, index.homeRoom, generated - homeless)) id = composeHousehold(state, id, home, size);
  id = createHomeless(state, id, homeless);
  giveStartingJobs(state, cast.length, id);
  giveStartingCriminals(state, cast.length, id);
  layOldStones(state);
  giveStartingFriends(state, cast.length, id);
  giveStartingDogs(state, cast.length, id);
  raiseStandingSigns(state);
  return state;
}
