import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { ADULT_AGE } from "./civilian-ages.ts";
import { CRIME_KINDS, EVENT_KINDS, NEEDS, NEWS_KINDS, PURPOSES, codesOf } from "./resident-spine.ts";

/** Crowd time runs on one grid: a plan, an event and a society step all land on a tick of 1 / DECISION_HZ crowd seconds. */
export const DECISION_HZ = 2;
/** A crowd second is a game minute (owner: 1 game day = 24 real minutes). */
const GAME_SECONDS_PER_CROWD_SECOND = 60;
const SECONDS_PER_GAME_MINUTE = 60;
export const MINUTES_PER_GAME_HOUR = 60;
export const HOURS_PER_GAME_DAY = 24;
export const MINUTES_PER_GAME_DAY = MINUTES_PER_GAME_HOUR * HOURS_PER_GAME_DAY;
export const TICKS_PER_GAME_MINUTE = (DECISION_HZ * SECONDS_PER_GAME_MINUTE) / GAME_SECONDS_PER_CROWD_SECOND;
export const TICKS_PER_GAME_HOUR = TICKS_PER_GAME_MINUTE * MINUTES_PER_GAME_HOUR;
export const TICKS_PER_GAME_DAY = TICKS_PER_GAME_HOUR * HOURS_PER_GAME_DAY;
/** A plan for tick T is asked for at tick T - PLAN_LEAD_TICKS (2 s): a worker round trip is milliseconds, so the answer is in long before it is due. */
export const PLAN_LEAD_TICKS = 4;
/** An event at tick t changes whoever it names or draws in this many ticks later (6 s), and the society at the first hour tick from then on: a peer that hears of it this late still applies it on the same tick as the host. Over `PLAN_LEAD_TICKS`, under the shortest dwell. */
export const EVENT_LEAD_TICKS = 12;
/** Days in a week; Monday is day 0 of it, so Friday is 4 and Saturday 5. */
export const DAYS_PER_WEEK = 7;
export const FRIDAY = 4;
export const SATURDAY = 5;

