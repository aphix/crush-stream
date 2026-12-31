import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { type FacadeWindow, FACADE_FACE, facadeWindows, isOpenStyle, OPEN_SIDE, paintedWindows } from "./facade-windows.ts";
import { buildingHeight, storeysOfHeight } from "./interior-kinds.ts";
import { bayOutline, bayStackOf, drawnHalf, hasStoop } from "./openworld-facade-solids.ts";
import { wingOf } from "./openworld-lots.ts";
import type { Place } from "./walk-graph.ts";

/** Numbers a pane: from and to along its wall, and up from the ground (m). */
const PANE = 4;
/** The frame round a bay's glass (m). */
const BAY_FRAME = 0.08;
/** What is this near (m) to a wall's plane is at that wall, and what meets it this near (m) to a pane's edge meets the pane. */
const AT_WALL = 0.3;
const PANE_EDGE = 0.05;
/** A shot from inside a house leaves by its bay at most this far (m) behind the wall it would else have met. */
const BAY_DEEP = 1.6;

/**
 * A flat wall with windows in a building's own frame (deep: toward its street, across: along its front): a point of its foot, the unit way along it and the way it looks out, how far it goes (from
 * `from` to `to` along that way) and up (m), and its panes (`PANE` each). A `proud` one stands out of the building's box: a
 * bay's side or a rear wing's; a bay is open to the room behind it (`bay`).
 */
type GlazedWall = {
  readonly deep: number;
  readonly across: number;
  readonly alongDeep: number;
  readonly alongAcross: number;
  readonly outDeep: number;
  readonly outAcross: number;
  readonly from: number;
  readonly to: number;
  readonly top: number;
  readonly proud: boolean;
  readonly bay: boolean;
  readonly panes: Float64Array;
};

/** The four walls of a box whose street wall stands at `deep`, its middle at `across`, with `windows` measured as the facade's are: across on the street and the back, in from the street wall on a side. */
function boxWalls(deep: number, across: number, size: { width: number; depth: number; top: number }, windows: readonly FacadeWindow[], proud: boolean): GlazedWall[] {
  const { width, depth, top } = size;
  const panesOf = (face: number): Float64Array => Float64Array.from(windows.filter((window) => window.face === face).flatMap(({ along0, along1, y0, y1 }) => [along0, along1, y0, y1]));
  const front = { across, alongDeep: 0, alongAcross: 1, outAcross: 0, from: -width / 2, to: width / 2, top, proud, bay: false };
  const side = { deep, alongDeep: -1, alongAcross: 0, outDeep: 0, from: 0, to: depth, top, proud, bay: false };
  return [
    { ...front, deep, outDeep: 1, panes: panesOf(FACADE_FACE.street) },
    { ...front, deep: deep - depth, outDeep: -1, panes: panesOf(FACADE_FACE.back) },
    { ...side, across: across + width / 2, outAcross: 1, panes: panesOf(FACADE_FACE.plusAcross) },
    { ...side, across: across - width / 2, outAcross: -1, panes: panesOf(FACADE_FACE.minusAcross) },
  ];
}

/** The three sides of a rowhome's bay stack: a window on each over every floor. */
function bayWalls(place: Place): GlazedWall[] {
  const { floors, top } = bayStackOf(place.storeys);
  const corners = bayOutline();
  const front = drawnHalf(place.depth);
  return corners.slice(1).map((to, at) => {
    const corner = corners[at]!;
    const length = hypot2(to.out - corner.out, to.across - corner.across);
    const alongDeep = (to.out - corner.out) / length;
    const alongAcross = (to.across - corner.across) / length;
    const panes = Float64Array.from(floors.flatMap(({ sill, head }) => [BAY_FRAME, length - BAY_FRAME, sill, head]));
    return { deep: front + corner.out, across: corner.across, alongDeep, alongAcross, outDeep: alongAcross, outAcross: -alongDeep, from: 0, to: length, top, proud: true, bay: true, panes };
  });
}

