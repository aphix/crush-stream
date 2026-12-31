/** What the rooms know of their light (`interiors/room-lights.ts`). `at`: a point in the world (x, y, z). */
export type RoomLit = {
  /** The built room `at` is in; `NO_ROOM` outdoors. */
  roomAt(at: Float32Array): number;
  /** The light of `room`'s lamps (r, g, b) and its daylight round `at`, into `out` from `to`: what stays while nobody moves. */
  bakedAt(room: number, at: Float32Array, out: Float32Array, to: number): void;
  /** What of that (`baked` from `from`) reaches `at` now, with the hour, the power and the TV that is on there, into `out`. */
  litNow(room: number, baked: Float32Array, from: number, at: Float32Array, out: Float32Array): void;
};

export const NO_ROOM = -1;
/** The brightest a person is lit indoors, and the share (0 to 1) of the light that comes from above and from the eye's side: what gives a body its form. */
export const ROOM_LOOK = { most: 3, above: 0.3, facing: 0.35 } as const;
/** A light and a share of it in one number a float holds whole, and no half beside it (nothing is added to it on the way, and it is passed on `flat`): 7 bits each for the roots of r, g and b, 3 for the share. 0 is out of doors. */
export const PACK = { light: 7, share: 3 } as const;
const LIGHT_LEVELS = 2 ** PACK.light - 1;
const SHARE_LEVELS = 2 ** PACK.share - 1;
/** Whoever has gone this far (m) is lit anew; she steps from the street's light into a room's in this long (s), and follows a change of light at this rate (1/s). */
const BAKED_ANEW = 0.3;
const DOORWAY_SECONDS = 0.35;
const FOLLOWS = 9;
const BAKED = 4;

/** The chest of whoever is asked after (x, y, z), set by the asker. */
export const CHEST = new Float32Array(3);
export const CHEST_HEIGHT = 1.15;
const NOW = new Float32Array(3);

function rootOf(light: number): number {
  return Math.round(Math.sqrt(Math.max(0, Math.min(1, light / ROOM_LOOK.most))) * LIGHT_LEVELS);
}

/** GLSL (fragment): `outdoors`, what the scene's lights make of a person, or the light of the room she is in (`packed`) on her colour. The rooms' walls are lit the same way, by their own sums alone. */
export const ROOM_LIT_GLSL = /* glsl */ `
vec3 roomLit(vec3 outdoors, vec3 colour, vec3 n, vec3 toEye, float packed) {
  int bits = int(packed);
  if (bits == 0) return outdoors;
  vec3 root = vec3(float((bits >> ${PACK.share}) & ${LIGHT_LEVELS}), float((bits >> ${PACK.share + PACK.light}) & ${LIGHT_LEVELS}), float((bits >> ${PACK.share + 2 * PACK.light}) & ${LIGHT_LEVELS})) / ${LIGHT_LEVELS.toFixed(1)};
  float above = dot(n, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  float form = (1.0 + ${ROOM_LOOK.above.toFixed(2)} * above) * (1.0 - ${ROOM_LOOK.facing.toFixed(2)} + ${ROOM_LOOK.facing.toFixed(2)} * max(0.0, dot(n, toEye)));
  return mix(outdoors, colour * root * root * ${ROOM_LOOK.most.toFixed(1)} * form, float(bits & ${SHARE_LEVELS}) / ${SHARE_LEVELS.toFixed(1)});
}`;

/** By whom an art draws, the light of the room each is in. */
export class RoomPeople {
  /** The rooms of the city as drawn, null in it while there are none: one holder every art shares, since the arts are made first. */
  readonly rooms: { value: RoomLit | null };
  private readonly room: Int32Array;
  private readonly seen: Int32Array;
  private readonly spot: Float32Array;
  private readonly baked: Float32Array;
  private readonly lit: Float32Array;
  private readonly share: Float32Array;
  private frame = 0;
  private stepped = 1;
  private follows = 1;

  constructor(capacity: number, rooms: { value: RoomLit | null } = { value: null }) {
    this.rooms = rooms;
    this.room = new Int32Array(capacity).fill(NO_ROOM);
    this.seen = new Int32Array(capacity).fill(-1);
    this.spot = new Float32Array(3 * capacity);
    this.baked = new Float32Array(BAKED * capacity);
    this.lit = new Float32Array(3 * capacity);
    this.share = new Float32Array(capacity);
  }

  /** Once a frame, `seconds` after the last, before anybody is asked after. */
  begin(seconds: number): void {
    this.frame = (this.frame + 1) | 0;
    this.stepped = seconds / DOORWAY_SECONDS;
    this.follows = 1 - Math.exp(-seconds * FOLLOWS);
  }

  /** What `who`, her chest at `CHEST`, is lit by this frame, as `ROOM_LIT_GLSL` reads it. */
  lightOf(who: number): number {
    const rooms = this.rooms.value;
    if (rooms === null) return 0;
    const room = rooms.roomAt(CHEST);
    const isNew = this.seen[who] !== this.frame - 1;
    this.seen[who] = this.frame;
    if (isNew) this.share[who] = room === NO_ROOM ? 0 : 1;
    if (room !== NO_ROOM) this.lightIn(rooms, room, who, isNew || this.share[who] === 0);
    if (!isNew) this.share[who] = Math.max(0, Math.min(1, this.share[who]! + (room === NO_ROOM ? -this.stepped : this.stepped)));
    const share = Math.round(this.share[who]! * SHARE_LEVELS);
    const at = 3 * who;
    return share === 0 ? 0 : share | (rootOf(this.lit[at]!) << PACK.share) | (rootOf(this.lit[at + 1]!) << (PACK.share + PACK.light)) | (rootOf(this.lit[at + 2]!) << (PACK.share + 2 * PACK.light));
  }

  private lightIn(rooms: RoomLit, room: number, who: number, atOnce: boolean): void {
    const at = 3 * who;
    if (room !== this.room[who] || Math.abs(CHEST[0]! - this.spot[at]!) + Math.abs(CHEST[1]! - this.spot[at + 1]!) + Math.abs(CHEST[2]! - this.spot[at + 2]!) > BAKED_ANEW) {
      this.room[who] = room;
      this.spot.set(CHEST, at);
      rooms.bakedAt(room, CHEST, this.baked, BAKED * who);
    }
    rooms.litNow(room, this.baked, BAKED * who, CHEST, NOW);
    for (let part = 0; part < 3; part++) this.lit[at + part] = atOnce ? NOW[part]! : this.lit[at + part]! + (NOW[part]! - this.lit[at + part]!) * this.follows;
  }
}
