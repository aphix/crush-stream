import type { FxTier } from "../present/engine-post.ts";
import type { SkyMode } from "../present/sky-dome.ts";
import { SHADOW_LEVELS, type DrawDistance, type RenderScale, type ShadowQuality } from "../present/player-quality.ts";
import type { SceneId } from "../scenes/scene-id.ts";
import type { StackConfig } from "../scenes/stack-rig.ts";
import type { WeatherChoice } from "../world/openworld/weather.ts";
import type { LabPresetId } from "../scenes/lab.ts";
import { crushStroke } from "../kernel/physics-core.js";
import { isLocalHost } from "../kernel/local-host.ts";
import { RENDERER, type RendererKind } from "../kernel/renderer-kind.ts";
import { DEFAULT_CONTOUR_STRENGTH } from "../vehicle/normal-smooth.ts";
import { DEFAULT_REALISM } from "../vehicle/vehicle-classes.ts";
import { NO_DRIFT, type DriftView } from "../vehicle/car-drive.ts";
import { DRIVER_CARS, type RaceHud, type RaceView } from "../match/types.ts";
import type { CrashPhase } from "../match/phase.ts";
import type { PadFamily } from "../vehicle/gamepad.ts";
import { KNOB_DEFAULTS, type KnobId } from "./knobs.ts";
import type { SpecView } from "../present/engine-camera.ts";
import type { CarPart, PersonPick } from "../match/look-data.ts";
import type { DriverLook } from "../present/driver-look.ts";
import { DEFAULT_BUCKLE, DEFAULT_SQUASH } from "../deform/constants.ts";
import { DEFAULT_VOLUMES } from "../present/audio-mix.ts";
import { PISTON_SHOT } from "../scenes/constants.ts";
import type { MinigameHudState } from "../scenes/minigame-session.ts";
import { reconcile } from "./hud-reconcile.ts";
import type { HeadHud, MindHud } from "./mind-readers.ts";
import type { SocietyHud } from "./society-report.ts";
import type { PeopleByName } from "./person-names.ts";
import type { CityHud } from "./city-view.ts";

/** How the open world's compass and minimap are shown: `compass` null is Auto (up, on a phone only while a place is picked); `compassFriends`: the other players on it, a small arrow each; `minimap` null is Auto (up, not on a phone); `northUp`: the minimap has north at its top, not the way the camera looks. */
export type CityLook = { compass: boolean | null; compassFriends: boolean; minimap: boolean | null; northUp: boolean };
/** How far the open world's voices are: `none` where the device gets none, `failed` until they are switched off and on again; `megabytes` is what is there while they load. */
export type SpeechState = { phase: "none" | "off" | "loading" | "on" | "failed"; megabytes: number };

type CompactStage = "open" | "contact" | "wells" | "mid" | "max";

/** Piston scene: selected ram (0–7, key order) and the shot config (mirrors `PISTON_DEFAULTS`). */
export type PistonHud = {
  selected: number;
  speedKph: number;
  massKg: number;
  hardness: number;
  holdCar: boolean;
  /** Loop seconds between shots when the orbit isn't pacing them. */
  hopSeconds: number;
  /** The orbit paces the loop (on, camera untouched): one shot per eighth of a turn, `hopSeconds` unused. */
  hopSynced: boolean;
  busy: boolean;
  /** Crush energy the car takes from this shot (kJ). */
  energyKj: number;
  /** Equivalent barrier speed of that energy (km/h). */
  ebsKph: number;
};

/** Doors scene: ram lane side, shot config, the selected door's state and the last shot's outcome. */
export type DoorHud = {
  /** −1 left door, +1 right. */
  side: -1 | 1;
  kph: number;
  kg: number;
  open: boolean;
  busy: boolean;
  /** Ram kinetic energy (J). */
  energyJ: number;
  shot: { detached: string[]; doorDeg: number; latched: boolean; panelHinge: number; bodyMm: number } | null;
};

/** The stack scene's HUD slice (`CrashHudState.stack`). */
export type StackHud = StackConfig & { dropped: number; loadKn: (number | null)[]; crushMm: number[] };

/**
 * The Lab's HUD slice (`CrashHudState.lab`): its preset, and its last throw since the reset (null before one): what it met first
 * (`hit`: "car", a prop's name or "pegboard"; null while it flies), its speed then (m/s) and how many things it moved off their spots.
 */
