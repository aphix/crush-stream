import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { LIMP, type Nerve } from "../ai/civilians/driver-nerve.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { gripTold, noticeOf, SEATS_NOTICE } from "../net/seats-codec.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import type { CarStyleId } from "../vehicle/car-variants.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { paint } from "../vehicle/test-support.ts";
import { setGround } from "../world/ground.ts";
import type { ActorPlace } from "./engine-openworld-law.ts";
import { ENTRY, OpenWorldSeats } from "./engine-openworld-seats.ts";
import { CREW } from "./engine-openworld-takeover.ts";
import { doorSpot } from "./onfoot-doors.ts";
import { ANGRY, CALM, DARING, FakeCity, TIMID } from "./openworld-wheel.test-util.ts";

const ME = 0;
const GUEST = 1;
/** The two players' own cars, a sedan and a cruiser of the city's. */
const STYLES: readonly CarStyleId[] = ["sedan", "sedan", "sedan", "police"];
const THEIRS = 2;
const CRUISER = 3;
const SPACING_M = 14;
const FRAME_S = 1 / FRAME_HZ;
const PRESS_EVERY_S = 0.2;

afterEach(() => setGround(null));

/** The host's seats over real cars at rest: players 0 (his own) and 1, on foot wherever a row stands them, and a car of the city's with `nerve` at its wheel. */
function street(nerve: Nerve, car = THEIRS) {
  const cars = STYLES.map((id, i) => {
    const made = new DeformableCar(paint(), new THREE.Scene(), null, id);
    made.spawnFacing(i * SPACING_M, 0, 0, 0);
    made.group.updateMatrixWorld(true);
    return made;
  });
  const places = new Map<number, ActorPlace>();
  const city = new FakeCity();
  city.drivers.set(car, nerve);
  const state = { now: 100, gas: 0 };
  const seats = new OpenWorldSeats({
    cars: () => cars,
    poles: () => [],
    place: (actor, out) => {
      const place = places.get(actor);
      if (place) Object.assign(out, place);
      return place !== undefined;
    },
    active: () => true,
    peer: (actor) => actor === GUEST,
    self: () => ME,
    guest: () => false,
    canTake: () => false,
    cityMask: () => 0,
    spare: () => -1,
    taken: () => {},
    city: city.wheel,
    gas: () => state.gas,
    now: () => state.now,
    sendAct: (kind) => expect.fail(`a host sends no act (${kind})`),
    lastAct: () => -1,
  });
  seats.frame(0);
  const run = (seconds: number): void => {
    for (let f = 0; f < Math.round(seconds * FRAME_HZ); f++) {
      state.now += FRAME_S;
      seats.frame(FRAME_S);
    }
  };
  /** Player `actor` is on foot at the door at x sign `side` of car `at`, walking at (vx, vz) m/s. */
  const stand = (actor: number, at: number, side: number, seat = SEAT_DRIVER, vx = 0, vz = 0): void => {
    seats.table.leave(actor);
    const spot = doorSpot(cars[at]!, new THREE.Vector3(), side, seat);
    places.set(actor, { x: spot.x, y: spot.y + 1, z: spot.z, heading: 0, velocityX: vx, velocityZ: vz });
  };
  /** Presses `presses` times for car `at`, `every` s apart, until one is answered with anything but a fight; the last answer. */
  const press = (actor: number, at: number, presses: number, every = PRESS_EVERY_S): number => {
    let answer: number = SEATS_NOTICE.holdsOn;
    for (let i = 0; i < presses && noticeOf(answer) === SEATS_NOTICE.holdsOn; i++) {
      answer = seats.getIn(actor, at);
      run(every);
    }
    return answer;
  };
  /** Where player `actor` sits, in words. */
  const sits = (actor: number): string => (seats.table.carOf(actor) < 0 ? "nowhere" : `car ${seats.table.carOf(actor)} seat ${seats.table.seatOf(actor)}`);
  return { cars, places, city, state, seats, run, stand, press, sits };
}

