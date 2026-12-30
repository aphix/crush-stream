import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Reader, Writer } from "../net/codec.ts";
import { DRIVE_BYTES, readDrive, showDrive, writeDrive } from "../net/drive-wire.ts";
import { FRAME_MS } from "../net/net-hub.test-util.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { setGround } from "../world/ground.ts";
import { OFF_MENU } from "../world/tracks/index.ts";
import { course, LateRoom, type Machine } from "./late-room.test-util.ts";

/** Net frames a second. */
const NET_HZ = 30;
/** Frames by which the guest may have more or fewer of anything than the host: he draws `INTERP_DELAY` behind. */
const APART = 3;
/** A slide and a wheel lock that are seen and heard. */
const SLIP_SHOWS = 0.25;

const carOf = (machine: Machine, index: number): DeformableCar => machine["world"].live()[index]!;

/** A room in the city with a guest at the wheel of his own car. */
async function seated(): Promise<{ room: LateRoom; host: Machine; guest: Machine }> {
  const room = new LateRoom();
  room.hub.now = () => room.now;
  const host = room.add("Ann", 0x1234);
  host.host("R");
  room.step(NET_HZ);
  const guest = room.add("Zed", 5);
  guest.net.join("R", "bc");
  room.step(2 * NET_HZ);
  await room.comesThrough(() => true);
  room.step(2 * NET_HZ);
  const own = guest.net.ownCar;
  // The bare game answers car 0; the engine answers the car its seat table gives him.
  guest.net["game"].drivenCar = () => own;
  guest["world"].race.seatLobby(own);
  guest["world"].seat.focus(own);
  room.step(5);
  return { room, host, guest };
}

describe("given a guest who drives in his host's city", () => {
  let room: LateRoom;
  let host: Machine;
  let guest: Machine;
  let own: number;
  /** Frames in which the guest's car was so, on the host's machine and on his. */
  const seen = { host: { brake: 0, boost: 0, slide: 0, lock: 0, flown: 0 }, guest: { brake: 0, boost: 0, slide: 0, lock: 0, flown: 0 } };

  function note(into: typeof seen.host, { braking, drive, airborne }: DeformableCar): void {
    if (braking) into.brake++;
    if (drive.boostK > 0) into.boost++;
    if (drive.slide > SLIP_SHOWS) into.slide++;
    if (drive.lock > SLIP_SHOWS) into.lock++;
    if (airborne) into.flown++;
  }

  /** The guest holds `keys` for `frames` net frames. */
  function press(keys: readonly string[], frames: number): void {
    const { seat } = guest["world"];
    for (let frame = 0; frame < frames; frame++) {
      seat.sample(new Set(keys), null);
      room.step(1);
      seat.step(FRAME_MS / 1000);
      note(seen.host, carOf(host, own));
      note(seen.guest, carOf(guest, own));
    }
  }

  beforeAll(async () => {
    (OFF_MENU as unknown[]).push(course);
    ({ room, host, guest } = await seated());
    own = guest.net.ownCar;
    press(["KeyW"], 40);
    press(["KeyS"], 20);
    press(["KeyW"], 30);
    press(["KeyW", "KeyD", "Space"], 20);
    press([], 60);
    press(["KeyW", "ShiftLeft"], 150);
  });

  afterAll(() => {
    room.close();
    setGround(null);
    (OFF_MENU as unknown[]).splice((OFF_MENU as unknown[]).indexOf(course), 1);
  });

  // mutation: sed -i 's/(drive.brake > 0 ? BRAKES : 0)/0/' src/game/net/drive-wire.ts
  it("when he brakes, then his brake lamps are lit on his own machine as many frames as on the host's", () => {
    expect(seen.host.brake, "control: frames on the host's").toBeGreaterThan(20);
    expect(Math.abs(seen.guest.brake - seen.host.brake), `on his ${seen.guest.brake}, on the host's ${seen.host.brake}`).toBeLessThanOrEqual(APART);
  });

  // mutation: sed -i '/^    if (driven !== null) showDrive(driven, i, car);/d' src/game/net/net-view.ts
  it("when he slides, locks his wheels and boosts, then his machine has it for as many frames as the host's", () => {
    for (const what of ["slide", "lock", "boost"] as const) {
      expect(seen.host[what], `control: ${what} on the host's`).toBeGreaterThan(5);
      expect(Math.abs(seen.guest[what] - seen.host[what]), `${what}: on his ${seen.guest[what]}, on the host's ${seen.host[what]}`).toBeLessThanOrEqual(APART);
    }
    expect(seen.guest.flown, "frames in the air on his machine, against the host's").toBe(seen.host.flown);
  });

  // mutation: sed -i 's/(drive.boostK > 0 ? BOOSTS : 0)/0/' src/game/net/drive-wire.ts
  it("when he has boosted for most of a second, then his own bottle has gone down by it", () => {
    expect(guest["world"].seat.boost, "what is left in it").toBeLessThan(0.6);
  });
});