export type LabHud = { preset: LabPresetId; shot: { hit: string | null; speed: number; fell: number } | null };

/**
 * The garage's HUD slice (`CrashHudState.garage`): each car part's colour as drawn, the driver as drawn and what the player
 * picked for him, the spray can (on, radius m, colour), and the steps there are to undo and redo on what the panel edits.
 */
export type GarageHud = { car: Record<CarPart, number>; person: DriverLook; picked: PersonPick; spray: SprayTool; undo: number; redo: number };

/** The garage's spray can: on or off, its dot's radius (m), its colour (sRGB) and whether each puff is also painted mirrored left-right (Symmetric). */
export type SprayTool = { on: boolean; radius: number; colour: number; mirror: boolean };

/** The trip out of the car as the HUD reads it: `out` while he is on foot, the line under the view (what the control does now, or why it refused), and `refusal`, that why alone while it shows. */
export type FootHud = {
  out: boolean;
  prompt: string | null;
  refusal: string | null;
  /** The weapon in hand on foot in the open world; null where he has none. */
  arms: { slot: number; name: string } | null;
  /** Something that is no weapon in his hands: its name, what fire alone does with it (null: nothing, it is thrown with an aim), and whether he aims that throw; null for none. `ball`: with a golf club at a ball, that in more words; `note`: what is to be read in place of the controls, under its name (what his last hole took, that a mat is taken). */
  thing: { name: string; use: "Drink" | "Eat" | "Swing" | "Tee off" | "Putt" | "Throw" | null; aiming: boolean; ball?: string; note?: [name: string, text: string] } | null;
  /** The weapon wheel while it is open: its spokes' names and the one picked. */
  wheel: { pick: number; spokes: readonly string[] } | null;
  /** What the interact control does now: the word on the touch button and the prompt's words; null when nothing is near. */
  act: { verb: string; text: string } | null;
  /** He sits in the open world: the jump control gets him up. */
  seated: boolean;
  /** The get-in control at a car's door in the open world: what it does there, the word on the touch button, and how much of the wheel (0 to 1) he has of one who holds on; `seated`: he fights for it from the seat beside, with the throttle; `first`: the interact control does it too. Null anywhere else. */
  door: { text: string; verb: string; grip: number; seated: boolean; first: boolean } | null;
  /** What somebody just said to him, while it shows. */
  said: { name: string; line: string } | null;
  /** How far (0 to 1) the reset control's hold is that takes him back to his car; 0 while it is up. */
  resetHold: number;
};

/** Police chasing the viewed car as the pursuit strip shows them (`RaceView.chase`): the open world's hold and countdown to a bust, the Survival strip's own. */
export type ChaseHud = NonNullable<RaceView["chase"]>;

/** The look-at panel's text (`CrashHudState.lookAt`): what the eye is on, as a title (a civilian's name and job, a building's name) and its short lines (needs, mood, recent comings and goings). */
export type LookAtHud = { title: string; lines: string[] };

/** The tether as the HUD reads it: cables out, whether a second fire is awaited, the aim (`AIM` in `present/tether-art.ts`: 0 nothing, 1 in reach, 2 out of reach), `free`: no car of the player's to cable from (the free camera: two fires hook two objects), and `sight`: how far down the view (0 top, 1 bottom) the aim passes. */
export type TetherHud = { count: number; pending: boolean; aim: number; free: boolean; sight: number };

