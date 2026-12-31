import { MOURNER_SPOTS } from "../../world/openworld/graveyard.ts";
import { BED_STRIDE } from "../../world/openworld/walk-graph.ts";
import { WEATHER_CHOICES } from "../../world/openworld/weather.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import {
  ALARM_DELAY_STEPS,
  CRIME_KIND,
  FIGHT_PLAYER,
  FLAG,
  GENDER,
  GRAVE_FIELD,
  GRAVE_FIELDS,
  HISTORY_FIELD,
  HISTORY_FIELDS,
  HOURS_PER_GAME_DAY,
  LATERAL_MAX,
  LOG_LINES,
  MAX_PATH_NODES,
  MAX_WAITS,
  NEED_COUNT,
  NEWS,
  NEVER_TICK,
  NO_BEARING,
  NO_CELL,
  NO_PLACE,
  NO_SEAT,
  PURSE_MOST,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SPECIES,
} from "./civilian-constants.ts";
import { WALKER_BEARING_STEPS } from "./civilian-crowd-constants.ts";
import { DESCENT_MOST } from "./civilian-descent.ts";
import { pendingEvent, subjectInRange } from "./civilian-events.ts";
import { PURPOSE_LABELS, VISIT_BASE } from "./civilian-names.ts";
import { STAGE } from "./civilian-roles.ts";
import type { CityState } from "./civilian-state.ts";
import { DOG, DOG_INTS, playerOwner } from "./dog-table.ts";
import { DEED } from "./dog-temper.ts";
import { FIRST_WHO, memoriesMost } from "./rumor-memory.ts";
import { NO_NEWS, RUMOR, RUMOR_INTS } from "./rumor-table.ts";
import { WORN_MOST } from "./winter-wear.ts";
import { SIGN } from "./feed-shown.ts";
import { SIGN_SPOT_COUNT } from "./feed-signs.ts";
import { BIN_ROOM, LITTER, LITTER_CAP, NO_PIECE, PIECE, PIECE_INTS } from "./litter-table.ts";
import { OUT_HOW, type OutOfCars } from "./out-of-car.ts";
import { LEFT_ROOF, ROOF_SPOTS_MOST } from "./society-roof.ts";
import { ACT_FLAG } from "./society-cues.ts";
import { BOND_STEP } from "./society-friends.ts";
import { GROUP } from "./society-groups.ts";
import { CARD_DEBT_MOST } from "./society-tenants.ts";

/** The arrays the city's tables are kept and sent in. */
export type Numbers = Int32Array | Float32Array | Float64Array | Uint16Array | Uint8Array;

/** The numbers a column may hold: `least` to `most`; `atDoor`: whoever lives in the row walks to that place, so it has a door (or is `NO_PLACE`, where `least` allows it). */
type Range = { readonly least: number; readonly most: (state: CityState) => number; readonly atDoor?: true };

const upTo = (most: number, least = 0): Range => ({ least, most: () => most });
const highest = (codes: Readonly<Record<string, number>>): number => Math.max(...Object.values(codes));

const BIT = upTo(1);
const COUNT = upTo(NEVER_TICK);
const TICK = COUNT;
/** A tick, a day or a spot (cm) that may lie before the city's first, or on either side of its middle. */
const EITHER_WAY = upTo(NEVER_TICK, -NEVER_TICK);
const DOOR: Range = { least: 0, most: (state) => state.index.placeCount - 1, atDoor: true };
const DOOR_OR_NONE: Range = { ...DOOR, least: NO_PLACE };
const PLACE_OR_NONE: Range = { least: NO_PLACE, most: (state) => state.index.placeCount - 1 };
/** The spots of the city's rooms; an empty row says 0, in a town without any too. */
const spotFrom = (least: number): Range => ({ least, most: (state) => Math.max(0, state.venues.seatTotal - 1) });
const SOMEBODY: Range = { least: -1, most: (state) => state.capacity - 1 };
const FRIEND: Range = { least: -1, most: (state) => state.capacity * BOND_STEP - 1 };
const LOG_CODE = upTo(VISIT_BASE + PURPOSE_LABELS.length - 1);
const NODE: Range = { least: 0, most: (state) => state.index.nodeCount - 1 };
/** Whose a dog is (`DOG.owner`): a resident's, nobody's or a player's, whose car's number is a byte. */
const DOG_OWNER: Range = { least: playerOwner(0xff), most: (state) => state.capacity - 1 };
const MEMORY: Range = { least: 0, most: memoriesMost };
const PATH_STEP = upTo(MAX_PATH_NODES - 1, -1);
const BEARING = upTo(WALKER_BEARING_STEPS, NO_BEARING);
const SHARE = upTo(1);
/** Metres a second nobody moves faster than. */
const PACE = upTo(50);

