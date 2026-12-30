import * as THREE from "three";
import { coverIndex } from "./bumper-lamps.ts";
import { insideTone, makeGlassMaterial, makeInsideMaterial, makePaintMaterial, PRIVACY_SHADE } from "./car-materials.ts";
import { CAR_INSIDES, GLASS_ATTRIBUTE } from "./constants.ts";
import type { DeformableCar } from "./car.ts";
import { type FlatBacking, PartSeat } from "./part-geometry.ts";
import { CARRIED_SNOW_ATTRIBUTE, carrySnow } from "./standing-snow.ts";

/** A car's parts in the paint lane: its two doors, its hood and its boot lid. */
const CLOSERS = 4;
/** A paint part's room in its lane at first (vertices, indices); a lane grows when a field outgrows it. */
const PART_VERTICES = 384;
const PART_INDICES = 1536;
/** A pane's room (vertices, indices). */
const PANE_VERTICES = 64;
const PANE_INDICES = 256;
/** An inside's room (vertices, indices): a third of the most any style's three take together (the sedan's 1,440 vertices, 1,170 triangles), so a whole field's fit and the lane never grows in a race. */
const INSIDE_VERTICES = 512;
const INSIDE_INDICES = 1200;
/** The seed triangle's vertices and indices, at the front of every lane: always in the draw range, so the program links at boot. */
const SEED = 3;
/** A part's bone while nothing draws it: every vertex of the part collapses onto one point, so its triangles draw nothing. Shared by all such bones: not to be written. */
const GONE = new THREE.Matrix4().makeScale(0, 0, 0);
/** What a part's shape is copied as: the rest of the lane's attributes are its own. */
const SHAPE = ["position", "normal"] as const;

/** One car part in a lane: where its vertices start, the bone that places it, the position version and colour last copied. */
interface Cover {
  readonly source: THREE.BufferGeometry;
  /** The source's positions, whose version tells a dent. */
  readonly position: THREE.BufferAttribute;
  /** The source's vertices held here (its first), and its indices drawn. */
  readonly vertices: number;
  readonly index: THREE.TypedArray;
  readonly bone: THREE.Bone;
  /** The bone's world matrix, as last set: read here, a part that stays costs no look at its bone. */
  place: THREE.Matrix4;
  readonly vertexStart: number;
  version: number;
  readonly color: THREE.Color;
  /** How much snow stands on it. */
  snow: number;
  /** The `sync` that last drew it. */
  seen: number;
  /** Whether its indices stand in the index buffer's drawn run (`pack`). */
  packed: boolean;
}

/** The shape of an open sheet (`CarParts.openInside`), its car's own: a hanging grille is drawn from one all cars share, so its seat's own mesh stands for it. */
export const insideShape = (sheet: THREE.Mesh | PartSeat): THREE.BufferGeometry => (sheet instanceof PartSeat ? sheet.body().geometry : sheet.geometry);

/** Stand `cover` at `matrix`, the very object: nothing is copied. */
function placeAt(cover: Cover, matrix: THREE.Matrix4): void {
  cover.place = matrix;
  cover.bone.matrixWorld = matrix;
}

/** What of `source` the insides draw: a bumper's cover, its lamps left out, or a grille's backing alone. */
function insideOf(source: THREE.BufferGeometry): Pick<Cover, "vertices" | "index"> {
  const backing = source.userData.backing as FlatBacking | undefined;
  if (backing) return { vertices: backing.vertices, index: source.index!.array.subarray(0, backing.indices) };
  return { vertices: source.attributes.position!.count, index: coverIndex(source) };
}

/**
 * Every cut part that wears one material, merged in one rigidly skinned mesh: one draw on any browser (Firefox has no multi-draw).
 * A part's vertices are copied in once, in its own frame, and again when its shape changes. Its bone's world matrix IS the part's
 * own (`GONE` while no car draws it there), so a part that moves costs no copy; nothing here may write through a bone.
 */
class CoverLane {
  readonly mesh: THREE.SkinnedMesh;
  private covers: Cover[] = [];
  private readonly bySource = new Map<THREE.BufferGeometry, Cover>();
  /** The covers in the order the last frame drew them, and how many this frame has drawn: a field that stays the same is drawn in the same order, so its parts need no lookup. */
  private readonly order: Cover[] = [];
  private drawn = 0;
  /** This frame drew a part that the last one did not at that turn. */
  private changed = false;
  private bones: THREE.Bone[] = [];
  private maxVertices: number;
  private maxIndices: number;
  private vertexCount = SEED;
  private indexCount = SEED;
  private frame = 0;
  /** The index buffer's drawn run no longer matches the covers seen this frame (`end` lays it out again). */
  private stale = true;
  /** The lane draws its parts' other side (`insideOf`): each triangle and normal turned over. */
  private readonly inside: boolean;