export type CrashHudState = {
  playing: boolean;
  looping: boolean;
  showRig: boolean;
  showParticles: boolean;
  showTrackDebug: boolean;
  /** The capture tool is on, and how many times it was pressed: each press has a capture waiting (`CrashEngine.takeLastTen`). */
  showLastTen: boolean;
  lastTenPresses: number;
  /** The Debug views' two switches of the open world: what people think over their heads (and one person's whole mind), and the society's numbers. */
  showThoughts: boolean;
  showSociety: boolean;
  /** The stat the society panel lines people up by (`PEOPLE_STATS`), -1 for none. */
  peopleStat: number;
  showBarrier: boolean;
  showBalls: boolean;
  /** The fleet's jump ramps on the slab's ends. */
  showRamps: boolean;
  showCompactor: boolean;
  showPistons: boolean;
  pistons: PistonHud;
  showDoors: boolean;
  doors: DoorHud;
  /** The ejection range (null in every other scene): metres past the wall the thrown driver has reached, null before
   *  the throw; `landed` once he lies still. */
  range: { distance: number | null; landed: boolean } | null;
  /** The Range minigame running (null outside one): the session's card, mounted by the engine. */
  minigame: MinigameHudState | null;
  showCorkscrew: boolean;
  /**
   * The stack scene (null in every other scene): its three settings, the cars in the stack so far (`dropped`), and per
   * car, bottom first, the weight above it (kN) and its roof's sink (mm), read off the sim's cars.
   */
  stack: StackHud | null;
  /** The Lab (null in every other scene): its preset and the last throw's readback. */
  lab: LabHud | null;
  /** The garage (null in every other scene). */
  garage: GarageHud | null;
  /** The showcase (by link only) is the scene: the scene buttons name it as the scene in play, so Fleet is a pick away from it. */
  showcase: boolean;
  /** The open world is the scene: solo, or a room's lobby on its course (host and guests alike). The scene buttons name it as the scene in play. */
  openworld: boolean;
  /** The scene a pick is fading to (the switch comes at the transition's black), else null; the scene buttons light it. */
  pendingScene: SceneId | null;
  /** This browser is in a netplay room (hosting or joined): the single-player scenes are not offered. */
  inRoom: boolean;
  /** He is a guest of that room: the match and its options are the host's. */
  isGuest: boolean;
  autoRotate: boolean;
  autoSlomo: boolean;
  audioOn: boolean;
  /** The seven sound sliders, one bus each, each 0..1: music, engines, tyres (the focus car's squeal, scrub, rolling and landing), crashes, glass (every hit or scrape with glass on either side), world (the ambient bed), interface. */
  musicVolume: number;
  engineVolume: number;
  tyreVolume: number;
  crashVolume: number;
  glassVolume: number;
  worldVolume: number;
  uiVolume: number;
  /** The soundtrack: songs started so far (a change shows the now-playing toast) and the current one's "Artist – Title". Display only, not settings. */
  trackSerial: number;
  nowPlaying: string;
  /** Cinematic FX quality tier (F). */
  fxTier: FxTier;
  /** The tier is the automatic one (`present/auto-fx.ts`); a manual pick turns it off. */
  fxAuto: boolean;
  /** The Ultra tier was picked and is downloading (its code, sky and textures, about 3.5 MB); the tier changes when it arrives. */
  fxLoading: boolean;
  /** The player's Draw distance, Render scale and Shadows (saved per browser): "auto" leaves each to the game. */
  drawDistance: DrawDistance;
  renderScale: RenderScale;
  shadowQuality: ShadowQuality;
  /** What they give now: the camera's far plane (m), the renderer's pixel ratio and the sun's shadow map edge (texels). */
  viewFar: number;
  pixelRatio: number;
  shadowMap: number;
  /**
   * Cel look held on at this strength (0-1), under the scene-switch pulse; null = Auto, the pulse alone. It shows
   * at the post tiers only (low / high).
   */
  celLook: number | null;
  /** Procedural sky's cloud cover (0-1), the default (it needs nothing past WebGL2 and holds no texture); null = the time of day's picture strip. */
  proceduralSky: number | null;
  /** Halftone dots over the picture (0-1 strength); null = off. Post tiers only (low / high). */
  halftone: number | null;
  /** Pencil cross-hatching over the picture (0-1 strength); null = off. Post tiers only (low / high). */
  hatching: number | null;
  /** Rim light on people (0-1 strength); null = off. */
  rimLight: number | null;
  /** Open world residents' thoughts refined by Needle 2 in a worker (a 13.7 MB download on first use); null = Auto (on for a desktop at FX high or ultra). */
  minds: boolean | null;
  /** Whether the open world's voices are switched on, how far that is (`none`: not on this device), and the megabytes there while they load. */
  speech: boolean;
  speechPhase: SpeechState["phase"];
  speechMegabytes: number;
  /** Material classes' strength (0 = the old uniform reflections and no grain, 1 = the default look, up to 2); scales every class's reflection cut and grain. */
  materialStrength: number;
  /** Car contour smoothing (0 = off, 0.25 = the default, one relax pass; 1 = three, 2 = six): how round a car's facets are drawn, intact or crushed; creases and panel edges stay. */
  contourStrength: number;
  /** Candy paint on car exteriors (0 = the plain paint, 1 = the default, up to 2): deeper colour, a full sharp clear coat and, on high and ultra, a thin-film hue shift. Scaled by Materials strength. */
  candyStrength: number;
  /** Night lighting (H) and wet asphalt (X). */
  night: boolean;
  wet: boolean;
  /** The open world's weather: auto (the city's own, by its clock) or one held; a guest's is the room's. */
  weather: WeatherChoice;
  /** The race's sky picture: auto (by FX tier: none on minimal and off), on or off. */
  sky: SkyMode;
  deformMode: "shape" | "lattice";
  phase: CrashPhase;
  timeScale: number;
  userTimeScale: number | null;
  /** What the time setting comes to when that is not what it says: the speed really reached, or why it does not hold here. */
  timeNote: string | null;
  elapsed: number;
  speedA: number;
  speedB: number;
  closingKph: number;
  impactKph: number | null;
  eta: number;
  cageCount: number;
  sensorCount: number;
  squash: number;
  buckle: number;
  fxDensity: number;
  carCount: number;
  /** How many cars Previous / Next reach while watching (the sandbox's cars; in a race the racers still on track and Auto): Previous / Next show for two or more. */
  watchTargets: number;
  speedMin: number;
  speedMax: number;
  traceSamples: number;
  wallGap: number;
  compactStage: CompactStage;
  fps: number;
  captureTrace: boolean;
  derby: boolean;
  derbyWinner: string | null;
  /** How the derby was won: last car standing (wreck / count-out) or top score at the time limit. */
  derbyDecided: "wreck" | "countout" | "time" | null;
  /** Derby match time (s), negative before the green light (`startLights`); null with no match running. */
  derbyTime: number | null;
  /** The derby driver's gauge (speed, gear, boost; `racer` null); null unless driving a derby car. */
  derbyView: RaceView | null;
  /** The fleet driver's wreck state (`wheelsOff`, `canReset`) outside a race and a derby; null unless driving a sandbox car. Only the reset controls' glow reads it. */
  fleetView: RaceView | null;
  /** `id` is the car index; `watched` marks the car the camera follows or drives; `clock` is seconds to a count-out. */
  derbyBoard: { id: number; name: string; score: number; alive: boolean; out: boolean; clock: number; watched: boolean }[];
  /** Race scene state for the HUD; null outside race mode. */
  race: RaceHud | null;
  seat: "global" | "follow" | "drive";
  /** The trip out of the car (offline free play only), null where it is not offered: `out` is he is on foot, `prompt` what the control does now or why it just refused. */
  foot: FootHud | null;
  /** What the eye is on in the open world, null while it rests on nothing and in every other scene: the look-at panel. */
  lookAt: LookAtHud | null;
  /** What the people nearest the eye think, nearest first; null while `showThoughts` is off and outside the open world, as `mind` and `society` are with their switches. */
  heads: HeadHud[] | null;
  /** The mind of whoever is aimed at or stands beside the player; null for nobody. */
  mind: MindHud | null;
  society: SocietyHud | null;
  /** Whom a name in those two panels belongs to; null while both are off. */
  people: PeopleByName | null;
  /** The patrol cars chasing the player's car in the open world and the bust hold they have run (the pursuit strip, as Survival shows it), null while none chases it and in every other scene. */
  bust: ChaseHud | null;
  /** The open world's clock in whole game minutes since midnight (0 to 1439), in steps of five; null in every other scene and before its first frame. */
  gameMinute: number | null;
  /** What there is to find in the open world, who plays in it and the place he has picked; null in every other scene and before its first frame. */
  city: CityHud | null;
  /** What the pirate radio tells just now, while the player hears it and it shows. */
  onAir: FootHud["said"];
  /** The open world's camera is off watching others, as the player's own doing or as his car's last view. */
  watching: boolean;
  /** The tether (a fire, retract and cut on a touch screen), null where it is not on offer. */
  tether: TetherHud | null;
  /** The radio of the car he sits in, whose owner had it on: on or off; null without one. */
  radio: "on" | "off" | null;
  boost: number;
  /** The seat's slide while driving, `NO_DRIFT` otherwise: the free-drive boost bar's charge cue (a race and a derby read `RaceView.drift`). */
  drift: DriftView;
  view: "third" | "far" | "first";
  /** The followed (not driven) car's camera (View cycles it); null unless following a car off the rigs. */
  cam: SpecView | null;
  /** Connected gamepad label ("Xbox controller", …), null when none. */
  pad: string | null;
  /** The connected gamepad's family (what its face buttons are called), null when none. */
  padFamily: PadFamily | null;
  /** The connected gamepad's buttons are readable (the standard mapping); false: only its sticks are, so no button hint applies. */
  padMapped: boolean;
  /** Arcade (0) ↔ realistic (1) handling and damage. */
  realism: number;
  /** Gamepad rumble on hits, hard landings and slides (a setting; on by default). */
  rumble: boolean;
  /** The radial zoom blur at the screen's edge while the car the view follows, driven or watched, boosts (a setting; on by default). */
  boostZoom: boolean;
  /** The turns ahead called in a race and a Survival run (a setting; on by default). */
  showTurns: boolean;
  /** FX Ultra, and High on a desktop, on WebGPU: paint, chrome and glass mirror the street round the car (a setting; on by default). */
  reflections: boolean;
  /** FX Ultra on WebGPU, Wet on: puddles stand on the pavement (a setting; on by default). */
  puddles: boolean;
  /** What draws the game (a setting; WebGL by default): under WebGPU the settings of what only it draws are on screen. */
  renderer: RendererKind;
  /** Why WebGPU cannot be picked, null while nothing says it cannot. */
  webgpuRefused: string | null;
  /** The player's car type (slot 0; every car in the Stack): a `DRIVER_CARS` id. */
  playerCar: string;
  /** Mouse look (pointer lock) is on. */
  mouseLook: boolean;
  /** The debug panel's sliders (`KNOBS`: the camera's, keyed `cam.<path>`, and the epicenter activation's, `epi.<name>`). */
} & CityLook & Record<KnobId, number>;