/** What each column of a resident's integer row may hold. A new column needs its range here before the build passes: a guest reads the rows from a peer. */
const INT_COLUMNS: Readonly<Record<keyof typeof RESIDENT_INT, Range>> = {
  alive: BIT,
  species: upTo(highest(SPECIES)),
  flags: upTo(2 * highest(FLAG) - 1),
  place: DOOR,
  fromPlace: DOOR,
  departTick: TICK,
  arriveTick: TICK,
  nextDecisionTick: TICK,
  pathCount: upTo(MAX_PATH_NODES),
  legPurpose: upTo(PURPOSE_LABELS.length - 1),
  driveLeaveTick: TICK,
  driveParkTick: TICK,
  driveFirst: PATH_STEP,
  driveLast: PATH_STEP,
  alarmTick: TICK,
  alarmDelay: upTo(ALARM_DELAY_STEPS),
  firstName: COUNT,
  who: COUNT,
  gender: upTo(highest(GENDER)),
  birthDay: EITHER_WAY,
  home: DOOR,
  work: DOOR_OR_NONE,
  jobTitle: COUNT,
  shiftStart: upTo(HOURS_PER_GAME_DAY - 1),
  partner: SOMEBODY,
  parent: SOMEBODY,
  childCount: COUNT,
  moodEvent: LOG_CODE,
  moodTick: EITHER_WAY,
  favouriteFood: DOOR_OR_NONE,
  favouriteHangout: DOOR_OR_NONE,
  favouriteShop: DOOR_OR_NONE,
  decisionCount: COUNT,
  storyTick: EITHER_WAY,
  knockX: EITHER_WAY,
  knockZ: EITHER_WAY,
  knockTick: TICK,
  historyHead: COUNT,
  carPlace: DOOR_OR_NONE,
  seat: spotFrom(NO_SEAT),
  companion: SOMEBODY,
  joblessDays: COUNT,
  wantedUntilTick: TICK,
  crimeTick: TICK,
  crimeKind: upTo(highest(CRIME_KIND)),
  crimePlace: DOOR_OR_NONE,
  crimeVictim: SOMEBODY,
  crimeNotBefore: TICK,
  fightTick: TICK,
  fightPartner: { ...SOMEBODY, least: FIGHT_PLAYER },
  fightX: EITHER_WAY,
  fightZ: EITHER_WAY,
  fightBearing: BEARING,
  carTo: DOOR_OR_NONE,
  carLeaveTick: TICK,
  carParkTick: TICK,
  carOwner: SOMEBODY,
  alarmX: EITHER_WAY,
  alarmZ: EITHER_WAY,
  alarmVictim: SOMEBODY,
  waitCount: upTo(MAX_WAITS),
  waitIndex0: PATH_STEP,
  waitIndex1: PATH_STEP,
  waitIndex2: PATH_STEP,
  waitTicks0: TICK,
  waitTicks1: TICK,
  waitTicks2: TICK,
  leftSpot: spotFrom(LEFT_ROOF - ROOF_SPOTS_MOST + 1),
  fightBack: TICK,
  asideX: EITHER_WAY,
  asideZ: EITHER_WAY,
  asideTick: TICK,
  familyName: COUNT,
  bodyTick: TICK,
  blackEyeUntilTick: TICK,
  bandageUntilTick: TICK,
  plasterUntilTick: TICK,
  fightPartedTick: TICK,
  handTick: TICK,
  handWhat: upTo(highest(LITTER) + 1, -LITTER_CAP),
  friend0: FRIEND,
  friend1: FRIEND,
  friend2: FRIEND,
  friend3: FRIEND,
  groupLead: SOMEBODY,
  groupKind: upTo(highest(GROUP)),
  groupMeet: DOOR_OR_NONE,
  groupPlace: DOOR_OR_NONE,
  groupTick: EITHER_WAY,
  cueTick: TICK,
  cue: upTo(2 * highest(ACT_FLAG) - 1),
  act: upTo(highest(ACTIVITY)),
  actTick: TICK,
  actUntilTick: TICK,
  actX: EITHER_WAY,
  actZ: EITHER_WAY,
  actBearing: BEARING,
  bed: upTo(NEVER_TICK, NO_SEAT),
  expecting: SOMEBODY,
  guardian: SOMEBODY,
  charge: SOMEBODY,
  funeral: upTo(NEVER_TICK, -1),
  funeralSpot: upTo(MOURNER_SPOTS - 1),
  mournUntil: TICK,
  purse: upTo(PURSE_MOST, -CARD_DEBT_MOST),
  // The number runs on past the station's cells, at most one a resident.
  cell: { least: NO_CELL, most: (state) => state.capacity - 1 },
  holds: COUNT,
  rentMissed: upTo(NEVER_TICK, -1),
  descent: upTo(DESCENT_MOST),
  fatherDescent: upTo(DESCENT_MOST),
  history: LOG_CODE,
  role: { least: -1, most: (state) => state.stories.length },
  learns: { least: 0, most: (state) => state.stories.length },
  stage: upTo(highest(STAGE)),
  lessons: COUNT,
  agelessDays: COUNT,
  rumor0: MEMORY,
  rumor1: MEMORY,
  rumor2: MEMORY,
};

