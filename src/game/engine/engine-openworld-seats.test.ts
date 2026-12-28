import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { ACT } from "../net/act-codec.ts";
import { exitDoorOf, SEATS_NOTICE } from "../net/seats-codec.ts";
import { DeformableCar } from "../vehicle/car.ts";
import type { CarStyleId } from "../vehicle/car-variants.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { paint } from "../vehicle/test-support.ts";
import { setGround } from "../world/ground.ts";
import type { ActorPlace } from "./engine-openworld-law.ts";
import { ASK, OpenWorldSeats } from "./engine-openworld-seats.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { SeatTable } from "../scenes/seat-table.ts";
import { doorSpot } from "./onfoot-doors.ts";
import { FakeCity } from "./openworld-wheel.test-util.ts";

/** The cars the room starts with: the host's (0), three guests' (1 to 3) and two parked ones to take (4: a sedan, 5: a regular-cab pickup), side by side, far enough apart that no door is near another car. */
const STYLES: readonly CarStyleId[] = ["sedan", "sedan", "sedan", "sedan", "sedan", "pickup"];
const SPACING_M = 12;
const PARKED_SEDAN = 4;
const PARKED_PICKUP = 5;
const PASSENGER_DOOR = -DRIVER_SIDE;
const FAR_FROM_EVERY_DOOR_M = 7;
/** A frame at 60 Hz (s), and the seconds a door needs to swing wide and to shut again. */
const FRAME_S = 1 / FRAME_HZ;
const SWING_OPEN_S = 0.4;
const SWING_SHUT_S = 3;
const WIDE_RAD = 0.5;

afterEach(() => setGround(null));

/** A car of `id` at rest at (x, 0) facing +z. */
function carAt(id: CarStyleId, x: number): DeformableCar {
  const car = new DeformableCar(paint(), new THREE.Scene(), null, id);
  car.spawnFacing(x, 0, 0, 0);
  car.group.updateMatrixWorld(true);
  return car;
}

/** What a row holds of the room: the cars, where each player on foot stands, the cars the traffic was told to let go, the room's switches, and the seats under test with their table. */
interface Fixture {
  cars: DeformableCar[];
  places: Map<number, ActorPlace>;
  taken: number[];
  state: { self: number; peers: Set<number>; parked: Set<number>; spare: number; gas: number; now: number; active: boolean; city: Map<number, number> };
  seats: OpenWorldSeats;
  table: SeatTable;
}

/** The host's seats over real cars: the room's players are actors 0 (this machine's) to 3, each sitting in his own car after the first frame; cars 4 and 5 stand parked, free to take. */
function fixture(): Fixture {
  const cars = STYLES.map((id, i) => carAt(id, i * SPACING_M));
  const places = new Map<number, ActorPlace>();
  const taken: number[] = [];
  const state = { self: 0, peers: new Set([0, 1, 2, 3]), parked: new Set([PARKED_SEDAN, PARKED_PICKUP]), spare: -1, gas: 0, now: 0, active: true, city: new Map<number, number>() };
  const seats = new OpenWorldSeats({
    cars: () => cars,
    poles: () => [],
    place: (actor, out) => {
      const place = places.get(actor);
      if (place) Object.assign(out, place);
      return place !== undefined;
    },
    active: () => state.active,
    peer: (actor) => state.peers.has(actor),
    self: () => state.self,
    guest: () => false,
    canTake: (car) => state.parked.has(car),
    city: new FakeCity().wheel,
    cityMask: (car) => state.city.get(car) ?? 0,
    spare: (_x, _z, kept) => (kept(state.spare) ? -1 : state.spare),
    taken: (car) => void taken.push(car),
    gas: () => state.gas,
    now: () => state.now,
    sendAct: (kind) => expect.fail(`a host sends no act (${kind})`),
    lastAct: () => -1,
  });
  seats.frame(0);
  return { cars, places, taken, state, seats, table: seats.table };
}


/** Actor `actor` is on foot at the door at x sign `side` of car `car`. */
function standAt(f: Fixture, actor: number, car: number, side: number): void {
  const spot = doorSpot(f.cars[car]!, new THREE.Vector3(), side);
  f.places.set(actor, { x: spot.x, y: spot.y + 1, z: spot.z, heading: 0, velocityX: 0, velocityZ: 0 });
}

/** Actor `actor` is on foot (his seat is free), at the door at x sign `side` of car `car`. */
function walkUp(f: Fixture, actor: number, car: number, side: number): void {
  f.table.leave(actor);
  standAt(f, actor, car, side);
}

function run(f: Fixture, seconds: number): void {
  for (let t = 0; t < seconds; t += FRAME_S) f.seats.frame(FRAME_S);
}

