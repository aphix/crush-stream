import * as THREE from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { TRAIT, traitOf } from "../ai/civilians/civilian-traits.ts";
import { COMPANY, COMPANY_LINE } from "../ai/civilians/driver-nerve.ts";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { blankCarPick } from "./openworld-struck.ts";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import { SERVICE } from "../ai/civilians/litter-table.ts";
import { outageOf } from "../ai/civilians/society-outage.ts";
import { AMBULANCE } from "../ai/openworld-traffic/ambulance.ts";
import { doorName, SIGNS } from "../present/door-names.ts";
import { driverLook } from "../present/driver-look.ts";
import { BARE_SPRAY, sprayStateOf } from "../present/spray.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { AmbulanceStages } from "./engine-openworld-ambulance.ts";
import { REPO_CAR, ServiceCars, TOW_CAR } from "./engine-openworld-services.ts";
import { CREW } from "./engine-openworld-takeover.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

/** The city's vehicles and the body each is known by; a police car's is its own (`CarStyle`), light bar and all. */
const VEHICLES = [
  { name: "bus", body: "service-bus" },
  { name: "trash truck", body: "service-truck" },
  { name: "street sweeper", body: "service-sweeper" },
  { name: "ice cream truck", body: "service-ice-cream" },
  { name: "tow truck", body: "service-tow" },
  { name: "private tow truck", body: "service-repo" },
  { name: "ambulance", body: "service-ambulance" },
  { name: "police car", body: "police" },
] as const;
type Vehicle = (typeof VEHICLES)[number];
/** Half a man's height (m): thrown head first, his middle comes no nearer than this to what stops him. */
const HALF_A_MAN = 0.9;
const SERVICES: Partial<Record<Vehicle["name"], number>> = { bus: SERVICE.bus, "trash truck": SERVICE.truck, "street sweeper": SERVICE.sweeper, "ice cream truck": SERVICE.iceCream, "tow truck": TOW_CAR, "private tow truck": REPO_CAR };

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
      if (SERVICES[vehicle.name] !== undefined) expect(world().holdOf(car).service, `the ${vehicle.name} in a player's report`).toBe(vehicle.name);
    }
  });

  it("when somebody nervous drives and the player sits down beside her, then she says what she does: a crew at work offers him a lift, and only a car of her own is his to keep", () => {
    for (const vehicle of VEHICLES) {
      rig.freshAtWheel();
      world().restart();
      rig.run(1);
      const car = out(vehicle);
      const { state } = world()["crowd"]!;
      const nervous = Array.from({ length: state.capacity }, (_, who) => who).find((who) => traitOf(state, who, TRAIT.neuroticism) > 0.7);
      const drives = vi.spyOn(world().people, "occupantAt").mockReturnValue(nervous!);
      const line = world().companyLine(car, false)?.line;
      // A guest has no traffic of his own.
      const hosts = traffic();
      world()["traffic"] = null;
      const guests = world().companyLine(car, false)?.line;
      world()["traffic"] = hosts;
      drives.mockRestore();
      expect(line, `in the ${vehicle.name}`).toBe(COMPANY_LINE[world().crewSays(car, 0) === CREW.takes ? COMPANY.drivesOn : COMPANY.getsOut]);
      expect(guests, `in the ${vehicle.name}, as a guest reads it`).toBe(line);
    }
  });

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

  /** Vehicle `vehicle` parked in the street with nobody at its wheel, and the player on foot beside its back: its car. */
  function parked(vehicle: Vehicle): DeformableCar {
    rig.freshAtWheel();
    world().restart();
    rig.run(1);
    const index = out(vehicle);
    world().putOut(index, SEAT_DRIVER, OUT_HOW.fled);
    const car = rig.cars()[index]!;
    const own = rig.cars()[0]!.group.position;
    car.spawnFacing(own.x + 5, own.z, 0, 0);
    rig.run(1);
    // As a drawn frame does: without it a shot still meets the vehicle that stood here before, which is put away by now.
    rig.engine["scene"].updateMatrixWorld();
    // Within reach of all of it: what nobody is near is not in the dummies' world.
    const beside = inWorld(car, 1.7, 0, -1.5);
    rig.standAt(beside.x, beside.z, -Math.PI / 2);
    return car;
  }

  const inWorld = (car: DeformableCar, x: number, y: number, z: number): THREE.Vector3 => {
    car.group.updateMatrixWorld(true);
    return car.group.localToWorld(new THREE.Vector3(x, y, z));
  };

  /** What is sprayed on the outside of car `car`'s front doors, left and right. */
  const onDoors = (car: DeformableCar): unknown[] => car.lookMeshes().doors.map(({ material }) => sprayStateOf(material as THREE.Material)?.uniforms.sprayMap?.value);

  /** How far (m) a shot from `from` toward `to` goes before it meets a car, as drawn; Infinity: none. */
  function shot(from: THREE.Vector3, to: THREE.Vector3): number {
    const way = to.clone().sub(from);
    const length = way.length();
    way.normalize();
    const pick = blankCarPick();
    rig.engine["pickCar"](Object.assign(new LookRay(), { eyeX: from.x, eyeY: from.y, eyeZ: from.z, dirX: way.x, dirY: way.y, dirZ: way.z }), length, pick);
    return pick.along;
  }

  it("when he is put on top of each vehicle's back, then he stands there at the height it is drawn", () => {
    for (const vehicle of VEHICLES) {
      const car = parked(vehicle);
      const [high, low] = [inWorld(car, 0.55, 3, -1.5), inWorld(car, 0.55, 0, -1.5)];
      const top = high.y - shot(high, low);
      expect(top, `control: the ${vehicle.name}'s top (m)`).toBeGreaterThan(0.6);
      const ragdolls = rig.engine["ragdolls"];
      const onRoad = rig.torso().y;
      ragdolls.stopWalker();
      ragdolls.startWalker(new THREE.Vector3(high.x, top + 0.05, high.z), 0, { cop: false, look: driverLook(1, 0) });
      rig.run(1.5);
      expect(ragdolls.walker.state, `on the ${vehicle.name}: on his feet`).toBe("stand");
      expect(Math.abs(rig.torso().y - onRoad - top), `on the ${vehicle.name}: his height over it against his height over the road (m)`).toBeLessThan(0.08);
    }
  });

  it("when a ball is swept at each vehicle from both sides, from behind and from above, then it stops where a shot meets the body, and goes on where a shot does", () => {
    const BALL = 0.02;
    const PROBES = [
      ...[1.22, 1.6, 1.9].flatMap((y) => [-1.1, -1.9].flatMap((z) => [1, -1].map((side) => [[side * 3, y, z], [-side * 0.2, y, z]] as const))),
      ...[1.22, 1.6, 1.9].map((y) => [[0.5, y, -5], [0.5, y, -1.6]] as const),
      ...[-1.1, -1.6].map((z) => [[0.5, 3.4, z], [0.5, 0.3, z]] as const),
    ];
    // The roof and what stands on it, a cruiser's light bar: small, so there only for who stands by the door.
    const ROOF = [-0.45, -0.3, -0.15, 0].map((z) => [[0.35, 3.4, z], [0.35, 0.9, z]] as const);
    for (const vehicle of VEHICLES) {
      const car = parked(vehicle);
      const wrong: string[] = [];
      let hits = 0;
      for (const [at, [a, b]] of [...PROBES, ...ROOF].entries()) {
        if (at === PROBES.length) {
          const door = inWorld(car, 1.4, 0, -0.2);
          rig.standAt(door.x, door.z, -Math.PI / 2);
          rig.run(0.2);
        }
        const [from, to] = [inWorld(car, a[0], a[1], a[2]), inWorld(car, b[0], b[1], b[2])];
        const length = from.distanceTo(to);
        const way = to.clone().sub(from).normalize();
        const drawn = shot(from, to);
        const clear = rig.engine["ragdolls"].sightClear(from.x, from.y, from.z, way.x, way.y, way.z, length, BALL);
        const solid = clear < length ? clear + BALL : Infinity;
        if (drawn < Infinity) hits++;
        if (drawn !== solid && !(Math.abs(drawn - solid) < 0.1)) wrong.push(`from ${a.join()}: drawn at ${drawn.toFixed(2)}, solid at ${solid.toFixed(2)}`);
      }
      expect(hits, `control: the ${vehicle.name} is met`).toBeGreaterThan(1);
      expect(wrong.length, `${vehicle.name}: ${wrong.join("; ")}`).toBe(0);
    }
  });

  it("when he walks at each vehicle's side for three seconds, and somebody is thrown at it, then neither is ever inside what is drawn", () => {
    for (const vehicle of VEHICLES) {
      const car = parked(vehicle);
      const ragdolls = rig.engine["ragdolls"];
      /** How deep (m) `at` is inside the car's side as drawn at its height, 0 for outside. */
      const depth = (at: THREE.Vector3): number => {
        const local = car.group.worldToLocal(at.clone());
        const [from, to] = [inWorld(car, 3, local.y, local.z), inWorld(car, 0, local.y, local.z)];
        const side = 3 - shot(from, to);
        return local.z < -0.7 && local.z > -2.3 && Math.abs(local.x) < side ? side - Math.abs(local.x) : 0;
      };
      let deepest = 0;
      const heading = Math.atan2(car.group.position.x - rig.torso().x, 0);
      for (let step = 0; step < 30; step++) {
        ragdolls.walker.heading = heading;
        ragdolls.walker.command = 1.4;
        ragdolls.walker.ask();
        rig.run(0.1);
        deepest = Math.max(deepest, depth(rig.torso()));
      }
      expect(deepest, `the ${vehicle.name}: walked into (m)`).toBeLessThan(0.05);
      // From the side he is not on, over the bed's own walls.
      const from = inWorld(car, -2.4, 2, -1.5);
      const slot = ragdolls.place(from, new THREE.Quaternion(), inWorld(car, 0, 2, -1.5).sub(from).normalize().multiplyScalar(6), new THREE.Vector3(), 30, -1, { cop: false, look: driverLook(1, 0) });
      const torso = new THREE.Vector3();
      let thrown = 0;
      let nearest = Infinity;
      for (let step = 0; step < 60; step++) {
        rig.run(FRAME);
        if (!ragdolls.torso(slot, torso, null)) continue;
        thrown = Math.max(thrown, depth(torso));
        nearest = Math.min(nearest, Math.abs(car.group.worldToLocal(torso.clone()).x));
      }
      const side = 3 - shot(inWorld(car, 3, 1.6, -1.5), inWorld(car, 0, 1.6, -1.5));
      expect(nearest, `control: some part of him came to the ${vehicle.name}'s side, ${side.toFixed(2)} m out`).toBeLessThan(Math.max(side, 1) + HALF_A_MAN);
      expect(thrown, `the ${vehicle.name}: thrown into (m)`).toBeLessThan(0.1);
    }
  });

  it("when a truck with a name on its doors opens both, then the name is on the doors and nothing hangs in the doorways; a car another service takes over has that one's name, and one put away has none", () => {
    const named = { "street sweeper": SIGNS.sweeper, "ice cream truck": SIGNS.iceCream, "tow truck": SIGNS.tow, "private tow truck": SIGNS.repo } as const;
    for (const vehicle of VEHICLES) {
      const sign = Object.entries(named).find(([name]) => name === vehicle.name)?.[1];
      if (sign === undefined) continue;
      const car = parked(vehicle);
      const texture = doorName(sign)!.texture;
      // Identity, not equality: a failing deep compare prints both pictures.
      expect(onDoors(car).every((picture) => picture === texture), `the ${vehicle.name}'s name on both doors`).toBe(true);
      for (const side of [-1, 1]) car.setDoorOpen(side, 1.1);
      rig.run(0.1);
      for (const side of [-1, 1]) {
        const met = shot(inWorld(car, side * 3, 0.8, -0.05), inWorld(car, 0, 0.8, -0.05));
        expect(met, `the ${vehicle.name}, side ${side}: how far a shot goes that enters by the doorway (m)`).toBeGreaterThan(3 - 0.72);
      }
      const [next, nextSign] = sign === SIGNS.sweeper ? [SERVICE.iceCream, SIGNS.iceCream] as const : [SERVICE.sweeper, SIGNS.sweeper] as const;
      world()["serviceCars"].tell(world()["crowd"]!, next, rig.cars().indexOf(car));
      rig.run(0.1);
      expect(onDoors(car).every((picture) => picture === doorName(nextSign)!.texture), `the ${vehicle.name} taken over by another service`).toBe(true);
      // The word that a car was put away stands after the last service.
      world()["serviceCars"].tell(world()["crowd"]!, REPO_CAR + 1, rig.cars().indexOf(car));
      rig.run(0.1);
      expect(onDoors(car).every((picture) => picture === BARE_SPRAY), `the ${vehicle.name} put away`).toBe(true);
    }
  });
});
