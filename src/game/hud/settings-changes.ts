import { KNOBS, type KnobId } from "./knobs.ts";
import { INITIAL_HUD, type CrashHudState } from "./hud-store.ts";
import { RENDERER } from "../kernel/renderer-kind.ts";

/** The settings menu's sections (`HudSections`). */
export type SectionId = "playback" | "audio" | "driving" | "tuning" | "debug";

const D = INITIAL_HUD;

/** Whether the Cars and Spawn rows are on screen: the other scenes set their cars up themselves. */
export function fleetLaunched(s: CrashHudState): boolean {
  return !s.race && !s.derby && !s.showCompactor && !s.showPistons && !s.showDoors && !s.stack && !s.range;
}

/** Whether the settings of what only WebGPU draws are on screen. */
export function drawnByWebGpu(s: CrashHudState): boolean {
  return s.renderer === RENDERER.webgpu;
}

/** Whether the scene in play has weather: the city, a race course, the derby. */
export function hasWeather(s: CrashHudState): boolean {
  return s.openworld || s.derby || s.race !== null;
}

type Setting = {
  section: SectionId;
  label: string;
  /** The HUD fields the setting owns, at their defaults: it is changed when any of them differs, and a reset puts exactly these back. */
  defaults: Partial<CrashHudState>;
  /** Not on screen (so never counted) when false. */
  shown?: (s: CrashHudState) => boolean;
};

/** The menu's settings but the camera sliders, in menu order. Auto FX, Auto cel and Auto time scale are the defaults. */
const BASE_SETTINGS = {
  loop: { section: "playback", label: "Loop", defaults: { looping: D.looping } },
  slomo: { section: "playback", label: "Slow-mo", defaults: { autoSlomo: D.autoSlomo } },
  orbit: { section: "playback", label: "Orbit", defaults: { autoRotate: D.autoRotate } },
  night: { section: "playback", label: "Night", defaults: { night: D.night } },
  wet: { section: "playback", label: "Wet", defaults: { wet: D.wet } },
  weather: { section: "playback", label: "Weather", defaults: { weather: D.weather }, shown: hasWeather },
  bzoom: { section: "playback", label: "Boost zoom", defaults: { boostZoom: D.boostZoom } },
  renderer: { section: "playback", label: "Renderer", defaults: { renderer: D.renderer } },
  refl: { section: "playback", label: "Reflections", defaults: { reflections: D.reflections }, shown: drawnByWebGpu },
  puddle: { section: "playback", label: "Puddles", defaults: { puddles: D.puddles }, shown: drawnByWebGpu },
  sky: { section: "playback", label: "Sky", defaults: { sky: D.sky } },
  fx: { section: "playback", label: "FX", defaults: { fxAuto: true } },
  cel: { section: "playback", label: "Cel look", defaults: { celLook: D.celLook } },
  psky: { section: "playback", label: "Procedural sky", defaults: { proceduralSky: D.proceduralSky } },
  halftone: { section: "playback", label: "Halftone", defaults: { halftone: D.halftone } },
  hatch: { section: "playback", label: "Hatching", defaults: { hatching: D.hatching } },
  rim: { section: "playback", label: "Rim light", defaults: { rimLight: D.rimLight } },
  minds: { section: "playback", label: "Minds", defaults: { minds: D.minds } },
  speech: { section: "playback", label: "Voices", defaults: { speech: D.speech } },
  compass: { section: "playback", label: "Compass", defaults: { compass: D.compass }, shown: (s) => s.openworld },
  compassFriends: { section: "playback", label: "Friends on the compass", defaults: { compassFriends: D.compassFriends }, shown: (s) => s.openworld },
  minimap: { section: "playback", label: "Minimap", defaults: { minimap: D.minimap }, shown: (s) => s.openworld },
  northUp: { section: "playback", label: "North up", defaults: { northUp: D.northUp }, shown: (s) => s.openworld },
  materials: { section: "playback", label: "Material strength", defaults: { materialStrength: D.materialStrength } },
  candy: { section: "playback", label: "Candy paint", defaults: { candyStrength: D.candyStrength } },
  contours: { section: "playback", label: "Car contour", defaults: { contourStrength: D.contourStrength } },
  ts: { section: "playback", label: "Time scale", defaults: { userTimeScale: D.userTimeScale } },
  audio: { section: "audio", label: "Audio", defaults: { audioOn: D.audioOn } },
  music: { section: "audio", label: "Music volume", defaults: { musicVolume: D.musicVolume } },
  engines: { section: "audio", label: "Engine volume", defaults: { engineVolume: D.engineVolume } },
  tyreSound: { section: "audio", label: "Tire volume", defaults: { tyreVolume: D.tyreVolume } },
  crashes: { section: "audio", label: "Crash volume", defaults: { crashVolume: D.crashVolume } },
  glass: { section: "audio", label: "Glass volume", defaults: { glassVolume: D.glassVolume } },
  world: { section: "audio", label: "World volume", defaults: { worldVolume: D.worldVolume } },
  interface: { section: "audio", label: "Interface volume", defaults: { uiVolume: D.uiVolume } },
  car: { section: "driving", label: "Car", defaults: { playerCar: D.playerCar } },
  realism: { section: "driving", label: "Realism", defaults: { realism: D.realism } },
  rumble: { section: "driving", label: "Rumble", defaults: { rumble: D.rumble } },
  turns: { section: "driving", label: "Turns ahead", defaults: { showTurns: D.showTurns } },
  cars: { section: "tuning", label: "Cars", defaults: { carCount: D.carCount }, shown: fleetLaunched },
  spawn: { section: "tuning", label: "Spawn speed", defaults: { speedMin: D.speedMin, speedMax: D.speedMax }, shown: fleetLaunched },
  stroke: { section: "tuning", label: "Crush stroke", defaults: { squash: D.squash } },
  wrinkle: { section: "tuning", label: "Panel wrinkle", defaults: { buckle: D.buckle } },
  fxd: { section: "tuning", label: "Particle density", defaults: { fxDensity: D.fxDensity } },
  deform: { section: "tuning", label: "Solver", defaults: { deformMode: D.deformMode } },
  rig: { section: "debug", label: "Rig", defaults: { showRig: D.showRig } },
  particles: { section: "debug", label: "Particles", defaults: { showParticles: D.showParticles } },
  capture: { section: "debug", label: "Capture", defaults: { captureTrace: D.captureTrace } },
  trackDebug: { section: "debug", label: "Track", defaults: { showTrackDebug: D.showTrackDebug } },
  lastTen: { section: "debug", label: "Last 10 s", defaults: { showLastTen: D.showLastTen } },
  thoughts: { section: "debug", label: "Thoughts", defaults: { showThoughts: D.showThoughts } },
  society: { section: "debug", label: "Society", defaults: { showSociety: D.showSociety } },
  most: { section: "debug", label: "Most", defaults: { peopleStat: D.peopleStat }, shown: (s) => s.openworld && s.showSociety },
} as const satisfies Record<string, Setting>;

