import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { pressTouchButton, releaseTouchButton } from "../hud/touch-scheme.ts";
import { inside } from "../present/sight-scratch.test-util.ts";
import { occluder } from "../present/spectate-cam.ts";
import { PAD_BUTTON, PAD_BUTTON_COUNT } from "../vehicle/gamepad.ts";
import { planBlocks } from "../world/openworld/openworld-blocks.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { nearestRoad, pressKey } from "./engine-headless.test-util.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";
import { hypot2 } from "../kernel/physics-core.js";

/** A tap, a slip of the finger that does nothing on foot, and the hold that acts there with two frames' slack (s). */
const TAP_S = 0.1;
const SLIP_S = 1;
const HELD_S = 1.5 + 2 * FRAME;
/** Held on long past the reset (s): long enough for the wheel's own hold to act too, if it heard this press. */
const HELD_ON_S = 3;
/** Long enough after a reset for what it did to show (s). */
const AFTER_RESET_S = 0.3;
/** He has not left his spot within this far (m): a standing man sways. */
const STAYS_M = 0.5;
/** The climb back in (`OnFootFlow`) and a frame's slack (s). */
const CLIMB_IN_S = 0.9;
/** The search's reach along the road (m): `roadSpotNear`'s seven steps of 6 m, a car's length and a gap each. */
const SEARCH_REACH_M = 42;
/** A car's half width (m) and a slack: the car's middle is at least this far inside any solid it is clear of. */
const CAR_CLEAR_M = 1.5;
/** The most a car's heading may be off along its road (the sine of the turn: the road's two ways are both along it). */
const ALONG_MAX = 0.2;

/** The first lawn of the open world: the park's open ground, where nothing stands between him and a car. */
const lawn = planBlocks(layOutLots().geometry).playable.find((block) => block.park)!.lawn!;
const lawnMiddle = new THREE.Vector3((lawn.x0 + lawn.x1) / 2, 0, (lawn.z0 + lawn.z1) / 2);

const CONTROLS = ["R", "D-pad down", "the touch button"] as const;
type Control = (typeof CONTROLS)[number];
const dpadDown = { pressed: false, value: 0 };
const PAD = { connected: true, index: 0, id: "Xbox Controller", mapping: "standard", axes: [0, 0, 0, 0], buttons: Array.from({ length: PAD_BUTTON_COUNT }, (_, button) => (button === PAD_BUTTON.down ? dpadDown : { pressed: false, value: 0 })) };

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;
const car = () => rig.cars()[0]!;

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
  rig.sit(0);
  rig.run(0.3);
});
afterEach(() => {
  for (const control of CONTROLS) letGo(control);
  Reflect.deleteProperty(navigator, "getGamepads");
});
afterAll(() => rig.dispose());

function pressDown(control: Control): void {
  if (control === "R") return pressKey(rig.engine, "KeyR");
  if (control === "the touch button") return pressTouchButton(rig.engine.touch, PAD_BUTTON.down);
  Object.defineProperty(navigator, "getGamepads", { value: () => [PAD], configurable: true });
  dpadDown.pressed = true;
}

function letGo(control: Control): void {
  if (control === "R") rig.engine["keys"].delete("KeyR");
  else if (control === "the touch button") releaseTouchButton(rig.engine.touch, PAD_BUTTON.down);
  else dpadDown.pressed = false;
}

function holdFor(control: Control, seconds: number): void {
  pressDown(control);
  rig.run(seconds);
  letGo(control);
}

/** The keydown a browser repeats while R stays down; a pad's button repeats nothing. */
function repeatKey(control: Control): void {
  if (control === "R") rig.engine["onKey"](Object.assign(new Event("keydown"), { code: "KeyR", repeat: true, ctrlKey: false, metaKey: false, altKey: false }) as KeyboardEvent);
}

/** Out of the car, which is then wrecked as a crash leaves it. */
function outAndWrecked(): THREE.Vector3 {
  rig.getOut();
  car().crashed = true;
  car().driverOut = "windshield";
  return rig.torso();
}

/** The press under way does nothing on foot however long it goes on; let go and pressed again, it puts him in his car. */
function expectOnlyAFreshPressActs(control: Control): void {
  rig.run(HELD_S);
  expect(rig.phase(), "held on, he is on foot").toBe("onFoot");
  letGo(control);
  rig.run(FRAME);
  holdFor(control, HELD_S);
  expect(rig.phase(), "pressed again and held, he is in his car").toBe("inCar");
}

