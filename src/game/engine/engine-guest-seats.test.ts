import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { writeRace } from "../net/codec.ts";
import { ACT } from "../net/act-codec.ts";
import { exitDoorArg, packSeats, SEATS_NOTICE } from "../net/seats-codec.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { blankEjection } from "../vehicle/ejection.ts";
import { RESET_HOLD } from "../hud/reset-hold.ts";
import { SeatTable } from "../scenes/seat-table.ts";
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

/** The host's answer to his act numbered `act` (the last he sent) reaches him: `notice`, and who sits where by then. */
function answer(entries: Parameters<typeof tableWith>[0], notice: number = SEATS_NOTICE.granted, act = rig.engine["net"].lastAct): void {
  hear(packSeats(tableWith(entries), notice, act));
}

/** He drove car `car`, asked to get out and the host let him: he stands on foot by it. */
function outOnFoot(car: number): void {
  hear(packSeats(tableWith([[GUEST_CAR, car, 0]]), SEATS_NOTICE.none));
  rig.run(0.2);
  rig.press("Enter");
  answer([]);
  rig.run(CLIMB_S);
  expect(rig.phase(), "control: he is out").toBe("onFoot");
  expect(rig.engine["drivenCar"](), "control: the car he last drove").toBe(car);
}

/** R held on foot; how many resets that asked of the host. */
function resetsAsked(): number {
  const asked = vi.spyOn(rig.engine["net"], "requestRespawn");
  try {
    rig.holdReset();
    return asked.mock.calls.length;
  } finally {
    asked.mockRestore();
  }
}

