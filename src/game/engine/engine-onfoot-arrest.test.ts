import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { stationOf } from "../ai/openworld-crime/arrests.ts";
import { ESCORT_SPEED } from "../ai/openworld-crime/crime-constants.ts";
import type { FootArrestPorts } from "../ai/openworld-crime/offence-source.ts";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { DOING } from "../net/body-codec.ts";
import { must } from "../kernel/must.test-util.ts";
import { planBlocks } from "../world/openworld/openworld-blocks.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { BLEND_SECONDS } from "../present/walker-camera.ts";
import { wrapAngle } from "../present/walker-math.ts";
import { nearestRoad } from "./engine-headless.test-util.ts";
import { CELL_STAY_S } from "./engine-onfoot-cell.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

/** Long enough after a reset for what it did to show (s). */
const AFTER_RESET_S = 0.3;
/** How far the law leads him (m), and the longest his walker takes to get there (s). */
const LED_M = 5;
const LED_WITHIN_S = 8;
/** He stands within this far (m) of where the law set him down, and has not moved more than this far (m) in a second of holding the keys he may not use. */
const SET_DOWN_M = 0.5;
const STAYS_M = 0.5;
/** Once set down with a diagonal held, he has turned onto it within this long (s), and his way is then read over this long (s), to within this (rad: 5 degrees, a stride's sway). */
const TURNED_S = 1;
const TRAVEL_S = 0.5;
const DIAGONAL_TOLERANCE = (5 * Math.PI) / 180;
/** The patrol car stands this far from his own car on the lawn (m). */
const PATROL_CAR_OFFSET_M = 60;
/** Another player and the car he drives, in which this one rides: on the lawn this far (m) from his own, on the other side from the patrol car. */
const OTHER = 3;
const RIDDEN = 2;
const RIDDEN_OFFSET_M = 20;
/** A guest, whose start car this is, and the car he took from the street and last drove: on the lawn this far (m) from the host's. */
const GUEST = 1;
const GUESTS_TAKEN = 4;
const TAKEN_OFFSET_M = 40;
/** Well inside the climb out of a car, which takes 0.8 s, and the climb in, 0.6 s. */
const HALF_WAY_S = 0.3;
/** The car he climbs into stands this far (m) out from his own car's driver's door, and this far behind it, its passenger door facing him; and a speed (m/s) at which nobody may step out of a car. */
const BESIDE_M = 5;
const BEHIND_M = 4;
const TOO_FAST_MPS = 8;
/** Slow enough for the police to hold him in it, and too fast to step out of by himself. */
const STILL_ROLLS_MPS = 4;
/** A guest's start car stands this far (m) or more from its start: a reset of it would show. */
const OFF_ITS_START_M = 20;
/** Set down at the station's door he is held in one of its cells, and let out of it by now (s); the cells are within this far (m) of the door. */
const SERVED_S = CELL_STAY_S + 0.5;
const IN_STATION_M = 16;
/** The law sets him down so far (m) from the station's door that he is not held in it. */
const ALONG_STREET_M = 4.5;
/** The car he left is on the road within this far of the station's door (m): `roadSpotNear`'s reach and a road's width. */
const KERB_WITHIN_M = 60;

/** The first lawn of the open world: the park's open ground, where nothing stands between him and a car. */
const lawn = planBlocks(layOutLots().geometry).playable.find((block) => block.park)!.lawn!;
const lawnMiddle = new THREE.Vector3((lawn.x0 + lawn.x1) / 2, 0, (lawn.z0 + lawn.z1) / 2);

