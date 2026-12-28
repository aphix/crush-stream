import { FACADE_FACE, alongOf, faceBands, facadeWindows, isOpenStyle, OPEN_SIDE } from "./facade-windows.ts";
import { streetDoorways } from "./interior-kinds.ts";
import { drawnHalf } from "./openworld-facade-solids.ts";
import type { Place } from "./walk-graph.ts";

/** A street door of the flats or a trade in a shop's building, its surround and its transom with it: half its width and its height (m). */
export const STREET_DOOR = { half: 0.6, height: 2.4 } as const;
/** A solid piece of wall may be this much (m) narrower than the door: the pictures' windows are measured in whole texels. */
const FIT_SLACK = 1e-3;

/** A shop's own doorway keeps this much (m) of wall for its frame on each side. */
const DOORWAY_FRAME = 0.15;

/** A window's sill and lintel reach this far (m) past its glass. */
const SILL_REACH = 0.05;

/** From and to, along a wall (m) or across a picture's bay (its share, growing to the viewer's right). */
type Span = readonly [from: number, to: number];
type Painted = { readonly bays?: number; readonly street: readonly Span[]; readonly side?: readonly Span[] };

/** What a style's picture paints below a door's height that the window table does not list (a shutter, a porch, a buttress, a drainpipe): for a style without a table, all of it, and its bays. */
const PAINTED: Readonly<Record<string, Painted | undefined>> = {
  bar: { street: [[0.28, 0.71]], side: [[0.9, 0.95]] },
  cornerstore: { street: [[0.03, 0.26]] },
  shops: { bays: 4, street: [[0.04, 0.96]], side: [[0.26, 0.74]] },
  warehouse: { bays: 4, street: [[0.13, 0.88]], side: [[0.26, 0.74]] },
  church: { bays: 2, street: [[0, 0.11], [0.37, 0.65], [0.93, 1]] },
  infill: { bays: 1, street: [[0.29, 0.46], [0.49, 0.515], [0.8, 0.97]] },
};

type Building = Pick<Place, "style" | "storeys" | "openSides" | "width" | "depth" | "interior">;

/** Where a street door stands on its building: the face (`FACADE_FACE`) and its middle along it (m), which is the plan's across on the street face and the plan's deep on a side. */
export type StreetDoor = { readonly face: number; readonly along: number };

const SIDES = [[OPEN_SIDE.plusAcross, FACADE_FACE.plusAcross], [OPEN_SIDE.minusAcross, FACADE_FACE.minusAcross]] as const;

/** What a door on `face` of `building` may not cover; null for a face nobody has looked at. */
function openingsOn(building: Building, face: (typeof FACADE_FACE)[keyof typeof FACADE_FACE]): Span[] | null {
  const { style, storeys, interior, width } = building;
  const foot = { halfWidth: drawnHalf(width), depth: 2 * drawnHalf(building.depth) };
  const isStreet = face === FACADE_FACE.street;
  const painted = PAINTED[style];
  const spans: Span[] = [];
  if (isOpenStyle(style)) {
    for (const window of facadeWindows({ style, storeys, openSides: building.openSides ?? 0, foot })) if (window.face === face && window.y0 < STREET_DOOR.height) spans.push([window.along0 - SILL_REACH, window.along1 + SILL_REACH]);
  } else if ((isStreet ? painted?.street : painted?.side) === undefined) return null;
  if (isStreet && interior !== undefined) for (const { centre, width: wide } of streetDoorways(interior, width)) spans.push([centre - wide / 2 - DOORWAY_FRAME, centre + wide / 2 + DOORWAY_FRAME]);
  const bays = isOpenStyle(style) ? faceBands(style, face, storeys).bays : painted!.bays!;
  for (const [from, to] of (isStreet ? painted?.street : painted?.side) ?? []) {
    for (let bay = 0; bay < bays; bay++) {
      const a = alongOf(face, (bay + from) / bays, foot);
      const b = alongOf(face, (bay + to) / bays, foot);
      spans.push([Math.min(a, b), Math.max(a, b)]);
    }
  }
  return spans;
}

/** The middle nearest `wanted` of a door that stands between `from` and `to` clear of `spans`, or null where the wall has no room. */
function nearestClear(spans: readonly Span[], from: number, to: number, wanted: number): number | null {
  let best: number | null = null;
  let low = from;
  for (const [start, end] of [...spans, [to, to] as const].sort((a, b) => a[0] - b[0])) {
    if (start - low >= 2 * STREET_DOOR.half - FIT_SLACK) {
      const middle = Math.min(Math.max(wanted, low + STREET_DOOR.half), start - STREET_DOOR.half);
      if (best === null || Math.abs(middle - wanted) < Math.abs(best - wanted)) best = middle;
    }
    low = Math.max(low, end);
  }
  return best;
}

/**
 * The solid wall a street door of `building` takes: on the front, nearest `wanted` (the plan's across), else on an open side, nearest the front; clear of the doors already `taken`. Null where neither has
 * room for one: whoever lives there goes in at the building's own door.
 */
export function streetDoorOf(building: Building, wanted: number, taken: readonly StreetDoor[]): StreetDoor | null {
  const open = SIDES.filter(([bit]) => ((building.openSides ?? 0) & bit) !== 0).map(([, face]) => face);
  for (const face of [FACADE_FACE.street, ...open]) {
    const spans = openingsOn(building, face);
    if (spans === null) continue;
    const others = taken.filter((door) => door.face === face).map(({ along }): Span => [along - STREET_DOOR.half, along + STREET_DOOR.half]);
    const isStreet = face === FACADE_FACE.street;
    const half = drawnHalf(building.width);
    const along = nearestClear([...spans, ...others], isStreet ? -half : 0, isStreet ? half : 2 * drawnHalf(building.depth), isStreet ? wanted : 0);
    if (along !== null) return { face, along };
  }
  return null;
}

/** Whether the flat or trade `place` in `building` has a street door of its own, and does not share the building's. */
export function hasOwnDoor(place: Pick<Place, "doorX" | "doorZ">, building: Pick<Place, "doorX" | "doorZ">): boolean {
  return place.doorX !== building.doorX || place.doorZ !== building.doorZ;
}
