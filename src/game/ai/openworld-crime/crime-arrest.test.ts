import { describe, expect, it } from "vitest";
import { ACTIVITY, ARREST } from "../civilians/civilian-activity.ts";
import { CASE_PHASE, isHeldMode, SUBJECT_MODE } from "./case-table.ts";
import { GRIP_SECONDS } from "./crime-constants.ts";
import { COP_MODE } from "./foot-cops.ts";
import { harness, runFor, type HarnessOptions } from "./crime-fixture.test-util.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";

const CRIMINAL = 1;
/** The release is logged this long (s) before her grip would complete: inside the last grid step of it. */
const RELEASE_BEFORE_BUST_S = 0.05;

/** A crime at x = 60 with a cop standing on it: the cuffs go on at the first poll. */
function arrestRun(options: HarnessOptions = {}) {
  const run = harness([60, 0, 0], options);
  run.offences.x[CRIMINAL] = 60;
  run.offences.commitCrime(CRIMINAL);
  return run;
}

describe("an arrest is acted", () => {
  it("while the cuffs go on, the suspect has her back to the cop, who stands half behind her at her left, turned to her, both acting it", () => {
    const run = arrestRun();
    runFor(run, 1);
    const cop = run.scene.foot.table.holder[0]!;
    const cops = run.scene.copPoses;
    const yaw = run.poses.yaw[CRIMINAL]!;
    expect(run.poses.activity[CRIMINAL], "she is being cuffed").toBe(ACTIVITY.cuffing);
    expect(run.poses.activityClock[CRIMINAL], "on the grip's clock").toBeGreaterThan(0);
    expect(cops.activity[cop], "he works the cuffs").toBe(ACTIVITY.arresting);
    const dx = cops.x[cop]! - run.poses.x[CRIMINAL]!;
    const dz = cops.z[cop]! - run.poses.z[CRIMINAL]!;
    expect(dx * detSin(yaw) + dz * detCos(yaw), "ahead of her").toBeCloseTo(-ARREST.cuffBehind, 3);
    expect(dx * detCos(yaw) - dz * detSin(yaw), "to her left").toBeCloseTo(ARREST.cuffAside, 3);
    expect(cops.yaw[cop], "turned to her").toBeCloseTo(detAtan2(-dx, -dz), 3);
  });

  it("once cuffed, she is led away walking at the cop's right, then is gone from the street and the case closes", () => {
    const run = arrestRun();
    runFor(run, 3);
    const cop = run.scene.foot.table.holder[0]!;
    const cops = run.scene.copPoses;
    const yaw = cops.yaw[cop]!;
    expect(run.poses.shown[CRIMINAL], "still on the street").toBe(1);
    expect(run.poses.activity[CRIMINAL], "cuffed").toBe(ACTIVITY.cuffed);
    expect(cops.activity[cop], "he leads her").toBe(ACTIVITY.escorting);
    expect(cops.activityClock[cop], "his escort clip runs on the walk's clock").toBeGreaterThan(0.4);
    expect(run.poses.activityClock[CRIMINAL], "hers too").toBeCloseTo(cops.activityClock[cop]!, 4);
    expect(cops.speed[cop], "at a walk").toBeGreaterThan(0);
    expect(run.poses.speed[CRIMINAL], "beside him").toBeCloseTo(cops.speed[cop]!, 4);
    expect(run.poses.x[CRIMINAL], "at his right and a little ahead, across x").toBeCloseTo(cops.x[cop]! - ARREST.escortAcross * detCos(yaw) + ARREST.escortAhead * detSin(yaw), 3);
    expect(run.poses.z[CRIMINAL], "at his right and a little ahead, across z").toBeCloseTo(cops.z[cop]! + ARREST.escortAcross * detSin(yaw) + ARREST.escortAhead * detCos(yaw), 3);
    runFor(run, 7);
    expect(run.poses.shown[CRIMINAL], "gone from the street").toBe(0);
    expect(run.scene.foot.table.phase[0], "the case is closed").toBe(CASE_PHASE.free);
    expect(cops.activity[cop], "the cop is back to walking").toBe(ACTIVITY.none);
  });

  // mutation: sed -i 's/ this.ports.cuffed(resident, this.walkers.x\[walker\]!, this.walkers.z\[walker\]!);/;/' src/game/ai/openworld-crime/foot-law.ts
  it("when the cuffs are on in a city with a police station, then the host says so at once with where she stands, and nothing of her arrest yet", () => {
    const run = arrestRun({ station: true });
    runFor(run, 3);
    expect(run.scene.foot.table.mode[0], "control: she is led away").not.toBe(SUBJECT_MODE.gripped);
    expect(run.cuffeds.map((word) => word.resident).join(), "who").toBe(String(CRIMINAL));
    expect(Math.abs(run.cuffeds[0]!.x - 60), "from where she was caught (m)").toBeLessThan(1.5);
    expect(run.busts, "the arrest").toHaveLength(0);
  });
});

