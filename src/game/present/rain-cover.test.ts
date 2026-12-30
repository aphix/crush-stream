import { describe, expect, it } from "vitest";
import { PREFAB } from "../world/constants.ts";
import { FLAT_GROUND } from "../world/ground.ts";
import { course } from "../world/race-world.test-util.ts";
import { courseCover, openCover, type RainCover } from "./rain-cover.ts";

const stunt = course("stunt");
const { path } = stunt;
const lamp = { prefab: PREFAB.lamp, x: path.x[40]!, y: path.y[40]!, z: path.z[40]!, yaw: 0, sx: 1, sy: 1, sz: 1 };
const cover = courseCover(stunt, [lamp]);

/** How brightly lamps light the rain over (x, z), a half float. */
function lampAt({ rect, texture }: RainCover, x: number, z: number): number {
  const { data, width } = texture.image as { data: Uint16Array; width: number };
  return data[2 * (Math.floor((z - rect.y) * rect.z) * width + Math.floor((x - rect.x) * rect.z)) + 1]!;
}

describe("given the stunt course from above, as the rain meets it", () => {
  // mutation: sed -i 's/roofed\[node\] === 1 ? TUNNEL_SIDE + TUNNEL_SHELL : 0/roofed[node] === 1 ? 0 : 0/' src/game/present/rain-cover.ts
  it("when the road is asked for its cover, then a driver's eye is under a roof in the tunnel, and elsewhere the rain falls on the highest road or ground there, a deck over the road too", () => {
    let indoors = 0;
    let decks = 0;
    for (let k = 0; k < path.count; k++) {
      const top = cover.topAt(path.x[k]!, path.z[k]!) - path.y[k]!;
      const isNearMouth = [-3, 3].some((by) => path.tunnel[(k + by + path.count) % path.count] !== path.tunnel[k]);
      if (isNearMouth) continue;
      if (path.tunnel[k] === 1) {
        indoors++;
        expect(top, `over the tunnel's road at sample ${k} (m)`).toBeGreaterThan(4);
      } else {
        // A square on a deck's edge is under it whole.
        const near = [-0.7, 0, 0.7].flatMap((dx) => [-0.7, 0, 0.7].map((dz) => stunt.ground().heightAt(path.x[k]! + dx, path.z[k]! + dz)));
        expect(Math.min(...near.map((height) => Math.abs(top + path.y[k]! - height))), `from the highest ground over sample ${k} (m)`).toBeLessThan(0.7);
      }
      if (path.deck[k] === 1) decks++;
    }
    expect(indoors, "samples in the tunnel").toBeGreaterThan(20);
    expect(decks, "samples on a deck").toBeGreaterThan(0);
  });

  // mutation: sed -i 's/ || prop.prefab === PREFAB.lamp) this.light/) this.light/' src/game/present/rain-cover.ts
  it("when a race lamp stands by the road, then it lights the rain round its foot and none ten metres off", () => {
    expect(lampAt(cover, lamp.x, lamp.z), "at its foot").toBeGreaterThan(0);
    expect(lampAt(cover, lamp.x, lamp.z - 10), "ten metres off").toBe(0);
  });

  // mutation: sed -i 's/    const reach = LAMP_REACH \* sy;/    const reach = LAMP_REACH;/' src/game/present/rain-cover.ts
  it("when that lamp stands there at twice the size, then it lights the rain ten metres off too", () => {
    const tall = courseCover(stunt, [{ ...lamp, sx: 2, sy: 2, sz: 2 }]);
    expect(lampAt(tall, lamp.x, lamp.z - 10), "ten metres off").toBeGreaterThan(0);
  });
});

describe("given an open arena", () => {
  it("when it is drawn from above, then its floor is the top wherever a car goes", () => {
    const arena = openCover(FLAT_GROUND, 20);
    for (const at of [-19, 0, 19]) expect(arena.topAt(at, -at), `at ${at}`).toBe(0);
    expect(arena.rect.w, "metres a red of 1 stands for").toBe(1);
  });
});