describe("given a room whose players each sit in their own car and a parked sedan and pickup", () => {
  it("when a player on foot at the passenger door of the parked sedan gets in, then he is at its wheel, that door and not the driver's swings open and shuts behind him, and the car is his for good", () => {
    const f = fixture();
    walkUp(f, 0, PARKED_SEDAN, PASSENGER_DOOR);
    expect(f.seats.getIn(0, PARKED_SEDAN)).toBe(SEATS_NOTICE.none);
    expect(f.table.driverOf(PARKED_SEDAN), "he drives it").toBe(0);
    run(f, SWING_OPEN_S);
    expect(f.cars[PARKED_SEDAN]!.doorAngle(PASSENGER_DOOR), "the passenger door").toBeGreaterThan(WIDE_RAD);
    expect(f.cars[PARKED_SEDAN]!.doorAngle(DRIVER_SIDE), "the driver's door").toBe(0);
    expect(f.taken.length, "the traffic lets one car go").toBe(1);
    expect(f.taken[0], "the one he took").toBe(PARKED_SEDAN);
    run(f, SWING_SHUT_S);
    expect(f.cars[PARKED_SEDAN]!.doorAngle(PASSENGER_DOOR), "shut behind him").toBe(0);
  });

  for (const door of [DRIVER_SIDE, PASSENGER_DOOR]) {
    it(`when a second player gets in at the ${door === DRIVER_SIDE ? "driver's" : "passenger"} door of the car the first drives, then he sits in the other front seat`, () => {
      const f = fixture();
      walkUp(f, 1, 0, door);
      expect(f.seats.getIn(1, 0)).toBe(SEATS_NOTICE.none);
      expect(f.table.driverOf(0), "the first still drives").toBe(0);
      expect(f.table.holderOf(0, 1), "the other front seat").toBe(1);
    });
  }

  it("when a third and a fourth get in, then they fill the rear row of a sedan, each on the side of his door", () => {
    const f = fixture();
    walkUp(f, 1, 0, PASSENGER_DOOR);
    walkUp(f, 2, 0, DRIVER_SIDE);
    walkUp(f, 3, 0, PASSENGER_DOOR);
    for (const actor of [1, 2, 3]) expect(f.seats.getIn(actor, 0), `actor ${actor}`).toBe(SEATS_NOTICE.none);
    expect([f.table.seatOf(1), f.table.seatOf(2), f.table.seatOf(3)], "front passenger, rear driver's side, rear other side").toEqual([1, 2, 3]);
  });

  // mutation: sed -i 's/^    return this.table.takenMask(car) | this.ports.cityMask(car);/    return this.table.takenMask(car);/' src/game/engine/engine-openworld-seats.ts
  it("when somebody of the city's sits beside the wheel and another behind it, then the second player gets the last free seat of the four, and a third is refused", () => {
    const f = fixture();
    f.state.city.set(0, 0b0110);
    walkUp(f, 1, 0, PASSENGER_DOOR);
    walkUp(f, 2, 0, PASSENGER_DOOR);
    expect(f.seats.getIn(1, 0), "the second player").toBe(SEATS_NOTICE.none);
    expect(f.table.seatOf(1), "his seat").toBe(3);
    expect(f.seats.getIn(2, 0), "the third").not.toBe(SEATS_NOTICE.none);
    expect(f.table.carOf(2), "in no car").toBe(-1);
  });

  it("when a third gets in beside two in a pickup, which has no rear row, then he is refused and the table does not change", () => {
    const f = fixture();
    walkUp(f, 0, PARKED_PICKUP, DRIVER_SIDE);
    walkUp(f, 1, PARKED_PICKUP, PASSENGER_DOOR);
    walkUp(f, 2, PARKED_PICKUP, DRIVER_SIDE);
    f.seats.getIn(0, PARKED_PICKUP);
    f.seats.getIn(1, PARKED_PICKUP);
    const version = f.table.version;
    expect(f.seats.getIn(2, PARKED_PICKUP), "no seat").toBe(SEATS_NOTICE.noCar);
    expect(f.table.version, "nothing changed").toBe(version);
    expect(f.table.carOf(2), "he sits nowhere").toBe(-1);
  });

  it("when two players ask for the same seat, then the first asked has it and the second gets the next seat by the fill rule", () => {
    const f = fixture();
    walkUp(f, 1, PARKED_SEDAN, DRIVER_SIDE);
    walkUp(f, 2, PARKED_SEDAN, DRIVER_SIDE);
    f.seats.getIn(1, PARKED_SEDAN);
    f.seats.getIn(2, PARKED_SEDAN);
    expect(f.table.driverOf(PARKED_SEDAN), "the first asked drives").toBe(1);
    expect(f.table.seatOf(2), "the second sits in the other front seat").toBe(1);
  });

  it("when a player farther than the reach from every door asks while another stands at the door, then he is refused, nothing changes for him and the one at the door is seated", () => {
    const f = fixture();
    walkUp(f, 1, PARKED_SEDAN, DRIVER_SIDE);
    walkUp(f, 2, PARKED_SEDAN, DRIVER_SIDE);
    const away = f.places.get(2)!;
    f.places.set(2, { ...away, z: away.z + FAR_FROM_EVERY_DOOR_M });
    expect(f.seats.getIn(2, PARKED_SEDAN), "too far").toBe(SEATS_NOTICE.noCar);
    expect(f.table.carOf(2), "he sits nowhere").toBe(-1);
    expect(f.seats.getIn(1, PARKED_SEDAN), "the one at the door").toBe(SEATS_NOTICE.none);
    expect(f.table.driverOf(PARKED_SEDAN)).toBe(1);
  });

  it("when a car has a driver of its own (the traffic's), then no player may take its wheel, and a passenger may not get in either", () => {
    const f = fixture();
    f.state.parked.delete(PARKED_SEDAN);
    walkUp(f, 1, PARKED_SEDAN, DRIVER_SIDE);
    expect(f.seats.getIn(1, PARKED_SEDAN)).toBe(SEATS_NOTICE.noCar);
    expect(f.table.carOf(1)).toBe(-1);
  });

  it("when a car rolls faster than a person may step into, then he is told to stop it first", () => {
    const f = fixture();
    walkUp(f, 1, PARKED_SEDAN, DRIVER_SIDE);
    f.cars[PARKED_SEDAN]!.velocity.set(0, 0, 4);
    expect(f.seats.getIn(1, PARKED_SEDAN)).toBe(SEATS_NOTICE.tooFast);
  });
});