/** Lines of life log kept per resident (owner: the look-at panel shows the last few). */
export const LOG_LINES = 8;
export const HISTORY_FIELD = { code: 0, subject: 1, tick: 2 } as const;
export const HISTORY_FIELDS = 3;
export const NEED = codesOf(NEEDS);
export const NEED_COUNT = Object.keys(NEEDS).length;
export const GENDER = { female: 0, male: 1 } as const;
export const SPECIES = { person: 0, cat: 1, dog: 2 } as const;
/** What a leg is for: a need's number, or one of the stories (`civilian-cast.ts`) or the bus out of the neighbourhood (the spine's rows, coded on from the needs). */
export const PURPOSE = codesOf(PURPOSES, NEED_COUNT);
/** What `RESIDENT_INT.flags` holds: in hospital, without a job, hurting, out of work while the workplace is closed, a named resident (no society chances, fixed age); jobless long enough to be broke, a criminal, wanted for an open crime or fight, in custody, a car owner, a coffee fan, a drinker, set out from outside a door (she found it shut, or stood out at it); on a leg by car the seat she has (`carSeatOf`: across from the driver's side, on the rear bench) and whether two get in at one of its doors, one after the other; on a leg on foot, that she reads her phone, and that she does so across the roads too. */
export const FLAG = { hurt: 1, jobless: 2, injured: 4, laidOff: 8, cast: 16, broke: 32, criminal: 64, wanted: 128, custody: 256, hasCar: 512, coffeeFan: 1024, drinker: 2048, fromOutside: 4096, seatAcross: 8192, seatBehind: 16384, takesTurns: 32768, reading: 65536, headDown: 131072 } as const;
/** A resident's integer row: society fields, then the leg and dwell the crowd walks, then the life log ring (`LOG_LINES` of `HISTORY_FIELDS`). -1 in a place field: none. */
export const RESIDENT_INT = {
  /** The first 16 are what the crowd reads of every civilian every frame, in the one cache line (64 bytes) a row starts on: keep them together. */
  alive: 0,
  species: 1,
  flags: 2,
  place: 3,
  fromPlace: 4,
  departTick: 5,
  arriveTick: 6,
  nextDecisionTick: 7,
  pathCount: 8,
  legPurpose: 9,
  driveLeaveTick: 10,
  driveParkTick: 11,
  driveFirst: 12,
  driveLast: 13,
  /** The last hazard this resident saw: the tick (NEVER_TICK: none), where in centimetres, and who was hurt there (a resident, -1: none). */
  alarmTick: 14,
  /** The moment after `alarmTick` they noticed it, in `ALARM_DELAY_STEPS_PER_SECOND` steps. */
  alarmDelay: 15,
  firstName: 16,
  /** A number drawn for her at birth: her face, her clothes and her traits are read from it, so neither a name, a wedding nor the family she comes from says anything of them. */
  who: 17,
  gender: 18,
  birthDay: 19,
  home: 20,
  work: 21,
  jobTitle: 22,
  shiftStart: 23,
  partner: 24,
  parent: 25,
  childCount: 26,
  moodEvent: 27,
  moodTick: 28,
  favouriteFood: 29,
  favouriteHangout: 30,
  favouriteShop: 31,
  decisionCount: 32,
  storyTick: 33,
  knockX: 34,
  knockZ: 35,
  knockTick: 36,
  historyHead: 37,
  /** The place whose kerb the resident's car stands at before its trip leaves (and when it has none); -1 for none. The car is the owner's, who has FLAG.hasCar; a housemate may drive it. */
  carPlace: 38,
  /** The index in the place's `Place.seats` the resident holds; -1 for none. One holder per seat. */
  seat: 39,
  /** Who they talk or argue with while they stand at a door (a resident, -1 for none). */
  companion: 40,
  joblessDays: 41,
  wantedUntilTick: 42,
  /** The tick an open crime began (NEVER_TICK for none) and its CRIME_KIND, place and victim (a resident, or -1: the place itself); cleared by a bust or when the wanted spell ends. */
  crimeTick: 43,
  crimeKind: 44,
  crimePlace: 45,
  crimeVictim: 46,
  crimeNotBefore: 47,
  /** The tick a fight was taken up (NEVER_TICK for none; the first blow falls later when one of them comes back for it), who the other fighter is (-1: none, or a player) and where it is, in centimetres. */
  fightTick: 48,
  fightPartner: 49,
  fightX: 50,
  fightZ: 51,
  /** The way a fighter faces, in `WALKER_BEARING_STEPS` of a turn (toward the player who shoved them; for two civilians, the lane they square up along); `NO_BEARING` with a car, or two civilians met at a door. */
  fightBearing: 52,
  /** The owner's car trip: the place it parks at (-1: none) and the ticks its driver gets in (it leaves) and it is parked (NEVER_TICK: none); the car is away, and nobody else's to take, from the reservation to the park tick. */
  carTo: 53,
  carLeaveTick: 54,
  carParkTick: 55,
  /** A driver's leg that goes by car: whose car (-1: none, a plain walk), the path indices where he gets in and out (-1: none) and the ticks he does (NEVER_TICK: none). */
  carOwner: 56,
  alarmX: 57,
  alarmZ: 58,
  alarmVictim: 59,
  /** A leg's waits at kerbs for a walk light: how many (0 to `MAX_WAITS`), the path index of the node each is at, and its length in ticks. */
  waitCount: 60,
  waitIndex0: 61,
  waitIndex1: 62,
  waitIndex2: 63,
  waitTicks0: 64,
  waitTicks1: 65,
  waitTicks2: 66,
  /** The seat or spot she held where her leg sets out from (`LEFT_LANE`: her buying lane; -1: none): she walks from it to the door before the leg departs. */
  leftSpot: 67,
  /** A fight that holds her walk (`startFight`): how many ticks of it she goes back to where they met. */
  fightBack: 68,
  /** How far (cm) she is drawn from where her row has her, and the tick it is whole at: it is gone `ASIDE_SECONDS` later. On a walk she is held until that tick by a fight. */
  asideX: 69,
  asideZ: 70,
  asideTick: 71,
  // PersonCore: her name now, the tick `RESIDENT_FLOAT`'s body and state were worked out to, and the ticks marks on her last until (0: none).
  familyName: 72,
  bodyTick: 73,
  blackEyeUntilTick: 74,
  bandageUntilTick: 75,
  plasterUntilTick: 76,
  /** The tick someone parts a fight she is in (NEVER_TICK: nobody does). */
  fightPartedTick: 77,
  // CityServices: the tick of her walk she is done with what she carries (NEVER_TICK: nothing) or bends for litter, and what: its `LITTER` kind plus one, or -1 less the piece's slot.
  handTick: 78,
  handWhat: 79,
  /** NightLife. The people she likes, one to a slot (`society-friends.ts`): who, times `BOND_STEP`, plus how much (1 to `BOND_MOST`); -1: a free slot. */
  friend0: 80,
  friend1: 81,
  friend2: 82,
  friend3: 83,
  /** The group she is out with (`society-groups.ts`): who leads it (-1: none), a `GROUP`, the place they meet at, the one they are off to or at, and the tick they set out together (once she is in none: when she was last out, or asked). */
  groupLead: 84,
  groupKind: 85,
  groupMeet: 86,
  groupPlace: 87,
  groupTick: 88,
  /** What she will do part way through this leg or stay (a `CUE`, `society-nightlife.ts`) and the tick of it (NEVER_TICK: nothing). */
  cueTick: 89,
  cue: 90,
  /** What she does for a while on top of the leg or stay she is on (an `ACTIVITY`, 0: nothing), from and until which tick; in the street, held there by `asideTick`, the spot (cm) and the way she faces (`WALKER_BEARING_STEPS` of a turn). */
  act: 91,
  actTick: 92,
  actUntilTick: 93,
  actX: 94,
  actZ: 95,
  actBearing: 96,
  /** LifeCycle. Her place among her home's beds (`Place.beds`), -1: none. */
  bed: 97,
  /** The father of the baby she expects, born on the next game day there is room for it; -1: none. */
  expecting: 98,
  /** The grown-up a small child is out with, who takes them along wherever they go; and the child a grown-up has along. -1: none. */
  guardian: 99,
  charge: 100,
  /** The grave (its serial number) whose funeral they go to and their spot at it, -1: none; and the tick the family's mourning ends. */
  funeral: 101,
  funeralSpot: 102,
  mournUntil: 103,
  /** What she has put by (over 0) or owes at cards (under 0), in coins (`RENT`, `PURSE_MOST`). */
  purse: 104,
  /** The cell she is in while she is held (`cellOf`), -1: none. */
  cell: 105,
  /** How often she has been held for something she did (`holdTicks`). */
  holds: 106,
  /** For how many days her household has been behind with the rent (`collectRents`). */
  rentMissed: 107,
  /** FamilyTone. Her family's background, her skin and her natural hair (`civilian-descent.ts`); and those of the father of the baby she expects, who may be gone when it is born. */
  descent: 108,
  fatherDescent: 109,
  history: 110,
  /** Heirs, after the log's `LOG_LINES`: the story she has (its place in the cast plus one; -1: none; 0: a row saved before there were any), the one she learns (plus one; 0: none), how far she is (`STAGE`) and the lessons she has had in that. */
  role: 134,
  learns: 135,
  stage: 136,
  lessons: 137,
  /** The game days of her life in which she grew no older: one of the cast in a city saved when they did not. */
  agelessDays: 138,
  /** Rumors: what she has heard, `MEMORIES` of them (`rumor-memory.ts`); 0: nothing. Two numbers of the row are left (142, 143): one more makes it 64 bytes longer. */
  rumor0: 139,
  rumor1: 140,
  rumor2: 141,
} as const;
/** What the city keeps of a grave (`CityState.graves`): the packed name, the game days of birth and death, the tick its funeral begins and its stone stands from, and the home the dead one left (-1: none). */
export const GRAVE_FIELD = { name: 0, bornDay: 1, diedDay: 2, funeralTick: 3, home: 4 } as const;
export const GRAVE_FIELDS = 5;
/** A row is a whole number of 64-byte cache lines (16 ints), so the hot fields at its start share one. */
const ROW_ALIGN_INTS = 16;
export const RESIDENT_INT_STRIDE = Math.ceil((RESIDENT_INT.rumor2 + 1) / ROW_ALIGN_INTS) * ROW_ALIGN_INTS;
/**
 * A resident's float row: the needs as they stood at the decision that made the leg, their rise rates (per game hour), the speed of the leg or stay they are on (m/s), their lateral offset (m) and their own walking pace (m/s: the leg's speed is this, or the drive's);
 * then body and state, each 0..1, as they stood at `RESIDENT_INT.bodyTick` (weight, strength and fitness: 0.5 is the usual build; strain: the stress of the last days), and the share of its rest that this stay at home loses to drink.
 */
