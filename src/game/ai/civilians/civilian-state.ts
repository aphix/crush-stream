import { hypot2 } from "../../kernel/physics-core.js";
import { GRAVE_MAX } from "../../world/openworld/graveyard.ts";
import type { OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import { PartyCalendar } from "./block-party.ts";
import { ADULT_AGE, OLDEST_DRAWN, YEARS_PER_DAY } from "./civilian-ages.ts";
import {
  ALARM_DELAY_STEPS,
  CENTIMETRES_PER_METRE,
  EVENT_KIND,
  FLAG,
  GRAVE_FIELDS,
  HISTORY_FIELD,
  HISTORY_FIELDS,
  LEG_BEND_STRIDE,
  LOG_LINES,
  MAX_PATH_NODES,
  MOOD_HOLD_TICKS,
  NEED_COUNT,
  NEVER_TICK,
  NO_PLACE,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SPECIES,
} from "./civilian-constants.ts";
import type { CityTransit } from "./city-transit.ts";
import { LegPose } from "./civilian-leg.ts";
import type { MapIndex } from "./civilian-map-index.ts";
import { moodHold, packName } from "./civilian-names.ts";
import { castHomesOf, newAppointmentSlot, type ResolvedMember, type ResolvedStory, storiesOf } from "./civilian-story.ts";
import type { PedestrianSignals } from "./civilian-signals.ts";
import { DOG, DogTable } from "./dog-table.ts";
import { PowerTable } from "./power-table.ts";
import { RumorTable } from "./rumor-table.ts";
import { raiseFeedSigns, SIGN_SPOT_COUNT } from "./feed-signs.ts";
import { LitterTable } from "./litter-table.ts";
import { OutOfCars } from "./out-of-car.ts";
import { buildVenueIndex, isForAdults, type VenueIndex } from "./society-venues.ts";
import { PathFinder } from "./walk-path.ts";

/** A host event waiting for its ticks (`bearing`: the way to the player who shoved, `NO_BEARING` for none): whoever it names and everyone drawn into it change at `reactionTick` (`EVENT_LEAD_TICKS` after it, as late as a peer may hear it), the society at `societyTick`. */
export type PendingEvent = { kind: number; subject: number; seconds: number; bearing: number; byCar: boolean; reactionTick: number; societyTick: number; reactionDone: boolean };

/** A candidate a decision weighed: what for, where, what offered it (a need, or an interaction row; -1 for the other) and its utility. */
export type WeighedOption = { purpose: number; place: number; need: number; row: number; score: number };

/** What a replayed decision notes for the debug view (`weighLastDecision`); `dwelt` is how long (ticks) she had been where she was, which her row no longer says. */
type Weighing = { options: WeighedOption[]; dwelt: number };

/** The whole society and crowd of the city as typed arrays; the worker and the main thread each hold one and keep it equal by the same pure steps. */
export class CityState {
  readonly seed: number;
  readonly map: OpenWorldMap;
  readonly index: MapIndex;
  readonly venues: VenueIndex;
  /** The named residents, resident id = position; the rest of the rows are generated. */
  readonly cast: readonly ResolvedMember[];
  /** The stories, by the number a row names one with (`roleOf`): the cast's, then those with nobody of their own. */
  readonly stories: readonly ResolvedStory[];
  readonly castHomes: ReadonlySet<number>;
  /** Game hour of crowd time 0, and the weekday (Monday 0) of game day 0: from the seed. */
  readonly startHour: number;
  readonly startWeekday: number;
  /** When the neighbors have their party in the street. */
  readonly parties: PartyCalendar;
  readonly capacity: number;
  /** People (not animals) the society keeps the city near: deaths are replaced down to it, births may lift it a little. */
  targetPopulation = 0;
  /** The next tick to step: every tick is stepped once, in order. */
  nextTick = 0;
  /** The weather the host picked, as its place in `WEATHER_CHOICES`; 0: the clock's own. */
  weather = 0;
  readonly ints: Int32Array;
  readonly floats: Float32Array;
  /** Each resident's leg: node ids, and the metres walked at each from the first. */
  readonly pathNodes: Uint16Array;
  readonly pathDistance: Float32Array;
  /** Per resident, the heading `legPose` last worked out and its key (from node, to node, backward; the corners and her side are in `legBend`): it is the same all along a segment, and a call to `detAtan2` boxes its result. */
  readonly legYawKey: Float64Array;
  readonly legYaw: Float64Array;
  /** Per resident, the segment of her leg `legPose` last drew her on (its nodes with the one before and the one after, in two keys) and the miters of its two corners (x, z each), then the offset her heading there was worked out for: `LEG_BEND_STRIDE` numbers. */
  readonly legBend: Float64Array;
  /** Per resident, the neuroticism `legPose`'s evading walk last read and the look word it is of (-1: none yet). */
  readonly jumpyLook: Float64Array;
  readonly jumpy: Float64Array;
  /** Per resident, the tick the last pastime `pastimeOf` drew begins at, and what it drew: drawn once, not every frame. */
  readonly pastimeRound: Float64Array;
  readonly pastimeDrawn: Uint8Array;
  /** A civilian run down is off the street from their knock's tick to their return (set at once by the event, never by an answer; cleared when the slot has a new person, on every machine). */
  readonly hiddenFromTick: Int32Array;
  readonly hiddenUntilTick: Int32Array;
  /** Who has come out of a car and stands beside it: set at once by the event, as the knock hides its civilian. */
  readonly outOfCars: OutOfCars;
  readonly closedUntilTick: Int32Array;
  /** Who holds each seat (`VenueIndex.seatBase` + seat), -1 for none: derived from the residents' `seat` rows. */
  readonly seatOwner: Int32Array;
  readonly occupants: Uint16Array;
  readonly headcount: Uint16Array;
  readonly fear: Float32Array;
  /** The newest graves (`GRAVE_FIELD` rows, `graveRow` finds one) and how many the city has dug in all; dirty when this step dug one. */
  readonly graves = new Int32Array(GRAVE_MAX * GRAVE_FIELDS);
  graveCount = 0;
  gravesDirty = false;
  /** People alive (animals are not counted). */
  alive = 0;
  readonly events: PendingEvent[] = [];
  readonly dirty: Int32Array;
  readonly dirtyMark: Uint8Array;
  dirtyCount = 0;
  readonly closureChanges: Int32Array;
  closureCount = 0;
  fearDirty = false;
  /** The feed signs: per place and spot (`signSlot`), the sign (`SIGN`, 0 none) and the tick it is taken down. */
  readonly signOf: Uint8Array;
  readonly signUntil: Int32Array;
  /** Counts the changes to the signs, so a reader looks at them only when it moved. */
  signVersion = 0;
  /** The slots changed in this step, each once. */
  readonly signChanges: Int32Array;
  readonly signMark: Uint8Array;
  signChangeCount = 0;
  /** Search scratch: no fear (for walking-time estimates), a path, and the needs of the resident being decided. */
  readonly finder: PathFinder;
  readonly noFear: Float32Array;
  readonly scratchPath: Uint16Array;
  /** The path of a trip by car, built here before it replaces the walk's. */
  readonly carPath: Uint16Array;
  /** The city's lights for its crossings, or none: walkers wait at kerbs only with them. */
  signals: PedestrianSignals | null = null;
  /** The bus and the rubbish truck, or none. */
  transit: CityTransit | null = null;
  /** The engine's: the crowd second the bus was last seen standing at each stop, so nobody is drawn getting on one that has not come. Null in the brain, whose bus is on time. */
  busSeen: Float64Array | null = null;
  /** As `busSeen`, for the ice cream truck: nobody is served by one that is not there. */
  iceSeen: Float64Array | null = null;
  readonly litter: LitterTable;
  readonly dogs: DogTable;
  readonly power: PowerTable;
  readonly rumors = new RumorTable();
  /** For who joins: what each has on to go out, and who may be in view (`wornOf`). Of the moment it was last packed: written then, and read as it is taken. */
  readonly worn: Uint8Array;
  /** The life logs' lines of the tick being stepped, three numbers each: whose, the code and the subject (`society-gossip.ts`). */
  readonly linesLogged: number[] = [];
  /** The reaction steps one alarm has given out (1: taken), so that no two people react on one. */
  readonly alarmSlots: Uint8Array;
  readonly scratchNeeds: Float32Array;
  readonly appointment = newAppointmentSlot();
  readonly pose = new LegPose();
  /** Where the decision in hand chose to go, and for what (a need, a story or the bus). */
  chosenPlace = NO_PLACE;
  chosenPurpose = 0;
  /** The interaction row that chose it (-1: a need did), and the neighbour or victim it brings in (-1: none); `scratchPartner` is the candidate row's before it wins. */
  chosenRow = -1;
  chosenPartner = NO_PLACE;
  scratchPartner = NO_PLACE;
  /** Set only while a decision is replayed for the debug view: the candidates are noted here. */
  weighing: Weighing | null = null;

  /** `people`: how many the city begins with, which says how many dogs it has. */
  constructor(seed: number, map: OpenWorldMap, index: MapIndex, cast: readonly ResolvedMember[], startHour: number, startWeekday: number, capacity: number, people: number) {
    this.seed = seed;
    this.map = map;
    this.index = index;
    this.venues = buildVenueIndex(map);
    this.litter = new LitterTable(map.bins ?? new Float32Array(0), map.benches ?? new Float32Array(0));
    this.dogs = new DogTable(people);
    this.power = new PowerTable(map.streets);
    this.seatOwner = new Int32Array(this.venues.seatTotal).fill(NO_PLACE);
    this.cast = cast;
    this.stories = storiesOf(cast, index);
    this.castHomes = castHomesOf(cast);
    this.startHour = startHour;
    this.startWeekday = startWeekday;
    this.parties = new PartyCalendar(this);
    this.capacity = capacity;
    this.ints = new Int32Array(capacity * RESIDENT_INT_STRIDE);
    this.floats = new Float32Array(capacity * RESIDENT_FLOAT_STRIDE);
    this.pathNodes = new Uint16Array(capacity * MAX_PATH_NODES);
    this.pathDistance = new Float32Array(capacity * MAX_PATH_NODES);
    this.legYawKey = new Float64Array(capacity);
    this.legYaw = new Float64Array(capacity);
    this.legBend = new Float64Array(capacity * LEG_BEND_STRIDE);
    this.jumpyLook = new Float64Array(capacity).fill(-1);
    this.jumpy = new Float64Array(capacity);
    this.pastimeRound = new Float64Array(capacity).fill(-1);
    this.pastimeDrawn = new Uint8Array(capacity);
    this.hiddenFromTick = new Int32Array(capacity + this.dogs.capacity);
    this.hiddenUntilTick = new Int32Array(capacity + this.dogs.capacity);
    this.outOfCars = new OutOfCars(capacity);
    this.closedUntilTick = new Int32Array(this.index.placeCount);
    this.occupants = new Uint16Array(this.index.placeCount);
    this.headcount = new Uint16Array(this.index.placeCount);
    this.fear = new Float32Array(this.index.nodeCount);
    this.dirty = new Int32Array(capacity);
    this.dirtyMark = new Uint8Array(capacity);
    this.closureChanges = new Int32Array(this.index.placeCount * 2);
    const signSlots = this.index.placeCount * SIGN_SPOT_COUNT;
    this.worn = new Uint8Array(capacity);
    this.signOf = new Uint8Array(signSlots);
    this.signUntil = new Int32Array(signSlots);
    this.signChanges = new Int32Array(signSlots);
    this.signMark = new Uint8Array(signSlots);
    this.finder = new PathFinder(map.graph);
    this.noFear = new Float32Array(this.index.nodeCount);
    this.scratchPath = new Uint16Array(MAX_PATH_NODES);
    this.carPath = new Uint16Array(MAX_PATH_NODES);
    this.alarmSlots = new Uint8Array(ALARM_DELAY_STEPS);
    this.scratchNeeds = new Float32Array(NEED_COUNT);
  }
}

/** Takes a resident's row off the derived counters (people alive, home's and workplace's headcounts): call before changing it, `commitResident` after. */
export function retractResident(state: CityState, resident: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  if (ints[base + RESIDENT_INT.alive] === 0 || ints[base + RESIDENT_INT.species] !== SPECIES.person) return;
  const home = ints[base + RESIDENT_INT.home]!;
  const work = ints[base + RESIDENT_INT.work]!;
  state.alive--;
  if (home !== NO_PLACE) state.occupants[home]!--;
  if (work !== NO_PLACE) state.headcount[work]!--;
}

export function commitResident(state: CityState, resident: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  if (ints[base + RESIDENT_INT.alive] === 0 || ints[base + RESIDENT_INT.species] !== SPECIES.person) return;
  const home = ints[base + RESIDENT_INT.home]!;
  const work = ints[base + RESIDENT_INT.work]!;
  state.alive++;
  if (home !== NO_PLACE) state.occupants[home]!++;
  if (work !== NO_PLACE) state.headcount[work]!++;
}

/** Whether a knock or an arrest has `resident` off the street at `tick`: from the moment it happened, before her row says so. */
export function isOffStreet(state: CityState, resident: number, tick: number): boolean {
  return tick >= state.hiddenFromTick[resident]! && tick < state.hiddenUntilTick[resident]!;
}

/** Whether an event of `kind` about `subject` has been told and has yet to reach the rows. */
export function isPending(state: CityState, kind: number, subject: number): boolean {
  for (let at = 0; at < state.events.length; at++) {
    const event = state.events[at]!;
    if (event.kind === kind && event.subject === subject && !event.reactionDone) return true;
  }
  return false;
}

/** Whether `who` (a resident, or a dog of the table, numbered after them) lies knocked down by the rows, and where (m) into `out`. */
export function isDownAt(state: CityState, who: number, out: { x: number; z: number }): boolean {
  const { ints, dogs } = state;
  const dog = who - state.capacity;
  if (dog >= 0) {
    if (!dogs.isDog(dog) || dogs.get(dog, DOG.hurtTick) === NEVER_TICK) return false;
    out.x = dogs.get(dog, DOG.knockX) / CENTIMETRES_PER_METRE;
    out.z = dogs.get(dog, DOG.knockZ) / CENTIMETRES_PER_METRE;
    return true;
  }
  const base = who * RESIDENT_INT_STRIDE;
  if ((ints[base + RESIDENT_INT.flags]! & FLAG.hurt) === 0) return false;
  out.x = ints[base + RESIDENT_INT.knockX]! / CENTIMETRES_PER_METRE;
  out.z = ints[base + RESIDENT_INT.knockZ]! / CENTIMETRES_PER_METRE;
  return true;
}

/** Whether `resident` has been run down: her row (`FLAG.hurt`) says so only from the knock's reaction tick on. */
export function isRunDown(state: CityState, resident: number): boolean {
  return (state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! & FLAG.hurt) !== 0 || isPending(state, EVENT_KIND.knock, resident);
}

/** The row is changed in this step: it goes to the peers in the step's answer. */
export function markDirty(state: CityState, resident: number): void {
  if (state.dirtyMark[resident]) return;
  state.dirtyMark[resident] = 1;
  state.dirty[state.dirtyCount++] = resident;
}

export function setClosedUntil(state: CityState, place: number, tick: number): void {
  state.closedUntilTick[place] = tick;
  for (let slot = 0; slot < state.closureCount; slot++) {
    if (state.closureChanges[slot * 2] !== place) continue;
    state.closureChanges[slot * 2 + 1] = tick;
    return;
  }
  state.closureChanges[state.closureCount * 2] = place;
  state.closureChanges[state.closureCount * 2 + 1] = tick;
  state.closureCount++;
}

/** Adds a line to a resident's life log ring (the newest overwrites the oldest after `LOG_LINES`) and puts up what it leaves in the street. */
export function logHistory(state: CityState, resident: number, code: number, subject: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  const head = ints[base + RESIDENT_INT.historyHead]!;
  const line = base + RESIDENT_INT.history + (head % LOG_LINES) * HISTORY_FIELDS;
  ints[line + HISTORY_FIELD.code] = code;
  ints[line + HISTORY_FIELD.subject] = subject;
  ints[line + HISTORY_FIELD.tick] = tick;
  ints[base + RESIDENT_INT.historyHead] = head + 1;
  state.linesLogged.push(resident, code, subject);
  raiseFeedSigns(state, resident, code, subject, tick);
}

/**
 * A walk's or a sight's mood (a party's, a chat's, a hazard seen) colours the resident unless a grudge still holds, an earlier event whose mood lasts longer than the usual (a wrecked stoop's anger, days): that outlasts
 * whatever the evening brings. A life event (`setMoodEvent`) always replaces it.
 */
export function setVisitMood(state: CityState, resident: number, code: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const held = state.ints[base + RESIDENT_INT.moodEvent]!;
  if (moodHold(held) > MOOD_HOLD_TICKS && tick - state.ints[base + RESIDENT_INT.moodTick]! < moodHold(held)) return;
  setMoodEvent(state, resident, code, tick);
}

/** Mood is coloured by the latest event for `MOOD_HOLD_TICKS` (the event's code and tick). */
export function setMoodEvent(state: CityState, resident: number, code: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.moodEvent] = code;
  state.ints[base + RESIDENT_INT.moodTick] = tick;
}

