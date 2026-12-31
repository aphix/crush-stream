import { describe, expect, it } from "vitest";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { GARAGE_DOOR } from "../../world/openworld/garage-bay.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { WEATHER_CHOICES } from "../../world/openworld/weather.ts";
import { buildCityTransit } from "../civilians/city-transit.ts";
import { DECISION_HZ } from "../civilians/civilian-constants.ts";
import { SERVICE_COUNT } from "../civilians/litter-table.ts";
import { GarageDoor } from "./garage-door.ts";
import { OpenWorldTraffic } from "./openworld-traffic.ts";
import type { TowDesk } from "./tow-truck.ts";
import { STANDING } from "./traffic-ports.ts";
import { Clock, FakeField, type KinematicCar, ProximitySight, STEP_SECONDS, stepField } from "./traffic-world.test-util.ts";

const map = buildOpenWorldMap(layOutLots());
/** From the middle of the truck to that of a car on a cable of no length (m). */
const APART = 4.6;
/** A game hour is a minute: what a car in a lane may stand, and the longest way there and home. */
const IN_LANE_S = 60;
const TRIP_S = 420;
/** A service that failed is out so long (s). */
const OUT_S = 180;
/** The truck's phases on the way to a car and on the road home. */
const COMING = 2;
const HOOKS = 3;
const HOMING = 4;
/** A car that has turned back is no farther (rad) than this off the line of the street (`TurnBack`). */
const ROUND = 0.5;
const LANE_SPOT = { x: -52, z: 37.15, yaw: 1.2 } as const;
const PARK_SPOT = { x: 24, z: 12, yaw: 0.6 } as const;
const PARK_SPOT_2 = { x: 40, z: -8, yaw: 0.6 } as const;

/** The city's traffic with its tow truck, on kinematic cars: what is on the cable stands behind the truck, as far off as the cable is long. */
class TowCity {
  readonly field = new FakeField();
  readonly clock = new Clock();
  readonly door = new GarageDoor();
  readonly traffic: OpenWorldTraffic;
  readonly tow: NonNullable<OpenWorldTraffic["tow"]>;
  /** How far up the door was each time a wreck was put away, by whomever, and the farthest up it ever was. */
  readonly doorAtReset: number[] = [];
  highest = 0;
  /** Who can take the truck out. */
  driver = 1;
  /** Where an officer has a clear view of now, nowhere for a start, and how often he was asked. */
  view: { x: number; z: number } | null = null;
  asked = 0;
  private tied = -1;
  private length = 0;
  /** Something holds the car on the cable where it is. */
  isCaught = false;

  /** `services`: the bus and the trash truck keep their timetables, from ten in the morning; `service`: how many cars there are for them and the tow truck, a phone's one or a desktop's four. */
  constructor(services = false, service = 1) {
    const size = { movers: 8 + service, kerb: 4, patrol: 2, ambulance: 0, service };
    const city = { transit: buildCityTransit(map, 150), seed: 0, weather: WEATHER_CHOICES.indexOf("rain"), startHour: 10, startWeekday: 5, litter: { ints: new Int32Array(SERVICE_COUNT) } };
    // A service that is out stays out for a while, as the brain's table has it.
    const desk = services ? { city, car: () => {}, out: (gone: number) => void (city.litter.ints[gone] = (this.clock.seconds + OUT_S) * DECISION_HZ) } : null;
    this.traffic = new OpenWorldTraffic(map.places, this.field.ports, new ProximitySight(this.field.ports), size, null, desk, this.desk());
    this.tow = this.traffic.tow!;
    this.repairInStore();
  }