describe("given somebody at the wheel of a standing car, and a player at his door", () => {
  // mutation: sed -i 's/^const GIVES_UP = 0.5;/const GIVES_UP = 9;/' src/game/ai/civilians/driver-nerve.ts
  it("when the driver is timid, then one press has him out by himself and the player at the wheel", () => {
    const s = street(TIMID);
    s.stand(ME, THEIRS, DRIVER_SIDE);
    expect(s.seats.getIn(ME, THEIRS)).toBe(SEATS_NOTICE.none);
    expect(s.city.outs.join("; ")).toBe("car 2 seat 0 fled");
    expect(s.sits(ME)).toBe("car 2 seat 0");
  });

  // mutation: sed -i 's/^    if (givesUp(_nerve, this.ports.city.threat(actor))) return/    if (true) return/' src/game/engine/engine-openworld-takeover.ts
  it("when he holds on, then the car stands on its brakes, each press wins more of the wheel, and a few quick ones haul him out", () => {
    const s = street(CALM);
    s.stand(ME, THEIRS, DRIVER_SIDE);
    const first = s.seats.getIn(ME, THEIRS);
    expect(noticeOf(first), "a fight").toBe(SEATS_NOTICE.holdsOn);
    expect(s.city.manners.at(-1), "the driver's foot").toBe("car 2 stands");
    s.run(PRESS_EVERY_S);
    expect(gripTold(s.seats.getIn(ME, THEIRS)), "more of the wheel").toBeGreaterThan(gripTold(first));
    expect(s.sits(ME), "not in it yet").toBe("nowhere");
    s.run(PRESS_EVERY_S);
    expect(s.press(ME, THEIRS, 8), "won").toBe(SEATS_NOTICE.none);
    expect(s.city.outs.join("; ")).toBe("car 2 seat 0 pulled");
    expect(s.sits(ME)).toBe("car 2 seat 0");
  });

  // mutation: sed -i 's/^    if (far > 0) this.ports.city.shove/    if (far > 9e9) this.ports.city.shove/' src/game/engine/engine-openworld-takeover.ts
  it("when the player pulls once and stops, then he is shoved back, the driver is off, and the door is locked to the next pull", () => {
    const s = street(CALM);
    s.stand(ME, THEIRS, DRIVER_SIDE);
    s.seats.getIn(ME, THEIRS);
    s.run(3);
    expect(s.seats.grip(), "nothing left of the wheel").toBe(0);
    expect(s.city.shoved.join(), "who was shoved").toBe("0");
    expect(s.city.manners.at(-1)).toBe("car 2 bolts");
    expect(s.seats.getIn(ME, THEIRS)).toBe(SEATS_NOTICE.locked);
    expect(s.city.outs.length, "who came out").toBe(0);
  });

  // mutation: sed -i 's/fearOf(nerve) + (threat ? THREAT : 0) > GIVES_UP/fearOf(nerve) > GIVES_UP/' src/game/ai/civilians/driver-nerve.ts
  it("when the player has a gun, then even a calm driver gives the car up", () => {
    const s = street(CALM);
    s.city.threats.add(ME);
    s.stand(ME, THEIRS, DRIVER_SIDE);
    expect(s.seats.getIn(ME, THEIRS)).toBe(SEATS_NOTICE.none);
    expect(s.city.outs[0]).toBe("car 2 seat 0 fled");
  });

  // mutation: sed -i 's/^export const LIMP: Readonly<Nerve> = { aggression: 0, neuroticism: 0.5,/export const LIMP: Readonly<Nerve> = { aggression: 0.8, neuroticism: 0.1,/' src/game/ai/civilians/driver-nerve.ts
  it("when the driver hangs shot over the wheel, then he is out at the first press, a gun in the player's hand or not, his door never locked, and he calls nobody", () => {
    for (const hasGun of [false, true]) {
      const s = street(LIMP);
      if (hasGun) s.city.threats.add(ME);
      s.stand(ME, THEIRS, DRIVER_SIDE, SEAT_DRIVER, -2, 0);
      s.run(1);
      expect(s.seats.getIn(ME, THEIRS), hasGun ? "with a gun" : "with empty hands").toBe(SEATS_NOTICE.none);
      expect(s.city.outs.join("; ")).toBe("car 2 seat 0 fled");
      expect(s.city.crimes.length, "calls to the police").toBe(0);
      setGround(null);
    }
  });

  // mutation: sed -i '/^    this.takeovers.follow(from, to);/d' src/game/engine/engine-openworld-seats.ts
  it("when the car drives on as another of the pool's while he fights for its wheel, then the next presses win him that one", () => {
    const s = street(CALM);
    s.stand(ME, THEIRS, DRIVER_SIDE);
    s.seats.getIn(ME, THEIRS);
    const other = s.cars.findIndex((_car, id) => id > THEIRS && !s.city.drivers.has(id));
    s.city.drivers.set(other, s.city.drivers.get(THEIRS)!);
    s.city.drivers.delete(THEIRS);
    s.stand(ME, other, DRIVER_SIDE);
    const before = s.seats.grip();
    s.seats.carBecomes(THEIRS, other);
    expect(s.city.manners.at(-1), "its driver's foot").toBe(`car ${other} stands`);
    s.run(PRESS_EVERY_S);
    expect(gripTold(s.seats.getIn(ME, other)), "more of the wheel than before").toBeGreaterThan(before);
    s.run(PRESS_EVERY_S);
    expect(s.press(ME, other, 8), "won").toBe(SEATS_NOTICE.none);
    expect(s.sits(ME)).toBe(`car ${other} seat 0`);
  });

  // mutation: sed -i '/^    for (let actor = 0; actor < MAX_ACTORS; actor++) if (this.table.carOf(actor) === from) this.table.sit(/d' src/game/engine/engine-openworld-seats.ts
  it("when the car drives on as another of the pool's with him beside the driver, then he sits beside her in that one", () => {
    const s = street(CALM);
    s.stand(ME, THEIRS, -DRIVER_SIDE);
    s.seats.getIn(ME, THEIRS);
    expect(s.sits(ME), "control: he rides along").toBe(`car ${THEIRS} seat 1`);
    s.seats.carBecomes(THEIRS, THEIRS + 1);
    expect(s.sits(ME)).toBe(`car ${THEIRS + 1} seat 1`);
  });

  // mutation: sed -i 's/(driven ? DRIVEN_MAX_SPEED : ENTER_MAX_SPEED)/ENTER_MAX_SPEED/' src/game/engine/engine-openworld-seats.ts
  it("when the car rolls faster than a walk, then nobody opens its door", () => {
    const s = street(TIMID);
    s.stand(ME, THEIRS, DRIVER_SIDE);
    s.cars[THEIRS]!.velocity.set(0, 0, 2);
    expect(s.seats.getIn(ME, THEIRS)).toBe(SEATS_NOTICE.tooFast);
  });
});