  constructor(material: THREE.MeshStandardMaterial, parts: number, vertices: number, indices: number, inside = false) {
    material.color.setRGB(1, 1, 1);
    material.vertexColors = true;
    this.inside = inside;
    this.maxVertices = SEED + parts * vertices;
    this.maxIndices = SEED + parts * indices;
    this.mesh = new THREE.SkinnedMesh(this.makeGeometry(), material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.bind(parts + 1);
  }

  begin(): void {
    this.frame++;
    this.drawn = 0;
    this.changed = false;
  }

  /** Draw `part` this frame where it stands, in its material's colour (a privacy pane's darkened, a frit's black: its `GLASS_ATTRIBUTE`), under `snow` of its car's. */
  add(part: THREE.Mesh, snow: number): void {
    this.put(part, part.geometry, (part.material as THREE.MeshStandardMaterial).color, snow);
  }

  /** Draw `source` this frame where `part` stands, in `color`, under `snow`. */
  put(part: THREE.Object3D, source: THREE.BufferGeometry, color: THREE.Color, snow: number): void {
    const turn = this.drawn++;
    let cover = this.order[turn];
    if (cover === undefined || cover.source !== source) {
      cover = this.bySource.get(source) ?? this.register(source);
      this.order[turn] = cover;
      this.changed = true;
    }
    const { version } = cover.position;
    if (cover.version !== version) {
      this.copyShape(cover);
      cover.version = version;
    }
    if (!cover.color.equals(color)) this.paint(cover, color);
    if (cover.snow !== snow) this.cap(cover, snow);
    cover.seen = this.frame;
    if (cover.place !== part.matrixWorld) placeAt(cover, part.matrixWorld);
  }

  /** Collapse what this frame did not draw; the lane draws nothing while it covers nothing, unless `keep` (the warm draws it: every bone collapsed, nothing lands). The draw runs over the covers drawn this frame only. */
  end(keep: boolean): void {
    this.mesh.visible = keep || this.drawn > 0;
    // The very parts of the last frame: none to collapse, and the drawn run is theirs.
    if (!this.changed && !this.stale && this.drawn === this.order.length) return;
    this.order.length = this.drawn;
    let stale = this.stale;
    for (let i = 0; i < this.covers.length; i++) {
      const cover = this.covers[i]!;
      const seen = cover.seen === this.frame;
      if (!seen) placeAt(cover, GONE);
      if (seen !== cover.packed) stale = true;
    }
    if (stale) this.pack();
  }

  /** The index buffer's run after the seed holds the indices of the covers seen this frame and no others: a cover a car left (its bone collapsed) is no longer sent through the skinned vertex shader. */
  private pack(): void {
    const index = this.mesh.geometry.index!;
    const out = index.array as Uint32Array;
    let at = SEED;
    for (let i = 0; i < this.covers.length; i++) {
      const cover = this.covers[i]!;
      cover.packed = cover.seen === this.frame;
      if (!cover.packed) continue;
      const from = cover.index;
      // Turned over, a triangle's last two corners change places.
      const swap = this.inside ? 1 : 0;
      for (let k = 0; k < from.length; k += 3) {
        out[at + k] = from[k]! + cover.vertexStart;
        out[at + k + 1 + swap] = from[k + 1]! + cover.vertexStart;
        out[at + k + 2 - swap] = from[k + 2]! + cover.vertexStart;
      }
      at += from.length;
    }
    index.addUpdateRange(0, at);
    index.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, at);
    this.stale = false;
  }

  private register(source: THREE.BufferGeometry): Cover {
    const { vertices, index } = this.inside ? insideOf(source) : { vertices: source.attributes.position!.count, index: source.index!.array };
    const indices = index.length;
    if (this.vertexCount + vertices > this.maxVertices || this.indexCount + indices > this.maxIndices || this.covers.length + 1 >= this.bones.length) this.makeRoom(vertices, indices);
    const position = source.attributes.position as THREE.BufferAttribute;
    const cover: Cover = { source, position, vertices, index, bone: this.bones[this.covers.length + 1]!, place: GONE, vertexStart: this.vertexCount, version: position.version, color: new THREE.Color(-1, -1, -1), snow: -1, seen: this.frame, packed: false };
    const g = this.mesh.geometry;
    const skinIndex = g.attributes.skinIndex as THREE.BufferAttribute;
    const skinWeight = g.attributes.skinWeight as THREE.BufferAttribute;
    const bone = this.covers.length + 1;
    for (let v = cover.vertexStart; v < cover.vertexStart + vertices; v++) {
      skinIndex.setX(v, bone);
      skinWeight.setX(v, 1);
    }
    skinIndex.addUpdateRange(cover.vertexStart * 4, vertices * 4);
    skinWeight.addUpdateRange(cover.vertexStart * 4, vertices * 4);
    skinIndex.needsUpdate = skinWeight.needsUpdate = true;
    this.vertexCount += vertices;
    this.indexCount += indices;
    this.stale = true;
    this.covers.push(cover);
    this.bySource.set(source, cover);
    this.copyShape(cover);
    return cover;
  }

