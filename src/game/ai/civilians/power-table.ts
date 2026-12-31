import { hypot2 } from "../../kernel/physics-core.js";
import { newWeather, STORM_BREAKS, strokeAt, WEATHER_CHOICES, weatherAt, type Stroke } from "../../world/openworld/weather.ts";
import type { StreetLines } from "../../world/openworld/walk-graph.ts";
import { DECISION_HZ, MINUTES_PER_GAME_HOUR, NEVER_TICK, STREAM, TICKS_PER_GAME_DAY, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { residentPick } from "./civilian-draws.ts";
import type { CityState } from "./civilian-state.ts";

/** A bolt cuts this many blocks, those nearest it, each for a time of its own in these game minutes; the next that cuts any falls a game day later or more. */
const STORM_CUTS = { blocks: 3, least: 20, most: 90 } as const;
const NOWHERE = -1;

/** Which blocks of the city have no light: the same on every machine, which works it out for itself at every tick (`stepPower`). */
export class PowerTable {
  /** By block, the tick its light comes back at, 0 while it is on, `NEVER_TICK` with its pole down; after them the first tick a storm may cut one again. */
  readonly ints: Int32Array;
  readonly blocks: number;
  private readonly streets: StreetLines;

  constructor(streets: StreetLines = { x: [], z: [] }) {
    this.streets = streets;
    this.blocks = Math.max(0, streets.x.length - 1) * Math.max(0, streets.z.length - 1);
    this.ints = new Int32Array(this.blocks + 1);
  }

  /** The block (x, z) gets its light from, each out to the middle of its streets; -1 on a map with no blocks. */
  blockAt(x: number, z: number): number {
    if (this.blocks === 0) return NOWHERE;
    const { x: across, z: down } = this.streets;
    return between(down, z) * (across.length - 1) + between(across, x);
  }

  /** The middle of `block`. */
  middleOf(block: number): { x: number; z: number } {
    const columns = this.streets.x.length - 1;
    return { x: middle(this.streets.x, block % columns), z: middle(this.streets.z, Math.floor(block / columns)) };
  }

  isDark(block: number, tick: number): boolean {
    return block >= 0 && this.ints[block]! > tick;
  }

  isAnyDark(tick: number): boolean {
    for (let block = 0; block < this.blocks; block++) if (this.ints[block]! > tick) return true;
    return false;
  }

  /** The pole of `block` stands again, or is down. */
  poleStands(block: number, stands: boolean): void {
    this.ints[block] = stands ? 0 : NEVER_TICK;
  }

  isPoleDown(block: number): boolean {
    return this.ints[block] === NEVER_TICK;
  }

  get nextStormTick(): number {
    return this.ints[this.blocks]!;
  }

  /** The blocks nearest (x, z) go dark at `tick`. */
  strike(seed: number, x: number, z: number, tick: number): void {
    const far = (block: number): number => {
      const at = this.middleOf(block);
      return hypot2(at.x - x, at.z - z);
    };
    const near = Array.from({ length: this.blocks }, (_, block) => block).sort((a, b) => far(a) - far(b));
    for (const block of near.slice(0, STORM_CUTS.blocks)) {
      const minutes = STORM_CUTS.least + residentPick(seed, block, STREAM.power, tick, STORM_CUTS.most - STORM_CUTS.least);
      this.ints[block] = Math.max(this.ints[block]!, tick + minutes * TICKS_PER_GAME_MINUTE);
    }
    this.ints[this.blocks] = tick + TICKS_PER_GAME_DAY;
  }
}

/** The gap between two of `lines` that `at` lies in; beyond the outermost, the last one. */
function between(lines: readonly number[], at: number): number {
  let gap = 0;
  while (gap < lines.length - 2 && at >= lines[gap + 1]!) gap++;
  return gap;
}

function middle(lines: readonly number[], gap: number): number {
  return (lines[gap]! + lines[gap + 1]!) / 2;
}

const stroke: Stroke = { at: 0, x: 0, z: 0, hasBolt: false };
const sky = newWeather();

/** The tick's own doing: a bolt that fell since the last one, near enough to be seen, cuts the blocks nearest it. */
export function stepPower(state: CityState, tick: number): void {
  const { power, seed } = state;
  if (power.blocks === 0 || tick < power.nextStormTick) return;
  const seconds = tick / DECISION_HZ;
  if (!strokeAt(seed, seconds, stroke) || !stroke.hasBolt || Math.ceil(stroke.at * DECISION_HZ) !== tick) return;
  const minute = state.startHour * MINUTES_PER_GAME_HOUR + tick / TICKS_PER_GAME_MINUTE;
  if (weatherAt(seed, minute, WEATHER_CHOICES[state.weather] ?? "auto", sky).storm >= STORM_BREAKS) power.strike(seed, stroke.x, stroke.z, tick);
}
