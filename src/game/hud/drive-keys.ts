import { PAD_BUTTON, padButtonName, type PadFamily } from "../vehicle/gamepad.ts";
import type { FootHud } from "./hud-store.ts";

const WEAPON_KEYS_HINT = ["1 Fists", "2 Pistol", "3 Shotgun", "4 Rifle", "0 Hook"] as const;

/** The shoulder, trigger and View buttons as each pad family names them (the face buttons come from `padButtonName`); a generic pad is named as the standard mapping's Xbox layout. */
const XBOX_PARTS = { lb: "LB", rb: "RB", lt: "LT", rt: "RT", view: "View" };
const PAD_PARTS: Record<PadFamily, { lb: string; rb: string; lt: string; rt: string; view: string }> = {
  xbox: XBOX_PARTS,
  playstation: { lb: "L1", rb: "R1", lt: "L2", rt: "R2", view: "Create" },
  generic: XBOX_PARTS,
};

/** What is in his hands, as the HUD has it. */
type Thing = NonNullable<FootHud["thing"]>;
/** The names of the controls that act on it: fire, aim held, and let go. */
export type ThingControls = { fire: string; aim: string; letGo: string };

/** What each control does with `thing` in his hands, one act a control: `[control, act]`, the thing named where it leaves his hand. On a touch screen (`controls` null) the one line its Fire button needs, whose tap and hold differ but at a golf ball. */
export function thingHints({ name, use, aiming, ball, note }: Thing, controls: ThingControls | null): [control: string, act: string][] {
  if (note !== undefined) return [note];
  const throws = `throw the ${name.toLowerCase()}`;
  const does = ball ?? use?.toLowerCase() ?? "";
  if (controls === null && ball !== undefined) return [[use ?? "", ball]];
  if (controls === null) return use === "Throw" ? [] : use === null ? [["Hold Throw", throws]] : [[`Tap ${use}`, does], [`Hold ${use}`, throws]];
  const { fire, aim, letGo } = controls;
  const down: [string, string] = [letGo, "set it down"];
  if (aiming || use === "Throw") return [[fire, throws], down];
  const thrown: [string, string] = [`${aim} + ${fire}`, throws];
  return use === null ? [thrown, down] : [[fire, does], thrown, down];
}

/**
 * The walker's controls as the HUD's key line, behind `prompt` (what the control does now, or why it refused) when there is one: GTA's on-foot layout.
 * `pad`: the connected pad's family (null: keyboard and mouse), named in its own glyphs. `arms`: the weapon in hand, marked `▸` on a keyboard; with it
 * RT fires, hold LB opens the weapon wheel and A alone runs. `cables`: the hook's cables out, shown on the marked hook.
 */
export function footKeys(pad: PadFamily | null, prompt: string | null, arms: { slot: number } | null = null, cables = 0, thing: Thing | null = null): string {
  const names = pad === null ? null : PAD_PARTS[pad];
  const sprint = pad === null ? "" : padButtonName(pad, PAD_BUTTON.south);
  const getIn = pad === null ? "" : padButtonName(pad, PAD_BUTTON.north);
  const parts = names
    ? ["left stick walk", arms === null ? `${sprint} or ${names.rt} run` : `${sprint} run`, `${names.rb} jump, vault, climb`, "left stick click walk slowly", "right stick look", `${names.view} camera`, arms === null ? `${getIn} get in at your car's driver door` : `${padButtonName(pad!, PAD_BUTTON.west)} or ${getIn} get in a car`]
    : ["W/A/S/D walk", "Shift run", "Space jump, vault, climb", "drag look", "; mouse look", "V camera", arms === null ? "Enter get in at your car's driver door" : "E or F get in a car"];
  const marked = WEAPON_KEYS_HINT.map((hint, slot) => (thing === null && slot === arms?.slot ? `▸${hint}` : hint)).map((hint) => (hint === "▸0 Hook" ? `▸0 Hook ${cables}/6` : hint));
  const hands = (fire: string, aim: string, letGo: string): string[] => (thing === null ? [`${aim} aim`, `${fire} fire`, `${letGo} let go`] : thingHints(thing, { fire, aim, letGo }).map((hint) => hint.join(" ")));
  const weapons = arms === null ? [] : names ? [`hold ${names.lb} weapon wheel`, `tap ${names.lb} arm / put away`, ...hands(names.rt, names.lt, padButtonName(pad!, PAD_BUTTON.east)), `${padButtonName(pad!, PAD_BUTTON.west)} interact`, "R3 dance", "hold D-pad ↓ back to your car", WATCH_OTHERS.pad] : [...marked, "scroll weapons", "tap Tab arm / put away", ...hands("left click", "right button", "G"), "E interact", "B dance", "hold R back to your car", WATCH_OTHERS.keyboard];
  const all = [...parts, ...weapons];
  return (prompt === null ? all : [prompt, ...all]).join(" · ");
}

