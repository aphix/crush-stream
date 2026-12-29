import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { createCrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { FOOT_COP_COUNT } from "../ai/openworld-crime/crime-constants.ts";
import { harness, runFor, STEP_SECONDS } from "../ai/openworld-crime/crime-fixture.test-util.ts";
import type { FootDoes } from "../ai/openworld-crime/offence-source.ts";
import { realMap } from "../ai/openworld-crime/real-map.test-util.ts";
import { BODY_KIND, BODY_POSTURE, DOING, GRASP, makeBodyFrame, makeFootRecord, readBodyFrame, writeBodyFrame } from "../net/body-codec.ts";
import { Reader, Writer } from "../net/codec.ts";
import { climbClock, onLadder } from "../world/openworld/openworld-ways-up.ts";
import { WAY } from "../world/openworld/walk-graph.ts";
import { OpenWorldLaw } from "./engine-openworld-law.ts";
import { OpenWorldPlayers } from "./openworld-players.ts";
import { OpenWorldShared } from "./openworld-shared.ts";

const real = realMap();
const CAPACITY = 400;
/** A frame of people is this old (s) at a guest between two of the host's. */
const FRAME_AGE_S = 0.1;
const GUEST = 2;

describe("given a host whose cop climbs a ladder after a player on a roof, and a guest who has heard the chase", () => {
  // mutation: sed -i 's/ out.vel\[3 \* at + 1\] = climbs.paceOf(out.id\[at\]!);/ void climbs;/' src/game/engine/engine-openworld-law.ts
  it("when the guest draws the host's frame a tenth of a second old, then the cop hangs on that ladder as high as on the host, his hands on its rungs", () => {
    const way = real.map.ways!.find(({ kind }) => kind === WAY.ladder)!;
    const host = harness([], { map: real.map, sight: real.sight, seed: 2 });
    const guest = harness([], { map: real.map, sight: real.sight, seed: 2, authority: false });
    const foot = { x: 0, z: 0 };
    const { climbs, walkers } = host.scene.foot;
    climbs.footOf(real.map.ways!.indexOf(way), foot);
    walkers.place(0, foot.x + way.outX * 4, foot.z + way.outZ * 4);
    host.scene.setFoot(true, way.topX, way.topZ, 1, 0, 0, 0, way.top);
    runFor(host, STEP_SECONDS);
    host.scene.playerFought(host.now);
    for (let step = 0; step < 300 && walkers.y[0]! < 4; step++) runFor(host, STEP_SECONDS);
    expect(host.scene.copPoses.activity[0], "control: he climbs on the host").toBe(ACTIVITY.climb);

    const frame = makeBodyFrame();
    frame.crowdTime = host.now;
    OpenWorldLaw.prototype.writePoses.call({ scene: host.scene, ports: {} } as never, frame, createCrowdPoses(CAPACITY));
    const heard = makeBodyFrame();
    const writer = new Writer(2048);
    writeBodyFrame(writer, frame);
    expect(readBodyFrame(writer.done().slice(), new Reader(), heard), "control: the guest reads the frame").toBe(true);
    guest.scene.heardPoses = true;
    const cops = guest.scene.copPoses;
    const shared = new OpenWorldShared(CAPACITY, { bodies: null, host: null, tables: [null, null, cops, null], sight: { seen: () => true }, floors: null, ports: {} as never });
    shared.poseRows(heard, BODY_KIND.cop, cops, true, host.now + FRAME_AGE_S, FRAME_AGE_S);
    guest.scene.liftHeard(guest.poses);
    runFor(host, FRAME_AGE_S);
    expect(cops.count, "control: the guest's cops").toBe(FOOT_COP_COUNT);
    expect(cops.activity[0], "he climbs").toBe(ACTIVITY.climb);
    expect(Math.abs(cops.feetY[0]! - host.scene.copPoses.feetY[0]!), "his feet from where the host has them (m)").toBeLessThan(0.06);
    expect(onLadder(way, cops.x[0]!, cops.feetY[0]!, cops.z[0]!), "on that ladder").toBe(true);
    expect(cops.activityClock[0], "his hands and feet by its rungs").toBeCloseTo(climbClock(way, cops.feetY[0]!), 4);
  });
});

describe("given a guest's machine that sends the host how he is in a cop's hands", () => {
  // mutation: sed -i 's/this.saysAt\[car\] === GRASP.pulls;/this.saysAt[car] === GRASP.held;/' src/game/engine/openworld-players.ts
  it("when he pulls, leaps or lies, then the host's law hears that and nothing else", () => {
    const players = new OpenWorldPlayers(CAPACITY);
    const does: FootDoes = { lies: false, strains: false, leaps: false, armed: false };
    const says = (seq: number, doing: number, target: number, posture: number): string => {
      players.hearFoot(GUEST, { ...makeFootRecord(), seq, doing, target, posture }, seq);
      players.doesOf(GUEST, does);
      return `${does.strains ? "pulls " : ""}${does.leaps ? "leaps " : ""}${does.lies ? "lies" : ""}`.trim();
    };
    expect(says(1, DOING.grasped, GRASP.held, BODY_POSTURE.stand), "held, still").toBe("");
    expect(says(2, DOING.grasped, GRASP.pulls, BODY_POSTURE.stand), "held, pulling").toBe("pulls");
    expect(says(3, DOING.leap, 7, BODY_POSTURE.stand), "leaping").toBe("leaps");
    expect(says(4, DOING.grasped, GRASP.pulls, BODY_POSTURE.down), "under a cop, struggling").toBe("pulls lies");
    expect(says(5, DOING.none, 0, BODY_POSTURE.getUp), "getting up").toBe("lies");
  });
});
