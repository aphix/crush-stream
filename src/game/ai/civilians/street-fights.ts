import { hypot2 } from "../../kernel/physics-core.js";
import { tickAt } from "./civilian-clock.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, EVENT_TRIPLE, FIGHT_ANGRY_FACTOR, PLAYER_ACTORS, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM } from "./civilian-constants.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { residentDraws } from "./civilian-draws.ts";
import { drawnAt } from "./civilian-aside.ts";
import { legPose } from "./civilian-leg.ts";
import { marksDrunk } from "./civilian-marks.ts";
import { DRAWS_MOST, TRAIT, traitDraws } from "./civilian-traits.ts";
import { isAngry } from "./society-crime.ts";
import { isDwelling, isFighter } from "./society-reactions.ts";
import { isOutOfDoors } from "./society-venues.ts";

/** Crowd seconds from the city's start, or from one fight, before the next is looked for: this many, and up to the span more by a seeded draw. The least is past a fight's lead and length, so two never overlap. */
const QUIET_SECONDS = 180;
const QUIET_SPAN_SECONDS = 60;
/** The two are drawn within this far (m) of each other. */
const FIGHTERS_REACH = 2.5;
/** Somebody drawn within this far (m) of where she will be as the fight begins stays there. */
const ON_SPOT_M = 0.3;
/** The nearest player is this far (m) from them: near enough to see it, not standing in it. */
const ONLOOKER_NEAREST = 15;
const ONLOOKER_FARTHEST = 70;

/** Writes where the players are into `x` and `z` and says how many; none while the police are after one of them. */
type Onlookers = (x: Float64Array, z: Float64Array) => number;

/** The host's fights that nobody pushed for: now and then two residents standing together in the street, in a player's view, come to blows. */
export class StreetFights {
  private readonly onlookers: Onlookers;
  private readonly seed: number;
  private readonly playerX = new Float64Array(PLAYER_ACTORS);
  private readonly playerZ = new Float64Array(PLAYER_ACTORS);
  private playerCount = 0;
  /** The crowd second last counted. */
  private second = 0;
  private started = 0;
  /** Seconds of play left before a pair is looked for: counted, not read off the clock, which a skipped hour moves. */
  private quiet: number;

  constructor(seed: number, onlookers: Onlookers) {
    this.seed = seed;
    this.onlookers = onlookers;
    this.quiet = this.drawQuiet();
  }

  /** Host, after each crowd step. */
  step(crowd: CivilianCrowd): void {
    const second = Math.floor(crowd.crowdSeconds);
    if (second === this.second) return;
    this.second = second;
    if (this.quiet > 0) this.quiet--;
    if (this.quiet > 0) return;
    this.playerCount = this.onlookers(this.playerX, this.playerZ);
    const pair = this.findPair(crowd);
    if (pair < 0) return;
    crowd.raisePair(EVENT_KIND.fight, crowd.separation.pairFirst[pair]!, crowd.separation.pairSecond[pair]!);
    this.started++;
    this.quiet = this.drawQuiet();
  }

  private drawQuiet(): number {
    return QUIET_SECONDS + Math.floor(residentDraws(this.seed, 0, STREAM.brawl, this.started)() * (QUIET_SPAN_SECONDS + 1));
  }

  /** The pair of the crowd's neighbour list that may fight here and now, the one with the worst tempers between them (`temperShown`); -1 for none. */
  private findPair(crowd: CivilianCrowd): number {
    const { poses, separation } = crowd;
    const { pairFirst, pairSecond, fixed, capacity } = separation;
    const { x, z, shown } = poses;
    const seconds = crowd.crowdSeconds;
    const tick = tickAt(seconds);
    namedSince[0] = seconds - EVENT_LEAD_TICKS / DECISION_HZ;
    if (isFrightDue(crowd.eventLog())) return -1;
    let best = -1;
    let worst = -1;
    for (let pair = 0; pair < separation.pairCount; pair++) {
      const first = pairFirst[pair]!;
      const second = pairSecond[pair]!;
      if (second >= capacity || shown[first] === 0 || shown[second] === 0 || fixed[first] === 1 || fixed[second] === 1) continue;
      if (hypot2(x[first]! - x[second]!, z[first]! - z[second]!) > FIGHTERS_REACH || !this.inView(x[first]!, z[first]!)) continue;
      if (!staysToFight(crowd, first, tick) || !staysToFight(crowd, second, tick)) continue;
      const temper = temperShown(crowd, first, tick) + temperShown(crowd, second, tick);
      if (temper <= worst) continue;
      best = pair;
      worst = temper;
    }
    return best;
  }

