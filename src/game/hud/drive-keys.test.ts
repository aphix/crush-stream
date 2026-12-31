import { describe, expect, it } from "vitest";
import { driveKeys, footKeys, SHOWCASE_THROW_KEYS, watchKeys, withShowcaseKeys, withWheelExtras, thingHints } from "./drive-keys.ts";
import { boostPadButton } from "../vehicle/drive-input.ts";
import { padButtonName } from "../vehicle/gamepad.ts";
import { must } from "../kernel/must.test-util.ts";

describe("given the driven car's key line", () => {
  const testCases = [
    { it: "when a keyboard drives a car that may boost, then Shift boost is in the line", pad: false, boostable: true, expectedKeys: "W gas · S brake, then reverse · A/D steer · Space handbrake · Shift boost · drag look · V view · C look back · R recover · Esc watch" },
    { it: "when a controller drives a car that may boost, then A boost is in the line", pad: true, boostable: true, expectedKeys: "RT gas · LT brake, then reverse · left stick steer · X handbrake · A boost · B view · R3 look back · right stick look · LB/RB car · D-pad ↓ recover · Back watch" },
    { it: "when a keyboard drives the Long jump's car, then the line has no boost and nothing else changes", pad: false, boostable: false, expectedKeys: "W gas · S brake, then reverse · A/D steer · Space handbrake · drag look · V view · C look back · R recover · Esc watch" },
    { it: "when a controller drives the Long jump's car, then the line has no boost and nothing else changes", pad: true, boostable: false, expectedKeys: "RT gas · LT brake, then reverse · left stick steer · X handbrake · B view · R3 look back · right stick look · LB/RB car · D-pad ↓ recover · Back watch" },
  ] as const;
  for (const testCase of testCases) {
    it(testCase.it, () => {
      expect(driveKeys(testCase.pad, testCase.boostable)).toBe(testCase.expectedKeys);
    });
  }
});

