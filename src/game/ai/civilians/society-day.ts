import { ADULT_AGE, ageDeathChance, birthDayFor, OLD_AGE, paceShareOf, SCHOOL_AGE, YEARS_PER_DAY } from "./civilian-ages.ts";
import { dayOf } from "./civilian-clock.ts";
import {
  BABY_DIFF_BASE,
  BIRTH_CAP_SHARE,
  CAR_SHARE,
  CHILDREN_SHARE_MAX,
  OLD_SHARE_MAX,
  COURTSHIP_CENTRE,
  COURTSHIP_ROLL_MAX,
  COURTSHIP_ROLL_MIN,
  CURE_CHANCE,
  FEAR_DAY_DECAY,
  FEAR_FLOOR,
  FIRE_CHANCE,
  FLAG,
  GENDER,
  HOME_CAPACITY,
  ILLNESS_DEATH_CHANCE,
  INJURED_DEATH_FACTOR,
  INJURY_BASE,
  JOB_AGE,
  JOB_FIND_CHANCE,
  LAST_BIRTH_AGE,
  LEAVE_HOME_AGE,
  LEAVE_HOME_CHANCE,
  MARRY_SHARE,
  MOVE_CHANCE,
  MOVE_IN_AGE_MAX,
  MOVE_IN_AGE_MIN,
  NEVER_TICK,
  NO_PLACE,
  PARTNER_SCAN,
  PARTNER_YEARS,
  PROMOTION_CHANCE,
  RELATIONSHIP_DIFF,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  RETIRE_AGE,
  ROLL_RANGE,
  SPECIES,
  STREAM,
  WOUND_DEATH_CHANCE,
} from "./civilian-constants.ts";
import { childDescent, descentDraws, drawDescent, drawFamilyName, drawFirstName } from "./civilian-descent.ts";
import { residentDraws } from "./civilian-draws.ts";
import { noteEvent, noteMoment, setInPlaster } from "./civilian-body.ts";
import { ANIMAL_LINE_MOST, EVENT_CODE, jobTitlesOf, NAME_NONE } from "./civilian-names.ts";
import { livesOffStory, roleOf, successionOf } from "./civilian-roles.ts";
import { ageOf, bornDayOf, CityState, isHomeless, isNamed, logHistory, markDirty, residentName, retractResident } from "./civilian-state.ts";
import { rollCrimeDay } from "./society-crime.ts";
import { goBackHome, isHeld } from "./society-custody.ts";
import { adopt, claimBed, foster, grownUpAt, homeFor, isExpecting, isNeededAtHome, isOnWayHome, moveFamily, moveHome } from "./society-family.ts";
import { fadeBonds, forgetFriend, warmTo } from "./society-friends.ts";
import { holdFuneral, vacatedHome } from "./society-funerals.ts";
import { givesUpAt, leaveStory } from "./society-heirs.ts";
import { collectRents, findHome, payDay } from "./society-money.ts";
import { leaveCar } from "./society-outage.ts";
import { releaseSeat } from "./society-seats.ts";
import { judgeAbsence } from "./society-work.ts";
import { createResident, drawGender, findWorkplace, setWork, startingTitle } from "./society.ts";

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function isLivingPerson(state: CityState, resident: number): boolean {
  return intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.species) === SPECIES.person;
}

/** Whether someone whose stay in hospital ends at `tick` died there of being run down or beaten: they are dead from now. The same draw at every age. */
export function diesOfWounds(state: CityState, resident: number, tick: number): boolean {
  if (intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) return false;
  if (residentDraws(state.seed, resident, STREAM.wound, intAt(state, resident, RESIDENT_INT.knockTick))() >= WOUND_DEATH_CHANCE) return false;
  die(state, resident, tick);
  return true;
}

/** The lowest free slot after the named residents (a dead resident's, or one never lived in), or -1. */
function firstFreeSlot(state: CityState): number {
  for (let slot = 0; slot < state.capacity; slot++) if (!isNamed(state, slot) && intAt(state, slot, RESIDENT_INT.alive) === 0) return slot;
  return -1;
}