export const RESIDENT_FLOAT = {
  needs: 0,
  rates: NEED_COUNT,
  speed: 2 * NEED_COUNT,
  lateral: 2 * NEED_COUNT + 1,
  pace: 2 * NEED_COUNT + 2,
  drunk: 2 * NEED_COUNT + 3,
  stress: 2 * NEED_COUNT + 4,
  weight: 2 * NEED_COUNT + 5,
  strength: 2 * NEED_COUNT + 6,
  fitness: 2 * NEED_COUNT + 7,
  strain: 2 * NEED_COUNT + 8,
  sleepLoss: 2 * NEED_COUNT + 9,
} as const;
export const RESIDENT_FLOAT_STRIDE = RESIDENT_FLOAT.sleepLoss + 1;
/** A tick no decision ever reaches, and no place. */
export const NEVER_TICK = 2147483647;
export const NO_PLACE = -1;
export const NO_CELL = -1;
/** A first or family name at or over this indexes the cast table (`civilian-cast.ts`), a job title at or over `CAST_TITLE_BASE` too. */
export const CAST_NAME_BASE = 1000;
export const CAST_TITLE_BASE = 100;

/**
 * Event kinds of the host's input triples (kind, subject, crowd seconds). A knock's subject is the civilian run down; a wreck's the place; a crime's, a bust's and a jaywalk arrest's the resident; a push's and a fight's the
 * victim, followed by a triple of the same seconds naming the other party: `alongside` a civilian, `walker` a human player on foot (its subject his bearing from the victim, in `WALKER_BEARING_STEPS` of a turn); `car` a car that nudged them (its subject the bearing to it, in the same steps); none: a car with no bearing.
 * Inside the brain a civilian pair is one subject, victim + capacity * (other + 1). A `copDown` (a car knocked a foot cop down; subject: the cop) is the police's: it rides the log and the brain drops it.
 * An `ambulance` (someone run down has stayed down long enough for a call; subject: them) makes the nearest person out at a door the caller; a `danger` (a crash, or a car heading at someone; subject: the walk-graph node nearest) alarms those who see it.
 * An `ambulanceStage` (the ambulance changed state or car; subject: its car index times 4 plus its state) tells a client where the ambulance is, which it has no traffic to know: it rides the log and the brain drops it.
 * An `arrestRide` (an arrested resident and her cop start getting into a patrol car) and an `arrestAlight` (they start getting out: it is at the station, or it found no way there; or they do not ride in it after all) are each two triples of the same seconds: the resident, then the engine's index of the car. A client reads them to have the pair get in and out as the host's does (its own law has no patrol cars); the player on foot's arrest names `ARREST_PLAYER_RESIDENT`. The brain drops both kinds.
 * An `arrestWreck` (the car they ride in has crashed and stands) is two triples in the same way; a `brokeOut` (the arrested one, a resident or a player by `playerSubject`, climbed out of it and ran) is one: every peer's law lets her out at that second, and the brain holds it against a resident.
 * An `arrestCar` is two triples in the same way, before them: the car the pair waits for has come (`NO_CAR_COMES`: none does, they walk), so a client's pair waits as long and walks to the same car.
 */
