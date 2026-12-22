import { afterEach, describe, expect, it } from "vitest";
import { EPICENTER, epicenterValues, loadEpicenter } from "../deform/epicenter.ts";
import { EPICENTER_AT_LOAD } from "../deform/epicenter.test-util.ts";
import { agreement, atClipStart, recordFlat, type Recording, type Spawn } from "./replay-fidelity.test-util.ts";
import { must } from "../kernel/must.test-util.ts";

/**
 * A clip recorded with the epicenter activation on replays to the bit: the replay runs under the knobs the clip carries (`HighlightClip.epicenter`), so it freezes
 * and thaws each wreck at the steps the live sim did. `replay-fidelity.test.ts` holds the `whole` rows; these two stage the same derby crashes with the activation on,
 * long enough (8 s) for the wrecks to sit frozen for most of the clip.
 */
const HEAD = Math.PI / 2;
/** The swiped wreck's recording (s): it meets car 2 at about 7 s and the clip of that crash runs on past it. */
const SWIPE_S = 12;
/** Car 2 stands on car 0's line where it crosses this x (m): how the sideswipe bends that line follows the contact shape, so a dry run reads it. */
const PARKED_X = 250;
/** Car 2's z (m) in the dry run: out of every car's path. */
const CLEAR_Z = 500;

/** Car 0's z (m) where it first reaches plan x `x` in `rec`. */
function lineAt(rec: Recording, x: number): number {
  const row = rec.trace.find((state) => state[0]! >= x);
  must(row, `the dry run's car 0 never reached x ${x}`);
  return row[2]!;
}

const saved = epicenterValues();
afterEach(() => loadEpicenter(saved));

function replays(name: string, spawns: Spawn[]): void {
  loadEpicenter(EPICENTER_AT_LOAD);
  EPICENTER.on = 1;
  const rec = recordFlat(spawns, 8, true);
  loadEpicenter(EPICENTER_AT_LOAD);
  expect(rec.clip.epicenter !== null && rec.clip.epicenter[0] === 1, `${name}: the clip does not carry the activation`).toBeTruthy();
  expect(rec.cars.some((c) => c.deform.frozen), `${name}: no wreck was frozen at the end of the recording`).toBeTruthy();
  const a = agreement(rec);
  expect(a.steps, `${name}: ${a.steps} steps compared`).toBeGreaterThanOrEqual(100);
  expect(a.wreckMismatch, `${name}: a car is a wreck in one run and not in the other`).toBe(0);
  expect(a.pose.max, `${name}: a car strays from the live sim (m): pose`).toBe(0);
  expect(a.vel.max, `${name}: a car strays from the live sim (m/s): vel`).toBe(0);
  expect(a.crush.max, `${name}: a car strays from the live sim (m): crush`).toBe(0);
  expect(a.loose.max, `${name}: a torn part strays from the live sim`).toBe(0);
}

describe("given a derby crash recorded with the epicenter activation on", () => {
  it("when two cars 80 m apart drive head-on at 20 m/s each, then the replay matches the live sim at every step, to the bit", () =>
    replays("epicenter head-on", [
      { x: 0, z: 0, yaw: HEAD, speed: 20, throttle: 1 },
      { x: 80, z: 0, yaw: -HEAD, speed: 20, throttle: 1 },
    ]));

  it("when two head-on cars are met from behind and across by two more, then the replay matches the live sim at every step, to the bit", () =>
    replays("epicenter pile", [
      { x: 0, z: 0, yaw: HEAD, speed: 20, throttle: 1 },
      { x: 80, z: 0, yaw: -HEAD, speed: 20, throttle: 1 },
      { x: -12, z: 0.5, yaw: HEAD, speed: 20, throttle: 1 },
      { x: 40, z: 60, yaw: Math.PI, speed: 20, throttle: 1 },
    ]));
});