describe("given players seated in a car", () => {
  it("when a passenger gets out, then his seat is free and the door on his seat's side swings open for him", () => {
    const f = fixture();
    walkUp(f, 1, 0, PASSENGER_DOOR);
    f.seats.getIn(1, 0);
    expect(f.seats.getOut(1)).toBe(SEATS_NOTICE.none);
    expect(f.table.holderOf(0, 1), "the seat is free again").toBe(-1);
    run(f, SWING_OPEN_S);
    expect(f.cars[0]!.doorAngle(PASSENGER_DOOR), "his door").toBeGreaterThan(WIDE_RAD);
    expect(f.cars[0]!.doorAngle(DRIVER_SIDE), "not the driver's").toBe(0);
  });

  it("when a passenger in the rear gets out, then it is by the door on his seat's side", () => {
    const f = fixture();
    for (const [actor, door] of [[1, PASSENGER_DOOR], [2, DRIVER_SIDE]] as const) {
      walkUp(f, actor, 0, door);
      f.seats.getIn(actor, 0);
    }
    expect(f.table.seatOf(2), "the rear seat on the driver's side").toBe(2);
    f.seats.getOut(2);
    run(f, SWING_OPEN_S);
    expect(f.cars[0]!.doorAngle(DRIVER_SIDE), "the driver's side door").toBeGreaterThan(WIDE_RAD);
  });

  it("when the driver gets out and the passenger presses the throttle, then the passenger slides into the driver's seat, and without the throttle he stays where he is", () => {
    const f = fixture();
    walkUp(f, 1, 0, PASSENGER_DOOR);
    f.seats.getIn(1, 0);
    f.seats.getOut(0);
    f.state.self = 1;
    run(f, 1);
    expect(f.table.seatOf(1), "no throttle: still in the front passenger seat").toBe(1);
    f.state.gas = 1;
    f.state.now = 5;
    run(f, FRAME_S * 2);
    expect(f.table.driverOf(0), "the throttle takes the wheel").toBe(1);
    expect(f.table.holderOf(0, 1), "the seat he left is free").toBe(-1);
  });

  it("when the driver is thrown out, then his seat is free and the passenger stays seated", () => {
    const f = fixture();
    walkUp(f, 1, 0, PASSENGER_DOOR);
    f.seats.getIn(1, 0);
    f.seats.driverEjected(0);
    expect(f.table.driverOf(0), "the driver is out").toBe(-1);
    expect(f.table.holderOf(0, 1), "the passenger stays").toBe(1);
  });

  it("when a car with a passenger and no driver is asked about, then a player on foot may not take its wheel", () => {
    const f = fixture();
    walkUp(f, 1, 0, PASSENGER_DOOR);
    f.seats.getIn(1, 0);
    f.seats.getOut(0);
    walkUp(f, 2, 0, DRIVER_SIDE);
    expect(f.seats.mayEnter(2, 0)).toBe(false);
  });

  it("when a player asks to get out of a car he does not sit in, then nothing happens", () => {
    const f = fixture();
    f.table.leave(1);
    const version = f.table.version;
    expect(f.seats.getOut(1)).toBe(SEATS_NOTICE.noCar);
    expect(f.table.version).toBe(version);
  });

  it("when a guest on foot asks for a car, then the ask goes to the host as one get-in act with the car's index and his torso, and no seat changes here", () => {
    const sent: { kind: number; arg: number; x: number }[] = [];
    const f = fixture();
    const place = { x: 1, y: 1, z: 2, heading: 0, velocityX: 0, velocityZ: 0 };
    const guest = new OpenWorldSeats({
      cars: () => f.cars,
      poles: () => [],
      place: (_actor, out) => {
        Object.assign(out, place);
        return true;
      },
      city: new FakeCity().wheel,
      active: () => true,
      peer: () => false,
      self: () => 1,
      guest: () => true,
      canTake: () => true,
      cityMask: () => 0,
      spare: () => expect.fail("a guest picks no car"),
      taken: () => expect.fail("a guest takes no car"),
      gas: () => 0,
      now: () => 0,
      sendAct: (kind, arg, eye) => void sent.push({ kind, arg, x: eye.x }),
      lastAct: () => sent.length - 1,
    });
    expect(guest.askIn(PARKED_SEDAN), "he waits for the host").toBe(ASK.sent);
    expect(sent.length, "one act").toBe(1);
    expect(sent[0]!.kind, "a get-in").toBe(ACT.getIn);
    expect(sent[0]!.arg, "of that car").toBe(PARKED_SEDAN);
    expect(sent[0]!.x, "from his torso").toBe(1);
    expect(guest.table.count, "nobody sits here until the host says").toBe(0);
  });
});