/** The children `home`'s last grown-up leaves behind go to live with the nearest household that has room; with one of the home in the police's hands, until that one is out. */
function rehomeOrphans(state: CityState, home: number, day: number, tick: number): void {
  for (let child = 0; child < state.capacity; child++) {
    if (isNamed(state, child)) continue;
    if (!isLivingPerson(state, child) || intAt(state, child, RESIDENT_INT.home) !== home || ageOf(state, child, day) >= ADULT_AGE) continue;
    const parent = foster(state, home, day);
    if (parent === -1) return;
    const held = grownUpAt(state, home, day, -1, true);
    adopt(state, child, held === -1 ? parent : held);
    moveHome(state, child, intAt(state, parent, RESIDENT_INT.home), tick);
    noteEvent(state, child, EVENT_CODE.takenIn, residentName(state, parent), tick);
  }
}

/** `resident` dies at `tick`: a funeral is set, the family mourns, the home, the bed and the job are free, and children left alone are taken in. */
function die(state: CityState, resident: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  holdFuneral(state, resident, tick);
  forgetFriend(state, resident);
  releaseSeat(state, resident);
  leaveCar(state, resident, tick);
  leaveStory(state, resident);
  retractResident(state, resident);
  state.ints[base + RESIDENT_INT.alive] = 0;
  state.ints[base + RESIDENT_INT.pathCount] = 0;
  state.ints[base + RESIDENT_INT.departTick] = tick;
  state.ints[base + RESIDENT_INT.arriveTick] = tick;
  state.ints[base + RESIDENT_INT.nextDecisionTick] = NEVER_TICK;
  markDirty(state, resident);
  rehomeOrphans(state, intAt(state, resident, RESIDENT_INT.home), dayOf(tick, state.startHour), tick);
}

function retire(state: CityState, resident: number, tick: number): void {
  const place = intAt(state, resident, RESIDENT_INT.work);
  setWork(state, resident, NO_PLACE, 0);
  noteEvent(state, resident, EVENT_CODE.retired, place, tick);
}

function setFlag(state: CityState, resident: number, flag: number, on: boolean): void {
  const at = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags;
  const before = state.ints[at]!;
  state.ints[at] = on ? before | flag : before & ~flag;
  if (state.ints[at] !== before) markDirty(state, resident);
}

/** Who has no address finds work this much less often, and so does somebody for each time the police held her, up to three. */
const NO_ADDRESS = 0.15;
const RECORD = 0.3;
const RECORD_MOST = 3;
/** So many days out of the police's hands, and one time she was held is forgotten. */
const FORGOTTEN_DAYS = 14;
/** Work: the old retire, the jobless look for a place, the employed may be fired or promoted. */
function rollWork(state: CityState, resident: number, age: number, rolls: { job: number; work: number; pick: number; absent: number }, tick: number): void {
  const place = intAt(state, resident, RESIDENT_INT.work);
  if (age >= RETIRE_AGE) {
    if (place !== NO_PLACE) retire(state, resident, tick);
    return;
  }
  if (age < JOB_AGE || livesOffStory(state, resident)) return;
  if (place === NO_PLACE) {
    setFlag(state, resident, FLAG.jobless, true);
    if ((intAt(state, resident, RESIDENT_INT.flags) & FLAG.custody) !== 0 || rolls.job >= JOB_FIND_CHANCE * (isHomeless(state, resident) ? NO_ADDRESS : 1) * RECORD ** Math.min(RECORD_MOST, intAt(state, resident, RESIDENT_INT.holds))) return;
    const found = findWorkplace(state, resident, dayOf(tick, state.startHour), () => rolls.pick);
    if (found === NO_PLACE) return;
    setWork(state, resident, found, startingTitle(state, found, () => rolls.work));
    noteEvent(state, resident, EVENT_CODE.gotJob, found, tick);
    return;
  }
  if (intAt(state, resident, RESIDENT_INT.flags) & FLAG.laidOff) return;
  if (isHeld(state, resident, tick)) {
    judgeAbsence(state, resident, rolls.absent, tick);
    return;
  }
  if (rolls.work < FIRE_CHANCE) {
    setWork(state, resident, NO_PLACE, 0);
    setFlag(state, resident, FLAG.jobless, true);
    noteEvent(state, resident, EVENT_CODE.fired, place, tick);
    return;
  }
  const entry = state.map.places[place]!;
  const title = intAt(state, resident, RESIDENT_INT.jobTitle);
  if (rolls.work < FIRE_CHANCE + PROMOTION_CHANCE && title + 1 < jobTitlesOf(entry.kind, entry.sector).length) {
    setWork(state, resident, place, title + 1);
    noteEvent(state, resident, EVENT_CODE.promoted, place, tick);
  }
}

