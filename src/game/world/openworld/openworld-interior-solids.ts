import type { z } from "zod";
import { PREFAB } from "../constants.ts";
import type { TrackSchema } from "../track-schema.ts";
import { interiorEnvelope, type EnvelopeColumn } from "./interior-plan.ts";
import type { Lots } from "./openworld-layout.ts";
import { roofsOf, WALL_TOP_SHARE } from "./openworld-roofs.ts";

type Prop = NonNullable<z.input<typeof TrackSchema>["props"]>[number];

const QUARTER_TURN = Math.PI / 2;
/** Two columns whose edges are this close (m) touch. */
const TOUCH = 1e-6;
/** Decimal places a column's shared extent is keyed at when grouping the columns that can merge. */
const KEY_PLACES = 3;

/** An envelope column and how high it stands (m): into its building's roof. */
type Wall = EnvelopeColumn & { top: number };

/** A wall seen along one axis: its extent along it, and the extent across it and the height that two walls must share to merge. */
type Span = { from: number; to: number; side0: number; side1: number; top: number };

/** Spans that share both sides and their height and abut along their axis, merged into one. */
function mergeSpans(spans: readonly Span[]): Span[] {
  const groups = new Map<string, Span[]>();
  for (const span of spans) {
    const key = `${span.side0.toFixed(KEY_PLACES)}:${span.side1.toFixed(KEY_PLACES)}:${span.top.toFixed(KEY_PLACES)}`;
    groups.set(key, [...(groups.get(key) ?? []), span]);
  }
  const merged: Span[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => a.from - b.from);
    let current = { ...group[0]! };
    for (const next of group.slice(1)) {
      if (next.from - current.to <= TOUCH) current.to = Math.max(current.to, next.to);
      else {
        merged.push(current);
        current = { ...next };
      }
    }
    merged.push(current);
  }
  return merged;
}

/** Walls that share an extent and a height and abut along the other axis, merged into one: neighbours of one height share a street, a back and a party wall. */
function mergeAlong(walls: readonly Wall[], alongX: boolean): Wall[] {
  const spans = walls.map((wall): Span => (alongX ? { from: wall.x0, to: wall.x1, side0: wall.z0, side1: wall.z1, top: wall.top } : { from: wall.z0, to: wall.z1, side0: wall.x0, side1: wall.x1, top: wall.top }));
  return mergeSpans(spans).map((span): Wall => (alongX ? { x0: span.from, x1: span.to, z0: span.side0, z1: span.side1, top: span.top } : { z0: span.from, z1: span.to, x0: span.side0, x1: span.side1, top: span.top }));
}

/**
 * The walls of every enterable building as invisible-wall props: the ground floor's street, party and back walls, whole but for the doorways, each up into its own building's roof and no higher, so whoever is
 * on a lower roof beside it is free to walk there. The drawn building is a `buildingShell`, which has no collider; what is inside is handed to the physics as fixed boxes while an eye is near (`InteriorSet.onSolids`).
 */
export function interiorEnvelopeProps(lots: Pick<Lots, "buildings" | "places" | "backdropStart">): Prop[] {
  const topOf = new Map(roofsOf(lots).map((roof) => [`${roof.x},${roof.z}`, WALL_TOP_SHARE * roof.top]));
  const walls = lots.places.slice(0, lots.backdropStart).flatMap((place): Wall[] => (place.host !== undefined || (place.interior === undefined && place.sideDoor !== true) ? [] : interiorEnvelope(place).map((column) => ({ ...column, top: topOf.get(`${place.x},${place.z}`)! }))));
  return mergeAlong(mergeAlong(walls, true), false).map((wall): Prop => {
    const alongX = wall.x1 - wall.x0 > wall.z1 - wall.z0;
    const thickness = alongX ? wall.z1 - wall.z0 : wall.x1 - wall.x0;
    const length = alongX ? wall.x1 - wall.x0 : wall.z1 - wall.z0;
    return { prefab: PREFAB.invisibleWall, x: (wall.x0 + wall.x1) / 2, z: (wall.z0 + wall.z1) / 2, yaw: alongX ? QUARTER_TURN : 0, size: [thickness, wall.top, length] };
  });
}