describe("given the walker's key line", () => {
  const testCases = [
    { it: "when a keyboard walks him with nothing to say, then the keys that drive the car walk, run and look, Space jumps, V is the camera and Enter gets in", pad: null, prompt: null, expectedKeys: "W/A/S/D walk · Shift run · Space jump, vault, climb · drag look · ; mouse look · V camera · Enter get in at your car's driver door" },
    { it: "when an Xbox controller walks him with nothing to say, then the stick walks, A or RT runs, RB jumps, its click walks slowly, View is the camera and Y gets in", pad: "xbox", prompt: null, expectedKeys: "left stick walk · A or RT run · RB jump, vault, climb · left stick click walk slowly · right stick look · View camera · Y get in at your car's driver door" },
    { it: "when a PlayStation controller walks him, then the line names its own buttons", pad: "playstation", prompt: null, expectedKeys: "left stick walk · Cross or R2 run · R1 jump, vault, climb · left stick click walk slowly · right stick look · Create camera · Triangle get in at your car's driver door" },
    { it: "when he stands at a driver door, then the prompt leads the line", pad: null, prompt: "Enter or Y: get in", expectedKeys: "Enter or Y: get in · W/A/S/D walk · Shift run · Space jump, vault, climb · drag look · ; mouse look · V camera · Enter get in at your car's driver door" },
  ] as const;
  for (const testCase of testCases) {
    it(testCase.it, () => {
      expect(footKeys(testCase.pad, testCase.prompt)).toBe(testCase.expectedKeys);
    });
  }

  it("when he holds the shotgun, then the key line lists the four weapons with the shotgun marked", () => {
    expect(footKeys(null, null, { slot: 2 })).toContain("1 Fists · 2 Pistol · ▸3 Shotgun · 4 Rifle");
    expect(footKeys(null, null)).not.toContain("Pistol");
  });

  it("when he holds the hook with two cables out, then the key line reads 0 Hook 2/6, marked", () => {
    expect(footKeys(null, null, { slot: 4 }, 2)).toContain("▸0 Hook 2/6");
  });

  it("when he holds a cup, then the line says how to drink of it, to throw it and to set it down, each with a control of its own, and no weapon is marked", () => {
    const cup = { name: "Cup", use: "Drink", aiming: false } as const;
    const keyboard = footKeys(null, null, { slot: 0 }, 0, cup);
    for (const text of ["left click drink", "right button + left click throw the cup", "G set it down"]) expect(keyboard, text).toContain(text);
    expect(keyboard, "a weapon marked").not.toContain("▸");
    const pad = footKeys("xbox", null, { slot: 0 }, 0, cup);
    for (const text of ["RT drink", "LT + RT throw the cup", "B set it down"]) expect(pad, text).toContain(text);
    expect(footKeys("xbox", null, { slot: 0 }), "B with nothing in hand").toContain("B let go");
  });

  it("when he looks at the hint over his hands, then drinking and throwing never share a control, an empty cup can only be thrown or set down, and a bin is thrown by fire alone", () => {
    const keyboard = { fire: "Click", aim: "Right button", letGo: "G" };
    expect(thingHints({ name: "Cup", use: "Drink", aiming: false }, keyboard)).toEqual([["Click", "drink"], ["Right button + Click", "throw the cup"], ["G", "set it down"]]);
    expect(thingHints({ name: "Cup", use: "Drink", aiming: true }, keyboard), "while he aims").toEqual([["Click", "throw the cup"], ["G", "set it down"]]);
    expect(thingHints({ name: "Cup", use: null, aiming: false }, keyboard), "empty").toEqual([["Right button + Click", "throw the cup"], ["G", "set it down"]]);
    expect(thingHints({ name: "Bin", use: "Throw", aiming: false }, keyboard), "a bin").toEqual([["Click", "throw the bin"], ["G", "set it down"]]);
    expect(thingHints({ name: "Golf club", use: "Putt", aiming: false, ball: "putt, hole 2, stroke 3" }, keyboard)[0], "at a golf ball").toEqual(["Click", "putt, hole 2, stroke 3"]);
    expect(thingHints({ name: "Golf club", use: "Swing", aiming: false, note: ["Mini golf", "in with 3 strokes"] }, keyboard), "a hole done").toEqual([["Mini golf", "in with 3 strokes"]]);
    expect(thingHints({ name: "Hot dog", use: "Eat", aiming: false }, null), "on a touch screen").toEqual([["Tap Eat", "eat"], ["Hold Eat", "throw the hot dog"]]);
    expect(thingHints({ name: "Golf club", use: "Tee off", aiming: false, ball: "hit at 50 %" }, null), "at a golf ball there").toEqual([["Tee off", "hit at 50 %"]]);
  });

  it("when he walks on a pad, then View (Create) is the camera and B (Circle) is not", () => {
    expect(footKeys("xbox", null, { slot: 0 })).toContain("View camera");
    expect(footKeys("playstation", null)).toContain("Create camera");
    expect(footKeys("xbox", null, { slot: 0 })).not.toContain("B camera");
  });

  it("when he is armed on a keyboard, then the line names the scroll, Tab's tap, E or F to get in, aim and fire", () => {
    const line = footKeys(null, null, { slot: 0 });
    for (const text of ["scroll weapons", "tap Tab arm / put away", "hold Tab find places", "right button aim", "left click fire", "E or F get in a car"]) expect(line, text).toContain(text);
  });

  // mutation: sed -i 's/, WATCH_OTHERS.pad\]/]/' src/game/hud/drive-keys.ts
  it("when he is on foot in the open world, then the line names the control that watches others, and nowhere else; while it does, what goes from one to the next and back to him", () => {
    expect(footKeys(null, null, { slot: 0 })).toContain("T watch others");
    expect(footKeys("xbox", null, { slot: 0 })).toContain("D-pad ↑ watch others");
    expect(footKeys(null, null)).not.toContain("watch");
    expect(watchKeys(null)).toBe("Q/E previous or next one · T back to you · drag look · ; mouse look");
    expect(watchKeys("playstation")).toBe("L1/R1 previous or next one · D-pad ↑ back to you · right stick look");
  });

  it("when he is on foot in the open world, then the line names the interact control: E on a keyboard, X (Square) on a pad", () => {
    expect(footKeys(null, null, { slot: 0 }), "keyboard").toContain("E interact");
    expect(footKeys("xbox", null, { slot: 0 }), "pad").toContain("X interact");
    expect(footKeys("playstation", null, { slot: 0 }), "a PlayStation pad").toContain("Square interact");
    expect(footKeys(null, null), "in any other scene").not.toContain("interact");
  });

  // mutation: sed -i 's/, "hold D-pad ↓ back to your car"//; s/, "hold R back to your car"//' src/game/hud/drive-keys.ts
  it("when he is on foot in the open world, then the line says to hold the reset control to be back at his car: R on a keyboard, D-pad down on a pad; in any other scene, where it does nothing on foot, it is not named", () => {
    expect(footKeys(null, null, { slot: 0 }), "keyboard").toContain("hold R back to your car");
    expect(footKeys("xbox", null, { slot: 0 }), "pad").toContain("hold D-pad ↓ back to your car");
    expect(footKeys(null, null), "keyboard, in any other scene").not.toContain("back to your car");
    expect(footKeys("xbox", null), "pad, in any other scene").not.toContain("back to your car");
  });

  it("when he is armed on a pad, then the line names the wheel on LB (L1), aim on LT (L2) and fire on RT (R2), and RB only jumps: it steps no weapon", () => {
    const xbox = footKeys("xbox", null, { slot: 0 });
    expect(xbox).toContain("hold LB weapon wheel · tap LB arm / put away · LT aim · RT fire");
    expect(xbox.split(" · ").filter((part) => part.includes("RB")), "what RB does").toEqual(["RB jump, vault, climb"]);
    expect(footKeys("playstation", null, { slot: 0 })).toContain("hold L1 weapon wheel · tap L1 arm / put away · L2 aim · R2 fire");
  });
});

