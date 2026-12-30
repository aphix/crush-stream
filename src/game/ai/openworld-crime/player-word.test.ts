import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { CASE_PHASE } from "./case-table.ts";
import { harness, runFor, runUntil, type HarnessOptions } from "./crime-fixture.test-util.ts";
import { COP_MODE } from "./foot-cops.ts";

const PLAYER_X = 65;
/** Longer than a cop comes for, says his piece and looks him over. */
const LONG_SECONDS = 35;

/** The player stands in the street at x = 65, talked of or not, a cop at x = 40 who sees him, the signals with him. */
function talkedOf(options: HarnessOptions = {}, isTalkedOf = true) {
  const run = harness([40, 0, 0], options);
  run.signals.against = false;
  run.offences.talkedOfPlayer = isTalkedOf ? 0 : -1;
  run.scene.setFoot(true, PLAYER_X, 0, 1, 0, 0);
  return run;
}
const gap = (run: ReturnType<typeof talkedOf>): number => Math.abs(run.scene.foot.walkers.x[0]! - PLAYER_X);

describe("given a player on foot the police were told of over a rumor", () => {
  // mutation: sed -i 's/^      this.words\[actor\]!.poll(this.seconds);//' src/game/ai/openworld-crime/foot-law.ts
  // mutation: sed -i 's/ || !law.source.askedPlayer(actor)) return;/) return;/' src/game/ai/openworld-crime/player-word.ts
  it("when a cop sees him, then the cop walks up, says so once, and is back on his beat: no chase and no arrest; one nobody talks of is left alone", () => {
    const run = talkedOf();
    runUntil(run, LONG_SECONDS, () => run.playerAskeds.length > 0);
    expect(run.playerAskeds.map(({ actor, cop }) => `cop ${cop} to player ${actor}`).join()).toBe("cop 0 to player 0");
    expect(gap(run), "metres from him when he says it").toBeLessThan(2.5);
    runFor(run, 2);
    expect(run.poses, "drawn").toBeDefined();
    expect(run.scene.copPoses.activity[0], "what he does then").toBe(ACTIVITY.talk);
    runFor(run, LONG_SECONDS);
    expect(run.scene.foot.cops.mode[0], "he is on his beat again").toBe(COP_MODE.patrol);
    expect(run.scene.foot.table.phase.every((phase) => phase === CASE_PHASE.free), "no case left open").toBe(true);
    expect([run.playerAskeds.length, run.chased.length, run.footBusts.length].join(), "words, chases, arrests").toBe("1,0,0");
    const other = talkedOf({}, false);
    runFor(other, LONG_SECONDS);
    expect(other.playerAskeds.length, "nobody talks of him").toBe(0);
  });

  // mutation: sed -i 's/if (cop < 0 || !this.isOpenToIt() || /if (cop < 0 || /' src/game/ai/openworld-crime/player-word.ts
  it("when he gets into a car as the cop comes, then the cop lets it be and says nothing", () => {
    const run = talkedOf();
    runUntil(run, LONG_SECONDS, () => run.scene.foot.cops.mode[0] === COP_MODE.respond);
    run.scene.setFoot(false, PLAYER_X, 0, 1, 0, 0);
    runFor(run, 1);
    expect(run.scene.foot.cops.mode[0]).toBe(COP_MODE.patrol);
    expect(run.playerAskeds.length).toBe(0);
  });

  // mutation: sed -i 's/ : seconds - this.beganAt > COMES_SECONDS)) {/ : false)) {/' src/game/ai/openworld-crime/player-word.ts
  it("when he keeps walking away faster than the cop comes, then the cop gives up", () => {
    const run = talkedOf();
    runUntil(run, LONG_SECONDS, () => run.scene.foot.cops.mode[0] === COP_MODE.respond);
    let most = 0;
    for (let second = 0; second < 30 && run.scene.foot.cops.mode[0] === COP_MODE.respond; second++) {
      run.scene.setFoot(true, run.scene.foot.walkers.x[0]! + 12, 0, 1, 0, 3);
      runFor(run, 1);
      most = second;
    }
    expect(run.scene.foot.cops.mode[0], "after half a minute").toBe(COP_MODE.patrol);
    expect(most, "control: he came after him for a while").toBeGreaterThan(20);
    expect(run.playerAskeds.length).toBe(0);
  });

  // mutation: sed -i 's/if (!law.authority || this.caseIndex >= 0/if (this.caseIndex >= 0/' src/game/ai/openworld-crime/player-word.ts
  it("when the machine is a guest's, then no cop is sent: he sees the host's", () => {
    const run = talkedOf({ authority: false });
    runFor(run, 3);
    expect(run.scene.foot.cops.mode[0]).toBe(COP_MODE.patrol);
  });
});