describe("given a driver who has been hauled out", () => {
  // mutation: sed -i 's/if (callsPolice(_nerve) || city.copSees(at.x, at.z)) city.crime/if (city.copSees(at.x, at.z)) city.crime/' src/game/engine/engine-openworld-takeover.ts
  it("when he is an angry one, then the law hears who took the car, and he goes for the player who is still there, each once", () => {
    const s = street(ANGRY);
    s.stand(ME, THEIRS, DRIVER_SIDE);
    s.press(ME, THEIRS, 30, 0.1);
    expect(s.city.outs[0], "control: hauled out").toBe("car 2 seat 0 pulled");
    expect(s.city.wentFor.length, "who went for him while the driver is on the ground").toBe(0);
    s.run(12);
    expect(s.city.wentFor.join(), "who went for him").toBe("102");
    expect(s.city.crimes.join("; ")).toBe("player 0 car 2 seat 0");
  });

  // mutation: sed -i 's/if (callsPolice(_nerve) || city.copSees(at.x, at.z)) city.crime/if (callsPolice(_nerve)) city.crime/' src/game/engine/engine-openworld-takeover.ts
  it("when he is too frightened to call, then the law hears of it only if a cop saw it", () => {
    const unseen = street(TIMID);
    unseen.stand(ME, THEIRS, DRIVER_SIDE);
    unseen.seats.getIn(ME, THEIRS);
    unseen.run(12);
    expect(unseen.city.crimes.length, "nobody saw it").toBe(0);
    const s = street(TIMID);
    s.city.copNear = true;
    s.stand(ME, THEIRS, DRIVER_SIDE);
    s.seats.getIn(ME, THEIRS);
    expect(s.city.crimes.join("; ")).toBe("player 0 car 2 seat 0");
  });
});