function link(state: CityState, first: number, second: number): void {
  state.ints[first * RESIDENT_INT_STRIDE + RESIDENT_INT.partner] = second;
  state.ints[second * RESIDENT_INT_STRIDE + RESIDENT_INT.partner] = first;
}

/** `resident` likes `other` more by `by` (`warmTo`): a line in her log when that makes them friends. */
export function befriend(state: CityState, resident: number, other: number, by: number, tick: number): void {
  if (warmTo(state, resident, other, by)) noteMoment(state, resident, EVENT_CODE.newFriend, residentName(state, other), tick);
}

/** Two who are both alone start seeing each other. */
export function startSeeing(state: CityState, first: number, second: number, tick: number): void {
  link(state, first, second);
  noteEvent(state, first, EVENT_CODE.relationship, residentName(state, second), tick);
  noteEvent(state, second, EVENT_CODE.relationship, residentName(state, first), tick);
}

/** A grown man of about her age with no partner and another family's name, from the residents after a drawn start. */
function findMate(state: CityState, woman: number, day: number, pick: number): number {
  const family = intAt(state, woman, RESIDENT_INT.familyName);
  const age = ageOf(state, woman, day);
  const start = Math.floor(pick * state.capacity);
  for (let step = 0; step < PARTNER_SCAN; step++) {
    const man = (start + step) % state.capacity;
    if (!isLivingPerson(state, man) || intAt(state, man, RESIDENT_INT.gender) !== GENDER.male) continue;
    if (intAt(state, man, RESIDENT_INT.flags) & (FLAG.cast | FLAG.custody) || intAt(state, man, RESIDENT_INT.partner) !== NO_PLACE) continue;
    const mans = ageOf(state, man, day);
    if (mans < ADULT_AGE || Math.abs(mans - age) > PARTNER_YEARS || intAt(state, man, RESIDENT_INT.familyName) === family) continue;
    return man;
  }
  return NO_PLACE;
}

/** Whether `resident` can move house at `tick`: in at home or at work, not out for the evening, reckoned from the old door, nor on the way back from it. */
function canMove(state: CityState, resident: number, tick: number): boolean {
  const place = intAt(state, resident, RESIDENT_INT.place);
  return (place === intAt(state, resident, RESIDENT_INT.home) || place === intAt(state, resident, RESIDENT_INT.work)) && !isOnWayHome(state, resident, tick);
}

/** They marry and live together, with the under-age children of both: at his home, else at hers, else (neither has room) each where they were. If only he can move that night (`canMove`), hers comes first. */
function marry(state: CityState, woman: number, man: number, day: number, tick: number): void {
  link(state, woman, man);
  state.ints[woman * RESIDENT_INT_STRIDE + RESIDENT_INT.familyName] = intAt(state, man, RESIDENT_INT.familyName);
  const manHome = intAt(state, man, RESIDENT_INT.home);
  const womanHome = intAt(state, woman, RESIDENT_INT.home);
  if (womanHome === manHome) claimBed(state, woman);
  else if (canMove(state, man, tick) && !canMove(state, woman, tick)) {
    if (!moveFamily(state, man, womanHome, day, tick)) moveFamily(state, woman, manHome, day, tick);
  } else if (!moveFamily(state, woman, manHome, day, tick)) moveFamily(state, man, womanHome, day, tick);
  noteEvent(state, woman, EVENT_CODE.married, residentName(state, man), tick);
  noteEvent(state, man, EVENT_CODE.married, residentName(state, woman), tick);
}

