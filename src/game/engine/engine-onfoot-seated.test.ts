import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { residentFirstName } from "../ai/civilians/civilian-mood.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { driverLook } from "../present/driver-look.ts";
import { wrapAngle } from "../present/walker-math.ts";
import { FOOT_TOUCH, PAD_BUTTON } from "../vehicle/gamepad.ts";
import { HELD, heldItem } from "../world/openworld/held-items.ts";
import { SEAT } from "../world/openworld/street-seats.ts";
import { TORSO_ABOVE_FEET } from "./body-follow.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";
import { GRASP } from "../net/body-codec.ts";

const LINK = "#scene=openworld&seed=beef";
/** The Pit is open from 21 to 4. */
const NIGHT = 23;
const SETTLE_S = 3;
/** The longest sitting down may take from the press (s). */
const SIT_S = 3;
/** Getting up takes half a second and the step off the seat. */
const UP_S = 1.5;
/** The camera behind him looks down this much (rad) at rest, and this much once he has moved it to look at the table. */
const AT_REST = 0.22;
const AT_TABLE = 0.7;
/** Two at one table sit no farther apart than this (m), and two side by side no farther than this. */
const ACROSS_M = 1.45;
const BESIDE_M = 0.9;

const _torso = new THREE.Vector3();

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;

const city = () => rig.engine["openWorld"].city!;
const interact = () => rig.engine["onFoot"].interact;
const hands = () => rig.engine["onFoot"].hands;
const hud = () => rig.engine["onFoot"].hud()!;
const pit = () => city().state.map.places.find((place) => place.interior === "club")!;

type Spot = { x: number; z: number; yaw: number; top: number; floor: number; at: number };

/** The seats of The Pit he can sit on, once each. */
function pitSeats(): Spot[] {
  const rows = interact().seatRows();
  const own = pit().sits!;
  const seats: Spot[] = [];
  for (let at = 0; at < rows.length; at += SEAT.FLOATS) {
    for (let way = 0; way < own.length; way += SEAT.FLOATS) {
      if (rows[at + SEAT.walkX] !== own[way + SEAT.walkX] || rows[at + SEAT.walkZ] !== own[way + SEAT.walkZ] || rows[at + SEAT.hipX] !== own[way + SEAT.hipX] || rows[at + SEAT.top] !== own[way + SEAT.top]) continue;
      if (seats.some(({ x, z }) => hypot2(x - rows[at + SEAT.hipX]!, z - rows[at + SEAT.hipZ]!) < 0.05)) continue;
      seats.push({ x: rows[at + SEAT.hipX]!, z: rows[at + SEAT.hipZ]!, yaw: rows[at + SEAT.yaw]!, top: rows[at + SEAT.top]!, floor: rows[at + SEAT.floor]!, at });
    }
  }
  return seats;
}

const gap = (a: Spot, b: Spot): number => hypot2(a.x - b.x, a.z - b.z);
const facesAlike = (a: Spot, b: Spot): boolean => detCos(a.yaw - b.yaw) > 0.9;

/** He sits down on `seat` with nobody else about. */
function sitOn(seat: Spot, each: () => void = () => {}): void {
  const rows = interact().seatRows();
  const [walkX, walkZ] = [rows[seat.at + SEAT.walkX]!, rows[seat.at + SEAT.walkZ]!];
  const yaw = detAtan2(seat.x - walkX, seat.z - walkZ);
  // The room is built once he is near, and `standAt` knows the ground alone, which lies deeper than a cellar's floor: then he steps down on that floor, as off its stair.
  rig.standAt(walkX, walkZ, yaw, seat.floor + 0.5);
  rig.run(1);
  const ragdolls = rig.engine["ragdolls"];
  ragdolls.stopWalker();
  ragdolls.startWalker(new THREE.Vector3(walkX, seat.floor + 0.3, walkZ), yaw, { cop: false, look: driverLook(1, 0) });
  rig.run(0.5);
  ragdolls.walkerTorso(_torso);
  expect(Math.abs(_torso.y - TORSO_ABOVE_FEET - seat.floor), "control: how far off the seat's floor his feet are (m)").toBeLessThan(0.1);
  interact()["index"] = seat.at / SEAT.FLOATS;
  interact()["kind"] = "seat";
  city().poses.shown.fill(0);
  rig.press("KeyE");
  for (let frame = 0; frame < SIT_S * FRAME_HZ; frame++) {
    rig.run(FRAME);
    each();
  }
  expect(interact().seated, "he sits").toBe(true);
  expect(hypot2(interact().figure()!.x - seat.x, interact().figure()!.z - seat.z), "on that seat (m off it)").toBeLessThan(0.05);
}

