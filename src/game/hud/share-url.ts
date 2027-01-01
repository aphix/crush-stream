/**
 * The shareable URL: the netplay room, the scene, every setting that differs from `INITIAL_HUD` and the spawn seed, as a
 * `#key=value&…` fragment. `encodeShare` writes it; `decodeShare` reads untrusted text back into a full
 * `ShareState` (an unknown key or a malformed value falls back to its default, a number clamps to the HUD's own
 * range). The engine applies the result through the setters the HUD uses (`engine-share.ts`).
 */

import { AI_DIFFICULTIES, AI_EVERY_SLICE } from "../ai/constants.ts";
import { INITIAL_HUD, KNOB_RANGES } from "./hud-store.ts";
import { courseLaps, DEFAULT_RACE_OPTIONS, DRIVER_CARS, MAX_LAPS, RACE_MODES, TIMES_OF_DAY, type CourseWeathers, type RaceOptions } from "../match/types.ts";
import { NET_TX } from "../net/net-ports.ts";
import { KNOB_DEFAULTS, KNOBS, type KnobId } from "./knobs.ts";
import { FX_TIERS } from "../present/engine-post.ts";
import { GPU_PARAM, RENDERER_KINDS } from "../kernel/renderer-kind.ts";
import { SKY_MODES } from "../present/sky-dome.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { SCENE_IDS, SOLO_SCENES } from "../scenes/scene-id.ts";
import { carPickText, NO_CAR_PICK, NO_PERSON_PICK, parseCarPick, parsePersonPick, personPickText } from "../match/look-data.ts";
import { STACK_DEFAULTS, STACK_RANGES } from "../scenes/stack-rig.ts";
import { WEATHER_CHOICES, type WeatherChoice } from "../world/openworld/weather.ts";
import { MINIGAME_MODE, MINIGAME_MODES, THROWS_PER_SET } from "../scenes/minigame-constants.ts";

/** One URL value: its default, how to read it back (undefined = malformed) and how to write it. */
type Field<T> = { def: T; parse(raw: string): T | undefined; fmt(v: T): string };

const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n));

