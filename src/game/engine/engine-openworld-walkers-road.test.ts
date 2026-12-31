import { describe, expect, it } from "vitest";
import { buildFixtureMap } from "../ai/civilians/civilian-graph.test-util.ts";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { CAR_DOOR, carDoorSpot, type DoorSpot } from "../ai/civilians/civilian-car-door.ts";
import { RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import { FRAME_SECONDS } from "../ai/civilians/civilian-crowd.test-util.ts";
import { AMBULANCE } from "../ai/openworld-traffic/ambulance.ts";
import type { OpenWorldTraffic } from "../ai/openworld-traffic/openworld-traffic.ts";
import { EVERYDAY_BODIES, PERSON_GAP } from "../ai/openworld-traffic/traffic-constants.ts";
import { residentBody } from "../ai/openworld-traffic/traffic-look.ts";
import { FakeField, STEP_SECONDS, HOLD } from "../ai/openworld-traffic/traffic-world.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { BODY_POSTURE, makeFootRecord } from "../net/body-codec.ts";
import { CAR_STYLES } from "../vehicle/car-variants.ts";
import { residentSpotAt } from "../world/openworld/openworld-parking.ts";
import { OpenWorldDirector, type OpenWorldPorts } from "./engine-openworld.ts";
import { idleOpenWorldPorts } from "./openworld-cull-ports.test-util.ts";

const map = buildFixtureMap();
const HOME = { x: -100, z: -45 };
const WORK = { x: 120, z: 60 };
/** The car is under way after this long (s), and a walker is put this far (m) ahead of it on its lane: before the signal that holds it at about 50 m on. */
const UNDER_WAY_S = 6;
const AHEAD_M = 20;
/** How long (s) the car has to stop short of the walker, or to go by his spot when nobody is there. */
const WAIT_S = 6;
const GUEST_CAR = 1;
/** A man steps out this far (m) ahead of the car's middle: inside its braking distance at cruise. The car's nose (a sedan's half length and a body's radius) touches him at this distance from its middle. */
const STEPS_OUT_M = 3;
const NOSE_REACH_M = 2.5;

/** A solo host's director whose traffic stands on a fake field, with a car of the traffic cruising down its lane, and the host's own walker where `walker` says (null: in a car). */
function laneWorld() {
  const field = new FakeField();
  const walker: { at: { x: number; z: number } | null } = { at: null };
  const ports: OpenWorldPorts = {
    ...idleOpenWorldPorts(),
    traffic: { ...field.ports, setFreeDrivers: () => {}, makeLights: () => ({ update: () => {}, darken: () => {}, dispose: () => {} }) },
    foot: (out) => {
      if (walker.at === null) return false;
      out.x = walker.at.x;
      out.z = walker.at.z;
      out.velocityX = 0;
      out.velocityZ = 0;
      return true;
    },
  };
  const director = new OpenWorldDirector(ports);
  director.startOpenWorld(map);
  director.frame(FRAME_SECONDS);
  const traffic = director["traffic"] as OpenWorldTraffic;
  const car = traffic.spawnDrivenCar(3, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z))!;
  const body = field.cars[car.index]!;
  /** One sim step as the engine runs it: the cars move on the traffic's inputs, the director steps its crowd and its traffic, and a frame follows. */
  function step(): void {
    traffic.drive(field.cars);
    for (let id = 0; id < field.cars.length; id++) {
      const other = field.cars[id]!;
      if (!other.stored) other.run(field.seats.has(id) ? HOLD : (traffic.inputOf(id, STEP_SECONDS) ?? HOLD), STEP_SECONDS);
    }
    director.step(STEP_SECONDS);
    director.frame(STEP_SECONDS);
  }
  function run(seconds: number): void {
    for (let n = 0; n < seconds / STEP_SECONDS; n++) step();
  }
  /** The spot `AHEAD_M` m in front of the car now, on its lane. */
  function ahead(distance = AHEAD_M): { x: number; z: number; dirX: number; dirZ: number } {
    const dirX = detSin(body.yaw);
    const dirZ = detCos(body.yaw);
    return { x: body.group.position.x + dirX * distance, z: body.group.position.z + dirZ * distance, dirX, dirZ };
  }
  /** How far (m) the car is past `spot` along its lane's direction at the moment `ahead` was read: negative while it is short of it. */
  function past(spot: { x: number; z: number; dirX: number; dirZ: number }): number {
    return (body.group.position.x - spot.x) * spot.dirX + (body.group.position.z - spot.z) * spot.dirZ;
  }
  return { director, traffic, field, body, walker, run, ahead, past };
}