describe("given a player's own car and the car he last drove", () => {
  it("when guest 1 is on foot beside his car (a car the traffic never offers), then the host at its driver's door is refused the wheel and guest 1 himself gets it", () => {
    const f = fixture();
    walkUp(f, 1, 1, DRIVER_SIDE);
    standAt(f, 0, 1, DRIVER_SIDE);
    f.table.leave(0);
    expect(f.seats.getIn(0, 1), "the host").toBe(SEATS_NOTICE.noCar);
    expect(f.table.carOf(0), "he sits nowhere").toBe(-1);
    expect(f.seats.getIn(1, 1), "its owner").toBe(SEATS_NOTICE.none);
    expect(f.table.driverOf(1)).toBe(1);
  });

  it("when a player drove a parked car and stepped out, then, the traffic port refusing the car, the seats let him take it again and refuse another player", () => {
    const f = fixture();
    walkUp(f, 0, PARKED_SEDAN, DRIVER_SIDE);
    f.seats.getIn(0, PARKED_SEDAN);
    f.seats.getOut(0);
    f.state.parked.delete(PARKED_SEDAN);
    walkUp(f, 2, PARKED_SEDAN, DRIVER_SIDE);
    standAt(f, 0, PARKED_SEDAN, DRIVER_SIDE);
    expect(f.seats.getIn(2, PARKED_SEDAN), "another player").toBe(SEATS_NOTICE.noCar);
    expect(f.seats.getIn(0, PARKED_SEDAN), "the one who drove it").toBe(SEATS_NOTICE.none);
  });
});

describe("given a car whose driver was thrown out", () => {
  it("when a player gets in at its wheel, then the car is driven again", () => {
    const f = fixture();
    f.cars[PARKED_SEDAN]!.driverOut = "windshield";
    walkUp(f, 1, PARKED_SEDAN, DRIVER_SIDE);
    expect(f.seats.getIn(1, PARKED_SEDAN)).toBe(SEATS_NOTICE.none);
    expect(f.cars[PARKED_SEDAN]!.driverOut, "nobody is out of it now").toBeNull();
  });

  it("when its passenger presses the throttle with the driver's seat empty, then he is at the wheel and the car is driven again", () => {
    const f = fixture();
    walkUp(f, 1, 0, PASSENGER_DOOR);
    f.seats.getIn(1, 0);
    f.seats.getOut(0);
    f.cars[0]!.driverOut = "windshield";
    f.state.self = 1;
    f.state.gas = 1;
    f.state.now = 5;
    run(f, FRAME_S * 2);
    expect(f.table.driverOf(0), "at the wheel").toBe(1);
    expect(f.cars[0]!.driverOut, "driven again").toBeNull();
  });
});

describe("given a swing begun in the open world", () => {
  it("when the open world is left and entered again with the cars reset, then the swing writes no door of the new session", () => {
    const f = fixture();
    walkUp(f, 0, PARKED_SEDAN, PASSENGER_DOOR);
    f.seats.getIn(0, PARKED_SEDAN);
    run(f, FRAME_S * 3);
    expect(f.cars[PARKED_SEDAN]!.doorAngle(PASSENGER_DOOR), "control: the door has begun to open").toBeGreaterThan(0);
    f.state.active = false;
    run(f, FRAME_S);
    f.cars[PARKED_SEDAN]!.setDoorOpen(PASSENGER_DOOR, 0);
    f.state.active = true;
    run(f, 1);
    expect(f.cars[PARKED_SEDAN]!.doorAngle(PASSENGER_DOOR), "the new session's door").toBe(0);
  });

  it("when a passenger's climb out is cut short by a reset that shuts the door itself, then the door stays shut", () => {
    const f = fixture();
    walkUp(f, 1, 0, PASSENGER_DOOR);
    f.seats.getIn(1, 0);
    run(f, 2);
    f.state.self = 1;
    f.seats.getOut(1);
    run(f, FRAME_S * 3);
    expect(f.cars[0]!.doorAngle(PASSENGER_DOOR), "control: the door has begun to open").toBeGreaterThan(0);
    f.seats.tripEnded();
    f.cars[0]!.setDoorOpen(PASSENGER_DOOR, 0);
    run(f, 1);
    expect(f.cars[0]!.doorAngle(PASSENGER_DOOR)).toBe(0);
  });
});