/** One setting per Debug slider (`KNOBS`), under the knob's own id: its HUD field is the one at its default. The cast holds: a row per `KnobId` (pinned by test). */
const CAMERA_SETTINGS = {} as Record<KnobId, Setting>;
for (const k of KNOBS) CAMERA_SETTINGS[k.id] = { section: "debug", label: k.group === "Epicenter" ? `Epicenter ${k.label}` : `Camera ${k.group.toLowerCase()} ${k.label}`, defaults: { [k.id]: D[k.id] } };
// The epicenter's on/off is the Activation row beside Solver (Cars & crash), listed and counted there, not among the Debug views' sliders (whose first row is the same knob).
const ACTIVATION_KNOB: KnobId = "epi.on";
CAMERA_SETTINGS[ACTIVATION_KNOB] = { section: "tuning", label: "Activation", defaults: { [ACTIVATION_KNOB]: D[ACTIVATION_KNOB] } };

export const SETTINGS: typeof BASE_SETTINGS & Record<KnobId, Setting> = { ...BASE_SETTINGS, ...CAMERA_SETTINGS };
export type SettingId = keyof typeof SETTINGS;
export const SETTING_IDS = Object.keys(SETTINGS) as SettingId[];

/** Numbers differ at the precision the share URL keeps (4 decimals), so a slider dragged back onto its default is unchanged. */
function differs(a: unknown, b: unknown): boolean {
  return typeof a === "number" && typeof b === "number" ? Math.round(a * 1e4) !== Math.round(b * 1e4) : a !== b;
}

/** Whether setting `id` differs from its default. */
export function isChanged(s: CrashHudState, id: SettingId): boolean {
  const { defaults, shown } = SETTINGS[id] as Setting;
  if (shown && !shown(s)) return false;
  return Object.entries(defaults).some(([k, v]) => differs(s[k as keyof CrashHudState], v));
}

/** The settings of `section` (all when omitted) that differ from their defaults, in menu order. */
export function changedSettings(s: CrashHudState, section?: SectionId): SettingId[] {
  return SETTING_IDS.filter((id) => (section === undefined || SETTINGS[id].section === section) && isChanged(s, id));
}
