import { insidePlace } from "../ai/civilians/civilian-look.ts";
import { sightSolids } from "../world/openworld/interior-plan.ts";
import type { OpenWorldMap } from "../world/openworld/walk-graph.ts";
import { occluder, type Occluder } from "./spectate-cam.ts";

/** Whoever stands less than this (m) under the top of a building's solids is on its roof, not in a room. */
const ROOF = 0.5;
const NONE: readonly Occluder[] = [];

/** What hides somebody in a building from an eye: its inner and outer walls, floors, stairs and furniture, made the first time the camera asks about the building. */
export class RoomSolids {
  private readonly map: OpenWorldMap;
  /** Per place whose footprint was asked about, the solids of every room on it. */
  private readonly made = new Map<number, readonly Occluder[]>();

  constructor(map: OpenWorldMap) {
    this.map = map;
  }

  /** The solids of the building (x, y, z) is in; none in the open or on a roof. */
  at(x: number, y: number, z: number): readonly Occluder[] {
    const { places } = this.map;
    for (let place = 0; place < places.length; place++) {
      if (places[place]!.interior === undefined || !insidePlace(this.map, place, x, z)) continue;
      const solids = this.made.get(place) ?? this.make(place);
      let top = -Infinity;
      for (let at = 0; at < solids.length; at++) top = Math.max(top, solids[at]!.y1);
      return y < top - ROOF ? solids : NONE;
    }
    return NONE;
  }

  private make(first: number): readonly Occluder[] {
    const { places } = this.map;
    const { x, z } = places[first]!;
    const solids = places
      .filter((place) => place.interior !== undefined && place.x === x && place.z === z)
      .flatMap(sightSolids)
      .map((box) => occluder((box.x0 + box.x1) / 2, (box.z0 + box.z1) / 2, 0, (box.x1 - box.x0) / 2, (box.z1 - box.z0) / 2, false, box.y0, box.y1));
    this.made.set(first, solids);
    return solids;
  }
}
