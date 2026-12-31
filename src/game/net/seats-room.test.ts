import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { fieldOff, firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { OpenWorldActs } from "../engine/engine-openworld-acts.ts";
import type { ActorPlace } from "../engine/engine-openworld-law.ts";
import { OpenWorldSeats } from "../engine/engine-openworld-seats.ts";
import { doorSpot } from "../engine/onfoot-doors.ts";
import { CALM, FakeCity } from "../engine/openworld-wheel.test-util.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { setGround } from "../world/ground.ts";
import { frame, makeWorld } from "../world/race-world.test-util.ts";
import { SeatTable } from "../scenes/seat-table.ts";
import { ACT } from "./act-codec.ts";
import { FRAME_MS, Hub } from "./net-hub.test-util.ts";
import { NetPlay } from "./net-play.ts";
import { worldGame } from "./net-world-game.test-util.ts";
import { exitDoorArg, gripTold, noticeOf, packSeats, SEATS_NOTICE } from "./seats-codec.ts";

const PARKED = 3;
const PASSENGER_DOOR = -DRIVER_SIDE;
const TORSO_UP = 1;
/** Net frames (1/30 s) the host's grace for a peer that left runs, and a car driven this long must have moved this far (m). */
const GRACE_FRAMES = 360;
const DROVE_M = 3;
/** Net frames a door needs to shut again behind him (3.3 s) and to swing wide (0.4 s), and the angle (rad) that counts as wide. */
const SHUT_FRAMES = 100;
const OPEN_FRAMES = 12;
const WIDE_RAD = 0.5;
/** Far from every door, and still a place an act can carry (16 bits of centimetres). */
const FAR_OFF = { x: 300, y: 1, z: 300 };

const open: NetPlay[] = [];
afterEach(() => {
  for (const net of open.splice(0)) net.leave();
  setGround(null);
});

/** A host and two guests in a room of the open world, the host with the seat functions over its cars and a parked fourth car to take. */
function room() {
  const hub = new Hub();
  let now = 1000;
  const worlds = [makeWorld(), makeWorld(), makeWorld()];
  const tables = [new SeatTable(), new SeatTable(), new SeatTable()];
  const places = new Map<number, ActorPlace>();
  const roster = new Set<number>();
  const hostWorld = worlds[0]!;
  const city = new FakeCity();
  const seats = new OpenWorldSeats({
    cars: () => hostWorld.live(),
    poles: () => [],
    place: (actor, out) => {
      const place = places.get(actor);
      if (place) Object.assign(out, place);
      return place !== undefined;
    },
    active: () => true,
    peer: (actor) => roster.has(actor),
    self: () => 0,
    guest: () => false,
    canTake: (car) => car === PARKED,
    city: city.wheel,
    cityMask: () => 0,
    spare: () => -1,
    taken: () => {},
    gas: () => 0,
    now: () => now / 1000,
    sendAct: () => {},
    lastAct: () => -1,
  });
  const acts = new OpenWorldActs(
    { actorPlace: (actor, out) => (places.has(actor) ? (Object.assign(out, places.get(actor)), true) : false), holds: () => 0, now: () => now / 1000, self: () => 0, guest: () => false, face: () => {}, layGun: () => false, sendAct: () => {}, seatedCar: (actor) => seats.table.carOf(actor), getIn: (actor, car) => seats.getIn(actor, car), getOut: (actor, door) => seats.getOut(actor, door), hookFire: () => {}, hookCut: () => {}, hookReel: () => {}, breakOut: () => {} },
    { punch: () => false, feelBlow: () => false, shoot: () => 0, meet: () => 0, wallBetween: () => false, placeNamed: () => false, shotFired: () => {} },
  );
  tables[0] = seats.table;
  const hostGame = worldGame(hostWorld, "Ann", () => null, (actor, act) => acts.hear(actor, act), seats.table).game;
  const setSeats = hostGame.setSeats;
  hostGame.setSeats = (map) => {
    roster.clear();
    for (const car of map.keys()) roster.add(car);
    setSeats(map);
  };
  hostWorld.race.drivers = (car) => seats.table.driverOf(car);
  const host = new NetPlay(hostGame, { connect: hub.connect, now: () => now });
  /** What each guest heard of his own asks: the host's notice and the number of the act it answers. */
  const answers: { notice: number; act: number }[][] = [[], []];
  const guests = [1, 2].map((n) => {
    const { game } = worldGame(worlds[n]!, `Guest ${n}`, () => null, () => 0, tables[n]!);
    game.seatsHeard = (notice, act) => void answers[n - 1]!.push({ notice, act });
    return new NetPlay(game, { connect: hub.connect, now: () => now });
  });
  open.push(host, ...guests);
  host.hostRoom({ kind: "openworld", code: "R", tx: "bc", minPlayers: 1, course: "", playlist: [], autoNext: true });
  for (const guest of guests) guest.join("R", "bc");
  hostWorld.race["host"].setCarCount(4);
  const clock = { acc: 0 };
  const step = (n: number): void => {
    for (let k = 0; k < n; k++) {
      now += FRAME_MS;
      frame(hostWorld, clock);
      frame(hostWorld, clock);
      seats.frame(FRAME_MS / 1000);
      host.frame(FRAME_MS / 1000);
      for (const guest of guests) guest.frame(FRAME_MS / 1000);
      hub.flush();
    }
  };
  step(90);
  return { worlds, tables, places, seats, host, guests, answers, step, city };
}

type Room = ReturnType<typeof room>;

/** Guest `n` stands on foot at the door at x sign `side` of the parked car and asks to get in. */
function asksAtDoor(r: Room, n: number, side: number): void {
  r.tables[0]!.leave(n);
  const spot = doorSpot(r.worlds[0]!.live()[PARKED]!, new THREE.Vector3(), side);
  r.places.set(n, { x: spot.x, y: spot.y + TORSO_UP, z: spot.z, heading: 0, velocityX: 0, velocityZ: 0 });
  r.guests[n - 1]!.sendAct(ACT.getIn, PARKED, { x: spot.x, y: spot.y + TORSO_UP, z: spot.z }, { x: 0, y: 0, z: 1 });
  r.step(15);
}

/** Guest 1, on foot at the driver's door of the parked car, presses once more for it; 0.2 s pass. */
function pressesAgain(r: Room): void {
  const { x, y, z } = r.places.get(1)!;
  r.guests[0]!.sendAct(ACT.getIn, PARKED, { x, y, z }, { x: 0, y: 0, z: 1 });
  r.step(6);
}

/** The three machines' tables as the same bytes. */
function agree(r: Room): boolean {
  const [host, one, two] = r.tables.map((table) => Array.from(packSeats(table, SEATS_NOTICE.none)));
  return firstMismatch(host!, one!) === undefined && firstMismatch(host!, two!) === undefined;
}

describe("given a room of the open world, and a car one of the city's drives", () => {
  // mutation: sed -i 's/^    this.fights\[actor\] = noticeOf(answer) === SEATS_NOTICE.holdsOn ? 1 : 0;/    this.fights[actor] = 0;/' src/game/engine/engine-openworld-acts.ts
  it("when guest 1 pulls and keeps pressing, then he hears how much of the wheel he has, more each time, and has it on all three machines, and on that of one who joins later", () => {
    const r = room();
    r.city.drivers.set(PARKED, CALM);
    asksAtDoor(r, 1, DRIVER_SIDE);
    for (let press = 0; press < 14 && r.tables[0]!.driverOf(PARKED) < 0; press++) pressesAgain(r);
    const fought = r.answers[0]!.map(({ notice }) => notice).filter((notice) => noticeOf(notice) === SEATS_NOTICE.holdsOn);
    expect(fought.length, "answers while the driver holds on").toBeGreaterThan(3);
    expect(gripTold(fought.at(-1)!), "his hold at the end against the start").toBeGreaterThan(gripTold(fought[1]!));
    expect(r.answers[0]!.at(-1)!.notice, "the last press").toBe(SEATS_NOTICE.granted);
    expect(r.tables[0]!.driverOf(PARKED), "at its wheel").toBe(1);
    expect(agree(r), "the guests' copies").toBe(true);
    r.guests[1]!.leave();
    r.step(GRACE_FRAMES);
    r.tables[2]!.clear();
    r.guests[1]!.join("R", "bc");
    r.step(90);
    expect(r.tables[2]!.driverOf(PARKED), "on the machine of one who has just joined").toBe(1);
    expect(agree(r)).toBe(true);
  });

  // mutation: sed -i 's/^    if (!seated \&\& this.isLocked(car)) return SEATS_NOTICE.locked;/    void seated;/' src/game/engine/engine-openworld-takeover.ts
  it("when guest 1 pulls once and stops, then he sits nowhere on any machine, the driver is still in his car, and the next pull is answered with a locked door", () => {
    const r = room();
    r.city.drivers.set(PARKED, CALM);
    asksAtDoor(r, 1, DRIVER_SIDE);
    r.step(90);
    expect(r.tables[0]!.carOf(1), "his car").toBe(-1);
    expect(r.tables[0]!.takenMask(PARKED), "the car's seats players hold").toBe(0);
    expect(agree(r), "the guests' copies").toBe(true);
    expect(r.city.outs.length, "who came out").toBe(0);
    expect(r.city.shoved.join(), "who was shoved").toBe("1");
    pressesAgain(r);
    expect(r.answers[0]!.at(-1)!.notice).toBe(SEATS_NOTICE.locked);
  });
});

describe("given a host and two guests in a room of the open world, and a parked car", () => {
  it("when guest 1 takes the driver's seat of the parked car and holds the throttle, then all three machines hold one seat table and the car drives on the host's input from him", () => {
    const r = room();
    expect(agree(r), "everyone starts in his own car, the same on all three").toBe(true);
    asksAtDoor(r, 1, DRIVER_SIDE);
    expect(r.tables[0]!.driverOf(PARKED), "the host's table").toBe(1);
    expect(agree(r), "the guests' copies").toBe(true);
    const gw = r.worlds[1]!;
    gw.race.adoptCar(PARKED);
    gw.seat.focus(PARKED);
    gw.seat.mode = "drive";
    const from = r.worlds[0]!.live()[PARKED]!.group.position.clone();
    gw.seat.sample(new Set(["KeyW"]), null);
    r.step(90);
    expect(r.worlds[0]!.live()[PARKED]!.group.position.distanceTo(from), "the host's car drove (m)").toBeGreaterThan(DROVE_M);
  });

  it("when the host's parked car has nobody in it and then somebody waits at its wheel, then every guest hears each of that car, and of no other", () => {
    const r = room();
    let parkedEmpty = true;
    r.host["game"].carEmpty = (car) => car === PARKED && parkedEmpty;
    const heard = r.guests.map((guest) => {
      const empty: boolean[] = [];
      guest["game"].hearCarEmpty = (car, on) => void (empty[car] = on);
      return empty;
    });
    const cars = r.worlds[0]!.live().length;
    for (const state of [true, false]) {
      parkedEmpty = state;
      r.step(15);
      for (const [guest, empty] of heard.entries()) {
        expect(empty.length, `guest ${guest + 1}: cars heard of`).toBe(cars);
        for (const [car, on] of empty.entries()) expect(on, `guest ${guest + 1}: nobody in car ${car}`).toBe(car === PARKED && state);
      }
    }
  });

  it("when guest 2 gets in beside him and then guest 1 leaves the room, then the other two machines see guest 1's seat free", () => {
    const r = room();
    asksAtDoor(r, 1, DRIVER_SIDE);
    asksAtDoor(r, 2, PASSENGER_DOOR);
    expect(r.tables[0]!.seatOf(2), "beside the driver on the host").toBe(1);
    expect(r.tables[2]!.seatOf(2), "and on his own machine").toBe(1);
    expect(agree(r)).toBe(true);
    r.guests[0]!.leave();
    r.step(GRACE_FRAMES);
    expect(r.tables[0]!.carOf(1), "the host frees it").toBe(-1);
    expect(r.tables[2]!.carOf(1), "and guest 2 sees it free").toBe(-1);
    expect(r.tables[2]!.holderOf(PARKED, 1), "his own seat stays").toBe(2);
  });

  it("when a guest asks to get in and takes the ask back before the host has answered, then the host gives him the seat and frees it again: he sits nowhere on any machine and still stands at the door", () => {
    const r = room();
    r.tables[0]!.leave(1);
    const spot = doorSpot(r.worlds[0]!.live()[PARKED]!, new THREE.Vector3(), DRIVER_SIDE);
    const eye = { x: spot.x, y: spot.y + TORSO_UP, z: spot.z };
    r.places.set(1, { ...eye, heading: 0, velocityX: 0, velocityZ: 0 });
    r.guests[0]!.sendAct(ACT.getIn, PARKED, eye, { x: 0, y: 1, z: 0 });
    r.guests[0]!.sendAct(ACT.getOut, exitDoorArg(0), eye, { x: 0, y: 1, z: 0 });
    r.step(15);
    expect(r.seats.lastDrivenBy(1), "control: the host did seat him at its wheel").toBe(PARKED);
    expect(r.tables[0]!.driverOf(PARKED), "who is at its wheel").toBe(-1);
    expect(r.tables[0]!.carOf(1), "the car he sits in").toBe(-1);
    expect(agree(r), "the guests' copies").toBe(true);
    expect(r.seats.mayEnter(1, PARKED), "he may get in again").toBe(true);
  });

  // mutation: sed -i 's/    t.send(this.w.done(), this.hostId, this.resetWanted !== 0);/    t.send(this.w.done(), this.hostId);/' src/game/net/net-play-client.ts
  it("when a guest asks to get out and then for a reset while the link loses all that is not sent reliably, then the host hears both, in that order, each once", () => {
    const r = room();
    const guest = r.guests[0]!;
    const transport = guest["transport"]!;
    const send = transport.send.bind(transport);
    transport.send = (data, to, reliable = false) => {
      if (reliable) send(data, to, reliable);
    };
    const heard: string[] = [];
    r.host["game"].resetLobbyCar = (car) => void heard.push(`reset of car ${car}, he sits in ${r.tables[0]!.carOf(1)}`);
    guest.sendAct(ACT.getOut, exitDoorArg(DRIVER_SIDE), FAR_OFF, { x: 0, y: 1, z: 0 });
    guest.requestRespawn();
    r.step(15);
    expect(heard.join("; "), "resets the host heard, and where he sat by then").toBe("reset of car 1, he sits in -1");
  });

  it("when a guest far from every door asks to get in, then he is refused: nothing changes on any machine", () => {
    const r = room();
    r.tables[0]!.leave(1);
    r.places.set(1, { ...FAR_OFF, heading: 0, velocityX: 0, velocityZ: 0 });
    r.guests[0]!.sendAct(ACT.getIn, PARKED, FAR_OFF, { x: 0, y: 0, z: 1 });
    r.step(15);
    expect(r.answers[0]!.at(-1)?.notice, "what the host told him").toBe(SEATS_NOTICE.noCar);
    expect(r.tables[0]!.carOf(1), "he sits nowhere").toBe(-1);
    expect(r.tables[1]!.carOf(1), "nor on his machine").toBe(-1);
  });

  it("when a guest gets in, asks for another car from afar and gets out, then each ask is answered to him alone, once, with its own number: carried out, no car, carried out", () => {
    const r = room();
    const guest = r.guests[0]!;
    const asked: { notice: number; act: number }[] = [];
    asksAtDoor(r, 1, DRIVER_SIDE);
    asked.push({ notice: SEATS_NOTICE.granted, act: guest.lastAct });
    r.places.set(1, { ...FAR_OFF, heading: 0, velocityX: 0, velocityZ: 0 });
    guest.sendAct(ACT.getIn, 0, FAR_OFF, { x: 0, y: 0, z: 1 });
    asked.push({ notice: SEATS_NOTICE.noCar, act: guest.lastAct });
    guest.sendAct(ACT.getOut, exitDoorArg(0), FAR_OFF, { x: 0, y: 0, z: 1 });
    asked.push({ notice: SEATS_NOTICE.granted, act: guest.lastAct });
    r.step(15);
    expect(r.answers[0]!.length, "answers he heard").toBe(asked.length);
    for (const [index, answer] of asked.entries()) expect(fieldOff(r.answers[0]![index]!, answer), `ask ${index + 1}`).toBeUndefined();
    expect(asked[2]!.act - asked[0]!.act, "control: each act has a number of its own").toBe(2);
    expect(r.answers[1]!.length, "answers the other guest heard").toBe(0);
    expect(r.tables[0]!.carOf(1), "he sits nowhere").toBe(-1);
  });

  it("when a guest at the wheel of the parked car asks to get out by its passenger door, then the host swings that door and not the driver's, and every machine sees his seat free", () => {
    const r = room();
    asksAtDoor(r, 1, DRIVER_SIDE);
    const car = r.worlds[0]!.live()[PARKED]!;
    r.step(SHUT_FRAMES);
    expect(car.doorAngle(DRIVER_SIDE), "control: the door he got in by has shut").toBe(0);
    r.guests[0]!.sendAct(ACT.getOut, exitDoorArg(PASSENGER_DOOR), car.group.position, { x: 0, y: 1, z: 0 });
    r.step(OPEN_FRAMES);
    expect(r.tables[0]!.carOf(1), "the host's table: he sits in no car").toBe(-1);
    expect(agree(r), "the guests' copies").toBe(true);
    expect(car.doorAngle(PASSENGER_DOOR), "the passenger door (rad)").toBeGreaterThan(WIDE_RAD);
    expect(car.doorAngle(DRIVER_SIDE), "the driver's door (rad)").toBe(0);
  });
});
