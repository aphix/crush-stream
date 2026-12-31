import { CENTIMETRES_PER_METRE, EVENT_KIND, EVENT_TRIPLE, MINUTES_PER_GAME_DAY } from "../ai/civilians/civilian-constants.ts";
import { metresOf } from "../ai/civilians/civilian-events.ts";
import { detAtan2, detCos, detSin, hypot3 } from "../kernel/physics-core.js";
import { Glazing } from "../world/openworld/glazing.ts";
import type { Place } from "../world/openworld/walk-graph.ts";

/** Cracked panes to be seen at once, and how long (s) before a glazier has been: a game day. */
export const CRACKS = 32;
const MENDED_AFTER = MINUTES_PER_GAME_DAY;
/** A crack is drawn this far (m) before its pane. */
const PROUD = 0.04;
/** Two cracks no farther apart than this (m) are one. */
const SAME_CRACK = 0.35;

/**
 * The cracked window panes of the houses and shops, whatever cracked them: a golf ball (every machine flies the same one), or a blow or a shot, which the host tells the others of (`EVENT_KIND.paneHit`: its
 * height in centimetres, then its spot). The oldest is mended for a new one if there is no room.
 */
export class CrackedPanes {
  /** Where each crack is (x, y, z), the way (rad) its pane looks out, and the crowd second it was made at (-Infinity: none). */
  readonly crackAt = new Float64Array(3 * CRACKS);
  readonly crackYaw = new Float64Array(CRACKS);
  readonly crackedAt = new Float64Array(CRACKS).fill(-Infinity);
  /** How many panes are cracked now. */
  cracked = 0;
  /** Where the glass is, and the bays and wings a ray meets before the houses' boxes. */
  readonly glazing: Glazing;
  private readonly places: readonly Place[];
  /** The crowd second of the last hit heard of. */
  private heardTo = -Infinity;

  constructor(places: readonly Place[]) {
    this.places = places;
    this.glazing = new Glazing(places);
  }

  /** A pane that looks out along `yaw` cracks at (x, y, z) at crowd second `seconds`; false where it is cracked already. */
  crack(x: number, y: number, z: number, yaw: number, seconds: number): boolean {
    let slot = 0;
    for (let at = 0; at < CRACKS; at++) {
      if (this.crackedAt[at] !== -Infinity && hypot3(this.crackAt[3 * at]! - x, this.crackAt[3 * at + 1]! - y, this.crackAt[3 * at + 2]! - z) < SAME_CRACK) return false;
      if (this.crackedAt[at]! < this.crackedAt[slot]!) slot = at;
    }
    this.crackAt[3 * slot] = x + PROUD * detSin(yaw);
    this.crackAt[3 * slot + 1] = y;
    this.crackAt[3 * slot + 2] = z + PROUD * detCos(yaw);
    this.crackYaw[slot] = yaw;
    this.crackedAt[slot] = seconds;
    return true;
  }

  /** Whether building `place` has a pane at the point (x, y, z) of its walls. */
  isPane(place: number, x: number, y: number, z: number): boolean {
    return this.glazing.paneAt(place, x, y, z);
  }

  /** The pane of building `place` at the point (x, y, z) of its walls cracks at crowd second `seconds`; false where there is none, or it is cracked there already. */
  crackAtWall(place: number, x: number, y: number, z: number, seconds: number): boolean {
    const { glazing } = this;
    if (!glazing.paneAt(place, x, y, z)) return false;
    const { outX, outZ, before } = glazing;
    return this.crack(x - before * outX, y, z - before * outZ, detAtan2(outX, outZ), seconds);
  }

  /** The host's word of panes that were struck: each cracks where it was hit. */
  hear(log: ArrayLike<number>): void {
    let last = this.heardTo;
    for (let at = 0; at + 3 * EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) {
      const seconds = log[at + 2]!;
      if (log[at] !== EVENT_KIND.paneHit || seconds <= this.heardTo) continue;
      last = Math.max(last, seconds);
      if (log[at + EVENT_TRIPLE] !== EVENT_KIND.spotX || log[at + 2 * EVENT_TRIPLE] !== EVENT_KIND.spotZ) continue;
      this.crackNear(metresOf(log[at + EVENT_TRIPLE + 1]!), log[at + 1]! / CENTIMETRES_PER_METRE, metresOf(log[at + 2 * EVENT_TRIPLE + 1]!), seconds);
    }
    this.heardTo = last;
  }

  /** The pane at (x, y, z), of whichever building has one there, cracks. */
  private crackNear(x: number, y: number, z: number, seconds: number): void {
    for (let place = 0; place < this.places.length; place++) {
      const entry = this.places[place]!;
      const reach = entry.depth + entry.width;
      if (entry.doorNode < 0 || entry.host !== undefined || Math.abs(entry.x - x) > reach || Math.abs(entry.z - z) > reach) continue;
      if (!this.isPane(place, x, y, z)) continue;
      this.crackAtWall(place, x, y, z, seconds);
      return;
    }
  }

  /** Mends what has been cracked long enough, or not yet: the clock was set back. */
  tend(seconds: number): void {
    this.cracked = 0;
    for (let at = 0; at < CRACKS; at++) {
      if (seconds - this.crackedAt[at]! > MENDED_AFTER || seconds < this.crackedAt[at]!) this.crackedAt[at] = -Infinity;
      else this.cracked++;
    }
  }
}