describe("given the pad button the drive input binds to Boost", () => {
  it("when a controller drives a car that may boost, then the line names that button as boost", () => {
    const button = boostPadButton();
    must(button !== null, "a pad button boosts");
    const name = padButtonName("generic", button);
    expect(driveKeys(true, true).split(" · ").includes(`${name} boost`), `no "${name} boost" in: ${driveKeys(true, true)}`).toBeTruthy();
  });
});

describe("given the key line at the wheel", () => {
  it("when he tows by a cable, then it names the reel and the cut of the device in hand before the way out; with none out it does not", () => {
    expect(withWheelExtras("W gas", false, 0, "Enter get out")).toBe("W gas · Enter get out");
    expect(withWheelExtras("W gas", false, 1, "Enter get out")).toBe("W gas · Q (hold) reel the cable in · X cut it · Enter get out");
    expect(withWheelExtras("RT gas", true, 2, null)).toBe("RT gas · D-pad → (hold) reel the cable in · D-pad ← cut it");
  });
});

describe("given the key line in a car whose owner had the radio on", () => {
  it("when it is shown, then it names the next song and the switch, which says what it does now; on a pad only while no cable is out, whose buttons they are", () => {
    expect(withWheelExtras("W gas", false, 1, null, "on")).toBe("W gas · Q (hold) reel the cable in · X cut it · N next song · , radio off");
    expect(withWheelExtras("W gas", false, 0, "Enter get out", "off")).toBe("W gas · N next song · , radio on · Enter get out");
    expect(withWheelExtras("RT gas", true, 0, null, "on")).toBe("RT gas · D-pad → next song · D-pad ← radio off");
    expect(withWheelExtras("RT gas", true, 1, null, "on")).toBe("RT gas · D-pad → (hold) reel the cable in · D-pad ← cut it");
  });
});

describe("given the key line a seat shows in the showcase", () => {
  const seat = driveKeys(false, true);
  const testCases = [
    { it: "when a keyboard is in the showcase, then the seat's keys are followed by the throw keys", showcase: true, pad: false, expectedKeys: `${seat} · ${SHOWCASE_THROW_KEYS}` },
    { it: "when a keyboard is in the fleet, then the line carries no throw keys", showcase: false, pad: false, expectedKeys: seat },
    { it: "when a controller is in the showcase, then the line carries no throw keys: it has no number keys", showcase: true, pad: true, expectedKeys: seat },
  ] as const;
  for (const testCase of testCases) {
    it(testCase.it, () => {
      expect(withShowcaseKeys(seat, testCase.showcase, testCase.pad)).toBe(testCase.expectedKeys);
    });
  }

  it("when the throw keys are read, then each of 1 to 9 and 0 is named, with what it throws or clears", () => {
    const named = SHOWCASE_THROW_KEYS.split(" · ").map((key) => key.split(":")[0]!);
    expect(named, "one entry per key, 1 to 9 then 0").toEqual(["1 cone", "2 crate", "3 tires", "4 hay bale", "5 bumper", "6 monster wheel", "7 wheel", "8 man", "9 woman", "0 clears them"]);
  });
});
