import { FACADE_GLOW } from "../facades.ts";
import { NO_ROOM } from "../room-people.ts";
import { TV_LAMPS, tvLightAt } from "../screens/tv-light.ts";
import { CLOSED_GLOW, DAY_SKY_GAIN, LAMP_ROOM_DAY, NIGHT_SKY_CUT } from "./interior-constants.ts";
import { bakeCorner, type RoomLight } from "./interior-light.ts";

type LitRoom = { readonly place: { readonly x: number; readonly z: number; readonly yaw: number }; readonly light: RoomLight; readonly halfDepth: number; readonly halfWidth: number; readonly shellBuilt: boolean; readonly unlit: boolean };

/** The ways (x, y, z) a chest is lit from, and how much each counts: a head and shoulders take most from above. */
const WAYS = [0, 1, 0, 0.4, 1, 0, 0, 0.15, -1, 0, 0, 0.15, 0, 0, 1, 0.15, 0, 0, -1, 0.15] as const;
/** Whoever stands on a floor is this far (m) or less out of its room's height. */
const HEIGHT_SLACK = 0.3;
/** Numbers a building has in `stands`. */
const STAND = 8;
const CORNER = new Float32Array(4);
const TV = new Float32Array(4);

/** The light of the rooms of an `InteriorSet` on whoever is in them: the sums their walls are baked by (`bakeCorner`) and shown with (its solid material), at one point. */
export class RoomLights {
  private readonly rooms: readonly LitRoom[];
  /** Each building's middle (x, z), the cosine and sine of its turn, its half sides and the lowest and highest a chest in it is: numbers of their own, since one read off an object may be a new box every time. */
  private readonly stands: Float64Array;
  /** Those built this frame. */
  private readonly built: Int32Array;
  private count = 0;

  constructor(rooms: readonly LitRoom[]) {
    this.rooms = rooms;
    this.stands = Float64Array.from(rooms.flatMap(({ place: { x, z, yaw }, light, halfDepth, halfWidth }) => [x, z, Math.cos(yaw), Math.sin(yaw), halfDepth, halfWidth, light.levels[0]! - HEIGHT_SLACK, light.levels[2 * light.levelCount - 1]! + HEIGHT_SLACK]));
    this.built = new Int32Array(rooms.length);
  }

  /** Once a frame, with what is built by then. */
  refresh(): void {
    this.count = 0;
    for (let room = 0; room < this.rooms.length; room++) if (this.rooms[room]!.shellBuilt) this.built[this.count++] = room;
  }

  roomAt(at: Float32Array): number {
    for (let k = 0; k < this.count; k++) {
      const room = this.built[k]!;
      const stand = STAND * room;
      const dx = at[0]! - this.stands[stand]!;
      const dz = at[2]! - this.stands[stand + 1]!;
      const cos = this.stands[stand + 2]!;
      const sin = this.stands[stand + 3]!;
      if (Math.abs(dx * cos - dz * sin) > this.stands[stand + 4]! || Math.abs(dx * sin + dz * cos) > this.stands[stand + 5]!) continue;
      if (at[1]! > this.stands[stand + 6]! && at[1]! < this.stands[stand + 7]!) return room;
    }
    return NO_ROOM;
  }

  bakedAt(room: number, at: Float32Array, out: Float32Array, to: number): void {
    const { light } = this.rooms[room]!;
    const stand = STAND * room;
    const dx = at[0]! - this.stands[stand]!;
    const dz = at[2]! - this.stands[stand + 1]!;
    const cos = this.stands[stand + 2]!;
    const sin = this.stands[stand + 3]!;
    const x = dx * cos - dz * sin;
    const z = dx * sin + dz * cos;
    for (let part = 0; part < 4; part++) out[to + part] = 0;
    for (let way = 0; way < WAYS.length; way += 4) {
      const share = WAYS[way + 3]!;
      bakeCorner(light, x, at[1]!, z, WAYS[way]!, WAYS[way + 1]!, WAYS[way + 2]!, false, CORNER, 0);
      for (let part = 0; part < 4; part++) out[to + part] = out[to + part]! + share * CORNER[part]!;
    }
  }

  litNow(room: number, baked: Float32Array, from: number, at: Float32Array, out: Float32Array): void {
    const night = FACADE_GLOW.value;
    tvLightAt(at, TV);
    const lamps = (LAMP_ROOM_DAY + (1 - LAMP_ROOM_DAY) * night) * (this.rooms[room]!.unlit ? CLOSED_GLOW : 1) * (1 + (TV_LAMPS - 1) * TV[3]! * night);
    const sky = baked[from + 3]! * DAY_SKY_GAIN * (1 - NIGHT_SKY_CUT * night);
    for (let part = 0; part < 3; part++) out[part] = baked[from + part]! * lamps + sky + TV[part]!;
  }
}
