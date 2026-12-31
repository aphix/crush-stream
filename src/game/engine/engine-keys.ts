import type { SceneId } from "../scenes/scene-id.ts";

/**
 * Keys with a job while a car is driven, followed or raced, beside the pedals, wheel, handbrake and boost in `DRIVE_KEYS`
 * (`KeyboardEvent.code`s). A scene key must be none of these or of `DRIVE_KEYS` (`engine-keys.test.ts`).
 */
export const SEAT_KEYS = {
  camera: "KeyV",
  /** With a cable of his out the key reels it in (`TETHER_KEYS.retract`) and switches no car. */
  previousCar: "KeyQ",
  nextCar: "KeyE",
  reset: "KeyR",
  /** In the open world: out of the car he sits in, and on foot into the one before him, else what he faces (the pad's is X). */
  interact: "KeyE",
  /** In the open world: the camera off to what goes on in town, and back to him (the pad's is D-pad up). */
  watch: "KeyT",
  /** In the open world: the full map up and away (on the pad D-pad up, held). Everywhere else the key is slow motion's. */
  map: "KeyM",
  /** In the open world: held, the senses; a tap of it on foot puts the weapon away or draws it again (a tap of LB on the pad). */
  senses: "Tab",
  /** Get out of the car, and into one: the walker's control (the pad's is Y). */
  onFoot: "Enter",
  /** GTA's get in / get out, also the walker's control in the open world (the quality key `KeyF` goes there). */
  onFootOpenWorld: "KeyF",
  /** On foot in any scene: a jump, a vault or a climb by what is ahead (the pad's is RB). At the wheel the key is the handbrake. */
  jump: "Space",
  /** On foot in the open world: he dances where he stands, until he moves (the pad's is R3). Elsewhere the key is the sandbox's barrier. */
  dance: "KeyB",
  stepOut: "Escape",
  lookBack: "KeyC",
  mouseLook: "Semicolon",
  raceView: "KeyH",
  /** The open world's clock and light to the previous or next game hour, solo only (the number pad's minus and plus; the scene keys are the top row's `-` and `=`). */
  dayBack: "NumpadSubtract",
  dayForward: "NumpadAdd",
  /** The free view's up and down: every letter already has a job, so the page keys (the WASD and arrow keys fly it, Shift is fast). */
  flyUp: "PageUp",
  flyDown: "PageDown",
};

/** The capture tool's key, in every mode: no browser and nothing in the game uses it. */
export const LAST_TEN_KEY = "F8";

/** The radio's keys (`KeyboardEvent.code`s) in a car of the open world whose owner had it on: the next song, and off or on again. */
export const RADIO_KEYS = { next: "KeyN", toggle: "Comma" } as const;

/** The hook's keys (`KeyboardEvent.code`s), the same on foot and at the wheel: call off the first end he holds, retract (held) and cut every cable; fire is the weapon's fire. No scene key may be one of them (`engine-keys.test.ts`). */
export const TETHER_KEYS = {
  letGo: "KeyG",
  retract: "KeyQ",
  cut: "KeyX",
};

/** The scene picks by key: the code, the label the key list shows, and the scene. The same key again goes back to the fleet. */
export const SCENE_KEY_BINDINGS: readonly { code: string; label: string; scene: SceneId }[] = [
  { code: "Equal", label: "=", scene: "derby" },
  { code: "KeyZ", label: "Z", scene: "race" },
  { code: "Minus", label: "-", scene: "survival" },
  { code: "BracketLeft", label: "[", scene: "press" },
  { code: "KeyI", label: "I", scene: "pistons" },
  { code: "KeyN", label: "N", scene: "doors" },
  { code: "Comma", label: ",", scene: "corkscrew" },
  { code: "Slash", label: "/", scene: "stack" },
];

export const SCENE_KEY_SCENES: Readonly<Partial<Record<string, SceneId>>> = Object.fromEntries(SCENE_KEY_BINDINGS.map((binding) => [binding.code, binding.scene]));