  private desk(): TowDesk {
    return {
      door: () => this.door.open,
      isReported: (x, z) => {
        this.asked++;
        return this.view !== null && hypot2(x - this.view.x, z - this.view.z) < 1;
      },
      driver: () => this.driver,
      takeOut: () => {},
      comeIn: () => {},
      gone: () => {},
      steady: () => {},
      lift: () => {},
      tie: (truck, car) => {
        this.tied = car;
        this.field.ties.push([truck, car]);
        this.length = this.span();
        return 0;
      },
      span: () => (this.tied < 0 ? -1 : this.span()),
      wind: (_slot, length) => {
        this.length = length;
      },
      cut: () => {
        this.tied = -1;
        this.field.ties.length = 0;
      },
    };
  }

  private repairInStore(): void {
    const { putAway } = this.field.ports;
    this.field.ports.putAway = (id) => {
      const { deform } = this.field.cars[id]!;
      if (!deform.drivetrainAlive) this.doorAtReset.push(this.door.open);
      deform.drivetrainAlive = true;
      putAway(id);
    };
  }

  private span(): number {
    const [truck, car] = [this.field.cars[this.tow.carIndex]!.group.position, this.field.cars[this.tied]!.group.position];
    return Math.max(0, hypot2(truck.x - car.x, truck.z - car.z) - APART);
  }

  private pull(): void {
    if (this.tied < 0 || this.tow.carIndex < 0 || this.isCaught) return;
    const truck = this.field.cars[this.tow.carIndex]!;
    const car = this.field.cars[this.tied]!;
    const dx = car.group.position.x - truck.group.position.x;
    const dz = car.group.position.z - truck.group.position.z;
    const scale = (APART + this.length) / Math.max(1, hypot2(dx, dz));
    if (scale < 1) car.stand(truck.group.position.x + dx * scale, truck.group.position.z + dz * scale, Math.atan2(-dx, -dz));
  }

  /** Until `done`, `seconds` at most: how long it took, Infinity when it did not come. */
  run(seconds: number, done: () => boolean = () => false): number {
    const from = this.clock.seconds;
    while (this.clock.seconds - from < seconds) {
      stepField(this.field, this.traffic, this.clock);
      this.pull();
      this.door.step(this.field.cars[this.tow.carIndex], this.field.cars, STEP_SECONDS);
      this.highest = Math.max(this.highest, this.door.open);
      if (done()) return this.clock.seconds - from;
    }
    return Infinity;
  }

  /** Car `id` is a wreck at `spot`, and the player stands beside it: nobody but the truck may take it. */
  wreck(id: number, spot: { x: number; z: number; yaw: number }): void {
    const car = this.field.cars[id]!;
    this.field.ports.place(id, spot.x, spot.z, spot.yaw, null);
    car.crashed = true;
    car.deform.drivetrainAlive = false;
    this.field.cars[0]!.stand(spot.x, spot.z + 7, 0);
  }

  isBack(id: number): boolean {
    const car = this.field.cars[id]!;
    return car.deform.drivetrainAlive && hypot2(car.group.position.x - this.field.cars[0]!.group.position.x, car.group.position.z - this.field.cars[0]!.group.position.z) > 12;
  }
}

/** The first car of the traffic, of the police and of the kerb in a city that has run for a moment. */
function cityWith(kind: "traffic" | "police" | "kerb"): { city: TowCity; id: number } {
  const city = new TowCity();
  city.run(3);
  if (kind !== "police") return { city, id: kind === "traffic" ? 1 : city.field.cars.findIndex((car, id) => id >= city.traffic["patrolEnd"] && !car.stored) };
  const { traffic } = city;
  return { city, id: traffic.spawnDrivenCar(-1, traffic.nearestSpot(60, 37), traffic.nearestSpot(-60, -37), { urgent: true })!.index };
}

