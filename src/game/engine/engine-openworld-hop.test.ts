import { describe, expect, it } from "vitest";
import { ACTIVITY, isHop } from "../ai/civilians/civilian-activity.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { harness, RESIDENTS, runFor } from "../ai/openworld-crime/crime-fixture.test-util.ts";
import { Hurdles } from "../ai/openworld-crime/hurdles.ts";
import { BODY_KIND, makeBodyFrame, readBodyFrame, writeBodyFrame } from "../net/body-codec.ts";
import { Reader, Writer } from "../net/codec.ts";
import { PREFAB } from "../world/constants.ts";
import type { PropCollider } from "../world/placements.ts";
import { OpenWorldLaw } from "./engine-openworld-law.ts";
import { OpenWorldShared } from "./openworld-shared.ts";

const RUNNER = 1;
/** A frame of people is this old (s) at a guest between two of the host's. */
const FRAME_AGE_S = 0.1;
const RAIL: PropCollider = { index: 0, prefab: PREFAB.hoopFence, body: "knock", x: 75, z: 0, yaw: 0, kind: "box", r: 0, hx: 0.05, hz: 3, mass: 8, base: 0, top: 0.85, ends: 3 };

describe("given a host whose runner and officer go over a railing, and a guest who hears of them by the poses alone", () => {
  // mutation: sed -i 's/^    if (isHop(poses.activity\[cop\]!)) hopHeard(law, poses, cop);//' src/game/ai/openworld-crime/crime-poses.ts
  // mutation: sed -i 's/crowdPoses.shown\[row\] === 1 \&\& isHop/crowdPoses.shown[row] === 2 \&\& isHop/' src/game/ai/openworld-crime/crime-poses.ts
  it("when the guest draws a frame a tenth of a second old, then each is as far over that railing as on the host, by the same clip", () => {
    const hurdles = new Hurdles([RAIL], [{}]);
    const host = harness([40, 0, 0], { hurdles });
    const guest = harness([40, 0, 0], { hurdles, authority: false });
    host.offences.x[RUNNER] = 60;
    host.offences.commitCrime(RUNNER);
    guest.scene.heardPoses = true;
    const shared = new OpenWorldShared(RESIDENTS, { bodies: null, host: null, tables: [guest.poses, null, guest.scene.copPoses, null], sight: { seen: () => true }, floors: null, ports: {} as never });
    const seen = { runner: 0, officer: 0 };
    const frame = makeBodyFrame();
    const heard = makeBodyFrame();
    for (let step = 0; step < 90; step++) {
      frame.count = frame.hidden = 0;
      frame.crowdTime = host.now;
      OpenWorldLaw.prototype.writePoses.call({ scene: host.scene, ports: {} } as never, frame, host.poses);
      const writer = new Writer(2048);
      writeBodyFrame(writer, frame);
      expect(readBodyFrame(writer.done().slice(), new Reader(), heard), "control: the guest reads the frame").toBe(true);
      runFor(host, FRAME_AGE_S);
      const pairs: [keyof typeof seen, number, CrowdPoses, CrowdPoses, number][] = [["runner", BODY_KIND.civilian, host.poses, guest.poses, RUNNER], ["officer", BODY_KIND.cop, host.scene.copPoses, guest.scene.copPoses, 0]];
      for (const [, kind, , there] of pairs) shared.poseRows(heard, kind, there, true, host.now, FRAME_AGE_S);
      guest.scene.liftHeard(guest.poses);
      for (const [who, , here, there, row] of pairs) {
        if (!isHop(here.activity[row]!) || !isHop(there.activity[row]!)) continue;
        seen[who]++;
        expect(there.activity[row], `${who}'s clip`).toBe(ACTIVITY.vault);
        expect(there.floorY[row], `the top ${who}'s hand goes to`).toBeCloseTo(here.floorY[row]!, 6);
        // By how far she has come: the clip fits the place the guest draws her at, wherever that is.
        const behind = (here.x[row]! - there.x[row]!) / 4.8;
        expect(Math.abs(here.activityClock[row]! - there.activityClock[row]! - behind), `${who}'s clip, seconds off her place`).toBeLessThan(0.03);
      }
    }
    expect(seen.runner, "tenths of a second both saw the runner over it").toBeGreaterThan(2);
    expect(seen.officer, "tenths of a second both saw the officer over it").toBeGreaterThan(2);
  });
});
