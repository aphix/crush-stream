import * as THREE from "three";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { residentNameText } from "../ai/civilians/civilian-mood.ts";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import { SERVICE } from "../ai/civilians/litter-table.ts";
import { WORLD } from "../contact/tether.ts";
import { FRAME_HZ, MAX_TETHERS } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { GARAGE_DOOR } from "../world/openworld/garage-bay.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";

/** Where the truck stands, back to a car in the lane behind it, up the lane from the garage; and where it stands with one in the park beside it. */
const TRUCK_IN_LANE = { x: -40, z: 37.15, yaw: Math.PI / 2 } as const;
const CAR_IN_LANE = { x: -47, z: 37.15 } as const;
const TRUCK_BY_PARK = { x: 11.8, z: 31.2, yaw: -Math.PI / 2 } as const;
const CAR_IN_PARK = { x: 24, z: 7 } as const;
/** In the far lane of the street along the park's east side. */
const TRUCK_ACROSS = { x: 67.3, z: -3, yaw: Math.PI } as const;
const HOOKS = 3;
const HOME_S = 60;

describe("given the real engine's city with its tow truck out", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;
  const traffic = () => rig.engine["openWorld"]["traffic"]!;
  const tow = () => traffic().tow!;
  const up = (id: number): number => new THREE.Vector3(0, 1, 0).applyQuaternion(rig.cars()[id]!.group.quaternion).y;

  function stand(id: number, x: number, z: number, yaw: number): void {
    const car = rig.cars()[id]!;
    const { y } = car.group.position;
    car.stored = false;
    car.group.visible = true;
    car.spawnFacing(x, z, yaw, 0);
    car.group.position.y = y;
  }

  /** The truck, out for wreck `id`, stands at `truck` and lets its hook down. */
  function hook(id: number, truck: { x: number; z: number; yaw: number }): void {
    const { x, z } = rig.cars()[id]!.group.position;
    tow()["unhook"]();
    rig.run(1);
    tow()["from"][id] = tow()["seconds"] - 200;
    tow()["hook"].x[id] = x;
    tow()["hook"].z[id] = z;
    for (let second = 0; second < 20 && tow().carIndex < 0; second++) rig.run(1);
    stand(tow().carIndex, truck.x, truck.z, truck.yaw);
    tow()["hook"].target = id;
    tow()["handle"]!.fetches = id;
    tow()["hook"]["tries"] = 0;
    tow()["begin"](HOOKS, true);
  }

  /** Runs up to `seconds`, no longer than `goesOn`, and counts what two cars have to do with each other: contacts and hits to be heard near them, and how near (m) their middles come. */
  function between(truck: number, car: number, seconds: number, goesOn: () => boolean): { contacts: number; least: number } {
    const { engine } = rig;
    const seen = { contacts: 0, least: Infinity };
    const isTheirs = (a: number, b: number): boolean => (a === truck && b === car) || (a === car && b === truck);
    const pairHit = vi.spyOn(engine as unknown as { pairHit(a: number, b: number, hit: unknown): void }, "pairHit").mockImplementation((a, b) => void (isTheirs(a, b) && seen.contacts++));
    const partTouch = vi.spyOn(engine as unknown as { partTouch(a: number, b: number): void }, "partTouch").mockImplementation((a, b) => void (isTheirs(a, b) && seen.contacts++));
    for (let at = 0; at < seconds * FRAME_HZ && goesOn(); at++) {
      rig.run(1 / FRAME_HZ);
      const [front, back] = [rig.cars()[truck]!.group.position, rig.cars()[car]!.group.position];
      seen.least = Math.min(seen.least, hypot2(front.x - back.x, front.z - back.z));
    }
    pairHit.mockRestore();
    partTouch.mockRestore();
    return seen;
  }

  beforeAll(async () => {
    rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  }, 60_000);

  beforeEach(() => {
    rig.freshAtWheel();
    rig.run(2);
  });

  // mutation: sed -i '/^          if (this.race.free) for (let id = 0; id < this.carCount; id++)/d' src/game/engine/engine.ts
  it("when the player is at the wheel, then the city knows him to be near his car, so nothing beside it is put away behind his back", () => {
    const { x, z } = rig.cars()[0]!.group.position;
    expect(rig.engine["openWorld"].sight.near(x, z, 1)).toBe(true);
  });

  // mutation: sed -i 's/, police: this.law?.patrolModeOf(id) ?? null };/, police: null };/' src/game/engine/engine-openworld.ts
  it("when a report is asked what holds a police car on a call, the bus and the player's own car, then it names the errand, the service and nothing", () => {
    const world = rig.engine["openWorld"];
    const { patrol } = world["law"]!["scene"];
    const said = (id: number): string => {
      const { service, traffic: hold, police } = world.holdOf(id);
      return `${service} ${hold?.lease} ${police}`;
    };
    const slot = patrol!["begin"](1, 60, 37, world["seconds"]);
    expect(slot, "control: a police car is sent").toBeGreaterThanOrEqual(0);
    expect(said(patrol!.carIndexOf(slot))).toBe("null patrol toScene");
    const bus = traffic()["serviceFrom"];
    world["serviceCars"].wears[bus] = SERVICE.bus;
    expect(said(bus)).toBe("bus service null");
    world["serviceCars"].wears[bus] = -1;
    expect(said(0)).toBe("null undefined null");
  });

  // mutation: sed -i 's/^const ROLL_SECONDS = 3;/const ROLL_SECONDS = 3000;/' src/game/ai/openworld-traffic/garage-door.ts
  it("when a police car on its roof lies in the lane, then it is hooked, towed in through the open door, and whole again only once that is shut", () => {
    const id = rig.cars().findIndex((car, at) => at >= traffic()["patrolFrom"] && !car.stored);
    stand(0, -36, 44.4, -1.2);
    stand(id, CAR_IN_LANE.x, CAR_IN_LANE.z, 1.2);
    const { group } = rig.cars()[id]!;
    group.quaternion.multiply(new THREE.Quaternion(0, 0, 1, 0));
    group.position.y += 1.4;
    hook(id, TRUCK_IN_LANE);
    expect(up(id), "control: on its roof").toBeLessThan(-0.5);
    const world = rig.engine["openWorld"];
    const driver = world["people"].occupantAt(tow().carIndex, SEAT_DRIVER);
    expect(driver, "who drives the truck").toBeGreaterThanOrEqual(0);
    const { state } = world["crowd"]!;
    const { title, lines } = world["carLook"].text(tow().carIndex, state, 0);
    expect(`${title}, ${lines[1]}`, "the panel, the truck looked at").toBe(`Tow truck, driver: ${residentNameText(state, driver)}`);
    const door = rig.engine["openWorld"]["garageDoor"];
    let farthestIn = -Infinity;
    let openWhenGone = -1;
    for (let second = 0; second < HOME_S && openWhenGone < 0; second++) {
      rig.run(0.5);
      if (tow().target === id) farthestIn = Math.max(farthestIn, group.position.z);
      else openWhenGone = door.open;
    }
    expect(farthestIn, "it came into the bay (m)").toBeGreaterThan(GARAGE_DOOR.z + 3);
    expect(openWhenGone, "how far up the door was when it was put away").toBe(0);
    expect(rig.cars()[id]!.deform.drivetrainAlive, "it is whole").toBe(true);
    expect(up(id), "and on its wheels").toBeGreaterThan(0.9);
  });

  // mutation: sed -i 's/^const WIND_SPEED = 1.2;/const WIND_SPEED = 0;/' src/game/ai/openworld-traffic/tow-hook.ts
  it("when a wreck stands in the park, then the truck stays in its street and winches it out over the grass, and tows it off in line behind it", () => {
    stand(0, CAR_IN_PARK.x + 5, CAR_IN_PARK.z + 5, -1.2);
    stand(1, CAR_IN_PARK.x, CAR_IN_PARK.z, 0.6);
    rig.cars()[1]!.disable();
    hook(1, TRUCK_BY_PARK);
    const truck = rig.cars()[tow().carIndex]!.group.position;
    rig.run(20);
    expect(hypot2(truck.x - TRUCK_BY_PARK.x, truck.z - TRUCK_BY_PARK.z), "how far the winch drew the truck (m)").toBeLessThan(1.5);
    expect(rig.cars()[1]!.group.position.z, "the car is at the curb").toBeGreaterThan(21);
    rig.run(14);
    const { group, yaw } = rig.cars()[1]!;
    const behind = hypot2(truck.x - group.position.x, truck.z - group.position.z);
    expect(behind, "it follows the truck (m)").toBeLessThan(7);
    expect(((truck.x - group.position.x) * Math.sin(yaw) + (truck.z - group.position.z) * Math.cos(yaw)) / behind, "its nose to it").toBeGreaterThan(0.95);
    expect(up(1), "on its wheels").toBeGreaterThan(0.9);
  });

  // mutation: sed -i 's/^        this.race.propStands(index, stands);/        this.race.propStands(index, false);/' src/game/engine/engine.ts
  it("when a heavy dead car stands in the park across from it, straight to its side, near, far or behind a tree, then the truck stays on its wheels and draws it in, but lets go of the one the tree holds", () => {
    const id = rig.cars().findIndex((car, at) => at > 0 && car.style.id === "pickup" && at !== tow().carIndex);
    for (const [metres, yaw, isHeld] of [[5, 3.67, false], [11, 5.76, false], [19, 5.76, true]] as const) {
      stand(0, 78, 20, 0);
      stand(id, 58.6 - metres, 8, yaw);
      rig.cars()[id]!.disable();
      hook(id, TRUCK_ACROSS);
      const from = rig.cars()[id]!.group.position.x;
      const truck = tow().carIndex;
      let least = 1;
      for (let step = 0; step < 100; step++) {
        rig.run(0.25);
        least = Math.min(least, up(truck));
      }
      expect(least, `the car ${metres} m into the park: how upright the truck stayed (1: level)`).toBeGreaterThan(0.85);
      if (isHeld) expect(tow()["hook"]["tries"], "behind the tree: tries given up").toBeGreaterThan(0);
      else expect(rig.cars()[id]!.group.position.x - from, `the car ${metres} m into the park: how far it was drawn (m)`).toBeGreaterThan(5);
    }
  });

  it("when cars of different builds, one that rolls and dead ones, hang on it by the nose or by the tail, its tailgate down, then it pulls each along and never touches it", () => {
    const pool = rig.cars().flatMap((car, id) => (id > 0 && id < traffic()["patrolFrom"] ? [{ id, style: car.style.id }] : []));
    const builds = pool.filter(({ style }, at) => pool.findIndex((other) => other.style === style) === at).slice(0, 4);
    expect(builds.length, "builds").toBeGreaterThan(2);
    for (const [at, { id, style }] of builds.entries()) {
      for (const byNose of at === 0 || style === "pickup" ? [true, false] : [at % 2 === 0]) {
        const which = `${style}, ${byNose ? "by the nose" : "by the tail"}`;
        stand(0, -36, 44.4, -1.2);
        stand(id, CAR_IN_LANE.x, CAR_IN_LANE.z, byNose ? TRUCK_IN_LANE.yaw : -TRUCK_IN_LANE.yaw);
        // The first one rolls, as a car just left does; the city would take the others for its own.
        if (at > 0) rig.cars()[id]!.disable();
        hook(id, TRUCK_IN_LANE);
        const truck = tow().carIndex;
        expect(truck, "another car is the truck").not.toBe(id);
        const body = rig.cars()[truck]!;
        body.setLidOpen(body.lidHinge().spec.stop);
        const { contacts, least } = between(truck, id, 14, () => tow().target === id);
        expect(contacts, `${which}: contacts, the two ${least.toFixed(2)} m apart at least`).toBe(0);
        expect(rig.cars()[id]!.group.position.x - CAR_IN_LANE.x, `${which}: how far it came along (m)`).toBeGreaterThan(8);
        // Out of the next one's way.
        rig.engine["storeTrafficCar"](rig.cars()[id]!, id, true);
      }
    }
  }, 120_000);

  it("when the car behind it is caught on something on the way, then the cable is let go of at once, not paid out", () => {
    stand(0, -36, 44.4, -1.2);
    stand(1, CAR_IN_LANE.x, CAR_IN_LANE.z, TRUCK_IN_LANE.yaw);
    rig.cars()[1]!.disable();
    hook(1, TRUCK_IN_LANE);
    for (let t = 0; t < 20 && tow()["phase"] === HOOKS; t += 0.25) rig.run(0.25);
    expect(tow()["phase"], "control: under way").not.toBe(HOOKS);
    const { tethers } = rig.engine["world"];
    const held = tethers.open(0);
    const { x, y, z } = rig.cars()[1]!.group.position;
    tethers.setEnd(held, 0, WORLD, x - 2, y, z);
    tethers.setEnd(held, 1, 1, 0, 0, -1);
    tethers.fit(held, rig.cars());
    const { cable, desk } = tow()["hook"] as unknown as { cable: number; desk: { span(slot: number): number } };
    let longest = 0;
    let seconds = 0;
    for (; seconds < 15 && desk.span(cable) >= 0; seconds += 0.1) {
      longest = Math.max(longest, desk.span(cable));
      rig.run(0.1);
    }
    tethers.release(held);
    rig.engine["storeTrafficCar"](rig.cars()[1]!, 1, true);
    expect(seconds, "how long till it was off (s)").toBeLessThan(15);
    expect(longest, "the longest the cable got (m)").toBeLessThan(5);
  });

  it("when the player drives at the garage's roller door, then he stops at it while it is down and is through while it is up", () => {
    const door = rig.engine["openWorld"]["garageDoor"];
    const step = door.step;
    const driveAt = (open: number): number => {
      door.step = () => void (door.open = open);
      stand(0, GARAGE_DOOR.x, GARAGE_DOOR.z - 7, 0);
      rig.run(0.2);
      rig.hold("KeyW", 1.6);
      return rig.cars()[0]!.group.position.z - GARAGE_DOOR.z;
    };
    try {
      expect(driveAt(1), "through the open door (m past it)").toBeGreaterThan(1);
      expect(driveAt(0), "at the shut door (m past it)").toBeLessThan(0);
    } finally {
      door.step = step;
    }
  });

  // mutation: sed -i 's/ \&\& tethers.owner(slot) < 0;/;/' src/game/engine/engine.ts
  // mutation: sed -i '/^          if (tethers.count === MAX_TETHERS) return -1;/d' src/game/engine/engine.ts
  it("when the room's cables run out, then a hook that takes the truck's slot is not taken for its cable nor cut with it, and the truck takes nobody's", () => {
    const { tethers } = rig.engine["world"];
    const { desk } = tow() as unknown as { desk: { tie(truck: number, car: number, byNose: boolean): number; span(slot: number): number; cut(slot: number): void } };
    const [truck, wreck] = [1, 2];
    stand(truck, TRUCK_IN_LANE.x, TRUCK_IN_LANE.z, TRUCK_IN_LANE.yaw);
    stand(wreck, CAR_IN_LANE.x, CAR_IN_LANE.z, TRUCK_IN_LANE.yaw);
    for (let slot = 0; slot < MAX_TETHERS; slot++) if (tethers.isAlive(slot)) tethers.release(slot);
    const cable = desk.tie(truck, wreck, true);
    expect(desk.span(cable), "control: tied").toBeGreaterThan(0);
    const player = 0;
    for (let k = 0; k < MAX_TETHERS && tethers.owner(cable) !== player; k++) {
      const slot = tethers.open(player);
      tethers.setEnd(slot, 0, truck, 0, 0, 0);
      tethers.setEnd(slot, 1, wreck, 0, 0, 0);
    }
    expect(tethers.count, "control: a full set").toBe(MAX_TETHERS);
    expect(tethers.owner(cable), "control: his in its slot").toBe(player);
    expect(desk.span(cable), "gone").toBe(-1);
    desk.cut(cable);
    expect(tethers.isAlive(cable), "his is left").toBe(true);
    expect(desk.tie(truck, wreck, true), "none for the truck").toBe(-1);
    for (let slot = 0; slot < MAX_TETHERS; slot++) tethers.release(slot);
    for (const id of [truck, wreck]) rig.engine["storeTrafficCar"](rig.cars()[id]!, id, true);
  });

  // mutation: sed -i 's/^      if (car !== NO_CAR) this.wears\[car\] = service === PLAIN ? NO_CAR : service;/      if (service < CARS_TOLD \&\& this.carOf[service]! >= 0) this.wears[this.carOf[service]!] = NO_CAR;\n      if (car !== NO_CAR) this.wears[car] = service === PLAIN ? NO_CAR : service;/' src/game/engine/engine-openworld-services.ts
  it("when its driver gets out on an errand, then the garage has that truck no more, and the one she left is a tow truck still, by its body and by its name (it turned into a plain pickup at once)", () => {
    const wreck = traffic().ambulanceBody() + 1;
    stand(wreck, CAR_IN_LANE.x, CAR_IN_LANE.z, 0);
    rig.cars()[wreck]!.disable();
    hook(wreck, TRUCK_IN_LANE);
    const truck = tow().carIndex;
    const world = rig.engine["openWorld"];
    rig.run(0.1);
    const body = () => rig.cars()[truck]!.group.getObjectByName("service-tow")?.visible;
    expect(body(), "control: at work").toBe(true);
    world.putOut(truck, SEAT_DRIVER, OUT_HOW.fled);
    rig.run(1);
    expect(tow().carIndex, "control: the garage's errand with it is over").not.toBe(truck);
    expect(rig.cars()[truck]!.stored, "control: it stands there").toBe(false);
    expect(body(), "its body").toBe(true);
    expect(world["carLook"].text(truck, null, 0).title).toBe("Tow truck");
  });
});
