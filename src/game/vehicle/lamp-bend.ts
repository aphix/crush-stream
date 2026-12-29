import * as THREE from "three";
import type { BodyStyle } from "./car-variants.ts";
import { pointAt, SLIVER } from "./cover-tie.ts";
import { builtSeat, facesUnder, type HeldLamp, skinMoved, unreadSkin } from "./lamp-hold.ts";
import { drawnLamp } from "./part-variants.ts";

/** Numbers a lamp's vertex is held by in its face's frame: its shares of the face's two sides, how far (m) it stands from that point of the face along each axis, its normal. */
const HELD = 8;
/** Numbers of a face's frame as one bend finds it: its first corner, its two sides from there, then its unit axes (along the first side, across it, out). */
const FRAME = 18;

/** A drawn lamp's vertices, each held to the face of skin it was nearest as built, at the point of that face nearest it. Shared by every car of the style. */
interface LampShape {
  /** The lamp as built, in its seat's frame. */
  built: THREE.BufferGeometry;
  /** The first floats of each such face's three skin vertices, each face once. */
  faces: Int32Array;
  /** Per vertex, its face's place among `faces`. */
  on: Int32Array;
  /** `HELD` numbers a vertex. */
  held: Float32Array;
  /** The first float of every skin vertex of those faces, each once, and where they stand as built (x, y, z each). */
  reads: Int32Array;
  readsBuilt: Float32Array;
}

const SHAPES = new WeakMap<BodyStyle, Map<string, LampShape>>();
/** The frames of one lamp's faces. Grown to the lamp on the most. */
const WORK = { frames: new Float64Array(0) };
const _toSeat = new THREE.Matrix4();

/** Into `WORK`: the frames of `faces` where `skin` has them, seen through the pose elements `e`. */
function readFrames(faces: Int32Array, skin: ArrayLike<number>, e: readonly number[]): void {
  const { frames } = WORK;
  for (let i = 0, f = 0; i < faces.length; i += 3, f += FRAME) {
    const a = faces[i]!;
    const b = faces[i + 1]!;
    const c = faces[i + 2]!;
    const x = skin[a]!;
    const y = skin[a + 1]!;
    const z = skin[a + 2]!;
    const bx = skin[b]! - x;
    const by = skin[b + 1]! - y;
    const bz = skin[b + 2]! - z;
    const cx = skin[c]! - x;
    const cy = skin[c + 1]! - y;
    const cz = skin[c + 2]! - z;
    const ux = e[0]! * bx + e[4]! * by + e[8]! * bz;
    const uy = e[1]! * bx + e[5]! * by + e[9]! * bz;
    const uz = e[2]! * bx + e[6]! * by + e[10]! * bz;
    const vx = e[0]! * cx + e[4]! * cy + e[8]! * cz;
    const vy = e[1]! * cx + e[5]! * cy + e[9]! * cz;
    const vz = e[2]! * cx + e[6]! * cy + e[10]! * cz;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    // A face crushed to a line has no way out: what lay on it lies in it.
    const overLong = 1 / Math.max(1e-9, Math.sqrt(ux * ux + uy * uy + uz * uz));
    const overArea = 1 / Math.max(1e-9, Math.sqrt(nx * nx + ny * ny + nz * nz));
    frames[f] = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!;
    frames[f + 1] = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!;
    frames[f + 2] = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!;
    frames[f + 3] = ux;
    frames[f + 4] = uy;
    frames[f + 5] = uz;
    frames[f + 6] = vx;
    frames[f + 7] = vy;
    frames[f + 8] = vz;
    frames[f + 9] = ux * overLong;
    frames[f + 10] = uy * overLong;
    frames[f + 11] = uz * overLong;
    frames[f + 12] = (ny * uz - nz * uy) * overArea * overLong;
    frames[f + 13] = (nz * ux - nx * uz) * overArea * overLong;
    frames[f + 14] = (nx * uy - ny * ux) * overArea * overLong;
    frames[f + 15] = nx * overArea;
    frames[f + 16] = ny * overArea;
    frames[f + 17] = nz * overArea;
  }
}

/** The shape of `style`'s `kind` lamp on `side` on `skin` (the body's, or its lid's for a share), which stands as built. */
function lampShapeOf(style: BodyStyle, kind: HeldLamp, side: number, skin: THREE.BufferGeometry): LampShape {
  const key = `${kind}${side}`;
  const known = SHAPES.get(style)?.get(key);
  if (known) return known;
  const built = drawnLamp(style, kind, side).geometry;
  const [position, normal] = [built.getAttribute("position"), built.getAttribute("normal")];
  const { origin, turn } = builtSeat(style, kind, side);
  const seat = new THREE.Matrix4().compose(origin, turn, new THREE.Vector3(1, 1, 1));
  const points = Array.from({ length: position.count }, (_, v) => new THREE.Vector3().fromBufferAttribute(position, v).applyMatrix4(seat));
  const ways = points.map((_, v) => new THREE.Vector3().fromBufferAttribute(normal, v).transformDirection(seat));
  const places = skin.getAttribute("position").array;
  const under = facesUnder(skin, points, ways.reduce((sum, way) => sum.add(way), new THREE.Vector3()).normalize());
  const tris: { corners: number[]; tri: THREE.Triangle }[] = [];
  for (let f = 0; f < under.length; f += 3) {
    const corners = under.slice(f, f + 3).map((v) => v * 3);
    const tri = new THREE.Triangle(pointAt(places, corners[0]!), pointAt(places, corners[1]!), pointAt(places, corners[2]!));
    if (tri.getArea() > SLIVER) tris.push({ corners, tri });
  }
  const used = new Map<number, number>();
  const on = new Int32Array(points.length);
  const near = points.map((p, v) => {
    const [at, q] = [new THREE.Vector3(), new THREE.Vector3()];
    let best = 0;
    let bestD = Infinity;
    // The first of equals, so vertices at one point stay together.
    for (const [k, { tri }] of tris.entries()) {
      const d = tri.closestPointToPoint(p, q).distanceToSquared(p);
      if (d >= bestD) continue;
      bestD = d;
      best = k;
      at.copy(q);
    }
    if (!used.has(best)) used.set(best, used.size);
    on[v] = used.get(best)!;
    return { shares: tris[best]!.tri.getBarycoord(at, new THREE.Vector3())!, off: p.sub(at) };
  });
  const faces = Int32Array.from([...used.keys()].flatMap((k) => tris[k]!.corners));
  if (WORK.frames.length < used.size * FRAME) WORK.frames = new Float64Array(used.size * FRAME);
  readFrames(faces, places, _toSeat.identity().elements);
  const held = Float32Array.from(near.flatMap(({ shares, off }, v) => {
    const axes = [9, 12, 15].map((k) => pointAt(WORK.frames, on[v]! * FRAME + k));
    return [shares.y, shares.z, ...axes.map((axis) => axis.dot(off)), ...axes.map((axis) => axis.dot(ways[v]!))];
  }));
  const reads = Int32Array.from(new Set(faces));
  const shape: LampShape = { built, faces, on, held, reads, readsBuilt: Float32Array.from([...reads].flatMap((v) => [places[v]!, places[v + 1]!, places[v + 2]!])) };
  if (!SHAPES.has(style)) SHAPES.set(style, new Map());
  SHAPES.get(style)!.set(key, shape);
  return shape;
}

