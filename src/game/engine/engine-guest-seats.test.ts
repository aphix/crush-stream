import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { writeRace } from "../net/codec.ts";
import { ACT } from "../net/act-codec.ts";
import { packSeats, SEATS_NOTICE } from "../net/seats-codec.ts";
import { SeatTable } from "../scenes/seat-table.ts";
import { RESET_HOLD } from "../hud/reset-hold.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-course.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

const LINK = "#scene=openworld&seed=beef";
const SETTLE_S = 3;
/** This machine is the guest in car 1 of a room; the host's id as the guest knows it. */
const GUEST_CAR = 1;
const TAKEN_CAR = 2;
const HOST_ID = "host";
/** The climb out of a car (0.8 s) and a moment. */
const CLIMB_S = 1.2;
/** A course of the lobby that is not the open world. */
const OTHER_COURSE = "havana";
const REFUSAL_TEXT = "Walk up to a car's door";
/** Another guest of the room. */
const OTHER = 3;

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;

/** The seat table the host sends: `actor` in car `car`'s seat `seat`, or nobody. */
function tableWith(entries: readonly (readonly [actor: number, car: number, seat: number])[]): SeatTable {
  const table = new SeatTable();
  for (const [actor, car, seat] of entries) table.sit(actor, car, seat);
  return table;
}

/** The host's message reaches this guest. */
function hear(data: Uint8Array): void {
  rig.engine["net"]["clientReceive"](HOST_ID, data);
}

/** R tapped, with no sim step in between (a tap acts on its release). */
function tapReset(): void {
  rig.press("KeyR");
  rig.engine["pollInput"](FRAME);
  rig.engine["pollInput"](FRAME);
}

/** R tapped, then R held to its end. */
function tapAndHoldReset(): void {
  tapReset();
  rig.engine["keys"].add("KeyR");
  rig.engine["pollInput"](RESET_HOLD);
  rig.engine["keys"].delete("KeyR");
  rig.engine["pollInput"](FRAME);
}

/** The host's race keyframe of its open-world lobby. */
function raceKeyframe(): Uint8Array {
  return writeRace({ lobby: null, trackId: OPENWORLD_ID, look: 0, gate: null, next: null, snap: null });
}

beforeAll(async () => {
  rig = await OnFootRig.boot(LINK);
  rig.run(SETTLE_S);
  const net = rig.engine["net"];
  Object.defineProperty(net, "role", { value: "client", configurable: true, writable: true });
  net["hostId"] = HOST_ID;
  net["car"] = GUEST_CAR;
});
beforeEach(() => {
  rig.engine["onFoot"].reset();
  rig.engine["ragdolls"].reset();
  rig.engine["desk"].table.clear();
  const race = rig.engine["race"];
  race.adoptCar(0);
  race.adoptCar(GUEST_CAR);
  rig.engine["adoptedCar"] = null;
  rig.sit(GUEST_CAR);
  rig.engine["desk"].table.clear();
  rig.run(0.2);
});
afterAll(() => rig.dispose());