/** A `spared` (the hook took a suspect out of the police's hands; subject: the resident) is the police's: every peer's law lets her go at that second, and the brain drops it. */
/** A `footChase` (the cops were sent after a player on foot) and a `footArrest` (a cop has a player on foot in custody) name the player and the cop in one subject (`playerCopSubject`); every peer's law opens the chase and the arrest of that player at that second, the machine whose player it is leads him through it, and the brain drops both. */
export const EVENT_KIND = codesOf(EVENT_KINDS);
/** What people talk about (`NEWS_KINDS`). */
export const NEWS = codesOf(NEWS_KINDS);
/** The subject of actor 0's arrest in a ride or alighting (the wire's subject is 16 bits: no resident is this); actor `n`'s is `n` below it. */
const ARREST_PLAYER_RESIDENT = 65535;
/** A `chaseStep` names a player and the step the police's chase of him is on: the actor times this and the step (0: it is over), and what it is for (`WHY`) over all the players. His own machine shows it, and ends his chase on foot with it. */
export const CHASE_STEP_STRIDE = 8;
export function chaseSubject(actor: number, step: number, why: number): number {
  return (why * PLAYER_ACTORS + actor) * CHASE_STEP_STRIDE + step;
}
export function actorOfChase(subject: number): number {
  return Math.floor(subject / CHASE_STEP_STRIDE) % PLAYER_ACTORS;
}
export function whyOfChase(subject: number): number {
  return Math.floor(subject / (CHASE_STEP_STRIDE * PLAYER_ACTORS));
}
/** The car of an `arrestCar` when no patrol car takes the two: no car of the engine's list is this. */
export const NO_CAR_COMES = 255;
/** Players on foot the law tracks at once: one actor (a car index) for each seat of a room. */
export const PLAYER_ACTORS = 8;
/** The subject naming actor `actor`'s arrest in an `arrestRide` or `arrestAlight`. */
export function playerSubject(actor: number): number {
  return ARREST_PLAYER_RESIDENT - actor;
}
/** The actor a ride's or alighting's subject names, -1 for a resident's. */
export function actorOfSubject(subject: number): number {
  const actor = ARREST_PLAYER_RESIDENT - subject;
  return actor >= 0 && actor < PLAYER_ACTORS ? actor : -1;
}
/** Cop numbers a `footChase` or `footArrest` subject can carry, beside the actor. */
const PLAYER_COP_STRIDE = 8;
/** Where those subjects start counting down from: below every actor's `playerSubject`. */
const PLAYER_COP_TOP = ARREST_PLAYER_RESIDENT - PLAYER_ACTORS;
/** The subject of a `footChase` or `footArrest`: actor `actor` and foot cop `cop` (-1: no cop is named). */
export function playerCopSubject(actor: number, cop: number): number {
  return PLAYER_COP_TOP - actor * PLAYER_COP_STRIDE - (cop + 1);
}
/** The actor a `footChase` or `footArrest` subject names, -1 when it names none. */
export function actorOfCopSubject(subject: number): number {
  const offset = PLAYER_COP_TOP - subject;
  return offset >= 0 && offset < PLAYER_ACTORS * PLAYER_COP_STRIDE ? Math.floor(offset / PLAYER_COP_STRIDE) : -1;
}
/** The cop a `footChase` or `footArrest` subject names, -1 for none. */
export function copOfCopSubject(subject: number): number {
  return ((PLAYER_COP_TOP - subject) % PLAYER_COP_STRIDE) - 1;
}
/** The subject of an `askedPlayer`: which cop had a word with which player. From 0 up, as the brain hears it too. */
export function askSubject(actor: number, cop: number): number {
  return actor * PLAYER_COP_STRIDE + cop;
}
export function actorOfAsk(subject: number): number {
  return Math.floor(subject / PLAYER_COP_STRIDE);
}
export function copOfAsk(subject: number): number {
  return subject % PLAYER_COP_STRIDE;
}
/** A fight's bearing that is none (two civilians face each other; a car is not faced). */
export const NO_BEARING = -1;
/** `RESIDENT_INT.fightPartner` when the other fighter is a human player on foot (-1 is none, or a car). */
export const FIGHT_PLAYER = -2;
export const EVENT_TRIPLE = 3;
/** An event with a spot waits in the queue with the spot over its subject, from this unit on (`queueEvents`). */
export const EVENT_WORD = 65536;
/** Society effects of a wreck or knock: what the corner is feared at, within FEAR_RADIUS metres of the spot (falling off linearly to 0 at the edge). */
export const WRECK_FEAR = 1;
export const KNOCK_FEAR = 0.8;
export const FEAR_RADIUS = 40;
/** Fear halves every game day and under FEAR_FLOOR is gone. */
export const FEAR_DAY_DECAY = 0.5;
export const FEAR_FLOOR = 0.03;
/** Path cost per metre at fear 1 is 1 + FEAR_COST_FACTOR: a walker takes a street 7 times as long over the feared one. At night the block shies from a feared corner twice as hard. */
export const FEAR_COST_FACTOR = 6;
export const NIGHT_FEAR_WEIGHT = 2;
export const NIGHT_FROM_HOUR = 20;
export const NIGHT_TO_HOUR = 5;
/** A feared door's utility is divided by 1 + FEAR_AVOID * fear. */
export const FEAR_AVOID = 4;
/** Fear at a resident's spot that turns the mood to afraid. */
export const AFRAID_FEAR = 0.2;
/** A wrecked place stays shut this many game days; a family whose stoop was wrecked stays angry this many. */
export const CLOSED_DAYS = 2;
const ANGRY_DAYS = 3;
export const ANGRY_HOLD_TICKS = ANGRY_DAYS * TICKS_PER_GAME_DAY;
/** A knocked civilian is in hospital this many game days (12 real minutes), then back home. */
const HOSPITAL_DAYS = 0.5;
export const HOSPITAL_TICKS = HOSPITAL_DAYS * TICKS_PER_GAME_DAY;
/** The needs of someone just out of hospital: tired, hungry, nothing else pressing. */
export const HOSPITAL_NEEDS = [0.5, 0.6, 0, 0.1, 0.1, 0.1] as const;
/** How long a street or society event colours a mood (game hours). */
const MOOD_HOLD_HOURS = 18;
export const MOOD_HOLD_TICKS = MOOD_HOLD_HOURS * TICKS_PER_GAME_HOUR;
/** Trouble she only saw frightens her for this long: 18 h of it left every witness of one crash afraid into the next day, half the city at a time. */
export const SCARE_HOLD_TICKS = TICKS_PER_GAME_HOUR;
/** A need at or over this reads as the mood (hungry, exhausted...). */
export const MOOD_NEED_LEVEL = 0.75;
/** A crash this close (m) to the garage's door gets the mechanic out to look, for this many game minutes. */
export const MECHANIC_REACH = 60;
export const MECHANIC_LOOK_MINUTES = 25;
/** The pirate radio comes on at this hour: the houses of the blocks it reaches (A1, A2: block numbers from 0) hear the static. */
export const RADIO_HOUR = 0;
export const RADIO_BLOCKS = [0, 1] as const;
/** The static annoys its hearers for the night (game hours), not into the next evening: 18 h of it each midnight left two blocks annoyed most of the day and sent them drinking to forget. */
export const STATIC_HOLD_TICKS = 3 * TICKS_PER_GAME_HOUR;
/** A hangover is over by the afternoon. */
export const HANGOVER_HOLD_TICKS = 7 * TICKS_PER_GAME_HOUR;

/** The walk: speed (m/s) by species is a person's brisk pace, a cat's trot and a dog's lope, each with +-15 % per resident; lateral offsets of +-1 m keep walkers apart, fading in over the first and last 3 m of a path. */
export const SPECIES_SPEED = [1.4, 2.2, 2.6] as const;
export const WALK_SPEED_SPREAD = 0.15;
export const LATERAL_MAX = 1;
/** More rain than this and people stay in or go in. */
export const LEAST_RAIN = 0.2;
export const LATERAL_FADE_DISTANCE = 3;
/** Longest path (nodes) a leg may hold; a longer one is not walked. */
export const MAX_PATH_NODES = 128;
/** A zebra crossing costs as many extra metres in a path (a wait at the kerb). */
export const CROSSING_COST = 6;
/** A story leaves this many ticks (3 s) earlier than the walk needs so that a longer route round fear still arrives on time. */
export const SCHEDULE_SLACK_TICKS = 6;

/** The nine blocks, three by three: A1 is the north-west one; numbers run west to east, letters north to south. A story sends a walker to one block a day, stepping this many blocks a day (coprime with 9: every block in nine days). */
export const BLOCK_COLUMNS = 3;
export const BLOCK_ROWS = 3;
export const BLOCK_COUNT = BLOCK_COLUMNS * BLOCK_ROWS;
export const BLOCK_DAY_STEP = 4;
/** North is toward lower z on the map (the planner's convention: row A is where z is least). */
export const NORTH_IS_LOW_Z = true;

