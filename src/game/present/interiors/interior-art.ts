import * as THREE from "three";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { isOwnRoom, SHOP_GROUND_STOREY, type InteriorPlan } from "../../world/openworld/interior-kinds.ts";
import { DOOR_FACE, interiorDoors, interiorSolids, planInterior, planKey, vestibuleSolids, type DoorLeaf, type InteriorSolid } from "../../world/openworld/interior-plan.ts";
import { NodePatch, patchMaterial } from "../../vehicle/material-seam.ts";
import { drawnHalf } from "../../world/openworld/openworld-facade-solids.ts";
import { CHANNEL, type Channel } from "../../world/openworld/screens.ts";
import { PLACE_KIND, type OpenWorldMap, type Place } from "../../world/openworld/walk-graph.ts";
import { FACADE_BACK_MAX, FACADE_DARK_MAX, FACADE_GLOW, FACADE_OPEN_MAX, FACADE_OPEN_SLOT_FLOATS, setDarkFacades, setOpenBackDoors, setOpenFacades } from "../facades.ts";
import { FACE, type SightField } from "../openworld-sight.ts";
import type { Piece } from "../prefab-pieces.ts";
import { SCREEN_CELLS, SCREEN_MAP } from "../screens/screen-atlas.ts";
import { darkenRooms, lightRoom, TV_LAMPS_GLSL, TV_LIGHT_GLSL, TV_LIGHT_UNIFORMS, TV_LIGHTS, tvsOf, type RoomTv } from "../screens/tv-light.ts";
import { RoofFloors } from "../roof-floors.ts";
import { ROOF_WORKS_REACH, RoofWorks } from "../roof-works.ts";
import { RoomBaker } from "./interior-bake.ts";
import { buildShell, detailSteps, shellWork } from "./interior-build.ts";
import { BAKE_CORNERS_PER_FRAME, BEAT_HZ, BEAT_REST, CLOSED_GLOW, DAY_SKY_GAIN, GLASS_OPACITY, INTERIOR_FAR, INTERIOR_GLASS_NAME, INTERIOR_LINGER, INTERIOR_NEAR, LAMP_DAY, LAMP_ROOM_DAY, NIGHT_SKY_CUT, OPEN_FADE_SECONDS, PACK_START_VERTICES, PIECES_STEP_CORNERS, SHELL_FAR, SHELL_NEAR, SHOPFRONT_ROOMS, SOLIDS_NEAR, VESTIBULE_REACH } from "./interior-constants.ts";
import { CellDoors } from "./cell-doors.ts";
import { ClubLights, type ClubShow } from "./club-lights.ts";
import { DoorSet, type DoorOpeners, type PinnedSpots } from "./interior-doors.ts";
import { lightingOf, type RoomLight } from "./interior-light.ts";
import { NO_SLOT, PackedMesh } from "./interior-pack.ts";
import { RoomLights } from "./room-lights.ts";
import { FIRST_SCREEN, glowStream, ROOM_SCREEN_GLSL, screensOf, type RoomScreen } from "./room-screens.ts";

/** The WebGPU halves of the room surfaces' baked light and of the lamps and screens' glow (`present/interiors/interior-nodes.ts`). */
export const INTERIOR_SOLID_NODE_PATCH = new NodePatch("room-light");
export const INTERIOR_GLOW_NODE_PATCH = new NodePatch("room-lamps");

/** Where the lights that go in time are in their round (0 to 1). */
export const ROOM_BEAT = { value: 0 };

/** What of an interior the physics holds: nothing, the vestibules behind its doors, or all of it. */
const SOLIDS = { none: 0, vestibule: 1, full: 2 } as const;
type Solids = (typeof SOLIDS)[keyof typeof SOLIDS];

/** Whether (x, z) lies within `place`'s footprint (its depth along its own x, its width along z, as `PlaceFootprints` reads it). */
function inFootprint(place: Place, x: number, z: number): boolean {
  const cos = detCos(place.yaw);
  const sin = detSin(place.yaw);
  const dx = x - place.x;
  const dz = z - place.z;
  return Math.abs(dx * cos - dz * sin) < place.depth / 2 && Math.abs(dx * sin + dz * cos) < place.width / 2;
}

/** Whether one of the pinned spots lies within `place`'s footprint. */
function holdsPinned(place: Place, pinned: PinnedSpots): boolean {
  for (let at = 0; at < pinned.count; at++) if (inFootprint(place, pinned.x[at]!, pinned.z[at]!)) return true;
  return false;
}

/** One place with an interior: whether it is a business (not a home), its footprint's half sides (drawn depth, width), its doors in the door set, what is built of it now (whether, and the slot each piece of it holds in its packed mesh), whether its street front is in view this frame (a business within range), and whether it is to be dropped once its windows have shut. */
type Entry = {
  place: Place;
  plan: InteriorPlan;
  light: RoomLight;
  placeIndex: number;
  business: boolean;
  shopfront: boolean;
  closing: boolean;
  locked: boolean;
  /** Its lights are out: it is shut, or without power. */
  unlit: boolean;
  dimmed: boolean;
  /** The shell's lamp light is dimmed (a shut place): kept apart from `dimmed`, since the shell outlives the furniture. */
  shellDimmed: boolean;
  halfDepth: number;
  halfWidth: number;
  /** The building's roof (m). */
  roofTop: number;
  firstDoor: number;
  doorCount: number;
  shellBuilt: boolean;
  detailBuilt: boolean;
  shellSlot: number;
  shellGlassSlot: number;
  detailSlot: number;
  glowSlot: number;
  detailGlassSlot: number;
  /** The TVs of its built rooms, and the home on each of its floors (map index, -1 for none), whose people watch the one there. */
  screens: RoomScreen[];
  tvs: readonly RoomTv[];
  homes: readonly number[];
  solids: Solids;
};