describe("given a clip whose first keyframe finds a wreck frozen (the activation on)", () => {
  it("when a second crash 9 s in lands beside two wrecks that froze 5 s before it, then the replay from that keyframe matches the live sim at every step, to the bit", () => {
    loadEpicenter(EPICENTER_AT_LOAD);
    EPICENTER.on = 1;
    // Cars 0 and 1 meet at x = 40 at about 3 s and freeze; cars 2 and 3 meet 12 m beside them at about 9 s: the clip of that crash (the one that starts latest) holds the first pair as bystanders.
    const rec = recordFlat(
      [
        { x: 0, z: 0, yaw: HEAD, speed: 12, throttle: 1 },
        { x: 80, z: 0, yaw: -HEAD, speed: 12, throttle: 1 },
        { x: 40, z: -300, yaw: 0, speed: 18, throttle: 1 },
        { x: 40, z: 324, yaw: Math.PI, speed: 18, throttle: 1 },
      ],
      14,
      true,
      [],
      undefined,
      null,
      true,
    );
    loadEpicenter(EPICENTER_AT_LOAD);
    const frozenAtStart = [0, 1].filter((slot) => atClipStart(rec, slot).frozen);
    expect(rec.clip.cars.some((c) => c.slot === 2) && frozenAtStart.length > 0, `the clip must open on frozen bystanders (clip cars ${rec.clip.cars.map((c) => c.slot).join()}, frozen at its start: ${frozenAtStart.join() || "none"}): the row proves nothing`).toBeTruthy();
    const a = agreement(rec);
    expect(a.steps, `${a.steps} steps compared`).toBeGreaterThanOrEqual(100);
    expect(a.wreckMismatch, "a car is a wreck in one run and not in the other").toBe(0);
    expect(a.pose.max, "a car strays from the live sim (m): pose").toBe(0);
    expect(a.vel.max, "a car strays from the live sim (m/s): vel").toBe(0);
    expect(a.crush.max, "a car strays from the live sim (m): crush").toBe(0);
    expect(a.loose.max, "a torn part strays from the live sim").toBe(0);
  });

  it("when that wreck drives on frozen at 36 m/s (sideswiped 1.5 s in, its drivetrain alive) into a parked car, then the replay from that keyframe matches the live sim at every step, to the bit", () => {
    loadEpicenter(EPICENTER_AT_LOAD);
    EPICENTER.on = 1;
    // Cars 0 and 1 sideswipe at about 1.5 s and drive on frozen; car 0 meets the parked car 2 at about 7 s, and that clip (the one that starts latest) opens on car 0 frozen at speed.
    const swipers: Spawn[] = [
      { x: 0, z: 0, yaw: HEAD, speed: 14, throttle: 1 },
      { x: 60, z: 1.6, yaw: -HEAD, speed: 10, throttle: 1 },
    ];
    const parked = (z: number): Spawn => ({ x: PARKED_X, z, yaw: 0, speed: 0, throttle: 0 });
    const line = lineAt(recordFlat([...swipers, parked(CLEAR_Z)], SWIPE_S, false, [], undefined, null, true), PARKED_X);
    const rec = recordFlat([...swipers, parked(line)], SWIPE_S, false, [], undefined, null, true);
    loadEpicenter(EPICENTER_AT_LOAD);
    const start = atClipStart(rec, 0);
    expect(rec.clip.cars.some((c) => c.slot === 0) && start.wreck && start.frozen && start.speed > 20 && rec.cars[0]!.deform.drivetrainAlive, `the clip must open on car 0 frozen and driving (clip cars ${rec.clip.cars.map((c) => c.slot).join()}, at its start ${JSON.stringify(start)}): the row proves nothing`).toBeTruthy();
    const a = agreement(rec);
    expect(a.steps, `${a.steps} steps compared`).toBeGreaterThanOrEqual(100);
    expect(a.wreckMismatch, "a car is a wreck in one run and not in the other").toBe(0);
    expect(a.pose.max, "a car strays from the live sim (m): pose").toBe(0);
    expect(a.vel.max, "a car strays from the live sim (m/s): vel").toBe(0);
    expect(a.crush.max, "a car strays from the live sim (m): crush").toBe(0);
    expect(a.loose.max, "a torn part strays from the live sim").toBe(0);
  });
});
