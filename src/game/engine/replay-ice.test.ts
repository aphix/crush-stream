import { afterAll, describe, expect, it } from "vitest";
import city from "../world/tracks/city.json" with { type: "json" };
import { activeGround, setGround } from "../world/ground.ts";
import { makeWorld } from "../world/race-world.test-util.ts";
import { blankPoint, Track } from "../world/track.ts";
import { agreement, recordField } from "./replay-fidelity.test-util.ts";

/** Race time (s) a head-on is staged on the ice at, the time some of the ice melts at, and the time the run ends at. */
const STAGED_AT_S = 4;
const MELTS_AT_S = 5;
const ENDS_AT_S = 9;
const HEAD_ON_MPS = 20;

describe("given a race on an iced course, a head-on in it and some of the ice gone a second later", () => {
  afterAll(() => setGround(null));

  // mutation: sed -i 's/, (inp\[o + 3\]! & 32) !== 0);/);/' src/game/engine/engine-replay.ts
  // mutation: sed -i 's/^    ground.setSlick(this.slick);//' src/game/engine/engine-replay.ts
  // mutation: sed -i 's/^    if (slick !== this.slick) this.slickLog.push({ step: this.step, slick });//' src/game/engine/engine-record.ts
  it("when its clip is played by a viewer whose ground is dry, then every car drives as it did, to the bit, and his ground is dry again after it", () => {
    const w = makeWorld();
    w.race.enter();
    const r = w.race;
    r.enter();
    let staged = false;
    const [rec] = recordField(w, {
      options: { trackId: "city", laps: 1, aiCount: 5, noReset: false, aggression: 1 },
      seed: 5,
      maxFrames: 1500,
      done: () => r.time >= ENDS_AT_S,
      before: () => {
        activeGround().setFrost(r.time < MELTS_AT_S ? 1 : 0.6, 0);
        if (staged || r.time < STAGED_AT_S) return;
        staged = true;
        const track = new Track(city);
        const at = blankPoint();
        for (const [car, s, turn] of [[2, 150, 0], [3, 158, Math.PI]] as const) {
          track.pointAt(s, at);
          w.cars[car]!.spawnFacing(at.x, at.z, Math.atan2(at.tx, at.tz) + turn, HEAD_ON_MPS);
        }
      },
    });
    const { clip } = rec!;
    expect(clip.slick, "the clip opens on the ice").toBe(0.25);
    expect(clip.slicks, "and has the melting").toHaveLength(1);
    expect(clip.inputs.some((byte, k) => k % 4 === 3 && (byte & 32) !== 0), "somebody drove with a light foot").toBe(true);
    activeGround().setFrost(0, 0);
    const a = agreement(rec!, () => r.resetProps());
    expect(a.steps, "steps compared").toBeGreaterThan(500);
    expect([a.pose.max, a.vel.max, a.crush.max], "worst pose (m), speed (m/s) and crush (m)").toEqual([0, 0, 0]);
    expect(activeGround().slick, "his own ground").toBe(1);
  });
});