/** Society size: spare slots over the start population for births and arrivals, and the most the population may grow over its target by births. */
export const GROWTH_HEADROOM = 0.15;
export const MIN_SPARE_SLOTS = 6;
export const BIRTH_CAP_SHARE = 0.1;
export const MOVE_IN_AGE_MIN = 18;
export const MOVE_IN_AGE_MAX = 45;
/** Start population: adults of every age a life has, or all grow old at once; a couple in half of the households of two or more; the rest of a family are children under 16. */
export const ADULT_AGE_MIN = 18;
export const ADULT_AGE_MAX = 79;
export const ADULT_AGE_RANGE = ADULT_AGE_MAX - ADULT_AGE_MIN;
export const CHILD_AGE_LIMIT = ADULT_AGE;
export const COUPLE_SHARE = 0.5;
/** The share of people who are women. */
export const FEMALE_SHARE = 0.5;
export const PARENT_AGE_MIN = 22;
export const PARENT_AGE_MAX = 55;
export const PARTNER_AGE_GAP = 8;
/** A home takes this many people before a mover looks elsewhere. */
export const HOME_CAPACITY = 6;
/** A flat has one double bed. */
export const FLAT_CAPACITY = 2;
/** Jobs: from this age; the share of adults employed at the start; retirement; a floor area per job (m2, a counter or a desk) and the least and most a place employs. */
export const JOB_AGE = ADULT_AGE;
export const EMPLOYMENT_RATE = 0.75;
export const RETIRE_AGE = 65;
export const AREA_PER_JOB = 45;
export const MIN_JOBS = 2;
export const MAX_JOBS = 80;
/** Shifts are drawn to start between these hours (inclusive); at a place with hours `shiftStartOf` moves one that would run past its close. */
export const SHIFT_START_MIN = 6;
export const SHIFT_START_SPAN = 6;
/** A shift at a place with hours starts at most this long before it shuts: a work dwell (`DWELL_MINUTES` work, 7-9 h) rounded. */
export const SHIFT_FIT_HOURS = 8;
/** Staff come in up to this long before the doors open and close up for this long after they shut (game minutes, tuned by feel). */
export const SHIFT_OPEN_LEAD_MINUTES = 30;
export const SHIFT_CLOSE_LAG_MINUTES = 30;
/** Staff do not set out for a shift with less than this left of it (game minutes, tuned by feel). */
export const SHIFT_LEAST_MINUTES = 60;
/** A favourite is one of this many nearest places of its kind. */
export const FAVOURITE_POOL = 3;

/** Reference doTime chances per game day (`societymeta.js`: rolls of 5000 for fired 30, promoted 30, injured 25 + age, cured 50, moved 8, died age or 2 x age); the courtship band is its roll 1500-2500 of 5000 for women over 16. A game day is one doTime step: a person ages a year a day. */
export const ROLL_RANGE = 5000;
export const FIRE_CHANCE = 30 / ROLL_RANGE;
export const PROMOTION_CHANCE = 30 / ROLL_RANGE;
export const INJURY_BASE = 25;
export const CURE_CHANCE = 0.3;
export const MOVE_CHANCE = 8 / ROLL_RANGE;
/** A year's chance of death for the ill whatever their age, and how many times as often they die of their age; someone run down or beaten into hospital does not come back from it this often. */
export const ILLNESS_DEATH_CHANCE = 0.02;
export const INJURED_DEATH_FACTOR = 3;
export const WOUND_DEATH_CHANCE = 0.06;
/** A woman has children up to this age, with a man at most this many years from her. */
export const LAST_BIRTH_AGE = 45;
export const PARTNER_YEARS = 15;
/** No baby is conceived while the under-age are over this share of the city: past it the school fills and the streets empty of grown-ups. */
export const CHILDREN_SHARE_MAX = 0.24;
/** While a larger share of the people is old, there are jobs and homes for younger ones: they move in though the city is as full as it was made for. */
export const OLD_SHARE_MAX = 0.24;
/** The chance a day that a grown child of this age moves out of the parents' home. */
export const LEAVE_HOME_AGE = 20;
export const LEAVE_HOME_CHANCE = 0.15;
export const COURTSHIP_ROLL_MIN = 1500;
export const COURTSHIP_ROLL_MAX = 2500;
export const COURTSHIP_CENTRE = 2000;
/** The reference's `diff` (half the distance of the roll from the centre): a baby under BABY_DIFF_BASE - age / 2, a relationship under RELATIONSHIP_DIFF, a break-up over it. */
export const BABY_DIFF_BASE = 100;
export const RELATIONSHIP_DIFF = 100;
/** The share of new parents who marry (the reference's 7 in 10). */
export const MARRY_SHARE = 0.7;
/** The share of the jobless working age who find a job on a day. */
export const JOB_FIND_CHANCE = 0.5;
/** A partner is looked for among this many residents from a drawn start. */
export const PARTNER_SCAN = 64;