for (const { what, keys } of [{ what: "boosts", keys: ["KeyW", "ShiftLeft"] }, { what: "slides", keys: ["KeyW", "KeyD", "Space"] }, { what: "brakes", keys: ["KeyS"] }] as const) {
  describe(`given a guest who ${what} in his host's city as the link goes dead`, () => {
    let room: LateRoom;
    let guest: Machine;
    let car: DeformableCar;

    function press(held: readonly string[], frames: number): void {
      const { seat } = guest["world"];
      for (let frame = 0; frame < frames; frame++) {
        seat.sample(new Set(held), null);
        room.step(1);
        seat.step(FRAME_MS / 1000);
      }
    }

    beforeEach(async () => {
      (OFF_MENU as unknown[]).push(course);
      ({ room, guest } = await seated());
      car = carOf(guest, guest.net.ownCar);
      press(["KeyW"], 60);
      press(keys, 14);
      const [a, b] = [...room.hub.ends.keys()] as [string, string];
      room.hub.setCut(a, b, true);
    });

    afterEach(() => {
      room.close();
      setGround(null);
      (OFF_MENU as unknown[]).splice((OFF_MENU as unknown[]).indexOf(course), 1);
    });

    // mutation: sed -i 's/      if (isStale) showRest(car);//' src/game/net/net-view.ts
    it("when nothing has come for 0.4 s, then his car is driven as it last was; from 0.8 s on it stands, its pedals and tires are at rest, and his bottle drains no further", () => {
      press([], 12);
      const { drive } = car;
      expect(drive.boostK + drive.slide + drive.brake, "control: 0.4 s").toBeGreaterThan(0.5);
      press([], 12);
      const { boost } = guest["world"].seat;
      press([], 60);
      expect([drive.brake, drive.boostK, drive.throttle, drive.slide, drive.lock, drive.spin, drive.spinSpeed, drive.drift, drive.ebrakeK]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
      expect(Math.hypot(car.velocity.x, car.velocity.z), "level speed (m/s)").toBe(0);
      expect(guest["world"].seat.boost, "his bottle").toBeGreaterThanOrEqual(boost);
    });
  });
}

describe("given a car somebody drives, told in four bytes", () => {
  // mutation: sed -i 's/packShare(drive.spin) | (packShare(drive.ebrakeK) << 4)/packShare(drive.ebrakeK) | (packShare(drive.spin) << 4)/' src/game/net/drive-wire.ts
  it("when they are read, then the other car is driven the same way, to a fifteenth of a slip and a hundredth of a pedal, and one told after it is not mixed up with it", () => {
    const blank = () => ({ drive: { throttle: 0, steer: 0, brake: 0, ebrake: false, boost: false, neutral: false, feathers: false, spin: 0, spinSpeed: 0, lock: 0, slide: 0, drift: 0, hold: 0, ebrakeK: 0, boostK: 0 }, airborne: false, wheelsDown: 15 });
    const told = blank();
    Object.assign(told.drive, { throttle: -0.7, brake: 0.3, boostK: 1, drift: 0.4, slide: 0.8, lock: 0.2, spin: 0.6, ebrakeK: 1 });
    told.wheelsDown = 0b0110;
    const flying = { ...blank(), airborne: true, wheelsDown: 0 };
    const w = new Writer();
    writeDrive(w, told);
    writeDrive(w, flying);
    expect(w.off, "bytes for the two").toBe(2 * DRIVE_BYTES);
    const kept = new Uint8Array(2 * DRIVE_BYTES);
    const r = new Reader().reset(w.done());
    readDrive(r, kept, 0);
    readDrive(r, kept, 1);
    const [first, second] = [blank(), blank()];
    showDrive(kept, 0, first);
    showDrive(kept, 1, second);
    expect(first.drive.throttle).toBeCloseTo(-0.7, 2);
    for (const share of ["slide", "lock", "spin", "ebrakeK"] as const) expect(Math.abs(first.drive[share] - told.drive[share]), share).toBeLessThanOrEqual(1 / 30 + 1e-9);
    expect([first.drive.brake, first.drive.boostK, first.drive.drift, first.wheelsDown, first.airborne]).toEqual([1, 1, 1, 0b0110, false]);
    expect([second.drive.brake, second.drive.boostK, second.drive.slide, second.wheelsDown, second.airborne]).toEqual([0, 0, 0, 0, true]);
  });
});
