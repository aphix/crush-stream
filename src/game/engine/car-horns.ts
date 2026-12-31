import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import type { TrafficSight } from "../ai/openworld-traffic/traffic-sight.ts";
import { EVENT_KIND, EVENT_TRIPLE } from "../ai/civilians/civilian-constants.ts";

/** A honk older than this (crowd s) is heard no more: somebody who joins has the whole log. */
const LATE_SECONDS = 1.5;

/** Honks are told only this near (m) to a player, and this far (crowd s) apart: the log is not theirs alone. */
const HEARD_M = 90;
const GAP_SECONDS = 2;

/** The cars that honk, told by the host and read from the crowd's log on every machine (`EVENT_KIND.horn`). */
export class CarHorns {
  /** The crowd second of the newest event read. */
  private read = -Infinity;
  private toldAt = -Infinity;

  /** Host: the driver of car `car` at (x, z) honks. */
  tell(crowd: Pick<CivilianCrowd, "raiseEvent" | "crowdSeconds">, sight: Pick<TrafficSight, "near">, car: number, x: number, z: number): void {
    const since = crowd.crowdSeconds - this.toldAt;
    if ((since >= 0 && since < GAP_SECONDS) || !sight.near(x, z, HEARD_M)) return;
    this.toldAt = crowd.crowdSeconds;
    crowd.raiseEvent(EVENT_KIND.horn, car);
  }

  /** Once a frame: tells `honk` each car that has honked since the last one, by crowd second `seconds`. The log drops its oldest when it is full, so it is read back from its end. */
  hear(log: Float64Array, seconds: number, honk: (car: number) => void): void {
    const newest = log.length === 0 ? -Infinity : log[log.length - 1]!;
    // Another city's clock.
    if (newest < this.read) this.read = -Infinity;
    for (let at = log.length - EVENT_TRIPLE; at >= 0 && log[at + 2]! > this.read; at -= EVENT_TRIPLE) if (log[at] === EVENT_KIND.horn && seconds - log[at + 2]! < LATE_SECONDS) honk(log[at + 1]!);
    this.read = newest;
  }
}