/**
 * The driven car's controls as the HUD's key line (" · " separated, outside a race), for the keyboard or a controller. The Long jump's
 * boost control is its bail, which its card names, so the line has no boost there (`boostable` false).
 */
export function driveKeys(pad: boolean, boostable: boolean): string {
  const boost = boostable ? [pad ? "A boost" : "Shift boost"] : [];
  const parts = pad
    ? ["RT gas", "LT brake, then reverse", "left stick steer", "X handbrake", ...boost, "B view", "R3 look back", "right stick look", "LB/RB car", "D-pad ↓ recover", "Back watch"]
    : ["W gas", "S brake, then reverse", "A/D steer", "Space handbrake", ...boost, "drag look", "V view", "C look back", "R recover", "Esc watch"];
  return parts.join(" · ");
}

/** The open world's way to the camera that watches others, and to the map, in the key line of the wheel and of the walk. */
export const WATCH_OTHERS = { pad: "D-pad ↑ watch others, held: map", keyboard: "T watch others · M map · hold Tab find places" } as const;

/** The key line while that camera is off watching. */
export function watchKeys(pad: PadFamily | null): string {
  if (pad === null) return "Q/E previous or next one · T back to you · drag look · ; mouse look";
  const names = PAD_PARTS[pad];
  return `${names.lb}/${names.rb} previous or next one · D-pad ↑ back to you · right stick look`;
}

/** `keys` (the wheel's key line) with what else he can do there after it: the hook's `cables` he tows by reeled in and cut, or on a pad else the car's `radio`, and `prompt`, the way out of the car. */
export function withWheelExtras(keys: string, pad: boolean, cables: number, prompt: string | null, radio: "on" | "off" | null = null): string {
  const parts = [keys];
  if (cables > 0) parts.push(pad ? "D-pad → (hold) reel the cable in · D-pad ← cut it" : "Q (hold) reel the cable in · X cut it");
  const turned = radio === "on" ? "radio off" : "radio on";
  if (radio !== null && !pad) parts.push(`N next song · , ${turned}`);
  else if (radio !== null && cables === 0) parts.push(`D-pad → next song · D-pad ← ${turned}`);
  if (prompt !== null) parts.push(prompt);
  return parts.join(" · ");
}

/** The showcase's number keys (`Showcase.key`: `THROWN_KINDS` in key order, then a man and a woman, then 0 to clear): each throws at the point under the cursor. */
export const SHOWCASE_THROW_KEYS = "1 cone · 2 crate · 3 tires · 4 hay bale · 5 bumper · 6 monster wheel · 7 wheel · 8 man · 9 woman: thrown at the cursor · 0 clears them";

/** `keys` (a seat's key line) with the showcase's throw keys after it: only in the showcase, and only for a keyboard (a controller has no number keys). */
export function withShowcaseKeys(keys: string, showcase: boolean, pad: boolean): string {
  return showcase && !pad ? `${keys} · ${SHOWCASE_THROW_KEYS}` : keys;
}