describe("given a player at another door of a car somebody drives", () => {
  // mutation: sed -i 's/^    const pulls = driven \&\& this.pullsAt(body, side, _torso);/    const pulls = driven;/' src/game/engine/engine-openworld-seats.ts
  it("when he gets in, then he sits beside the driver, who drives on, and a calm one keeps his car", () => {
    const s = street(CALM);
    s.stand(ME, THEIRS, -DRIVER_SIDE);
    expect(s.seats.getIn(ME, THEIRS)).toBe(SEATS_NOTICE.none);
    expect(s.sits(ME)).toBe("car 2 seat 1");
    s.run(20);
    expect(s.city.outs.length + s.city.manners.length, "nobody out, nobody told to stop").toBe(0);
    expect(s.seats.isRidden(THEIRS), "the traffic drives it on").toBe(true);
  });

  // mutation: sed -i 's/^  if (threat || nerve.neuroticism > STRONG) return COMPANY.getsOut;/  void threat;/' src/game/ai/civilians/driver-nerve.ts
  it("when the driver is a nervous one, then he stops and leaves the car to him, and the throttle takes the wheel", () => {
    const s = street(TIMID);
    s.stand(ME, THEIRS, -DRIVER_SIDE);
    s.seats.getIn(ME, THEIRS);
    s.run(3);
    expect(s.city.outs.join("; ")).toBe("car 2 seat 0 fled");
    s.places.delete(ME);
    s.state.gas = 1;
    s.run(0.1);
    expect(s.sits(ME)).toBe("car 2 seat 0");
  });

  // mutation: sed -i 's/^    if (company === COMPANY.sendsOut) this.sendsOut(car);/    if (company === 9) this.sendsOut(car);/' src/game/engine/engine-openworld-takeover.ts
  it("when the driver is an angry one, then he stops for him to get out, and drives on once he has", () => {
    const s = street(ANGRY);
    s.stand(ME, THEIRS, -DRIVER_SIDE);
    s.seats.getIn(ME, THEIRS);
    expect(s.city.manners.at(-1)).toBe("car 2 stands");
    s.places.delete(ME);
    expect(s.seats.getOut(ME), "out by his own door").toBe(SEATS_NOTICE.none);
    s.run(0.1);
    expect(s.city.manners.at(-1)).toBe("car 2 usual");
    expect(s.city.outs.length, "who came out").toBe(0);
  });

  // mutation: sed -i 's/^    if (this.ridesWithCrew(actor, car)) return;/    void 0;/' src/game/engine/engine-openworld-takeover.ts
  it("when the driver is one of a crew at work, then he rides along whatever the driver's nerves are; with a gun in his hand he is left the car", () => {
    for (const nerve of [ANGRY, TIMID]) {
      const s = street(nerve);
      s.city.crews.set(THEIRS, CREW.takes);
      s.stand(ME, THEIRS, -DRIVER_SIDE);
      expect(s.seats.getIn(ME, THEIRS)).toBe(SEATS_NOTICE.none);
      s.run(20);
      expect(s.city.outs.length + s.city.manners.length, "nobody out, nobody told to stop").toBe(0);
    }
    const armed = street(ANGRY);
    armed.city.crews.set(THEIRS, CREW.takes);
    armed.city.threats.add(ME);
    armed.stand(ME, THEIRS, -DRIVER_SIDE);
    armed.seats.getIn(ME, THEIRS);
    armed.run(3);
    expect(armed.city.outs.join("; ")).toBe("car 2 seat 0 fled");
  });

  // mutation: sed -i 's/ || this.ports.city.crew(car, actor) === CREW.refuses;/;/' src/game/engine/engine-openworld-takeover.ts
  it("when a crew will not have him, then their doors are locked to him", () => {
    const s = street(CALM);
    s.city.crews.set(THEIRS, CREW.refuses);
    s.stand(ME, THEIRS, -DRIVER_SIDE);
    expect(s.seats.getIn(ME, THEIRS)).toBe(SEATS_NOTICE.locked);
    expect(s.sits(ME)).toBe("nowhere");
  });

  // mutation: sed -i 's/^    if (this.ports.city.driven(car) ? !pressed : now/    if (now/' src/game/engine/engine-openworld-seats.ts
  it("when he presses the throttle beside a driver who holds on, then each press is a grab at the wheel, and he has it after a few", () => {
    const s = street(CALM);
    s.stand(ME, THEIRS, -DRIVER_SIDE);
    s.seats.getIn(ME, THEIRS);
    s.places.delete(ME);
    let grabs = 0;
    for (; grabs < 12 && s.seats.table.seatOf(ME) !== SEAT_DRIVER; grabs++) {
      s.state.gas = 1;
      s.run(0.1);
      s.state.gas = 0;
      s.run(0.1);
    }
    expect(s.city.manners[0], "two at one wheel").toBe("car 2 fought");
    expect(grabs, "presses").toBeLessThan(12);
    expect(s.city.outs.join("; ")).toBe("car 2 seat 0 pulled");
  });

  // mutation: sed -i 's/^      this.takeovers.letOut(index);/      void index;/' src/game/engine/engine-openworld-seats.ts
  it("when he wants to get out on the way, then the driver stops for him", () => {
    const s = street(CALM);
    s.stand(ME, THEIRS, -DRIVER_SIDE);
    s.seats.getIn(ME, THEIRS);
    s.places.delete(ME);
    s.cars[THEIRS]!.velocity.set(0, 0, 9);
    expect(s.seats.getOut(ME)).toBe(SEATS_NOTICE.stopping);
    expect(s.city.manners.at(-1)).toBe("car 2 stands");
    s.cars[THEIRS]!.velocity.set(0, 0, 0);
    expect(s.seats.getOut(ME)).toBe(SEATS_NOTICE.none);
  });
});

