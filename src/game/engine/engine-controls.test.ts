import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pressTouchButton, releaseTouchButton } from "../hud/touch-scheme.ts";
import { DRIVE_KEYS } from "../vehicle/drive-input.ts";
import { FOOT_TOUCH, PAD_BUTTON } from "../vehicle/gamepad.ts";
import { pressKey } from "./engine-headless.test-util.ts";
import { SCENE_KEY_BINDINGS, SEAT_KEYS, TETHER_KEYS } from "./engine-keys.ts";
import { FRAME, holdPad, OnFootRig } from "./engine-onfoot.test-util.ts";

const LETTERS = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", (letter) => `Key${letter}`);
/** The keys the last scheme had for the cable, the look back and the camera. */
const OLD_KEYS = ["BracketRight", "Delete", "Backquote"];
const CODES = [...new Set([...LETTERS, ...Array.from("0123456789", (digit) => `Digit${digit}`), ...Object.values(DRIVE_KEYS).flat(), ...Object.values(SEAT_KEYS), ...Object.values(TETHER_KEYS), ...SCENE_KEY_BINDINGS.map(({ code }) => code), ...OLD_KEYS, "Tab", "Period", "Backslash"])];
const MOVES = new Set<string>(Object.values(DRIVE_KEYS).flat());

/** Where a control is pressed: out of the car or at its wheel, with cables of his out, with a first hook end held. */
type Situation = { afoot: boolean; cables: number; held: boolean };
const SITUATIONS: Record<string, Situation> = {
  "on foot": { afoot: true, cables: 0, held: false },
  "on foot with a first end held": { afoot: true, cables: 0, held: true },
  "on foot with a cable out": { afoot: true, cables: 1, held: false },
  "at the wheel": { afoot: false, cables: 0, held: false },
  "at the wheel with a cable out": { afoot: false, cables: 1, held: false },
};

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;
let now: Situation = SITUATIONS["on foot"]!;
const fired = new Set<string>();
const undo: (() => void)[] = [];

/** `owner.method` is only written down as job `name`, and answers `answer()`. */
function record(owner: object, method: string, name: (args: readonly unknown[]) => string | null, answer: () => unknown = () => undefined): void {
  if (typeof Reflect.get(owner, method) !== "function") throw new Error(`nothing is called ${method}`);
  Reflect.set(owner, method, (...args: unknown[]) => {
    const job = name(args);
    if (job !== null) fired.add(job);
    return answer();
  });
  undo.push(() => void Reflect.deleteProperty(owner, method));
}

/** Everything a key or a button can do in play, written down in place of being done. */
function recordJobs(): void {
  const { engine } = rig;
  const onFoot = engine["onFoot"];
  const { tether } = engine;
  const plain = ["togglePlay", "toggleLoop", "toggleRig", "toggleParticles", "toggleBarrier", "toggleBalls", "toggleRamps", "toggleOrbit", "toggleSlomo", "toggleAudio", "toggleDeformMode", "toggleCapture", "cycleFxTier", "toggleStats", "setNight", "setWet", "setScene", "toggleMouseLook", "skipDay"];
  for (const method of plain) record(engine, method, () => method);
  record(engine, "cycleCamera", () => "view");
  record(engine, "cycleAutoSubject", ([dir]) => (!engine["openWorld"].autoOn ? null : dir === 1 ? "next one" : "previous one"), () => true);
  record(engine, "toggleWatch", () => "watch", () => true);
  for (const method of ["recoverDriven", "reset"]) record(engine, method, () => "reset");
  record(engine, "stepReset", ([, padDown]) => (padDown === true || engine["keys"].has(SEAT_KEYS.reset) ? "reset" : null));
  record(engine, "raceCommand", ([command]) => JSON.stringify(command));
  record(engine["seat"], "esc", () => "step out");
  record(onFoot, "press", () => "door");
  record(onFoot, "cycleView", () => "view");
  record(onFoot, "jump", () => "jump");
  record(onFoot.interact, "press", () => "use");
  record(onFoot.interact, "dance", () => "dance");
  record(onFoot.hands, "letGo", () => "let go", () => true);
  const takes = onFoot.arms.key.bind(onFoot.arms);
  let took = false;
  record(onFoot.arms, "key", ([code]) => ((took = takes(String(code))), took ? "weapon" : null), () => took);
  record(onFoot.arms, "cycle", () => "weapon");
  record(tether, "cut", () => "cut");
  record(tether, "cablesOut", () => null, () => now.cables);
  record(tether, "letGo", () => (now.held ? "let go" : null), () => now.held);
  record(tether, "holdReel", ([down]) => (down === true && now.cables > 0 ? "reel" : null));
}