/** Need rise per game hour: rest is full in 24 h, food in 9.5, work in 32, social in 13.5, errand in 125, solitude in 28, so that each can be met in a day that has room for three trips; each resident's own rate is within +-RATE_SPREAD of it. */
export const NEED_RATE_PER_HOUR = [1 / 24, 1 / 9.5, 1 / 32, 1 / 13.5, 1 / 125, 1 / 28] as const;
export const RATE_SPREAD = 0.3;
/** A start need is a draw up to this. */
export const START_NEED_MAX = 0.5;
/** Stays that ease needs like no kind of place does: rows of `RELIEF_PER_MINUTE` after the kinds'. */
export const STAY = { school: 7, homeAlone: 8, party: 9 } as const;
/** Game minutes in which work fills the need of it, and a party's food its guest: a shift is longer than the one, an evening out than the other. */
const WORK_MINUTES = 270;
const PARTY_MEAL_MINUTES = 60;
/** Need relief per game minute of a stay (rows: PLACE_KIND order home, work, food, shop, hangout, hide, transit, then `STAY`; columns: NEED order). At home a body at rest gets hungry slower; housemates, workmates and classmates are company, and leave less quiet than living alone. */
export const RELIEF_PER_MINUTE = [
  [1 / 220, 1 / 800, 0, 1 / 600, 0, 1 / 720],
  [0, 0, 1 / WORK_MINUTES, 1 / 720, 0, 0],
  [0, 1 / 22, 0, 1 / 200, 0, 0],
  [0, 0, 0, 0, 1 / 12, 0],
  [0, 0, 0, 1 / 110, 0, 0],
  [1 / 600, 0, 0, 0, 0, 1 / 35],
  [0, 0, 0, 0, 1 / 9, 0],
  [0, 0, 0, 1 / 400, 0, 0],
  [1 / 220, 1 / 800, 0, 1 / 1100, 0, 1 / 400],
  [0, 1 / PARTY_MEAL_MINUTES, 0, 1 / 110, 0, 0],
] as const;
/** Whoever is at work or at school eats there once she is this hungry. */
export const LUNCH_HUNGER = 0.6;
/** The share of meals people with a home have there. */
export const EATS_IN_SHARE = 0.15;
/** The least and most game minutes a dwell lasts per place kind (home, work, food, shop, hangout, hide, transit): the least is over `EVENT_LEAD_TICKS`, so a civilian run down between two legs is still on the one the event found them on. */
export const DWELL_MINUTES = [
  [180, 540],
  [420, 540],
  [25, 55],
  [10, 35],
  [80, 220],
  [30, 90],
  [8, 20],
] as const;
/** Away on the bus: the only way out of the neighbourhood; a bus stop that is the way out holds a visitor this long (game minutes), and an errand takes it this share of the time. */
export const AWAY_MINUTES = [90, 300] as const;
export const EXIT_STOP_SHARE = 0.3;
/** With no need worth a walk a resident stays where they are this long (game minutes). */
export const STAY_MINUTES = 30;
/** The least utility worth leaving for. */
export const STAY_UTILITY = 0.07;
/** Utility = urgency x time-of-day weight / (1 + metres / DISTANCE_SCALE); a drawn jitter of +-DECISION_JITTER spreads equal choices. */
export const DISTANCE_SCALE = 120;
export const DECISION_JITTER = 0.1;
/** The favourite of a kind is chosen over the nearest open one this share of the time. */
export const FAVOURITE_CHANCE = 0.5;
/** First decisions fall within this many ticks of the start. */
export const INITIAL_SPREAD_TICKS = 240;
/** Place kinds that employ people. */
export const WORKPLACE_KINDS = [PLACE_KIND.work, PLACE_KIND.food, PLACE_KIND.shop, PLACE_KIND.hangout, PLACE_KIND.transit] as const;
/** Work is chosen only in the hours from one before a shift starts to four after it (leaving for work late in a shift is not worth it); other hours weigh WORK_OFF_SHIFT. */
export const SHIFT_HOURS_BEFORE = 1;
export const SHIFT_HOURS_AFTER = 4;
export const WORK_OFF_SHIFT = 0.05;
/** On a Friday evening this share of those wanting company go to the Okafors' rooftop deck, from the first to the last hour. */
export const PARTY_INVITE_SHARE = 0.3;
export const PARTY_FIRST_HOUR = 19;
export const PARTY_LAST_HOUR = 23;
/** Weight of each need by hour of the day (rows: NEED order, 24 hours from midnight): rest at night, meals at 7-9, 12-14 and 17-21, company from late morning to night, errands in shop hours; work is by shift. */
export const HOUR_WEIGHTS = [
  [1, 1, 1, 1, 1, 1, 0.8, 0.4, 0.15, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.8, 1, 1],
  [0.1, 0.1, 0.1, 0.1, 0.1, 0.2, 0.5, 0.9, 0.9, 0.5, 0.35, 0.6, 1, 1, 0.6, 0.35, 0.4, 0.9, 1, 1, 1, 0.8, 0.5, 0.3],
  [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  [0.1, 0.05, 0, 0, 0, 0, 0, 0.1, 0.3, 0.5, 0.6, 0.7, 0.7, 0.8, 0.9, 1, 1, 1, 1, 1, 1, 1, 0.8, 0.4],
  [0, 0, 0, 0, 0, 0, 0.1, 0.4, 0.8, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0.9, 0.7, 0.4, 0, 0],
  [0.2, 0.1, 0.1, 0.1, 0.1, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.5, 0.4, 0.3],
] as const;
/** A place with opening hours weighs this much outside them. */
export const CLOSED_HOURS_WEIGHT = 0.1;

/** A home's rent for a week, in coins. */
export const RENT = 12;
/** What a room asks of somebody without a job or an address: so many rents at once. */
export const DEPOSIT_RENTS = 3;
/** The most coins anybody has put by. */
export const PURSE_MOST = DEPOSIT_RENTS * RENT;

/** Salts of the draw streams (`residentDraws`): one per kind of choice, so adding a draw to one never moves another. */
export const STREAM = { create: 1, day: 2, decision: 3, arrival: 4, birth: 5, clock: 6, week: 7, block: 8, seat: 9, crime: 10, fight: 11, trait: 12, alarm: 13, cross: 14, household: 15, punch: 16, brawl: 17, truant: 18, grave: 19, outing: 20, late: 21, wound: 22, litter: 40, group: 50, nightlife: 51, antics: 52, ride: 60, tenants: 61, street: 62, money: 63, roof: 70, pets: 80, cell: 90, who: 100, descent: 101, officer: 102, repair: 103, power: 104, heir: 110, golf: 111, iceCream: 120, rumor: 121, blockParty: 130, voice: 140, said: 141, witness: 142 } as const;
/** Odd multipliers that scramble (seed, resident, salt, index) into a mulberry32 seed. */
export const MIX_RESIDENT = 0x9e3779b9;
export const MIX_SALT = 0x85ebca6b;
export const MIX_INDEX = 0xc2b2ae35;

/** Centimetres per metre: a knock's spot is kept in whole centimetres in the integer row. */
export const CENTIMETRES_PER_METRE = 100;

/** What a crime is, in `RESIDENT_INT.crimeKind` (0 none). */
export const CRIME_KIND = codesOf(CRIME_KINDS);
export const NO_SEAT = -1;
/** Nobody's idea (`society-ideas.ts`), and how long (ticks) one waits for the decision it is for. */
export const NO_IDEA = -1;
export const IDEA_TICKS = TICKS_PER_GAME_HOUR;

/**
 * A drive: a trip of at least `DRIVE_MIN_BLOCKS` blocks (a block's walk is about `BLOCK_WALK_METRES`: the grid's pitch is 123 m along its long side and 75 m along the short) is made by car when one of the household's, standing
 * within `CAR_WALK_METRES` of where the resident is, is free: they walk to it, drive at `DRIVE_SPEED` (m/s of the walk graph's metres, stop and go through the lights, under a car's own pace so it is parked in time),
 * the car takes `PARK_SECONDS` to park, and they walk in from where it stands.
 */
const DRIVE_MIN_BLOCKS = 3;
const BLOCK_WALK_METRES = 100;
export const DRIVE_MIN_METRES = DRIVE_MIN_BLOCKS * BLOCK_WALK_METRES;
/** Two or more who go together take a car from this far (m) on: loading it up is worth less of a walk to them. */
export const SHARED_DRIVE_METRES = 150;
export const CAR_WALK_METRES = 150;
/** Somebody on the way home walks this far (m) to a car of theirs that was left standing about, to bring it back. */
export const FETCH_CAR_METRES = 250;
export const DRIVE_SPEED = 6;
const PARK_SECONDS = 8;
export const PARK_TICKS = PARK_SECONDS * DECISION_HZ;
/** Getting in and out are stationary clips at the car's node: the driver stands there this long before the car leaves and after it is parked. */
export const CAR_IN_TICKS = Math.ceil(ACTIVITY_SECONDS.carIn * DECISION_HZ);
export const CAR_OUT_TICKS = Math.ceil(ACTIVITY_SECONDS.carOut * DECISION_HZ);
/** A leg that goes by no car: its drive indices. */
export const NO_INDEX = -1;
/** Shares of adults who own a car, are coffee fans, are drinkers (traits drawn once, from their own stream). */
export const CAR_SHARE = 0.35;
export const COFFEE_FAN_SHARE = 0.6;
export const DRINKER_SHARE = 0.5;

/** The interaction table's thresholds: the rest need at which someone at the end of a shift is tired; a dwell at work this long (game minutes) was a shift; coffee on the way is only worth it with this many hours to the shift and a detour of at most this many metres. */
export const TIRED_REST_LEVEL = 0.45;
export const SHIFT_DWELL_MINUTES = 240;
export const COFFEE_LEAD_HOURS = 1;
export const COFFEE_DETOUR_METRES = 120;
/** A neighbour is a person at another home within this many metres; one whose dwell ends within the next ticks (12 s) is not pulled out; two who sit on stoops this close (m) talk. */
export const NEIGHBOUR_REACH = 80;
export const PULL_LEAD_TICKS = 24;
export const SITTER_CHAT_REACH = 25;
/** Someone standing at a door stands this far (m) along the frontage, by their lateral offset's share of its range. */
export const DOOR_SPREAD = 0.8;
/** The same at a stoop's door: the stone's half width (0.8 m) less the edge kept clear (0.15 m) and half a body's gap (0.3 m), so two pushed apart at one side both stay on it. */
export const STOOP_DOOR_SPREAD = 0.35;
/** A customer's dwell must be this long (game minutes) to take a seat. */
export const SEAT_MIN_DWELL_MINUTES = 10;

/** Crime: a criminal at the crime place commits it this many ticks after arriving; they wait half a game day between crimes and go for one in this share of the decisions that allow it; a crime keeps them wanted a game day, a fight six game hours; custody lasts six game hours and in this share of them they give up crime. */
export const CRIME_LAG_TICKS = 4;
export const CRIME_COOLDOWN_TICKS = TICKS_PER_GAME_DAY / 2;
export const CRIME_PER_DECISION = 0.3;
export const WANTED_TICKS = TICKS_PER_GAME_DAY;
export const FIGHT_WANTED_TICKS = 6 * TICKS_PER_GAME_HOUR;
export const JAIL_TICKS = 6 * TICKS_PER_GAME_HOUR;
export const RELEASE_REFORM_CHANCE = 0.4;
/** The corner is feared this much after a crime or a fight (see `KNOCK_FEAR`). */
export const CRIME_FEAR = 0.6;
export const FIGHT_FEAR = 0.3;
/** Witnesses are people standing at a door within this many metres of a crime or fight; this share of them report it (a minute's phone call), more of the generous and fewer of the nervous by `REPORT_LEAN` times the difference, the rest run home (`FLEE_SPEED_FACTOR` times their pace) and stay in. */
export const WITNESS_RADIUS = 45;
export const REPORT_SHARE = 0.6;
export const REPORT_LEAN = 0.8;
export const REPORT_MINUTES = 4;
export const FLEE_SPEED_FACTOR = 1.8;
/** The fittest run this much faster for it than someone of the usual fitness, the least fit as much slower. */
export const FLEE_FITNESS_SPAN = 0.25;
export const FLEE_INSIDE_MINUTES = 30;
/** A game day's chance of turning to crime (adults of working age): the base, and what being out of work, broke, angry, or young adds; the chance of giving it up (twice with a job); jobless days that make someone broke; young is under this age. */
export const CRIME_LEAN = { base: 0.003, unemployed: 0.015, broke: 0.025, angry: 0.02, young: 0.015 } as const;
export const REFORM_CHANCE = 0.2;
export const EMPLOYED_REFORM_FACTOR = 2;
export const BROKE_AFTER_DAYS = 3;
export const YOUNG_AGE_MAX = 25;
/** Fights: the chance a push puts the two at each other's throats, times this when either is angry, times the temper of the one pushed (`temperOf`); a fight lasts this many ticks (8 s). */
export const FIGHT_CHANCE = 0.12;
export const FIGHT_ANGRY_FACTOR = 4;
export const FIGHT_TICKS = 16;
/** Someone on a walk comes back for a fight in this many ticks before its blows begin: twice her pace over the `EVENT_LEAD_TICKS` she walked on. */
export const FIGHT_BACK_TICKS = EVENT_LEAD_TICKS / 2;
/** Nobody comes farther than this (m) sideways to a fight, or leaves it: the two have gone different ways. */
export const FIGHT_CLOSE_METRES = 3;
/** She comes from where a fight had her to where her walk or stay has her over this long (s), from farther off no faster than this (m/s): it is added to her walk. */
export const ASIDE_SECONDS = 1.5;
export const COMES_OVER_MPS = 5.5;
/** Out of the line at the ice cream truck she walks (m/s). */
export const LEAVES_LINE_MPS = 1.5;
/** No way over takes longer than this (s): it is 80 m across the park. */
export const COMES_OVER_MOST = 15;
/** Whoever was knocked off their feet stands this long once the row knows of it (`applyFall`; they have lain and got up in the lead), then walks no faster than this (m/s) to where they were going. */
export const FALL_HOLD_TICKS = 1;
export const HURT_PACE = 0.95;
/** Two civilians fighting stand this far (m) either side of the fight's spot, facing each other. */
export const FIGHT_HALF_GAP = 0.5;
/** The share of fights that end with someone knocked out, and the blow that does it: one of this many, from this one on. */
export const KNOCKOUT_SHARE = 0.6;
export const KNOCKOUT_MIN_BLOWS = 2;
export const KNOCKOUT_BLOW_SPAN = 4;
/** A civilian's swing lands on the player within this many metres of the fighter's spot (an arm and a lean), and pushes him at this speed (m/s), lifted by this share of the direction. */
export const PLAYER_STRIKE_REACH = 1.5;
export const PUNCH_SPEED = 4;
export const PUNCH_LIFT = 0.3;
/** The cosine of a player's blow's half-arc about his facing (how far it reaches and what it does: `Blow`, `held-items.ts`). */
export const PLAYER_PUNCH_ARC = 0.5;
/** Whoever stands this far (m) or less over or under his own feet can be punched: a stoop's or a van's step apart, not a storey. */
export const PLAYER_PUNCH_UP = 1.2;
/** His fists' blows on one civilian (within `PLAYER_KO_WINDOW` s of each other) and on one cop that put them down; what is swung counts for more (`Blow.weight`). */
export const PLAYER_KO_BLOWS = 3;
export const PLAYER_KO_WINDOW = 10;
export const COP_KO_BLOWS = 3;
/** A jaywalker the police stop stands there this long (ticks): the event's lead, in which the law has her, and as long again. */
export const JAYWALK_STOP_TICKS = 2 * EVENT_LEAD_TICKS;
/** The longest somebody at the wheel of a getaway car is kept off the street (ten crowd minutes): coming out of it ends it, and this only when the car was taken away with her in it. */
const GETAWAY_TICKS = 600 * DECISION_HZ;
/** The longest somebody is out with one of the city's trucks, longer than any trip of theirs: the truck back in ends it, and this only when no host is left to say so. */
const TOW_DUTY_TICKS = 2 * TICKS_PER_GAME_DAY;
/** The events that take the resident they name off the street at once, and for how long (ticks). */
export const OFF_STREET_TICKS: Readonly<Record<number, number>> = { [EVENT_KIND.knock]: HOSPITAL_TICKS, [EVENT_KIND.bust]: JAIL_TICKS, [EVENT_KIND.getaway]: GETAWAY_TICKS, [EVENT_KIND.towOut]: TOW_DUTY_TICKS, [EVENT_KIND.sweepOut]: TOW_DUTY_TICKS, [EVENT_KIND.iceOut]: TOW_DUTY_TICKS, [EVENT_KIND.repoOut]: TOW_DUTY_TICKS };

/**
 * Alarm: a crash, a car heading at someone or a person down is seen by those out at a door or on the street within `ALARM_SIGHT` metres (the street's length of sight). Whether a person looks up is the seeded chance
 * `NEURO_REACT_FLOOR` + (1 - `NEURO_REACT_FLOOR`) x their neuroticism (a trait, `civilian-traits.ts`), times the hazard's attention: a crash draws `ATTENTION_CRASH`, a person down `ATTENTION_DOWNED` (more eyes). Of those
 * at a door who do, the chance to go in is `NEURO_INDOORS_FLOOR` + `NEURO_INDOORS_SLOPE` x neuroticism; the rest look on for the hazard's game minutes (a crash, a person down till the ambulance has gone) times
 * `NEURO_LOOK_ON_FLOOR` + neuroticism: jumpy people stay rattled longer. A walker flinches and steps back `RECOIL_STEP_METRES` (the calmest `RECOIL_CALM_SHARE` of it).
 */
export const ALARM_SIGHT = 50;
export const NEURO_REACT_FLOOR = 0.2;
export const ATTENTION_CRASH = 1;
export const ATTENTION_DOWNED = 1.8;
export const NEURO_INDOORS_FLOOR = 0.05;
export const NEURO_INDOORS_SLOPE = 0.6;
export const NEURO_LOOK_ON_FLOOR = 0.5;
export const LOOK_ON_CRASH_MINUTES = 15;
export const LOOK_ON_DOWNED_MINUTES = 70;
export const RECOIL_STEP_METRES = 0.5;
export const RECOIL_CALM_SHARE = 0.4;
/**
 * A walker out on a road crossing when a hazard is seen within `EVADE_REACH` m of it does not flinch where it stands: it clears the road to the nearer kerb, at `EVADE_PACE_CALM` times its pace (a hurry) up to `EVADE_PACE_JUMPY`
 * times (a run) by its neuroticism; if that kerb is ahead it waits there for its schedule to come level, if behind it waits `EVADE_HOLD_SECONDS` for the danger to pass
 * and runs to catch its schedule up, then walks on. Where its walk ends too soon for that it waits less, and where it could not wait `EVADE_LEAST_HOLD_SECONDS` it runs on across, however near the kerb behind.
 */
export const EVADE_REACH = 30;
export const EVADE_PACE_CALM = 1.4;
export const EVADE_PACE_JUMPY = 2.8;
export const EVADE_HOLD_SECONDS = 2;
export const EVADE_LEAST_HOLD_SECONDS = 1;
/** Numbers a resident takes in `CityState.legBend`. */
export const LEG_BEND_STRIDE = 7;
/**
 * Crossing a road at a signal: a walker waits at the kerb for the walk (the cars of the street they cross red, and still red when they are over), up to `MAX_WAITS` times in a leg, and the leg takes that much longer. Some do not: a
 * walker goes against the light with the chance `CROSS_DART_MOST` x the fourth power of their recklessness (the mean of their thrill and their want of discipline), drawn once for each crossing: one crossing in
 * eight in all, next to none of the careful's, most of the reckless'.
 */
export const MAX_WAITS = 3;
export const CROSS_DART_MOST = 1.5;
/**
 * Each person who reacts to one hazard starts a moment after it, on a step of their own (the steps are `ALARM_DELAY_STEPS_PER_SECOND` a second, so no two start on one frame at the draw's 64 Hz): from
 * `ALARM_DELAY_MIN_SECONDS` for the jumpiest to `ALARM_DELAY_MAX_SECONDS` for the calmest, `ALARM_DELAY_JITTER_SHARE` of the span a seeded draw.
 */
export const ALARM_DELAY_MIN_SECONDS = 0.1;
export const ALARM_DELAY_MAX_SECONDS = 1.5;
export const ALARM_DELAY_JITTER_SHARE = 0.2;
export const ALARM_DELAY_STEPS_PER_SECOND = 64;
export const ALARM_DELAY_STEPS = Math.ceil(ALARM_DELAY_MAX_SECONDS * ALARM_DELAY_STEPS_PER_SECOND) + 1;
/** The one who calls the ambulance for someone down stays on the phone this many game minutes. */
export const CALL_MINUTES = 12;