/** He is at the wheel of car `car`: his view, his pedals, and no walker of his on the street. */
function expectDrives(car: number, when: string): void {
  expect(rig.phase(), `${when}: he is in a car`).toBe("inCar");
  expect(rig.engine["ragdolls"].walker.active, `${when}: his walker is out`).toBe(false);
  expect(rig.engine["seat"].carIndex, `${when}: the car his view is on`).toBe(car);
  expect(rig.engine["seat"].mode, `${when}: he drives it`).toBe("drive");
  expect(rig.engine["drivenCar"](), `${when}: the car his pedals drive`).toBe(car);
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
  rig.engine.pace.reset();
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
    answer([]);
    rig.run(CLIMB_S);
    expect(rig.phase(), "the host let him out").toBe("onFoot");
    rig.walkToDoor(rig.cars()[GUEST_CAR]!);
    rig.press("Enter");
    rig.run(0.2);
    expect(rig.engine["desk"].table.carOf(GUEST_CAR), "nothing changes here until the host answers").toBe(-1);
    answer([], SEATS_NOTICE.noCar);
    rig.run(0.3);
    expect(rig.phase(), "he is still on foot").toBe("onFoot");
    expect(rig.engine["onFoot"].hud()?.refusal, "the refusal text shows").toBe(REFUSAL_TEXT);
  });

  it("when another player drives the car he left and he holds R twice, then he asks the host each time and keeps his feet, and is at the wheel of the car the host gives him as soon as its table says so; the other player keeps his", () => {
    outOnFoot(GUEST_CAR);
    const net = rig.engine["net"];
    const fresh = vi.spyOn(net, "requestRespawn");
    const damageKept = vi.spyOn(net, "requestHoldReset");
    try {
      hear(packSeats(tableWith([[OTHER, GUEST_CAR, 0]]), SEATS_NOTICE.none));
      const stood = rig.torso();
      rig.holdReset();
      // As long as the wheel's hold that keeps the damage.
      rig.holdReset(RESET_HOLD);
      expect(rig.phase(), "he is on foot").toBe("onFoot");
      expect(rig.walker().state, "on his feet").toBe("stand");
      expect(rig.torso().distanceTo(stood), "how far he moved (m)").toBe(0);
      expect(rig.engine["seat"].mode, "his seat has no wheel").toBe("follow");
      expect(rig.engine["desk"].table.driverOf(GUEST_CAR), "who drives the car").toBe(OTHER);
      expect(fresh, "resets asked of the host: one a hold").toHaveBeenCalledTimes(2);
      expect(damageKept, "resets asked with the damage kept").toHaveBeenCalledTimes(0);
      hear(packSeats(tableWith([[OTHER, GUEST_CAR, 0], [GUEST_CAR, TAKEN_CAR, 0]]), SEATS_NOTICE.none));
      rig.run(3 * FRAME);
      expectDrives(TAKEN_CAR, "the host gave him a car");
      rig.run(0.3);
      expectDrives(TAKEN_CAR, "a moment on");
      expect(rig.engine["desk"].table.driverOf(GUEST_CAR), "who drives the car he left").toBe(OTHER);
      expect(fresh, "resets asked of the host by then").toHaveBeenCalledTimes(2);
    } finally {
      fresh.mockRestore();
      damageKept.mockRestore();
    }
  });

  it("when he is on foot, has asked for no car and an old table still has him at a wheel, then he keeps his feet", () => {
    outOnFoot(GUEST_CAR);
    hear(packSeats(tableWith([[GUEST_CAR, GUEST_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.3);
    expect(rig.phase(), "he is on foot").toBe("onFoot");
    expect(rig.engine["ragdolls"].walker.active, "his walker is out").toBe(true);
    expect(rig.walker().state, "on his feet").toBe("stand");
  });
});

describe("given the real engine as a guest and the HUD's Reset button", () => {
  /** The button pressed; how many resets that asked of the host. */
  function buttonAsks(): number {
    const asked = vi.spyOn(rig.engine["net"], "requestRespawn");
    try {
      rig.engine.playerReset();
      for (let poll = 0; poll < 3; poll++) rig.engine["pollInput"](FRAME);
      return asked.mock.calls.length;
    } finally {
      asked.mockRestore();
    }
  }

  it("when he presses it on foot and then again at the wheel, then each asks the host once for what R does, and he drives his car", () => {
    outOnFoot(GUEST_CAR);
    expect(buttonAsks(), "on foot: resets asked").toBe(1);
    expectDrives(GUEST_CAR, "after the first");
    hear(packSeats(tableWith([[GUEST_CAR, GUEST_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.3);
    expect(buttonAsks(), "at the wheel: resets asked").toBe(1);
    expectDrives(GUEST_CAR, "after the second");
  });

  it("when he presses it in custody, then nothing is asked and he stays in custody, as with R", () => {
    outOnFoot(GUEST_CAR);
    rig.engine["onFoot"].arrest();
    expect(buttonAsks(), "resets asked").toBe(0);
    expect(rig.phase(), "he is in custody").toBe("arrested");
    expect(rig.engine["ragdolls"].walker.active, "his walker is out").toBe(true);
  });
});

describe("given the real engine as a guest who rode in another player's car and got out of it", () => {
  /** He sat beside actor 3 in car 2, asked to get out, and the host let him: he stands on foot. */
  function gotOutOfTheRide(): void {
    hear(packSeats(tableWith([[GUEST_CAR, TAKEN_CAR, 1], [OTHER, TAKEN_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.3);
    rig.press("Enter");
    answer([[OTHER, TAKEN_CAR, 0]]);
    rig.run(CLIMB_S);
    expect(rig.phase(), "control: he is out").toBe("onFoot");
    expect(rig.engine["seat"].carIndex, "control: his view is on the car he rode in").toBe(TAKEN_CAR);
  }

  it("when he holds R, then he asks the host once and is in drive mode on his own car, and stays so once the host has seated him; the other player keeps his", () => {
    gotOutOfTheRide();
    expect(resetsAsked(), "resets asked of the host").toBe(1);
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

  it("when another player has the wheel of his own car and the car he rode in has none at its wheel, then R asks the host for a car once and he keeps his feet until it answers", () => {
    gotOutOfTheRide();
    hear(packSeats(tableWith([[OTHER, GUEST_CAR, 0]]), SEATS_NOTICE.none));
    expect(resetsAsked(), "resets asked of the host").toBe(1);
    expect(rig.phase(), "he is on foot").toBe("onFoot");
    expect(rig.walker().state, "on his feet").toBe("stand");
    expect(rig.engine["seat"].mode, "his seat has no wheel").toBe("follow");
  });
});

describe("given the real engine as a guest on foot, and what the host's seat table says of the cars he may be put in", () => {
  it("when the table still has him at his own wheel, then R asks the host once and he drives his own car", () => {
    outOnFoot(GUEST_CAR);
    hear(packSeats(tableWith([[GUEST_CAR, GUEST_CAR, 0]]), SEATS_NOTICE.none));
    expect(resetsAsked(), "resets asked of the host").toBe(1);
    expectDrives(GUEST_CAR, "at once");
    rig.run(0.3);
    expectDrives(GUEST_CAR, "a moment on");
  });

  it("when the table still has him in a passenger's seat, where the host refuses a reset, then R asks nothing and he keeps his feet", () => {
    outOnFoot(GUEST_CAR);
    hear(packSeats(tableWith([[OTHER, TAKEN_CAR, 0], [GUEST_CAR, TAKEN_CAR, 1]]), SEATS_NOTICE.none));
    expect(resetsAsked(), "resets asked of the host").toBe(0);
    expect(rig.phase(), "he is on foot").toBe("onFoot");
    expect(rig.walker().state, "on his feet").toBe("stand");
  });

  it("when another player drives the car he last drove and his own is free, then R puts him at the wheel of his own at once, not in the other player's car", () => {
    outOnFoot(TAKEN_CAR);
    hear(packSeats(tableWith([[OTHER, TAKEN_CAR, 0]]), SEATS_NOTICE.none));
    expect(resetsAsked(), "resets asked of the host").toBe(1);
    expectDrives(GUEST_CAR, "at once");
    hear(packSeats(tableWith([[OTHER, TAKEN_CAR, 0], [GUEST_CAR, GUEST_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.3);
    expectDrives(GUEST_CAR, "once the host has seated him");
    expect(rig.engine["desk"].table.driverOf(TAKEN_CAR), "who drives the other car").toBe(OTHER);
  });

  it("when he last drove a car that was not his own, then rode beside another player at the wheel of his own and got out, then R puts him back in the car he last drove", () => {
    hear(packSeats(tableWith([[GUEST_CAR, TAKEN_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.2);
    hear(packSeats(tableWith([[OTHER, GUEST_CAR, 0], [GUEST_CAR, GUEST_CAR, 1]]), SEATS_NOTICE.none));
    rig.run(0.3);
    expect(rig.engine["seat"].carIndex, "control: he rides in his own car").toBe(GUEST_CAR);
    rig.press("Enter");
    answer([[OTHER, GUEST_CAR, 0]]);
    rig.run(CLIMB_S);
    expect(rig.phase(), "control: he is out").toBe("onFoot");
    expect(resetsAsked(), "resets asked of the host").toBe(1);
    expectDrives(TAKEN_CAR, "at once");
    hear(packSeats(tableWith([[OTHER, GUEST_CAR, 0], [GUEST_CAR, TAKEN_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.3);
    expectDrives(TAKEN_CAR, "once the host has seated him");
  });
});

describe("given the real engine as a guest on foot who has asked for the seat beside another player in his own car", () => {
  const BESIDE = [[OTHER, GUEST_CAR, 0], [GUEST_CAR, GUEST_CAR, 1]] as const;

  /** Runs `act` once his ask is on its way to the host; the get-outs and get-ins he has sent the host are counted by what it is handed. */
  function askedForTheSeat(act: (getOuts: () => number, getIns: () => number) => void): void {
    outOnFoot(GUEST_CAR);
    hear(packSeats(tableWith([[OTHER, GUEST_CAR, 0]]), SEATS_NOTICE.none));
    rig.walkToDoor(rig.cars()[GUEST_CAR]!);
    const sent = vi.spyOn(rig.engine["net"], "sendAct");
    const count = (wanted: number): number => sent.mock.calls.filter(([kind]) => kind === wanted).length;
    try {
      rig.press("Enter");
      expect(count(ACT.getIn), "control: he asked to get in").toBe(1);
      act(() => count(ACT.getOut), () => count(ACT.getIn));
    } finally {
      sent.mockRestore();
    }
  }

  /** The host has freed the seat: he is in custody on the street, sits nowhere and asks for nothing more. */
  function expectSeatGivenUp(getOuts: () => number): void {
    expect(getOuts(), "get-outs sent").toBe(1);
    hear(packSeats(tableWith([[OTHER, GUEST_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.5);
    expect(getOuts(), "half a second on: get-outs sent").toBe(1);
    expect(rig.phase(), "he is in custody").toBe("arrested");
    expect(rig.engine["ragdolls"].walker.active, "his walker is out").toBe(true);
    expect(rig.engine["desk"].table.carOf(GUEST_CAR), "the car he sits in").toBe(-1);
  }

  it("when he is arrested half way into the seat, then he tells the host once that he gives it up, and is in custody on foot", () => {
    askedForTheSeat((getOuts) => {
      answer(BESIDE);
      rig.run(3 * FRAME);
      expect(rig.phase(), "control: he is climbing in").toBe("entering");
      rig.engine["onFoot"].arrest();
      expectSeatGivenUp(getOuts);
    });
  });

  it("when he is arrested before the host has answered and the answer then seats him, then he stays in custody and tells the host once that he gives the seat up", () => {
    askedForTheSeat((getOuts) => {
      rig.engine["onFoot"].arrest();
      rig.run(3 * FRAME);
      expect(getOuts(), "no answer yet: get-outs sent").toBe(0);
      answer(BESIDE);
      rig.run(3 * FRAME);
      expectSeatGivenUp(getOuts);
    });
  });

  /** The host answers nothing for longer than he waits (3 s), `waited` s of it gone already: he has given up and stands on foot. */
  function noAnswer(waited = 0): void {
    rig.run(3.2 - waited);
    expect(rig.phase(), "he is on foot").toBe("onFoot");
    expect(rig.walker().state, "on his feet").toBe("stand");
  }

  /** The host's answer to his latest ask is the seat: he climbs in and rides. */
  function expectSeated(): void {
    answer(BESIDE);
    rig.run(1);
    expect(rig.phase(), "he is in the car").toBe("inCar");
    expect(rig.engine["desk"].table.seatOf(GUEST_CAR), "his seat").toBe(1);
    expect(rig.engine["seat"].mode, "a passenger's view").toBe("follow");
  }

  it("when the host has not answered after three seconds, then he takes the ask back with one get-out naming no door, and asking again seats him with no other get-out sent", () => {
    askedForTheSeat((getOuts, getIns) => {
      rig.run(2.5);
      expect(getOuts(), "still waiting: get-outs sent").toBe(0);
      noAnswer(2.5);
      expect(getOuts(), "get-outs sent").toBe(1);
      const sent = vi.mocked(rig.engine["net"].sendAct).mock.calls.at(-1)!;
      expect(sent[0], "the act: a get-out").toBe(ACT.getOut);
      expect(sent[1], "naming no door").toBe(0);
      expect(rig.engine["onFoot"].hud()?.refusal, "the refusal text shows").toBe(REFUSAL_TEXT);
      rig.run(1.5);
      expect(rig.engine["onFoot"].hud()?.refusal, "a second and a half on, it still shows").toBe(REFUSAL_TEXT);
      rig.press("Enter");
      expect(getIns(), "get-ins sent").toBe(2);
      expectSeated();
      expect(getOuts(), "seated: get-outs sent").toBe(1);
    });
  });

  it("when the refusal of an ask he gave up on arrives before he asks again, then it is not taken for the answer to the new ask", () => {
    askedForTheSeat((getOuts, getIns) => {
      const first = rig.engine["net"].lastAct;
      noAnswer();
      answer([[OTHER, GUEST_CAR, 0]], SEATS_NOTICE.noCar, first);
      rig.run(3 * FRAME);
      rig.press("Enter");
      expect(getIns(), "get-ins sent").toBe(2);
      rig.run(3 * FRAME);
      expect(getOuts(), "the new ask stands: get-outs sent").toBe(1);
      expectSeated();
    });
  });

  it("when the refusal of an ask he gave up on arrives after he asked again, then the new ask stands, and the host's seat for it is his", () => {
    askedForTheSeat((getOuts, getIns) => {
      const first = rig.engine["net"].lastAct;
      noAnswer();
      rig.press("Enter");
      expect(getIns(), "get-ins sent").toBe(2);
      rig.run(3 * FRAME);
      answer([[OTHER, GUEST_CAR, 0]], SEATS_NOTICE.noCar, first);
      rig.run(3 * FRAME);
      expect(rig.engine["onFoot"].hud()?.refusal, "no refusal shows").toBe(null);
      expectSeated();
      expect(getOuts(), "get-outs sent").toBe(1);
    });
  });

  /** He gave up on his ask and asked again; then the host's seat for the first one arrives, and its answer to his taking that back. He is still on foot. */
  function lateSeatAfterAskingAgain(): void {
    const first = rig.engine["net"].lastAct;
    noAnswer();
    const cancel = rig.engine["net"].lastAct;
    rig.press("Enter");
    rig.run(3 * FRAME);
    answer(BESIDE, SEATS_NOTICE.granted, first);
    rig.run(3 * FRAME);
    expect(rig.engine["desk"].table.carOf(GUEST_CAR), "control: the host has seated him for the first").toBe(GUEST_CAR);
    expect(rig.phase(), "he does not climb in for it").toBe("onFoot");
    answer([[OTHER, GUEST_CAR, 0]], SEATS_NOTICE.granted, cancel);
    rig.run(3 * FRAME);
    expect(rig.phase(), "the seat taken back: he is on foot").toBe("onFoot");
  }

  it("when he asked again, the seat for the ask he gave up on arrives and the new ask is refused, then he never leaves his feet and the refusal shows", () => {
    askedForTheSeat((getOuts, getIns) => {
      lateSeatAfterAskingAgain();
      answer([[OTHER, GUEST_CAR, 0]], SEATS_NOTICE.noCar);
      rig.run(1);
      expect(rig.phase(), "he is on foot").toBe("onFoot");
      expect(rig.engine["ragdolls"].walker.active, "his walker is out").toBe(true);
      expect(rig.engine["onFoot"].hud()?.refusal, "the refusal text shows").toBe(REFUSAL_TEXT);
      expect(getIns(), "get-ins sent").toBe(2);
      expect(getOuts(), "get-outs sent").toBe(1);
    });
  });

  it("when he asked again, the seat for the ask he gave up on arrives and the new ask is granted, then he climbs in for the new one and rides", () => {
    askedForTheSeat((getOuts) => {
      lateSeatAfterAskingAgain();
      expectSeated();
      expect(getOuts(), "get-outs sent").toBe(1);
    });
  });
});

describe("given the real engine as a guest at the wheel of his car whom the police have boxed in", () => {
  // mutation: sed -i 's/^    this.flow.thrownOut(seat.carIndex);/    this.flow.thrownOut(seat.carIndex); this.giveUpSeat();/' src/game/engine/engine-onfoot.ts
  it("when he is arrested there and led off, then he tells the host once that he is out, and is in custody on the street", () => {
    hear(packSeats(tableWith([[GUEST_CAR, GUEST_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.2);
    expectDrives(GUEST_CAR, "control: before");
    const by = rig.beside(rig.cars()[GUEST_CAR]!, 2, 0);
    const sent = vi.spyOn(rig.engine["net"], "sendAct");
    try {
      rig.engine["onFoot"].arrest();
      rig.engine["onFoot"].lead(by.x, by.z);
      rig.run(0.3);
      expect(sent.mock.calls.filter(([kind]) => kind === ACT.getOut).length, "get-outs sent").toBe(1);
    } finally {
      sent.mockRestore();
    }
    expect(rig.phase(), "he is in custody").toBe("arrested");
    expect(rig.engine["ragdolls"].walker.active, "his walker is out").toBe(true);
  });
});

describe("given the real engine as a guest at the wheel of his car who asked to get out and heard nothing for three seconds", () => {
  /** He has given up waiting and sits at his wheel; the number of his ask. */
  function gaveUpGettingOut(): number {
    hear(packSeats(tableWith([[GUEST_CAR, GUEST_CAR, 0]]), SEATS_NOTICE.none));
    rig.run(0.2);
    rig.press("Enter");
    const asked = rig.engine["net"].lastAct;
    rig.run(3.2);
    expectDrives(GUEST_CAR, "control: he has given up");
    return asked;
  }

  it("when the host's yes then arrives, then he climbs out and stands on foot, as the host has him", () => {
    const asked = gaveUpGettingOut();
    answer([], SEATS_NOTICE.granted, asked);
    rig.run(CLIMB_S);
    expect(rig.phase(), "he is out").toBe("onFoot");
    expect(rig.engine["ragdolls"].walker.active, "his walker is out").toBe(true);
    expect(rig.engine["seat"].mode, "his seat has no wheel").toBe("follow");
  });

  it("when the host's no then arrives, then he drives on", () => {
    const asked = gaveUpGettingOut();
    answer([[GUEST_CAR, GUEST_CAR, 0]], SEATS_NOTICE.tooFast, asked);
    rig.run(CLIMB_S);
    expectDrives(GUEST_CAR, "a moment on");
  });

  it("when he asks again and the host's yes to the first ask arrives before its yes to the second, then he climbs out once, on the second", () => {
    const first = gaveUpGettingOut();
    rig.press("Enter");
    const second = rig.engine["net"].lastAct;
    expect(second, "control: he asked again").not.toBe(first);
    answer([], SEATS_NOTICE.granted, first);
    rig.run(3 * FRAME);
    expect(rig.phase(), "the first ask's answer: he still waits").toBe("inCar");
    answer([], SEATS_NOTICE.granted, second);
    rig.run(CLIMB_S);
    expect(rig.phase(), "he is out").toBe("onFoot");
  });
});

const AT_HIS_WHEEL = [[GUEST_CAR, GUEST_CAR, 0]] as const;

/** The host's table arrives, asked for by nobody. */
function hostSays(entries: Parameters<typeof tableWith>[0]): void {
  hear(packSeats(tableWith(entries), SEATS_NOTICE.none));
}

/** The acts (kind and argument) he sends the host while `during` runs. */
function actsSent(during: () => void): string[] {
  const sent = vi.spyOn(rig.engine["net"], "sendAct");
  try {
    during();
    return sent.mock.calls.map(([kind, arg]) => `${kind}:${arg}`);
  } finally {
    sent.mockRestore();
  }
}

const GIVES_BACK = `${ACT.getOut}:0`;

describe("given the real engine as a guest whose reset crosses the host's answers on a slow link", () => {
  // mutation: sed -i 's/^    if (this.asked === "exitStarted") this.asked = "none";//' src/game/engine/engine-onfoot-ride.ts
  it("when he asks to get out, then for a reset before the answer, and the yes and then the wheel of the reset arrive, then he never leaves his car and drives it", () => {
    hostSays(AT_HIS_WHEEL);
    rig.run(0.2);
    rig.press("Enter");
    rig.engine["requestRespawn"]();
    answer([]);
    rig.run(0.2);
    expect(rig.phase(), "let out by the host, his reset on its way").toBe("inCar");
    hostSays(AT_HIS_WHEEL);
    rig.run(CLIMB_S);
    expectDrives(GUEST_CAR, "once the host has seated him again");
  });

  // mutation: sed -i '/^    this.ride.dropOut();/d' src/game/engine/engine-onfoot.ts
  it("when he asks to get out and is thrown out of the car before the host's yes arrives, then he is on foot where he was thrown, his view still on the car", () => {
    hostSays(AT_HIS_WHEEL);
    rig.run(0.2);
    rig.press("Enter");
    const car = rig.cars()[GUEST_CAR]!;
    const thrown = blankEjection();
    thrown.car = GUEST_CAR;
    thrown.dir.set(0, 0, 1).applyQuaternion(car.group.quaternion);
    thrown.pos.copy(car.group.position).addScaledVector(thrown.dir, 0.6);
    thrown.pos.y += 1.3;
    thrown.quat.copy(car.group.quaternion);
    thrown.rel.set(0, 2, 1);
    expect(rig.engine["onFoot"].takeEjected(thrown), "control: he is the one thrown out").toBe(true);
    answer([]);
    rig.run(0.3);
    expect(rig.phase(), "he is on foot").toBe("onFoot");
    expect(rig.engine["ragdolls"].walker.active, "his walker is out").toBe(true);
    expect(rig.engine["seat"].carIndex, "the car his view is on").toBe(GUEST_CAR);
  });

  // mutation: sed -i '/^    this.ride.atWheel();/d' src/game/engine/engine-onfoot.ts
  it("when the seat he had asked for in another car arrives in the frame in which he resets, then he drives the car the host has him in, not the one he was put in here", () => {
    outOnFoot(GUEST_CAR);
    rig.holdReset();
    expectDrives(GUEST_CAR, "control: here, at once");
    hostSays([[GUEST_CAR, TAKEN_CAR, 0]]);
    rig.run(0.3);
    expectDrives(TAKEN_CAR, "as the host has him");
  });
});

describe("given the real engine as a guest on foot whom the host's table has at the wheel of his car", () => {
  // mutation: sed -i 's/^const STRAY_SECONDS = 1;/const STRAY_SECONDS = 1e9;/' src/game/engine/engine-onfoot-ride.ts
  it("when it still has him there a second on, then he gives the seat back once, and when the host leaves him in it (a reset of his gave it) he is at that wheel", () => {
    outOnFoot(GUEST_CAR);
    hostSays(AT_HIS_WHEEL);
    expect(actsSent(() => rig.run(0.9)), "acts in the first 0.9 s").toHaveLength(0);
    const later = actsSent(() => rig.run(0.5));
    expect(later.join(), "acts in the next 0.5 s").toBe(GIVES_BACK);
    expect(rig.phase(), "until the host answers").toBe("onFoot");
    answer(AT_HIS_WHEEL);
    rig.run(3 * FRAME);
    expectDrives(GUEST_CAR, "once the host has left him the seat");
  });

  // mutation: sed -i 's/      this.wheelDue = answered \&\& desk.mySeat() === SEAT_DRIVER;/      this.wheelDue = true;/' src/game/engine/engine-onfoot-ride.ts
  it("when he has given it back and the host takes it, then he keeps his feet, asks nothing more, and a wheel the table later has him at is not his at once", () => {
    outOnFoot(GUEST_CAR);
    hostSays(AT_HIS_WHEEL);
    rig.run(1.2);
    answer([]);
    expect(actsSent(() => rig.run(1.5)), "acts once it is free").toHaveLength(0);
    hostSays(AT_HIS_WHEEL);
    rig.run(0.3);
    expect(rig.phase(), "he is on foot").toBe("onFoot");
    expect(rig.walker().state, "on his feet").toBe("stand");
  });
});

describe("given the real engine as a guest in a car the host has him in no seat of", () => {
  // mutation: sed -i 's/^      return ASK.done;/      return this.refuse(SEATS_NOTICE.noCar);/' src/game/engine/engine-openworld-seats.ts
  it("when he asks to get out, then he climbs out at once and tells the host by which door, since a reset of his may yet seat him there", () => {
    hostSays([]);
    rig.run(0.2);
    const sent = actsSent(() => rig.press("Enter"));
    rig.run(CLIMB_S);
    expect(rig.phase(), "with no answer from the host").toBe("onFoot");
    expect(sent.join(), "what the host is told").toBe(`${ACT.getOut}:${exitDoorArg(DRIVER_SIDE)}`);
  });

  // mutation: sed -i 's/^    if (this.unseatedFor < ASK_WAIT_SECONDS) return false;/    if (this.unseatedFor < 1e9) return false;/' src/game/engine/engine-onfoot-ride.ts
  it("when the host took his seat and gives him none for three seconds, then he climbs out by himself; one whom the table has not seated yet stays in", () => {
    hostSays([]);
    rig.run(3.5);
    expect(rig.phase(), "control: never seated by the table").toBe("inCar");
    hostSays(AT_HIS_WHEEL);
    rig.run(0.2);
    hostSays([]);
    rig.run(2.5);
    expect(rig.phase(), "two and a half seconds on").toBe("inCar");
    rig.run(0.6 + CLIMB_S);
    expect(rig.phase(), "past three").toBe("onFoot");
    expect(rig.walker().state, "on his feet").toBe("stand");
    expect(rig.away(), "the car he may get back into").toBe(GUEST_CAR);
  });

  // mutation: sed -i 's/^    if (desk !== null \&\& desk.myCar() < 0) {/    if (false) {/' src/game/engine/engine-onfoot.ts
  it("when the host takes the seat from him while he climbs in (its driver was thrown out), then he stands on foot at the car's door", () => {
    outOnFoot(GUEST_CAR);
    hostSays([]);
    rig.walkToDoor(rig.cars()[GUEST_CAR]!);
    rig.press("Enter");
    answer(AT_HIS_WHEEL);
    rig.run(0.2);
    expect(rig.phase(), "control: he climbs in").toBe("entering");
    hostSays([]);
    rig.run(CLIMB_S);
    expect(rig.phase(), "he is on foot").toBe("onFoot");
    expect(rig.walker().state, "on his feet").toBe("stand");
    expect(rig.away(), "the car he may get back into").toBe(GUEST_CAR);
  });
});

describe("given the real engine as a guest passenger in a car with nobody at its wheel, the clock running with the frames", () => {
  /** The frames the throttle is held for, and the frames in the second between two asks for the wheel (a sum of frame times may need one frame more to reach it). */
  const HELD_FRAMES = 150;
  const GAP_FRAMES = 60;
  let realClock: () => void;

  beforeEach(() => {
    realClock = rig.clockByFrames();
  });
  afterEach(() => realClock());

  it("when he holds the throttle for two and a half seconds and the host does not answer, then he asks it for the wheel three times, a second apart", () => {
    hear(packSeats(tableWith([[GUEST_CAR, TAKEN_CAR, 1]]), SEATS_NOTICE.none));
    rig.run(0.3);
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
    expect(askedAt.length, "asks sent").toBe(3);
    for (let ask = 1; ask < askedAt.length; ask++) {
      const gap = askedAt[ask]! - askedAt[ask - 1]!;
      expect(gap === GAP_FRAMES || gap === GAP_FRAMES + 1, `frames between ask ${ask} and the next: ${gap}`).toBe(true);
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
      answer([[3, TAKEN_CAR, 0]]);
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