describe("given a player on foot whose last-driven car is taken", () => {
  it("when he presses reset, then he sits at the wheel of his own car instead", () => {
    const f = fixture();
    walkUp(f, 0, PARKED_SEDAN, DRIVER_SIDE);
    f.seats.getIn(0, PARKED_SEDAN);
    f.seats.getOut(0);
    f.table.sit(2, PARKED_SEDAN, 0);
    expect(f.seats.respawned(0), "the car to put back").toBe(0);
    expect(f.table.driverOf(0)).toBe(0);
  });
});

describe("given a guest whose last car another player took, so that his reset sat him in his own", () => {
  it("when that car is free again and he gets out and resets once more, then he sits at the wheel of his own car, the one he last drove, and the other car stays empty", () => {
    const f = fixture();
    walkUp(f, 1, PARKED_SEDAN, DRIVER_SIDE);
    f.seats.getIn(1, PARKED_SEDAN);
    f.seats.getOut(1);
    f.table.sit(2, PARKED_SEDAN, 0);
    expect(f.seats.respawned(1), "control: the first reset's car").toBe(1);
    expect(f.seats.lastDrivenBy(1), "the car he last drove").toBe(1);
    f.table.leave(2);
    f.seats.getOut(1, DRIVER_SIDE);
    expect(f.table.carOf(1), "control: he is out").toBe(-1);
    expect(f.seats.respawned(1), "the second reset's car").toBe(1);
    expect(f.table.driverOf(1), "who drives his own car").toBe(1);
    expect(f.table.driverOf(PARKED_SEDAN), "who drives the other").toBe(-1);
  });
});

describe("given a guest on foot who gave up on a get-in and pressed reset, his get-in and its take-back reaching the host late", () => {
  it("when both arrive after the reset, then the get-in is refused, the take-back frees nothing and he stays at the wheel the reset gave him", () => {
    const f = fixture();
    walkUp(f, 1, PARKED_SEDAN, DRIVER_SIDE);
    expect(f.seats.respawned(1, true), "the reset's car").toBe(1);
    expect(f.seats.getIn(1, PARKED_SEDAN), "the late get-in").toBe(SEATS_NOTICE.noCar);
    expect(f.seats.getOut(1), "the late take-back").toBe(SEATS_NOTICE.none);
    expect(f.table.driverOf(1), "who drives his car").toBe(1);
    expect(f.table.driverOf(PARKED_SEDAN), "who drives the one he asked for").toBe(-1);
  });

  it("when the get-in arrives first and gives him the seat beside the host, then the reset takes him from it to his own wheel, and the late take-back leaves him there", () => {
    const f = fixture();
    walkUp(f, 1, 0, PASSENGER_DOOR);
    expect(f.seats.getIn(1, 0), "the get-in").toBe(SEATS_NOTICE.none);
    expect(f.table.holderOf(0, 1), "control: he has the seat, still on foot").toBe(1);
    expect(f.seats.respawned(1, true), "the reset's car").toBe(1);
    expect(f.table.holderOf(0, 1), "the seat beside the host").toBe(-1);
    expect(f.seats.getOut(1), "the late take-back").toBe(SEATS_NOTICE.none);
    expect(f.table.driverOf(1), "who drives his car").toBe(1);
  });

  it("when he later gets out by a door, gets in another car and takes that back, then each frees his seat", () => {
    const f = fixture();
    walkUp(f, 1, 1, DRIVER_SIDE);
    f.seats.respawned(1, true);
    expect(f.seats.getOut(1, DRIVER_SIDE), "out by his door").toBe(SEATS_NOTICE.none);
    expect(f.table.carOf(1), "out: the car he sits in").toBe(-1);
    standAt(f, 1, PARKED_SEDAN, DRIVER_SIDE);
    f.seats.getIn(1, PARKED_SEDAN);
    expect(f.table.driverOf(PARKED_SEDAN), "control: he has the seat").toBe(1);
    expect(f.seats.getOut(1), "the take-back").toBe(SEATS_NOTICE.none);
    expect(f.table.carOf(1), "taken back: the car he sits in").toBe(-1);
  });
});

