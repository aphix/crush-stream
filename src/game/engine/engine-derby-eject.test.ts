import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DeformableCar } from "../vehicle/car.ts";
import { carRuns } from "../vehicle/car-drive.ts";
import { standingBite } from "../vehicle/wheel-bite.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import * as THREE from "three";
import { makeCarFrame } from "../net/codec.ts";
import { carLayout } from "../net/car-pose.ts";
import { FINE_HZ } from "../kernel/constants.ts";

/** Sim s past the green light the rows start at: the grid and countdown are 4.5 s, and the cars are rolling by then. */
const RUN_TO_S = 3;
/** How long a row watches a thrown driver's car (s). */
const WATCH_S = 2;
/** A car this fast (m/s) is driving when its driver goes out. */
const ROLLING_MPS = 2;

describe("given the real engine in a derby, past the green light, the player at the wheel among AI rivals", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;
  const derby = () => rig.engine["derby"];
  const row = (id: number) => derby().board.find((r) => r.id === id)!;

  /** `car`'s last applied pedals and wheel are all zero. */
  function noPedals(car: DeformableCar): boolean {
    const d = car.drive;
    return d.throttle === 0 && d.brake === 0 && d.steer === 0 && !d.ebrake && !d.boost;
  }

  /** `car` runs and stands on wheels that bite: what the seat or the AI can drive. */
  const drivable = (car: DeformableCar): boolean => car.deform.drivetrainAlive && car.wheelsDown > 0 && standingBite(car) > 0;

  /**
   * Once car `i` stands on its wheels, the watch throws its driver out of the windshield (`EjectionWatch.throwDriverNow`) and the engine
   * runs `WATCH_S` with W held: no frame gives the car pedals, and it freewheels (`DriveInput.neutral`).
   */
  function throwAndWatch(i: number): void {
    const car = rig.cars()[i]!;
    for (let t = 0; t < WATCH_S && !drivable(car); t += FRAME) rig.run(FRAME);
    expect(drivable(car), "the car stands on its wheels").toBeTruthy();
    rig.engine["ejection"].throwDriverNow(rig.cars(), i);
    rig.engine["keys"].add("KeyW");
    let coasted = false;
    for (let t = 0; t < WATCH_S; t += FRAME) {
      rig.run(FRAME);
      expect(noPedals(car), `+${t.toFixed(2)} s: throttle ${car.drive.throttle}, brake ${car.drive.brake}, steer ${car.drive.steer}`).toBeTruthy();
      coasted ||= car.drive.neutral;
    }
    rig.engine["keys"].delete("KeyW");
    expect(coasted, "it freewheels").toBeTruthy();
    expect(car.driverOut, "his seat stays empty").toBe("windshield");
  }

  beforeAll(async () => {
    // The rig's seed is the field's too: on some others no rival is rolling when the second row starts.
    rig = await OnFootRig.boot();
    rig.engine["looping"] = false;
    rig.engine.toggleDerby();
    rig.run(0.5);
    expect(rig.engine.derbyMode, "the derby is on").toBeTruthy();
    rig.sit(0);
    rig.engine["keys"].add("KeyW");
    while (derby().time < RUN_TO_S) rig.run(FRAME);
    rig.engine["keys"].delete("KeyW");
  });
  afterAll(() => rig.dispose());

  // Mike, 2026-12-29, filming a derby: "rolling over on your hood resets you in perfect condition in place".
  // mutation: sed -i 's/^    if (this.derbyMode) this.righted.carry(car, setUpright);/    if (false) this.righted.carry(car, setUpright);/' src/game/engine/engine-input.ts
  it("when a dented rival that still runs lies on its roof and is set upright, then it stands on its wheels with every dent it had", () => {
    const self = rig.engine["seat"].carIndex;
    const car = rig.cars().find((c, i) => i !== self && carRuns(c));
    must(car !== undefined, "a running rival");
    const damage = (): number[] => {
      const f = makeCarFrame(carLayout(car));
      car.deform.readNetState(f.deform);
      return [...f.deform.local];
    };
    const asBuilt = damage();
    // From behind: the engine lives.
    car.applyImpact(car.group.localToWorld(new THREE.Vector3(0, 0.5, -2.2)), car.forward.clone(), 34, 30);
    for (let k = 0; k < 90; k++) car.step(1 / FINE_HZ);
    must(carRuns(car), "it still runs");
    const { x, z } = car.group.position;
    car.group.rotation.set(0, car.yaw, Math.PI, "YXZ");
    car.velocity.set(0, 0, 0);
    car.refreshBasis();
    const dented = damage();
    expect(Math.max(...dented.map((v, k) => Math.abs(v - asBuilt[k]!))), "control: it is dented (m)").toBeGreaterThan(0.02);
    rig.engine["recoverCar"](car);
    expect(car.group.matrixWorld.elements[5], "upright").toBeGreaterThan(0.9);
    expect(Math.hypot(car.group.position.x - x, car.group.position.z - z), "metres off its place").toBeLessThan(0.01);
    expect(Math.max(...damage().map((v, k) => Math.abs(v - dented[k]!))), "the furthest any dent moved (m)").toBeLessThan(0.002);
  });

  it("when the player's driver is thrown out with the gas held, then his car takes no pedals, coasts, and is out of the heat", () => {
    const self = rig.engine["seat"].carIndex;
    const own = rig.cars()[self]!;
    expect(own.velocity.length(), `his car runs at ${own.velocity.length().toFixed(1)} m/s`).toBeGreaterThan(ROLLING_MPS);
    expect(row(self).alive).toBe(true);
    throwAndWatch(self);
    expect(row(self).alive, "a thrown driver's car is a wreck to the rules").toBe(false);
  });

  it("when an AI rival's driver is thrown out, then its car takes no pedals and is out; once every car but one has lost its driver, that one wins by wreck", () => {
    const self = rig.engine["seat"].carIndex;
    const running = rig.cars().flatMap((c, i) => (carRuns(c) ? [i] : []));
    const rolling = running.find((i) => i !== self && rig.cars()[i]!.velocity.length() > ROLLING_MPS);
    must(rolling !== undefined, "a rival is driving");
    throwAndWatch(rolling);
    expect(row(rolling).alive, "a thrown driver's car is a wreck to the rules").toBe(false);
    const last = running.find((i) => i !== rolling)!;
    for (const i of running) if (i !== rolling && i !== last && derby().winnerId == null) rig.engine["ejection"].throwDriverNow(rig.cars(), i);
    rig.run(0.1);
    expect(derby().winnerId, "the last car with a driver in it won").toBe(last);
    expect(derby().decided).toBe("wreck");
  });
});
