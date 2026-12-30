import { CHANNEL, isPlayed, type Channel } from "../../world/openworld/screens.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { ADULT_AGE, OLD_AGE, WALK_AGE } from "./civilian-ages.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { FLAG, NO_PLACE, NO_SEAT, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { readMeal } from "./civilian-meal.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { isAsleep } from "./society-awake.ts";
import { comesFromEasel, isAtEasel } from "./society-easel.ts";
import { drawnFor } from "./society-idle.ts";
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
/** The draws are apart from those of what else he does with his time. */
const PLAYS_ROUND = 1 << 30;
const PROGRAM_ROUND = (1 << 30) + (1 << 29);

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `resident` is in a home at `tick`, up, and with nothing else to do there: not in bed, at table, at an easel or on the roof. */
function isAtLeisure(state: CityState, resident: number, tick: number): boolean {
  if (intAt(state, resident, RESIDENT_INT.alive) === 0 || intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) return false;
  const place = intAt(state, resident, RESIDENT_INT.place);
  if (place === NO_PLACE || state.index.kindOf[place] !== PLACE_KIND.home || (intAt(state, resident, RESIDENT_INT.flags) & (FLAG.hurt | FLAG.custody)) !== 0) return false;
  if (tick < intAt(state, resident, RESIDENT_INT.arriveTick) || tick >= intAt(state, resident, RESIDENT_INT.nextDecisionTick) || isOutdoorPurpose(intAt(state, resident, RESIDENT_INT.legPurpose))) return false;
  if (isAsleep(state, resident, tick) || ageOf(state, resident, dayOf(tick, state.startHour)) < WALK_AGE) return false;
  if (comesFromEasel(state, resident, place, tick) || isAtEasel(state, resident, place, tick)) return false;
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

/** What `readSofa` last found: the seat (of the place's), whether a game is on, and whether she chose what is. */
export const SOFA = { seat: NO_SEAT as number, plays: false, chose: false };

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

/** Whether `resident` sits before the TV of the home she is at leisure in at `tick`, into `SOFA` (`sitsBefore` says who has a seat two would take). Pure from the rows, as what is on there is. */
export function readSofa(state: CityState, resident: number, tick: number): boolean {
  if (!isAtLeisure(state, resident, tick)) return false;
  const place = intAt(state, resident, RESIDENT_INT.place);
  const { sofa } = state.map.places[place]!;
  if (sofa === undefined) return false;
  const side = sideOf(state, resident, place) % sofa.length;
  const day = dayOf(tick, state.startHour);
  let viewer = resident;
  let alone = true;
  for (let other = 0; other < state.capacity; other++) {
    if (other === resident || intAt(state, other, RESIDENT_INT.place) !== place || !isAtLeisure(state, other, tick)) continue;
    alone = false;
    viewer = Math.min(viewer, other);
    if (sideOf(state, other, place) % sofa.length === side && sitsBefore(state, other, resident, day)) return false;
  }
  SOFA.seat = sofa[side]!;
  SOFA.plays = isPlayed(channelOf(state, viewer, alone, tick));
  SOFA.chose = viewer === resident;
  return true;
}

/** What the TV of every home shows: pure from the residents' rows and the clock, so every machine has the same on. */
export class HomeTvs {
  /** By place, what is on there (`CHANNEL`): off where nobody at leisure is in. */
  readonly channels: Uint8Array;
  /** By place, who chose it: the first of those in; -1 for nobody. */
  private readonly viewer: Int32Array;
  private readonly company: Uint8Array;
  private tick = -1;

  constructor(places: number) {
    this.channels = new Uint8Array(places);
    this.viewer = new Int32Array(places);
    this.company = new Uint8Array(places);
  }

  /** Looks again once a decision tick: whether it did. `atWheel`: 1 by resident for whoever is out in a car though her row has her at home. */
  update(state: CityState, tick: number, atWheel: Uint8Array | null = null): boolean {
    if (tick === this.tick) return false;
    this.tick = tick;
    this.viewer.fill(-1);
    this.company.fill(0);
    for (let resident = 0; resident < state.capacity; resident++) {
      if (atWheel?.[resident] === 1 || !isAtLeisure(state, resident, tick)) continue;
      const place = intAt(state, resident, RESIDENT_INT.place);
      if (this.viewer[place] === -1) this.viewer[place] = resident;
      else this.company[place] = 1;
    }
    for (let place = 0; place < this.channels.length; place++) {
      const viewer = this.viewer[place]!;
      this.channels[place] = viewer === -1 ? CHANNEL.off : channelOf(state, viewer, this.company[place] === 0, tick);
    }
    return true;
  }
}
