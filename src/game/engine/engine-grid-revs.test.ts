import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AI_EVERY_SLICE } from "../ai/constants.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { PART } from "../present/motor-parts.ts";
import { MotorSound } from "../present/motor-sound.ts";
import { TRACK_ID } from "../world/constants.ts";
import { simCounters, simDigest } from "./engine-bench-headless.test-util.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

/** The race's rules: one lap of the oval against one rival, no police. */
const RULES = { trackId: TRACK_ID.oval, laps: 1, aiCount: 1, police: false, aggression: 0.5, aiDifficulty: AI_EVERY_SLICE, spectate: false, noReset: false };
const PHASE_WITHIN_S = 20;
/** How long the pedal is held in the revving rows (s): the dial climbs most of the way in it. */
const REV_S = 0.5;
/** The dial (0-1) under a held pedal is at least this, and a second after it is let go at most this. */
const REVVED_AT_LEAST = 0.7;
const FALLEN_AT_MOST = 0.3;
/** The run the digest rows compare: the grid (1.5 s), the countdown (3 s) and a second of racing; the pedal is held in the revving run from 2 s to 3.5 s. */
const RUN_FRAMES = Math.round(5.5 * FRAME_HZ);
const PEDAL_FROM = Math.round(2 * FRAME_HZ);
const PEDAL_TO = Math.round(3.5 * FRAME_HZ);

/** A one-slot engine voice whose params record: `driveVoice` runs on the real car; the rpm it last asked for is the voice's, and `pedal` is the throttle it last asked for. */
function revListener() {
  const sound = new MotorSound(1);
  const rpms: number[] = [];
  const pedals: number[] = [];
  const quiet = { setValueAtTime() {}, setTargetAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} };
  const rpm = { setValueAtTime() {}, setTargetAtTime: (value: number) => void rpms.push(value) };
  const throttle = { setValueAtTime() {}, setTargetAtTime: (value: number) => void pedals.push(value) };
  const voice = { rpm, gain: { gain: quiet }, throttle, shift: quiet, intake: { gain: quiet }, block: { gain: quiet }, outlet: { gain: quiet }, boom: { gain: quiet }, filter: { frequency: quiet }, filter2: { frequency: quiet }, high: { frequency: quiet, Q: quiet }, delay: { delayTime: quiet }, parts: new Float32Array(PART.length), partsMessage: { parts: new Float32Array(PART.length) } };
  sound["voices"] = [voice] as never;
  sound["hzPerRpm"].fill(1);
  const hear = (car: Parameters<MotorSound["update"]>[1][number]): number => {
    sound["fresh"][0] = 1;
    sound["driveVoice"](0, car, true, false, 0, 1 / 30, 1, false, 0);
    return rpms[rpms.length - 1]!;
  };
  return Object.assign(hear, { pedal: () => pedals[pedals.length - 1]! });
}

