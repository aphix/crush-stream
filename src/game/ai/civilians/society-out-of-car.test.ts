import { describe, expect, it } from "vitest";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { SEAT_DRIVER } from "../../vehicle/car-seats.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { workOutNeeds } from "./civilian-body.ts";
import { DECISION_HZ, CENTIMETRES_PER_METRE, EVENT_KIND, EVENT_LEAD_TICKS, FLAG, NEED, NEED_COUNT, NO_PLACE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT } from "./civilian-constants.ts";
import { applyReactionEvents, outSubject, queueEvents, spotSubject } from "./civilian-events.ts";
import { LegPose, legPose } from "./civilian-leg.ts";
import type { CityState } from "./civilian-state.ts";
import { nodeToward } from "./crowd-places.ts";
import { OUT_HOW } from "./out-of-car.ts";
import { CarsAboard } from "./society-aboard.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { newCast, societyMap } from "./society-scenes.test-util.ts";
import { decideAs, farthestWorkplace, intAt, needsWith, placeIn, stageResident, withoutOtherCars } from "./society.test-util.ts";

const MORNING = 8;
const HOME = placeIn(societyMap, "Rowhome A1-1");
const FAR = farthestWorkplace(newCast(MORNING).state, HOME, MORNING);
/** Where the car is stopped, and the way its driver's door faces. */
const SPOT = { x: societyMap.places[HOME]!.doorX + 3, z: societyMap.places[HOME]!.doorZ + 40 };
const AWAY = { x: 1, z: 0 };

type Trip = { state: CityState; driver: number; tick: number };

/** Somebody at the wheel of her car, a few seconds into a long trip to work. */
function driving(): Trip {
  const cast = newCast(MORNING);
  const driver = cast.resident;
  withoutOtherCars(cast.state, HOME, [driver]);
  stageResident(cast.state, driver, { place: HOME, work: FAR.place, shiftStart: MORNING, tick: cast.tick, flags: FLAG.hasCar, carPlace: HOME, needs: needsWith({ [NEED.work]: 0.9 }) });
  decideAs(cast.state, driver, cast.tick, 0);
  return { state: cast.state, driver, tick: intAt(cast.state, driver, RESIDENT_INT.driveLeaveTick) + 4 };
}

/** The host's log of her coming out `how` at tick `tick`; one who fell is knocked down there. */
function outLog({ driver, tick }: Trip, how: number): number[] {
  const at = tick / DECISION_HZ;
  const log = [EVENT_KIND.outOfCar, outSubject(driver, how), at, EVENT_KIND.spotX, spotSubject(SPOT.x), at, EVENT_KIND.spotZ, spotSubject(SPOT.z), at, EVENT_KIND.outWay, nodeToward(societyMap, SPOT.x, SPOT.z, AWAY.x, AWAY.z), at];
  return how === OUT_HOW.fell ? [...log, EVENT_KIND.knock, driver, at] : log;
}

function readAt(state: CityState, resident: number, seconds: number): ActivityReading {
  const reading = new ActivityReading();
  readActivity(state, resident, seconds, reading);
  return reading;
}

