import { hypot2 } from "../../kernel/physics-core.js";
import { MAX_CARS } from "../../scenes/fleet.ts";
import type { AiCar } from "../derby-ai.ts";
import { SHUT_MEMORY_SECONDS, SHUT_SIGN_SECONDS } from "./traffic-constants.ts";

/** What shut a lane has gone when it is farther than this (m) from where it stood. */
const GONE_M = 3;

/**
 * The lanes nobody gets through: a driver who gives up in one leaves a sign (`find`) that whoever comes to the mouth of the street sees for a while, or until the car that shut it has gone, and every
 * driver who has seen one keeps out of that lane for as long as he remembers it. A lane is a `RoadNetwork` one, shut from so many metres along it on.
 */
export class ShutStreets {
  private readonly lanes: number;
  /** Per lane: how far (m) along it the way ends, the crowd second the sign fades, and the car that shut it (-1: none) with where it stood. */
  private readonly at: Float64Array;
  private readonly until: Float64Array;
  private readonly by: Int16Array;
  private readonly byX: Float64Array;
  private readonly byZ: Float64Array;
  /** Per car and lane: until which crowd second the driver remembers it as shut. */
  private readonly remembered: Float64Array;
  /** 1 for a lane closed for a while: every driver knows it, and whoever comes to its mouth all the same sees the barrier. */
  private readonly closed: Uint8Array;

  constructor(lanes: number) {
    this.lanes = lanes;
    this.at = new Float64Array(lanes);
    this.until = new Float64Array(lanes).fill(-Infinity);
    this.by = new Int16Array(lanes).fill(-1);
    this.byX = new Float64Array(lanes);
    this.byZ = new Float64Array(lanes);
    this.remembered = new Float64Array(lanes * MAX_CARS).fill(-Infinity);
    this.closed = new Uint8Array(lanes);
  }

  /** From now on exactly `lanes` are closed. */
  close(lanes: readonly number[]): void {
    this.closed.fill(0);
    for (let at = 0; at < lanes.length; at++) this.closed[lanes[at]!] = 1;
  }

  isClosed(lane: number): boolean {
    return this.closed[lane] === 1;
  }

  /** The driver of car `id` has given up in lane `lane`, where the way ends `along` m along it, at car `by`; null: somebody on foot holds him, who may be gone the next minute, and he leaves no sign. */
  find(id: number, lane: number, along: number, by: AiCar | null, seconds: number): void {
    this.at[lane] = along;
    this.remember(id, lane, seconds);
    if (by === null) return;
    this.until[lane] = seconds + SHUT_SIGN_SECONDS;
    this.by[lane] = by.id;
    this.byX[lane] = by.x;
    this.byZ[lane] = by.z;
  }

  /** The driver of car `id` sees that lane `lane` is shut. */
  remember(id: number, lane: number, seconds: number): void {
    this.remembered[id * this.lanes + lane] = seconds + SHUT_MEMORY_SECONDS;
  }

  /** Whether whoever looks down lane `lane` now sees that nobody gets through; `cars` by id. */
  isShut(lane: number, cars: readonly AiCar[], seconds: number): boolean {
    if (this.closed[lane] === 1) return true;
    if (seconds >= this.until[lane]!) return false;
    const by = cars[this.by[lane]!];
    if (by === undefined || hypot2(by.x - this.byX[lane]!, by.z - this.byZ[lane]!) <= GONE_M) return true;
    this.until[lane] = -Infinity;
    return false;
  }

  /** The car that shut lane `lane`, -1 for none. */
  shutBy(lane: number): number {
    return this.closed[lane] === 1 ? -1 : this.by[lane]!;
  }

  /** Whether the driver of car `id` keeps out of lane `lane`. */
  avoids(id: number, lane: number, seconds: number): boolean {
    return this.closed[lane] === 1 || this.remembers(id, lane, seconds);
  }

  /** Whether the driver of car `id` has seen himself that lane `lane` is shut. */
  remembers(id: number, lane: number, seconds: number): boolean {
    return seconds < this.remembered[id * this.lanes + lane]!;
  }

  /** How far (m) along lane `lane` the way ends, as whoever gave up there last found it. */
  along(lane: number): number {
    return this.closed[lane] === 1 ? 0 : this.at[lane]!;
  }

  /** Marks in `out` (one entry a lane) the lanes the driver of car `id` keeps out of. */
  fillAvoided(id: number, seconds: number, out: Uint8Array): void {
    for (let lane = 0; lane < this.lanes; lane++) out[lane] = this.avoids(id, lane, seconds) ? 1 : 0;
  }

  /** Car `id` has another driver, who has seen nothing yet. */
  forget(id: number): void {
    this.remembered.fill(-Infinity, id * this.lanes, (id + 1) * this.lanes);
  }
}