/** What the poll after a control does, and what it leaves held. */
function polled(): string[] {
  const { engine } = rig;
  engine["pollInput"](FRAME);
  if (engine["view"].rear && !now.afoot) fired.add("look back");
  engine["keys"].clear();
  engine.touch.held = 0;
  return [...fired].sort();
}

function key(code: string): string[] {
  fired.clear();
  // The handbrake's key drives nothing on foot: there it is the jump.
  if (MOVES.has(code) && !(now.afoot && DRIVE_KEYS.handbrake.includes(code))) fired.add("move");
  pressKey(rig.engine, code);
  return polled();
}

/** Button `button` of a pad goes down for a poll, after one that saw it up. */
function pad(button: number): string[] {
  polled();
  fired.clear();
  holdPad(button);
  const did = polled();
  holdPad(null);
  return did;
}

/** A finger goes down on the touch button that raises `button`; `quick`: and is off it again before the poll. */
function touch(button: number, quick = false): string[] {
  polled();
  fired.clear();
  pressTouchButton(rig.engine.touch, button);
  if (quick) releaseTouchButton(rig.engine.touch, button);
  return polled();
}

/** He is in situation `name`; the rest of the engine is as it was. */
function into(name: string): void {
  now = SITUATIONS[name]!;
  if (now.afoot !== (rig.phase() === "onFoot")) {
    for (const back of undo.splice(0)) back();
    if (now.afoot) {
      rig.getOut();
      // Out of reach of its door, which would have the interact control.
      const { x, z } = rig.beside(rig.cars()[rig.away()]!, 5, 0);
      rig.standAt(x, z, 0);
    }
    else rig.freshAtWheel();
    rig.run(0.2);
    recordJobs();
  }
}

beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  rig.sit(0);
  rig.run(0.5);
  // The full menu, where the sandbox's own keys act too: the crowded case.
  rig.engine.raceCommand({ type: "fullUi", on: true });
  recordJobs();
});
afterAll(() => {
  for (const back of undo) back();
  rig.dispose();
});

describe("given every key the game reads, in the open world", () => {
  for (const name of Object.keys(SITUATIONS)) {
    it(`when each is pressed ${name}, then none does two things`, () => {
      into(name);
      const clashes = CODES.map((code) => `${code}: ${key(code).join(" + ")}`).filter((line) => line.includes(" + "));
      expect(clashes).toEqual([]);
    });
  }

  // mutation: sed -i 's/^    if (e.code === TETHER_KEYS.retract) return this.tether.cablesOut() > 0;/    if (e.code === TETHER_KEYS.retract) return false;/' src/game/engine/engine-input.ts
  it("when the cable's and the let-go keys are pressed on foot and at the wheel, then each does the same in both", () => {
    into("on foot with a cable out");
    expect([key("KeyQ"), key("KeyX"), key("KeyG"), key("KeyE"), key("KeyV"), key("Space")]).toEqual([["reel"], ["cut"], ["let go"], ["use"], ["view"], ["jump"]]);
    into("at the wheel with a cable out");
    expect([key("KeyQ"), key("KeyX"), key("KeyV"), key("KeyC")]).toEqual([["reel"], ["cut"], ["view"], ["look back"]]);
    into("at the wheel");
    expect([key("KeyQ"), key("KeyE"), key("KeyT")], "with no cable out").toEqual([[], ["door"], ["watch"]]);
  });

  it("when the dance's key or button is pressed on foot, then he dances and nothing else happens; at the wheel nobody does", () => {
    into("on foot");
    expect([key("KeyB"), pad(PAD_BUTTON.r3)]).toEqual([["dance"], ["dance"]]);
    into("at the wheel");
    expect([key("KeyB"), pad(PAD_BUTTON.r3)].flat()).not.toContain("dance");
  });

  it("when a key of the old scheme is pressed, then nothing happens: there is no second set", () => {
    for (const name of ["on foot with a cable out", "at the wheel with a cable out"]) {
      into(name);
      for (const code of OLD_KEYS) expect(key(code), `${code} ${name}`).toEqual([]);
    }
  });
});