/** The same for the float row. */
const FLOAT_COLUMNS: Readonly<Record<keyof typeof RESIDENT_FLOAT, Range>> = {
  needs: SHARE,
  rates: SHARE,
  speed: PACE,
  lateral: upTo(LATERAL_MAX, -LATERAL_MAX),
  pace: PACE,
  drunk: SHARE,
  stress: SHARE,
  weight: SHARE,
  strength: SHARE,
  fitness: SHARE,
  strain: SHARE,
  sleepLoss: SHARE,
};

/** A row's ranges by column number; a column nobody uses holds 0. */
function rangesOf(stride: number, columns: Readonly<Record<string, number>>, ranges: Readonly<Record<string, Range>>): Range[] {
  const row = new Array<Range>(stride).fill(upTo(0));
  for (const [name, column] of Object.entries(columns)) row[column] = ranges[name]!;
  return row;
}

const INT_RANGES = rangesOf(RESIDENT_INT_STRIDE, RESIDENT_INT, INT_COLUMNS);
for (let line = 0; line < LOG_LINES; line++) {
  const at = RESIDENT_INT.history + line * HISTORY_FIELDS;
  INT_RANGES[at + HISTORY_FIELD.code] = LOG_CODE;
  INT_RANGES[at + HISTORY_FIELD.subject] = EITHER_WAY;
  INT_RANGES[at + HISTORY_FIELD.tick] = EITHER_WAY;
}
const FLOAT_RANGES = rangesOf(RESIDENT_FLOAT_STRIDE, RESIDENT_FLOAT, FLOAT_COLUMNS);
FLOAT_RANGES.fill(SHARE, RESIDENT_FLOAT.needs, RESIDENT_FLOAT.rates + NEED_COUNT);

