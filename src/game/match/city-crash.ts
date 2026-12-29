/** Seconds after a crash cinematic, or its start, in which no crash earns another. Set by feel. */
const CITY_CINE_REST = 5;
/** A car slows by its brakes, tires and drag at no more than this (m/s²): what it loses faster it lost in a crash. Over the hardest braking of any class (`CLASSES`: 28). */
const BRAKING = 30;

/** How much speed a car has lost faster than it can brake. */
export class SpeedLoss {
  /** The speed (m/s) it would still have had it only braked. */
  private kept = 0;

  /** It goes `speed` m/s now and has lost none. */
  begin(speed: number): void {
    this.kept = speed;
  }

  /** The speed (m/s) lost to crashes of late, the car at `speed` m/s `dt` s after the last call. */
  step(speed: number, dt: number): number {
    this.kept = Math.max(speed, this.kept - BRAKING * dt);
    return this.kept - speed;
  }
}

/** Which crash of the car the player drives or watches in the open world earns the crash cinematic. */
export class CityCrashGate {
  private last = -Infinity;

  /** Whether the crash at second `now` earns it: its driver was `thrown`, or the car lost `lost` m/s, no less than the barrier speed `wreck` that wrecks it. The rest starts over when it does. */
  earns(now: number, thrown: boolean, lost: number, wreck: number): boolean {
    if (now - this.last < CITY_CINE_REST || !(thrown || lost >= wreck)) return false;
    this.last = now;
    return true;
  }

  /** The cinematic ended at `now`: the rest counts from here (-Infinity: there is none). */
  ended(now: number): void {
    this.last = now;
  }
}
