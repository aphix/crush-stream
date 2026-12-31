import { CHANNEL, isPlayed, type Channel } from "../../world/openworld/screens.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { ADULT_AGE, OLD_AGE, WALK_AGE } from "./civilian-ages.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { FLAG, NO_PLACE, NO_SEAT, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { readMeal } from "./civilian-meal.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { isAsleep } from "./society-awake.ts";
import { comesFromEasel, isAtEasel } from "./society-easel.ts";
import { drawnFor, isDrawnUnder } from "./society-idle.ts";
import { readRoofStay } from "./society-roof.ts";
import { isOutdoorPurpose } from "./society-venues.ts";

/** A program is this long: somebody at home sees two or three in an evening. */
const PROGRAM_TICKS = TICKS_PER_GAME_HOUR / 2;
/** The share of the evenings alone a grown-up under `GAMER_AGE` spends on video games. */
const PLAYS_ALONE = 0.4;
const GAMER_AGE = 40;
/** The news and the weather are on between these hours. */
const NEWS_HOURS = { from: 17, to: 20 } as const;
/** What is on at any other hour, each as likely as the next. */
const PROGRAMS: readonly Channel[] = [CHANNEL.ball, CHANNEL.movie, CHANNEL.ball, CHANNEL.movie, CHANNEL.cartoon, CHANNEL.weather];
const GAMES: readonly Channel[] = [CHANNEL.racer, CHANNEL.jumper];
/** A TV is an evening's habit: between these hours only this share of people sit down before one. */
const MORNING = { from: 4, to: 11, viewers: 0.2 } as const;
const MORNING_ROUND = (1 << 30) + (1 << 28);
const SOFA_SIDES = 2;
/** The draws are apart from those of what else he does with his time. */
const PLAYS_ROUND = 1 << 30;
const PROGRAM_ROUND = (1 << 30) + (1 << 29);

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `resident` is in a home at `tick`, up, and with nothing else to do there than watch TV: not in bed, at table, at an easel or on the roof, nor a morning she does without. */
function isAtLeisure(state: CityState, resident: number, tick: number): boolean {
  if (intAt(state, resident, RESIDENT_INT.alive) === 0 || intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) return false;
  const place = intAt(state, resident, RESIDENT_INT.place);
  if (place === NO_PLACE || state.index.kindOf[place] !== PLACE_KIND.home || (intAt(state, resident, RESIDENT_INT.flags) & (FLAG.hurt | FLAG.custody)) !== 0) return false;
  if (tick < intAt(state, resident, RESIDENT_INT.arriveTick) || tick >= intAt(state, resident, RESIDENT_INT.nextDecisionTick) || isOutdoorPurpose(intAt(state, resident, RESIDENT_INT.legPurpose))) return false;
  if (isAsleep(state, resident, tick) || ageOf(state, resident, dayOf(tick, state.startHour)) < WALK_AGE) return false;
  if (comesFromEasel(state, resident, place, tick) || isAtEasel(state, resident, place, tick)) return false;
  const hour = hourOfDay(tick, state.startHour);
  if (hour >= MORNING.from && hour < MORNING.to && !isDrawnUnder(state, resident, MORNING_ROUND + dayOf(tick, state.startHour), MORNING.viewers)) return false;
  return !readRoofStay(state, resident, place, tick) && !readMeal(state, resident, tick);
}

const oneOf = (from: readonly Channel[], unit: number): Channel => from[Math.floor(unit * from.length)]!;

/** What `viewer` has on at `tick`, `alone` or not: a game for a night of games or an evening of his own, else what the hour offers. */
function channelOf(state: CityState, viewer: number, alone: boolean, tick: number): Channel {
  const came = intAt(state, viewer, RESIDENT_INT.arriveTick);
  const age = ageOf(state, viewer, dayOf(tick, state.startHour));
  const own = drawnFor(state, viewer, PLAYS_ROUND + came);
  if (intAt(state, viewer, RESIDENT_INT.legPurpose) === PURPOSE.gamerNight) return oneOf(GAMES, own);
  if (alone && age < GAMER_AGE && own < PLAYS_ALONE) return oneOf(GAMES, own / PLAYS_ALONE);
  if (age < ADULT_AGE) return CHANNEL.cartoon;
  const program = drawnFor(state, viewer, PROGRAM_ROUND + Math.floor(tick / PROGRAM_TICKS));
  const hour = hourOfDay(tick, state.startHour);
  if (hour >= NEWS_HOURS.from && hour < NEWS_HOURS.to && (age >= OLD_AGE || program < 0.7)) return program < 0.45 ? CHANNEL.news : CHANNEL.weather;
  return oneOf(PROGRAMS, program);
}

/** The side of the sofa `resident` keeps: at home by the order of the beds, so a couple has one each, and nobody moves over when another gets up. */
const sideOf = (state: CityState, resident: number, place: number): number => {
  const bed = intAt(state, resident, RESIDENT_INT.bed);
  return bed !== NO_SEAT && intAt(state, resident, RESIDENT_INT.home) === place ? bed : resident;
};

/** Whether `resident` has a seat before `other`, who would sit on the same side: a grown-up before a child, then whoever came first. */
function sitsBefore(state: CityState, resident: number, other: number, day: number): boolean {
  const isGrown = ageOf(state, resident, day) >= ADULT_AGE;
  if (isGrown !== ageOf(state, other, day) >= ADULT_AGE) return isGrown;
  const later = intAt(state, other, RESIDENT_INT.arriveTick) - intAt(state, resident, RESIDENT_INT.arriveTick);
  return later > 0 || (later === 0 && resident < other);
}

/** Who sits before which TV, and what is on, at one decision tick: worked out once for everybody, since every frame asks it of every resident, and the same for the sofa as for the TV. */
class Evening {
  /** By place, who chose what is on, the first of those in (-1: nobody; there is no TV without power), and whether there is more than that one. */
  readonly viewer: Int32Array;
  readonly company: Uint8Array;
  /** By place, what those in would have on (`CHANNEL`); by resident, her seat (of the place's; `NO_SEAT` for none) and 1 for whoever is at leisure in a home. */
  readonly channel: Uint8Array;
  readonly seat: Int32Array;
  readonly idle: Uint8Array;
  /** By place and side of its sofa, who sits there (-1: nobody). */
  private readonly sitter: Int32Array;
  /** By place, the block its light comes from. */
  private readonly block: Int32Array;
  private tick = -1;
  private ran = -1;

  constructor({ capacity, index, map, power }: CityState) {
    this.block = Int32Array.from(map.places, ({ x, z }) => power.blockAt(x, z));
    this.viewer = new Int32Array(index.placeCount);
    this.company = new Uint8Array(index.placeCount);
    this.channel = new Uint8Array(index.placeCount);
    this.sitter = new Int32Array(SOFA_SIDES * index.placeCount);
    this.seat = new Int32Array(capacity);
    this.idle = new Uint8Array(capacity);
  }

  /** As it stands at `tick`: made anew when the tick is another, or the society has moved on since. */
  at(state: CityState, tick: number): this {
    if (tick === this.tick && state.nextTick === this.ran) return this;
    this.tick = tick;
    this.ran = state.nextTick;
    this.viewer.fill(-1);
    this.company.fill(0);
    this.sitter.fill(-1);
    const day = dayOf(tick, state.startHour);
    for (let resident = 0; resident < state.capacity; resident++) {
      this.seat[resident] = NO_SEAT;
      this.idle[resident] = isAtLeisure(state, resident, tick) && !state.power.isDark(this.block[intAt(state, resident, RESIDENT_INT.place)]!, tick) ? 1 : 0;
      if (this.idle[resident] === 0) continue;
      const place = intAt(state, resident, RESIDENT_INT.place);
      if (this.viewer[place] === -1) this.viewer[place] = resident;
      else this.company[place] = 1;
      const { sofa } = state.map.places[place]!;
      if (sofa === undefined) continue;
      const at = SOFA_SIDES * place + (sideOf(state, resident, place) % sofa.length);
      const other = this.sitter[at]!;
      if (other === -1 || sitsBefore(state, resident, other, day)) this.sitter[at] = resident;
    }
    for (let place = 0; place < this.viewer.length; place++) {
      const viewer = this.viewer[place]!;
      if (viewer === -1) continue;
      this.channel[place] = channelOf(state, viewer, this.company[place] === 0, tick);
      for (let side = 0; side < SOFA_SIDES; side++) {
        const sitter = this.sitter[SOFA_SIDES * place + side]!;
        if (sitter !== -1) this.seat[sitter] = state.map.places[place]!.sofa![side]!;
      }
    }
    return this;
  }
}

const evenings = new WeakMap<CityState, Evening>();

function eveningAt(state: CityState, tick: number): Evening {
  let evening = evenings.get(state);
  if (evening === undefined) evenings.set(state, (evening = new Evening(state)));
  return evening.at(state, tick);
}

/** What `readSofa` last found: the seat (of the place's), whether a game is on, and whether she chose what is. */
export const SOFA = { seat: NO_SEAT as number, plays: false, chose: false };

/** Whether `resident` sits before the TV of the home she is at leisure in at `tick`, into `SOFA` (`sitsBefore` says who has a seat two would take). Pure from the rows, as what is on there is. */
export function readSofa(state: CityState, resident: number, tick: number): boolean {
  const evening = eveningAt(state, tick);
  const seat = evening.seat[resident]!;
  if (seat === NO_SEAT) return false;
  const place = intAt(state, resident, RESIDENT_INT.place);
  SOFA.seat = seat;
  SOFA.plays = isPlayed(evening.channel[place]! as Channel);
  SOFA.chose = evening.viewer[place] === resident;
  return true;
}

/** What the TV of every home shows: pure from the residents' rows and the clock, so every machine has the same on. */
export class HomeTvs {
  /** By place, what is on there (`CHANNEL`): off where nobody at leisure is in. */
  readonly channels: Uint8Array;
  private tick = -1;

  constructor(places: number) {
    this.channels = new Uint8Array(places);
  }

  /** Looks again once a decision tick: whether it did. `atWheel`: 1 by resident for whoever is out in a car though her row has her at home: what she chose stays on for whoever is left, and goes off with the last. */
  update(state: CityState, tick: number, atWheel: Uint8Array | null = null): boolean {
    if (tick === this.tick) return false;
    this.tick = tick;
    const { idle, channel } = eveningAt(state, tick);
    this.channels.fill(CHANNEL.off);
    for (let resident = 0; resident < state.capacity; resident++) {
      if (idle[resident] === 0 || atWheel?.[resident] === 1) continue;
      const place = intAt(state, resident, RESIDENT_INT.place);
      this.channels[place] = channel[place]!;
    }
    return true;
  }
}