const GRAVE_COLUMNS: Readonly<Record<keyof typeof GRAVE_FIELD, Range>> = { name: COUNT, bornDay: EITHER_WAY, diedDay: EITHER_WAY, funeralTick: EITHER_WAY, home: PLACE_OR_NONE };
const GRAVE_RANGES = rangesOf(GRAVE_FIELDS, GRAVE_FIELD, GRAVE_COLUMNS);
const PIECE_COLUMNS: Readonly<Record<keyof typeof PIECE, Range>> = { kind: upTo(highest(LITTER), NO_PIECE), x: EITHER_WAY, z: EITHER_WAY, y: EITHER_WAY, tick: TICK };
const PIECE_RANGES = rangesOf(PIECE_INTS, PIECE, PIECE_COLUMNS);
const BIN = upTo(BIN_ROOM);
const DOG_COLUMNS: Readonly<Record<keyof typeof DOG, Range>> = {
  coat: upTo(0xffff),
  name: COUNT,
  owner: DOG_OWNER,
  out: SOMEBODY,
  leashed: BIT,
  walkedTick: EITHER_WAY,
  home: PLACE_OR_NONE,
  friend: DOG_OWNER,
  trust: COUNT,
  friendTick: EITHER_WAY,
  fedTick: EITHER_WAY,
  fromX: EITHER_WAY,
  fromZ: EITHER_WAY,
  toX: EITHER_WAY,
  toZ: EITHER_WAY,
  departTick: TICK,
  arriveTick: TICK,
  nextTick: TICK,
  node: NODE,
  before: NODE,
  feeder: SOMEBODY,
  feedUntil: TICK,
  messTick: TICK,
  hurtTick: TICK,
  knockX: EITHER_WAY,
  knockZ: EITHER_WAY,
  loose: BIT,
  deed: upTo(highest(DEED)),
  deedWith: { least: 0, most: (state) => state.capacity + state.dogs.capacity - 1 },
  deedUntil: TICK,
};
const DOG_RANGES = rangesOf(DOG_INTS, DOG, DOG_COLUMNS);
const RUMOR_COLUMNS: Readonly<Record<keyof typeof RUMOR, Range>> = {
  news: upTo(highest(NEWS), NO_NEWS),
  about: { ...SOMEBODY, least: -FIRST_WHO },
  place: PLACE_OR_NONE,
  tick: EITHER_WAY,
  isTrue: upTo(1, NO_NEWS),
  suspect: { ...SOMEBODY, least: -FIRST_WHO },
  called: upTo(1, NO_NEWS),
  aired: EITHER_WAY,
};
const RUMOR_RANGES = rangesOf(RUMOR_INTS, RUMOR, RUMOR_COLUMNS);

/** How an array is read out of the bytes it came in. */
type Form = { readonly bytes: number; readonly view: (buffer: ArrayBuffer, from: number, length: number) => Numbers };
const INTS: Form = { bytes: 4, view: (buffer, from, length) => new Int32Array(buffer, from, length) };
const FLOATS: Form = { bytes: 4, view: (buffer, from, length) => new Float32Array(buffer, from, length) };
export const DOUBLES: Form = { bytes: 8, view: (buffer, from, length) => new Float64Array(buffer, from, length) };
const WORDS: Form = { bytes: 2, view: (buffer, from, length) => new Uint16Array(buffer, from, length) };
const BYTES: Form = { bytes: 1, view: (buffer, from, length) => new Uint8Array(buffer, from, length) };

/** A field that goes to who joins. */
export type Sent = {
  readonly form: Form;
  /** The numbers it goes as. */
  give(state: CityState): Numbers;
  /** What is wrong with the numbers heard for it, or null; `rows`: the residents' integer rows heard with them. Nothing is written. */
  fault(state: CityState, heard: Numbers, rows: Numbers): string | null;
  /** Whether fewer numbers were heard for a table than it has now, as in a city an older version saved. */
  isShort?(state: CityState, heard: Numbers): boolean;
  /** Takes numbers without a fault; the fields above it in the table are taken already. */
  take(state: CityState, heard: Numbers): void;
};

function outOfRange(state: CityState, heard: Numbers, rangeOf: (at: number, state: CityState) => Range): string | null {
  for (let at = 0; at < heard.length; at++) {
    const value = heard[at]!;
    const range = rangeOf(at, state);
    // Not a number is in no range either.
    if (!(value >= range.least && value <= range.most(state))) return `number ${at} is ${value}`;
  }
  return null;
}

/** An array of the city's that goes as it is. */
function table(form: Form, of: (state: CityState) => Numbers, rangeOf: (at: number, state: CityState) => Range): Sent {
  return {
    form,
    give: of,
    fault: (state, heard) => (heard.length === of(state).length ? outOfRange(state, heard, rangeOf) : `${heard.length} numbers for ${of(state).length}`),
    isShort: (state, heard) => heard.length < of(state).length,
    take: (state, heard) => of(state).set(heard),
  };
}