  private copyShape(cover: Cover): void {
    const g = this.mesh.geometry;
    const at = cover.vertexStart * 3;
    const count = cover.vertices * 3;
    for (let s = 0; s < SHAPE.length; s++) {
      const name = SHAPE[s]!;
      const to = g.attributes[name] as THREE.BufferAttribute;
      const from = cover.source.attributes[name]!.array;
      const turn = this.inside && name === "normal" ? -1 : 1;
      if (turn === 1 && from.length === count) (to.array as Float32Array).set(from, at);
      else for (let k = 0; k < count; k++) to.array[at + k] = from[k]! * turn;
      to.addUpdateRange(at, count);
      to.needsUpdate = true;
    }
  }

  private paint(cover: Cover, color: THREE.Color): void {
    cover.color.copy(color);
    const to = this.mesh.geometry.attributes.color as THREE.BufferAttribute;
    const { vertices } = cover;
    const tone = cover.source.attributes[GLASS_ATTRIBUTE];
    for (let i = 0; i < vertices; i++) {
      const lit = tone ? 1 - Math.max(tone.getX(i), Math.min(tone.getY(i), 1) * (1 - PRIVACY_SHADE)) : 1;
      to.setXYZ(cover.vertexStart + i, color.r * lit, color.g * lit, color.b * lit);
    }
    to.addUpdateRange(cover.vertexStart * 3, vertices * 3);
    to.needsUpdate = true;
  }

  private cap(cover: Cover, snow: number): void {
    cover.snow = snow;
    const to = this.mesh.geometry.getAttribute(CARRIED_SNOW_ATTRIBUTE) as THREE.BufferAttribute;
    to.array.fill(snow, cover.vertexStart, cover.vertexStart + cover.vertices);
    to.addUpdateRange(cover.vertexStart, cover.vertices);
    to.needsUpdate = true;
  }

  /** Empties the lane, its buffers kept: cars that are gone take up no room of the next field's. */
  clear(): void {
    for (const cover of this.covers) placeAt(cover, GONE);
    this.forget();
  }

  private forget(): void {
    this.covers = [];
    this.order.length = 0;
    this.bySource.clear();
    this.vertexCount = SEED;
    this.indexCount = SEED;
    this.stale = true;
  }

  /** Room for one more part: lay out again only the parts this frame drew (gone cars and cars back to full detail leave), growing if they still do not fit. */
  private makeRoom(vertices: number, indices: number): void {
    const kept = this.covers.filter((c) => c.seen === this.frame);
    let needVertices = SEED + vertices;
    let needIndices = SEED + indices;
    for (const c of kept) {
      needVertices += c.vertices;
      needIndices += c.index.length;
    }
    while (this.maxVertices < needVertices) this.maxVertices *= 2;
    while (this.maxIndices < needIndices) this.maxIndices *= 2;
    const old = this.mesh.geometry;
    this.mesh.geometry = this.makeGeometry();
    old.dispose();
    if (kept.length + 2 > this.bones.length) this.bind(this.bones.length * 2);
    this.forget();
    for (const c of kept) {
      const moved = this.register(c.source);
      placeAt(moved, c.place);
      this.paint(moved, c.color);
      this.cap(moved, c.snow);
    }
  }

  private makeGeometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    for (const [name, size] of [["position", 3], ["normal", 3], ["color", 3], [CARRIED_SNOW_ATTRIBUTE, 1], ["skinWeight", 4]] as const) {
      g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(this.maxVertices * size), size));
    }
    g.setAttribute("skinIndex", new THREE.BufferAttribute(new Uint16Array(this.maxVertices * 4), 4));
    const index = new THREE.BufferAttribute(new Uint32Array(this.maxIndices), 1);
    index.array.set([0, 1, 2]);
    g.setIndex(index);
    g.setDrawRange(0, SEED);
    return g;
  }

  /** A skeleton of `count` bones; bone 0 is the seed's, always collapsed. */
  private bind(count: number): void {
    const old = this.mesh.skeleton;
    this.bones = Array.from({ length: count }, () => {
      const bone = new THREE.Bone();
      bone.matrixWorld = GONE;
      return bone;
    });
    const boneInverses = Array.from({ length: count }, () => new THREE.Matrix4());
    this.mesh.bind(new THREE.Skeleton(this.bones, boneInverses), new THREE.Matrix4());
    old?.dispose();
  }
}