describe("given the real engine on the open world, the player on foot on the park's lawn and a patrol car 60 m off", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;
  const car = () => rig.cars()[0]!;
  const patrol = () => rig.cars()[1]!;
  /** What the engine's law ports are handed: the arrest's four calls, as the law makes them. */
  const law = (): FootArrestPorts => {
    const { law: ports } = rig.engine["openWorld"]["ports"];
    must(ports, "the engine gives law ports");
    return ports.footArrest;
  };

  beforeAll(async () => {
    rig = await OnFootRig.boot("#scene=openworld&seed=beef");
    rig.run(0.5);
  });
  beforeEach(() => {
    rig.engine.pace.reset();
    rig.normalTime();
    rig.engine["onFoot"].reset();
    rig.engine["ragdolls"].reset();
    car().spawnFacing(lawnMiddle.x, lawnMiddle.z, 0, 0);
    car().group.visible = true;
    // The rest of the field is put out of the way: a spot the traffic stands on would move the car along the road.
    for (let i = 1; i < rig.cars().length; i++) rig.cars()[i]!.group.visible = false;
    rig.place(1, lawnMiddle.x + PATROL_CAR_OFFSET_M, lawnMiddle.z);
    rig.engine["desk"].table.leave(OTHER);
    rig.sit(0);
    rig.run(0.3);
  });
  afterAll(() => rig.dispose());

  /** Out of the car and busted: the law has him. */
  function busted(): THREE.Vector3 {
    rig.getOut();
    law().busted(0);
    return rig.torso();
  }

  it("when the law has him, then no control of his acts: R does not put him in a car, and the walking keys do not move him", () => {
    const stood = busted();
    const where = car().group.position.clone();
    rig.holdReset();
    rig.run(AFTER_RESET_S);
    rig.hold("KeyW", 1);
    expect(rig.phase(), "he is in custody").toBe("arrested");
    expect(rig.engine["ragdolls"].walker.active, "his walker is still out on the street").toBe(true);
    expect(rig.torso().distanceTo(stood), "the keys did not walk him").toBeLessThan(STAYS_M);
    expect(car().group.position.distanceTo(where), "R did not bring his car back").toBeLessThan(STAYS_M);
  });

  it("when the law has him, then the line under the view says he is under arrest, not that he may get in", () => {
    busted();
    rig.run(0.3);
    const told = vi.spyOn(rig.engine["openWorld"], "arrestedFor");
    told.mockReturnValue("");
    expect(rig.engine["onFoot"].prompt(), "nobody has said what for").toBe("Under arrest");
    told.mockReturnValue("you hit somebody");
    expect(rig.engine["onFoot"].prompt(), "with what for").toBe("Under arrest: you hit somebody");
    told.mockRestore();
  });

  // mutation: sed -i 's/^      if (this.host.canBreakOut()) this.host.breakOut();/      void this.host;/' src/game/engine/engine-onfoot.ts
  it("when the police car he rides in has crashed, then the line under the view says he can climb out, F does it, and he stands there with the controls his again and his own car where he left it", () => {
    busted();
    law().taken(1);
    rig.run(0.3);
    const world = rig.engine["openWorld"];
    const where = car().group.position.clone();
    const asked = vi.spyOn(world, "breakOut").mockReturnValue(undefined);
    rig.press("KeyF");
    expect(asked, "with no crash").not.toHaveBeenCalled();
    const crashed = vi.spyOn(world, "canBreakOut").mockReturnValue(true);
    try {
      expect(rig.engine["onFoot"].prompt(), "the prompt").toBe("E, F or Y: climb out and run");
      rig.press("KeyF");
      expect(asked, "after it").toHaveBeenCalledTimes(1);
      // Where it is now: this row's police car is one of the city's everyday cars, which somebody may drive off in meanwhile.
      const out = patrol().group.position.clone();
      law().freed(out.x - 2, out.z, 0);
      rig.run(0.5);
      expect(rig.phase(), "on foot").toBe("onFoot");
      expect(rig.engine["ragdolls"].walker.active, "his walker is out").toBe(true);
      expect(hypot2(rig.torso().x - (out.x - 2), rig.torso().z - out.z), "beside the police car (m)").toBeLessThan(SET_DOWN_M * 2);
      expect(car().group.position.distanceTo(where), "his own car stays (m)").toBeLessThan(STAYS_M);
    } finally {
      asked.mockRestore();
      crashed.mockRestore();
    }
  });

  // mutation: sed -i '/^      if (!this.ride.waiting) this.giveUpSeat();/d' src/game/engine/engine-onfoot.ts
  it("when the police have him out of a car that still rolls, then its seat is free as soon as he stands in the street, and set down on foot he may get in again", () => {
    const { table } = rig.engine["desk"];
    car().spawnFacing(lawnMiddle.x, lawnMiddle.z, 0, STILL_ROLLS_MPS);
    law().busted(0);
    expect(table.carOf(0), "control: nobody gets up by himself from a seat that rolls").toBe(0);
    law().led(car().group.position.x + 3, car().group.position.z);
    expect(rig.engine["ragdolls"].walker.active, "he stands in the street").toBe(true);
    expect(table.carOf(0), "the car whose seat he has").toBe(-1);
    law().delivered(lawnMiddle.x, lawnMiddle.z, 0);
    rig.run(AFTER_RESET_S);
    // It was brought to the nearest road: back onto the open lawn, where nothing stands in his way.
    rig.place(0, lawnMiddle.x + BEHIND_M, lawnMiddle.z);
    rig.walkToDoor(car());
    rig.press("Enter");
    rig.run(1.5);
    expect(rig.phase(), "after the get-in control at his car's door").toBe("inCar");
  });

  // mutation: in engine-onfoot.ts `standFree`, leave out `if (!this.ride.waiting) this.giveUpSeat();`
  it("when the cop who had him out of a rolling car goes down before he has led him a step, then he stands in the street and that car's seat is free", () => {
    const { table } = rig.engine["desk"];
    car().spawnFacing(lawnMiddle.x, lawnMiddle.z, 0, STILL_ROLLS_MPS);
    law().busted(0);
    expect(table.carOf(0), "control: he still has the seat").toBe(0);
    law().delivered(lawnMiddle.x + BESIDE_M, lawnMiddle.z, 0);
    expect(rig.engine["ragdolls"].walker.active, "he stands in the street").toBe(true);
    expect(table.carOf(0), "the car whose seat he has").toBe(-1);
  });

  it("when his cop leads him five metres from his car, then his walker walks there on its own", () => {
    busted();
    const target = rig.beside(car(), LED_M, 0);
    law().led(target.x, target.z);
    for (let t = 0; t < LED_WITHIN_S && hypot2(rig.torso().x - target.x, rig.torso().z - target.z) > SET_DOWN_M * 2; t += 0.5) rig.run(0.5);
    expect(hypot2(rig.torso().x - target.x, rig.torso().z - target.z), "he is where he was led").toBeLessThanOrEqual(SET_DOWN_M * 2);
    expect(rig.phase(), "still in custody").toBe("arrested");
  });

  it("when a patrol car takes him, then his walker is gone and the camera is on that car", () => {
    busted();
    law().taken(1);
    rig.run(3);
    const seat = rig.engine["seat"];
    const eye = rig.engine["camera"].position;
    expect(rig.engine["ragdolls"].walker.active, "off the street").toBe(false);
    expect(rig.phase(), "still in custody").toBe("arrested");
    expect(seat.mode === "follow" && seat.carIndex === 1, "the seat follows the patrol car").toBe(true);
    expect(eye.distanceTo(patrol().group.position), "the camera is by the patrol car").toBeLessThan(eye.distanceTo(car().group.position));
  });

  it("when the patrol car that has him lets him out again, then his walker stands where the cop has him and is led on, still in custody", () => {
    busted();
    law().taken(1);
    rig.run(0.3);
    const target = rig.beside(car(), LED_M, 0);
    law().led(target.x, target.z);
    rig.run(0.5);
    expect(rig.engine["ragdolls"].walker.active, "on the street again").toBe(true);
    expect(hypot2(rig.torso().x - target.x, rig.torso().z - target.z), "where he was let out").toBeLessThan(SET_DOWN_M * 2);
    expect(rig.phase(), "still in custody").toBe("arrested");
    law().led(target.x + LED_M, target.z);
    rig.run(2);
    expect(rig.torso().x, "led on").toBeGreaterThan(target.x + 0.5);
  });

  it("when a patrol car has him and he holds R, then his car stays where it was left", () => {
    busted();
    const where = car().group.position.clone();
    law().taken(1);
    rig.run(0.3);
    rig.holdReset();
    rig.run(AFTER_RESET_S);
    expect(rig.phase(), "still in custody").toBe("arrested");
    expect(car().group.position.distanceTo(where), "his car was not reset to its spawn").toBeLessThan(STAYS_M);
  });

  describe("and the law sets him down at the police station's door", () => {
    const door = () => {
      const map = rig.engine["openWorld"]["map"];
      must(map, "the open world's map");
      const station = stationOf(map);
      must(station, "the map has a police station");
      return station;
    };

    function delivered(): void {
      busted();
      law().taken(1);
      rig.run(0.3);
      law().delivered(door().x, door().z, Math.PI / 2);
      rig.run(SERVED_S);
    }

    /** As `delivered`, on the pavement a little along from the station: he is free at once. */
    function deliveredAlongTheStreet(): void {
      busted();
      law().taken(1);
      rig.run(0.3);
      law().delivered(door().x - ALONG_STREET_M, door().z, Math.PI / 2);
    }

    it("when he is set down and let out of his cell, then his walker is on foot in the station and the seat is back on his own car", () => {
      delivered();
      const seat = rig.engine["seat"];
      const at = rig.torso();
      expect(rig.phase(), "on foot").toBe("onFoot");
      expect(rig.engine["ragdolls"].walker.active, "his walker is out").toBe(true);
      expect(hypot2(at.x - door().x, at.z - door().z), "in the station").toBeLessThan(IN_STATION_M);
      expect(seat.carIndex, "the car he may get back into is his own").toBe(0);
      expect(rig.away(), "his own car").toBe(0);
    });

    it("when he is set down, then his own car is repaired and on the road by the station", () => {
      car().crashed = true;
      delivered();
      const own = car().group.position;
      expect(car().crashed, "repaired").toBe(false);
      expect(hypot2(own.x - door().x, own.z - door().z), "by the station").toBeLessThan(KERB_WITHIN_M);
      expect(own.distanceTo(lawnMiddle), "not where it was left").toBeGreaterThan(SET_DOWN_M);
    });

    /** He sits beside another player in that player's car, his own left a wreck on the lawn. */
    function rideAlong(): void {
      const { table } = rig.engine["desk"];
      rig.engine["openWorld"].adopt(RIDDEN);
      rig.cars()[RIDDEN]!.stored = false;
      rig.place(RIDDEN, lawnMiddle.x - RIDDEN_OFFSET_M, lawnMiddle.z);
      table.leave(0);
      table.sit(OTHER, RIDDEN, 0);
      table.sit(0, RIDDEN, 1);
      rig.engine["seat"].focus(RIDDEN);
      car().crashed = true;
      rig.run(0.2);
      expect(table.holderOf(RIDDEN, 1), "control: he rides beside the driver").toBe(0);
    }

    /** The law, which has him, takes him to the station and sets him down: his own car comes to him, repaired, and the one he rode in stays with its driver. */
    function expectOwnCarDelivered(): void {
      expect(rig.phase(), "control: in custody").toBe("arrested");
      expect(rig.away(), "in custody: the ridden car is not one he left as its driver").toBe(-1);
      law().taken(1);
      rig.run(0.3);
      const ridden = rig.cars()[RIDDEN]!.group.position;
      const where = ridden.clone();
      law().delivered(door().x, door().z, Math.PI / 2);
      expect(ridden.distanceTo(where), "how far the car he rode in moved (m)").toBe(0);
      const own = car().group.position;
      expect(hypot2(own.x - door().x, own.z - door().z), "his own car is by the station (m)").toBeLessThan(KERB_WITHIN_M);
      expect(nearestRoad(rig.engine, own.x, own.z).distance, "off the road's centre line (m)").toBeLessThan(1);
      expect(car().crashed, "his own car is a wreck").toBe(false);
      rig.run(SERVED_S);
      const at = rig.torso();
      expect(rig.phase(), "on foot").toBe("onFoot");
      expect(hypot2(at.x - door().x, at.z - door().z), "in the station (m from its door)").toBeLessThan(IN_STATION_M);
      expect(rig.away(), "the car he may get back into").toBe(0);
      expect(rig.engine["seat"].carIndex, "the car the seat is on").toBe(0);
      expect(rig.engine["desk"].table.driverOf(RIDDEN), "who drives the car he rode in").toBe(OTHER);
      expect(ridden.distanceTo(where), "once he is let out: how far the car he rode in moved (m)").toBeLessThan(STAYS_M);
    }

    it("when he is arrested on foot after a ride in another player's car and set down, then his own car is brought to him, repaired, and the other player's stays where it is", () => {
      rideAlong();
      rig.getOut();
      law().busted(0);
      expectOwnCarDelivered();
    });

    it("when he is arrested half way out of another player's car and set down, then his own car is brought to him, repaired, and the other player's stays where it is", () => {
      rideAlong();
      rig.press("Enter");
      rig.run(HALF_WAY_S);
      expect(rig.phase(), "control: he is climbing out").toBe("exiting");
      law().busted(0);
      expectOwnCarDelivered();
    });

    /** He is half way into the seat beside another player at the wheel of a car by his own; that car. */
    function climbHalfIn(): DeformableCar {
      const { table } = rig.engine["desk"];
      const ridden = rig.cars()[RIDDEN]!;
      const spot = rig.beside(car(), BESIDE_M, -BEHIND_M);
      rig.engine["openWorld"].adopt(RIDDEN);
      ridden.stored = false;
      rig.place(RIDDEN, spot.x, spot.z);
      table.sit(OTHER, RIDDEN, 0);
      rig.getOut();
      rig.walkToDoor(ridden, -DRIVER_SIDE);
      rig.press("Enter");
      rig.run(HALF_WAY_S);
      expect(rig.phase(), "control: he is climbing in").toBe("entering");
      expect(table.holderOf(RIDDEN, 1), "control: the seat is his already").toBe(0);
      return ridden;
    }

    it("when he is half way into the seat of a car, then the host's law no longer has him on foot, while a punch still finds him by its door; a guest's machine goes on having him on foot until he sits", () => {
      const ports = rig.engine["openWorld"]["ports"];
      const body = rig.engine["openWorld"]["law"]?.["scene"].foot.players[0]?.body;
      must(body, "the open world has its law");
      rig.getOut();
      rig.run(0.2);
      expect(body.present, "control: on the street the law has him on foot").toBe(true);
      rig.getIn();
      climbHalfIn();
      expect(body.present, "the law has him on foot").toBe(false);
      expect(ports.actorPlace(0, { x: 0, y: 0, z: 0, heading: 0, velocityX: 0, velocityZ: 0 }), "he has a place on the street").toBe(true);
      expect(ports.seated?.(0), "the host: he has a seat").toBe(true);
      const net = rig.engine["net"];
      const was = Object.getOwnPropertyDescriptor(net, "role");
      Object.defineProperty(net, "role", { value: "client", configurable: true, writable: true });
      try {
        expect(ports.seated?.(0), "a guest's machine").toBe(false);
      } finally {
        if (was === undefined) Reflect.deleteProperty(net, "role");
        else Object.defineProperty(net, "role", was);
      }
    });

    it("when he is arrested half way into the seat beside another player, whose car is pulling away too fast to step out of, then the seat is free at once and he is set down as a man who sits nowhere, his own car brought to him", () => {
      const { table } = rig.engine["desk"];
      const ridden = climbHalfIn();
      ridden.velocity.set(0, 0, TOO_FAST_MPS);
      law().busted(0);
      ridden.velocity.set(0, 0, 0);
      expect(table.holderOf(RIDDEN, 1), "the seat").toBe(-1);
      expect(table.carOf(0), "the car he sits in").toBe(-1);
      car().crashed = true;
      expectOwnCarDelivered();
      expect(table.carOf(0), "set down: the car he sits in").toBe(-1);
    });

    it("when he is arrested after riding beside another player at the wheel of his own car, then he is set down at the station and the car stays where it is with that player at its wheel", () => {
      const { table } = rig.engine["desk"];
      table.leave(0);
      table.sit(OTHER, 0, 0);
      table.sit(0, 0, 1);
      rig.engine["seat"].focus(0);
      rig.run(0.2);
      busted();
      law().taken(1);
      rig.run(0.3);
      const where = car().group.position.clone();
      law().delivered(door().x, door().z, Math.PI / 2);
      expect(car().group.position.distanceTo(where), "how far the car moved (m)").toBe(0);
      rig.run(SERVED_S);
      const at = rig.torso();
      expect(rig.phase(), "on foot").toBe("onFoot");
      expect(hypot2(at.x - door().x, at.z - door().z), "in the station (m from its door)").toBeLessThan(IN_STATION_M);
      expect(table.driverOf(0), "who drives the car").toBe(OTHER);
      expect(table.carOf(0), "the car he sits in").toBe(-1);
      expect(rig.engine["awayCar"](), "the car held on its brakes for him").toBe(-1);
      expect(car().group.position.distanceTo(where), "once he is let out: how far the car moved (m)").toBeLessThan(STAYS_M);
    });

    /** A guest took a car from the street, drove it to the lawn and left it there a wreck; what the host's law does with it as his custody ends, and how far (m) that moved it and his start car. */
    function guestLeftTakenCar() {
      const desk = rig.engine["desk"];
      const taken = rig.cars()[GUESTS_TAKEN]!;
      rig.place(GUESTS_TAKEN, lawnMiddle.x, lawnMiddle.z + TAKEN_OFFSET_M);
      desk.table.sit(GUEST, GUESTS_TAKEN, 0);
      desk["drives"](GUEST, GUESTS_TAKEN, taken);
      taken.stored = false;
      desk.table.leave(GUEST);
      taken.crashed = true;
      const foot = rig.engine["openWorld"]["law"]?.["scene"].foot;
      must(foot, "the open world has its law");
      const start = rig.cars()[GUEST]!.group.position;
      // A guest's start car is his, as his seat in a room makes it: the lobby never resets one of the traffic's, so a reset of his would not show.
      rig.engine["openWorld"].adopt(GUEST);
      const race = rig.engine["race"];
      const slot = race["lobbySlot"](GUEST);
      expect(race.freeDrivers?.owns(GUEST), "control: his start car is the traffic's").toBe(false);
      expect(hypot2(start.x - slot.x, start.z - slot.z), "control: how far his start car stands from its start (m)").toBeGreaterThan(OFF_ITS_START_M);
      const from = { taken: taken.group.position.clone(), start: start.clone() };
      return {
        taken,
        setDown: () => foot.placeCarOf(GUEST, door().x, door().z, 0),
        movedTaken: () => taken.group.position.distanceTo(from.taken),
        movedStart: () => start.distanceTo(from.start),
      };
    }

    it("when a guest whose last car is one he took is set down at the station, then the host brings him that car, repaired, and his start car stays where it is", () => {
      const { taken, setDown, movedStart } = guestLeftTakenCar();
      setDown();
      const { x, z } = taken.group.position;
      expect(hypot2(x - door().x, z - door().z), "the car he took is by the station (m)").toBeLessThan(KERB_WITHIN_M);
      expect(nearestRoad(rig.engine, x, z).distance, "off the road's centre line (m)").toBeLessThan(1);
      expect(taken.crashed, "it is a wreck").toBe(false);
      expect(taken.velocity.length(), "its speed (m/s)").toBe(0);
      expect(movedStart(), "how far his start car moved (m)").toBe(0);
    });

    for (const [who, driver] of [["another player drives", OTHER], ["he sits in again", GUEST]] as const) {
      it(`when a guest is set down at the station and the car he last drove is one ${who}, then neither that car nor his start car moves`, () => {
        const { taken, setDown, movedTaken, movedStart } = guestLeftTakenCar();
        const { table } = rig.engine["desk"];
        table.sit(driver, GUESTS_TAKEN, 0);
        try {
          setDown();
          expect(movedTaken(), "how far the car he last drove moved (m)").toBe(0);
          expect(movedStart(), "how far his start car moved (m)").toBe(0);
          expect(table.driverOf(GUESTS_TAKEN), "who is at its wheel").toBe(driver);
          expect(taken.crashed, "it is left as it is").toBe(true);
        } finally {
          table.leave(driver);
        }
      });
    }

    it("when a guest is set down at the station and no road spot is clear there, then the car he last drove goes back to its start, repaired, and his start car stays where it is", () => {
      const { taken, setDown, movedStart } = guestLeftTakenCar();
      const race = rig.engine["race"];
      const near = vi.spyOn(race, "placeNear").mockReturnValue(false);
      try {
        setDown();
      } finally {
        near.mockRestore();
      }
      const start = race["lobbySlot"](GUESTS_TAKEN);
      expect(hypot2(taken.group.position.x - start.x, taken.group.position.z - start.z), "off its start (m)").toBeLessThan(0.01);
      expect(taken.crashed, "it is a wreck").toBe(false);
      expect(movedStart(), "how far his start car moved (m)").toBe(0);
    });

    it("when this machine is a guest's and he is set down and let out, then his car is not moved here (the host places it) and he is on foot in the station", () => {
      // He is out of his car before this machine becomes a guest's: a guest's get-out waits for its host, and this row is about the set-down.
      rig.getOut();
      const net = rig.engine["net"];
      const was = Object.getOwnPropertyDescriptor(net, "role");
      Object.defineProperty(net, "role", { value: "client", configurable: true, writable: true });
      try {
        const left = car().group.position.clone();
        law().busted(0);
        law().taken(1);
        rig.run(0.3);
        law().delivered(door().x, door().z, Math.PI / 2);
        rig.run(SERVED_S);
        expect(car().group.position.distanceTo(left), "his car stays where it was (m)").toBeLessThan(SET_DOWN_M);
        expect(rig.phase(), "on foot").toBe("onFoot");
        expect(hypot2(rig.torso().x - door().x, rig.torso().z - door().z), "in the station (m from its door)").toBeLessThan(IN_STATION_M);
      } finally {
        if (was === undefined) Reflect.deleteProperty(net, "role");
        else Object.defineProperty(net, "role", was);
      }
    });

    it("when he is set down away from the station, then the controls are his again at once: he walks, and he gets back into his car", () => {
      deliveredAlongTheStreet();
      rig.run(0.5);
      const set = rig.torso();
      rig.hold("KeyW", 1);
      expect(rig.torso().distanceTo(set), "the walking keys walk him").toBeGreaterThan(STAYS_M);
      rig.engine["keys"].clear();
      rig.getIn();
      expect(rig.phase(), "back at the wheel").toBe("inCar");
    });

    it("when he has climbed out of a crashed patrol car with forward and right held and the view held still, then his heading keeps one way off the view's through the camera's blend in from the patrol car, and he walks 45 degrees right of where the camera looks", () => {
      busted();
      law().taken(1);
      rig.run(0.3);
      const view = rig.engine["view"];
      const camera = rig.engine["camera"];
      // A press held on the view without moving: the player holds the camera, so the follow camera's recentre waits.
      Object.assign(view["canvas"], { setPointerCapture() {}, releasePointerCapture() {}, style: {} });
      const press = (type: string) => Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: 300, clientY: 300 }) as PointerEvent;
      const keys = rig.engine["keys"];
      keys.add("KeyW");
      keys.add("KeyD");
      law().freed(door().x - ALONG_STREET_M, door().z, Math.PI / 2);
      // The first frame on foot adopts the orbit from the car's camera after he has walked on the one before; the blend runs on from there.
      rig.run(FRAME);
      view["onPointerDown"](press("pointerdown"));
      const eye = camera.position.clone();
      const offView: number[] = [];
      for (let f = 0; f < Math.round(BLEND_SECONDS / FRAME); f++) {
        rig.run(FRAME);
        offView.push(wrapAngle(rig.walker().heading - detAtan2(-detSin(view.orbitAngle), -detCos(view.orbitAngle))));
      }
      const blended = camera.position.distanceTo(eye);
      // Turned onto his heading, his torso's way is read over the next half second against the drawn camera's level forward.
      rig.run(TURNED_S);
      const from = rig.torso();
      rig.run(TRAVEL_S);
      const to = rig.torso();
      const forward = camera.getWorldDirection(new THREE.Vector3());
      const ahead = (to.x - from.x) * forward.x + (to.z - from.z) * forward.z;
      const right = (to.x - from.x) * -forward.z + (to.z - from.z) * forward.x;
      // Let go as a cancel: a click in place would pick the car under the cursor.
      view["onPointerUp"](press("pointercancel"));
      keys.clear();
      expect(rig.phase(), "control: on foot").toBe("onFoot");
      expect(blended, "control: the drawn camera moved through its blend (m)").toBeGreaterThan(0.5);
      expect(Math.max(...offView.map((v) => Math.abs(wrapAngle(v - offView[0]!)))), "heading against the view (rad)").toBeLessThan(1e-6);
      expect(Math.abs(Math.atan2(right, ahead) - Math.PI / 4), `his way right of the camera's forward: ${((Math.atan2(right, ahead) * 180) / Math.PI).toFixed(1)} degrees`).toBeLessThan(DIAGONAL_TOLERANCE);
    });
  });

  // mutation: sed -i 's/^    this.steer.isHeld = on;/    void on;/' src/game/engine/engine-onfoot.ts
  it("when a cop has hold of him, then he is drawn with his hands behind him and W only strains, which the law hears; loose again he is in his own body and runs", () => {
    rig.getOut();
    const onFoot = rig.engine["onFoot"];
    const does = { lies: false, strains: false, leaps: false, armed: false };
    law().held(true);
    rig.run(0.5);
    expect(onFoot.interact.figure()?.activity, "his figure").toBe(ACTIVITY.cuffing);
    expect(onFoot.interact.does(), "what the others see him in").toBe(DOING.grasped);
    onFoot.does(does);
    expect(does.strains, "he stands still").toBe(false);
    const stood = rig.torso();
    rig.engine["keys"].add("KeyW");
    rig.run(1);
    onFoot.does(does);
    expect(does.strains, "he pulls").toBe(true);
    expect(rig.torso().distanceTo(stood), "how far a second of it took him").toBeLessThan(1);
    law().held(false);
    rig.run(1);
    rig.engine["keys"].delete("KeyW");
    expect(onFoot.interact.figure(), "his own body").toBe(null);
    expect(rig.torso().distanceTo(stood), "and he runs").toBeGreaterThan(2);
  });

  // mutation: sed -i 's/^    else if (isLed) this.interact.grasped(GRASP.cuffed, wallDt);/    else if (isLed) void GRASP;/' src/game/engine/engine-onfoot.ts
  it("when he is led off, then he is drawn in cuffs, and once he is set down in his own body", () => {
    const from = busted();
    law().led(from.x + LED_M, from.z);
    rig.run(1);
    expect(rig.engine["onFoot"].interact.figure()?.activity, "led").toBe(ACTIVITY.cuffed);
    law().freed(from.x, from.z, 0);
    rig.run(0.3);
    expect(rig.engine["onFoot"].interact.figure(), "free").toBe(null);
  });

  it("when his cop walks him along at an escort's pace, then he keeps up at that pace without a stop on the way, drawn in every frame where his body is", () => {
    const from = busted();
    const paces: number[] = [];
    const offs: number[] = [];
    for (let frame = 0; frame * FRAME < 5; frame++) {
      const s = frame * FRAME;
      // The law tells his place ten times a second.
      if (frame % Math.round(1 / (10 * FRAME)) === 0) law().led(from.x + ESCORT_SPEED * s, from.z);
      rig.run(FRAME);
      if (s <= 2) continue;
      paces.push(rig.engine["ragdolls"].walker.command);
      offs.push(Math.abs(rig.engine["onFoot"].interact.figure()!.x - rig.torso().x));
    }
    expect(Math.max(...offs), "how far his figure is off his body (m)").toBeLessThan(0.001);
    expect(Math.min(...paces), "the least he walks (m/s)").toBeGreaterThan(ESCORT_SPEED / 2);
    expect(Math.abs(rig.torso().x - (from.x + ESCORT_SPEED * 5)), "how far he is from his place beside the cop (m)").toBeLessThan(0.7);
  });

  /** A cop's dive has him on the ground with the cop over him, and W is held. */
  function pinned(): void {
    rig.getOut();
    law().held(true);
    rig.engine["openWorld"]["ports"].law!.fells!(0, 0, 1.5, 4);
    rig.engine["keys"].add("KeyW");
    rig.run(3);
  }

  // mutation: sed -i 's/^    if (!this.isHeld || walker.up) walker.ask();/    walker.ask();/' src/game/engine/engine-onfoot-steer.ts
  it("when a cop's dive brings him down, then he lies and struggles under the cop however long W is held, and gets up once he is loose", () => {
    const does = { lies: false, strains: false, leaps: false, armed: false };
    pinned();
    rig.engine["onFoot"].does(does);
    expect(does.lies, "he lies").toBe(true);
    expect(does.strains, "and struggles").toBe(true);
    expect(rig.walker().state, "down").toBe("down");
    law().held(false);
    rig.run(4);
    rig.engine["keys"].delete("KeyW");
    expect(rig.walker().state, "loose, he is on his feet").toBe("stand");
  });

  // mutation: sed -i 's/^    else if (this.steer.haul(_haul)) followAnchor(bodyHost, WALKER_SLOT, _haul, 0);/    else void followAnchor;/' src/game/engine/engine-onfoot.ts
  it("when he is taken off lying and still struggles, then he is dragged after the cop on his back, and led on his feet once he gives up", () => {
    pinned();
    law().busted(0);
    const from = rig.torso();
    for (let metre = 0; metre < 5; metre += 0.1) {
      law().led(from.x + metre, from.z);
      rig.run(0.1);
    }
    expect(rig.walker().up, "he lies still").toBe(false);
    expect(rig.torso().x - from.x, "metres he was dragged").toBeGreaterThan(3);
    rig.engine["keys"].delete("KeyW");
    rig.run(4);
    expect(rig.walker().state, "on his feet").toBe("stand");
    expect(rig.engine["onFoot"].interact.figure()?.activity, "in cuffs").toBe(ACTIVITY.cuffed);
  });
});
