import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { idleDrive } from "../../vehicle/car-drive.ts";
import { Clock, FakeField, makeTraffic, stepField } from "../openworld-traffic/traffic-world.test-util.ts";
import { CRIME_STEP_SECONDS, CRIME_STREAM, HOTHEAD_RUN_SHARE } from "./crime-constants.ts";
import { crimeDraw } from "./crime-draw.ts";
import { seedWhere } from "./crime-fixture.test-util.ts";
import { PatrolCars } from "./patrol-cars.ts";
import { TrafficPatrolPorts } from "./traffic-patrol-ports.ts";

const HOTHEAD_SEED = seedWhere((seed) => crimeDraw(seed, CRIME_STREAM.hothead, 0, 0), HOTHEAD_RUN_SHARE, true);
/** The traffic stands its cars in the first seconds; a run is over within so many more. */
const START_SECONDS = 4;
const RUN_SECONDS = 40;
/** Kerb spaces of the real street map with a scene beside them: on both sides of streets of both ways, some with every space about them full. */
const SCENES = [31, 111, 178, 214, 303, 365, 410];
/** Some whose lane he comes along right to the scene. */
const SCENES_DOWN_THE_LANE = [100, 131, 162];
/** Some he overshoots, and is straight in his lane again only in the next crossing: 13 of the map's 450 spaces. */
const SCENES_BEFORE_A_CROSSING = [70, 99, 149, 245];

/** A hothead's run to the scene beside kerb space `scene` of the city's own traffic: how the car stands at the end, whether in a crossing, and how near (m) its middle came to somebody in the lane beside that space, who is there if `isSomeoneThere`. */
function hotheadsRun(scene: number, isSomeoneThere: boolean): { slant: number; speed: number; nearest: number; cameOut: boolean; isInCrossing: boolean } {
  const field = new FakeField();
  const traffic = makeTraffic(field, { movers: 2, kerb: 0, patrol: 2 });
  const clock = new Clock();
  field.cars[0]!.stand(-4000, -4000, 0);
  const { x, z, yaw, count } = traffic.parkingSpots;
  const toLane = traffic.network.parkingOffset - traffic.network.laneOffset;
  const person = { x: x[scene]! + Math.cos(yaw[scene]!) * toLane, z: z[scene]! - Math.sin(yaw[scene]!) * toLane };
  if (isSomeoneThere) traffic.setPeople({ count: 1, x: Float32Array.of(person.x), z: Float32Array.of(person.z), shown: Uint8Array.of(1) });
  let cameOut = false;
  const hooks = { arrived: () => void (cameOut = true), busted: () => {}, delivered: () => {}, crashed: () => {}, hunt: () => idleDrive(), yields: () => true };
  const ports = new TrafficPatrolPorts(traffic, () => {});
  const patrol = new PatrolCars(ports, hooks, null, 12, HOTHEAD_SEED);
  while (clock.seconds < START_SECONDS) stepField(field, traffic, clock);
  expect(patrol.dispatchToScene(0, x[scene]!, z[scene]!, clock.seconds), "control: a car is sent").toBe(true);
  const car = field.cars[ports.carIndex(0)]!;
  let nearest = Infinity;
  for (let next = clock.seconds; clock.seconds < START_SECONDS + RUN_SECONDS; ) {
    stepField(field, traffic, clock);
    nearest = Math.min(nearest, hypot2(car.group.position.x - person.x, car.group.position.z - person.z));
    if (clock.seconds < next) continue;
    patrol.step(clock.seconds, CRIME_STEP_SECONDS);
    next += CRIME_STEP_SECONDS;
  }
  const gapTo = (spot: number): number => hypot2(x[spot]! - car.group.position.x, z[spot]! - car.group.position.z);
  let beside = 0;
  for (let spot = 1; spot < count; spot++) if (gapTo(spot) < gapTo(beside)) beside = spot;
  return { slant: (Math.asin(Math.abs(Math.sin(car.yaw - yaw[beside]!))) * 180) / Math.PI, speed: Math.abs(car.speed), nearest, cameOut, isInCrossing: ports.inCrossing(car.group.position.x, car.group.position.z) };
}

describe("given a hothead who drives his police car straight at a scene in the city's own streets", () => {
  // mutation: sed -i 's/ \&\& gap <= PARK_DISTANCE) this.lineUp(/ \&\& gap < 0) this.lineUp(/' src/game/ai/openworld-crime/patrol-cars.ts
  it("when he has come, then his car stands along the kerb, within ten degrees of it, wherever the scene is: they stood slantwise, noses over the kerb", () => {
    for (const scene of SCENES) {
      const { slant, speed, cameOut } = hotheadsRun(scene, false);
      expect(cameOut, `scene ${scene}: his cop is out`).toBe(true);
      expect(speed, `scene ${scene}: metres a second`).toBeLessThan(0.1);
      expect(slant, `scene ${scene}: degrees off the kerb's line`).toBeLessThan(10);
    }
  });

  // mutation: sed -i 's/^    if (comesToStand \&\& !this.wouldBlockCrossing(car)) {/    if (comesToStand) {/' src/game/ai/openworld-crime/patrol-cars.ts
  it("when he has overshot the scene and is straight in his lane only in the next crossing, then he drives on through it before he stops", () => {
    for (const scene of SCENES_BEFORE_A_CROSSING) {
      const { speed, cameOut, isInCrossing } = hotheadsRun(scene, false);
      expect(isInCrossing, `scene ${scene}: stands in a crossing`).toBe(false);
      expect(speed, `scene ${scene}: metres a second`).toBeLessThan(0.1);
      expect(cameOut, `scene ${scene}: his cop is out`).toBe(true);
    }
  });

  // mutation: sed -i 's/, peopleLimit(this.street, self, speed, out.steer, false, aimX, aimZ));/);/' src/game/ai/openworld-crime/pursuit-driver.ts
  it("when somebody stands in the lane there, then he stops short of them", () => {
    for (const scene of SCENES_DOWN_THE_LANE) {
      const { nearest } = hotheadsRun(scene, true);
      expect(nearest, `scene ${scene}: metres between his car's middle and them`).toBeGreaterThan(3.5);
      expect(nearest, `scene ${scene}: control: he came right up to them`).toBeLessThan(6);
    }
  });
});