describe("given the garage's tow truck and a wreck a player stands beside", () => {
  // mutation: sed -i 's/^const FETCH_FROM_LANE_AFTER = 60;/const FETCH_FROM_LANE_AFTER = 6000;/' src/game/ai/openworld-traffic/tow-truck.ts
  it("when a car of the traffic, of the police or of the kerb lies in a lane, then none is gone within a game hour, and each is then fetched, put away behind the shut door alone, and whole", () => {
    for (const kind of ["traffic", "police", "kerb"] as const) {
      const { city, id } = cityWith(kind);
      city.wreck(id, LANE_SPOT);
      expect(city.run(IN_LANE_S - 2, () => city.isBack(id)), `${kind}: gone too soon`).toBe(Infinity);
      const { x, z } = city.field.cars[id]!.group.position;
      expect(hypot2(x - LANE_SPOT.x, z - LANE_SPOT.z), `${kind}: control: it lies there still`).toBeLessThan(1);
      expect(city.run(TRIP_S, () => city.isBack(id)), `${kind}: seconds until it is back`).toBeLessThan(TRIP_S);
      expect(city.doorAtReset.join(), `${kind}: how far up the door was as it was put away`).toBe("0");
      expect(city.highest, `${kind}: the door went up for it`).toBe(1);
    }
  });

  // mutation: sed -i 's/^    if (driver < 0) return;/    void driver;/' src/game/ai/openworld-traffic/tow-truck.ts
  it("when nobody in the city can drive the truck, then it stays in and the wreck waits, and once somebody can it is fetched", () => {
    const { city, id } = cityWith("traffic");
    city.wreck(id, LANE_SPOT);
    city.driver = -1;
    expect(city.run(3 * IN_LANE_S, () => city.tow.carIndex >= 0), "the truck is out with nobody at the wheel").toBe(Infinity);
    city.driver = 1;
    expect(city.run(TRIP_S, () => city.isBack(id)), "seconds until it is back").toBeLessThan(TRIP_S);
  });

  // mutation: sed -i 's/^const FETCH_AFTER = 120;/const FETCH_AFTER = 60;/' src/game/ai/openworld-traffic/tow-truck.ts
  it("when the cable is as short as it gets and something still holds the car away from the truck, then the truck lets go after a while and hooks it again", () => {
    const { city, id } = cityWith("traffic");
    city.wreck(id, LANE_SPOT);
    const hook = city.tow["hook"];
    expect(city.run(IN_LANE_S + TRIP_S, () => hook.isTied), "control: on the hook").toBeLessThan(IN_LANE_S + TRIP_S);
    city.isCaught = true;
    hook["length"] = 1;
    expect(city.run(10, () => !hook.isTied), "seconds until it lets go").toBeLessThan(10);
    city.isCaught = false;
    expect(city.run(TRIP_S, () => city.isBack(id)), "seconds until it is back").toBeLessThan(TRIP_S);
  });

  it("when it lies in the park, then it is fetched too, after two game hours", () => {
    const { city, id } = cityWith("traffic");
    city.wreck(id, PARK_SPOT);
    expect(city.run(2 * IN_LANE_S - 2, () => city.tow.carIndex >= 0), "the truck is out too soon").toBe(Infinity);
    expect(city.run(TRIP_S, () => city.isBack(id)), "seconds until it is back").toBeLessThan(TRIP_S);
  });

  // mutation: sed -i 's/^    if (ports.kept(id)) return false;/    if (false) return false;/' src/game/ai/openworld-traffic/tow-truck.ts
  it("when it is a player's own, then it stays, and once he has another it is fetched", () => {
    const { city, id } = cityWith("traffic");
    city.wreck(id, LANE_SPOT);
    city.traffic["context"].humans[id] = 1;
    city.field.kept.add(id);
    expect(city.run(3 * IN_LANE_S, () => city.tow.carIndex >= 0), "the truck came for his own car").toBe(Infinity);
    city.field.kept.delete(id);
    expect(city.run(IN_LANE_S + TRIP_S, () => city.isBack(id)), "seconds until the one he left is back").toBeLessThan(IN_LANE_S + TRIP_S);
  });

  it("when the bus has the one car a phone's city keeps for its services, then it gives that up and the wreck is fetched all the same", () => {
    const city = new TowCity(true);
    city.run(3);
    const bus = city.traffic.services!["duties"].find(({ handle }) => handle !== null);
    expect(bus, "control: a service is out").toBeDefined();
    city.wreck(1, LANE_SPOT);
    expect(city.run(IN_LANE_S + 2 * TRIP_S, () => city.isBack(1)), "seconds until it is back").toBeLessThan(IN_LANE_S + 2 * TRIP_S);
  });

  it("when the tow truck itself lies on its side, a player beside it, and every other car of the city's is out, then the trash truck gives its car up, the bus goes on, and the garage fetches the lying one with that", () => {
    const city = new TowCity(true, 4);
    city.run(3);
    city.wreck(1, PARK_SPOT);
    expect(city.run(3 * IN_LANE_S, () => city.tow.carIndex >= 0 && city.tow.phase === COMING), "seconds until the truck is on its way").toBeLessThan(3 * IN_LANE_S);
    const lying = city.tow.carIndex;
    city.wreck(lying, LANE_SPOT);
    const { parkingSpots } = city.traffic;
    const movers = city.traffic["movers"];
    city.run(2);
    expect(movers.stand(parkingSpots.stays.findIndex((stays, spot) => stays === 0 && city.traffic["context"].standing[spot] === STANDING.none), 0), "control: the fourth car is out too").not.toBeNull();
    const [bus, trash] = city.traffic.services!["duties"];
    expect([bus!.handle, trash!.handle].map((handle) => handle?.lost), "control: both are out").toEqual([false, false]);
    let busLeft = false;
    expect(city.run(IN_LANE_S + 2 * TRIP_S, () => {
      busLeft ||= bus!.done;
      return city.isBack(lying);
    }), "seconds until it is back").toBeLessThan(IN_LANE_S + 2 * TRIP_S);
    expect(busLeft, "the bus gave its car up").toBe(false);
    expect(city.doorAtReset, "how far up the garage's door was as it was put away").toEqual([0]);
  });

  it("when a tight bend brings the car on its hook before its nose, then the truck does not wait for that to drive on", () => {
    const { city, id } = cityWith("traffic");
    city.wreck(id, PARK_SPOT);
    const driver = city.traffic["movers"]["driver"];
    // Straight along a street, not yet turning in at the garage: what stands before its nose then stands in its way.
    const truckIsOff = (): boolean => {
      const truck = city.field.cars[city.tow.carIndex];
      return truck !== undefined && city.tow.phase === HOMING && driver.load[city.tow.carIndex] === id && truck.speed > 3 && Math.min(Math.abs(detSin(truck.yaw)), Math.abs(detCos(truck.yaw))) < 0.02;
    };
    expect(city.run(2 * IN_LANE_S + TRIP_S, truckIsOff), "control: it is on its way home").toBeLessThan(2 * IN_LANE_S + TRIP_S);
    const { group, yaw } = city.field.cars[city.tow.carIndex]!;
    city.field.cars[id]!.stand(group.position.x + 7 * detSin(yaw), group.position.z + 7 * detCos(yaw), yaw);
    city.traffic.drive(city.field.cars);
    city.traffic.inputOf(city.tow.carIndex, STEP_SECONDS);
    expect(driver["lead"]?.id, "the car it waits for").toBeUndefined();
  });

  // mutation: sed -i 's/const rank = (inLane ? 2 : 0) + /const rank = /' src/game/ai/openworld-traffic/tow-truck.ts
  it("when one in the park has lain longer than one in a lane, then the one in the lane is fetched first", () => {
    const { city, id } = cityWith("traffic");
    city.wreck(id, LANE_SPOT);
    city.wreck(id + 1, PARK_SPOT);
    city.tow["watch"]();
    city.tow["from"][id] = city.clock.seconds - 100;
    city.tow["from"][id + 1] = city.clock.seconds - 500;
    expect(city.tow["next"](), "the car it goes for").toBe(id);
  });
});