function expectFreshOnTheRoad(stood: THREE.Vector3, distanceToRoad: number): void {
  const own = car();
  const seat = rig.engine["seat"];
  expect(rig.phase(), "he is at the wheel").toBe("inCar");
  expect(rig.engine["ragdolls"].walker.active, "the walker is gone").toBe(false);
  expect(seat.mode === "drive" && seat.carIndex === 0, "the seat drives his car").toBe(true);
  expect(own.crashed || own.driverOut !== null, "the car is repaired, its driver in").toBe(false);
  expect(own.group.visible, "drawn").toBe(true);
  expect(own.velocity.length(), "at rest").toBeLessThan(0.5);
  const road = nearestRoad(rig.engine, own.group.position.x, own.group.position.z);
  expect(road.distance, `on the road: ${road.distance.toFixed(2)} m off its centre line`).toBeLessThan(1);
  const heading = own.group.getWorldDirection(new THREE.Vector3());
  const across = Math.abs(heading.x * road.tz - heading.z * road.tx) / hypot2(heading.x, heading.z);
  expect(across, `facing along the road: ${across.toFixed(2)} of a turn off it`).toBeLessThan(ALONG_MAX);
  const gone = hypot2(own.group.position.x - stood.x, own.group.position.z - stood.z);
  expect(gone, `near where he stood: ${gone.toFixed(1)} m, the road was ${distanceToRoad.toFixed(1)} m off`).toBeLessThan(distanceToRoad + SEARCH_REACH_M);
  const colliders = rig.engine["race"]["colliders"];
  const at = own.group.position;
  const clear = colliders.every((c) => !inside(occluder(c.x, c.z, c.yaw, c.hx, c.hz, c.kind === "circle", c.base, c.top), at.x, at.y + 0.5, at.z, CAR_CLEAR_M));
  expect(clear, "clear of every solid").toBe(true);
}

describe("given the player on foot in the open world, his wrecked car on the park's lawn", () => {
  for (const control of CONTROLS) {
    it(`when ${control} is pressed for a second and let go, three times, then he is on foot where he stood and his car is the wreck he left`, () => {
      const stood = outAndWrecked();
      for (let slip = 0; slip < 3; slip++) {
        holdFor(control, SLIP_S);
        rig.run(TAP_S);
      }
      expect(rig.phase(), "he is on foot").toBe("onFoot");
      expect(rig.torso().distanceTo(stood), "how far he is from where he stood (m)").toBeLessThan(STAYS_M);
      expect(car().crashed, "his car is still a wreck").toBe(true);
    });

    it(`when ${control} is held for 1.5 s, then he is at the wheel of a repaired car on the nearest road, facing along it, and the walker is gone`, () => {
      const stood = outAndWrecked();
      const before = nearestRoad(rig.engine, stood.x, stood.z).distance;
      expect(before, "control: the road is not at his feet").toBeGreaterThan(8);
      holdFor(control, HELD_S);
      expectFreshOnTheRoad(stood, before);
    });

    // mutation: sed -i 's/this.resetHold.cancel(down);/this.resetHold.cancel();/' src/game/engine/engine-input.ts
    it(`when ${control} is held on for 3 s and let go, then he is put in that car once: neither the rest of the hold nor its release resets it again`, () => {
      const stood = outAndWrecked();
      const before = nearestRoad(rig.engine, stood.x, stood.z).distance;
      const resets = vi.spyOn(rig.engine["onFoot"], "resetIntoCar");
      try {
        holdFor(control, HELD_ON_S);
        rig.run(AFTER_RESET_S);
        expect(resets, "resets").toHaveBeenCalledTimes(1);
      } finally {
        resets.mockRestore();
      }
      expectFreshOnTheRoad(stood, before);
    });

    // mutation: sed -i '/^    this.keys.clear();/{n;d}' src/game/engine/engine-input.ts
    it(`when the window loses the focus a second into a hold of ${control} and the finger stays on it, then he stays on foot until it is pressed again`, () => {
      outAndWrecked();
      pressDown(control);
      rig.run(SLIP_S);
      rig.engine["onBlur"]();
      repeatKey(control);
      expectOnlyAFreshPressActs(control);
    });

    // mutation: sed -i 's/race && this.onFoot.active && this.playing, /race \&\& this.onFoot.active, /' src/game/engine/engine-input.ts
    it(`when the game is paused for a second, a second into a hold of ${control}, then he stays on foot until it is pressed again`, () => {
      outAndWrecked();
      pressDown(control);
      rig.run(SLIP_S);
      rig.engine.togglePlay();
      rig.run(1);
      rig.engine.togglePlay();
      expectOnlyAFreshPressActs(control);
    });
  }

  it("when the reset control is held, then the HUD shows how far the hold is from the first tenth of a second on, fuller and fuller, and nothing once it is let go", () => {
    outAndWrecked();
    const shown = (): number => rig.engine["onFoot"].hud()!.resetHold;
    pressDown("D-pad down");
    rig.run(0.08);
    expect(shown(), "just pressed").toBe(0);
    rig.run(0.1);
    const early = shown();
    expect(early, "after 0.18 s").toBeGreaterThan(0.05);
    rig.run(0.6);
    expect(shown(), "after 0.78 s").toBeCloseTo(0.52, 1);
    letGo("D-pad down");
    rig.run(FRAME);
    expect(shown(), "let go").toBe(0);
  });

  it("when a guest clicks the HUD's Reset, which is an edge of the button with nothing held, then he is at the wheel of the repaired car with no hold", () => {
    const stood = outAndWrecked();
    const before = nearestRoad(rig.engine, stood.x, stood.z).distance;
    rig.engine.touch.tapped |= 1 << PAD_BUTTON.down;
    rig.run(AFTER_RESET_S);
    expectFreshOnTheRoad(stood, before);
  });
});