/** Whether the city has room for one more baby, those on the way counted: asked as one is conceived, so that none has to wait to be born. */
function hasRoomForBaby(state: CityState): boolean {
  let people = state.alive;
  for (let resident = 0; resident < state.capacity; resident++) if (!isNamed(state, resident) && isExpecting(state, resident) && isLivingPerson(state, resident)) people++;
  return people < state.targetPopulation * (1 + BIRTH_CAP_SHARE);
}

/** `mother`'s home is full: she moves to the emptiest one with her children, and the partner she lives with comes too; a day later when either is out. */
function makeRoomForBaby(state: CityState, mother: number, pick: number, day: number, tick: number): void {
  const partner = intAt(state, mother, RESIDENT_INT.partner);
  const together = partner !== NO_PLACE && intAt(state, partner, RESIDENT_INT.home) === intAt(state, mother, RESIDENT_INT.home) && !isNeededAtHome(state, partner, day);
  const homeless = isHomeless(state, mother);
  // With no home there is no old door to come back to: they move from wherever they are.
  if (!homeless && (!canMove(state, mother, tick) || (together && !canMove(state, partner, tick)))) return;
  const people = homeless ? (together ? 3 : 2) : Math.min(HOME_CAPACITY, state.occupants[intAt(state, mother, RESIDENT_INT.home)]! + 1);
  const home = homeFor(state, people, pick);
  if (home === NO_PLACE || !moveFamily(state, mother, home, day, tick)) return;
  noteEvent(state, mother, EVENT_CODE.moved, home, tick);
  if (!together || state.occupants[home]! >= HOME_CAPACITY - 1) return;
  moveHome(state, partner, home, tick);
  noteEvent(state, partner, EVENT_CODE.moved, home, tick);
}

const isHomeFull = (state: CityState, resident: number): boolean => state.occupants[intAt(state, resident, RESIDENT_INT.home)]! >= state.index.homeRoom[intAt(state, resident, RESIDENT_INT.home)]!;

/** The baby `mother` expects is born at her home the day after; while no slot is free, or no home has room for them, once there is one. */
function bearChild(state: CityState, mother: number, day: number, tick: number): void {
  const father = intAt(state, mother, RESIDENT_INT.expecting);
  const slot = firstFreeSlot(state);
  const draw = residentDraws(state.seed, mother, STREAM.birth, day);
  if (isHomeFull(state, mother)) makeRoomForBaby(state, mother, draw(), day, tick);
  if (slot === -1 || isHomeFull(state, mother)) return;
  state.ints[mother * RESIDENT_INT_STRIDE + RESIDENT_INT.expecting] = NO_PLACE;
  const gender = drawGender(draw);
  const descent = childDescent(intAt(state, mother, RESIDENT_INT.descent), intAt(state, mother, RESIDENT_INT.fatherDescent), descentDraws(state.seed, slot, day));
  const spec = {
    species: SPECIES.person,
    gender,
    firstName: drawFirstName(descent, gender, draw),
    familyName: intAt(state, mother, RESIDENT_INT.familyName),
    descent,
    birthDay: day,
    home: intAt(state, mother, RESIDENT_INT.home),
    parent: mother,
    partner: NO_PLACE,
    flags: 0,
    paceFactor: 1,
  };
  createResident(state, slot, spec, tick);
  state.ints[mother * RESIDENT_INT_STRIDE + RESIDENT_INT.childCount]++;
  noteEvent(state, slot, EVENT_CODE.born, residentName(state, mother), tick);
  noteEvent(state, mother, EVENT_CODE.baby, residentName(state, slot), tick);
  // He may have died since, and somebody else have his row.
  if (father === slot || intAt(state, mother, RESIDENT_INT.partner) !== father) return;
  state.ints[father * RESIDENT_INT_STRIDE + RESIDENT_INT.childCount]++;
  noteEvent(state, father, EVENT_CODE.baby, residentName(state, slot), tick);
}