describe("given the real engine in a race on the oval, the player's car held on the grid", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;
  const race = () => rig.engine["race"];
  const own = () => rig.cars()[race().self]!;
  /** The dial's revs, 0-1, as the HUD publishes them. */
  const needle = () => race().hud().view!.rpm;

  /** The race started afresh and run until `seconds` into its countdown. */
  function intoCountdown(seconds: number): void {
    rig.engine.raceCommand({ type: "retry" });
    for (let t = 0; t < PHASE_WITHIN_S && race().phase !== "countdown"; t += FRAME) rig.run(FRAME);
    expect(race().phase, "the countdown began").toBe("countdown");
    rig.run(seconds);
  }

  /** The race started afresh and run `RUN_FRAMES` frames, the gas held from `PEDAL_FROM` to `PEDAL_TO` when `rev`: the sim's digest at its end, and car 0's travel (m) over the countdown's last second. */
  function digestOfRun(rev: boolean): { digest: string; travel: number } {
    rig.engine.raceCommand({ type: "retry" });
    const since = simCounters(rig.engine);
    const at = own().group.position.clone();
    let travel = 0;
    for (let f = 0; f < RUN_FRAMES; f++) {
      if (rev && f === PEDAL_FROM) rig.engine["keys"].add("KeyW");
      if (rev && f === PEDAL_TO) rig.engine["keys"].delete("KeyW");
      rig.run(FRAME);
      if (f === PEDAL_TO) travel = own().group.position.distanceTo(at);
    }
    return { digest: simDigest(rig.engine, since), travel };
  }

  beforeAll(async () => {
    rig = await OnFootRig.boot();
    rig.engine["looping"] = false;
    rig.engine.toggleRace();
    rig.engine.raceCommand({ type: "program", options: RULES });
    rig.engine.raceCommand({ type: "start" });
    expect(rig.engine["seat"].mode, "the player has the wheel").toBe("drive");
  });
  afterAll(() => rig.dispose());

  // mutation: sed -i 's/^      if (!ai) this.hands.follow(i, input);/      if (!ai) this.hands.follow(i, input);\n      if (s.phase === "countdown") input = this.host.seat.input(car, dt);/' src/game/engine/engine-race.ts
  it("when the gas is held for 1.5 s of the countdown, then the car stands where it was and the sim digest of the run to a second past green equals that of a run with the pedal untouched", () => {
    const idle = digestOfRun(false);
    const again = digestOfRun(false);
    const revved = digestOfRun(true);
    expect(again.digest, "control: two runs with no pedal digest alike").toBe(idle.digest);
    expect(revved.travel, "the car's travel with the pedal held (m)").toBe(idle.travel);
    expect(revved.digest, "the sim digest with the pedal held in the countdown").toBe(idle.digest);
  });

  // mutation: sed -i 's/? this.gridPedal(i) : 0, dt);/? 0 : 0, dt);/' src/game/engine/engine-race.ts
  it("when the gas is held for half a second of the countdown, then the HUD's dial reads at least 0.7 and the engine voice asks over three times its idle rpm", () => {
    intoCountdown(0.2);
    const car = own();
    const heard = revListener();
    const idleDial = needle();
    const idleVoice = heard(car);
    expect(idleDial, "the dial at idle").toBeLessThan(FALLEN_AT_MOST);
    rig.engine["keys"].add("KeyW");
    rig.run(REV_S);
    rig.engine["keys"].delete("KeyW");
    expect(race().phase, "still counting down").toBe("countdown");
    expect(needle(), "the dial under a held pedal").toBeGreaterThanOrEqual(REVVED_AT_LEAST);
    expect(heard(car), "the engine voice's rpm under it").toBeGreaterThan(idleVoice * 3);
  });

  // mutation: sed -i 's/motorLoad(car.drive.throttle || car.gridRev, /motorLoad(car.drive.throttle, /' src/game/present/motor-sound.ts
  it("when the gas is held for half a second of the countdown, then the engine voice's throttle follows the pedal, and shut at idle it asks none", () => {
    intoCountdown(0.2);
    const car = own();
    const heard = revListener();
    heard(car);
    expect(heard.pedal(), "the voice's throttle at idle").toBe(0);
    rig.engine["keys"].add("KeyW");
    rig.run(REV_S);
    rig.engine["keys"].delete("KeyW");
    heard(car);
    expect(heard.pedal(), "the voice's throttle under a held pedal").toBeGreaterThan(0.8);
  });

  // mutation: sed -i 's/^const GRID_REV_FALL_S = 0.35;/const GRID_REV_FALL_S = 350;/' src/game/vehicle/vehicle-classes.ts
  it("when the gas is let go in the countdown, then the dial and the engine voice are back near idle a second later", () => {
    intoCountdown(0.2);
    const car = own();
    const heard = revListener();
    const idleVoice = heard(car);
    rig.engine["keys"].add("KeyW");
    rig.run(REV_S);
    rig.engine["keys"].delete("KeyW");
    const revvedVoice = heard(car);
    expect(revvedVoice, "control: the voice was revved").toBeGreaterThan(idleVoice * 3);
    rig.run(1);
    expect(needle(), "the dial a second after the pedal is up").toBeLessThan(FALLEN_AT_MOST);
    expect(heard(car) - idleVoice, "how far the voice is over idle a second after the pedal is up, against how far it was").toBeLessThan(0.1 * (revvedVoice - idleVoice));
  });

  // mutation: sed -i 's/^const GRID_REV_FALL_S = 0.35;/const GRID_REV_FALL_S = 0.001;/' src/game/vehicle/vehicle-classes.ts
  it("when the gas is still held at the green, then the dial is still above half a tenth of a second on, down from its held revs, the wheels grip on the asphalt and the car is past 3 m/s a quarter second on (guard: the launch pull is the road's own cap)", () => {
    intoCountdown(0.2);
    const car = own();
    rig.engine["keys"].add("KeyW");
    for (let t = 0; t < PHASE_WITHIN_S && race().phase !== "racing"; t += FRAME) rig.run(FRAME);
    const held = needle();
    let spun = 0;
    let tenth = 0;
    for (let f = 0; f < 0.25 * FRAME_HZ; f++) {
      rig.run(FRAME);
      if (f === Math.round(0.1 * FRAME_HZ)) tenth = needle();
      spun = Math.max(spun, Math.abs(car.drive.spinSpeed));
    }
    rig.engine["keys"].delete("KeyW");
    expect(race().phase, "green fell").toBe("racing");
    expect(held, "the dial as green fell").toBeGreaterThanOrEqual(REVVED_AT_LEAST);
    expect(tenth, "the dial a tenth of a second after green: gliding, not dropped to the wheels' own revs").toBeGreaterThanOrEqual(0.5);
    expect(tenth, "and down from where green found it").toBeLessThan(held);
    expect(spun, "the most the driven wheels ran ahead of the body (m/s)").toBe(0);
    expect(car.velocity.length(), "the car's speed a quarter second after green (m/s)").toBeGreaterThan(3);
  });

  // mutation: sed -i '/^        if (this.net.client) this.easeGridRevs(simDt);/d' src/game/engine/engine.ts
  it("when this machine is a guest and its gas is held for half a second of the countdown, then its own car's dial reads at least 0.7 from the local pedal with no snapshot carrying it, and a rival's car stays at idle", () => {
    intoCountdown(0.2);
    const net = rig.engine["net"];
    const rival = rig.cars()[1]!;
    own().gridRev = 0;
    Object.defineProperty(net, "role", { value: "client", configurable: true, writable: true });
    net["car"] = race().self;
    try {
      rig.engine["keys"].add("KeyW");
      rig.run(REV_S);
      rig.engine["keys"].delete("KeyW");
      expect(race().phase, "still counting down").toBe("countdown");
      expect(needle(), "the dial under the held pedal").toBeGreaterThanOrEqual(REVVED_AT_LEAST);
      expect(rival.gridRev, "a car it draws of another").toBe(0);
    } finally {
      Object.defineProperty(net, "role", { value: "off", configurable: true, writable: true });
    }
  });

  // mutation: sed -i 's/pedal = i !== own ? this.race.heardPedal(i) : /pedal = i !== own ? 0 : /' src/game/engine/engine.ts
  it("when this machine is a guest and the host's race rows say a rival holds its pedal, then the rival's dial and voice rev past 0.7 within half a second, and drop back after the pedal is let go", () => {
    intoCountdown(0.2);
    const net = rig.engine["net"];
    const rival = rig.cars()[1]!;
    const heard = revListener();
    rival.gridRev = 0;
    const idleVoice = heard(rival);
    const hostRow = (pedal: number) => {
      const snap = race().snapshot()!;
      for (const row of snap.cars) row.rev = row.id === 1 ? pedal : 0;
      race().applySnapshot(snap, race().self);
    };
    Object.defineProperty(net, "role", { value: "client", configurable: true, writable: true });
    net["car"] = race().self;
    try {
      hostRow(1);
      rig.run(REV_S);
      expect(race().phase, "still counting down").toBe("countdown");
      expect(rival.gridRev, "the rival's revs under its held pedal").toBeGreaterThanOrEqual(REVVED_AT_LEAST);
      expect(heard(rival), "its engine voice's rpm under it").toBeGreaterThan(idleVoice * 3);
      hostRow(0);
      rig.run(1);
      expect(rival.gridRev, "the rival's revs a second after its pedal is let go").toBeLessThanOrEqual(FALLEN_AT_MOST);
    } finally {
      Object.defineProperty(net, "role", { value: "off", configurable: true, writable: true });
      race().mirrored = false;
    }
  });
});