/** `built` with places and normals of its own, all else shared. */
function bendable(built: THREE.BufferGeometry): THREE.BufferGeometry {
  const bent = new THREE.BufferGeometry().setIndex(built.getIndex());
  for (const name of Object.keys(built.attributes)) bent.setAttribute(name, name === "position" || name === "normal" ? built.getAttribute(name).clone() : built.getAttribute(name));
  bent.userData = built.userData;
  return bent;
}

/** Lays every vertex of `bent` on `skin` as that is now, in the frame of the lamp's seat (`seat`: its pose in the skin's). Allocates nothing. */
function layOnSkin({ faces, on, held }: LampShape, skin: ArrayLike<number>, seat: THREE.Matrix4, bent: THREE.BufferGeometry): void {
  readFrames(faces, skin, _toSeat.copy(seat).invert().elements);
  const { frames } = WORK;
  const position = bent.getAttribute("position") as THREE.BufferAttribute;
  const normal = bent.getAttribute("normal") as THREE.BufferAttribute;
  const at = position.array as Float32Array;
  const ways = normal.array as Float32Array;
  for (let v = 0, h = 0, r = 0; v < on.length; v++, h += HELD, r += 3) {
    const f = on[v]! * FRAME;
    const s = held[h]!;
    const t = held[h + 1]!;
    const x = held[h + 2]!;
    const y = held[h + 3]!;
    const z = held[h + 4]!;
    const nx = held[h + 5]!;
    const ny = held[h + 6]!;
    const nz = held[h + 7]!;
    for (let k = 0; k < 3; k++) {
      const along = frames[f + 9 + k]!;
      const across = frames[f + 12 + k]!;
      const out = frames[f + 15 + k]!;
      at[r + k] = frames[f + k]! + frames[f + 3 + k]! * s + frames[f + 6 + k]! * t + along * x + across * y + out * z;
      ways[r + k] = along * nx + across * ny + out * nz;
    }
  }
  position.needsUpdate = true;
  normal.needsUpdate = true;
}

/** One car's lamp as the dent under it bends it. A rigid lens cannot lie on folded skin: at its corners it stood cm off it. */
export interface BentLamp {
  /** The lamp's unit where the drawn skin has carried it, in its seat's frame; null while that skin stands as built, and the lamp is its variant. */
  readonly bent: THREE.BufferGeometry | null;
  /** Lays the lamp on `skin` as that is drawn now, its seat at `seat` there: only where one of the two moved since the last call. */
  follow(skin: ArrayLike<number>, seat: THREE.Matrix4): void;
}

class LampBend {
  bent: THREE.BufferGeometry | null = null;
  private readonly shape: LampShape;
  /** The skin and the seat it was last laid by. */
  private readonly laidOn: Float32Array;
  private readonly laidAt = new THREE.Matrix4();

  constructor(style: BodyStyle, kind: HeldLamp, side: number, skin: THREE.BufferGeometry) {
    this.shape = lampShapeOf(style, kind, side, skin);
    this.laidOn = unreadSkin(this.shape);
  }

  follow(skin: ArrayLike<number>, seat: THREE.Matrix4): void {
    const moved = skinMoved(this.shape, skin, this.laidOn);
    if (!moved && this.laidAt.equals(seat)) return;
    this.laidAt.copy(seat);
    if (this.bent === null) {
      if (this.standsAsBuilt()) return;
      this.bent = bendable(this.shape.built);
    } else if (this.standsAsBuilt()) {
      this.bent = null;
      return;
    }
    layOnSkin(this.shape, skin, seat, this.bent);
  }

  private standsAsBuilt(): boolean {
    const { readsBuilt } = this.shape;
    for (let i = 0; i < readsBuilt.length; i++) if (readsBuilt[i] !== this.laidOn[i]) return false;
    return true;
  }
}

/** The bend of one car's `kind` lamp of `style` on `side`, on `skin` (the body's, or its lid's for a share), which stands as built. */
export const lampBendOn = (style: BodyStyle, kind: HeldLamp, side: number, skin: THREE.BufferGeometry): BentLamp => new LampBend(style, kind, side, skin);
