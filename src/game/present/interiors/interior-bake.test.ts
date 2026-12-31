import { describe, expect, it } from "vitest";
import { planInterior, planKey } from "../../world/openworld/interior-plan.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { RoomBaker } from "./interior-bake.ts";
import { buildShell } from "./interior-build.ts";
import { buildDetail } from "./interior-fights.test-util.ts";
import { bakeCorner, lightingOf, type RoomLight } from "./interior-light.ts";
import { cornersOf, LIGHT_FLOATS } from "./interior-pack.ts";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import type { Piece } from "../prefab-pieces.ts";

const map = buildOpenWorldMap(layOutLots());
/** An odd number of corners a step, so steps end inside pieces and inside triangles. */
const STEP = 997;
const ROOMS = ["bar:bar:11.2:15:4:2", "coffee:coffee:5.6:15:4:2", "office:office:11.2:15:4:0", "store:cornerstore:11.2:15:4:2:side", "rowhome:rowbrick:5.6:15:5:2"];

/** The light of every corner of `pieces`, each lit by itself: nothing kept from the corner before it. */
function litOneByOne(room: RoomLight, pieces: readonly Piece[], furniture: boolean): Float32Array {
  const out = new Float32Array(pieces.reduce((sum, [geometry]) => sum + cornersOf(geometry), 0) * LIGHT_FLOATS);
  let at = 0;
  for (const [geometry] of pieces) {
    const [position, normal, index] = [geometry.getAttribute("position"), geometry.getAttribute("normal"), geometry.index];
    for (let corner = 0; corner < cornersOf(geometry); corner++, at += LIGHT_FLOATS) {
      const vertex = index === null ? corner : index.getX(corner);
      room.lastWall.fill(-1);
      bakeCorner(room, position.getX(vertex), position.getY(vertex), position.getZ(vertex), normal.getX(vertex), normal.getY(vertex), normal.getZ(vertex), furniture, out, at);
    }
  }
  return out;
}

describe("given one room of each kind, its envelope and its furnishing lit one after the other by one baker", () => {
  const baker = new RoomBaker();
  it.each(ROOMS)(`when %s is lit ${STEP} corners at a time, then its light is bit for bit what lighting each corner by itself gives`, (key) => {
    const plan = planInterior(map.places.find((place) => place.interior !== undefined && place.doorNode >= 0 && planKey(place).startsWith(key))!);
    const room = lightingOf(plan);
    for (const part of ["shell", "detail"] as const) {
      const { solid } = part === "shell" ? buildShell(plan) : buildDetail(plan);
      const corners = solid.reduce((sum, [geometry]) => sum + cornersOf(geometry), 0);
      baker.begin(room, solid, part === "detail");
      let steps = 1;
      while (!baker.step(STEP)) steps++;
      expect(steps, `${part}: steps for ${corners} corners`).toBe(Math.ceil(corners / STEP));
      expect(firstMismatch(baker.light.slice(0, corners * LIGHT_FLOATS), litOneByOne(room, solid, part === "detail")), `${part}: the first float that differs`).toBeUndefined();
    }
  });
});