/** An array of the city's with `each` numbers a place. A city saved before the map's last places were laid has none for those: they stay as they are in a new city. */
function placeTable(form: Form, of: (state: CityState) => Numbers, range: Range, each: number): Sent {
  return {
    ...table(form, of, () => range),
    fault: (state, heard) => (heard.length > 0 && heard.length <= of(state).length && heard.length % each === 0 ? outOfRange(state, heard, () => range) : `${heard.length} numbers for ${of(state).length}`),
  };
}

/** One whole number. */
function single(read: (state: CityState) => number, write: (state: CityState, value: number) => void, range: Range): Sent {
  return {
    form: INTS,
    give: (state) => Int32Array.of(read(state)),
    fault: (state, heard) => (heard.length === 1 ? outOfRange(state, heard, () => range) : `${heard.length} numbers for 1`),
    take: (state, heard) => write(state, heard[0]!),
  };
}

const pathCountOf = (rows: Numbers, resident: number): number => rows[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.pathCount]!;
/** The seats and standing spots of `place` together. */
const spotsOf = ({ venues }: CityState, place: number): number => venues.seatCount[place]! + venues.standCount[place]! + venues.clerkCount[place]!;

/** What a resident's row says that no range can judge: her seat is one of the place she is at and nobody else's (`held`), her bed one of her home's. Where she left and what she drove say nothing of a room or a path she is no longer on: someone run down keeps the numbers of the one before. */
function rowFault(state: CityState, rows: Numbers, resident: number, held: Set<number>): string | null {
  const at = (field: number): number => rows[resident * RESIDENT_INT_STRIDE + field]!;
  // A row nobody lives in (or has yet) names a place or a spot only by chance.
  if (at(RESIDENT_INT.alive) === 0) return null;
  for (let field = 0; field < RESIDENT_INT_STRIDE; field++) {
    if (INT_RANGES[field]!.atDoor && at(field) !== NO_PLACE && state.index.doorNode[at(field)]! < 0) return `resident ${resident} has place ${at(field)}, which has no door, in column ${field}`;
  }
  const place = at(RESIDENT_INT.place);
  const seat = at(RESIDENT_INT.seat);
  if (seat !== NO_SEAT) {
    const slot = state.venues.seatBase[place]! + seat;
    if (seat >= spotsOf(state, place) || held.has(slot)) return `resident ${resident} holds spot ${seat} of place ${place}`;
    held.add(slot);
  }
  const beds = (state.map.places[at(RESIDENT_INT.home)]!.beds?.length ?? 0) / BED_STRIDE;
  return at(RESIDENT_INT.bed) >= beds ? `resident ${resident} sleeps in bed ${at(RESIDENT_INT.bed)} of ${beds}` : null;
}

const rowTable = table(INTS, (state) => state.ints, (at) => INT_RANGES[at % RESIDENT_INT_STRIDE]!);
const rows: Sent = {
  ...rowTable,
  fault: (state, heard, all) => {
    const held = new Set<number>();
    let fault = rowTable.fault(state, heard, all);
    for (let resident = 0; fault === null && resident < state.capacity; resident++) fault = rowFault(state, heard, resident, held);
    return fault;
  },
};

/** The nodes of the legs people are on, one after the other in row order; what lies behind a leg's end in the table is nobody's. */
const paths: Sent = {
  form: WORDS,
  give: ({ capacity, ints, pathNodes }) => {
    let count = 0;
    for (let resident = 0; resident < capacity; resident++) count += pathCountOf(ints, resident);
    const out = new Uint16Array(count);
    let at = 0;
    for (let resident = 0; resident < capacity; resident++) {
      const nodes = pathCountOf(ints, resident);
      out.set(pathNodes.subarray(resident * MAX_PATH_NODES, resident * MAX_PATH_NODES + nodes), at);
      at += nodes;
    }
    return out;
  },
  fault: (state, heard, heardRows) => {
    let count = 0;
    for (let resident = 0; resident < state.capacity; resident++) count += pathCountOf(heardRows, resident);
    return heard.length === count ? outOfRange(state, heard, () => NODE) : `${heard.length} nodes for ${count}`;
  },
  take: ({ capacity, ints, pathNodes }, heard) => {
    let at = 0;
    for (let resident = 0; resident < capacity; resident++) {
      const nodes = pathCountOf(ints, resident);
      pathNodes.set(heard.subarray(at, at + nodes), resident * MAX_PATH_NODES);
      at += nodes;
    }
  },
};