/** Whether `part` is still on `car` and shown, but the distance detail took it off the camera (`CarDetail`). */
function cut(car: DeformableCar, part: THREE.Object3D): boolean {
  if (part.layers.isEnabled(0)) return false;
  for (let p: THREE.Object3D | null = part; p !== null; p = p.parent) {
    if (!p.visible) return false;
    if (p === car.group) return true;
  }
  return false;
}

/** Whether the camera draws `part` itself: on its layer, under nothing hidden. */
function drawn(part: THREE.Object3D): boolean {
  if (!part.layers.isEnabled(0)) return false;
  for (let p: THREE.Object3D | null = part; p !== null; p = p.parent) if (!p.visible) return false;
  return true;
}

/**
 * The doors, lids and panes the distance detail has cut, drawn as two draws for the whole field so a cut car still reads closed: the body's
 * door cut is open to the sill, its bay and boot are open under their lids, and its greenhouse is glass. A torn door or lid or a shattered pane is not the car's to cover: its hole stays.
 *
 * A third draw is the insides of the field's open bumpers and their grilles (`CarParts.openInside`): a bumper's cover is one sheet drawn from outside, so one lying on its face, or hanging, was see-through.
 * Here and not on the bumper: what hangs on a part is measured, dented and thrown with it, and the sim's shape of a bumper is its cover's.
 */
export class CoverBatch {
  /** The paint lane (doors and lids), the glass, then the bumpers' insides. */
  readonly meshes: readonly THREE.SkinnedMesh[];
  /** The one object the scene holds: the draws under a group that is never hidden, so `ParkingScene` keeps a draw hidden at its pass that `sync` then shows. */
  readonly group = new THREE.Group();
  private readonly paint: CoverLane;
  private readonly glass: CoverLane;
  private readonly insides: CoverLane;
  /** Set while the warm draws: every lane stays drawn, so each program's first draw (uniform fetch, bone texture upload) is the warm's and not the first cut car's frame. */
  warm = false;

  constructor(cars: number) {
    this.paint = new CoverLane(carrySnow(makePaintMaterial(0xffffff)), cars * CLOSERS, PART_VERTICES, PART_INDICES);
    this.glass = new CoverLane(carrySnow(makeGlassMaterial()), cars * 6, PANE_VERTICES, PANE_INDICES);
    this.glass.mesh.renderOrder = 2;
    this.insides = new CoverLane(makeInsideMaterial(), cars * CAR_INSIDES, INSIDE_VERTICES, INSIDE_INDICES, true);
    this.insides.mesh.receiveShadow = true;
    // A far car's hood, lid and doors, beside its own body.
    this.paint.mesh.receiveShadow = true;
    this.meshes = [this.paint.mesh, this.glass.mesh, this.insides.mesh];
    this.group.add(...this.meshes);
  }

  /** Pack the cut doors, lids and panes of `cars` and their open bumpers' insides (world matrices must be current). */
  sync(cars: readonly DeformableCar[]): void {
    this.paint.begin();
    this.glass.begin();
    this.insides.begin();
    for (const car of cars) {
      const snow = car.standingSnow.value;
      for (const part of car.apertureParts) if (cut(car, part)) this.paint.add(part, snow);
      for (const pane of car.glassPanes) if (cut(car, pane.mesh)) this.glass.add(pane.mesh, snow);
      // The grille's backing is open only with the front bumper it stands on.
      if (this.drawInside(car, 0)) this.drawInside(car, 2);
      this.drawInside(car, 1);
    }
    this.paint.end(this.warm);
    this.glass.end(this.warm);
    this.insides.end(this.warm);
  }

  /** Draw the inside of `car`'s sheet `k` where the camera draws the sheet; whether it is open. */
  private drawInside(car: DeformableCar, k: number): boolean {
    const sheet = car.openInside(k);
    if (sheet === null) return false;
    if (drawn(sheet)) this.insides.put(sheet, insideShape(sheet), insideTone(sheet instanceof PartSeat ? null : (sheet.material as THREE.Material)), 0);
    return true;
  }

  /** A car was freed: no part stays registered (the living cars' come back at the next `sync`), so a later field finds the whole room and no lane is made again in a match. */
  clear(): void {
    this.paint.clear();
    this.glass.clear();
    this.insides.clear();
  }

  dispose(): void {
    for (const mesh of this.meshes) {
      mesh.geometry.dispose();
      mesh.skeleton.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  }
}