describe("given a guest on foot whose last-driven car and own car others drive", () => {
  function carless(): Fixture {
    const f = fixture();
    walkUp(f, 1, PARKED_SEDAN, DRIVER_SIDE);
    f.seats.getIn(1, PARKED_SEDAN);
    f.seats.getOut(1);
    f.table.sit(2, PARKED_SEDAN, 0);
    f.table.sit(3, 1, 0);
    f.taken.length = 0;
    return f;
  }

  it("when his reset asks for a spare car and one is parked, then he is at its wheel, it is his for good and the car he last drove, and the others keep theirs", () => {
    const f = carless();
    f.state.spare = PARKED_PICKUP;
    f.cars[PARKED_PICKUP]!.stored = true;
    expect(f.seats.respawned(1, true), "the car to put by him").toBe(PARKED_PICKUP);
    expect(f.table.driverOf(PARKED_PICKUP), "who drives it").toBe(1);
    expect(f.cars[PARKED_PICKUP]!.stored, "it is put away").toBe(false);
    expect(f.taken.join(), "the cars the traffic lets go").toBe(String(PARKED_PICKUP));
    expect(f.seats.lastDrivenBy(1), "the car he last drove").toBe(PARKED_PICKUP);
    expect(f.table.driverOf(PARKED_SEDAN), "who drives the one he left").toBe(2);
    expect(f.table.driverOf(1), "who drives his own").toBe(3);
  });

  it("when his trip only ends (no reset asked for), or no car is spare, or he has a passenger's seat, then he is given none and stays as he was", () => {
    const f = carless();
    f.state.spare = PARKED_PICKUP;
    expect(f.seats.respawned(1), "no reset asked for").toBe(-1);
    f.state.spare = -1;
    expect(f.seats.respawned(1, true), "none spare").toBe(-1);
    expect(f.table.carOf(1), "he sits nowhere").toBe(-1);
    f.state.spare = PARKED_PICKUP;
    // In the seat, not climbing in: he has no place on foot.
    f.places.delete(1);
    f.table.sit(1, 0, 1);
    expect(f.seats.respawned(1, true), "riding beside the host").toBe(-1);
    expect(f.table.holderOf(0, 1), "his seat").toBe(1);
    expect(f.taken, "cars the traffic let go").toHaveLength(0);
  });

  it("when the only car left is the one another player last drove, then he is not given it; once that player drives another, he is", () => {
    const f = carless();
    f.state.spare = PARKED_PICKUP;
    walkUp(f, 0, PARKED_PICKUP, DRIVER_SIDE);
    f.seats.getIn(0, PARKED_PICKUP);
    f.seats.getOut(0);
    expect(f.seats.lastDrivenBy(0), "control: the car the host last drove").toBe(PARKED_PICKUP);
    expect(f.seats.respawned(1, true), "the host may come back to it").toBe(-1);
    expect(f.table.carOf(1), "he sits nowhere").toBe(-1);
    walkUp(f, 0, 0, DRIVER_SIDE);
    f.seats.getIn(0, 0);
    expect(f.seats.respawned(1, true), "the host drives another").toBe(PARKED_PICKUP);
    expect(f.table.driverOf(PARKED_PICKUP), "who drives it").toBe(1);
  });
});

describe("given the room's roster", () => {
  it("when a peer joins, then he sits in his own car; once he has got out he is not seated again; when he leaves, his seat is free", () => {
    const f = fixture();
    f.state.peers.add(7);
    f.seats.frame(FRAME_S);
    expect(f.table.carOf(7), "the newcomer sits in his own car").toBe(7);
    f.table.leave(7);
    f.seats.frame(FRAME_S);
    expect(f.table.carOf(7), "on foot he stays on foot").toBe(-1);
    f.table.sit(7, PARKED_SEDAN, 0);
    f.state.peers.delete(7);
    f.seats.frame(FRAME_S);
    expect(f.table.carOf(7), "gone").toBe(-1);
    expect(f.table.driverOf(PARKED_SEDAN), "the wheel is free").toBe(-1);
  });

  // mutation: sed -i '/^        this.byReset\[actor\] = 0;$/d' src/game/engine/engine-openworld-seats.ts
  it("when a guest whose seat a reset gave him drops out of the room, is seated anew on foot and gives the seat back, then it is free", () => {
    const f = fixture();
    f.seats.respawned(1);
    f.state.peers.delete(1);
    f.seats.frame(0);
    f.state.peers.add(1);
    standAt(f, 1, 1, DRIVER_SIDE);
    f.seats.frame(0);
    expect(f.table.driverOf(1), "control: the roster seats him in his own car").toBe(1);
    expect(f.seats.getOut(1)).toBe(SEATS_NOTICE.none);
    expect(f.table.carOf(1), "the car he sits in").toBe(-1);
  });

  it("when a player on foot presses reset, then he sits at the wheel of the car he last drove if it is free, and that car is the one put back", () => {
    const f = fixture();
    walkUp(f, 0, PARKED_SEDAN, DRIVER_SIDE);
    f.seats.getIn(0, PARKED_SEDAN);
    f.seats.getOut(0);
    expect(f.seats.respawned(0), "the car to put back").toBe(PARKED_SEDAN);
    expect(f.table.driverOf(PARKED_SEDAN)).toBe(0);
  });
});

