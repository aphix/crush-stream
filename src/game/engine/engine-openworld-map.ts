import * as THREE from "three";
import { PLAYER_ACTORS } from "../ai/civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { clamp } from "../kernel/scalar.ts";
import { CityMarkers } from "../hud/city-markers.ts";
import type { CityPlan } from "../hud/city-plan.ts";
import { bearingOf, CITY_VIEW, CITY_VIEW_FLOATS, type CityHud, type CityPlayer, viewRow } from "../hud/city-view.ts";

/** Where a player is and the way he faces (yaw). */
type PlayerSpot = { x: number; z: number; heading: number };

type MapPorts = {
  /** The city while the open world is up, else null. */
  crowd(): CivilianCrowd | null;
  /** The drawing of the town, made the first time it is asked for. */
  plan(): CityPlan;
  camera: THREE.Camera;
  /** This machine's own player. */
  self(): number;
  /** The name of another player in the room, null where there is none. */
  nameOf(actor: number): string | null;
  /** Where player `actor` is, in a car or on foot, into `out`; false for one nobody can place just now. */
  spotOf(actor: number, out: PlayerSpot): boolean;
  /** What the camera looks at (the eye itself while it flies free), into `out`; false while it is on this machine's own player. */
  eyeOf(out: { x: number; z: number }): boolean;
};

/** The city is read this often (s): nothing a marker tells changes faster than its clock. */
const READ_SECONDS = 1;

/** A camera that looks at something within this (m) of the player is with him. */
const WITH_PLAYER = 5;

/** The senses come and go in this time (s). */
const SENSE_EASE_S = 0.2;

/** What the compass, the maps and the senses show of the open world, and the one place the player has picked to go to. */
export class CityMap {
  private readonly ports: MapPorts;
  private markers: { of: CityState; read: CityMarkers } | null = null;
  private players: readonly CityPlayer[] = [];
  private selected: string | null = null;
  /** The full map is up. */
  isOpen = false;
  /** The senses are held, and how far up they are (0 to 1): the icons in the view and what is done to the picture behind them go by the one number. */
  isSensing = false;
  sense = 0;
  private readonly clip = new THREE.Matrix4();
  private sinceRead = READ_SECONDS;
  private readonly numbers = new Float32Array(CITY_VIEW_FLOATS);
  private readonly spot: PlayerSpot = { x: 0, z: 0, heading: 0 };

  constructor(ports: MapPorts) {
    this.ports = ports;
  }

  /** Once a frame of `wallDt` s. */
  frame(wallDt: number): void {
    const crowd = this.ports.crowd();
    if (crowd === null) {
      this.markers = null;
      this.selected = null;
      this.isOpen = false;
      this.isSensing = false;
      this.sense = 0;
      this.sinceRead = READ_SECONDS;
      this.numbers.fill(0);
      return;
    }
    this.sense = clamp(this.sense + (this.isSensing ? wallDt : -wallDt) / SENSE_EASE_S, 0, 1);
    this.sinceRead += wallDt;
    if (this.markers?.of === crowd.state && this.sinceRead < READ_SECONDS) return;
    this.sinceRead = 0;
    if (this.markers?.of !== crowd.state) this.markers = { of: crowd.state, read: new CityMarkers(crowd.state) };
    const list = this.markers.read.read(crowd);
    if (this.selected !== null && !list.some(({ id }) => id === this.selected)) this.selected = null;
    if (this.companyChanged()) this.players = this.whoIsHere();
  }

  hud(): CityHud | null {
    return this.markers === null ? null : { markers: this.markers.read.list, players: this.players, selected: this.selected, open: this.isOpen, sensing: this.isSensing || this.sense > 0, plan: this.ports.plan() };
  }

  /** The full map up or away; false where there is no city to show. */
  show(up: boolean): boolean {
    if (this.markers === null) return false;
    this.isOpen = up;
    return true;
  }

  /** The next place to the east of the one picked (`by` 1) or to the west of it (-1), round the town: a pad's way to pick. */
  step(by: 1 | -1): void {
    if (this.markers === null) return;
    const list = [...this.markers.read.list].sort((a, b) => a.x - b.x || a.z - b.z);
    if (list.length === 0) return;
    const at = list.findIndex(({ id }) => id === this.selected);
    const next = at < 0 ? (by > 0 ? 0 : list.length - 1) : (at + by + list.length) % list.length;
    this.selected = list[next]!.id;
  }

  /** The marker the player wants to be led to; null for none, and for the one it already is. */
  select(id: string | null): void {
    this.selected = id === this.selected ? null : id;
  }

  private companyChanged(): boolean {
    const self = this.ports.self();
    let row = 1;
    for (let actor = 0; actor < PLAYER_ACTORS; actor++) {
      const name = actor === self ? null : this.ports.nameOf(actor);
      if (name === null) continue;
      const known = this.players[row++];
      if (known?.actor !== actor || known.name !== name) return true;
    }
    return row !== this.players.length || this.players[0]!.actor !== self;
  }

  private whoIsHere(): CityPlayer[] {
    const self = this.ports.self();
    const here: CityPlayer[] = [{ actor: self, name: "You" }];
    for (let actor = 0; actor < PLAYER_ACTORS; actor++) {
      const name = actor === self ? null : this.ports.nameOf(actor);
      if (name !== null) here.push({ actor, name });
    }
    return here;
  }

  /** The camera's projection times its view, column by column, as the senses put their icons in the view by. */
  clipNow(): ArrayLike<number> {
    const { projectionMatrix, matrixWorldInverse } = this.ports.camera;
    return this.clip.multiplyMatrices(projectionMatrix, matrixWorldInverse).elements;
  }

  /** Where everybody is now and which way the camera looks (`CITY_VIEW`): asked by the page each frame it draws them. Somebody nobody can place stays where he was last. */
  view(): Float32Array {
    const { numbers, spot } = this;
    const { elements } = this.ports.camera.matrixWorld;
    numbers[CITY_VIEW.bearing] = bearingOf(-elements[8]!, -elements[10]!);
    numbers[CITY_VIEW.sense] = this.sense;
    for (let at = 0; at < this.players.length; at++) {
      const { actor } = this.players[at]!;
      if (!this.ports.spotOf(actor, spot)) continue;
      const row = viewRow(actor);
      numbers[row + CITY_VIEW.x] = spot.x;
      numbers[row + CITY_VIEW.z] = spot.z;
      numbers[row + CITY_VIEW.turn] = bearingOf(detSin(spot.heading), detCos(spot.heading));
      numbers[row + CITY_VIEW.known] = 1;
    }
    this.viewEye();
    return numbers;
  }

  /** The middle of the minimap: the player himself, so that his arrow never trembles on it, unless the camera is away from him. */
  private viewEye(): void {
    const { numbers, spot } = this;
    const own = viewRow(this.ports.self());
    const x = numbers[own + CITY_VIEW.x]!;
    const z = numbers[own + CITY_VIEW.z]!;
    const isAway = this.ports.eyeOf(spot) && hypot2(spot.x - x, spot.z - z) > WITH_PLAYER;
    numbers[CITY_VIEW.eyeX] = isAway ? spot.x : x;
    numbers[CITY_VIEW.eyeZ] = isAway ? spot.z : z;
    numbers[CITY_VIEW.away] = isAway ? 1 : 0;
  }
}
