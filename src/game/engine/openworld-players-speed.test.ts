import { describe, expect, it } from "vitest";
import { carWithLoose } from "../contact/loose-body.test-util.ts";
import { BODY_FLAG, BODY_POSTURE, makeBodyFrame, makeFootRecord } from "../net/body-codec.ts";
import { RUN_DOWN, runDownBy } from "../scenes/figure-strike.ts";
import { OpenWorldPlayers } from "./openworld-players.ts";

const HOST = 0;
const GUEST = 1;
const CAPACITY = 8;
/** The wall seconds between two of a guest's foot messages (a 15 Hz message), and the metres he sprints between them (7 m/s). */
const STEP_S = 1 / 15;
const SPRINT_STEP_M = 7 * STEP_S;

/** Guest `GUEST`'s foot record `n` heard at wall second `n` steps: he runs along +x, and reports `reportedVx` as his velocity. */
function heard(players: OpenWorldPlayers, n: number, reportedVx: number): void {
  const foot = makeFootRecord();
  foot.seq = n;
  foot.x = SPRINT_STEP_M * n;
  foot.vx = reportedVx;
  foot.crowdTime = n * STEP_S;
  foot.posture = BODY_POSTURE.stand;
  players.hearFoot(GUEST, foot, n * STEP_S);
}

/** Records heard before a speed is seen: the host measures over a quarter second, four 15 Hz steps and one more. */
const RECORDS_FOR_A_SPEED = 6;

/** Whether the host's record says the guest standing at the origin is struck, a step after the `off` of a car parked far away reached him at a popped wheel's leave speed. */
function struckBy(off: "wheel" | "doorL"): boolean {
  const players = new OpenWorldPlayers(CAPACITY);
  const foot = makeFootRecord();
  foot.y = 1;
  foot.posture = BODY_POSTURE.stand;
  players.hearFoot(GUEST, foot, 0);
  const { car, throwAt } = carWithLoose(40, 40, off);
  throwAt(0, 0);
  expect(runDownBy(car, 0, 0, 0), "control: it knocks a standing man down there").toBe(RUN_DOWN.byPart);
  players.step([car], HOST, 0, 0, null);
  const frame = makeBodyFrame();
  players.writeRecords(frame, HOST, null, 0, null);
  expect(frame.count, "control: records of players on foot").toBe(1);
  return (frame.state[0]! & BODY_FLAG.struck) !== 0;
}

describe("given a guest standing in the host's street", () => {
  it("when a wheel popped off a car of the host's reaches him, then the host's record strikes him: his own machine only draws that wheel", () => {
    expect(struckBy("wheel"), "struck").toBe(true);
  });

  it("when a torn door reaches him, then the host's record does not strike him: his own machine's copy of the door does", () => {
    expect(struckBy("doorL"), "struck").toBe(false);
  });
});

describe("given a guest on foot whose positions move 7 m/s along the host's clock", () => {
  it("when he reports a velocity of 0, then the host's seen speed of him is still 7 m/s once a quarter second of his records is heard; after his first record it is 0", () => {
    const players = new OpenWorldPlayers(CAPACITY);
    heard(players, 1, 0);
    expect(players.seenSpeedOf(GUEST), "after one record (m/s)").toBe(0);
    for (let n = 2; n <= RECORDS_FOR_A_SPEED; n++) heard(players, n, 0);
    expect(players.seenSpeedOf(GUEST), "his seen speed (m/s)").toBeCloseTo(7, 3);
  });

  it("when every record of his is sent twice, the copy a millisecond later with a new number and the same place, then his seen speed is still 7 m/s", () => {
    const players = new OpenWorldPlayers(CAPACITY);
    for (let n = 1; n <= 2 * RECORDS_FOR_A_SPEED; n++) {
      const foot = makeFootRecord();
      foot.seq = 2 * n;
      foot.x = SPRINT_STEP_M * n;
      foot.posture = BODY_POSTURE.stand;
      players.hearFoot(GUEST, foot, n * STEP_S);
      foot.seq = 2 * n + 1;
      players.hearFoot(GUEST, foot, n * STEP_S + 0.001);
    }
    expect(players.seenSpeedOf(GUEST), "his seen speed (m/s)").toBeCloseTo(7, 1);
  });

  it("when his records jump 100 m in a third of a second, then the host's seen speed is capped at twice a sprint", () => {
    const players = new OpenWorldPlayers(CAPACITY);
    heard(players, 1, 0);
    const jump = makeFootRecord();
    jump.seq = 2;
    jump.x = 100;
    jump.crowdTime = 6 * STEP_S;
    players.hearFoot(GUEST, jump, 6 * STEP_S);
    expect(players.seenSpeedOf(GUEST), "his seen speed (m/s)").toBeCloseTo(14, 3);
  });
});