/** A car parked on the spot outside car 0's driver's door, as a neighbour in a room's line of cars is. */
function blockDriverDoor(f: Fixture): void {
  const spot = doorSpot(f.cars[0]!, new THREE.Vector3(), DRIVER_SIDE);
  const neighbour = f.cars[1]!;
  neighbour.group.position.set(spot.x, neighbour.group.position.y, spot.z);
  neighbour.group.updateMatrixWorld(true);
}

describe("given a driver whose own door has a car parked against it", () => {
  it("when the seat beside him is empty and he gets out, then he slides across and leaves by the passenger door, which swings open, and his seat is free", () => {
    const f = fixture();
    blockDriverDoor(f);
    expect(f.seats.myExitSide(), "the door he would leave by").toBe(PASSENGER_DOOR);
    expect(f.seats.getOut(0)).toBe(SEATS_NOTICE.none);
    expect(f.table.carOf(0), "he sits in no car").toBe(-1);
    run(f, SWING_OPEN_S);
    expect(f.cars[0]!.doorAngle(PASSENGER_DOOR), "the passenger door").toBeGreaterThan(WIDE_RAD);
    expect(f.cars[0]!.doorAngle(DRIVER_SIDE), "the blocked driver's door").toBe(0);
  });

  it("when a passenger sits beside him, then he cannot slide across: he is refused for want of room and stays at the wheel", () => {
    const f = fixture();
    walkUp(f, 1, 0, PASSENGER_DOOR);
    f.seats.getIn(1, 0);
    blockDriverDoor(f);
    expect(f.seats.getOut(0)).toBe(SEATS_NOTICE.doorBlocked);
    expect(f.table.driverOf(0), "the driver of his car").toBe(0);
  });

  it("when his own door is clear, then he leaves by it as before", () => {
    const f = fixture();
    expect(f.seats.myExitSide(), "the door he would leave by").toBe(DRIVER_SIDE);
  });

  it("when a guest's act names the passenger door and both doors are clear, then he leaves by the door he named: it swings open and his own stays shut", () => {
    const f = fixture();
    expect(f.seats.getOut(0, PASSENGER_DOOR)).toBe(SEATS_NOTICE.none);
    run(f, SWING_OPEN_S);
    expect(f.cars[0]!.doorAngle(PASSENGER_DOOR), "the passenger door").toBeGreaterThan(WIDE_RAD);
    expect(f.cars[0]!.doorAngle(DRIVER_SIDE), "the driver's door").toBe(0);
  });

  it("when the door a guest's act names has a car against it, then he is refused for want of room and stays at the wheel, though his other door is clear", () => {
    const f = fixture();
    blockDriverDoor(f);
    expect(f.seats.getOut(0, DRIVER_SIDE)).toBe(SEATS_NOTICE.doorBlocked);
    expect(f.table.driverOf(0), "the driver of his car").toBe(0);
  });

  it("when a guest's act names the far door with a passenger sitting beside him, then he is refused: he cannot slide across", () => {
    const f = fixture();
    walkUp(f, 1, 0, PASSENGER_DOOR);
    f.seats.getIn(1, 0);
    expect(f.seats.getOut(0, PASSENGER_DOOR)).toBe(SEATS_NOTICE.doorBlocked);
    expect(f.table.driverOf(0), "the driver of his car").toBe(0);
  });
});

describe("given a passenger whose climb in was cut short: seated in the table, still on foot by the door", () => {
  function cutShort(): Fixture {
    const f = fixture();
    walkUp(f, 1, 0, PASSENGER_DOOR);
    f.seats.getIn(1, 0);
    expect(f.table.holderOf(0, 1), "control: the seat is his").toBe(1);
    return f;
  }

  it("when the car is going too fast to step out of and he gives up his seat, then it is free; once he is in the car the same ask is refused", () => {
    const f = cutShort();
    f.cars[0]!.velocity.set(0, 0, 8);
    const place = f.places.get(1)!;
    f.places.delete(1);
    expect(f.seats.getOut(1), "in the car").toBe(SEATS_NOTICE.tooFast);
    expect(f.table.holderOf(0, 1), "he keeps the seat").toBe(1);
    f.places.set(1, place);
    expect(f.seats.getOut(1), "still on foot").toBe(SEATS_NOTICE.none);
    expect(f.table.holderOf(0, 1), "the seat").toBe(-1);
    expect(f.table.driverOf(0), "the driver stays").toBe(0);
  });

  it("when his door has no room and he gives up his seat, then it is free and the door is let shut", () => {
    const f = cutShort();
    const spot = doorSpot(f.cars[0]!, new THREE.Vector3(), PASSENGER_DOOR);
    f.cars[1]!.group.position.set(spot.x, f.cars[1]!.group.position.y, spot.z);
    f.cars[1]!.group.updateMatrixWorld(true);
    expect(f.seats.exitSideOf(1), "control: no door has room").toBe(0);
    expect(f.seats.getOut(1)).toBe(SEATS_NOTICE.none);
    expect(f.table.holderOf(0, 1), "the seat").toBe(-1);
    run(f, SWING_SHUT_S);
    expect(f.cars[0]!.doorAngle(PASSENGER_DOOR), "the door").toBe(0);
  });
});

