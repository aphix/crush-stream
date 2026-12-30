import { afterAll, describe, expect, it } from "vitest";
import { activeGround, setGround } from "../world/ground.ts";
import { course, makeWorld } from "../world/race-world.test-util.ts";
import { blankPoint } from "../world/track.ts";
import { agreement, recordRace } from "./replay-fidelity.test-util.ts";

const world = makeWorld();
const stunt = course("stunt");
const { path } = stunt;
/** Metres along the course at which its tunnel begins. */
const MOUTH = (path.tunnel.indexOf(1) / path.count) * stunt.length;
const at = blankPoint();

afterAll(() => {
  world.race.exit();
  setGround(null);
});

/** Car `slot` at track distance `along` m, facing down the road or (`turn` pi) up it, at 20 m/s. */
function stand(slot: number, along: number, turn: number): void {
  stunt.pointAt(along, at);
  world.cars[slot]!.spawnFacing(at.x, at.z, Math.atan2(at.tx, at.tz) + turn, 20);
}

describe("given a head-on in a tunnel's mouth while the rain turns to snow", () => {
  // mutation: sed -i 's/^    this.weather = weather;/    void weather;/' src/game/engine/engine-record.ts
  // mutation: sed -i 's/^    ground.setSlick(this.slick);/    void 0;/' src/game/engine/engine-replay.ts
  it("when its clip is played on dry ground, then it is shown in snow, every car goes where it went, to the bit, on the snow and on the tunnel's dry floor, and the ground is dry again after", () => {
    world.race.enter();
    const { recorder } = world.race;
    recorder.weatherTurned("rain");
    const rec = recordRace(
      world,
      () => {
        stunt.ground().setFrost(0, 1);
        recorder.weatherTurned("snow");
        stand(0, MOUTH - 4, 0);
        stand(1, MOUTH + 4, Math.PI);
      },
      9,
      1,
      true,
      "stunt",
    );
    expect(rec.clip.weather, "the clip's weather").toBe("snow");
    const ground = activeGround();
    ground.setFrost(0, 0);
    const played = agreement(rec, () => world.race.resetProps());
    expect(played.steps, "steps compared").toBeGreaterThan(100);
    expect([played.pose.max, played.vel.max, played.crush.max, played.loose.max, played.wreckMismatch], "how far it strays from the race").toEqual([0, 0, 0, 0, 0]);
    expect(ground.slick, "the ground's grip after").toBe(1);
  });
});