/** The only other person about sits on `seat` till the city's next step: her row in the crowd. */
function sheSitsOn(seat: Spot): number {
  const { poses, state } = city();
  const she = Array.from({ length: poses.count }, (_, row) => row).find((row) => row >= state.cast.length && poses.look[row]! >>> LOOK.speciesShift === SPECIES.person && !rig.engine["openWorld"]["bodies"]!.has(row))!;
  poses.shown.fill(0);
  poses.shown[she] = 1;
  poses.lying[she] = 0;
  poses.x[she] = seat.x;
  poses.z[she] = seat.z;
  poses.yaw[she] = seat.yaw;
  poses.feetY[she] = seat.floor;
  poses.activity[she] = ACTIVITY.sit;
  poses.speed[she] = 0;
  return she;
}

/** What the prompt says this instant. */
function prompt(): string | undefined {
  interact()["look"]();
  return hud().act?.text;
}

/** What the prompt says while the camera looks along `yaw`, `down` rad down. */
function promptLooking(yaw: number, down: number): string | undefined {
  const ray = vi.spyOn(interact()["host"], "aimRay").mockImplementation((_centre, out) => {
    out.dirX = detSin(yaw) * detCos(down);
    out.dirY = -detSin(down);
    out.dirZ = detCos(yaw) * detCos(down);
  });
  try {
    return prompt();
  } finally {
    ray.mockRestore();
  }
}

const talkTo = (she: number): string => `Talk to ${residentFirstName(city().state, she)}`;

beforeAll(async () => {
  rig = await OnFootRig.boot(LINK);
  rig.run(0.5);
  expect(rig.engine["openWorld"].setHour(NIGHT), "the clock is set").toBe(true);
  rig.run(SETTLE_S);
});
beforeEach(() => {
  rig.freshAtWheel();
  hands().clear();
});
afterAll(() => rig.dispose());

