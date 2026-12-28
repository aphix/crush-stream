import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { CHANNELS } from "../../present/civilian-anim-channels.ts";
import { PoseSmoothing } from "../../present/civilian-anim-smoothing.ts";
import type { ActivityPose } from "../../present/civilian-anim.ts";
import { hasStoop, homeFrontages } from "../../world/openworld/openworld-facade-solids.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { Stoops } from "../../world/openworld/openworld-stoops.ts";
import { tickAt } from "./civilian-clock.ts";
import { DECISION_HZ, LATERAL_MAX, NEED, NEVER_TICK, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "./civilian-constants.ts";
import { MAX_OFFSET } from "./civilian-crowd-constants.ts";
import { people } from "./civilian-crowd-contact.test-util.ts";
import { FRAME_SECONDS, newCrowd } from "./civilian-crowd.test-util.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { sendResidentTo } from "./civilian-plan.ts";
import { stageResident } from "./society.test-util.ts";

const city = buildOpenWorldMap(layOutLots());
const stooped = city.places.filter((place) => place.doorNode >= 0 && hasStoop(place));

/** The city's own streets and front steps with `count` people about them. */
function peopled(count: number): CivilianCrowd {
  const crowd = newCrowd(city, count);
  crowd.stoops = new Stoops(homeFrontages(stooped), stooped.map((place) => place.doorNode));
  return crowd;
}

/** Long enough for some hundred people to pass a corner house, leave or climb a stoop and give way to one another. */
const SECONDS = 180;
/** The farthest (m) anyone may be drawn moved in a frame: a push made up at some 10 m/s, twice a run; 2.07 where a walker held at a corner house's stoop was let go. */
const DRAWN_MOST_M = 0.2;
/** The farthest (m) the spot of someone on one walk, where cars and shots meet her, may move in a frame: from one side of people in her way to the other, and a step (1.25 was measured in other cities of these streets); 1.8 at that corner house. */
const SPOT_MOST_M = 2 * MAX_OFFSET + 0.1;

describe("given the open world's own streets with 300 people about them", () => {
  // mutation: sed -i '/^        if (Math.abs(toFront) > Math.abs(along)) continue;/d' src/game/world/openworld/openworld-stoops.ts
  // mutation: sed -i 's/^const PART_METRES = 4;/const PART_METRES = 40;/' src/game/ai/civilians/society-reactions.ts
  it("when three minutes of them are drawn frame by frame, then nobody jumps: each is drawn within a few steps' worth of where she was a frame before, and her own spot within a neighbour's push", () => {
    const crowd = peopled(300);
    const { poses } = crowd;
    const { ints } = crowd.state;
    const smoothing = new PoseSmoothing(poses.count);
    const channels = new Float64Array(CHANNELS);
    const pose = { x: 0, z: 0, y: 0, yaw: 0, speed: 0, stride: 0, onSpur: false, turnLeft: 0 } as ActivityPose;
    const blank = () => new Float64Array(poses.count);
    const was = { x: blank(), z: blank(), spotX: blank(), spotZ: blank(), depart: blank(), frame: blank().fill(-2) };
    const drawnFarthest = { metres: 0, who: "" };
    const spotFarthest = { metres: 0, who: "" };
    let read = 0;
    for (let frame = 1; frame <= SECONDS / FRAME_SECONDS; frame++) {
      crowd.step(frame * FRAME_SECONDS, [], true);
      smoothing.begin(frame, FRAME_SECONDS);
      for (let resident = 0; resident < poses.count; resident++) {
        const row = resident * RESIDENT_INT_STRIDE;
        if (poses.shown[resident] === 0 || ints[row + RESIDENT_INT.species] !== SPECIES.person) continue;
        const [spotX, spotZ] = [poses.x[resident]!, poses.z[resident]!];
        Object.assign(pose, { x: spotX, z: spotZ, y: poses.feetY[resident], yaw: poses.yaw[resident], speed: poses.speed[resident], stride: poses.stride[resident], onSpur: poses.onSpur[resident] === 1 });
        smoothing.walk(resident, pose);
        smoothing.apply(resident, poses.activity[resident]!, 1, channels);
        const depart = ints[row + RESIDENT_INT.departTick]!;
        if (was.frame[resident] === frame - 1) {
          read++;
          const who = `resident ${resident} at ${(frame * FRAME_SECONDS).toFixed(2)} s, ${spotX.toFixed(1)}, ${spotZ.toFixed(1)}`;
          const drawn = hypot2(pose.x - was.x[resident]!, pose.z - was.z[resident]!);
          if (drawn > drawnFarthest.metres) Object.assign(drawnFarthest, { metres: drawn, who });
          const spot = hypot2(spotX - was.spotX[resident]!, spotZ - was.spotZ[resident]!);
          if (was.depart[resident] === depart && spot > spotFarthest.metres) Object.assign(spotFarthest, { metres: spot, who });
        }
        was.x[resident] = pose.x;
        was.z[resident] = pose.z;
        was.spotX[resident] = spotX;
        was.spotZ[resident] = spotZ;
        was.depart[resident] = depart;
        was.frame[resident] = frame;
      }
    }
    expect(read, "frames of people read").toBeGreaterThan(500_000);
    expect(drawnFarthest.metres, `the farthest anyone is drawn moved in a frame (m): ${drawnFarthest.who}`).toBeLessThan(DRAWN_MOST_M);
    expect(spotFarthest.metres, `the farthest anyone's own spot moves in a frame of one walk (m): ${spotFarthest.who}`).toBeLessThan(SPOT_MOST_M);
  });
});

describe("given one person alone in those streets, who keeps to one side of the walk", () => {
  /** Neighbours this near (m), one to each side: a short walk down her steps, along the front and up theirs. */
  const [NEAREST, FARTHEST] = [8, 30];
  /** The most she may move in a frame, in steps at her pace: brisk where the steps lead her out to the walk's line. */
  const MOST_STEPS = 2.5;

  // mutation: sed -i 's/ this.stoops.leadOut(.*/ ;/' src/game/ai/civilians/civilian-crowd.ts
  it("when she walks from her rowhome to her neighbours' on either side and home again, then no frame moves her more than two and a half steps' worth, down her steps and up theirs", () => {
    const crowd = peopled(60);
    const { state, poses } = crowd;
    const [person] = people(crowd, 1, true) as [number];
    for (let other = 0; other < state.capacity; other++) if (other !== person) state.ints[other * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] = 0;
    const row = person * RESIDENT_INT_STRIDE;
    let seconds = FRAME_SECONDS;
    let walks = 0;
    let farthest = { steps: 0, who: "" };
    crowd.step(seconds, [], true);
    for (const home of stooped.filter((_, at) => at % 9 === 0)) {
      const near = stooped.filter((other) => {
        const apart = hypot2(other.doorX - home.doorX, other.doorZ - home.doorZ);
        return apart > NEAREST && apart < FARTHEST;
      });
      const next = [near[0], near[near.length - 1]].filter((place) => place !== undefined);
      for (const [other, lateral] of next.flatMap((place) => [[place, -LATERAL_MAX], [place, LATERAL_MAX]] as const)) {
        for (const [from, to] of [[home, other], [other, home]] as const) {
          const tick = tickAt(seconds) + 1;
          stageResident(state, person, { place: city.places.indexOf(from), home: city.places.indexOf(home), tick, nextDecision: NEVER_TICK });
          state.floats[person * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral] = lateral;
          expect(sendResidentTo(state, person, tick, city.places.indexOf(to), NEED.social, 10_000), "control: a walk there exists").toBe(true);
          const step = state.floats[person * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]! * FRAME_SECONDS;
          let was: [x: number, z: number] | null = null;
          for (const end = state.ints[row + RESIDENT_INT.arriveTick]! / DECISION_HZ; seconds < end; ) {
            seconds += FRAME_SECONDS;
            crowd.step(seconds, [], true);
            if (poses.shown[person] === 0) {
              was = null;
              continue;
            }
            const [x, z] = [poses.x[person]!, poses.z[person]!];
            const steps = was === null ? 0 : hypot2(x - was[0], z - was[1]) / step;
            if (steps > farthest.steps) farthest = { steps, who: `from ${from.name} to ${to.name} on side ${lateral}, at ${x.toFixed(2)}, ${z.toFixed(2)}` };
            was = [x, z];
          }
          walks++;
        }
      }
    }
    expect(walks, "walks").toBeGreaterThan(20);
    expect(farthest.steps, `the farthest she moves in a frame, in steps at her pace: ${farthest.who}`).toBeLessThan(MOST_STEPS);
  });
});