describe("given somebody driving to work who is hauled out of her car in the road", () => {
  // mutation: sed -i '/^    outOfCars.x\[resident\] = metresOf(x);/d;s/^  if (isOutOfCar(state, resident, seconds)) {/  if (false) {/' src/game/ai/civilians/society-activity.ts
  it("when the event is told, then she stands beside the car that instant, not at its wheel, though her row has her in it", () => {
    const trip = driving();
    const aboard = new CarsAboard(trip.state);
    aboard.read(trip.tick);
    expect(aboard.at(trip.driver, SEAT_DRIVER), "control: at the wheel").toBe(trip.driver);
    queueEvents(trip.state, trip.tick, outLog(trip, OUT_HOW.pulled));
    const reading = readAt(trip.state, trip.driver, trip.tick / DECISION_HZ);
    expect(reading.placed, "drawn").toBe(true);
    expect(hypot2(reading.x - SPOT.x, reading.z - SPOT.z), "how far from the door (m)").toBeLessThan(0.02);
    aboard.read(trip.tick);
    expect(aboard.at(trip.driver, SEAT_DRIVER), "at the wheel").toBe(-1);
  });

  // mutation: sed -i 's/^  out.code = hauled ? ACTIVITY.recoil : ACTIVITY.handsUp;/  out.code = ACTIVITY.recoil;/' src/game/ai/civilians/out-of-car.ts
  it("when she gives the car up by herself, then she stands there with her hands in the air, and is off within two seconds", () => {
    const trip = driving();
    queueEvents(trip.state, trip.tick, outLog(trip, OUT_HOW.fled));
    const at = trip.tick / DECISION_HZ;
    expect(readAt(trip.state, trip.driver, at + 0.5).code).toBe(ACTIVITY.handsUp);
    const off = readAt(trip.state, trip.driver, at + 2);
    expect(off.code, "what she does then").toBe(ACTIVITY.none);
    expect(off.speed, "how fast she is off (m/s)").toBeGreaterThan(1);
  });

  // mutation: sed -i 's/^  fromTheCar.from = state.outOfCars.node\[resident\]!;/  fromTheCar.from = state.index.doorNode[home]!;/' src/game/ai/civilians/society-out-of-car.ts
  it("when her row hears of it, then she walks on from where she had got to, without a jump, and drives no more", () => {
    const trip = driving();
    const { state, driver } = trip;
    queueEvents(state, trip.tick, outLog(trip, OUT_HOW.pulled));
    const knows = trip.tick + EVENT_LEAD_TICKS;
    const before = readAt(state, driver, knows / DECISION_HZ - 0.01);
    applyReactionEvents(state, knows);
    const pose = new LegPose();
    expect(legPose(state, driver, knows / DECISION_HZ, pose), "on a walk").toBe(true);
    expect(hypot2(pose.x - before.x, pose.z - before.z), "the step between them (m)").toBeLessThan(0.1);
    expect(intAt(state, driver, RESIDENT_INT.carOwner), "the car she is in").toBe(NO_PLACE);
  });

  // mutation: sed -i '/^  workOutNeeds(state, resident, tick);/d' src/game/ai/civilians/society-out-of-car.ts
  it("when her row hears of it, then the needs she goes on with are her own, whoever's were worked out before hers", () => {
    const trip = driving();
    const { state, driver } = trip;
    queueEvents(state, trip.tick, outLog(trip, OUT_HOW.pulled));
    const knows = trip.tick + EVENT_LEAD_TICKS;
    const hers = new Float32Array(NEED_COUNT);
    workOutNeeds(state, driver, knows, hers);
    state.scratchNeeds.fill(0.5);
    applyReactionEvents(state, knows);
    const from = driver * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.needs;
    expect(firstMismatch(state.floats.subarray(from, from + NEED_COUNT), hers), "her needs in the row").toBeUndefined();
  });

  it("when a machine hears of it 4 s late, then it has her where the others have her", () => {
    const trip = driving();
    const late = driving();
    const log = outLog(trip, OUT_HOW.fled);
    queueEvents(trip.state, trip.tick, log);
    queueEvents(late.state, trip.tick + 8, log);
    for (const seconds of [4.5, 5.5]) {
      const at = trip.tick / DECISION_HZ + seconds;
      const [here, there] = [readAt(trip.state, trip.driver, at), readAt(late.state, late.driver, at)];
      expect(there.x, `${seconds} s after: x`).toBe(here.x);
      expect(there.z, `${seconds} s after: z`).toBe(here.z);
      expect(there.code, `${seconds} s after: what she does`).toBe(here.code);
    }
  });
});

describe("given a driver who falls out of his car, shot", () => {
  // mutation: sed -i 's/^  const byCar = isOutOfCar(state, resident, seconds);/  const byCar = false;/' src/game/ai/civilians/civilian-events.ts
  it("when the city hears of it, then he is down where he fell, not at a door", () => {
    const trip = driving();
    queueEvents(trip.state, trip.tick, outLog(trip, OUT_HOW.fell));
    applyReactionEvents(trip.state, trip.tick + EVENT_LEAD_TICKS);
    const row = (field: number): number => intAt(trip.state, trip.driver, field);
    expect(row(RESIDENT_INT.flags) & FLAG.hurt, "hurt").toBe(FLAG.hurt);
    expect(hypot2(row(RESIDENT_INT.knockX) / CENTIMETRES_PER_METRE - SPOT.x, row(RESIDENT_INT.knockZ) / CENTIMETRES_PER_METRE - SPOT.z), "how far from where he fell (m)").toBeLessThan(0.02);
  });
});