describe("given him in a booth of The Pit", () => {
  /** A seat of a table with somebody across from it and one beside it. */
  function table(): { his: Spot; across: Spot; beside: Spot } {
    const seats = pitSeats();
    for (const his of seats) {
      const across = seats.find((seat) => gap(his, seat) < ACROSS_M && detCos(his.yaw - seat.yaw) < -0.9 && detCos(detAtan2(seat.x - his.x, seat.z - his.z) - his.yaw) > 0.8);
      const beside = seats.find((seat) => seat !== his && gap(his, seat) < BESIDE_M && facesAlike(his, seat));
      if (across !== undefined && beside !== undefined) return { his, across, beside };
    }
    throw new Error("The Pit has no table for three");
  }

  it("when a woman sits across the table, then E talks to her: she says something and looks at him in his seat, and he stays in it", () => {
    const { his, across } = table();
    sitOn(his);
    city().poses.shown.fill(0);
    expect(prompt(), "with nobody there").toBe("Stand up");
    const she = sheSitsOn(across);
    expect(prompt(), "with her there").toBe(talkTo(she));
    const turns = vi.spyOn(rig.engine["openWorld"].gaze!.gaze, "attend");
    rig.press("KeyE");
    // Her own thought may turn her first; what counts is whom she ends up looking at.
    const [who, x, y, z] = turns.mock.calls.at(-1)!;
    turns.mockRestore();
    expect(hud().said?.name, "who speaks").toBe(residentFirstName(city().state, she));
    expect(who, "who turns to him").toBe(she);
    expect(hypot2(x - his.x, z - his.z), "what she looks at, off his seat (m)").toBeLessThan(0.05);
    // Chin to brow of a man who sits; one who stands on that floor has his face 1.09 m over the seat.
    expect(y - his.top > 0.65 && y - his.top < 0.85, `she looks at his face, ${(y - his.top).toFixed(2)} m over his seat`).toBe(true);
    rig.run(1);
    expect(interact().figure()?.activity, "a second later he still").toBe(ACTIVITY.sit);
  });

  it("when somebody sits beside him, then E talks to her, and his head turns to her and back again while he sits as he sat", () => {
    const { his, beside } = table();
    sitOn(his);
    const she = sheSitsOn(beside);
    expect(prompt()).toBe(talkTo(she));
    rig.press("KeyE");
    rig.run(1);
    const figure = interact().figure()!;
    const toHer = wrapAngle(detAtan2(beside.x - his.x, beside.z - his.z) - his.yaw);
    expect(Math.sign(figure.look), "his head goes to her side").toBe(Math.sign(toHer));
    expect(Math.abs(figure.look), "how far his head has turned (rad)").toBeGreaterThan(1);
    expect(rig.engine["openWorld"]["players"]!.turns.headYaw[rig.engine["ownCar"]()], "as he is drawn").toBeCloseTo(figure.look, 1);
    expect(Math.abs(wrapAngle(figure.yaw - his.yaw)), "his body has turned (rad)").toBeLessThan(0.01);
    rig.run(4);
    expect(Math.abs(interact().figure()!.look), "his head afterwards (rad)").toBeLessThan(0.05);
  });

  it("when she gets up and goes just as he presses E, then he still sits; a moment later E stands him up", () => {
    const { his, across } = table();
    sitOn(his);
    const she = sheSitsOn(across);
    expect(prompt(), "control: E was hers").toBe(talkTo(she));
    rig.run(FRAME);
    // She has gone, and no guest of the night comes by: after every step of the city the room is empty.
    const crowd = city();
    const step = crowd.step.bind(crowd);
    const empty = vi.spyOn(crowd, "step").mockImplementation((...args) => {
      step(...args);
      crowd.poses.shown.fill(0);
    });
    rig.press("KeyE");
    rig.run(0.2);
    expect(interact().figure()?.activity, "just after she went").toBe(ACTIVITY.sit);
    rig.run(0.5);
    rig.press("KeyE");
    rig.run(UP_S);
    empty.mockRestore();
    expect(interact().busy, "a moment later: still in his seat").toBe(false);
  });

  it("when a cop takes hold of him while he looks at whoever sits beside him, then his head is straight", () => {
    const { his, beside } = table();
    sitOn(his);
    sheSitsOn(beside);
    interact()["look"]();
    rig.press("KeyE");
    rig.run(1);
    expect(Math.abs(interact().figure()!.look), "control: how far his head was turned (rad)").toBeGreaterThan(1);
    interact().grasped(GRASP.held, FRAME);
    expect(interact().figure()!.look, "in the cop's hands (rad)").toBe(0);
    interact().letGo();
  });

  it("when he has just sat down, then the prompt never says Sit", () => {
    const { his } = table();
    const said = new Set<string | undefined>();
    sitOn(his, () => said.add(interact().seated ? hud().act?.text : "on his way"));
    expect([...said].filter((text) => text === "Sit" || text === undefined), "from the first frame in his seat on").toHaveLength(0);
    expect(said.has("Stand up"), "what it says").toBe(true);
  });

  it("when he may talk to her but wants to go, then Space, RB, the touch button and W each stand him up", () => {
    const { his, across } = table();
    const ways: [string, () => void][] = [
      ["Space", () => rig.press("Space")],
      ["RB", () => rig.engine["onFoot"].padPress(1 << PAD_BUTTON.rb, 0)],
      ["the touch button", () => rig.engine["onFoot"].padPress(1 << FOOT_TOUCH.jump, 1 << FOOT_TOUCH.jump)],
      ["W", () => rig.hold("KeyW", 0.2)],
    ];
    for (const [way, press] of ways) {
      rig.freshAtWheel();
      sitOn(his);
      sheSitsOn(across);
      interact()["look"]();
      expect(hud().act?.verb, `control, before ${way}: E is hers`).toBe("Talk");
      press();
      rig.run(UP_S);
      expect(interact().busy, `still in his seat after ${way}`).toBe(false);
      expect(interact().figure(), `his own body is drawn after ${way}`).toBeNull();
      expect(rig.walker().state, `on his feet after ${way}, not in the air`).toBe("stand");
    }
  });

  it("when R is pressed for a second with a glass in his hand, then he keeps his seat and his glass; held on, he is in his car", () => {
    const { his } = table();
    sitOn(his);
    hands().take(HELD.glass, 3);
    rig.run(0.5);
    rig.press("KeyR");
    rig.hold("KeyR", 1);
    rig.run(0.5);
    expect(interact().seated, "still seated").toBe(true);
    expect(hands().held, "still in his hand").toBe(HELD.glass);
    rig.press("KeyR");
    rig.hold("KeyR", 1.6);
    expect(rig.phase(), "after the whole hold").toBe("inCar");
  });

  it("when he sets his glass down, then it stands on the table and E takes it back with what is left in it, all from his seat", () => {
    const { his } = table();
    sitOn(his);
    hands().take(HELD.glass, 3);
    rig.run(0.5);
    const stood = vi.spyOn(rig.engine["things"], "stand");
    rig.press("KeyG");
    const to = stood.mock.calls[0]?.[3];
    stood.mockRestore();
    expect(to!.y - his.floor > 0.55 && to!.y - his.floor < 1, `it stands on the table, ${(to!.y - his.floor).toFixed(2)} m over the floor`).toBe(true);
    rig.run(1);
    city().poses.shown.fill(0);
    expect(prompt()).toBe(`Pick up the ${heldItem(HELD.glass).name.toLowerCase()}`);
    rig.press("KeyE");
    expect(hands().held, "in his hand again").toBe(HELD.glass);
    expect(hands()["left"], "sips left in it").toBe(3);
    rig.run(0.5);
    expect(interact().seated, "he still sits").toBe(true);
  });

  it("when a woman sits across and his glass stands between them, then E is hers while he looks ahead, and the glass's while he looks down at it", () => {
    const { his, across } = table();
    sitOn(his);
    hands().take(HELD.glass, 3);
    rig.run(0.5);
    rig.press("KeyG");
    rig.run(1);
    const she = sheSitsOn(across);
    expect(promptLooking(his.yaw, AT_REST), "looking ahead").toBe(talkTo(she));
    expect(promptLooking(his.yaw, AT_TABLE), "looking down").toBe(`Pick up the ${heldItem(HELD.glass).name.toLowerCase()}`);
    expect(promptLooking(his.yaw, AT_REST), "looking up again").toBe(talkTo(she));
  });
});