describe("given the real engine as a guest in a room of the open world, in car 1", () => {
  it("when the host's seat table gives him the wheel of car 2 and its next race keyframe arrives, then he is still in drive mode on car 2, which is the car he drives", () => {
    hear(packSeats(tableWith([[GUEST_CAR, GUEST_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.2);
    hear(packSeats(tableWith([[GUEST_CAR, TAKEN_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.3);
    expect(rig.engine["seat"].carIndex, "the camera follows it").toBe(TAKEN_CAR);
    hear(raceKeyframe());
    rig.run(0.3);
    expect(rig.engine["seat"].carIndex, "after the keyframe the camera is still on it").toBe(TAKEN_CAR);
    expect(rig.engine["seat"].mode, "his keys drive it").toBe("drive");
    expect(rig.engine["drivenCar"](), "it is the car he drives").toBe(TAKEN_CAR);
  });

  it("when he asks to get in a car and the host refuses, then he is on foot and the refusal text shows", () => {
    hear(packSeats(tableWith([[GUEST_CAR, GUEST_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.2);
    rig.press("Enter");
    hear(packSeats(tableWith([]), SEATS_NOTICE.none));
    rig.run(CLIMB_S);
    expect(rig.phase(), "the host let him out").toBe("onFoot");
    rig.walkToDoor(rig.cars()[GUEST_CAR]!);
    rig.press("Enter");
    rig.run(0.2);
    expect(rig.engine["desk"].table.carOf(GUEST_CAR), "nothing changes here until the host answers").toBe(-1);
    hear(packSeats(tableWith([]), SEATS_NOTICE.noCar));
    rig.run(0.3);
    expect(rig.phase(), "he is still on foot").toBe("onFoot");
    expect(rig.engine["onFoot"].hud()?.refusal, "the refusal text shows").toBe(REFUSAL_TEXT);
  });

  it("when another player drives the car he left and he presses R, then he stays on foot where he stands and asks the host for nothing; once that wheel is free, R asks once and he is at it", () => {
    hear(packSeats(tableWith([[GUEST_CAR, GUEST_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.2);
    rig.press("Enter");
    hear(packSeats(tableWith([]), SEATS_NOTICE.none));
    rig.run(CLIMB_S);
    expect(rig.phase(), "control: he is out").toBe("onFoot");
    const net = rig.engine["net"];
    const tapped = vi.spyOn(net, "requestRespawn");
    const held = vi.spyOn(net, "requestHoldReset");
    try {
      hear(packSeats(tableWith([[OTHER, GUEST_CAR, 0]]), SEATS_NOTICE.none));
      const stood = rig.torso();
      tapAndHoldReset();
      expect(rig.phase(), "he is on foot").toBe("onFoot");
      expect(rig.walker().state, "on his feet").toBe("stand");
      expect(rig.torso().distanceTo(stood), "how far he moved (m)").toBe(0);
      expect(rig.engine["seat"].mode, "his seat has no wheel").toBe("follow");
      expect(rig.engine["desk"].table.driverOf(GUEST_CAR), "who drives the car").toBe(OTHER);
      expect(tapped.mock.calls.length + held.mock.calls.length, "resets asked of the host").toBe(0);
      hear(packSeats(tableWith([]), SEATS_NOTICE.none));
      tapReset();
      expect(tapped, "asked once the wheel is free").toHaveBeenCalledTimes(1);
      hear(packSeats(tableWith([[GUEST_CAR, GUEST_CAR, 0]]), SEATS_NOTICE.none));
      rig.run(0.3);
      expect(rig.phase(), "he is in a car").toBe("inCar");
      expect(rig.engine["ragdolls"].walker.active, "nobody of his is on the street").toBe(false);
      expect(rig.engine["seat"].carIndex, "his car").toBe(GUEST_CAR);
      expect(rig.engine["seat"].mode, "he drives it").toBe("drive");
    } finally {
      tapped.mockRestore();
      held.mockRestore();
    }
  });
});

describe("given the real engine as a guest who rode in another player's car and got out of it", () => {
  /** He sat beside actor 3 in car 2, asked to get out, and the host let him: he stands on foot. */
  function gotOutOfTheRide(): void {
    hear(packSeats(tableWith([[GUEST_CAR, TAKEN_CAR, 1], [OTHER, TAKEN_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.3);
    rig.press("Enter");
    hear(packSeats(tableWith([[OTHER, TAKEN_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(CLIMB_S);
    expect(rig.phase(), "control: he is out").toBe("onFoot");
    expect(rig.engine["seat"].carIndex, "control: his view is on the car he rode in").toBe(TAKEN_CAR);
  }

  it("when he presses R, then he asks the host once and is in drive mode on his own car, and stays so once the host has seated him; the other player keeps his", () => {
    gotOutOfTheRide();
    const asked = vi.spyOn(rig.engine["net"], "requestRespawn");
    try {
      tapReset();
      expect(asked, "resets asked of the host").toHaveBeenCalledTimes(1);
    } finally {
      asked.mockRestore();
    }
    for (const when of ["at once", "once the host has seated him"]) {
      expect(rig.phase(), `${when}: he is in a car`).toBe("inCar");
      expect(rig.engine["ragdolls"].walker.active, `${when}: his walker is out`).toBe(false);
      expect(rig.engine["seat"].carIndex, `${when}: the car his view is on`).toBe(GUEST_CAR);
      expect(rig.engine["seat"].mode, `${when}: he drives it`).toBe("drive");
      expect(rig.engine["drivenCar"](), `${when}: the car his pedals drive`).toBe(GUEST_CAR);
      expect(rig.engine["desk"].table.driverOf(TAKEN_CAR), `${when}: who drives the car he rode in`).toBe(OTHER);
      hear(packSeats(tableWith([[OTHER, TAKEN_CAR, 0], [GUEST_CAR, GUEST_CAR, 0]]), SEATS_NOTICE.none));
      rig.run(0.3);
    }
  });

  it("when another player has the wheel of his own car and the car he rode in has none at its wheel, then R leaves him on foot and asks nothing", () => {
    gotOutOfTheRide();
    hear(packSeats(tableWith([[OTHER, GUEST_CAR, 0]]), SEATS_NOTICE.none));
    const asked = vi.spyOn(rig.engine["net"], "requestRespawn");
    try {
      tapReset();
      expect(asked, "resets asked of the host").toHaveBeenCalledTimes(0);
    } finally {
      asked.mockRestore();
    }
    expect(rig.phase(), "he is on foot").toBe("onFoot");
    expect(rig.walker().state, "on his feet").toBe("stand");
    expect(rig.engine["seat"].mode, "his seat has no wheel").toBe("follow");
  });
});

describe("given the clock the seats and the acts of the real engine time their asks by", () => {
  /** The frames the throttle is held for, and the frames in the second between two asks for the wheel (a sum of frame times may need one frame more to reach it). */
  const HELD_FRAMES = 150;
  const GAP_FRAMES = 60;

  it("when a guest passenger holds the throttle for two and a half seconds of frames with nobody at the wheel, then he asks the host for it three times, a second of frames apart", () => {
    hear(packSeats(tableWith([[GUEST_CAR, TAKEN_CAR, 1]]), SEATS_NOTICE.none));
    rig.run(1.2);
    const sent = vi.spyOn(rig.engine["net"], "sendAct").mockImplementation(() => {});
    const askedAt: number[] = [];
    rig.engine["keys"].add("KeyW");
    try {
      for (let frame = 0; frame < HELD_FRAMES; frame++) {
        const before = sent.mock.calls.length;
        rig.run(FRAME);
        if (sent.mock.calls.length > before) askedAt.push(frame);
      }
      expect(sent.mock.calls.every(([kind, car]) => kind === ACT.getIn && car === TAKEN_CAR), "each asks for the wheel of the car he is in").toBe(true);
    } finally {
      rig.engine["keys"].delete("KeyW");
      sent.mockRestore();
    }
    expect(askedAt.length, `asks, at frames ${askedAt.join(", ")}`).toBe(3);
    for (let ask = 1; ask < askedAt.length; ask++) {
      const gap = askedAt[ask]! - askedAt[ask - 1]!;
      expect(gap === GAP_FRAMES || gap === GAP_FRAMES + 1, `frames between ask ${ask} and the next: ${gap}`).toBe(true);
    }
  });

  it("when frames run, then both clocks move on by the frames' own time, a half-second frame counts 0.1 s, and a paused game's frames count too", () => {
    const seats = rig.engine["desk"]["ports"].now;
    const acts = rig.engine["acts"]["ports"].now;
    const passed = (run: () => void): [number, number] => {
      const from = [seats(), acts()] as const;
      run();
      return [seats() - from[0], acts() - from[1]];
    };
    const expectPassed = (what: string, run: () => void, seconds: number): void => {
      const [ofSeats, ofActs] = passed(run);
      expect(ofSeats, `${what}: the seats' clock (s)`).toBeCloseTo(seconds, 6);
      expect(ofActs, `${what}: the acts' clock (s)`).toBeCloseTo(seconds, 6);
    };
    expectPassed("two seconds of frames", () => rig.run(2), 2);
    expectPassed("one frame of half a second", () => rig.engine.advance(0.5, { frameDt: 0.5 }), 0.1);
    expectPassed("no frame", () => {}, 0);
    rig.engine["playing"] = false;
    try {
      expectPassed("a second of paused frames", () => rig.run(1), 1);
    } finally {
      rig.engine["playing"] = true;
    }
  });
});

describe("given the real engine as a guest passenger whose walker cannot be started", () => {
  it("when the host lets him out, then he asks it for his seat, and after its answer he is at a wheel", () => {
    hear(packSeats(tableWith([[GUEST_CAR, TAKEN_CAR, 1], [3, TAKEN_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.3);
    expect(rig.engine["seat"].carIndex, "control: he rides in car 2").toBe(TAKEN_CAR);
    const asked = vi.spyOn(rig.engine["net"], "requestRespawn");
    const ragdolls = rig.engine["ragdolls"];
    const start = ragdolls.startWalker;
    ragdolls.startWalker = () => -1;
    try {
      rig.press("Enter");
      hear(packSeats(tableWith([[3, TAKEN_CAR, 0]]), SEATS_NOTICE.none));
      rig.run(0.5);
    } finally {
      ragdolls.startWalker = start;
    }
    expect(asked, "he asked the host for a seat").toHaveBeenCalledTimes(1);
    asked.mockRestore();
    hear(packSeats(tableWith([[3, TAKEN_CAR, 0], [GUEST_CAR, GUEST_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.3);
    expect(rig.engine["desk"].table.driverOf(GUEST_CAR), "the host seated him").toBe(GUEST_CAR);
    expect(rig.engine["seat"].carIndex, "the view is on his car").toBe(GUEST_CAR);
    expect(rig.engine["seat"].mode, "he drives").toBe("drive");
  });
});

describe("given the real engine as a guest in a room whose host changes the course", () => {
  it("when the host's race state then names another course, then he is in drive mode on his own car, not the taken car's number on the new course", () => {
    hear(packSeats(tableWith([[GUEST_CAR, TAKEN_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.3);
    expect(rig.engine["seat"].carIndex, "control: he is on the taken car").toBe(TAKEN_CAR);
    hear(writeRace({ lobby: null, trackId: OTHER_COURSE, look: 0, gate: null, next: null, snap: null }));
    rig.run(0.3);
    expect(rig.engine["seat"].carIndex, "his own car").toBe(GUEST_CAR);
    expect(rig.engine["seat"].mode, "he drives").toBe("drive");
    expect(rig.engine["drivenCar"](), "the car he drives").toBe(GUEST_CAR);
  });
});

describe("given the real engine as a guest, asked where every player stands as the law asks each crowd step", () => {
  /** Crowd steps asked, and the bound (bytes): the sampling profiler's own cost is 4-5 KB of a read. */
  const STEPS = 600;
  const BOUND_BYTES = 8192;

  it("when all 8 players' places are asked for 600 steps, then all of it allocates under 8 KB: which car is his own is a field read, not a status built each time", () => {
    const place = { x: 0, y: 0, z: 0, heading: 0, velocityX: 0, velocityZ: 0 };
    expect(rig.engine["ownCar"](), "control: this machine is the guest in car 1").toBe(GUEST_CAR);
    const ask = (): void => {
      for (let step = 0; step < STEPS; step++) for (let actor = 0; actor < 8; actor++) rig.engine["actorPlace"](actor, place);
    };
    const bytes = untilQuiet(() => allocatedBytes(ask), BOUND_BYTES);
    expect(bytes, "bytes allocated by 600 steps of asking").toBeLessThanOrEqual(BOUND_BYTES);
  });
});