/** What is kept of who came out of a car (`OutOfCars`; `newest` and `heard` are each machine's own), one table after the other. */
const OUT_TABLES: readonly { of: (outs: OutOfCars) => Numbers; range: Range }[] = [
  { of: (outs) => outs.second, range: COUNT },
  { of: (outs) => outs.untilTick, range: TICK },
  { of: (outs) => outs.x, range: EITHER_WAY },
  { of: (outs) => outs.z, range: EITHER_WAY },
  { of: (outs) => outs.node, range: NODE },
  { of: (outs) => outs.how, range: upTo(highest(OUT_HOW)) },
];

const outOfCars: Sent = {
  form: DOUBLES,
  give: (state) => {
    const out = new Float64Array(OUT_TABLES.length * state.capacity);
    for (const [at, { of }] of OUT_TABLES.entries()) out.set(of(state.outOfCars), at * state.capacity);
    return out;
  },
  fault: (state, heard) => (heard.length === OUT_TABLES.length * state.capacity ? outOfRange(state, heard, (at) => OUT_TABLES[Math.floor(at / state.capacity)]!.range) : `${heard.length} numbers`),
  take: (state, heard) => {
    for (const [at, { of }] of OUT_TABLES.entries()) of(state.outOfCars).set(heard.subarray(at * state.capacity, (at + 1) * state.capacity));
  },
};

/** The numbers a waiting event goes as (`PendingEvent`; the rest follows from them, `pendingEvent`), and the most a guest takes. */
const EVENT = { kind: 0, subject: 1, seconds: 2, bearing: 3, byCar: 4, reactionTick: 5 } as const;
const EVENT_NUMBERS = 6;
const EVENTS_MOST = 1024;
const EVENT_COLUMNS: Readonly<Record<keyof typeof EVENT, Range>> = { kind: COUNT, subject: upTo(Number.MAX_SAFE_INTEGER), seconds: COUNT, bearing: BEARING, byCar: BIT, reactionTick: TICK };
const EVENT_RANGES = rangesOf(EVENT_NUMBERS, EVENT, EVENT_COLUMNS);

const events: Sent = {
  form: DOUBLES,
  give: (state) => Float64Array.from(state.events.flatMap(({ kind, subject, seconds, bearing, byCar, reactionTick }) => [kind, subject, seconds, bearing, byCar ? 1 : 0, reactionTick])),
  fault: (state, heard) => {
    if (heard.length % EVENT_NUMBERS !== 0 || heard.length > EVENTS_MOST * EVENT_NUMBERS) return `${heard.length} numbers`;
    const fault = outOfRange(state, heard, (at) => EVENT_RANGES[at % EVENT_NUMBERS]!);
    if (fault !== null) return fault;
    for (let at = 0; at < heard.length; at += EVENT_NUMBERS) {
      if (!subjectInRange(state, heard[at + EVENT.kind]!, heard[at + EVENT.subject]!) || !Number.isInteger(heard[at + EVENT.reactionTick]!)) return `event ${at / EVENT_NUMBERS} is of kind ${heard[at]} and subject ${heard[at + 1]}`;
    }
    return null;
  },
  take: (state, heard) => {
    for (let at = 0; at < heard.length; at += EVENT_NUMBERS) {
      const reactionTick = heard[at + EVENT.reactionTick]!;
      const event = { kind: heard[at + EVENT.kind]!, subject: heard[at + EVENT.subject]!, seconds: heard[at + EVENT.seconds]!, bearing: heard[at + EVENT.bearing]!, byCar: heard[at + EVENT.byCar] === 1, reactionTick };
      state.events.push(pendingEvent(event, reactionTick < state.nextTick));
    }
  },
};

/** The seed, the map and the number of people make it, on every machine alike. */
const MADE = "made";
/** It follows from what is sent (`settleCity`). */
const DERIVED = "derived";
/** It says nothing between two ticks, or is worked out again wherever its key has changed. */
const SCRATCH = "scratch";
/** This machine's alone: what it has drawn or seen. */
const OWN = "own";

