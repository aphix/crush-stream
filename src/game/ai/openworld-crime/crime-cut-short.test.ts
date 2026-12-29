import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { SUBJECT_MODE } from "./case-table.ts";
import { CAR_COME_SECONDS, CONVEY_GIVE_UP_SECONDS, PLAYER_WALKED_SECONDS, RIDE_SLACK_SECONDS } from "./crime-constants.ts";
import { harness, kerbCar, KNOCKED_OUT, runFor, runUntil, STATION_X, STEP_SECONDS, type Harness, type HarnessOptions } from "./crime-fixture.test-util.ts";
import { COP_MODE } from "./foot-cops.ts";

/** Where he stands: out of a walk's reach of the station, and in it. */
const FAR_X = 65;
const NEAR_X = 95;
/** From the blow till he is set down, with the law's own steps (s). */
const OUT_WITHIN = 2;
const car = kerbCar({ x: 52 });

/** What may hold up a player's arrest in the street: where he is cuffed, what the police have, what goes wrong at every step, and how long (s) the law lets it from the start of `from`. */
const HELD_UP: { it: string; x: number; options: HarnessOptions; stuck?: (run: Harness, cop: number) => void; from: number; limit: number }[] = [
  { it: "the police have no car and the station is far", x: FAR_X, options: {}, from: SUBJECT_MODE.escorted, limit: 0 },
  { it: "the car he waits for never comes", x: FAR_X, options: { rides: { ...car, isStill: () => false } }, from: SUBJECT_MODE.escorted, limit: CAR_COME_SECONDS },
  { it: "the ride never ends", x: FAR_X, options: { rides: car }, from: SUBJECT_MODE.boarding, limit: CONVEY_GIVE_UP_SECONDS + RIDE_SLACK_SECONDS },
  { it: "his cop cannot get on to the station", x: NEAR_X, options: {}, stuck: (run, cop) => run.scene.foot.walkers.place(cop, NEAR_X, 0), from: SUBJECT_MODE.escorted, limit: PLAYER_WALKED_SECONDS },
];

/** He stands at `x` with the police after him, a cop 25 m off. */
function wanted(x: number, options: HarnessOptions, seed: number): Harness {
  const run = harness([x - 25, 0, 0], { station: true, seed, ...options });
  run.scene.setFoot(true, x, 0, 1, 0, 0);
  runFor(run, STEP_SECONDS);
  run.scene.playerFought(run.now);
  return run;
}

describe("given the player on foot arrested in the street", () => {
  // mutation: sed -i 's/^    if (!this.law.authority || !this.arrested || this.caseIndex < 0) return false;/    if (seconds > 0) return false;/' src/game/ai/openworld-crime/player-law.ts
  it.each(HELD_UP)("when $it, then within two seconds of that stage's limit his cop has struck him down and he is at the station, once, the case closed and the cop back on patrol", ({ x, options, stuck, from, limit }) => {
    for (const seed of [1, 2, 3]) {
      const run = wanted(x, options, seed);
      const { table, cops, players } = run.scene.foot;
      const slot = 0;
      runUntil(run, 60, () => table.mode[slot] === from || run.footClimbs.length > 0);
      const cop = run.arrested[0]!.cop;
      let took = 0;
      for (; took < limit + 10 && run.footDelivered.length === 0; took += STEP_SECONDS) {
        stuck?.(run, cop);
        runFor(run, STEP_SECONDS);
      }
      expect(run.footClimbs.join(","), `seed ${seed}: struck down, once`).toBe(String(KNOCKED_OUT));
      expect(took, `seed ${seed}: seconds from the start of the stage`).toBeLessThan(limit + OUT_WITHIN);
      expect(took, `seed ${seed}: the stage had its time`).toBeGreaterThan(limit);
      expect(run.footDelivered[0]!.x, `seed ${seed}: at the station's door`).toBeCloseTo(STATION_X, 6);
      expect(run.footDelivered[0]!.letGo, `seed ${seed}: brought there`).toBe(false);
      runFor(run, 1);
      expect(run.footDelivered, `seed ${seed}: set down once`).toHaveLength(1);
      expect(players[0]!["arrested"], `seed ${seed}: in nobody's hands`).toBe(false);
      expect(cops.mode[cop], `seed ${seed}: his cop`).toBe(COP_MODE.patrol);
    }
  });
});

describe("given a guest who has heard that a cop has another player in custody", () => {
  // mutation: sed -i 's/^      if (cop >= 0 \&\& !this.isOut) this.goUnder(seconds);/      void cop;/' src/game/ai/openworld-crime/player-law.ts
  it("when he hears that the cop has struck him down, then he sees the cop strike and bend over him, and only then is that custody over; without the word it goes on", () => {
    const host = wanted(FAR_X, {}, 1);
    runUntil(host, 60, () => host.footClimbs.length > 0);
    const { cop } = host.arrested[0]!;
    const said = host.grips.at(-1)!;
    expect(`${said.actor},${said.cop}`, "the host says so by a grip of him, by that cop").toBe(`0,${cop}`);
    expect(said.seconds, "not before his arrest").toBeGreaterThanOrEqual(host.arrested[0]!.seconds);

    const guest = wanted(FAR_X, { authority: false }, 1);
    guest.scene.foot.players[0]!.hearChase(0, guest.now);
    runFor(guest, 1);
    guest.scene.foot.players[0]!.hearArrest(0, guest.now);
    runFor(guest, 5);
    const player = guest.scene.foot.players[0]!;
    expect(player["arrested"], "control: he is in custody").toBe(true);
    expect(guest.footClimbs, "control: this peer strikes nobody down itself").toHaveLength(0);
    player.hearGrip(0, guest.now);
    const seen: number[] = [];
    for (let step = 0; step < 15; step++) {
      runFor(guest, STEP_SECONDS);
      const does = guest.scene.copPoses.activity[0]!;
      if (seen.at(-1) !== does) seen.push(does);
    }
    expect(seen.join(","), "what the cop does").toBe(`${ACTIVITY.swing},${ACTIVITY.kneel}`);
    expect(player["arrested"], "till then in his hands").toBe(true);
    runFor(guest, 0.5);
    expect(player["arrested"], "then gone").toBe(false);
  });
});