describe("given a driver who sees somebody make for his door", () => {
  /** Player 0 walks at the car from 3 m beside it for a moment. */
  function comesUp(nerve: Nerve, behind = 0, crew: number = CREW.none) {
    const s = street(nerve);
    s.city.crews.set(THEIRS, crew);
    s.stand(ME, THEIRS, DRIVER_SIDE);
    const { position } = s.cars[THEIRS]!.group;
    const place = s.places.get(ME)!;
    place.x = position.x + DRIVER_SIDE * (behind > 0 ? 0 : 3);
    place.z = position.z - behind;
    place.velocityX = behind > 0 ? 0 : -DRIVER_SIDE * 1.4;
    place.velocityZ = behind > 0 ? 1.4 : 0;
    s.run(0.5);
    s.stand(ME, THEIRS, DRIVER_SIDE);
    return s;
  }

  // mutation: sed -i 's/^      else if (wary === WARY.locks) this.lockedUntil\[car\] = now + LOCKED_S;//' src/game/engine/engine-openworld-takeover.ts
  it("when he is a nervous one, then the doors are locked, the passenger's too; from behind he sees nobody come", () => {
    const s = comesUp(TIMID);
    expect(s.seats.getIn(ME, THEIRS)).toBe(SEATS_NOTICE.locked);
    s.stand(ME, THEIRS, -DRIVER_SIDE);
    expect(s.seats.getIn(ME, THEIRS)).toBe(SEATS_NOTICE.locked);
    expect(comesUp(TIMID, 4).seats.getIn(ME, THEIRS), "come up on from behind").toBe(SEATS_NOTICE.none);
  });

  // mutation: sed -i 's/ || this.ridesWithCrew(actor, car)) continue;/) continue;/' src/game/engine/engine-openworld-takeover.ts
  it("when he is a nervous one of a crew at work, then he locks no door to one who does no harm", () => {
    const s = comesUp(TIMID, 0, CREW.takes);
    s.stand(ME, THEIRS, -DRIVER_SIDE);
    expect(s.seats.getIn(ME, THEIRS)).toBe(SEATS_NOTICE.none);
  });

  // mutation: sed -i 's/^      if (wary === WARY.leaves) this.driveOff(car);/      if (wary === WARY.leaves) continue;/' src/game/engine/engine-openworld-takeover.ts
  it("when he is a daring one, then he is off, whatever the light says; a calm one stays as he is", () => {
    expect(comesUp(DARING).city.manners.join("; ")).toBe("car 2 bolts");
    expect(comesUp(CALM).city.manners.length, "told anything").toBe(0);
  });
});