/**
 * What the city's state is: every field of `CityState`, and what becomes of it when somebody joins (`city-snapshot.ts`): sent, or why it need not be. A field that is missing here does not build, and one that is named wrongly
 * makes the joiner's city differ from the host's, which `city-snapshot.test.ts` looks for in every field.
 */
export const CITY_FIELDS: Readonly<Record<keyof CityState, Sent | typeof MADE | typeof DERIVED | typeof SCRATCH | typeof OWN>> = {
  seed: MADE,
  map: MADE,
  index: MADE,
  venues: MADE,
  cast: MADE,
  stories: MADE,
  castHomes: MADE,
  startHour: MADE,
  startWeekday: MADE,
  capacity: MADE,
  targetPopulation: MADE,
  noFear: MADE,
  signals: MADE,
  transit: MADE,

  nextTick: single((state) => state.nextTick, (state, value) => void (state.nextTick = value), upTo(NEVER_TICK / 2, 1)),
  parties: single((state) => state.parties.calledTick, (state, value) => void (state.parties.calledTick = value), EITHER_WAY),
  weather: single((state) => state.weather, (state, value) => void (state.weather = value), upTo(WEATHER_CHOICES.length - 1)),
  ints: rows,
  floats: table(FLOATS, (state) => state.floats, (at) => FLOAT_RANGES[at % RESIDENT_FLOAT_STRIDE]!),
  pathNodes: paths,
  hiddenFromTick: table(INTS, (state) => state.hiddenFromTick, () => TICK),
  hiddenUntilTick: table(INTS, (state) => state.hiddenUntilTick, () => TICK),
  outOfCars,
  closedUntilTick: placeTable(INTS, (state) => state.closedUntilTick, TICK, 1),
  fear: table(FLOATS, (state) => state.fear, () => SHARE),
  graves: table(INTS, (state) => state.graves, (at) => GRAVE_RANGES[at % GRAVE_FIELDS]!),
  graveCount: single((state) => state.graveCount, (state, value) => void (state.graveCount = value), COUNT),
  signOf: placeTable(BYTES, (state) => state.signOf, upTo(highest(SIGN)), SIGN_SPOT_COUNT),
  signUntil: placeTable(INTS, (state) => state.signUntil, TICK, SIGN_SPOT_COUNT),
  litter: table(INTS, (state) => state.litter.ints, (at, { litter }) => (at < litter.binBase ? TICK : at < litter.pieceBase ? BIN : PIECE_RANGES[(at - litter.pieceBase) % PIECE_INTS]!)),
  dogs: table(INTS, (state) => state.dogs.ints, (at) => DOG_RANGES[at % DOG_INTS]!),
  power: table(INTS, (state) => state.power.ints, () => TICK),
  worn: table(BYTES, (state) => state.worn, () => upTo(WORN_MOST)),
  rumors: table(INTS, (state) => state.rumors.ints, (at) => RUMOR_RANGES[at % RUMOR_INTS]!),
  events,

  pathDistance: DERIVED,
  seatOwner: DERIVED,
  occupants: DERIVED,
  headcount: DERIVED,
  alive: DERIVED,

  legYawKey: SCRATCH,
  legYaw: SCRATCH,
  legBend: SCRATCH,
  jumpyLook: SCRATCH,
  jumpy: SCRATCH,
  pastimeRound: SCRATCH,
  pastimeDrawn: SCRATCH,
  gravesDirty: SCRATCH,
  linesLogged: SCRATCH,
  dirty: SCRATCH,
  dirtyMark: SCRATCH,
  dirtyCount: SCRATCH,
  closureChanges: SCRATCH,
  closureCount: SCRATCH,
  fearDirty: SCRATCH,
  signChanges: SCRATCH,
  signMark: SCRATCH,
  signChangeCount: SCRATCH,
  finder: SCRATCH,
  scratchPath: SCRATCH,
  carPath: SCRATCH,
  alarmSlots: SCRATCH,
  scratchNeeds: SCRATCH,
  appointment: SCRATCH,
  pose: SCRATCH,
  chosenPlace: SCRATCH,
  chosenPurpose: SCRATCH,
  chosenRow: SCRATCH,
  chosenPartner: SCRATCH,
  scratchPartner: SCRATCH,
  weighing: SCRATCH,

  signVersion: OWN,
  busSeen: OWN,
  iceSeen: OWN,
};
