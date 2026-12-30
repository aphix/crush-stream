import { beforeAll, describe, expect, it } from "vitest";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import { SERVICE } from "../ai/civilians/litter-table.ts";
import { outageOf } from "../ai/civilians/society-outage.ts";
import { AMBULANCE } from "../ai/openworld-traffic/ambulance.ts";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { AmbulanceStages } from "./engine-openworld-ambulance.ts";
import { ServiceCars, TOW_CAR } from "./engine-openworld-services.ts";
import { CREW } from "./engine-openworld-takeover.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";

/** The city's vehicles and the body each is known by; a police car's is its own (`CarStyle`), light bar and all. */
const VEHICLES = [
  { name: "bus", body: "service-bus" },
  { name: "trash truck", body: "service-truck" },
  { name: "street sweeper", body: "service-sweeper" },
  { name: "ice cream truck", body: "service-ice-cream" },
  { name: "tow truck", body: "service-tow" },
  { name: "ambulance", body: "service-ambulance" },
  { name: "police car", body: "police" },
] as const;
type Vehicle = (typeof VEHICLES)[number];
const SERVICES: Partial<Record<Vehicle["name"], number>> = { bus: SERVICE.bus, "trash truck": SERVICE.truck, "street sweeper": SERVICE.sweeper, "ice cream truck": SERVICE.iceCream, "tow truck": TOW_CAR };