describe("given a cruiser with a cop at its wheel", () => {
  // mutation: sed -i '/^    if (copDriver(body) \&\& this.lastDriven\[actor\] !== car \&\& !isGuest) this.ports.city.crime(actor, car, seat);/d' src/game/engine/engine-openworld-seats.ts
  // mutation: sed -i 's/ \&\& !isGuest) this.ports.city.crime/) this.ports.city.crime/' src/game/engine/engine-openworld-seats.ts
  it("when a player sits down beside him, then he takes him along and it is no case; with a gun in his hand it is one", () => {
    const s = street(CALM, CRUISER);
    s.city.crews.set(CRUISER, CREW.takes);
    s.stand(ME, CRUISER, -DRIVER_SIDE);
    expect(s.seats.getIn(ME, CRUISER)).toBe(SEATS_NOTICE.none);
    expect(s.city.crimes.length, "cases").toBe(0);
    s.seats.table.leave(ME);
    s.city.threats.add(ME);
    s.stand(ME, CRUISER, -DRIVER_SIDE);
    expect(s.seats.getIn(ME, CRUISER)).toBe(SEATS_NOTICE.none);
    expect(s.city.crimes.join("; ")).toBe("player 0 car 3 seat 1");
  });
});

describe("given two players at one car somebody drives", () => {
  // mutation: sed -i 's/^    if (!this.ports.guest()) return this.takeovers.gripOf(this.ports.self());/    return this.takeovers.gripOf(1);/' src/game/engine/engine-openworld-seats.ts
  it("when the guest wins the wheel, then he drives, the host at the other door may ride with him, and each has his own hold of it", () => {
    const s = street(CALM);
    s.stand(GUEST, THEIRS, DRIVER_SIDE);
    s.stand(ME, THEIRS, -DRIVER_SIDE);
    s.seats.getIn(GUEST, THEIRS);
    expect(s.seats.grip(), "the host's own hold").toBe(0);
    expect(s.press(GUEST, THEIRS, 12)).toBe(SEATS_NOTICE.none);
    expect(s.sits(GUEST)).toBe("car 2 seat 0");
    expect(s.seats.getIn(ME, THEIRS)).toBe(SEATS_NOTICE.none);
    expect(s.sits(ME)).toBe("car 2 seat 1");
    expect(s.seats.isRidden(THEIRS), "a player drives it").toBe(false);
  });
});

describe("given a player on foot by the city's cars", () => {
  // mutation: sed -i 's/^      out.entry = pulls ? ENTRY.pull : driven ? ENTRY.ride : ENTRY.free;/      out.entry = ENTRY.free;/' src/game/engine/engine-openworld-seats.ts
  it("when he stands at the driver's door or at the other one, then the prompt knows which it is; a car going by offers nothing", () => {
    const s = street(CALM);
    const pick = { car: -1, side: 0, speed: 0, entry: ENTRY.free as number };
    const at = (side: number): number => {
      s.stand(ME, THEIRS, side);
      const { x, y, z } = s.places.get(ME)!;
      return s.seats.pick(new THREE.Vector3(x, y, z), pick) ? pick.entry : -1;
    };
    expect(at(DRIVER_SIDE), "at the driver's door").toBe(ENTRY.pull);
    expect(at(-DRIVER_SIDE), "at the other one").toBe(ENTRY.ride);
    s.cars[THEIRS]!.velocity.set(0, 0, 6);
    expect(at(DRIVER_SIDE), "traffic going by").toBe(-1);
  });
});