  private inView(x: number, z: number): boolean {
    let nearest = Infinity;
    for (let player = 0; player < this.playerCount; player++) nearest = Math.min(nearest, hypot2(this.playerX[player]! - x, this.playerZ[player]! - z));
    return nearest >= ONLOOKER_NEAREST && nearest <= ONLOOKER_FARTHEST;
  }
}

/** The temper (in thousandths, whole: V8 returns those unboxed) of someone in the street, from what shows on her: her nature, how drunk she is (up to twice as bad) and whether she is angry. Read off her look and marks, which the crowd has ready: working it out from her row (`temperOf`) allocates. */
function temperShown(crowd: CivilianCrowd, resident: number, tick: number): number {
  const { poses, state } = crowd;
  return Math.round(1000 * (traitDraws(poses.look[resident]!, TRAIT.aggression) / DRAWS_MOST) * (1 + marksDrunk(poses.marks[resident]!)) * (isAngry(state, resident, tick) ? FIGHT_ANGRY_FACTOR : 1));
}

/** The crowd second since which an event is one the brain has yet to come to, for the look under way: a fraction handed to each call would be boxed. */
const namedSince = new Float64Array(1);

/** What makes those near it look up, hold back at a kerb or run home (`alarmAt`). */
const FRIGHTS: ReadonlySet<number> = new Set([EVENT_KIND.knock, EVENT_KIND.wreck, EVENT_KIND.danger, EVENT_KIND.outOfCar]);

/** Whether such an event will frighten people before a fight picked now begins: whoever holds back or runs from it comes to no fight. */
function isFrightDue(events: Float64Array): boolean {
  for (let at = events.length - EVENT_TRIPLE; at >= 0 && events[at + 2]! >= namedSince[0]!; at -= EVENT_TRIPLE) {
    if (FRIGHTS.has(events[at]!)) return true;
  }
  return false;
}

/** Whether such an event names `resident`: pushed a moment ago, she may be in a fight with whoever pushed her by the time this one would begin. */
function isNamed(events: Float64Array, resident: number): boolean {
  for (let at = events.length - EVENT_TRIPLE; at >= 0 && events[at + 2]! >= namedSince[0]!; at -= EVENT_TRIPLE) {
    if (events[at + 1] === resident) return true;
  }
  return false;
}

/** Whether `resident`, out at a place, is where she stays: in the open she may still be on the last meters to her spot (`Place.openAir`), or already on her way back. */
function isOnHerSpot(crowd: CivilianCrowd, resident: number, tick: number): boolean {
  const { state, separation } = crowd;
  if (state.map.places[state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place]!]!.openAir === undefined) return true;
  return drawnAt(state, resident, (tick + EVENT_LEAD_TICKS) / DECISION_HZ, state.pose) && hypot2(state.pose.x - separation.brainX[resident]!, state.pose.z - separation.brainZ[resident]!) < ON_SPOT_M;
}

/** Whether `resident` is a fighter who stays out at a door or waiting at a kerb until the fight begins: nobody walks off and turns back for a fight she was never pushed into. Nor from a grave: mourners stand along its row, a walk away from the gate they would fight at. The kerb is asked at a whole second: V8 passes one unboxed. */
function staysToFight(crowd: CivilianCrowd, resident: number, tick: number): boolean {
  const { state, separation } = crowd;
  const { ints, pose } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  if (!isFighter(state, resident, tick) || isNamed(crowd.eventLog(), resident) || ints[base + RESIDENT_INT.legPurpose] === PURPOSE.funeral) return false;
  if (isDwelling(state, resident, tick)) return isOutOfDoors(state, resident) && ints[base + RESIDENT_INT.nextDecisionTick]! > tick + EVENT_LEAD_TICKS && isOnHerSpot(crowd, resident, tick);
  return legPose(state, resident, Math.ceil((tick + EVENT_LEAD_TICKS) / DECISION_HZ), pose) && pose.waiting && Math.fround(pose.x) === separation.brainX[resident] && Math.fround(pose.z) === separation.brainZ[resident];
}