describe("given him on a stool at The Pit's bar", () => {
  function row(): Spot[] {
    const [x, z, yaw] = pit().counter!;
    return pitSeats().filter((seat) => Math.abs((seat.x - x!) * detSin(yaw!) + (seat.z - z!) * detCos(yaw!)) < 0.3 && detCos(seat.yaw - yaw!) > 0.9);
  }

  /** A stool with another right beside it. */
  function stools(): { his: Spot; beside: Spot } {
    const line = row();
    const his = line[0]!;
    return { his, beside: line.find((seat) => seat !== his && gap(his, seat) < 1)! };
  }

  it("when he presses E, then he has a drink in his hand and drinks it where he sits; his next one is something else", () => {
    sitOn(stools().his);
    const first = prompt()!;
    expect(first).toMatch(/^(Buy|Take) /);
    rig.press("KeyE");
    expect(hands().full, "something in his hand").toBe(true);
    rig.run(0.5);
    expect(hud().thing?.use, "what fire does with it").toMatch(/Drink|Eat/);
    const sips = hands()["left"];
    rig.engine["onFoot"].arms.press();
    rig.engine["onFoot"].arms.release();
    rig.run(0.5);
    expect(hands()["left"], "uses left after one").toBe(sips - 1);
    expect(interact().seated, "he still sits").toBe(true);
    hands().clear();
    city().poses.shown.fill(0);
    const next = prompt()!;
    expect(next).toMatch(/^(Buy|Take) /);
    expect(next, "the next offer").not.toBe(first);
  });

  it("when he buys on any of the stools, then he looks at the bar before him, not along it; a second tap right after does not get him up", () => {
    const seats = row();
    expect(seats.length, "stools").toBeGreaterThan(3);
    for (const seat of seats) {
      rig.freshAtWheel();
      hands().clear();
      sitOn(seat);
      const looked = vi.spyOn(interact()["shape"], "lookAt");
      city().poses.shown.fill(0);
      rig.press("KeyE");
      const [x, z] = looked.mock.calls[0]!;
      looked.mockRestore();
      expect(Math.abs(wrapAngle(detAtan2(x - seat.x, z - seat.z) - seat.yaw)), "how far aside he looks (rad)").toBeLessThan(0.35);
      rig.run(0.15);
      rig.press("KeyE");
      rig.run(0.3);
      expect(interact().figure()?.activity, "after a second tap").toBe(ACTIVITY.sit);
    }
  });

  it("when somebody sits on the next stool, then E is the bar's while he looks at it, and hers once he looks at her", () => {
    const { his, beside } = stools();
    sitOn(his);
    const she = sheSitsOn(beside);
    expect(promptLooking(his.yaw, AT_REST), "looking at the bar").toMatch(/^(Buy|Take) /);
    expect(promptLooking(detAtan2(beside.x - his.x, beside.z - his.z), AT_REST), "looking at her").toBe(talkTo(she));
  });

  it("when he sets his glass on the bar, then E takes it back while he looks down at it, and buys another while he looks ahead", () => {
    const { his } = stools();
    sitOn(his);
    hands().take(HELD.glass, 3);
    rig.run(0.5);
    rig.press("KeyG");
    rig.run(1);
    city().poses.shown.fill(0);
    expect(promptLooking(his.yaw, AT_TABLE), "looking down").toBe(`Pick up the ${heldItem(HELD.glass).name.toLowerCase()}`);
    expect(promptLooking(his.yaw, AT_REST), "looking ahead").toMatch(/^(Buy|Take) /);
  });
});

