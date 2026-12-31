import * as THREE from "three";
import type { Stoops } from "../world/openworld/openworld-stoops.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { STATURE_OF_AGE } from "../ai/civilians/civilian-ages.ts";
import { LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { BED_DRAW, BED_KEY_SCALE, DETAIL_KEEP_M, DETAIL_NEAR_M, FAR_DRAW, FEET_Y, FIGURE_COLOUR_CACHE_FLOATS, FIGURE_FLOATS, FIGURE_GAIT, NEAR_DRAW, SIGHT_RADIUS, SLOT_KEEP_DISTANCE_SCALE, SLOTS_PER_DUMMY_MESH } from "./civilian-art-constants.ts";
import type { HeadTurns } from "./civilian-gaze.ts";
import { dressOfRow, isPoliceLook, skinOfLook, writeLinearColour } from "./civilian-dress.ts";
import { civilianFigures, type CivilianFigures, writeFigureMatrix } from "./civilian-figure.ts";
import { WALK_SPEED } from "./walker-locomotion.ts";
import { PoseSmoothing } from "./civilian-anim-smoothing.ts";
import { type CrowdSteps, DRAWN, DRAWN_AT } from "./snow-steps.ts";
import { type DrawnFloor, poseCivilian } from "./civilian-pose.ts";
import type { DriverLook } from "./driver-look.ts";
import { CLOTHES_MARKS } from "../ai/civilians/winter-wear.ts";
import { FIGURE_TIME } from "./dummy-jiggle.ts";
import { drunkOf } from "./dummy-person.ts";
import { HIDE_GRACE, type SightField } from "./openworld-sight.ts";

/** What the crowd's drawing asks of the sight field: whether a person is in view. */
export type CrowdSight = Pick<SightField, "probe" | "seenAtProbe">;
import { FADE_SECONDS, type FadeDoors } from "./fade-doors.ts";
import { DummyMesh, type MeshHit } from "./ragdoll-mesh.ts";
import { CHEST, CHEST_HEIGHT, RoomPeople } from "./room-people.ts";
import { dummyGeometry, streetGeometry } from "./dummy-skin.ts";

const NO_SLOT = -1;
const NEAR_DRAW_SQUARED = NEAR_DRAW * NEAR_DRAW;
/** From the hips of somebody on her back to her soles (m). */
const HIPS_TO_FEET = 0.9;
const FAR_DRAW_SQUARED = FAR_DRAW * FAR_DRAW;
const BED_DRAW_SQUARED = BED_DRAW * BED_DRAW;
const KEEP_SLOT_SQUARED = SLOT_KEEP_DISTANCE_SCALE * SLOT_KEEP_DISTANCE_SCALE;
const DETAIL_NEAR_SQUARED = DETAIL_NEAR_M * DETAIL_NEAR_M;
const DETAIL_KEEP_SQUARED = DETAIL_KEEP_M * DETAIL_KEEP_M;
/** The forearm parts (`PARTS`) by side. */
const FOREARMS = { minusX: 3, plusX: 5 } as const;
const _rest = new THREE.Vector3();
const _palm = new THREE.Vector3();
const SHIRT_AT = 0;
/** A far figure's gait amplitude is her brain's pace over a walk's, to this most (the near dummies' leg swing stops growing at the same 1.6). */
const FIGURE_MAX_GAIT = 1.6;
/** A far figure has no torso turn: her head takes the gaze's whole turn, to this most (rad). */
const FIGURE_HEAD_YAW_LIMIT = Math.PI / 2;
const TROUSERS_AT = FIGURE_FLOATS.COLOUR;
const SKIN_AT = FIGURE_FLOATS.COLOUR * 2;

/** How many people without a slot stay dressed for the next shot. */
const STANDS = 16;
const LAID = new Float32Array(16);
const _laid = new THREE.Matrix4();
const _standing = new THREE.Matrix4();
const _standingRay = new THREE.Ray();

/** `ray` as it passes the one laid flat with her feet at (x, y, z) (`writeFigureMatrix`), about her as she would stand there. */
function standingRay(ray: THREE.Ray, x: number, y: number, z: number, yaw: number): THREE.Ray {
  writeFigureMatrix(LAID, 0, x, y, z, yaw, true);
  _laid.fromArray(LAID).invert();
  writeFigureMatrix(LAID, 0, x, y, z, yaw, false);
  return _standingRay.copy(ray).applyMatrix4(_standing.fromArray(LAID).multiply(_laid));
}

/**
 * The open world's crowd drawn (`CrowdPoses` is the crowd's, read each frame): the nearest civilians as posed dummies (`DummyMesh`,
 * dressed from their look), every other one in view as one instance of a cheap low-poly figure, nothing past `FAR_DRAW`, and nobody
 * the sight field has not seen for `HIDE_GRACE` seconds. Draw calls do not grow with the crowd.
 */
export class CivilianArt {
  readonly group = new THREE.Group();
  readonly dummies: readonly DummyMesh[];
  readonly figures: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  /** Civilians drawn as dummies and as figures by the last `update`. */
  nearDrawn = 0;
  farDrawn = 0;
  private readonly capacity: number;
  private readonly feet = new Float32Array(1);
  /** What keeps a near civilian's pose from snapping when her activity or her walk changes. */
  private readonly smoothing: PoseSmoothing;
  /** The rowhomes' stoops, set once the crowd has them: a civilian walking a door's spur has her feet on its treads. */
  stoops: Stoops | null = null;
  /** How high the street is drawn, set by whoever draws one: nobody's shoes are in the sidewalk. */
  floor: DrawnFloor | null = null;
  /** Those who go in or come out near the eye fade: its owner then calls `fadeFrame` after each `update`. */
  fades = false;
  /** Where the crowd looks (`CrowdGaze`, updated before this art), set by its owner: the dummies' heads and torsos and the figures' heads turn with it. Null: heads as the clips have them. */
  gaze: HeadTurns | null = null;
  /** Dresses row `row` into `out` in place of her look word (the players' rows are dressed as their cars' drivers are); null: by the look word. */
  dressOf: ((row: number, out: DriverLook) => void) | null = null;
  /** The light of the rooms on those in them. */
  readonly people: RoomPeople;
  /** Her feet's prints in lying snow, set by whoever has a map for them. */
  steps: CrowdSteps | null = null;
  /** The row drawn exactly where it is put, with no low-pass (-1: none): `PoseSmoothing.steady`. */
  steady = -1;
  /** Dummies that are never drawn: whoever has no slot is posed in one when a shot comes near her (`meets`), and is still dressed for the next. `who`: the civilian each is dressed as (-1: nobody), `drest` her look as then. Made by `warmPicks`. */
  private stand: { mesh: DummyMesh; smoothing: PoseSmoothing; who: Int32Array; drest: Float64Array } | null = null;
  private readonly slotCount: number;
  private readonly detailSlots: number;
  private readonly detailChunks: number;
  private readonly slotOwner: Int32Array;
  /** Per slot: seconds of its fade left (below 0: she comes, above: she goes, nobody's slot by then), whose it was, and what she last did. */
  private readonly slotFade: Float32Array;
  private readonly slotWas: Int32Array;
  private readonly slotDoing: Uint8Array;
  /** Per slot: the way (m/s) whoever comes or goes was walking when she did. */
  private readonly slotWayX: Float32Array;
  private readonly slotWayZ: Float32Array;
  /** Per civilian: she was in the street at the last frame. */
  private readonly wasOut: Uint8Array;
  private readonly slotLook: Uint32Array;
  private readonly slotColouring: Uint8Array;
  private readonly slotMarks: Uint32Array;
  private readonly slotAge: Uint8Array;
  private readonly slotOf: Int32Array;
  private readonly nearStamp: Int32Array;
  private readonly nearList: Int32Array;
  /** Per civilian: seconds out of every player's sight (capped at `HIDE_GRACE`), and the stamp of the last frame she was in sight or within her grace. */
  private readonly unseenSeconds: Float32Array;
  private readonly visibleStamp: Int32Array;
  private readonly nearKey: Float32Array;
  private stamp = 0;
  private eyeX = 0;
  private eyeZ = 0;
  private readonly instances: CivilianFigures;
  /** Per civilian: the look and the clothes' marks her cached figure colours (shirt, trousers, skin, linear) were made from, and whether there are any. */
  private readonly figureLook: Uint32Array;
  private readonly figureClothes: Int32Array;
  private readonly figureCached: Uint8Array;
  private readonly figureColours: Float32Array;
  private readonly dress: DriverLook = { woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false, outfit: 0, shades: false, face: 0, who: 0, skin: 0, marks: 0 };

  /** `nearSlots` posed dummies at most (a tier's `NEAR_SLOTS`), the first `detailSlots` of them the full body and the rest the street body; `capacity` civilians at most, the crowd's size; `rooms`: those of the city, for their light. */
  constructor(nearSlots: number, capacity: number, detailSlots = nearSlots, rooms?: RoomPeople["rooms"]) {
    this.people = new RoomPeople(capacity, rooms);
    this.capacity = capacity;
    this.smoothing = new PoseSmoothing(capacity);
    this.slotCount = nearSlots;
    this.detailSlots = Math.min(detailSlots, nearSlots);
    this.detailChunks = Math.ceil(this.detailSlots / SLOTS_PER_DUMMY_MESH);
    this.slotOwner = new Int32Array(nearSlots).fill(NO_SLOT);
    this.slotFade = new Float32Array(nearSlots);
    this.slotWas = new Int32Array(nearSlots).fill(NO_SLOT);
    this.slotDoing = new Uint8Array(nearSlots);
    this.slotWayX = new Float32Array(nearSlots);
    this.slotWayZ = new Float32Array(nearSlots);
    this.wasOut = new Uint8Array(capacity);
    this.slotLook = new Uint32Array(nearSlots);
    this.slotColouring = new Uint8Array(nearSlots);
    this.slotMarks = new Uint32Array(nearSlots);
    this.slotAge = new Uint8Array(nearSlots);
    this.slotOf = new Int32Array(capacity).fill(NO_SLOT);
    this.nearStamp = new Int32Array(capacity);
    this.unseenSeconds = new Float32Array(capacity).fill(HIDE_GRACE);
    this.visibleStamp = new Int32Array(capacity);
    this.nearList = new Int32Array(nearSlots);
    this.nearKey = new Float32Array(nearSlots);
    this.figureLook = new Uint32Array(capacity);
    this.figureClothes = new Int32Array(capacity);
    this.figureCached = new Uint8Array(capacity);
    this.figureColours = new Float32Array(capacity * FIGURE_COLOUR_CACHE_FLOATS);
    this.dummies = [...poolChunks(this.detailSlots, dummyGeometry), ...poolChunks(nearSlots - this.detailSlots, streetGeometry)];
    this.instances = civilianFigures(capacity);
    this.figures = this.instances.mesh;
    this.group.add(...this.dummies, this.figures);
  }

  /** The dummy slot civilian `civilian` was posed in by the last `update`, or -1 (a figure, or not drawn). */
  slotOfCivilian(civilian: number): number {
    return this.slotOf[civilian]!;
  }

  /** Where the point `rest` of part `part` of civilian `civilian` was last posed, into `out`; false when no dummy draws them. */
  partPoint(civilian: number, part: number, rest: THREE.Vector3, out: THREE.Vector3): boolean {
    const slot = this.slotOf[civilian]!;
    if (slot === NO_SLOT) return false;
    this.meshOf(slot).partPoint(this.indexIn(slot), part, rest, out);
    return true;
  }

  /** Makes what `meets` needs now, so the first shot does not: called where the crowd can be shot at. */
  warmPicks(): void {
    for (const mesh of this.dummies) mesh.warmPicks();
    this.stand ??= { mesh: new DummyMesh(STANDS, false, streetGeometry()), smoothing: new PoseSmoothing(this.capacity), who: new Int32Array(STANDS).fill(-1), drest: new Float64Array(STANDS * 4) };
    this.stand.mesh.warmPicks();
  }

  /** The stand-in that is dressed as `civilian` is now. */
  private standFor(poses: CrowdPoses, civilian: number): number {
    const { mesh, who, drest } = this.stand!;
    const s = civilian % STANDS;
    const at = s * 4;
    if (who[s] === civilian && drest[at] === poses.look[civilian] && drest[at + 1] === poses.colouring[civilian] && drest[at + 2] === poses.marks[civilian] && drest[at + 3] === poses.age[civilian]) return s;
    who[s] = civilian;
    drest[at] = poses.look[civilian]!;
    drest[at + 1] = poses.colouring[civilian]!;
    drest[at + 2] = poses.marks[civilian]!;
    drest[at + 3] = poses.age[civilian]!;
    this.dressIn(mesh, s, poses, civilian);
    return s;
  }

  /**
   * Where `ray` (world, its direction a unit) first meets person `civilian` of `poses` within `reach` m, into `out`; false when it passes her. On the dummy that draws her, as last drawn;
   * a far figure, or somebody nobody sees here, as the dummy that would stand for her now: so the answer does not hang on whose picture she is in.
   */
  meets(poses: CrowdPoses, civilian: number, ray: THREE.Ray, reach: number, out: MeshHit): boolean {
    const slot = this.slotOf[civilian]!;
    if (slot !== NO_SLOT) this.meshOf(slot).slotHit(this.indexIn(slot), ray, 0, reach, out);
    else {
      this.warmPicks();
      const { mesh, smoothing } = this.stand!;
      const s = this.standFor(poses, civilian);
      smoothing.steady = civilian;
      poseCivilian(mesh, s, poses, civilian, smoothing, this.stoops, this.gaze, this.floor);
      const isLaid = poses.lying[civilian] === 1 && poses.activity[civilian] !== ACTIVITY.asleep;
      mesh.slotHit(s, isLaid ? standingRay(ray, poses.x[civilian]!, poses.feetY[civilian]!, poses.z[civilian]!, poses.yaw[civilian]!) : ray, 0, reach, out);
      if (isLaid && out.slot >= 0) {
        out.x = ray.origin.x + out.along * ray.direction.x;
        out.y = ray.origin.y + out.along * ray.direction.y;
        out.z = ray.origin.z + out.along * ray.direction.z;
      }
    }
    return out.slot >= 0;
  }

  /** The hand of civilian `civilian` that holds things is closed (`DummyMesh.closeHand`), if a dummy draws them. */
  closeHand(civilian: number, id: number, axis: THREE.Vector3): void {
    const slot = this.slotOf[civilian]!;
    if (slot !== NO_SLOT) this.meshOf(slot).closeHand(this.indexIn(slot), id, axis);
  }

  /** The holding palm of civilian `civilian` at rest (`DummyMesh.palmRest`), if a dummy draws them. */
  palmRest(civilian: number, out: THREE.Vector3): void {
    const slot = this.slotOf[civilian]!;
    if (slot !== NO_SLOT) this.meshOf(slot).palmRest(this.indexIn(slot), out);
  }

  /** Draw the crowd as seen from (`eyeX`, `eyeZ`) by the players `sight` stands for, `wallDt` s after the last frame: once a frame, after the crowd's step. `held` (per civilian, 1: a physical body in the dummies' world stands for her) draws none of them here. */
  update(poses: CrowdPoses, eyeX: number, eyeZ: number, sight: CrowdSight, wallDt: number, held: Uint8Array | null = null): void {
    const count = Math.min(poses.count, this.capacity);
    this.stamp = (this.stamp + 1) | 0;
    this.eyeX = eyeX;
    this.eyeZ = eyeZ;
    this.refreshSight(poses, count, sight, wallDt, held);
    const selected = this.selectNearest(poses, count);
    this.assignSlots(poses, selected, held);
    for (let civilian = 0; civilian < count; civilian++) this.wasOut[civilian] = poses.shown[civilian]!;
    this.people.begin(wallDt);
    this.poseDummies(poses, selected, wallDt);
    // An instanced draw of no instances still costs a program bind and uniform upload in every pass: a chunk with nobody out is skipped.
    for (let chunk = 0; chunk < this.dummies.length; chunk++) this.dummies[chunk]!.visible = this.dummies[chunk]!.count > 0;
    this.drawFigures(poses, count);
    this.nearDrawn = selected;
    if (this.steps === null) return;
    this.steps.frameSeconds = wallDt;
    if (!this.steps.begin()) return;
    this.steps.floor = this.floor;
    this.treadSnow(this.steps, poses, count, held);
  }

  /** Everybody out in the street treads the snow, seen or not: who looks away and back finds her trail. */
  private treadSnow(steps: CrowdSteps, poses: CrowdPoses, count: number, held: Uint8Array | null): void {
    for (let slot = 0; slot < this.slotCount; slot++) steps.holds(slot, this.slotOwner[slot]!);
    for (let civilian = 0; civilian < count; civilian++) {
      if (poses.shown[civilian] === 0 || poses.look[civilian]! >>> LOOK.speciesShift !== SPECIES.person || (held !== null && held[civilian] === 1)) {
        steps.stop(civilian);
        continue;
      }
      const slot = this.slotOf[civilian]!;
      if (slot !== NO_SLOT && civilian !== this.steady) this.smoothing.drawnInto(civilian, DRAWN);
      else {
        DRAWN[DRAWN_AT.x] = poses.x[civilian]!;
        DRAWN[DRAWN_AT.z] = poses.z[civilian]!;
        DRAWN[DRAWN_AT.yaw] = poses.yaw[civilian]!;
        DRAWN[DRAWN_AT.stride] = poses.stride[civilian]!;
        DRAWN[DRAWN_AT.speed] = poses.speed[civilian]!;
      }
      if (slot === NO_SLOT) steps.person(poses, civilian);
      else steps.posed(poses, civilian, slot, this.meshOf(slot), this.indexIn(slot));
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const mesh of this.dummies) {
      mesh.material.dispose();
      mesh.dispose();
    }
    this.figures.geometry.dispose();
    this.figures.material.dispose();
    this.figures.dispose();
  }

  /** Every shown person within `FAR_DRAW` is asked of the sight field (an animal is the animals' art's); one unseen for `HIDE_GRACE` seconds is not drawn, and one out of range must be seen again to come back. */
  private refreshSight(poses: CrowdPoses, count: number, sight: CrowdSight, wallDt: number, held: Uint8Array | null): void {
    const probe = sight.probe;
    probe.radius = SIGHT_RADIUS;
    for (let civilian = 0; civilian < count; civilian++) {
      const dx = poses.x[civilian]! - this.eyeX;
      const dz = poses.z[civilian]! - this.eyeZ;
      const abed = poses.abed[civilian] === 1;
      if ((poses.shown[civilian] === 0 && !abed) || poses.look[civilian]! >>> LOOK.speciesShift !== SPECIES.person || (held !== null && held[civilian] === 1) || dx * dx + dz * dz > (abed ? BED_DRAW_SQUARED : FAR_DRAW_SQUARED)) {
        this.unseenSeconds[civilian] = HIDE_GRACE;
        continue;
      }
      probe.x = poses.x[civilian]!;
      probe.z = poses.z[civilian]!;
      probe.feet = poses.feetY[civilian]!;
      const unseen = sight.seenAtProbe() ? 0 : Math.min(HIDE_GRACE, this.unseenSeconds[civilian]! + wallDt);
      this.unseenSeconds[civilian] = unseen;
      if (unseen < HIDE_GRACE) this.visibleStamp[civilian] = this.stamp;
    }
    probe.feet = 0;
  }

  /** `nearList` filled with the shown civilians within `NEAR_DRAW`, nearest first, at most one per slot; a civilian holding a slot counts as nearer than she is. Returns how many. */
  private selectNearest(poses: CrowdPoses, count: number): number {
    const slots = this.slotCount;
    if (slots === 0) return 0;
    let selected = 0;
    for (let civilian = 0; civilian < count; civilian++) {
      if (this.visibleStamp[civilian] !== this.stamp || (poses.lying[civilian] === 1 && poses.activity[civilian] !== ACTIVITY.asleep)) continue;
      const dx = poses.x[civilian]! - this.eyeX;
      const dz = poses.z[civilian]! - this.eyeZ;
      let key = dx * dx + dz * dz;
      if (poses.abed[civilian] === 1) key *= BED_KEY_SCALE;
      if (this.slotOf[civilian]! !== NO_SLOT) key *= KEEP_SLOT_SQUARED;
      if (key > NEAR_DRAW_SQUARED) continue;
      if (selected === slots && key >= this.nearKey[slots - 1]!) continue;
      let at = selected < slots ? selected++ : slots - 1;
      while (at > 0 && this.nearKey[at - 1]! > key) {
        this.nearKey[at] = this.nearKey[at - 1]!;
        this.nearList[at] = this.nearList[at - 1]!;
        at--;
      }
      this.nearKey[at] = key;
      this.nearList[at] = civilian;
    }
    return selected;
  }

  /** Slots of civilians no longer near are freed; each newly near civilian takes a free slot of the pool her distance wants (full body inside `DETAIL_NEAR_M`, kept to `DETAIL_KEEP_M`; else street), the other pool's when that is full, and is dressed in it. A holder in the other pool moves only into a free slot. */
  private assignSlots(poses: CrowdPoses, selected: number, held: Uint8Array | null): void {
    for (let k = 0; k < selected; k++) this.nearStamp[this.nearList[k]!] = this.stamp;
    for (let slot = 0; slot < this.slotCount; slot++) {
      const owner = this.slotOwner[slot]!;
      if (owner === NO_SLOT || this.nearStamp[owner] === this.stamp) continue;
      this.slotOwner[slot] = NO_SLOT;
      this.slotOf[owner] = NO_SLOT;
      // She has gone in, out of the street: she fades where she was. One who took a seat in a car is drawn in it, one with a body by that.
      const isGone = this.fades && poses.shown[owner] === 0 && this.wasOut[owner] === 1 && this.slotDoing[slot] !== ACTIVITY.carIn && (held === null || held[owner] === 0);
      this.slotFade[slot] = isGone ? FADE_SECONDS : 0;
      this.keepWay(slot, poses, owner);
      this.slotWas[slot] = owner;
      if (!isGone) this.meshOf(slot).hide(this.indexIn(slot));
    }
    for (let k = 0; k < selected; k++) {
      const civilian = this.nearList[k]!;
      const own = this.slotOf[civilian]!;
      const dx = poses.x[civilian]! - this.eyeX;
      const dz = poses.z[civilian]! - this.eyeZ;
      const squared = dx * dx + dz * dz;
      const wantsDetail = squared < DETAIL_NEAR_SQUARED || (own !== NO_SLOT && own < this.detailSlots && squared < DETAIL_KEEP_SQUARED);
      if (own !== NO_SLOT && own < this.detailSlots === wantsDetail) continue;
      let slot = this.lowestFree(wantsDetail);
      if (own === NO_SLOT && slot === NO_SLOT) slot = this.lowestFree(!wantsDetail);
      if (slot === NO_SLOT) continue;
      if (own !== NO_SLOT) {
        this.slotOwner[own] = NO_SLOT;
        this.slotFade[own] = 0;
        this.meshOf(own).hide(this.indexIn(own));
      }
      if (this.slotFade[slot]! > 0) this.meshOf(slot).hide(this.indexIn(slot));
      this.slotFade[slot] = this.fades && own === NO_SLOT && this.wasOut[civilian] === 0 && poses.shown[civilian] === 1 && poses.activity[civilian] !== ACTIVITY.carOut ? -FADE_SECONDS : 0;
      this.keepWay(slot, poses, civilian);
      this.slotOwner[slot] = civilian;
      this.slotOf[civilian] = slot;
      this.dressSlot(slot, poses, civilian);
    }
  }

  private keepWay(slot: number, poses: CrowdPoses, civilian: number): void {
    this.slotWayX[slot] = Math.sin(poses.yaw[civilian]!) * poses.speed[civilian]!;
    this.slotWayZ[slot] = Math.cos(poses.yaw[civilian]!) * poses.speed[civilian]!;
  }

  /** The lowest slot no civilian holds in the detail pool (`detail`) or the street pool, or `NO_SLOT`. */
  private lowestFree(detail: boolean): number {
    const from = detail ? 0 : this.detailSlots;
    const to = detail ? this.detailSlots : this.slotCount;
    let fading = NO_SLOT;
    for (let slot = from; slot < to; slot++) {
      if (this.slotOwner[slot]! !== NO_SLOT) continue;
      if (this.slotFade[slot]! <= 0) return slot;
      if (fading === NO_SLOT) fading = slot;
    }
    return fading;
  }

  /** Civilian `civilian` was knocked down: her dummy flies from there, so what is drawn of her here goes at once. */
  cut(civilian: number): void {
    this.wasOut[civilian] = 0;
    for (let slot = 0; slot < this.slotCount; slot++) {
      if (this.slotFade[slot]! <= 0 || this.slotWas[slot] !== civilian) continue;
      this.slotFade[slot] = 0;
      this.meshOf(slot).hide(this.indexIn(slot));
    }
  }

  /** One drawn frame, after `update`, of those who come and go, each behind her door. They walk as they fade: who goes in goes on through her doorway, who comes out starts as far inside. */
  fadeFrame(dt: number, doors: FadeDoors): void {
    for (let slot = 0; slot < this.slotCount; slot++) {
      const fade = this.slotFade[slot]!;
      if (fade === 0) continue;
      const left = Math.max(0, Math.abs(fade) - dt);
      this.slotFade[slot] = fade > 0 ? left : -left;
      const walked = fade > 0 ? fade - left : -left;
      if (left > 0) {
        this.meshOf(slot).slide(this.indexIn(slot), this.slotWayX[slot]! * walked, this.slotWayZ[slot]! * walked);
        this.meshOf(slot).door(this.indexIn(slot), doors, fade > 0 ? 1 - left / FADE_SECONDS : left / FADE_SECONDS);
      } else if (fade > 0) this.meshOf(slot).hide(this.indexIn(slot));
    }
  }

  private meshOf(slot: number): DummyMesh {
    return this.dummies[slot < this.detailSlots ? Math.floor(slot / SLOTS_PER_DUMMY_MESH) : this.detailChunks + Math.floor((slot - this.detailSlots) / SLOTS_PER_DUMMY_MESH)]!;
  }

  private indexIn(slot: number): number {
    return (slot < this.detailSlots ? slot : slot - this.detailSlots) % SLOTS_PER_DUMMY_MESH;
  }

  /** Slot `s` of `mesh` dressed as civilian `civilian` is (`this.dress`). */
  private dressIn(mesh: DummyMesh, s: number, poses: CrowdPoses, civilian: number): void {
    if (this.dressOf === null) dressOfRow(poses, civilian, this.dress);
    else this.dressOf(civilian, this.dress);
    this.dress.marks = poses.marks[civilian]!;
    this.dress.age = poses.age[civilian]!;
    mesh.dress(s, isPoliceLook(poses.look[civilian]!), this.dress);
  }

  private dressSlot(slot: number, poses: CrowdPoses, civilian: number): void {
    this.dressIn(this.meshOf(slot), this.indexIn(slot), poses, civilian);
    this.slotLook[slot] = poses.look[civilian]!;
    this.slotColouring[slot] = poses.colouring[civilian]!;
    this.slotMarks[slot] = poses.marks[civilian]!;
    this.slotAge[slot] = poses.age[civilian]!;
  }

  /** Each near civilian posed in her slot, dressed again first when her look or what shows on her changed. */
  private poseDummies(poses: CrowdPoses, selected: number, wallDt: number): void {
    // By the game's time: by the wall's, whoever walks in slow motion is drawn too slow to take a step, and glides.
    this.smoothing.begin(this.stamp, wallDt * FIGURE_TIME.walk);
    this.smoothing.steady = this.steady;
    this.poseThose(poses, selected, false);
    // After whoever leads them: a child holds the hand its grown-up has this frame.
    this.poseThose(poses, selected, true);
  }

  private poseThose(poses: CrowdPoses, selected: number, areLed: boolean): void {
    for (let k = 0; k < selected; k++) {
      const civilian = this.nearList[k]!;
      if ((poses.activity[civilian] === ACTIVITY.ledByHand) !== areLed) continue;
      const slot = this.slotOf[civilian]!;
      // The foot cops have one look word between them, each his own skin.
      if (this.slotLook[slot] !== poses.look[civilian] || this.slotColouring[slot] !== poses.colouring[civilian] || this.slotMarks[slot] !== poses.marks[civilian] || this.slotAge[slot] !== poses.age[civilian]) this.dressSlot(slot, poses, civilian);
      this.slotDoing[slot] = poses.activity[civilian]!;
      poseCivilian(this.meshOf(slot), this.indexIn(slot), poses, civilian, this.smoothing, this.stoops, this.gaze, this.floor, areLed ? this.leadingPalm(poses, civilian) : null);
      this.meshOf(slot).light(this.indexIn(slot), this.roomLightOn(poses, civilian));
    }
  }

  /** The light of the room civilian `civilian` is in, 0 out of doors. */
  private roomLightOn(poses: CrowdPoses, civilian: number): number {
    CHEST[0] = poses.x[civilian]!;
    CHEST[1] = poses.feetY[civilian]! + CHEST_HEIGHT;
    CHEST[2] = poses.z[civilian]!;
    return this.people.lightOf(civilian);
  }

  /** The palm led child `child` holds, where its grown-up was just posed; null when no dummy draws her. */
  private leadingPalm(poses: CrowdPoses, child: number): THREE.Vector3 | null {
    const leader = poses.partner[child]!;
    if (leader < 0 || leader >= this.capacity || poses.activity[leader] !== ACTIVITY.leadChild) return null;
    const slot = this.slotOf[leader]!;
    if (slot === NO_SLOT) return null;
    const dx = poses.x[child]! - poses.x[leader]!;
    const dz = poses.z[child]! - poses.z[leader]!;
    const yaw = poses.yaw[leader]!;
    const isOnLeft = dx * Math.cos(yaw) - dz * Math.sin(yaw) > 0;
    this.meshOf(slot).palmRest(this.indexIn(slot), _rest);
    if (!isOnLeft) _rest.x = -_rest.x;
    return this.meshOf(slot).partPoint(this.indexIn(slot), isOnLeft ? FOREARMS.plusX : FOREARMS.minusX, _rest, _palm);
  }

  /** Where a dummy was drawn standing for civilian `civilian` by the last `update`, into `out` (`DRAWN`); false when none was. */
  drawnInto(civilian: number, out: Float64Array): boolean {
    if (civilian === this.steady || this.slotOf[civilian]! === NO_SLOT) return false;
    this.smoothing.drawnInto(civilian, out);
    return true;
  }

  /** Every shown civilian within `FAR_DRAW` that has no dummy, packed into the figures' instances from 0; a figure cannot lie in a bed. */
  private drawFigures(poses: CrowdPoses, count: number): void {
    let drawn = 0;
    for (let civilian = 0; civilian < count; civilian++) {
      if (this.visibleStamp[civilian] !== this.stamp || this.nearStamp[civilian] === this.stamp || poses.abed[civilian] === 1) continue;
      const dx = poses.x[civilian]! - this.eyeX;
      const dz = poses.z[civilian]! - this.eyeZ;
      if (dx * dx + dz * dz > FAR_DRAW_SQUARED) continue;
      this.writeFigure(drawn++, poses, civilian);
    }
    this.farDrawn = drawn;
    this.figures.count = drawn;
    this.figures.visible = drawn > 0;
    if (drawn === 0) return;
    for (let upload = 0; upload < this.instances.uploads.length; upload++) this.instances.uploads[upload]!.needsUpdate = true;
  }

  /** Civilian `civilian`'s linear shirt, trousers and skin colours made from her look and what she is dressed for, and kept until either changes. */
  private cacheFigureColours(poses: CrowdPoses, civilian: number): void {
    if (this.dressOf === null) dressOfRow(poses, civilian, this.dress);
    else this.dressOf(civilian, this.dress);
    const at = civilian * FIGURE_COLOUR_CACHE_FLOATS;
    writeLinearColour(this.dress.shirt, this.figureColours, at + SHIRT_AT);
    writeLinearColour(this.dress.pants, this.figureColours, at + TROUSERS_AT);
    writeLinearColour(skinOfLook(this.dress), this.figureColours, at + SKIN_AT);
    this.figureLook[civilian] = poses.look[civilian]!;
    this.figureClothes[civilian] = poses.marks[civilian]! & CLOTHES_MARKS;
    this.figureCached[civilian] = 1;
  }

  /** Instance `instance` standing where civilian `civilian` does, in her clothes, striding at her phase. */
  private writeFigure(instance: number, poses: CrowdPoses, civilian: number): void {
    const word = poses.marks[civilian]!;
    if (this.figureCached[civilian] === 0 || this.figureLook[civilian] !== poses.look[civilian] || this.figureClothes[civilian] !== (word & CLOTHES_MARKS)) this.cacheFigureColours(poses, civilian);
    const { matrices, shirts, trousers, skins, gaits } = this.instances;
    const matrixAt = instance * FIGURE_FLOATS.MATRIX;
    const colourAt = instance * FIGURE_FLOATS.COLOUR;
    const skinAt = instance * FIGURE_FLOATS.SKIN;
    const cacheAt = civilian * FIGURE_COLOUR_CACHE_FLOATS;
    this.feet[0] = poses.feetY[civilian]!;
    this.floor?.raise(poses.x, poses.z, civilian, this.feet, 0);
    const yaw = poses.yaw[civilian]!;
    // Somebody carried is where her hips are, her feet the way she faces; one laid flat is where her feet are, her head that way.
    const carried = poses.lying[civilian] === 1 && poses.activity[civilian] === ACTIVITY.asleep;
    const feetX = poses.x[civilian]! + (carried ? Math.sin(yaw) * HIPS_TO_FEET : 0);
    const feetZ = poses.z[civilian]! + (carried ? Math.cos(yaw) * HIPS_TO_FEET : 0);
    writeFigureMatrix(matrices, matrixAt, feetX, FEET_Y + this.feet[0]!, feetZ, carried ? yaw + Math.PI : yaw, poses.lying[civilian] === 1, STATURE_OF_AGE[poses.age[civilian]!]!);
    for (let channel = 0; channel < FIGURE_FLOATS.COLOUR; channel++) {
      shirts[colourAt + channel] = this.figureColours[cacheAt + SHIRT_AT + channel]!;
      trousers[colourAt + channel] = this.figureColours[cacheAt + TROUSERS_AT + channel]!;
      skins[skinAt + channel] = this.figureColours[cacheAt + SKIN_AT + channel]!;
    }
    skins[skinAt] = skins[skinAt]! + drunkOf(word) * 0.15;
    skins[skinAt + FIGURE_FLOATS.COLOUR] = this.roomLightOn(poses, civilian);
    const gaitAt = instance * FIGURE_FLOATS.GAIT;
    gaits[gaitAt + FIGURE_GAIT.PHASE] = poses.stride[civilian]!;
    gaits[gaitAt + FIGURE_GAIT.AMPLITUDE] = poses.lying[civilian] === 1 ? 0 : Math.min(FIGURE_MAX_GAIT, poses.speed[civilian]! / WALK_SPEED);
    const gaze = this.gaze;
    gaits[gaitAt + FIGURE_GAIT.HEAD_YAW] = gaze === null ? 0 : Math.max(-FIGURE_HEAD_YAW_LIMIT, Math.min(FIGURE_HEAD_YAW_LIMIT, gaze.headYaw[civilian]! + gaze.torsoTwist[civilian]!));
    gaits[gaitAt + FIGURE_GAIT.HEAD_PITCH] = gaze === null ? 0 : gaze.headPitch[civilian]!;
  }
}

/** `slots` posed dummies of `geometry` in meshes of at most `SLOTS_PER_DUMMY_MESH`, none out yet. */
function poolChunks(slots: number, geometry: () => THREE.BufferGeometry): DummyMesh[] {
  return Array.from({ length: Math.ceil(slots / SLOTS_PER_DUMMY_MESH) }, (_, chunk) => {
    const mesh = new DummyMesh(Math.min(SLOTS_PER_DUMMY_MESH, slots - chunk * SLOTS_PER_DUMMY_MESH), false, geometry());
    mesh.castShadow = true;
    mesh.rigid = geometry === streetGeometry;
    mesh.warmSeats();
    return mesh;
  });
}