describe("given the real engine's city with one of its vehicles standing in the street by the player", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;
  const world = () => rig.engine["openWorld"];
  const traffic = () => world()["traffic"]!;

  /** Vehicle `name` out in the street beside the player's car, its driver at the wheel: its car. */
  function out({ name }: Vehicle): number {
    const fleet = traffic()["movers"];
    let car: number;
    if (name === "ambulance") {
      const { x, z } = rig.cars()[0]!.group.position;
      if (traffic().ambulanceCar() < 0) traffic().callAmbulance(x + 60, z, world()["seconds"]);
      for (let second = 0; second < 30 && traffic().ambulanceCar() < 0; second++) rig.run(1);
      car = traffic().ambulanceCar();
    } else if (name === "police car") {
      const { patrol } = world()["law"]!["scene"];
      car = patrol!.carIndexOf(patrol!["begin"](1, 60, 37, world()["seconds"]));
    } else {
      const { spots } = traffic()["context"];
      let far = 0;
      for (let spot = 0; spot < spots.count; spot++) if (fleet["context"].taken[spot] !== 1 && spots.stays[spot] !== 1) far = spot;
      const handle = fleet.stand(far, 0x808080);
      car = handle!.index;
      world()["serviceCars"].tell(world()["crowd"]!, SERVICES[name]!, car);
    }
    const body = rig.cars()[car]!;
    const own = rig.cars()[0]!.group.position;
    body.spawnFacing(own.x + 5, own.z, 0, 0);
    rig.run(0.1);
    return car;
  }

  const bodyOf = (car: number): string => {
    const { group, style } = rig.cars()[car]!;
    const shell = group.children.find(({ name, visible }) => visible && name.startsWith("service-"));
    return shell?.name ?? style.id;
  };
  /** What a guest who joins now would dress car `car` as; the police car's body is its slot's on every machine. */
  function joinersBodyOf(car: number): string {
    const crowd = world()["crowd"]!;
    world()["serviceCars"].tellAgain(crowd);
    world()["stages"].tellAgain(crowd);
    const [cars, stages] = [new ServiceCars(), new AmbulanceStages()];
    cars.hear(crowd.eventLog());
    stages.hear(crowd.eventLog());
    if (stages.body === car) return "service-ambulance";
    return VEHICLES.find(({ name }) => SERVICES[name] === cars.wears[car])?.body ?? rig.cars()[car]!.style.id;
  }

  const WAYS: Record<string, (car: number, vehicle: Vehicle) => void> = {
    "its driver steps out by himself": (car) => void world().putOut(car, SEAT_DRIVER, OUT_HOW.fled),
    "the player hauls him out and drives it": (car) => {
      world().putOut(car, SEAT_DRIVER, OUT_HOW.pulled);
      rig.sit(car);
    },
    "he is shot at the wheel and falls out": (car) => void world().putOut(car, SEAT_DRIVER, OUT_HOW.fell),
    "he is thrown out in a crash": (car) => {
      rig.cars()[car]!.driverOut = "windshield";
      rig.cars()[car]!.disable();
    },
    "its service gives it up and puts up another": (car, { name }) => {
      world().putOut(car, SEAT_DRIVER, OUT_HOW.fled);
      const service = SERVICES[name];
      if (service === undefined) return;
      world()["serviceCars"].tell(world()["crowd"]!, service, -1);
      const { spots } = traffic()["context"];
      const next = traffic()["movers"].stand(spots.count - 1, 0x808080);
      if (next !== null) world()["serviceCars"].tell(world()["crowd"]!, service, next.index);
    },
    "he gets out and the clock is moved": (car) => {
      world().putOut(car, SEAT_DRIVER, OUT_HOW.fled);
      rig.sit(car);
      world().setHour(12);
    },
  };

  beforeAll(async () => {
    rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  }, 60_000);

  // mutation: sed -i 's/^      if (car !== NO_CAR) this.wears\[car\] = service === PLAIN ? NO_CAR : service;/      if (service < CARS_TOLD \&\& this.carOf[service]! >= 0) this.wears[this.carOf[service]!] = NO_CAR;\n      if (car !== NO_CAR) this.wears[car] = service === PLAIN ? NO_CAR : service;/' src/game/engine/engine-openworld-services.ts
  for (const [way, happens] of Object.entries(WAYS)) {
    it(`when ${way}, then the bus, the trash truck, the sweeper, the ice cream truck, the tow truck, the ambulance and the police car each keep their body, here and for one who joins`, () => {
      for (const vehicle of VEHICLES) {
        // Out of the last one first: a car he sits in is no slot of the new traffic's.
        rig.freshAtWheel();
        world().restart();
        rig.run(1);
        const car = out(vehicle);
        expect(bodyOf(car), `control: the ${vehicle.name} at work`).toBe(vehicle.body);
        happens(car, vehicle);
        rig.run(1);
        expect(rig.cars()[car]!.stored, `control: the ${vehicle.name} still stands there`).toBe(false);
        expect(bodyOf(car), `the ${vehicle.name}`).toBe(vehicle.body);
        expect(joinersBodyOf(car), `the ${vehicle.name} for one who joins`).toBe(vehicle.body);
      }
    });
  }

  // mutation: sed -i 's/=== SERVICE.iceCream) return taken\[at\] as DeformableCar;/=== SERVICE.sweeper) return taken[at] as DeformableCar;/' src/game/engine/engine-openworld.ts
  it("when the player drives off in the ice cream truck and its service puts up another, then the jingle goes with him, and it is the other's once he has left his", () => {
    rig.freshAtWheel();
    world().restart();
    rig.run(1);
    const iceCream = VEHICLES.find(({ name }) => name === "ice cream truck")!;
    const car = out(iceCream);
    WAYS["the player hauls him out and drives it"]!(car, iceCream);
    rig.run(1);
    const { state } = world()["crowd"]!;
    expect(outageOf(SERVICE.iceCream, state.index.nodeCount - 1, state.index.nodeCount, true), "the wire's 16 bits hold the farthest theft").toBeLessThan(2 ** 16);
    const { spots } = traffic()["context"];
    const next = traffic()["movers"].stand(spots.count - 1, 0x808080)!;
    world()["serviceCars"].tell(world()["crowd"]!, SERVICE.iceCream, next.index);
    expect(world().iceCreamTruck(), "with him").toBe(rig.cars()[car]);
    rig.freshAtWheel();
    expect(world().iceCreamTruck(), "once he sits in his own").toBe(rig.cars()[next.index]);
  });

  // mutation: sed -i 's/^    if (this.ridesWithCrew(actor, car)) return;/    void 0;/' src/game/engine/engine-openworld-takeover.ts
  it("when the player sits down beside its driver, then each of the city's vehicles takes him along for a quarter of a minute, the driver at the wheel all the while (the tow truck's got out and left it to him)", () => {
    for (const vehicle of VEHICLES) {
      rig.freshAtWheel();
      world().restart();
      rig.run(1);
      const car = out(vehicle);
      const desk = rig.engine["desk"];
      desk.table.leave(0);
      desk.table.sit(0, car, 1);
      desk["takeovers"].sitsIn(0, car);
      rig.run(15);
      expect(desk.table.carOf(0), `he sits in the ${vehicle.name} still`).toBe(car);
      expect(world().cityDrives(car), `the ${vehicle.name}'s driver drives it still`).toBe(true);
      expect(bodyOf(car), `the ${vehicle.name}'s body`).toBe(vehicle.body);
    }
  });

  // mutation: sed -i 's/^    return hasPatient || isAfterHim ? CREW.refuses : CREW.takes;/    return CREW.takes;/' src/game/engine/engine-openworld.ts
  it("when somebody lies in the ambulance, or the police are after him, then that crew will not have him; every other takes him", () => {
    rig.freshAtWheel();
    world().restart();
    rig.run(1);
    const said = (car: number): number => world().crewSays(car, 0);
    const [bus, ambulance, cruiser] = ["bus", "ambulance", "police car"].map((wanted) => out(VEHICLES.find(({ name }) => name === wanted)!));
    expect([bus!, ambulance!, cruiser!].every((car) => said(car) === CREW.takes), "nothing the matter").toBe(true);
    expect(said(0), "his own car has no crew").toBe(CREW.none);
    traffic()["ambulance"].state = AMBULANCE.leaving;
    expect(said(ambulance!), "a patient in the back").toBe(CREW.refuses);
    const law = world()["law"]!;
    const asked = law.footChaseOf.bind(law);
    law.footChaseOf = () => true;
    try {
      expect(said(cruiser!), "wanted").toBe(CREW.refuses);
      expect(said(bus!), "the bus, though he is wanted").toBe(CREW.takes);
    } finally {
      law.footChaseOf = asked;
    }
  });
});