/** The game day `resident` was born on as her age has it: `RESIDENT_INT.birthDay` itself never changes, since her face is drawn from it. */
export function bornDayOf(state: CityState, resident: number): number {
  const base = resident * RESIDENT_INT_STRIDE;
  return state.ints[base + RESIDENT_INT.birthDay]! + state.ints[base + RESIDENT_INT.agelessDays]!;
}

/** A resident's age in years on a game day: it grows by `YEARS_PER_DAY`. */
export function ageOf(state: CityState, resident: number, day: number): number {
  return Math.floor((day - bornDayOf(state, resident)) * YEARS_PER_DAY);
}

/** Whether `resident` is one of the cast, animals too: they keep to their stories, and the city rolls none of its own for them. */
export function isNamed(state: CityState, resident: number): boolean {
  return (state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! & FLAG.cast) !== 0;
}

/** Whether `home` is no newcomer's: one of the cast lives there. Once the last of them is gone it is let like any other. */
export function isKeptForCast(state: CityState, home: number): boolean {
  if (!state.castHomes.has(home)) return false;
  for (let resident = 0; resident < state.capacity; resident++) if (isNamed(state, resident) && state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.home] === home) return true;
  return false;
}

/** Whether `resident` has no home but the shelter's roof. */
export function isHomeless(state: CityState, resident: number): boolean {
  return state.index.shelter !== NO_PLACE && state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.home] === state.index.shelter;
}