describe("given a resident getting into the car that stands for her, which wears another body than hers", () => {
  const RESIDENT = 7;
  const hers = CAR_STYLES[residentBody(RESIDENT)];
  /** A body whose front seat, and so whose door, is elsewhere than in hers. */
  const other = EVERYDAY_BODIES.find((body) => Math.abs(CAR_STYLES[body].seats.front[2] - hers.seats.front[2]) > 0.1)!;
  const blankSpot = (): DoorSpot => ({ x: 0, z: 0, yaw: 0, feetY: 0, surfaceY: 0, floorY: 0 });

  /** That car standing in the space the brain puts hers in at some door; asks for her clip's spot, null when it is not drawn. */
  function atHerCar() {
    const { director, traffic, field } = laneWorld();
    const crowd = director["crowd"];
    must(crowd, "the crowd");
    const { driverDoors } = crowd;
    must(driverDoors, "the driver's doors");
    const spots = traffic.parkingSpots;
    const place = map.places.findIndex((at) => residentSpotAt(spots, at.doorX, at.doorZ, RESIDENT) >= 0);
    const { doorX, doorZ } = map.places[place]!;
    const spot = residentSpotAt(spots, doorX, doorZ, RESIDENT);
    const row = RESIDENT * RESIDENT_INT_STRIDE;
    crowd.state.ints[row + RESIDENT_INT.carOwner] = RESIDENT;
    crowd.state.ints[row + RESIDENT_INT.carPlace] = place;
    const kerb = traffic["kerb"];
    kerb["standIn"](0, spot);
    traffic["context"].residentSpot[RESIDENT] = spot;
    traffic["context"].taken[spot] = 1;
    field.cars[kerb.carAt(spot)]!.style = { id: other };
    const ask = (): DoorSpot | null => {
      const out = blankSpot();
      return driverDoors(RESIDENT, ACTIVITY.carIn, out) ? out : null;
    };
    return { field, spots, spot, ask };
  }

  it("when the player is alone, then her clip is drawn at that car's own driver's door, not where hers would have it", () => {
    const { spots, spot, ask } = atHerCar();
    const door = ask();
    must(door, "her clip's spot");
    const want = blankSpot();
    const inHers = blankSpot();
    carDoorSpot(spots.x[spot]!, spots.z[spot]!, spots.yaw[spot]!, 0, CAR_STYLES[other], want);
    carDoorSpot(spots.x[spot]!, spots.z[spot]!, spots.yaw[spot]!, 0, hers, inHers);
    expect(hypot2(want.x - inHers.x, want.z - inHers.z), "control: the two doors are apart (m)").toBeGreaterThan(0.1);
    expect(hypot2(door.x - want.x, door.z - want.z), "from that car's door (m)").toBeLessThan(1e-3);
    expect(door.floorY, "her soles' height on that car's own floor").toBeCloseTo(CAR_STYLES[other].tubs[0]![2] + CAR_DOOR.soleOverFloor, 5);
  });

  it("when a guest is in the room, who could not tell the car is hers, then no clip is drawn", () => {
    const { field, ask } = atHerCar();
    expect(ask(), "control: drawn while the player is alone").not.toBe(null);
    field.guest = true;
    expect(ask(), "her clip's spot").toBe(null);
  });
});