describe("given a pad, in the open world", () => {
  for (const name of Object.keys(SITUATIONS)) {
    it(`when each of its buttons goes down ${name}, then none does two things`, () => {
      into(name);
      const clashes = Object.entries(PAD_BUTTON).map(([button, bit]) => `${button}: ${pad(bit).join(" + ")}`).filter((line) => line.includes(" + "));
      expect(clashes).toEqual([]);
    });
  }

  // mutation: sed -i 's/^const INTERACT_BUTTON = 1 << PAD_BUTTON.west;/const INTERACT_BUTTON = 1 << PAD_BUTTON.east;/' src/game/engine/engine-onfoot.ts
  it("when he is out of the car, then X uses, B lets go, RB jumps, View is the camera, and D-pad right reels and does nothing else; at the wheel B is the camera", () => {
    into("on foot with a cable out");
    expect([pad(PAD_BUTTON.west), pad(PAD_BUTTON.east), pad(PAD_BUTTON.rb), pad(PAD_BUTTON.back), pad(PAD_BUTTON.right), pad(PAD_BUTTON.left)]).toEqual([["use"], ["let go"], ["jump"], ["view"], ["reel"], ["cut"]]);
    into("at the wheel with a cable out");
    expect([pad(PAD_BUTTON.right), pad(PAD_BUTTON.left), pad(PAD_BUTTON.east), pad(PAD_BUTTON.r3)]).toEqual([["reel"], ["cut"], ["view"], ["look back"]]);
  });
});

describe("given the touch buttons he has out of the car", () => {
  // mutation: sed -i 's/, jump: PAD_BUTTON.r3 }/, jump: PAD_BUTTON.rb }/' src/game/vehicle/gamepad.ts
  it("when each is tapped with a cable out, then it does its own job alone", () => {
    into("on foot with a cable out");
    const { act, weapon, letGo, view, reel, cut, jump } = FOOT_TOUCH;
    expect([act, weapon, letGo, view, reel, cut, jump].map((button) => touch(button))).toEqual([["use"], ["weapon"], ["let go"], ["view"], ["reel"], ["cut"], ["jump"]]);
    expect(new Set(Object.values(FOOT_TOUCH)).size, "buttons with a bit of their own").toBe(Object.keys(FOOT_TOUCH).length);
  });

  // mutation: sed -i 's/^  out.touched = out.pressed \& (t.held | t.tapped);/  out.touched = out.pressed \& t.held;/' src/game/vehicle/gamepad.ts
  it("when the finger is off each again before the frame reads it, then it does that same job, not the one the pad's button of that bit has; only the reel wants holding", () => {
    into("on foot with a cable out");
    const { act, weapon, letGo, view, reel, cut, jump } = FOOT_TOUCH;
    expect([act, weapon, letGo, view, reel, cut, jump].map((button) => touch(button, true))).toEqual([["use"], ["weapon"], ["let go"], ["view"], [], ["cut"], ["jump"]]);
  });
});