describe("given a wreck in a lane the tow truck comes along", () => {
  // mutation: sed -i 's/handle.arrived || this.hasTurnedBack || /handle.arrived || /' src/game/ai/openworld-traffic/tow-truck.ts
  it("when another beside it leaves no way round and the streets about are parked full, then the truck, which turns back before them, takes it on the hook from there, and does not drive off to a space round the corner and leave it for hours", () => {
    const { city, id } = cityWith("traffic");
    const { parkingSpots: spots } = city.traffic;
    for (let at = 0; at < spots.count; at++) if (spots.yaw[at] !== Math.PI / 2 && hypot2(spots.x[at]! - LANE_SPOT.x, spots.z[at]! - LANE_SPOT.z) < 45) city.traffic["context"].taken[at] = 1;
    city.wreck(id, LANE_SPOT);
    city.wreck(id + 1, { x: LANE_SPOT.x, z: LANE_SPOT.z - 3.2, yaw: -LANE_SPOT.yaw });
    city.tow["watch"]();
    city.tow["from"][id] = city.clock.seconds - IN_LANE_S - 1;
    expect(city.run(TRIP_S, () => city.tow.target === id), "seconds until it goes for it").toBeLessThan(TRIP_S);
    let goals = 0;
    let spot = -1;
    const movers = city.traffic["movers"];
    const isHooked = (): boolean => {
      const now = movers.spotOf(city.tow.carIndex);
      if (now !== spot) goals++;
      spot = now;
      return city.tow["hook"]["cable"] >= 0;
    };
    expect(city.run(TRIP_S, isHooked), "seconds until it is on the hook").toBeLessThan(TRIP_S);
    expect(goals, "control: the truck found the street shut and turned back").toBeGreaterThan(1);
    expect(city.tow["hook"]["leftTimes"][id], "times it was left").toBe(0);
  });

  // mutation: sed -i 's/ || !this.isPastFrom(spot, 0) || !this.isPastFrom(spot, PARKS_SHORT)) continue;/) continue;/' src/game/ai/openworld-traffic/tow-hook.ts
  it("when it lies anywhere along any lane, then the space the truck makes for has it behind it, far enough off for the cable, on the first try and the second", () => {
    const { city, id } = cityWith("traffic");
    const { tow, traffic } = city;
    const { network, parkingSpots: spots } = traffic;
    tow["hook"].target = id;
    let places = 0;
    const misses: string[] = [];
    for (let spot = 0; spot < spots.count; spot++) {
      const [sin, cos] = [detSin(spots.yaw[spot]!), detCos(spots.yaw[spot]!)];
      const aside = network.parkingOffset - network.laneOffset;
      for (const along of [-2, 0, 2]) {
        tow["hook"].x[id] = spots.x[spot]! + aside * cos + along * sin;
        tow["hook"].z[id] = spots.z[spot]! - aside * sin + along * cos;
        for (const time of [0, 1]) {
          tow["hook"]["leftTimes"][id] = time;
          const goal = tow["hook"].spotPast(id);
          places++;
          if (!tow["hook"].isPast(spots.x[goal]!, spots.z[goal]!, spots.yaw[goal]!, true)) misses.push(`(${tow["hook"].x[id]!.toFixed(1)}, ${tow["hook"].z[id]!.toFixed(1)}) try ${time + 1}`);
        }
      }
    }
    expect(places, "control: places looked at").toBeGreaterThan(1000);
    expect(misses.length, `places it is of no use to go for, the first ${misses[0]}`).toBe(0);
  });
});

