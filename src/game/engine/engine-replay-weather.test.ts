import { afterAll, expect, it, describe } from "vitest";
import { activeGround, setGround } from "../world/ground.ts";
import { course, makeWorld } from "../world/race-world.test-util.ts";
import { blankPoint } from "../world/track.ts";
import { agreement, recordRace } from "./replay-fidelity.test-util.ts";

const world = makeWorld();
const oval = course("oval");
const at = blankPoint();

afterAll(() => {
  world.race.exit();
  setGround(null);
});

/** Car `slot` at track distance `along` m, facing down the road or (`turn` pi) up it, at 20 m/s. */
function stand(slot: number, along: number, turn: number): void {
  oval.pointAt(along, at);
  world.cars[slot]!.spawnFacing(at.x, at.z, Math.atan2(at.tx, at.tz) + turn, 20);
}

describe("given a head-on of a race in snow", () => {
  // mutation: sed -i 's/^    ground.setFrost(lay.ice, lay.snow);/    void lay;/' src/game/engine/engine-replay.ts
  // mutation: sed -i 's/^    ground.setFrost(ice, snow);/    void ice;/' src/game/engine/engine-replay.ts
  it("when its clip is played on dry ground, then every car goes where it went, to the bit, and the ground is dry again after; played as a clip of a dry race it does not", () => {
    world.race.enter();
    oval.ground().setFrost(0, 1);
    world.race.recorder.weatherTurned("snow");
    const rec = recordRace(
      world,
      () => {
        stand(0, 40, 0);
        stand(1, 48, Math.PI);
      },
      9,
      1,
      true,
    );
    expect(rec.clip.weather, "the clip's weather").toBe("snow");
    const ground = activeGround();
    ground.setFrost(0, 0);
    const played = agreement(rec, () => world.race.resetProps());
    expect(played.steps, "steps compared").toBeGreaterThan(100);
    expect([played.pose.max, played.vel.max, played.crush.max, played.loose.max, played.wreckMismatch], "how far it strays from the race").toEqual([0, 0, 0, 0, 0]);
    expect([ground.ice, ground.snow], "what lies on the ground after").toEqual([0, 0]);
    const dry = agreement({ ...rec, clip: { ...rec.clip, weather: "clear" } }, () => world.race.resetProps());
    expect(dry.pose.max, "how far a dry replay strays (m)").toBeGreaterThan(0.01);
  });
});