/** The walls of the wing behind a house. */
function wingWalls(place: Place, side: 1 | -1): GlazedWall[] {
  const wing = wingOf(place, side);
  const width = 2 * drawnHalf(wing.width);
  const depth = 2 * drawnHalf(wing.depth);
  const storeys = storeysOfHeight(wing.height, false);
  const scale = wing.height / buildingHeight(storeys, false);
  const windows = facadeWindows({ style: place.style, storeys, openSides: OPEN_SIDE.plusAcross | OPEN_SIDE.minusAcross, foot: { halfWidth: width / 2, depth } });
  const drawn = windows.map((window) => ({ ...window, y0: window.y0 * scale, y1: window.y1 * scale }));
  return boxWalls(wing.deep + depth / 2, wing.across, { width, depth, top: wing.height }, drawn, true);
}

/** Every window drawn on `place`'s own four walls, whether there is a room behind it or not. */
function windowsOn(place: Place): FacadeWindow[] {
  const drawn = { style: place.style, storeys: place.storeys, openSides: place.openSides ?? 0, foot: { halfWidth: drawnHalf(place.width), depth: 2 * drawnHalf(place.depth) } };
  return isOpenStyle(place.style) ? facadeWindows(drawn) : paintedWindows(drawn);
}

function wallsOf(place: Place): readonly GlazedWall[] {
  // Where it is drawn: a hand's breadth inside the box a ray meets.
  const box = boxWalls(drawnHalf(place.depth), 0, { width: 2 * drawnHalf(place.width), depth: 2 * drawnHalf(place.depth), top: Infinity }, windowsOn(place), false);
  const isRowhome = hasStoop(place) && place.onRowhomeRoof !== true;
  return [...box, ...(isRowhome ? bayWalls(place) : []), ...(place.wing === undefined ? [] : wingWalls(place, place.wing))];
}

/** A look, a shot or a ball's way: where it is and the unit way it goes. */
type Ray = { readonly eyeX: number; readonly eyeY: number; readonly eyeZ: number; readonly dirX: number; readonly dirY: number; readonly dirZ: number };
/** What a ray has met: the place (-1: none) and how far (m) off. */
type Met = { index: number; along: number };

/** The glazed walls of the city's houses and shops, each place's worked out the first time something comes near it. */
export class Glazing {
  private readonly places: readonly Place[];
  private readonly walls: (readonly GlazedWall[] | undefined)[];
  private readonly standing: Int32Array;
  /** Cosine and sine of each place's yaw. */
  private readonly turns: Float64Array;
  /** The unit way (x, z) the wall `meet` or `paneAt` found looks out: 0, 0 when `meet` left what was met before alone. And how far (m) before its pane's plane the point given to `paneAt` was. */
  outX = 0;
  outZ = 0;
  before = 0;

  constructor(places: readonly Place[]) {
    this.places = places;
    this.walls = places.map(() => undefined);
    this.turns = Float64Array.from(places.flatMap(({ yaw }) => [detCos(yaw), detSin(yaw)]));
    this.standing = Int32Array.from(places.keys()).filter((place) => places[place]!.doorNode >= 0 && places[place]!.host === undefined && places[place]!.style !== "");
  }

  wallsOf(place: number): readonly GlazedWall[] {
    return (this.walls[place] ??= wallsOf(this.places[place]!));
  }