describe("given a wreck in a lane, and a car parked in the space the tow truck would make for", () => {
  // mutation: sed -i 's/^    const free = this.spotOnASide(id, true);/    const free = this.spotOnASide(id, false);/' src/game/ai/openworld-traffic/tow-hook.ts
  it("when the truck comes for it, then it makes for a free space, and not up behind the parked car; with every space full it goes all the same", () => {
    const { city, id } = cityWith("traffic");
    city.wreck(id, LANE_SPOT);
    city.tow["watch"]();
    city.tow["hook"].target = id;
    const { standing } = city.traffic["context"];
    const full = city.tow["hook"].spotPast(id);
    standing[full] = STANDING.kerb;
    const goal = city.tow["hook"].spotPast(id);
    expect(goal, "the space it makes for").not.toBe(full);
    expect(standing[goal], "what stands there").toBe(STANDING.none);
    standing.fill(STANDING.kerb);
    expect(city.tow["hook"].spotPast(id), "with every space full").toBeGreaterThanOrEqual(0);
  });
});

describe("given a wreck in a crossing that shuts the street the tow truck comes along", () => {
  /** How long (s) until the truck stops to let its hook down for it, how many spaces it made for till then, and how far (rad) it is off the line of a street as it does. */
  function hooking() {
    const { city, id } = cityWith("traffic");
    city.wreck(id, { x: 66, z: 35, yaw: 0.2 });
    city.field.cars[0]!.stand(66, 75, 0);
    city.tow["watch"]();
    city.tow["from"][id] = city.clock.seconds - 2 * IN_LANE_S;
    const movers = city.traffic["movers"];
    const { back } = movers["driver"];
    const spaces = new Set<number>();
    let hasTurned = false;
    const seconds = city.run(TRIP_S, () => {
      if (city.tow.phase === COMING) spaces.add(movers.spotOf(city.tow.carIndex));
      hasTurned ||= city.tow.carIndex >= 0 && back.isBusy(city.tow.carIndex);
      return city.tow.phase === HOOKS;
    });
    expect(hasTurned, "control: the truck turned back before it").toBe(true);
    const { yaw } = city.field.cars[city.tow.carIndex]!;
    return { seconds, spaces: spaces.size, askew: Math.asin(Math.min(Math.abs(detSin(yaw)), Math.abs(detCos(yaw)))) };
  }

  // mutation: sed -i 's/handle.arrived || this.hasTurnedBack || /handle.arrived || /' src/game/ai/openworld-traffic/tow-truck.ts
  it("when the way round leads to the same space as before, then the truck takes it on the hook where it has turned back, and does not drive round the block first", () => {
    const { seconds, spaces } = hooking();
    expect(spaces, "control: spaces it made for").toBe(1);
    expect(seconds, "seconds until it hooks it").toBeLessThan(IN_LANE_S);
  });

  // mutation: sed -i 's/isItsWay \&\& !isTurning \&\& /isItsWay \&\& /' src/game/ai/openworld-traffic/tow-truck.ts
  it("when the truck turns back before it, then it lets the hook down only once it is round, as near to the line of the street as any car that has turned", () => {
    expect(hooking().askew, "off the line of the street (rad)").toBeLessThan(ROUND);
  });
});

