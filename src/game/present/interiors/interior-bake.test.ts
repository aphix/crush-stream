import { describe, expect, it } from "vitest";
import { planInterior, planKey } from "../../world/openworld/interior-plan.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { RoomBaker } from "./interior-bake.ts";
import { buildShell } from "./interior-build.ts";
import { buildDetail } from "./interior-fights.test-util.ts";
import { lightingOf } from "./interior-light.ts";
import { cornersOf, LIGHT_FLOATS } from "./interior-pack.ts";

const map = buildOpenWorldMap(layOutLots());
/** An odd number of corners a step, so steps end inside pieces and inside triangles. */
const STEP = 997;
/** FNV-1a over the bytes of a room's baked light, by plan: its envelope's and its furnishing's, as made when every corner was lit by itself against every wall. Re-pinned when a room changed (last: seats moved off counters and tables, stairs with headroom, the flats' stair hall in the corner store; a cat lies on the corner store's counter; the rowhome lost a back door that led nowhere, the office lists its lamps in another order), each time the same number one corner at a time and all in one step. */
const DIGESTS = {
  "bar:bar:11.2:15:4:2": { shell: 1254560685, detail: 1590592686 },
  "coffee:coffee:5.6:15:4:2": { shell: 2777518174, detail: 1556579522 },
  "office:office:11.2:15:4:0": { shell: 3632886357, detail: 1349805442 },
  "store:cornerstore:11.2:15:4:2:side": { shell: 3131380483, detail: 14617218 },
  "rowhome:rowbrick:5.6:15:5:2": { shell: 3695990888, detail: 659852087 },
} as const;

function fnv(floats: Float32Array): number {
  let hash = 2166136261;
  for (const byte of new Uint8Array(floats.buffer)) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
  return hash;
}

describe("given one room of each kind, its envelope and its furnishing lit one after the other by one baker", () => {
  const baker = new RoomBaker();
  for (const [key, digests] of Object.entries(DIGESTS)) {
    it(`when ${key} is lit ${STEP} corners at a time, then its light is bit for bit what lighting each corner by itself gave`, () => {
      // The house's rear wing takes windows of its back room: it is lit as it was pinned, without one.
      const plan = map.places.filter((place) => place.interior !== undefined && place.doorNode >= 0).map((place) => ({ ...place, wing: undefined })).filter((place) => planKey(place) === key).map(planInterior)[0]!;
      const room = lightingOf(plan);
      for (const part of ["shell", "detail"] as const) {
        const { solid } = part === "shell" ? buildShell(plan) : buildDetail(plan);
        const corners = solid.reduce((sum, [geometry]) => sum + cornersOf(geometry), 0);
        baker.begin(room, solid, part === "detail");
        let steps = 1;
        while (!baker.step(STEP)) steps++;
        expect(steps, `${part}: steps for ${corners} corners`).toBe(Math.ceil(corners / STEP));
        expect(fnv(baker.light.slice(0, corners * LIGHT_FLOATS)), `${part}: digest of its light`).toBe(digests[part]);
      }
    });
  }
});
