import { CENTIMETRES_PER_METRE, EVENT_KIND, EVENT_TRIPLE, MINUTES_PER_GAME_DAY } from "../ai/civilians/civilian-constants.ts";
import { metresOf } from "../ai/civilians/civilian-events.ts";
import { detAtan2, detCos, detSin, hypot3 } from "../kernel/physics-core.js";
import { FACADE_FACE, type RoomWindow, roomPlaceOf, roomWindows } from "../world/openworld/facade-windows.ts";
import type { Place } from "../world/openworld/walk-graph.ts";

/** Cracked panes to be seen at once, and how long (s) before a glazier has been: a game day. */
export const CRACKS = 16;
const MENDED_AFTER = MINUTES_PER_GAME_DAY;
/** A crack is drawn this far (m) before its pane. */
const PROUD = 0.04;
/** Two cracks no farther apart than this (m) are one. */
const SAME_CRACK = 0.35;
/** What meets a wall this near (m) to a window's edge meets its pane, and this near (m) to a wall's plane is at that wall. */
const PANE_EDGE = 0.05;
const AT_WALL = 0.3;

/** Where a pane is hit: the point on it, and the way (rad) it looks out. */
type PaneSpot = { x: number; y: number; z: number; yaw: number };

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
  private readonly places: readonly Place[];
  /** The windows of each place something has met a wall of. */
  private readonly windowsOf = new Map<number, readonly RoomWindow[]>();
  private readonly spot: PaneSpot = { x: 0, y: 0, z: 0, yaw: 0 };
  /** The crowd second of the last hit heard of. */
  private heardTo = -Infinity;

  constructor(places: readonly Place[]) {
    this.places = places;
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

  /** The pane of building `place` at the point (x, y, z) of its wall; null for a wall, or a window with no room behind it. */
  paneAt(place: number, x: number, y: number, z: number): PaneSpot | null {
    const { x: placeX, z: placeZ, yaw, depth, width } = this.places[place]!;
    const cos = detCos(yaw);
    const sin = detSin(yaw);
    const dx = x - placeX;
    const dz = z - placeZ;
    const deep = dx * cos - dz * sin;
    const across = dx * sin + dz * cos;
    const byFront = Math.abs(Math.abs(deep) - depth / 2);
    const bySide = Math.abs(Math.abs(across) - width / 2);
    if (Math.min(byFront, bySide) > AT_WALL) return null;
    const isFront = byFront < bySide;
    const face = isFront ? (deep > 0 ? FACADE_FACE.street : FACADE_FACE.back) : across > 0 ? FACADE_FACE.plusAcross : FACADE_FACE.minusAcross;
    // A side's windows are measured from the street wall in.
    const along = isFront ? across : depth / 2 - deep;
    const windows = this.windows(place);
    for (let at = 0; at < windows.length; at++) {
      const window = windows[at]!;
      if (window.face !== face || along < window.along0 - PANE_EDGE || along > window.along1 + PANE_EDGE || y < window.y0 - PANE_EDGE || y > window.y1 + PANE_EDGE) continue;
      const outDeep = isFront ? Math.sign(deep) : 0;
      const outAcross = isFront ? 0 : Math.sign(across);
      this.spot.x = x;
      this.spot.y = y;
      this.spot.z = z;
      this.spot.yaw = detAtan2(outDeep * cos + outAcross * sin, outAcross * cos - outDeep * sin);
      return this.spot;
    }
    return null;
  }

  private windows(place: number): readonly RoomWindow[] {
    const known = this.windowsOf.get(place);
    if (known !== undefined) return known;
    const entry = this.places[place]!;
    const room = entry.doorNode < 0 || entry.host !== undefined ? null : roomPlaceOf(entry);
    const found = room === null ? [] : roomWindows(room);
    this.windowsOf.set(place, found);
    return found;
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
      const pane = this.paneAt(place, x, y, z);
      if (pane === null) continue;
      this.crack(x, y, z, pane.yaw, seconds);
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