describe("given him in a seat with a dog at rest by his feet", () => {
  /** He sits on the street's first bench, the only other one about is a dog before him. */
  function withDog(): void {
    const rows = interact().seatRows();
    // The first seat of the street is a bench's: its floor is the ground's, where dogs are.
    sitOn({ x: rows[SEAT.hipX]!, z: rows[SEAT.hipZ]!, yaw: rows[SEAT.yaw]!, top: rows[SEAT.top]!, floor: rows[SEAT.floor]!, at: 0 });
    const { poses } = city();
    const dog = Array.from({ length: poses.count }, (_, row) => row).find((row) => poses.look[row]! >>> LOOK.speciesShift === SPECIES.dog)!;
    const yaw = rows[SEAT.yaw]!;
    poses.shown.fill(0);
    poses.shown[dog] = 1;
    poses.speed[dog] = 0;
    poses.lying[dog] = 0;
    poses.x[dog] = rows[SEAT.hipX]! + 0.8 * detSin(yaw);
    poses.z[dog] = rows[SEAT.hipZ]! + 0.8 * detCos(yaw);
    poses.feetY[dog] = interact().figure()!.feetY;
  }

  it("when he has food in his hand, then E feeds the dog once however often he presses; a guest, of whom the host hears only that he sits, pets it", () => {
    withDog();
    hands().take(HELD.burger, 3);
    expect(prompt(), "at the host").toBe("Feed the dog");
    const guest = vi.spyOn(interact()["host"], "guest").mockReturnValue(true);
    expect(interact()["animalWords"](interact()["index"]).text, "on a guest's machine").toBe("Pet the dog");
    guest.mockRestore();
    const fed = vi.spyOn(rig.engine["openWorld"], "feedAnimal");
    for (let press = 0; press < 3; press++) rig.press("KeyE");
    expect(fed, "three presses").toHaveBeenCalledTimes(1);
    fed.mockRestore();
  });

  it("when he presses E, then his hand is on the dog for a moment and off it again, and he stays in his seat", () => {
    withDog();
    expect(prompt()).toBe("Pet the dog");
    const pet = vi.spyOn(rig.engine["openWorld"], "pet");
    rig.press("KeyE");
    rig.run(4);
    const seconds = pet.mock.calls.map(([, forSeconds]) => forSeconds);
    pet.mockRestore();
    expect(seconds[0], "his hand is on it for (s)").toBeGreaterThan(1);
    expect(seconds.at(-1), "and then off it").toBe(0);
    expect(interact().seated, "he still sits").toBe(true);
  });
});