describe("given a car of the traffic under way on its lane and a player on foot ahead of it", () => {
  it("when nobody is on foot, then the car goes by the spot (control)", () => {
    const { body, run, ahead, past } = laneWorld();
    run(UNDER_WAY_S);
    expect(body.speed, "it is under way").toBeGreaterThan(3);
    const spot = ahead();
    run(WAIT_S);
    expect(past(spot), "metres past the spot").toBeGreaterThan(0);
  });

  it("when the host's own walker is in its lane (the foot port reads his torso, standing or lying), then the car stops short of him and waits, and goes by once he has gone", () => {
    const { body, walker, run, ahead, past } = laneWorld();
    run(UNDER_WAY_S);
    const spot = ahead();
    walker.at = spot;
    run(WAIT_S);
    expect(body.speed, "it waits for him").toBeLessThan(0.3);
    expect(past(spot), "metres past him: clear of him").toBeLessThan(-(PERSON_GAP - 1));
    walker.at = null;
    run(WAIT_S);
    expect(past(spot), "metres past his spot once he has gone").toBeGreaterThan(0);
  });

  for (const [name, posture] of [["stands", BODY_POSTURE.stand], ["lies", BODY_POSTURE.down]] as const) {
    it(`when a guest's walker ${name} in its lane on the host, then the car stops short of him and waits`, () => {
      const { director, body, run, ahead, past } = laneWorld();
      run(UNDER_WAY_S);
      const spot = ahead();
      const foot = makeFootRecord();
      foot.seq = 1;
      foot.x = spot.x;
      foot.z = spot.z;
      foot.posture = posture;
      director.hearFoot(GUEST_CAR, foot);
      run(WAIT_S);
      expect(body.speed, "it waits for him").toBeLessThan(0.3);
      expect(past(spot), "metres past him: clear of him").toBeLessThan(-(PERSON_GAP - 1));
    });
  }

  it("when the ambulance's crew kneel by someone run down in its lane, then the car stops short of them and waits, and goes by once the ambulance has loaded", () => {
    const { director, traffic, body, run, ahead, past } = laneWorld();
    run(UNDER_WAY_S);
    const spot = ahead();
    const ambulance = traffic["ambulance"];
    ambulance.sceneX = spot.x;
    ambulance.sceneZ = spot.z;
    ambulance.state = AMBULANCE.loading;
    run(WAIT_S);
    const medics = director["medics"];
    must(medics, "the medics");
    expect(Array.from(medics.poses.shown), "control: both medics kneel there").toEqual([1, 1, 0, 0]);
    expect(body.speed, "it waits for the crew").toBeLessThan(0.3);
    expect(past(spot), "metres past the one run down: clear of the crew").toBeLessThan(-(PERSON_GAP - 1));
    ambulance.state = AMBULANCE.idle;
    run(WAIT_S);
    expect(past(spot), "metres past the spot once they have gone").toBeGreaterThan(0);
  });

  it("when the host's walker steps out 3 m ahead of the car at cruise, then the car cannot stop: its nose reaches him faster than the run-down rows' 5 m/s throw needs", () => {
    const { body, walker, run, ahead } = laneWorld();
    run(UNDER_WAY_S);
    walker.at = ahead(STEPS_OUT_M);
    let speedAtNose = -1;
    for (let n = 0; n < WAIT_S / STEP_SECONDS && speedAtNose < 0; n++) {
      run(STEP_SECONDS);
      if (hypot2(walker.at.x - body.group.position.x, walker.at.z - body.group.position.z) <= NOSE_REACH_M) speedAtNose = body.speed;
    }
    expect(speedAtNose, "the car's nose reached him").toBeGreaterThan(0);
    expect(speedAtNose, "its speed there (m/s): over the run-down rows' throw speed").toBeGreaterThan(5);
  });
});