/** The reference's courtship band: a grown woman may expect a baby by (and marry) a partner, start a relationship, or end one. */
function rollCourtship(state: CityState, woman: number, age: number, rolls: { court: number; pick: number; marry: number }, mayConceive: boolean, day: number, tick: number): void {
  const roll = rolls.court * ROLL_RANGE;
  if (roll <= COURTSHIP_ROLL_MIN || roll >= COURTSHIP_ROLL_MAX) return;
  const diff = Math.abs(roll - COURTSHIP_CENTRE) / 2;
  const partner = intAt(state, woman, RESIDENT_INT.partner);
  const mate = partner !== NO_PLACE ? partner : findMate(state, woman, day, rolls.pick);
  if (mate !== NO_PLACE && (intAt(state, mate, RESIDENT_INT.flags) & FLAG.custody) === 0 && age <= LAST_BIRTH_AGE && diff < BABY_DIFF_BASE - age / 2) {
    const room = state.occupants[intAt(state, woman, RESIDENT_INT.home)]! < HOME_CAPACITY;
    if (!mayConceive || !room || isExpecting(state, woman) || !hasRoomForBaby(state)) return;
    state.ints[woman * RESIDENT_INT_STRIDE + RESIDENT_INT.expecting] = mate;
    state.ints[woman * RESIDENT_INT_STRIDE + RESIDENT_INT.fatherDescent] = intAt(state, mate, RESIDENT_INT.descent);
    noteEvent(state, woman, EVENT_CODE.expecting, residentName(state, mate), tick);
    if (partner === NO_PLACE && rolls.marry < MARRY_SHARE) marry(state, woman, mate, day, tick);
  } else if (mate !== NO_PLACE && diff < RELATIONSHIP_DIFF && partner === NO_PLACE) {
    startSeeing(state, woman, mate, tick);
  } else if (diff > RELATIONSHIP_DIFF && partner !== NO_PLACE) {
    state.ints[woman * RESIDENT_INT_STRIDE + RESIDENT_INT.partner] = NO_PLACE;
    state.ints[partner * RESIDENT_INT_STRIDE + RESIDENT_INT.partner] = NO_PLACE;
    noteEvent(state, woman, EVENT_CODE.breakup, residentName(state, partner), tick);
    noteEvent(state, partner, EVENT_CODE.breakup, residentName(state, woman), tick);
  }
}

function rollHealth(state: CityState, resident: number, age: number, roll: number, tick: number): void {
  const injured = (intAt(state, resident, RESIDENT_INT.flags) & FLAG.injured) !== 0;
  if (injured && roll < CURE_CHANCE) {
    setFlag(state, resident, FLAG.injured, false);
    noteEvent(state, resident, EVENT_CODE.cured, NO_PLACE, tick);
  } else if (!injured && roll < (INJURY_BASE + age) / ROLL_RANGE) {
    setFlag(state, resident, FLAG.injured, true);
    setInPlaster(state, resident, tick);
    noteEvent(state, resident, EVENT_CODE.injured, NO_PLACE, tick);
  }
}

function rollMove(state: CityState, resident: number, pick: number, event: number, day: number, tick: number): void {
  if (!canMove(state, resident, tick) || isHomeless(state, resident) || intAt(state, resident, RESIDENT_INT.partner) !== NO_PLACE || intAt(state, resident, RESIDENT_INT.childCount) > 0 || isNeededAtHome(state, resident, day)) return;
  const home = homeFor(state, 1, pick);
  if (home === NO_PLACE || home === intAt(state, resident, RESIDENT_INT.home)) return;
  moveHome(state, resident, home, tick);
  noteEvent(state, resident, event, home, tick);
}

/** What a birthday changes: the pace, and at their ages the first day of school and the last, with (for some) a car. */
function growOlder(state: CityState, resident: number, age: number, day: number, tick: number): void {
  const before = ageOf(state, resident, day - 1);
  if (before === age || before < 0) return;
  state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace] *= paceShareOf(age) / paceShareOf(before);
  markDirty(state, resident);
  if (before < SCHOOL_AGE && age >= SCHOOL_AGE) noteEvent(state, resident, EVENT_CODE.startedSchool, NO_PLACE, tick);
  if (before >= ADULT_AGE || age < ADULT_AGE) return;
  noteEvent(state, resident, EVENT_CODE.leftSchool, NO_PLACE, tick);
  if (residentDraws(state.seed, resident, STREAM.trait, 1 + day)() >= CAR_SHARE) return;
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags] |= FLAG.hasCar;
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.carPlace] = intAt(state, resident, RESIDENT_INT.home);
}