describe("the hook takes a cop making an arrest, and then the suspect he held", () => {
  /** An arrest begun (cuffs going on): the cop holding case 0. */
  function cuffing(options: HarnessOptions = {}) {
    const run = arrestRun(options);
    runFor(run, 1);
    return { run, cop: run.scene.foot.table.holder[0]! };
  }

  /** Whether the suspect is in a cop's hands (gripped, led, boarding, driven). */
  function inHands(run: ReturnType<typeof arrestRun>): boolean {
    const { table } = run.scene.foot;
    const slot = table.subjectOf[CRIMINAL]!;
    return slot >= 0 && isHeldMode(table.mode[slot]!);
  }

  it("when the hook takes the cop, then he keeps his feet where he stood, and the suspect he held is let go and every peer hears that she is", () => {
    const { run, cop } = cuffing();
    const spot = { x: run.scene.copPoses.x[cop]!, z: run.scene.copPoses.z[cop]! };
    expect(inHands(run), "control: she is in his hands").toBe(true);
    expect(run.scene.hookCop(cop, run.now), "taken").toBe(true);
    expect(inHands(run), "she is in no hands now").toBe(false);
    expect(run.spareds.map((word) => word.resident).join(), "whom peers hear is let go").toBe(String(CRIMINAL));
    expect([run.copDowns.length, run.scene.takeCopStrikes().length], "knocks for the wire, figures to throw").toEqual([0, 0]);
    runFor(run, 0.1);
    expect(run.scene.copPoses.shown[cop], "still there").toBe(1);
    expect(hypot2(run.scene.copPoses.x[cop]! - spot.x, run.scene.copPoses.z[cop]! - spot.z), "how far from where he stood (m)").toBeLessThan(1);
  });

  it("when a cop after her has a body that a rope holds, then he comes no nearer than it does and lays no hand on her; loose, he goes on after her from there, without a jump", () => {
    // The rope holds him 6 m from her, farther than he reaches; the others are a minute's run away.
    const run = harness([54, -400, -400]);
    run.offences.x[CRIMINAL] = 60;
    run.offences.commitCrime(CRIMINAL);
    const { foot, copPoses } = run.scene;
    const cop = 0;
    const held = { x: 54, z: 0 };
    let farthest = 0;
    for (let step = 0; step < 100; step++) {
      run.scene.keepAt(cop, held.x, 0, held.z, true, true);
      runFor(run, 0.1);
      farthest = Math.max(farthest, hypot2(foot.walkers.x[cop]! - held.x, foot.walkers.z[cop]! - held.z));
      expect(inHands(run), "taken while he hangs on the rope").toBe(false);
    }
    expect(foot.cops.mode[cop], "control: he is after her").toBe(COP_MODE.respond);
    expect(farthest, "how far his spot goes from his body (m)").toBeLessThan(1.3);
    run.scene.keepAt(cop, held.x, 0, held.z, true, false);
    let last = { x: foot.walkers.x[cop]!, z: foot.walkers.z[cop]! };
    let widest = 0;
    for (let step = 0; step < 50; step++) {
      run.scene.keepNowhere(cop);
      runFor(run, 0.1);
      widest = Math.max(widest, hypot2(foot.walkers.x[cop]! - last.x, foot.walkers.z[cop]! - last.z));
      last = { x: foot.walkers.x[cop]!, z: foot.walkers.z[cop]! };
    }
    expect(last.x - held.x, "how far he has come after her in 5 s (m)").toBeGreaterThan(15);
    expect(widest, "his longest step in a tenth of a second (m)").toBeLessThan(1);
    expect(copPoses.shown[cop], "drawn").toBe(1);
  });

  it("when the body of a cop who holds her falls, then she is let go and nobody takes her while it lies", () => {
    const { run, cop } = cuffing();
    const { walkers } = run.scene.foot;
    const at = { x: walkers.x[cop]!, z: walkers.z[cop]! };
    for (let step = 0; step < 20; step++) {
      run.scene.keepAt(cop, at.x, 0, at.z, false, true);
      runFor(run, 0.1);
      expect(inHands(run), "in his hands").toBe(false);
    }
    expect(walkers.x[cop], "he lies where his body does").toBeCloseTo(at.x, 5);
  });

  it("when the hook takes a cop who is only walking his beat, then the player has fought the law: a chase of him opens", () => {
    const run = harness([59]);
    run.scene.setFoot(true, 58, 0, 1, 0, 0);
    runFor(run, 1);
    expect(run.scene.footChaseOf({ cops: 0, hold: 0, left: 0 }), "control: no chase before the hook").toBe(false);
    expect(run.scene.hookCop(0, run.now), "taken").toBe(true);
    expect(run.scene.footChaseOf({ cops: 0, hold: 0, left: 0 }), "the chase is open").toBe(true);
  });

  it("when a client's scene is asked to hook a cop, then nothing happens", () => {
    const run = harness([59], { authority: false });
    runFor(run, 1);
    expect(run.scene.hookCop(0, run.now), "refused").toBe(false);
    expect(run.copDowns.length, "no knock raised").toBe(0);
  });

  it("when the law lets the suspect out of his hands (the hook took her), then the cuffs are off, and the offence still held against her has a cop go after her again", () => {
    const { run } = cuffing();
    expect(inHands(run), "control: she is in his hands").toBe(true);
    const lost = run.scene.stats.lost;
    run.scene.foot.spare(CRIMINAL);
    expect(run.scene.stats.lost - lost, "let go").toBe(1);
    expect(inHands(run), "out of his hands").toBe(false);
    runFor(run, 5);
    const { table } = run.scene.foot;
    expect(table.active(table.subjectOf[CRIMINAL]!), "a case after her again").toBe(true);
  });

  it("when a client's law hears the host's release of the suspect, then she is let go at that crowd second and not before, and hearing it twice lets her go once", () => {
    const { run } = cuffing({ authority: false });
    expect(inHands(run), "control: the client's law has her in his hands").toBe(true);
    const lost = run.scene.stats.lost;
    run.scene.hearSpared(CRIMINAL, run.now + 1);
    run.scene.hearSpared(CRIMINAL, run.now + 1);
    runFor(run, 0.5);
    expect(inHands(run), "not yet: the host's second has not come").toBe(true);
    runFor(run, 1);
    expect(inHands(run), "let go once the clock reaches it").toBe(false);
    expect(run.scene.stats.lost - lost, "once").toBe(1);
  });

  it("when the hook takes the suspect just before her grip completes, then she is let go though the bust completes before the law's clock reaches the release", () => {
    const { run } = cuffing();
    const { table } = run.scene.foot;
    const slot = table.subjectOf[CRIMINAL]!;
    const due = table.since[slot]! + GRIP_SECONDS - RELEASE_BEFORE_BUST_S;
    expect(due, "control: the release is still to come").toBeGreaterThan(run.now);
    run.scene.hearSpared(CRIMINAL, due);
    runFor(run, 1);
    expect(inHands(run), "she is not led off in cuffs").toBe(false);
  });

  it("when a release older than the arrest she is in is heard (a guest hears the whole log), then she is not let go", () => {
    const { run } = cuffing({ authority: false });
    expect(inHands(run), "control: she is in his hands").toBe(true);
    const lost = run.scene.stats.lost;
    run.scene.hearSpared(CRIMINAL, 0);
    runFor(run, 0.5);
    expect(inHands(run), "still in his hands").toBe(true);
    expect(run.scene.stats.lost, "nobody let go").toBe(lost);
  });

  it("when the host's release is heard again every step (the log is read whole each step), then it is not queued again: a suspect taken in hand after it would be let go every step", () => {
    const { run } = cuffing();
    const released = run.now;
    run.scene.hearSpared(CRIMINAL, released);
    runFor(run, 0.2);
    expect(inHands(run), "let go").toBe(false);
    run.scene.hearSpared(CRIMINAL, released);
    expect(run.scene["sparedDue"][CRIMINAL], "nothing waits for the clock").toBe(-1);
  });
});