describe("given two wrecks in the park", () => {
  /** The first has lain there 100 s longer; an officer has the second in plain sight when `seen`. */
  function twoWrecks(seen: boolean) {
    const { city, id } = cityWith("traffic");
    city.wreck(id, PARK_SPOT_2);
    city.wreck(id + 1, PARK_SPOT);
    city.run(1);
    city.tow["from"][id] = city.clock.seconds - 100;
    if (seen) city.view = PARK_SPOT;
    return { city, older: id, newer: id + 1 };
  }

  // mutation: sed -i 's/ \&\& this.desk.isReported(x, z)) this.reported\[id\] = 1;/) void x;/' src/game/ai/openworld-traffic/tow-truck.ts
  it("when an officer walks past the newer one, then the truck sets out for it at once and has it home before the older one, which nobody has reported", () => {
    const { city, older, newer } = twoWrecks(true);
    expect(city.run(3, () => city.tow.carIndex >= 0), "seconds until the truck is out").toBeLessThan(3);
    city.view = null;
    expect(city.run(TRIP_S, () => city.isBack(newer)), "seconds until the reported one is back").toBeLessThan(TRIP_S);
    expect(city.isBack(older), "the older one is back before it").toBe(false);
  });

  it("when nobody comes past, then the truck stays in until the older one has lain there two game hours, and goes for that one (guard)", () => {
    const { city, older } = twoWrecks(false);
    expect(city.run(18, () => city.tow.carIndex >= 0), "the truck is out too soon").toBe(Infinity);
    expect(city.asked, "control: it was asked whether anybody sees them").toBeGreaterThan(0);
    expect(city.run(60, () => city.tow.target >= 0), "seconds until it goes for one").toBeLessThan(60);
    expect(city.tow.target, "the one it goes for").toBe(older);
  });

  // mutation: sed -i 's/const rank = (inLane ? 2 : 0) + /const rank = /' src/game/ai/openworld-traffic/tow-truck.ts
  it("when a third lies in a lane and is due, then it is fetched before the reported one", () => {
    const { city, newer } = twoWrecks(true);
    city.wreck(newer + 1, LANE_SPOT);
    city.tow["watch"]();
    city.tow["from"][newer + 1] = city.clock.seconds - IN_LANE_S - 1;
    expect(city.tow["next"](), "the car it goes for").toBe(newer + 1);
  });

  // mutation: sed -i 's/this.reported\[id\] === 0 \&\& (isWreck/(isWreck/' src/game/ai/openworld-traffic/tow-truck.ts
  it("when both are reported, then nobody is asked about them again", () => {
    const { city, older } = twoWrecks(true);
    city.run(1);
    city.view = PARK_SPOT_2;
    city.run(1);
    expect(city.tow["reported"][older], "control: the older one is reported too").toBe(1);
    const { asked } = city;
    city.run(2);
    expect(city.asked, "times asked").toBe(asked);
  });
});