/** A number clamped to [min, max] (rounded when `int`), written to 4 decimals. */
const num = (min: number, max: number, def: number, int = false): Field<number> => ({
  def,
  parse: (raw) => (/^-?\d+(\.\d+)?$/.test(raw) ? clamp(int ? Math.round(Number(raw)) : Number(raw), min, max) : undefined),
  fmt: (v) => String(Math.round(v * 1e4) / 1e4),
});
const flag = (def: boolean): Field<boolean> => ({ def, parse: (raw) => (raw === "1" ? true : raw === "0" ? false : undefined), fmt: (v) => (v ? "1" : "0") });
const pick = <T extends string>(of: readonly T[], def: T): Field<T> => ({ def, parse: (raw) => of.find((x) => x === raw), fmt: (v) => v });
/** Race course ids come from the course list, which the engine checks; here only a plain id shape passes. */
const slug = (def: string): Field<string> => ({ def, parse: (raw) => (/^[a-z0-9_-]{1,32}$/i.test(raw) ? raw : undefined), fmt: (v) => v });
/** The campaign's courses, comma-separated in order (`""` = none ticked): plain ids only, repeats dropped; the engine drops unknown ones. */
const slugs = (def: readonly string[]): Field<readonly string[]> => ({
  def,
  parse: (raw) => [...new Set(raw.split(",").filter((id) => /^[a-z0-9_-]{1,32}$/i.test(id)))],
  fmt: (v) => v.join(","),
});
/** The campaign courses with a weather of their own (`rally.snow,oval.rain`); a malformed or unknown one drops. */
const courseWeathers: Field<CourseWeathers> = {
  def: {},
  parse: (raw) => {
    const out: Record<string, WeatherChoice> = {};
    for (const mark of raw.split(",")) {
      const [, id, name] = /^([a-z0-9_-]{1,32})\.([a-z]+)$/i.exec(mark) ?? [];
      const weather = WEATHER_CHOICES.find((choice) => choice === name && choice !== "auto");
      if (id !== undefined && weather !== undefined) out[id] = weather;
    }
    return out;
  },
  fmt: (v) => Object.entries(v).map((mark) => mark.join(".")).join(","),
};
/** A run's seed: up to 8 hex digits. */
const hex: Field<number | null> = {
  def: null,
  parse: (raw) => (/^[0-9a-f]{1,8}$/i.test(raw) ? parseInt(raw, 16) : undefined),
  fmt: (v) => (v ?? 0).toString(16),
};
/** A look pick (`look-pick.ts`) as its text: whatever `parse` reads back, written by `text`, so one pick is one string. */
const lookText = <T>(def: T, parse: (raw: string) => T | null, text: (pick: T) => string): Field<string> => ({
  def: text(def),
  parse: (raw) => {
    const p = parse(raw);
    return p ? text(p) : undefined;
  },
  fmt: (v) => v,
});
/** `null` (the default) is "not set": the setting is not pinned by the URL. */
const orNull = <T>(f: Field<T>): Field<T | null> => ({ def: null, parse: (raw) => f.parse(raw), fmt: (v) => f.fmt(v as T) });
const PICTURE = "picture";
/** The procedural sky's cover, defaulting to `f`'s; null, the time of day's picture, is written `picture`. */
const coverOrPicture = (f: Field<number>): Field<number | null> => ({ def: f.def, parse: (raw) => (raw === PICTURE ? null : f.parse(raw)), fmt: (v) => (v === null ? PICTURE : f.fmt(v)) });
/** Numbers separated by commas, each clamped to its own [min, max] and written to 3 decimals; any other count or shape is malformed. */
const list = (ranges: readonly (readonly [number, number])[]): Field<readonly number[]> => ({
  def: [],
  parse: (raw) => {
    const parts = raw.split(",");
    return parts.length === ranges.length && parts.every((n) => /^-?\d+(\.\d+)?$/.test(n)) ? parts.map((n, i) => clamp(Number(n), ranges[i]![0], ranges[i]![1])) : undefined;
  },
  fmt: (v) => v.map((n) => Math.round(n * 1e3) / 1e3).join(","),
});
/** The showcase eye's `radius,pitch,angle,x,y,z` ranges: pitch within the free eye's limit, the eye within 3 x the scene's 144 m of the middle. */
const CAM_RANGES = [[0.1, 100], [-1.5, 1.5], [-7, 7], [-500, 500], [-500, 500], [-500, 500]] as const;
/**
 * A private room code as the Room field takes it (`[A-Z0-9]`, ≤ 12, uppercased here as the field does); "" is no room. A
 * public room (`pub-…`) is never accepted, so a crafted link cannot send a visitor into one, or into polling a dead code (docs/MULTIPLAYER.md).
 */
const roomCode: Field<string> = {
  def: "",
  parse: (raw) => (/^[A-Za-z0-9]{1,12}$/.test(raw) ? raw.toUpperCase() : undefined),
  fmt: (v) => v,
};
/** Whether `room` is a code the `#` can carry (what `room=` accepts back). */
export const isShareableRoom = (room: string): boolean => roomCode.parse(room) === room;

