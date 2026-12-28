import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { EVENT_KIND } from "../ai/civilians/civilian-constants.ts";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { SHOT } from "../ai/openworld-traffic/shot-seats.ts";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { CAR_STYLES } from "../vehicle/car-variants.ts";
import { BARRIER, BEARING } from "../vehicle/seat-body.ts";
import { SeatsShotAt } from "./engine-openworld-shot-seats.ts";

const CAR = 3;
const RIDER = SEAT_DRIVER + 1;
const event = (seat: number, state: number, at: number, car = CAR): number[] => [EVENT_KIND.shotInCar, SeatsShotAt.subject(car, seat, state), at];

/** A sedan standing at (x, 0, z), turned `yaw`. */
function sedanAt(x: number, z: number, yaw: number) {
  const group = new THREE.Group();
  const interior = new THREE.Group();
  group.add(interior);
  group.position.set(x, 0, z);
  group.rotation.y = yaw;
  group.updateMatrixWorld(true);
  return { group, interior, style: CAR_STYLES.sedan };
}

/** A level shot from (x, y, z) at the world point `to`. */
function shotAt(x: number, y: number, z: number, to: THREE.Vector3): LookRay {
  const way = to.clone().sub(new THREE.Vector3(x, y, z)).normalize();
  return Object.assign(new LookRay(), { eyeX: x, eyeY: y, eyeZ: z, dirX: way.x, dirY: way.y, dirZ: way.z });
}

describe("given the crowd's log with people shot at in cars", () => {
  // mutation: sed -i 's/^    while (from >= EVENT_TRIPLE \&\& log\[from - 1\]! === this.read) from -= EVENT_TRIPLE;/    void log;/' src/game/engine/engine-openworld-shot-seats.ts
  it("when two are told in the same second and read apart, then both are known; one who is told well sits up again", () => {
    const seats = new SeatsShotAt();
    seats.hear(Float64Array.from(event(SEAT_DRIVER, SHOT.slumped, 10)), 10);
    seats.hear(Float64Array.from([...event(SEAT_DRIVER, SHOT.slumped, 10), ...event(RIDER, SHOT.ducked, 10)]), 12);
    expect(seats.bearingOf(CAR, SEAT_DRIVER), "the driver").toBe(BEARING.slumped);
    expect(seats.bearingOf(CAR, RIDER), "the rider").toBe(BEARING.ducked);
    expect(seats.shareOf(CAR, SEAT_DRIVER), "all the way down").toBe(1);
    seats.hear(Float64Array.from([...event(RIDER, SHOT.ducked, 10), ...event(RIDER, SHOT.well, 12)]), 12.1);
    expect(seats.shareOf(CAR, RIDER), "on her way up").toBeGreaterThan(0.5);
    seats.hear(new Float64Array(0), 14);
    expect(seats.shareOf(CAR, RIDER), "up").toBe(0);
  });

  it("when a guest joins late and gets the whole log at once, then he sees what those who were there see; and a full log that has dropped its oldest is read on", () => {
    const log = [...event(SEAT_DRIVER, SHOT.ducked, 5), ...event(SEAT_DRIVER, SHOT.fleeing, 9), ...event(RIDER, SHOT.slumped, 9), ...event(SEAT_DRIVER, SHOT.well, 30, 7)];
    const there = new SeatsShotAt();
    for (let end = 3; end <= log.length; end += 3) there.hear(Float64Array.from(log.slice(0, end)), 40);
    const joiner = new SeatsShotAt();
    joiner.hear(Float64Array.from(log), 40);
    for (const seat of [SEAT_DRIVER, RIDER]) expect(joiner.bearingOf(CAR, seat), `seat ${seat}`).toBe(there.bearingOf(CAR, seat));
    expect(joiner.bearingOf(CAR, RIDER), "control").toBe(BEARING.slumped);
    joiner.hear(Float64Array.from([...log.slice(6), ...event(RIDER, SHOT.well, 41)]), 45);
    expect(joiner.shareOf(CAR, RIDER), "as long a log, one gone and one come").toBe(0);
  });
});

describe("given a turned sedan on the road with a driver in it, and a shot at him from the side", () => {
  const car = sedanAt(20, -7, 0.8);
  const driver = new THREE.Vector3(0.36, 0.7, -0.1).applyMatrix4(car.interior.matrixWorld);
  const beside = new THREE.Vector3(6, 0.7, -0.1).applyMatrix4(car.interior.matrixWorld);
  const ray = shotAt(beside.x, beside.y, beside.z, driver);
  const onlyDriver = (_car: number, seat: number): number => (seat === SEAT_DRIVER ? 1 : 0);

  // mutation: sed -i 's/^    own.dirX = .*/    own.dirX = ray.dirX;/' src/game/engine/engine-openworld-shot-seats.ts
  it("when he is asked for, then he is met about 5.5 m on; in an empty car nobody is, nor when the shot goes the other way", () => {
    const seats = new SeatsShotAt();
    seats.meet([car], ray, 100, onlyDriver);
    expect(seats.met.car, "his car").toBe(0);
    expect(seats.met.seat, "his seat").toBe(SEAT_DRIVER);
    expect(Math.abs(seats.met.along - 5.5), "metres off 5.5").toBeLessThan(0.3);
    seats.meet([car], ray, 100, () => 0);
    expect(seats.met.car, "empty").toBe(-1);
    seats.meet([car], Object.assign(new LookRay(), ray, { dirX: -ray.dirX, dirZ: -ray.dirZ }), 100, onlyDriver);
    expect(seats.met.car, "away from it").toBe(-1);
  });

  it("when the shot comes in by the car's side at the height of the seat, then a door is before him, a pane there is glass, and by its nose nothing comes through", () => {
    const seats = new SeatsShotAt();
    seats.meet([car], ray, 100, onlyDriver);
    expect(seats.barrier([car], ray, 5.1, false), "its side").toBe(BARRIER.sheet);
    expect(seats.barrier([car], ray, 5.1, true), "a pane").toBe(BARRIER.glass);
    const nose = new THREE.Vector3(0.36, 0.7, 6).applyMatrix4(car.interior.matrixWorld);
    const ahead = shotAt(nose.x, nose.y, nose.z, driver);
    seats.meet([car], ahead, 100, onlyDriver);
    expect(seats.met.car, "control: he is on that ray too").toBe(0);
    expect(seats.barrier([car], ahead, 4, false), "its nose").toBe(BARRIER.solid);
  });
});