describe("given an officer who has a car in plain sight that needs no tow truck sent for it", () => {
  // mutation: sed -i 's/if (id !== this.target \&\& this.reported/if (this.reported/' src/game/ai/openworld-traffic/tow-truck.ts
  it("when it is a wreck nobody has reported that hangs on the truck's hook already, then he is not asked about it", () => {
    const { city, id } = cityWith("traffic");
    city.wreck(id, PARK_SPOT);
    city.run(1);
    expect(city.asked, "control: before the truck was after it he was asked").toBeGreaterThan(0);
    city.tow["from"][id] = city.clock.seconds - 2 * IN_LANE_S;
    expect(city.run(TRIP_S, () => city.tow.phase === HOMING), "seconds until it is on its way home").toBeLessThan(TRIP_S);
    const { asked } = city;
    city.run(5);
    expect(city.tow.phase, "control: it still is").toBe(HOMING);
    expect(city.asked, "times asked").toBe(asked);
  });

  // mutation: sed -i 's/this.fleet.spotOf(id) < 0) \&\& this.desk/this.fleet.handleAt(id) === null) \&\& this.desk/' src/game/ai/openworld-traffic/tow-truck.ts
  it("when it is a sound parked car somebody pushed out into the street, whose driver takes it back to a space by himself, then the truck stays in", () => {
    const city = new TowCity();
    const movers = city.traffic["movers"];
    const parked = (): number => city.field.cars.findIndex((_, id) => movers.holdOf(id)?.lease === "ambient" && movers.holdOf(id)?.state === "parked");
    expect(city.run(TRIP_S, () => parked() >= 0), "control: a car of the traffic parks").toBeLessThan(TRIP_S);
    const id = parked();
    const car = city.field.cars[id]!;
    const { x, z } = car.group.position;
    car.stand(x + 5 * detCos(car.yaw), z - 5 * detSin(car.yaw), car.yaw);
    city.view = { x: car.group.position.x, z: car.group.position.z };
    expect(city.run(3, () => movers.isAstray(id)), "control: it stands where it does not belong").toBeLessThan(3);
    expect(city.run(20, () => city.tow.carIndex >= 0), "the truck is out for it").toBe(Infinity);
    expect(hypot2(car.group.position.x - city.view.x, car.group.position.z - city.view.z), "control: its driver has taken it from there").toBeGreaterThan(1);
  });
});