/** The stroke slider reads out at 56 km/h, the NCAP full-frontal barrier speed. */
const STROKE_REF_MPS = 56 / 3.6;

/** Dynamic crush stroke (m) of a 56 km/h barrier hit at this squash (`crushStroke`). */
export function strokeAt56(squash: number): number {
  return crushStroke(STROKE_REF_MPS, squash);
}

/** Squash whose 56 km/h stroke is `m` metres (`crushStroke` is affine in squash). */
export function squashForStroke(m: number): number {
  const s0 = crushStroke(STROKE_REF_MPS, 0);
  return (m - s0) / (crushStroke(STROKE_REF_MPS, 1) - s0);
}

/** The Stroke slider's domain in metres at 56 km/h, around the measured realistic band (docs/CRUSH_CALIBRATION.md §0). */
export const STROKE_RANGE_M = { min: 0.4, max: 0.75 } as const;

/**
 * Knob domains; the engine setters clamp to the same bounds, and so does the share URL. Squash is the Stroke
 * slider's range; buckle only sizes the skin wrinkle, so it keeps the full range; realism is the arcade (0)
 * ↔ realistic (1) axis (`HANDLING.realism`). `speed` is the spawn speed (m/s), `fxDensity` the particle
 * density slider and `timeScale` the fixed slow-mo scale.
 */