function livesWithParent(state: CityState, resident: number): boolean {
  const parent = intAt(state, resident, RESIDENT_INT.parent);
  return parent !== NO_PLACE && intAt(state, parent, RESIDENT_INT.home) === intAt(state, resident, RESIDENT_INT.home);
}

/** One resident's day: the reference's chances, drawn from a stream keyed by (seed, resident, day) in a fixed order. */
function rollDay(state: CityState, resident: number, mayConceive: boolean, day: number, tick: number): void {
  const draw = residentDraws(state.seed, resident, STREAM.day, day);
  const rolls = { job: draw(), work: draw(), court: draw(), health: draw(), move: draw(), death: draw(), pick: draw(), marry: draw(), crime: draw(), absent: draw() };
  const age = ageOf(state, resident, day);
  const injured = (intAt(state, resident, RESIDENT_INT.flags) & FLAG.injured) !== 0;
  const yearly = injured ? ILLNESS_DEATH_CHANCE + ageDeathChance(age) * INJURED_DEATH_FACTOR : ageDeathChance(age);
  if (rolls.death < yearly * YEARS_PER_DAY) {
    die(state, resident, tick);
    return;
  }
  fadeBonds(state, resident);
  if ((day + resident) % FORGOTTEN_DAYS === 0 && intAt(state, resident, RESIDENT_INT.holds) > 0 && !isHeld(state, resident, tick)) {
    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.holds]!--;
    markDirty(state, resident);
  }
  growOlder(state, resident, age, day, tick);
  // Nobody has or conceives a child in a cell: a baby on the way is born the night after its mother is out.
  const held = (intAt(state, resident, RESIDENT_INT.flags) & FLAG.custody) !== 0;
  if (isExpecting(state, resident) && !held) bearChild(state, resident, day, tick);
  if (age < ADULT_AGE) goBackHome(state, resident, day, tick);
  rollWork(state, resident, age, rolls, tick);
  rollCrimeDay(state, resident, age, rolls.crime, tick);
  if (age >= JOB_AGE && !held && intAt(state, resident, RESIDENT_INT.gender) === GENDER.female) rollCourtship(state, resident, age, rolls, mayConceive, day, tick);
  rollHealth(state, resident, age, rolls.health, tick);
  if (age >= JOB_AGE && rolls.move < MOVE_CHANCE) rollMove(state, resident, rolls.pick, EVENT_CODE.moved, day, tick);
  else if (age >= LEAVE_HOME_AGE && rolls.move < LEAVE_HOME_CHANCE && livesWithParent(state, resident)) rollMove(state, resident, rolls.pick, EVENT_CODE.leftHome, day, tick);
  if (age >= JOB_AGE) payDay(state, resident, age, tick);
  if (isHomeless(state, resident) && !held) findHome(state, resident, rolls.pick, tick);
}

/** An animal of the cast lives this many years, by its own draw. */
const ANIMAL_YEARS = { least: 9, span: 6 } as const;

/** A day of one of the cast: a year older, and nothing else happens to her that her story does not tell. Age takes nobody from a story that is handed on before the years for it: there is time to learn it from her, unless she is run down or beaten. An animal that dies of age has a young one after it, with its story and its name. */
function rollNamedDay(state: CityState, resident: number, day: number, tick: number): void {
  const draw = residentDraws(state.seed, resident, STREAM.heir, -1 - day);
  const age = ageOf(state, resident, day);
  if (intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) {
    if (age >= ANIMAL_YEARS.least + ANIMAL_YEARS.span * residentDraws(state.seed, resident, STREAM.heir, bornDayOf(state, resident))()) followAnimal(state, resident, day, tick);
    return;
  }
  const role = roleOf(state, resident);
  const isHandedOn = successionOf(state, role) !== null;
  if ((!isHandedOn || age >= givesUpAt(state, role, resident)) && draw() < ageDeathChance(age) * YEARS_PER_DAY) {
    die(state, resident, tick);
    return;
  }
  growOlder(state, resident, age, day, tick);
  // A child of the cast with nothing to hand on lives like anybody else once grown up.
  if (age === ADULT_AGE && !isHandedOn) leaveStory(state, resident);
}