describe("given the tow truck on its way, and a street a car shuts", () => {
  /** Whether the truck turns off before the lane it is about to go into, which car `by` shuts, as it fetches car `target`. */
  function turnsOff(by: number, target: number): boolean {
    const { city } = cityWith("traffic");
    city.wreck(target, LANE_SPOT);
    const movers = city.traffic["movers"];
    const { streets } = movers["driver"];
    const slotOf = (): number => city.tow.carIndex - movers.first;
    const laneAhead = (): number => (city.tow["handle"]?.driver === null ? movers["driver"].laneAhead(city.tow.carIndex, movers["routes"][slotOf()]!) : -1);
    expect(city.run(IN_LANE_S + 60, () => laneAhead() >= 0), "control: it comes to the mouth of a street").toBeLessThan(IN_LANE_S + 60);
    streets.find(by, laneAhead(), 5, city.field.cars[by]!.snapshot(by), city.clock.seconds);
    return movers["seesShutStreet"](slotOf());
  }

  // mutation: sed -i 's/ || (this.handles\[slot\]!.tows \&\& streets.shutBy(lane) === this.handles\[slot\]!.fetches)) return false;/ || this.handles[slot]!.tows) return false;/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when it is another car that shuts it, then it goes round as any driver does, and when it is the one it fetches, then it goes on to it", () => {
    expect(turnsOff(3, 1), "another car's").toBe(true);
    expect(turnsOff(1, 1), "the one it fetches").toBe(false);
  });
});

describe("given the garage's roller door", () => {
  const truckAt = (x: number, z: number, yaw: number): KinematicCar[] => {
    const { cars, ports } = new FakeField();
    ports.ensureCars(3);
    for (const car of cars) car.stand(300, 300, 0);
    cars[1]!.stand(x, z, yaw);
    return cars;
  };
  const stepFor = (door: GarageDoor, cars: readonly KinematicCar[], seconds: number, truck = cars[1]): number => {
    for (let step = 0; step < seconds / STEP_SECONDS; step++) door.step(truck, cars, STEP_SECONDS);
    return door.open;
  };

  // mutation: sed -i 's/^    if (!goesUp \&\& this.open > 0 \&\& isDoorwayTaken(cars)) return;/    if (cars.length < 0) return;/' src/game/ai/openworld-traffic/garage-door.ts
  it("when the truck comes up the lane, stands in the doorway with a car behind it, and is in, then the door is up, stays up over the car, and is down", () => {
    const door = new GarageDoor();
    const cars = truckAt(GARAGE_DOOR.x - 20, GARAGE_DOOR.z - 8.3, Math.PI / 2);
    expect(stepFor(door, cars, 5), "the truck comes").toBe(1);
    cars[1]!.stand(GARAGE_DOOR.x, GARAGE_DOOR.z + 10, 0);
    cars[2]!.stand(GARAGE_DOOR.x, GARAGE_DOOR.z + 2, 0);
    expect(stepFor(door, cars, 5), "the car is in the doorway").toBe(1);
    cars[2]!.stand(GARAGE_DOOR.x, GARAGE_DOOR.z + 4.5, 0);
    expect(stepFor(door, cars, 5), "both are in").toBe(0);
  });

  // mutation: sed -i 's/^  return deep > -STREET_DEEP \&\& past > -COMES_FROM \&\& past < GONE_BY \&\& detSin(truck.yaw) > -0.5;/  return true;/' src/game/ai/openworld-traffic/garage-door.ts
  it("when there is no truck out, or it is in another street, then the door stays down", () => {
    const door = new GarageDoor();
    const cars = truckAt(GARAGE_DOOR.x + 60 * detSin(1), GARAGE_DOOR.z - 60 * detCos(1), 0);
    expect(stepFor(door, cars, 5), "in another street").toBe(0);
    for (let step = 0; step < 60; step++) door.step(undefined, cars, STEP_SECONDS);
    expect(door.open, "none is out").toBe(0);
  });
});