export const KNOB_RANGES = {
  squash: { min: squashForStroke(STROKE_RANGE_M.min), max: squashForStroke(STROKE_RANGE_M.max) },
  buckle: { min: 0, max: 1 },
  realism: { min: 0, max: 1 },
  speed: { min: 0, max: 48 },
  fxDensity: { min: 0, max: 1.2 },
  cel: { min: 0, max: 1 },
  psky: { min: 0, max: 1 },
  dots: { min: 0, max: 1 },
  hatch: { min: 0, max: 1 },
  rim: { min: 0, max: 1 },
  material: { min: 0, max: 2 },
  contour: { min: 0, max: 2 },
  candy: { min: 0, max: 2 },
  timeScale: { min: 0.02, max: 10 },
  musicVolume: { min: 0, max: 1 },
  engineVolume: { min: 0, max: 1 },
  tyreVolume: { min: 0, max: 1 },
  crashVolume: { min: 0, max: 1 },
  glassVolume: { min: 0, max: 1 },
  worldVolume: { min: 0, max: 1 },
  uiVolume: { min: 0, max: 1 },
} as const;

export const INITIAL_HUD: CrashHudState = {
  playing: true,
  looping: true,
  showRig: false,
  showParticles: false,
  showTrackDebug: false,
  showLastTen: isLocalHost(globalThis.location?.hostname ?? ""),
  lastTenPresses: 0,
  showThoughts: false,
  showSociety: false,
  peopleStat: -1,
  showBarrier: false,
  showBalls: false,
  showRamps: false,
  showCompactor: false,
  showPistons: false,
  pistons: { selected: 0, speedKph: PISTON_SHOT.speedKph, massKg: PISTON_SHOT.massKg, hardness: 1, holdCar: false, hopSeconds: PISTON_SHOT.hopSeconds, hopSynced: true, busy: false, energyKj: 0, ebsKph: 0 },
  showDoors: false,
  doors: { side: 1, kph: 12, kg: 300, open: false, busy: false, energyJ: 0, shot: null },
  range: null,
  minigame: null,
  showCorkscrew: false,
  stack: null,
  lab: null,
  garage: null,
  showcase: false,
  openworld: false,
  pendingScene: null,
  inRoom: false,
  isGuest: false,
  autoRotate: true,
  autoSlomo: true,
  audioOn: false,
  musicVolume: DEFAULT_VOLUMES.music,
  engineVolume: DEFAULT_VOLUMES.engines,
  tyreVolume: DEFAULT_VOLUMES.tyres,
  crashVolume: DEFAULT_VOLUMES.crashes,
  glassVolume: DEFAULT_VOLUMES.glass,
  worldVolume: DEFAULT_VOLUMES.world,
  uiVolume: DEFAULT_VOLUMES.interface,
  trackSerial: 0,
  nowPlaying: "",
  fxTier: "minimal",
  fxAuto: true,
  fxLoading: false,
  drawDistance: "auto",
  renderScale: "auto",
  shadowQuality: "auto",
  viewFar: 180,
  pixelRatio: 1,
  shadowMap: SHADOW_LEVELS.auto.map,
  celLook: null,
  proceduralSky: 0.4,
  halftone: null,
  hatching: null,
  rimLight: null,
  minds: null,
  speech: false,
  speechPhase: "off",
  speechMegabytes: 0,
  materialStrength: 1,
  contourStrength: DEFAULT_CONTOUR_STRENGTH,
  candyStrength: 1,
  night: false,
  wet: false,
  weather: "auto",
  sky: "auto",
  deformMode: "shape",
  phase: "approach",
  timeScale: 1,
  userTimeScale: null,
  timeNote: null,
  elapsed: 0,
  speedA: 0,
  speedB: 0,
  closingKph: 0,
  impactKph: null,
  eta: 0,
  cageCount: 16,
  sensorCount: 20,
  squash: DEFAULT_SQUASH,
  buckle: DEFAULT_BUCKLE,
  fxDensity: 0.7,
  carCount: 5,
  watchTargets: 5,
  speedMin: 10,
  speedMax: 32,
  traceSamples: 0,
  wallGap: 0,
  compactStage: "open",
  fps: 0,
  captureTrace: false,
  derby: false,
  derbyWinner: null,
  derbyDecided: null,
  derbyTime: null,
  derbyView: null,
  fleetView: null,
  derbyBoard: [],
  race: null,
  seat: "global",
  foot: null,
  lookAt: null,
  heads: null,
  mind: null,
  society: null,
  people: null,
  bust: null,
  gameMinute: null,
  city: null,
  compass: null,
  compassFriends: false,
  minimap: null,
  northUp: false,
  onAir: null,
  watching: false,
  tether: null,
  radio: null,
  boost: 1,
  drift: NO_DRIFT,
  view: "third",
  cam: null,
  pad: null,
  padFamily: null,
  padMapped: true,
  realism: DEFAULT_REALISM,
  rumble: true,
  boostZoom: true,
  showTurns: true,
  reflections: true,
  puddles: true,
  renderer: RENDERER.webgl,
  webgpuRefused: null,
  playerCar: DRIVER_CARS[0]!.id,
  mouseLook: false,
  ...KNOB_DEFAULTS,
};

/** The HUD's read model: the engine publishes a fresh snapshot, the UI subscribes. CrashLab makes one per engine. */
export class HudStore {
  private snapshot: CrashHudState = INITIAL_HUD;
  private readonly listeners = new Set<() => void>();

  readonly get = (): CrashHudState => this.snapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** The engine's snapshot, taken as the new one only where it differs: what is equal to what was published stays the same object, and a snapshot equal throughout is not published at all (nothing re-renders). */
  publish(next: CrashHudState): void {
    const kept = reconcile(this.snapshot, next);
    if (kept === this.snapshot) return;
    this.snapshot = kept;
    for (const listener of this.listeners) listener();
  }
}