describe("given the player at the wheel in the open world, his car on the park's lawn", () => {
  for (const control of CONTROLS) {
    // mutation: sed -i 's/^    if (this.onFoot.active) {/    if (true) {/' src/game/engine/engine-input.ts
    it(`when ${control} is tapped in a wreck, then he is in the car repaired on the nearest road as soon as it is let go`, () => {
      car().crashed = true;
      const stood = car().group.position.clone();
      const before = nearestRoad(rig.engine, stood.x, stood.z).distance;
      holdFor(control, TAP_S);
      rig.run(FRAME);
      expectFreshOnTheRoad(stood, before);
    });

    // mutation: sed -i 's/else if (pressed) this.footResetHeld = 0;/else if (this.footResetHeld < 0) this.footResetHeld = 0;/' src/game/engine/engine-input.ts
    it(`when he is thrown out of the car with ${control} held, then he stays on foot until it is pressed again`, () => {
      pressDown(control);
      rig.run(SLIP_S);
      rig.engine["ejection"].throwDriverNow(rig.cars(), 0);
      rig.run(TAP_S);
      expect(rig.phase(), "control: he is out").toBe("onFoot");
      expectOnlyAFreshPressActs(control);
    });
  }

  it("when the driver is thrown out of his car in the open world, then the walker is his and the camera is on him, and the empty car is a door he can climb back through", () => {
    rig.engine["seat"].mode = "drive";
    rig.engine["ejection"].throwDriverNow(rig.cars(), 0);
    rig.run(0.5);
    const seat = rig.engine["seat"];
    expect(rig.phase(), "on foot").toBe("onFoot");
    expect(rig.away(), "the car he left").toBe(0);
    expect(rig.engine["ragdolls"].walker.active, "he is the walker").toBe(true);
    expect(rig.walker().state, "limp from the throw").not.toBe("stand");
    expect(seat.mode, "the seat is not on the car").toBe("follow");
    expect(car().driverOut, "the car is driverless").not.toBeNull();
    const eye = rig.engine["camera"].position;
    const him = rig.torso();
    expect(hypot2(eye.x - him.x, eye.z - him.z), "the camera is on him").toBeLessThan(6);
    const where = car().group.position.clone();
    rig.getUp();
    expect(car().group.position.distanceTo(where), "the car stayed where it ended up").toBeLessThan(1);
    rig.engine["keys"].clear();
    rig.walkToDoor(car());
    rig.press("Enter");
    rig.run(CLIMB_IN_S);
    expect(rig.phase(), "he is back at the wheel").toBe("inCar");
    expect(seat.mode === "drive" && seat.carIndex === 0, "the seat drives his car").toBe(true);
    expect(car().driverOut, "his driver is in again").toBeNull();
  });
});