/** A part of `entry`'s room under way: its envelope, or (`detail`) its furnishing, whose pieces are `making` until they are all made (null: they are), the next step taking `next` of a frame's work. */
type Work = { entry: Entry; detail: boolean; making: ReturnType<typeof detailSteps> | null; next: number; solid: Piece[]; glow: Piece[]; glass: Piece[] };

/** The home on each floor of the building at map index `building`: a flat of its own, or the building where it is a home itself; -1 for none. */
function homesOf(places: readonly Place[], building: number, floors: number): number[] {
  const whole = places[building]!.kind === PLACE_KIND.home ? building : -1;
  return Array.from({ length: floors }, (_, level) => {
    const flat = places.findIndex((place) => place.host === building && place.level === level && place.kind === PLACE_KIND.home);
    return flat >= 0 ? flat : whole;
  });
}

function hasTvOn(screens: readonly RoomScreen[]): boolean {
  for (let at = 0; at < screens.length; at++) if (screens[at]!.shown !== CHANNEL.off) return true;
  return false;
}

type SolidsListener = (solids: readonly InteriorSolid[]) => void;

/** What the interiors ask of the open world's sight field. */
type InteriorSight = Pick<SightField, "claim" | "release" | "probe" | "seenThroughFace" | "recordSighting" | "unseenFor" | "someoneInside" | "hideGrace">;

/** An interior this frame: neither built anew nor dropped (`kept`), wanted (a player or an eye inside, a business's street front in view, or an open door of it seen within range), or hidden (none of them, for the hide grace). */
const VIEW = { kept: 0, wanted: 1, hidden: 2 } as const;
type View = (typeof VIEW)[keyof typeof VIEW];
const NO_IDS = -1;

/** Points the sight field's probe at the front of `entry`'s footprint, centred at (x, z), up to `top` m: the numbers go in its fields, not through a call, which would box them. */
function aimAtFront(sight: Pick<SightField, "probe">, entry: { place: Place; halfDepth: number; halfWidth: number }, x: number, z: number, top: number): void {
  const probe = sight.probe;
  probe.x = x;
  probe.z = z;
  probe.yaw = entry.place.yaw;
  probe.halfDepth = entry.halfDepth;
  probe.halfWidth = entry.halfWidth;
  probe.top = top;
}

/** Puts `index` among the nearest kept so far (`slots`' length at most, ascending by `distanceOf`, each entry's distance from the eye), pushing the farthest out when they are full; returns how many are kept now. */
function keepNearest(slots: Int32Array, count: number, index: number, distanceOf: Float64Array): number {
  const capacity = slots.length;
  const distance = distanceOf[index]!;
  if (count === capacity && distance >= distanceOf[slots[capacity - 1]!]!) return count;
  let at = count < capacity ? count : capacity - 1;
  while (at > 0 && distanceOf[slots[at - 1]!]! > distance) {
    slots[at] = slots[at - 1]!;
    at--;
  }
  slots[at] = index;
  return count < capacity ? count + 1 : count;
}

/** What the streamed interiors cost right now: places with an envelope, places furnished, vertices drawn, and draw calls (one per packed mesh that has any). The doors and vestibules add two draws, always; the glass is a fourth packed mesh. */
type InteriorStats = { shells: number; details: number; vertices: number; drawCalls: number };

/**
 * The interiors of a map's places. Every door is a hinged leaf, shut until someone stands at it, with a small vestibule behind each; the rooms behind are built only while a player
 * is inside, or a door of theirs is open and some eye within range sees that doorway, or (a business: shop, bar, cafe, office, store) some eye within `INTERIOR_NEAR` sees its street front,
 * the nearest `SHOPFRONT_ROOMS` of them, so its windows show the lit room from the street with no door open; they are dropped once none has held for the sight field's hide grace (or the eye has been
 * past their far radius for `INTERIOR_LINGER`): the ground floor's envelope within `SHELL_NEAR`, the furnished rooms within `INTERIOR_NEAR`. A civilian swinging a door no player sees builds nothing.
 * The rooms are packed into four meshes (envelopes, lit furniture, unlit lamps and screens, glass), each a storage made once that a build writes into and a drop closes over (`PackedMesh`). The physics holds a built interior's solids within `SOLIDS_NEAR` of the eye, and a vestibule's while
 * the player's walker is at its door.
 */