/** Whether `resident` may be at `place` on game day `day`, as a guest, a worker or a child taken along: every way into a place asks this. */
export function admits(state: CityState, resident: number, place: number, day: number): boolean {
  return !isForAdults(state.venues.venueOf[place]!) || ageOf(state, resident, day) >= ADULT_AGE;
}

/** The age she is drawn at on a game day: `ageOf` within the years there is a size for. */
export function drawnAgeOf(state: CityState, resident: number, day: number): number {
  return Math.max(0, Math.min(OLDEST_DRAWN, ageOf(state, resident, day)));
}

/** Metres walked at each node of a resident's path from its first; returns the whole walk. */
export function measurePath(state: CityState, resident: number): number {
  const { nodeX, nodeZ } = state.map.graph;
  const first = resident * MAX_PATH_NODES;
  const count = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.pathCount]!;
  let walked = 0;
  for (let step = 0; step < count; step++) {
    if (step > 0) {
      const before = state.pathNodes[first + step - 1]!;
      const here = state.pathNodes[first + step]!;
      walked += hypot2(nodeX[here]! - nodeX[before]!, nodeZ[here]! - nodeZ[before]!);
    }
    state.pathDistance[first + step] = walked;
  }
  return walked;
}

/** A resident's name as one integer, for a life log line that must outlive the slot. */
export function residentName(state: CityState, resident: number): number {
  const base = resident * RESIDENT_INT_STRIDE;
  return packName(state.ints[base + RESIDENT_INT.gender]!, state.ints[base + RESIDENT_INT.firstName]!, state.ints[base + RESIDENT_INT.familyName]!);
}