/** `address` (a page's query and hash) without its room: a private room's code is its password. */
export const withoutRoom = (address: string): string => address.replace(/([?#&])room=[^&#]*&?/g, "$1");

/** The older `?net=host|join&room=CODE[&tx=bc]` link: `join` joins on load, `host` only fills in the Room field. Null when the code is not one the Room field takes. */
export function netDeepLink(search: string): { join: boolean; code: string; tx: ShareState["tx"] } | null {
  const params = new URLSearchParams(search);
  const net = params.get("net");
  const code = roomCode.parse(params.get("room") ?? "");
  if ((net !== "host" && net !== "join") || code === undefined) return null;
  return { join: net === "join", code, tx: params.get("tx") === NET_TX.bc ? NET_TX.bc : NET_TX.rtc };
}

const R = KNOB_RANGES;
const D = INITIAL_HUD;
/** The race options a link that leaves one out means: the menu's, but `diff` keeps hard, the menu's default when such links were written. */
export const LINK_RACE_OPTIONS: RaceOptions = { ...DEFAULT_RACE_OPTIONS, aiDifficulty: AI_EVERY_SLICE };
const O = LINK_RACE_OPTIONS;

/** The last of the frame-time panel's three panels (`Stats`: 0 FPS, 1 ms, 2 heap MB). */
const STATS_PANEL_LAST = 2;

/**
 * Every shared setting but the camera sliders, in URL order: the trace JSON's settings (`engine-trace.ts`) plus the piston and door
 * rigs' knobs and the race setup. The piston and door ranges mirror the rigs' own setter clamps, which apply again.
 */
const BASE_FIELDS = {
  // The room first: it is what a link is for. `tx` is `bc` only for two tabs of one browser.
  room: roomCode,
  tx: pick([NET_TX.rtc, NET_TX.bc] as const, NET_TX.rtc),
  scene: pick(SCENE_IDS, "fleet"),
  cars: num(1, MAX_CARS, D.carCount, true),
  smin: num(R.speed.min, R.speed.max, D.speedMin),
  smax: num(R.speed.min, R.speed.max, D.speedMax),
  night: flag(D.night),
  wet: flag(D.wet),
  weather: pick(WEATHER_CHOICES, D.weather),
  sky: pick(SKY_MODES, D.sky),
  real: num(R.realism.min, R.realism.max, D.realism),
  rumble: flag(D.rumble),
  bzoom: flag(D.boostZoom),
  turns: flag(D.showTurns),
  // Read by the page before the engine is (`rendererAsked`): a page load that names none keeps this browser's own pick.
  [GPU_PARAM]: pick(RENDERER_KINDS, D.renderer),
  refl: flag(D.reflections),
  puddle: flag(D.puddles),
  // null = automatic: `AutoFx` picks the tier, so the URL pins it only after a manual pick.
  fx: orNull(pick(FX_TIERS, D.fxTier)),
  fxd: num(R.fxDensity.min, R.fxDensity.max, D.fxDensity),
  // null = Auto (the scene-switch pulse alone); a number holds the cel look on at that strength.
  cel: orNull(num(R.cel.min, R.cel.max, 0)),
  psky: coverOrPicture(num(R.psky.min, R.psky.max, D.proceduralSky ?? 0)),
  dots: orNull(num(R.dots.min, R.dots.max, 0)),
  hatch: orNull(num(R.hatch.min, R.hatch.max, 0)),
  rim: orNull(num(R.rim.min, R.rim.max, 0)),
  // null = Auto (on for a desktop at FX high or ultra); 1 or 0 pins Needle's thoughts on or off.
  minds: orNull(flag(true)),
  // The open world's spoken voices: a download on first use, so off unless the URL says so.
  speech: flag(D.speech),
  // null = Auto: the open world's compass is up, on a phone only while a place is picked.
  compass: orNull(flag(true)),
  cfriends: flag(D.compassFriends),
  // null = Auto: the minimap is up, not on a phone.
  minimap: orNull(flag(true)),
  northup: flag(D.northUp),
  mat: num(R.material.min, R.material.max, D.materialStrength),
  cont: num(R.contour.min, R.contour.max, D.contourStrength),
  candy: num(R.candy.min, R.candy.max, D.candyStrength),
  squash: num(R.squash.min, R.squash.max, D.squash),
  buckle: num(R.buckle.min, R.buckle.max, D.buckle),
  loop: flag(D.looping),
  slomo: flag(D.autoSlomo),
  orbit: flag(D.autoRotate),
  mvol: num(R.musicVolume.min, R.musicVolume.max, D.musicVolume),
  evol: num(R.engineVolume.min, R.engineVolume.max, D.engineVolume),
  tvol: num(R.tyreVolume.min, R.tyreVolume.max, D.tyreVolume),
  cvol: num(R.crashVolume.min, R.crashVolume.max, D.crashVolume),
  gvol: num(R.glassVolume.min, R.glassVolume.max, D.glassVolume),
  wvol: num(R.worldVolume.min, R.worldVolume.max, D.worldVolume),
  uvol: num(R.uiVolume.min, R.uiVolume.max, D.uiVolume),
  ts: orNull(num(R.timeScale.min, R.timeScale.max, 1)),
  deform: pick(["shape", "lattice"] as const, D.deformMode),
  car: pick(DRIVER_CARS.map((c) => c.id), D.playerCar),
  // The player's own look (the garage): the car's part colours and the driver's picks, as their text (`look-pick.ts`).
  ck: lookText(NO_CAR_PICK, parseCarPick, carPickText),
  pk: lookText(NO_PERSON_PICK, parsePersonPick, personPickText),
  barrier: flag(D.showBarrier),
  balls: flag(D.showBalls),
  ramps: flag(D.showRamps),
  pkph: num(1, 200, D.pistons.speedKph),
  pkg: num(50, 20000, D.pistons.massKg),
  phard: num(0.05, 1, D.pistons.hardness),
  phold: flag(D.pistons.holdCar),
  phop: num(1.5, 20, D.pistons.hopSeconds),
  scars: num(STACK_RANGES.cars.min, STACK_RANGES.cars.max, STACK_DEFAULTS.cars, true),
  sdrop: num(STACK_RANGES.drop.min, STACK_RANGES.drop.max, STACK_DEFAULTS.drop),
  sgap: num(STACK_RANGES.gap.min, STACK_RANGES.gap.max, STACK_DEFAULTS.gap),
  dkph: num(1, 120, D.doors.kph),
  dkg: num(5, 5000, D.doors.kg),
  dside: pick(["left", "right"] as const, D.doors.side < 0 ? "left" : "right"),
  dlid: num(0, 2, 0, true),
  // null = the Range's attract loop; a mini game opens straight into its station.
  mg: orNull(pick(MINIGAME_MODES, MINIGAME_MODE.longJump)),
  mgset: num(THROWS_PER_SET.min, THROWS_PER_SET.max, THROWS_PER_SET.default, true),
  track: slug(O.trackId),
  camp: slugs(O.campaign),
  campw: courseWeathers,
  mode: pick(RACE_MODES, O.mode),
  laps: num(1, MAX_LAPS, O.laps, true),
  ai: num(1, MAX_CARS - 1, O.aiCount, true),
  aggr: num(0, 1, O.aggression),
  diff: pick(AI_DIFFICULTIES, O.aiDifficulty),
  police: flag(O.police),
  tod: pick(TIMES_OF_DAY, O.timeOfDay),
  noreset: flag(O.noReset),
  spectate: flag(O.spectate),
  // null = the frame-time panel is down; a number is the panel it shows (0 frames per second, 1 ms per frame, 2 heap: `Stats`' own order).
  stats: orNull(num(0, STATS_PANEL_LAST, 0, true)),
  // The Track debug view (node indices by surface, checkpoint lines in yellow: `track-debug.ts`).
  tdbg: flag(D.showTrackDebug),
  // The capture tool: on by itself on a local server only.
  last10: flag(D.showLastTen),
  rig: flag(D.showRig),
  particles: flag(D.showParticles),
  capture: flag(D.captureTrace),
  thoughts: flag(D.showThoughts),
  society: flag(D.showSociety),
  // The society panel's Most by name (`statId`), so a stat added later moves nobody's link; the engine drops one there is not.
  most: slug(""),
  // null = the showcase eye is not pinned; else its pose (`showcase-eye.ts`), the `--camera` of `headless-frame.mjs`.
  cam: orNull(list(CAM_RANGES)),
  seed: hex,
};

/** The Debug sliders, each under its own id (`cam.pos.lon`, `epi.on`), clamped to its range like the other knobs. The cast holds: a row per `KnobId` (pinned by test). */
const CAMERA_FIELDS = {} as Record<KnobId, Field<number>>;
for (const k of KNOBS) CAMERA_FIELDS[k.id] = num(k.min, k.max, KNOB_DEFAULTS[k.id]);

const FIELDS = { ...BASE_FIELDS, ...CAMERA_FIELDS };

export type ShareState = { [K in keyof typeof FIELDS]: (typeof FIELDS)[K]["def"] };
const KEYS = Object.keys(FIELDS) as (keyof ShareState)[];

/** What a missing `k` means in state `s`: a race's laps are its course's own (`courseLaps`), everything else one value. */
function defaultOf(k: keyof ShareState, s: Partial<ShareState>): unknown {
  return k === "laps" && s.scene === "race" ? courseLaps(s.track!) : FIELDS[k].def;
}

/** The fragment (no leading `#`) for `s`: only what differs from the defaults, "" when nothing does. */
export function encodeShare(s: ShareState): string {
  const out: string[] = [];
  for (const k of KEYS) {
    const f = FIELDS[k] as Field<unknown>;
    const v = s[k];
    const def = defaultOf(k, s);
    if (v === def || (v !== null && def !== null && f.fmt(v) === f.fmt(def))) continue;
    out.push(`${k}=${f.fmt(v)}`);
  }
  return out.join("&");
}

/** The state a fragment (with or without its `#`) describes: whatever is missing or malformed is the default. */
export function decodeShare(fragment: string): ShareState {
  const p = new URLSearchParams(fragment.replace(/^#/, ""));
  const out: Record<string, unknown> = {};
  // In `FIELDS`' order: `scene` and `track` are read before the laps that depend on them.
  for (const k of KEYS) {
    const raw = p.get(k);
    const parsed = raw === null ? undefined : FIELDS[k].parse(raw);
    out[k] = parsed === undefined ? defaultOf(k, out) : parsed;
  }
  const s = out as ShareState;
  // A link that names a room joins the host's scene: a single-player scene beside it is dropped.
  if (SOLO_SCENES[s.scene] && s.room !== "") s.scene = "fleet";
  return s;
}

const DEFAULTS = decodeShare("");

/**
 * A tab's `#` for state `s`: a host's is every setting plus its room; a client's scene is the host's, so its `#` is the room,
 * the player's own look and this machine's renderer alone.
 */
export function shareFragment(s: ShareState, client: boolean): string {
  return encodeShare(client ? { ...DEFAULTS, room: s.room, tx: s.tx, gpu: s.gpu, ck: s.ck, pk: s.pk } : s);
}

/**
 * The fragment the address bar takes when state `s` publishes while the bar shows `bar` (no `#`). The URL records what
 * the user set, never what a page load or a run rolled by itself: while the settings equal what the bar already
 * describes it stays as it is (a page opened bare stays bare, a pasted partial `#` is not completed with the rest), and
 * the seed alone follows only into a bar that carries one. A bar whose settings all went back to the defaults is empty.
 */
export function followShare(s: ShareState, client: boolean, bar: string): string {
  const full = shareFragment(s, client);
  if (full === bar) return bar;
  const shown = decodeShare(bar);
  const settings = shareFragment({ ...s, seed: null }, client);
  if (settings === encodeShare({ ...shown, seed: null }) && shown.seed === null) return bar;
  return settings === "" ? "" : full;
}

/** The link that joins `room` (over `tx`): the page URL `base` (no `#`) plus a fragment of the room alone. */
export function roomLink(base: string, room: string, tx: ShareState["tx"]): string {
  return `${base}#${encodeShare({ ...DEFAULTS, room, tx })}`;
}

/** Whether a `#` that names `want` makes this browser join: it names a room and the one it is in (`have`, "" when none) is another. */
export function joinsRoom(want: Pick<ShareState, "room" | "tx">, have: Pick<ShareState, "room" | "tx">): boolean {
  return want.room !== "" && (want.room !== have.room || want.tx !== have.tx);
}
