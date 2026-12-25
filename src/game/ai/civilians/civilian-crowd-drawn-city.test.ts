import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { CHANNELS } from "../../present/civilian-anim-channels.ts";
import { PoseSmoothing } from "../../present/civilian-anim-smoothing.ts";
import type { ActivityPose } from "../../present/civilian-anim.ts";
import { hasStoop, homeFrontages } from "../../world/openworld/openworld-facade-solids.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { Stoops } from "../../world/openworld/openworld-stoops.ts";
import { RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "./civilian-constants.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";

const PEOPLE = 300;
/** A power of two, so the clock sums exactly. */
const FRAME_S = 1 / 64;
/** Long enough for some hundred people to pass a corner house, leave or climb a stoop and give way to one another. */
const SECONDS = 180;
/** The farthest (m) anyone may be drawn moved in a frame: a push made up at some 10 m/s, twice a run; 2.07 where a walker held at a corner house's stoop was let go. */
const MOST_M = 0.2;

describe("given the open world's own streets with 300 people about them", () => {
  // mutation: sed -i '/^      if (beside > 0 \&\& square) continue;/d' src/game/world/openworld/openworld-stoops.ts
  it("when three minutes of them are drawn frame by frame, then nobody jumps: each is drawn within a few steps' worth of where she was a frame before", () => {
    const city = buildOpenWorldMap(layOutLots());
    const crowd = newCrowd(city, PEOPLE);
    const stooped = city.places.filter((place) => place.doorNode >= 0 && hasStoop(place));
    crowd.stoops = new Stoops(homeFrontages(stooped), stooped.map((place) => place.doorNode));
    const { poses } = crowd;
    const smoothing = new PoseSmoothing(poses.count);
    const channels = new Float64Array(CHANNELS);
    const pose = { x: 0, z: 0, y: 0, yaw: 0, speed: 0, stride: 0, onSpur: false, turnLeft: 0 } as ActivityPose;
    const [wasX, wasZ, wasFrame] = [new Float64Array(poses.count), new Float64Array(poses.count), new Int32Array(poses.count).fill(-2)];
    let farthest = { metres: 0, who: "" };
    let drawn = 0;
    for (let frame = 1; frame <= SECONDS / FRAME_S; frame++) {
      crowd.step(frame * FRAME_S, [], true);
      smoothing.begin(frame, FRAME_S);
      for (let resident = 0; resident < poses.count; resident++) {
        if (poses.shown[resident] === 0 || crowd.state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.species] !== SPECIES.person) continue;
        Object.assign(pose, { x: poses.x[resident], z: poses.z[resident], y: poses.feetY[resident], yaw: poses.yaw[resident], speed: poses.speed[resident], stride: poses.stride[resident], onSpur: poses.onSpur[resident] === 1 });
        smoothing.walk(resident, pose);
        smoothing.apply(resident, poses.activity[resident]!, 1, channels);
        if (wasFrame[resident] === frame - 1) {
          drawn++;
          const metres = hypot2(pose.x - wasX[resident]!, pose.z - wasZ[resident]!);
          if (metres > farthest.metres) farthest = { metres, who: `resident ${resident} at ${(frame * FRAME_S).toFixed(2)} s, ${pose.x.toFixed(1)}, ${pose.z.toFixed(1)}` };
        }
        wasX[resident] = pose.x;
        wasZ[resident] = pose.z;
        wasFrame[resident] = frame;
      }
    }
    expect(drawn, "frames of people read").toBeGreaterThan(500_000);
    expect(farthest.metres, `the farthest anyone is drawn moved in a frame (m): ${farthest.who}`).toBeLessThan(MOST_M);
  });
});