describe("given two players' cars side by side as a room starts them, 4.5 m apart", () => {
  /** The gap (m) between two cars of a room's start row. */
  const ROW_GAP_M = 4.5;

  it("when the second player stands on foot at his own driver's door, a metre from the first car's passenger door, then the door offered him is his own car's", () => {
    const f = fixture();
    const second = f.cars[1]!;
    second.group.position.x = f.cars[0]!.group.position.x + PASSENGER_DOOR * ROW_GAP_M;
    second.group.updateMatrixWorld(true);
    walkUp(f, 1, 1, DRIVER_SIDE);
    f.state.self = 1;
    const spot = doorSpot(second, new THREE.Vector3(), DRIVER_SIDE);
    const other = doorSpot(f.cars[0]!, new THREE.Vector3(), PASSENGER_DOOR);
    expect(spot.distanceTo(other), "control: the first car's passenger door is in his reach too (m)").toBeLessThan(1.9);
    const pick = { car: -1, side: 0, speed: 0, entry: 0 };
    expect(f.seats.pick(new THREE.Vector3(spot.x, spot.y + 1, spot.z), pick), "a door is in reach").toBe(true);
    expect(pick.car, "the car offered").toBe(1);
    expect(pick.side, "its door").toBe(DRIVER_SIDE);
  });
});

describe("given a guest at the wheel of his own car", () => {
  /** A guest's seats (actor 1, seated at the wheel of car 1, still on foot by it if `onFoot`) over `f`'s cars, and the acts it sends. */
  function guestSeats(f: Fixture, onFoot = false): { guest: OpenWorldSeats; sent: { kind: number; arg: number }[] } {
    const sent: { kind: number; arg: number }[] = [];
    const guest = new OpenWorldSeats({
      cars: () => f.cars,
      poles: () => [],
      place: () => onFoot,
      city: new FakeCity().wheel,
      active: () => true,
      peer: () => false,
      self: () => 1,
      guest: () => true,
      canTake: () => true,
      cityMask: () => 0,
      spare: () => expect.fail("a guest picks no car"),
      taken: () => expect.fail("a guest takes no car"),
      gas: () => 0,
      now: () => 0,
      sendAct: (kind, arg) => void sent.push({ kind, arg }),
      lastAct: () => sent.length - 1,
    });
    guest.table.sit(1, 1, 0);
    return { guest, sent };
  }

  it("when he asks to get out with his own door clear, then one get-out act goes to the host naming that door", () => {
    const { guest, sent } = guestSeats(fixture());
    expect(guest.askOut(), "he waits for the host").toBe(ASK.sent);
    expect(sent.length, "one act").toBe(1);
    expect(sent[0]!.kind, "a get-out").toBe(ACT.getOut);
    expect(exitDoorOf(sent[0]!.arg), "the door it names").toBe(DRIVER_SIDE);
  });

  it("when a car stands against his own door, then the act names the passenger door he will slide across to", () => {
    const f = fixture();
    const spot = doorSpot(f.cars[1]!, new THREE.Vector3(), DRIVER_SIDE);
    f.cars[2]!.group.position.set(spot.x, f.cars[2]!.group.position.y, spot.z);
    const { guest, sent } = guestSeats(f);
    guest.askOut();
    expect(sent.length, "one act").toBe(1);
    expect(exitDoorOf(sent[0]!.arg), "the door it names").toBe(PASSENGER_DOOR);
  });

  /** Cars stand against both doors of car 1. */
  function blockBothDoors(f: Fixture): void {
    for (const [car, side] of [[2, DRIVER_SIDE], [3, PASSENGER_DOOR]] as const) {
      const spot = doorSpot(f.cars[1]!, new THREE.Vector3(), side);
      f.cars[car]!.group.position.set(spot.x, f.cars[car]!.group.position.y, spot.z);
    }
  }

  it("when cars stand against both his doors and he is still on foot, his climb in cut short, then the host is told all the same, with no door named", () => {
    const f = fixture();
    blockBothDoors(f);
    const { guest, sent } = guestSeats(f, true);
    expect(guest.askOut(), "he waits for the host").toBe(ASK.sent);
    expect(sent.length, "one act").toBe(1);
    expect(sent[0]!.kind, "a get-out").toBe(ACT.getOut);
    expect(exitDoorOf(sent[0]!.arg), "no door").toBe(0);
  });

  it("when cars stand against both his doors, then he is refused on his own machine and nothing is sent", () => {
    const f = fixture();
    blockBothDoors(f);
    const { guest, sent } = guestSeats(f);
    expect(guest.askOut(), "refused").toBe(ASK.refused);
    expect(guest.takeNotice(), "for want of room").toBe(SEATS_NOTICE.doorBlocked);
    expect(sent.length, "acts sent").toBe(0);
  });
});