/** Names of animals go down from `NAME_NONE`: the second Biscuit, the third. */
function followAnimal(state: CityState, animal: number, day: number, tick: number): void {
  const base = animal * RESIDENT_INT_STRIDE;
  logHistory(state, animal, EVENT_CODE.youngOne, residentName(state, animal), tick);
  state.ints[base + RESIDENT_INT.familyName] = Math.max(NAME_NONE - ANIMAL_LINE_MOST, state.ints[base + RESIDENT_INT.familyName]! - 1);
  state.ints[base + RESIDENT_INT.birthDay] = day;
  state.ints[base + RESIDENT_INT.agelessDays] = 0;
  markDirty(state, animal);
}

/** Someone new moves into a free slot to keep the city near its target population: into a home a death left empty, else into the emptiest. */
function welcomeNewcomer(state: CityState, slot: number, day: number, tick: number): void {
  const draw = residentDraws(state.seed, slot, STREAM.arrival, day);
  const pick = draw();
  const vacated = vacatedHome(state, tick);
  const home = vacated !== NO_PLACE ? vacated : homeFor(state, 1, pick);
  if (home === NO_PLACE) return;
  const gender = drawGender(draw);
  const age = MOVE_IN_AGE_MIN + Math.floor(draw() * (MOVE_IN_AGE_MAX - MOVE_IN_AGE_MIN));
  const descent = drawDescent(descentDraws(state.seed, slot, day));
  const spec = {
    species: SPECIES.person,
    gender,
    firstName: drawFirstName(descent, gender, draw),
    familyName: drawFamilyName(descent, draw),
    descent,
    birthDay: birthDayFor(age, day),
    home,
    parent: NO_PLACE,
    partner: NO_PLACE,
    flags: FLAG.jobless,
    paceFactor: 1,
  };
  createResident(state, slot, spec, tick);
  noteEvent(state, slot, EVENT_CODE.arrived, home, tick);
}

function fadeFear(state: CityState): void {
  for (let node = 0; node < state.fear.length; node++) {
    if (state.fear[node] === 0) continue;
    state.fear[node] *= FEAR_DAY_DECAY;
    if (state.fear[node]! < FEAR_FLOOR) state.fear[node] = 0;
    state.fearDirty = true;
  }
}

/** The society's day tick: fear fades, each ordinary resident's chances play out, and newcomers fill the places the dead left. */
export function runGameDay(state: CityState, tick: number): void {
  const day = dayOf(tick, state.startHour);
  fadeFear(state);
  let children = 0;
  let old = 0;
  for (let resident = 0; resident < state.capacity; resident++) {
    if (!isLivingPerson(state, resident)) continue;
    const age = ageOf(state, resident, day);
    if (age < ADULT_AGE) children++;
    else if (age >= OLD_AGE) old++;
  }
  const mayConceive = children < CHILDREN_SHARE_MAX * state.targetPopulation;
  for (let resident = 0; resident < state.capacity; resident++) {
    if (isNamed(state, resident)) rollNamedDay(state, resident, day, tick);
    else if (isLivingPerson(state, resident)) rollDay(state, resident, mayConceive, day, tick);
  }
  collectRents(state, day, tick);
  // Some of the room past the target is left to the babies.
  while (state.alive < state.targetPopulation * (old > OLD_SHARE_MAX * state.alive ? 1 + 0.7 * BIRTH_CAP_SHARE : 1)) {
    const slot = firstFreeSlot(state);
    if (slot === -1) return;
    const before = state.alive;
    welcomeNewcomer(state, slot, day, tick);
    if (state.alive === before) return;
  }
}