export class InteriorSet {
  readonly group = new THREE.Group();
  private readonly entries: Entry[] = [];
  /** The rooms' light on whoever is in them. */
  readonly lights: RoomLights;
  private readonly doors: DoorSet;
  private readonly solidMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  private readonly glowMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  private readonly glassMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: GLASS_OPACITY, roughness: 0.05, metalness: 0, side: THREE.DoubleSide, depthWrite: false });
  private readonly shells: PackedMesh;
  private readonly details: PackedMesh;
  private readonly glows: PackedMesh;
  private readonly glass: PackedMesh;
  private solidsListener: SolidsListener | null = null;
  /** The first of the sight field's ids, one per entry, claimed at the first frame from `claimedFrom`, and given back to it on dispose. */
  private sightBase = NO_IDS;
  private claimedFrom: InteriorSight | null = null;
  /** The one part being built, its pieces made and their light under way in `baker`; null when none is. `left`: what is left of this frame's work (`BAKE_CORNERS_PER_FRAME`). */
  private work: Work | null = null;
  private left = 0;
  /** The part to begin at the end of this frame: of those wanted, the one whose door is nearest the eye (`offer`); its entry's index, -1 for none, and whether it is the furnishing. */
  private nextAt = -1;
  private nextDetail = false;
  /** The player's walker this frame, null while he sits in a car. */
  private walker: DoorOpeners["walker"] = null;
  private readonly baker = new RoomBaker();
  /** What stands on the roofs, for the physics. */
  private readonly roofs: RoofFloors;
  private readonly roofWorks: RoofWorks;
  /** The barred doors of the police station's cells, on a map that has any. */
  private readonly cellDoors: CellDoors | undefined;
  /** The show in the club's air and its entry's index; null and -1 without a club or a show. */
  private readonly clubLights: ClubLights | null = null;
  private readonly clubAt: number = -1;
  private readonly show: ClubShow | null;
  /** The x, z of every building whose room is built whole (its envelope and its rooms above), as the facade's shader takes them. */
  private readonly builtAt: Float32Array;
  /** The nearest businesses in view and the nearest built buildings the facade lists (entry indices, nearest first), filled each frame. */
  private readonly shopfrontAt = new Int32Array(SHOPFRONT_ROOMS);
  private readonly listedAt = new Int32Array(FACADE_OPEN_MAX);
  /** The nearest shut businesses (entry indices, nearest first) and their positions, as the facade's dark list takes them. */
  private readonly darkAt = new Int32Array(FACADE_DARK_MAX);
  private readonly darkPositions = new Float32Array(2 * FACADE_DARK_MAX);
  /** The nearest houses whose back door stands open (entry indices, nearest first) and their positions, as the facade's list of them takes them. */
  private readonly backAt = new Int32Array(FACADE_BACK_MAX);
  private readonly backPositions = new Float32Array(2 * FACADE_BACK_MAX);
  /** Per entry, in arrays and not in the entries (a double stored in an object may be a new box on every store): its door's distance from the eye this frame, and how long (s) its envelope and its furnishing have been past their far radius. */
  private readonly distance: Float64Array;
  private readonly shellAway: Float64Array;
  private readonly detailAway: Float64Array;
  /** Per entry, how far its windows are open (0 painted to 1 seen through): up while its rooms are built whole and wanted, down to shut before they are dropped. */
  private readonly openness: Float64Array;
  /** This frame's seconds: a double handed to a method may be boxed anew at each call, so the methods read it here. */
  private readonly seconds = new Float64Array(1);

  constructor(map: Pick<OpenWorldMap, "places" | "roofs" | "ways">, roofReach: number = ROOF_WORKS_REACH.desktop, show: ClubShow | null = null) {
    this.group.name = "interiors";
    this.show = show;
    this.roofs = new RoofFloors(map.roofs ?? []);
    this.roofWorks = new RoofWorks(map, roofReach);
    this.group.add(this.roofWorks.mesh);
    if (this.roofWorks.blades !== null) this.group.add(this.roofWorks.blades.mesh);
    const cells = map.places.find((place) => place.cells !== undefined)?.cells;
    if (cells !== undefined) {
      this.cellDoors = new CellDoors(cells);
      this.group.add(this.cellDoors.mesh);
    }
    const roofTops = new Map((map.roofs ?? []).map(({ roof }) => [`${roof.x},${roof.z}`, roof.top]));
    this.builtAt = new Float32Array(FACADE_OPEN_SLOT_FLOATS * FACADE_OPEN_MAX);
    const plans = new Map<string, InteriorPlan>();
    const lights = new Map<string, RoomLight>();
    const tvs = new Map<string, readonly RoomTv[]>();
    const leaves: DoorLeaf[] = [];
    for (let placeIndex = 0; placeIndex < map.places.length; placeIndex++) {
      const place = map.places[placeIndex]!;
      if (place.interior === undefined || place.doorNode < 0) continue;
      const key = planKey(place);
      let plan = plans.get(key);
      if (plan === undefined) {
        plan = planInterior(place);
        plans.set(key, plan);
        lights.set(key, lightingOf(plan));
        tvs.set(key, tvsOf(plan));
      }
      const doors = interiorDoors(place, plan);
      this.entries.push({ place, plan, light: lights.get(key)!, placeIndex, business: place.interior !== "rowhome" && !isOwnRoom(place.interior), shopfront: false, closing: false, locked: false, unlit: false, dimmed: false, shellDimmed: false, halfDepth: drawnHalf(place.depth), halfWidth: drawnHalf(place.width), roofTop: roofTops.get(`${place.x},${place.z}`) ?? Infinity, firstDoor: leaves.length, doorCount: doors.length, shellBuilt: false, detailBuilt: false, shellSlot: NO_SLOT, shellGlassSlot: NO_SLOT, detailSlot: NO_SLOT, glowSlot: NO_SLOT, detailGlassSlot: NO_SLOT, screens: [], tvs: tvs.get(key)!, homes: homesOf(map.places, placeIndex, plan.floors.length), solids: SOLIDS.none });
      leaves.push(...doors);
    }
    this.clubAt = show === null ? -1 : this.entries.findIndex(({ place }) => place.interior === "club");
    if (show !== null && this.clubAt >= 0) {
      this.clubLights = new ClubLights(this.entries[this.clubAt]!.place, this.entries[this.clubAt]!.plan, show);
      this.group.add(this.clubLights.group);
    }
    this.distance = new Float64Array(this.entries.length);
    this.shellAway = new Float64Array(this.entries.length);
    this.detailAway = new Float64Array(this.entries.length);
    this.openness = new Float64Array(this.entries.length);
    this.doors = new DoorSet(leaves);
    this.group.add(this.doors.group);
    patchMaterial(this.solidMaterial, {
      glsl: (shader) => {
        shader.uniforms.facadeGlow = FACADE_GLOW;
        Object.assign(shader.uniforms, TV_LIGHT_UNIFORMS);
        // The rooms are packed in the world's frame: `position` and `normal` are the world's.
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", `#include <common>\nattribute vec4 light;\nvarying vec4 vLight;\nvarying vec4 vTv;${TV_LIGHT_GLSL}`)
          .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLight = light;\nvTv = tvLight(position, normal);");
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", "#include <common>\nuniform float facadeGlow;\nvarying vec4 vLight;\nvarying vec4 vTv;")
          .replace("#include <color_fragment>", `#include <color_fragment>\ndiffuseColor.rgb *= vLight.rgb * mix(${LAMP_ROOM_DAY.toFixed(2)}, 1.0, facadeGlow) * ${TV_LAMPS_GLSL("vTv.a")} + vLight.a * ${DAY_SKY_GAIN.toFixed(2)} * (1.0 - ${NIGHT_SKY_CUT.toFixed(2)} * facadeGlow) + vTv.rgb;`);
      },
      key: () => "interior-solid",
      node: INTERIOR_SOLID_NODE_PATCH,
    });
    patchMaterial(this.glowMaterial, {
      glsl: (shader) => {
        shader.uniforms.facadeGlow = FACADE_GLOW;
        shader.uniforms.roomBeat = ROOM_BEAT;
        shader.uniforms.screenCells = SCREEN_CELLS;
        shader.uniforms.screenMap = SCREEN_MAP;
        Object.assign(shader.uniforms, TV_LIGHT_UNIFORMS);
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", `#include <common>\nattribute vec4 light;\nvarying float vPhase;\nvarying float vTvRoom;\n${ROOM_SCREEN_GLSL.vertexHead}${TV_LIGHT_GLSL}`)
          .replace("#include <begin_vertex>", `#include <begin_vertex>\nvPhase = light.a;\n${ROOM_SCREEN_GLSL.vertex}\nvTvRoom = channel < 0 ? tvLight(position, normal).a : 0.0;`);
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", `#include <common>\nuniform float facadeGlow;\nuniform float roomBeat;\nvarying float vPhase;\nvarying float vTvRoom;\n${ROOM_SCREEN_GLSL.fragmentHead}`)
          .replace("#include <color_fragment>", `#include <color_fragment>\n${ROOM_SCREEN_GLSL.fragment}\ndiffuseColor.rgb *= mix(${LAMP_DAY.toFixed(2)}, 1.0, facadeGlow) * ${TV_LAMPS_GLSL("vTvRoom")};\nfloat beatSwell = 0.5 + 0.5 * cos(6.2831853 * (roomBeat - vPhase));\ndiffuseColor.rgb *= vPhase > 0.99 ? 1.0 : mix(${BEAT_REST.toFixed(2)}, 1.0, beatSwell * beatSwell);`);
      },
      key: () => "interior-glow",
      node: INTERIOR_GLOW_NODE_PATCH,
    });
    this.lights = new RoomLights(this.entries);
    this.shells = this.packed("interior-shells", this.solidMaterial, PACK_START_VERTICES.shell);
    this.details = this.packed("interior-furniture", this.solidMaterial, PACK_START_VERTICES.detail);
    this.glows = this.packed("interior-lights", this.glowMaterial, PACK_START_VERTICES.glow);
    this.glass = this.packed(INTERIOR_GLASS_NAME, this.glassMaterial, PACK_START_VERTICES.glass);
  }

  /** Swing the doors, build what is wanted near the eye, drop what is hidden or left behind, and hand the physics what it holds now. */
  update(eyeX: number, eyeZ: number, dt: number, sight: InteriorSight, openers: DoorOpeners): void {
    if (this.claimedFrom === null) {
      this.sightBase = sight.claim(this.entries.length);
      this.claimedFrom = sight;
    }
    this.seconds[0] = dt;
    // The club's lamps go in time while somebody plays, and stand for whoever asked for less motion.
    if (this.show?.still !== true && openers.club?.played !== false) ROOM_BEAT.value = (ROOM_BEAT.value + dt * BEAT_HZ) % 1;
    this.doors.update(eyeX, eyeZ, dt, openers);
    this.pickShopfronts(eyeX, eyeZ, sight);
    this.left = BAKE_CORNERS_PER_FRAME;
    this.nextAt = -1;
    this.walker = openers.walker;
    this.roofWorks.update(eyeX, eyeZ, openers.seconds ?? 0);
    let solidsChanged = this.roofs.update(eyeX, eyeZ, openers.high === true);
    if (this.cellDoors?.update(eyeX, eyeZ, dt, openers.cells ?? null) === true && this.holdsStation()) solidsChanged = true;
    for (let at = 0; at < this.entries.length; at++) {
      const entry = this.entries[at]!;
      const view = this.viewOf(entry, at, sight);
      entry.closing = false;
      if (this.streamShell(entry, at, view)) this.showVestibules(entry, !entry.shellBuilt);
      this.streamDetail(entry, at, view);
      this.keepShut(entry, openers.closed, openers.unlit ?? openers.closed);
      this.showChannels(entry, entry.unlit ? null : (openers.channels ?? null));
      const open = entry.shellBuilt && entry.detailBuilt && !entry.closing ? 1 : 0;
      const step = this.seconds[0]! / OPEN_FADE_SECONDS;
      this.openness[at] = open === 1 ? Math.min(1, this.openness[at]! + step) : Math.max(0, this.openness[at]! - step);
      const solids = this.solidsOf(entry, at, openers.walker, openers.pinned);
      if (solids !== entry.solids) {
        entry.solids = solids;
        solidsChanged = true;
      }
    }
    if (this.clubLights !== null) {
      if (openers.club !== undefined && this.entries[this.clubAt]!.detailBuilt) this.clubLights.update(eyeX, openers.club.eyeY, eyeZ, dt, openers.club.played);
      else this.clubLights.hide();
    }
    if (this.work === null && this.nextAt >= 0) {
      const next = this.entries[this.nextAt]!;
      if (this.left >= (this.nextDetail ? PIECES_STEP_CORNERS : shellWork(next.plan))) this.advance(this.begin(next, this.nextDetail), false);
    }
    this.lights.refresh();
    this.showBuiltThrough();
    this.showOpenBacks();
    this.showShutDark();
    this.lightByTv();
    if (solidsChanged) this.solidsListener?.(this.heldSolids());
  }

  /** Every entry's distance from the eye; the businesses whose street front an eye sees within reach (a furnished one keeps its place out to `INTERIOR_FAR`, so a step across the near radius does not drop it) are ranked, and the nearest `SHOPFRONT_ROOMS` are marked. */
  private pickShopfronts(eyeX: number, eyeZ: number, sight: InteriorSight): void {
    let kept = 0;
    for (let at = 0; at < this.entries.length; at++) {
      const entry = this.entries[at]!;
      const { place } = entry;
      const distance = hypot2(place.doorX - eyeX, place.doorZ - eyeZ);
      this.distance[at] = distance;
      entry.shopfront = false;
      if (!entry.business || distance >= (entry.detailBuilt ? INTERIOR_FAR : INTERIOR_NEAR)) continue;
      aimAtFront(sight, entry, place.x, place.z, SHOP_GROUND_STOREY);
      if (sight.seenThroughFace(FACE.front)) kept = keepNearest(this.shopfrontAt, kept, at, this.distance);
    }
    for (let rank = 0; rank < kept; rank++) this.entries[this.shopfrontAt[rank]!]!.shopfront = true;
  }

  /** The facades of the buildings whose rooms are built (the ground floor's envelope and the rooms above it) show their windows through to them, the nearest `FACADE_OPEN_MAX` of them; every other keeps its windows painted. */
  private showBuiltThrough(): void {
    let count = 0;
    for (let at = 0; at < this.entries.length; at++) {
      const entry = this.entries[at]!;
      // A room of its own stands behind no window of the building it is in.
      if (!entry.shellBuilt || !entry.detailBuilt || isOwnRoom(entry.plan.kind)) continue;
      count = keepNearest(this.listedAt, count, at, this.distance);
    }
    for (let slot = 0; slot < count; slot++) {
      const { place } = this.entries[this.listedAt[slot]!]!;
      this.builtAt[FACADE_OPEN_SLOT_FLOATS * slot] = place.x;
      this.builtAt[FACADE_OPEN_SLOT_FLOATS * slot + 1] = place.z;
      this.builtAt[FACADE_OPEN_SLOT_FLOATS * slot + 2] = this.openness[this.listedAt[slot]!]!;
    }
    setOpenFacades(this.builtAt, count);
  }

  /** The houses whose back door stands open are listed for the facade, the nearest `FACADE_BACK_MAX` of them: their back wall has no picture in the doorway. */
  private showOpenBacks(): void {
    let count = 0;
    for (let at = 0; at < this.entries.length; at++) {
      const entry = this.entries[at]!;
      const last = entry.firstDoor + entry.doorCount - 1;
      if (entry.place.backDoor === true && this.doors.isOpen(last)) count = keepNearest(this.backAt, count, at, this.distance);
    }
    for (let slot = 0; slot < count; slot++) {
      const { place } = this.entries[this.backAt[slot]!]!;
      this.backPositions[2 * slot] = place.x;
      this.backPositions[2 * slot + 1] = place.z;
    }
    setOpenBackDoors(this.backPositions, count);
  }

  /** Only an interior in range or built is looked at: a player or an eye inside it, a business's street front in view (`pickShopfronts`), or an open door of it whose doorway an eye within range sees, keeps its clock fresh. */
  private viewOf(entry: Entry, at: number, sight: InteriorSight): View {
    const distance = this.distance[at]!;
    const id = this.sightBase + at;
    if (distance >= SHELL_NEAR && !entry.shellBuilt && !entry.detailBuilt) return VIEW.kept;
    const { place } = entry;
    aimAtFront(sight, entry, place.x, place.z, 0);
    sight.probe.under = entry.roofTop;
    const seen = sight.someoneInside() || entry.shopfront || (distance < SHELL_NEAR && this.openDoorSeen(entry, sight));
    sight.recordSighting(id, seen);
    if (seen) return VIEW.wanted;
    return sight.unseenFor(id) >= sight.hideGrace ? VIEW.hidden : VIEW.kept;
  }

  /** Some door of the interior is open and an eye sees into its doorway. */
  private openDoorSeen(entry: Entry, sight: InteriorSight): boolean {
    for (let door = entry.firstDoor; door < entry.firstDoor + entry.doorCount; door++) {
      const leaf = this.doors.leaves[door]!;
      if (!this.doors.isOpen(door)) continue;
      aimAtFront(sight, entry, leaf.boxX, leaf.boxZ, leaf.floorY + leaf.height);
      sight.probe.halfWidth = leaf.width / 2;
      if (sight.seenThroughFace(leaf.face === DOOR_FACE.street ? FACE.front : FACE.back)) return true;
    }
    return false;
  }

  /** A built interior within `SOLIDS_NEAR` is held whole, and so is any with a hooked body in it (the hook reaches far past `SOLIDS_NEAR`, and a body with no floor falls through the raised ground floor); one the player's walker stands at the door of, only its vestibules. */
  private solidsOf(entry: Entry, at: number, walker: DoorOpeners["walker"], pinned: PinnedSpots | undefined): Solids {
    if (entry.shellBuilt && this.distance[at]! < SOLIDS_NEAR) return SOLIDS.full;
    if (pinned !== undefined && pinned.count > 0 && holdsPinned(entry.place, pinned)) return SOLIDS.full;
    if (walker === null) return SOLIDS.none;
    for (let door = entry.firstDoor; door < entry.firstDoor + entry.doorCount; door++) {
      const leaf = this.doors.leaves[door]!;
      if (hypot2(walker.x - leaf.x, walker.z - leaf.z) <= VESTIBULE_REACH) return SOLIDS.vestibule;
    }
    return SOLIDS.none;
  }

  /** The nearest shut businesses are listed for the facade: their ground band's windows do not light at dusk. */
  private showShutDark(): void {
    let count = 0;
    for (let at = 0; at < this.entries.length; at++) if (this.entries[at]!.business && this.entries[at]!.unlit) count = keepNearest(this.darkAt, count, at, this.distance);
    for (let slot = 0; slot < count; slot++) {
      const { place } = this.entries[this.darkAt[slot]!]!;
      this.darkPositions[2 * slot] = place.x;
      this.darkPositions[2 * slot + 1] = place.z;
    }
    setDarkFacades(this.darkPositions, count);
  }

  /** A shut shop (a wreck, or outside its hours) has its street doors locked, and it and whoever has no power their lamps and screens dimmed; open again, they are as they were. */
  private keepShut(entry: Entry, closed: Uint8Array | null, unlit: Uint8Array | null): void {
    const shut = closed !== null && closed[entry.placeIndex] === 1;
    const dim = unlit !== null && unlit[entry.placeIndex] === 1;
    entry.unlit = dim;
    if (shut !== entry.locked) {
      for (let door = entry.firstDoor; door < entry.firstDoor + entry.doorCount; door++) if (this.doors.leaves[door]!.face === DOOR_FACE.street) this.doors.setLocked(door, shut);
      entry.locked = shut;
    }
    if (entry.glowSlot !== NO_SLOT && dim !== entry.dimmed) {
      this.glows.scaleColor(entry.glowSlot, dim ? CLOSED_GLOW : 1 / CLOSED_GLOW);
      this.details.scaleLamp(entry.detailSlot, dim ? CLOSED_GLOW : 1 / CLOSED_GLOW);
      entry.dimmed = dim;
    }
    if (entry.shellSlot !== NO_SLOT && dim !== entry.shellDimmed) {
      this.shells.scaleLamp(entry.shellSlot, dim ? CLOSED_GLOW : 1 / CLOSED_GLOW);
      entry.shellDimmed = dim;
    }
  }

  /** Each TV of its built rooms shows what the people of the home on its floor watch, and is off while nobody does. */
  private showChannels(entry: Entry, channels: Uint8Array | null): void {
    for (let at = 0; at < entry.screens.length; at++) {
      const screen = entry.screens[at]!;
      const home = entry.homes[screen.level]!;
      const on = channels === null || home < 0 ? CHANNEL.off : (channels[home]! as Channel);
      if (on === screen.shown) continue;
      screen.shown = on;
      this.glows.setLight(entry.glowSlot, screen.from, screen.corners, 2, FIRST_SCREEN + on);
    }
  }

  /** The built rooms nearest the eye whose TV is on are lit by it, `TV_LIGHTS` of them. */
  private lightByTv(): void {
    let lit = 0;
    let after = -1;
    // The nearest, then the nearest of those past it: two rounds of a short list, and nothing kept between frames.
    for (let round = 0; round < TV_LIGHTS; round++) {
      let nearest = -1;
      for (let at = 0; at < this.entries.length; at++) {
        if (!this.entries[at]!.detailBuilt || at === after || !hasTvOn(this.entries[at]!.screens)) continue;
        if (nearest < 0 || this.distance[at]! < this.distance[nearest]!) nearest = at;
      }
      if (nearest < 0) break;
      after = nearest;
      const { place, screens, tvs } = this.entries[nearest]!;
      for (let tv = 0; tv < screens.length && lit < TV_LIGHTS; tv++) if (screens[tv]!.shown !== CHANNEL.off) lightRoom(lit++, tvs[tv]!, place.x, place.z, detCos(place.yaw), detSin(place.yaw), screens[tv]!.shown);
    }
    darkenRooms(lit);
  }

  private showVestibules(entry: Entry, shown: boolean): void {
    for (let door = entry.firstDoor; door < entry.firstDoor + entry.doorCount; door++) this.doors.showVestibule(door, shown);
  }

  /** Takes on `entry`'s envelope, its pieces made, or (`detail`) its furnishing, its pieces still to make (`make`); a part under way is given up. */
  private begin(entry: Entry, detail: boolean): Work {
    this.work = { entry, detail, making: null, next: PIECES_STEP_CORNERS, solid: [], glow: [], glass: [] };
    if (detail) this.work.making = detailSteps(entry.plan);
    else {
      this.left -= shellWork(entry.plan);
      Object.assign(this.work, buildShell(entry.plan));
      this.baker.begin(entry.light, this.work.solid, false);
    }
    return this.work;
  }

  /** The steps of `work`'s pieces that `left` covers, or (`whole`) every one; true once they are all made. */
  private make(work: Work, whole: boolean): boolean {
    while (work.making !== null) {
      if (!whole && this.left < work.next) return false;
      this.left -= work.next;
      const step = work.making.next();
      if (step.done === true) {
        work.making = null;
        Object.assign(work, step.value);
        this.baker.begin(work.entry.light, work.solid, true);
      } else work.next = step.value;
    }
    return true;
  }

  /** A frame's work on `work`, as far as `left` goes, or (`whole`) all it takes: its pieces, then their light; true once it is whole. */
  private advance(work: Work, whole: boolean): boolean {
    if (!this.make(work, whole)) return false;
    const lit = this.baker.step(whole ? Infinity : this.left);
    this.left -= this.baker.lit;
    return lit;
  }

  /** Entry `at`'s envelope or (`detail`) its furnishing wants to be begun: the nearest door's is, and a room's furnishing after its envelope. */
  private offer(at: number, detail: boolean): void {
    if (this.nextAt >= 0 && this.distance[at]! >= this.distance[this.nextAt]!) return;
    this.nextAt = at;
    this.nextDetail = detail;
  }

  /**
   * Entry `at`'s envelope or (`detail`) its furnishing once it is ready to pack, null until then. One part is under way at a time, and a frame does `BAKE_CORNERS_PER_FRAME` of work on it (`advance`), beginning the next with what one leaves.
   * It is offered while `wanted`, and given up if the room is hidden before it is done. A room the player's walker stands in is not waited for: both its parts are whole the same frame, since the physics
   * holds its furniture as soon as its envelope stands.
   */
  private ready(at: number, detail: boolean, wanted: boolean, view: View): Work | null {
    const entry = this.entries[at]!;
    const mine = this.work !== null && this.work.entry === entry && this.work.detail === detail;
    const inside = wanted && this.walker !== null && inFootprint(entry.place, this.walker.x, this.walker.z);
    if (!mine && !inside) {
      if (wanted) this.offer(at, detail);
      return null;
    }
    if (view === VIEW.hidden) {
      this.work = null;
      return null;
    }
    const work = (mine ? this.work : null) ?? this.begin(entry, detail);
    if (!this.advance(work, inside)) return null;
    this.work = null;
    return work;
  }

  /** The envelope: built when wanted within `SHELL_NEAR` (`ready`), dropped when hidden or past `SHELL_FAR` for the linger; true when it changed. */
  private streamShell(entry: Entry, at: number, view: View): boolean {
    const distance = this.distance[at]!;
    if (!entry.shellBuilt) {
      const built = this.ready(at, false, view === VIEW.wanted && distance < SHELL_NEAR, view);
      if (built === null) return false;
      const { place } = entry;
      entry.shellSlot = this.shells.add(built.solid, place.yaw, place.x, place.z, this.baker.light);
      entry.shellGlassSlot = this.glass.add(built.glass, place.yaw, place.x, place.z);
      entry.shellBuilt = true;
      this.shellAway[at] = 0;
      return true;
    }
    this.shellAway[at] = distance <= SHELL_FAR ? 0 : this.shellAway[at]! + this.seconds[0]!;
    if (view !== VIEW.hidden && this.shellAway[at]! < INTERIOR_LINGER) return false;
    if (this.openness[at]! > 0) {
      entry.closing = true;
      return false;
    }
    this.shells.remove(entry.shellSlot);
    this.glass.remove(entry.shellGlassSlot);
    entry.shellSlot = NO_SLOT;
    entry.shellGlassSlot = NO_SLOT;
    entry.shellBuilt = false;
    entry.shellDimmed = false;
    return true;
  }

  /** The furniture, partitions, stairs and upper floors: the envelope's rule, within `INTERIOR_NEAR` and `INTERIOR_FAR`. */
  private streamDetail(entry: Entry, at: number, view: View): boolean {
    const distance = this.distance[at]!;
    if (!entry.detailBuilt) {
      const built = this.ready(at, true, view === VIEW.wanted && distance < INTERIOR_NEAR, view);
      if (built === null) return false;
      const { place } = entry;
      entry.detailSlot = this.details.add(built.solid, place.yaw, place.x, place.z, this.baker.light);
      entry.glowSlot = this.glows.add(built.glow, place.yaw, place.x, place.z, glowStream(built.glow));
      entry.screens = screensOf(built.glow);
      entry.detailGlassSlot = this.glass.add(built.glass, place.yaw, place.x, place.z);
      entry.detailBuilt = true;
      this.detailAway[at] = 0;
      return true;
    }
    this.detailAway[at] = distance <= INTERIOR_FAR ? 0 : this.detailAway[at]! + this.seconds[0]!;
    if (view !== VIEW.hidden && this.detailAway[at]! < INTERIOR_LINGER) return false;
    if (this.openness[at]! > 0) {
      entry.closing = true;
      return false;
    }
    this.details.remove(entry.detailSlot);
    this.glows.remove(entry.glowSlot);
    this.glass.remove(entry.detailGlassSlot);
    entry.detailSlot = NO_SLOT;
    entry.glowSlot = NO_SLOT;
    entry.screens = [];
    entry.dimmed = false;
    entry.detailGlassSlot = NO_SLOT;
    entry.detailBuilt = false;
    return true;
  }

  stats(): InteriorStats {
    let vertices = 0;
    let drawCalls = 0;
    for (const packed of [this.shells, this.details, this.glows, this.glass]) {
      if (packed.vertices === 0) continue;
      drawCalls++;
      vertices += packed.vertices;
    }
    return { shells: this.entries.filter((entry) => entry.shellBuilt).length, details: this.entries.filter((entry) => entry.detailBuilt).length, vertices, drawCalls };
  }

  /** Doors standing open (or swinging) now. */
  openDoors(): number {
    return this.doors.openCount();
  }

  /** `listener` gets every solid the physics should hold (the whole list each time it changes, empty when none), for the walker. */
  onSolids(listener: SolidsListener): void {
    this.solidsListener = listener;
  }

  /** The interior around (x, z), if any, is held whole at once (the physics has its floors before the caller stands a body there), as `update` holds one a hooked body is in; `update` lets it go again when no body is. */
  holdFloorAt(x: number, z: number): void {
    const spot: PinnedSpots = { count: 1, x: Float32Array.of(x), z: Float32Array.of(z) };
    let changed = false;
    for (const entry of this.entries) {
      if (entry.solids === SOLIDS.full || !holdsPinned(entry.place, spot)) continue;
      entry.solids = SOLIDS.full;
      changed = true;
    }
    if (changed) this.solidsListener?.(this.heldSolids());
  }

  /** Whether the interior around (x, z) is built and furnished, or there is none. */
  isBuiltAt(x: number, z: number): boolean {
    let around = false;
    for (let at = 0; at < this.entries.length; at++) {
      const entry = this.entries[at]!;
      if (!inFootprint(entry.place, x, z)) continue;
      if (entry.shellBuilt && entry.detailBuilt) return true;
      around = true;
    }
    return !around;
  }

  /** Whether the room the holding cells are in is held whole: only then do their doors count for the physics. */
  private holdsStation(): boolean {
    for (let at = 0; at < this.entries.length; at++) if (this.entries[at]!.place.cells !== undefined) return this.entries[at]!.solids === SOLIDS.full;
    return false;
  }

  private heldSolids(): InteriorSolid[] {
    const rooms = this.entries.flatMap((entry) => (entry.solids === SOLIDS.full ? interiorSolids(entry.place, entry.plan) : entry.solids === SOLIDS.vestibule ? vestibuleSolids(entry.place, entry.plan) : []));
    const barred = this.holdsStation();
    return [...rooms, ...(barred ? this.cellDoors!.solids() : []), ...this.roofs.boxes()];
  }

  dispose(): void {
    darkenRooms(0);
    if (this.entries.some((entry) => entry.solids !== SOLIDS.none)) this.solidsListener?.([]);
    for (const packed of [this.shells, this.details, this.glows, this.glass]) packed.dispose();
    this.roofWorks.dispose();
    this.clubLights?.dispose();
    this.cellDoors?.dispose();
    setOpenFacades(this.builtAt, 0);
    setOpenBackDoors(this.backPositions, 0);
    setDarkFacades(this.darkPositions, 0);
    this.doors.dispose();
    this.solidMaterial.dispose();
    this.glowMaterial.dispose();
    this.glassMaterial.dispose();
    this.claimedFrom?.release(this.sightBase, this.entries.length);
    this.group.removeFromParent();
  }

  private packed(name: string, material: THREE.Material, startVertices: number): PackedMesh {
    const packed = new PackedMesh(name, material, startVertices);
    this.group.add(packed.mesh);
    return packed;
  }
}