  /**
   * `wall`, what `ray` meets first of the buildings' boxes within `reach` m, corrected by the bays and rear wings that stand out of them: one of those met sooner takes its place, and a ray that would leave a house through the
   * wall behind its bay goes on to the bay's own. Allocates nothing.
   */
  meet(ray: Ray, reach: number, wall: Met): void {
    this.outX = 0;
    this.outZ = 0;
    const flat = ray.dirX * ray.dirX + ray.dirZ * ray.dirZ;
    const within = Math.min(reach, wall.along);
    const left = wall.index;
    for (let at = 0; at < this.standing.length; at++) {
      const place = this.standing[at]!;
      const { x, z, depth, width } = this.places[place]!;
      const fromX = ray.eyeX - x;
      const fromZ = ray.eyeZ - z;
      const nearest = flat > 0 ? Math.max(0, Math.min(within, -(fromX * ray.dirX + fromZ * ray.dirZ) / flat)) : 0;
      // A wing reaches as far behind a house as the house's own corner is from its middle.
      const near = depth / 2 + width;
      const gapX = fromX + nearest * ray.dirX;
      const gapZ = fromZ + nearest * ray.dirZ;
      if (gapX * gapX + gapZ * gapZ > near * near) continue;
      const cos = this.turns[2 * place]!;
      const sin = this.turns[2 * place + 1]!;
      const deep = fromX * cos - fromZ * sin;
      const across = fromX * sin + fromZ * cos;
      const wayDeep = ray.dirX * cos - ray.dirZ * sin;
      const wayAcross = ray.dirX * sin + ray.dirZ * cos;
      const walls = this.wallsOf(place);
      for (let k = 0; k < walls.length; k++) {
        const side = walls[k]!;
        if (!side.proud) continue;
        const into = wayDeep * side.outDeep + wayAcross * side.outAcross;
        if (into === 0 || (into > 0 && (place !== left || !side.bay))) continue;
        const along = ((side.deep - deep) * side.outDeep + (side.across - across) * side.outAcross) / into;
        if (into < 0 ? along < 0 || along >= Math.min(reach, wall.along) : along <= wall.along || along > Math.min(reach, wall.along + BAY_DEEP)) continue;
        const y = ray.eyeY + along * ray.dirY;
        const on = (deep + along * wayDeep - side.deep) * side.alongDeep + (across + along * wayAcross - side.across) * side.alongAcross;
        if (y < 0 || y > side.top || on < side.from || on > side.to) continue;
        wall.index = place;
        wall.along = along;
        this.outX = side.outDeep * cos + side.outAcross * sin;
        this.outZ = side.outAcross * cos - side.outDeep * sin;
      }
    }
  }

  /** Whether there is a pane of `place` at (x, y, z), a point of its walls; the way it looks out then in `outX`, `outZ`, and how far before its plane that is in `before`. */
  paneAt(place: number, x: number, y: number, z: number): boolean {
    const { x: placeX, z: placeZ } = this.places[place]!;
    const cos = this.turns[2 * place]!;
    const sin = this.turns[2 * place + 1]!;
    const deep = (x - placeX) * cos - (z - placeZ) * sin;
    const across = (x - placeX) * sin + (z - placeZ) * cos;
    const walls = this.wallsOf(place);
    let nearest = AT_WALL;
    for (let k = 0; k < walls.length; k++) {
      const side = walls[k]!;
      const before = (deep - side.deep) * side.outDeep + (across - side.across) * side.outAcross;
      const off = Math.abs(before);
      if (off >= nearest) continue;
      const on = (deep - side.deep) * side.alongDeep + (across - side.across) * side.alongAcross;
      for (let pane = 0; pane < side.panes.length; pane += PANE) {
        if (on < side.panes[pane]! - PANE_EDGE || on > side.panes[pane + 1]! + PANE_EDGE || y < side.panes[pane + 2]! - PANE_EDGE || y > side.panes[pane + 3]! + PANE_EDGE) continue;
        nearest = off;
        this.before = before;
        this.outX = side.outDeep * cos + side.outAcross * sin;
        this.outZ = side.outAcross * cos - side.outDeep * sin;
        break;
      }
    }
    return nearest < AT_WALL;
  }

  /** The middle of each of `place`'s panes (x, y, z) and the unit way it looks out (x, z), five numbers each. */
  middlesOf(place: number): Float64Array {
    const { x, z } = this.places[place]!;
    const cos = this.turns[2 * place]!;
    const sin = this.turns[2 * place + 1]!;
    const out: number[] = [];
    for (const side of this.wallsOf(place)) {
      for (let pane = 0; pane < side.panes.length; pane += PANE) {
        const on = (side.panes[pane]! + side.panes[pane + 1]!) / 2;
        const deep = side.deep + on * side.alongDeep;
        const across = side.across + on * side.alongAcross;
        out.push(x + deep * cos + across * sin, (side.panes[pane + 2]! + side.panes[pane + 3]!) / 2, z - deep * sin + across * cos, side.outDeep * cos + side.outAcross * sin, side.outAcross * cos - side.outDeep * sin);
      }
    }
    return Float64Array.from(out);
  }
}
