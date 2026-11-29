import type { CrashHudState } from "./hud-store.ts";

/** The engine's sound setters: the one place audio on/off and the seven volumes are written, whichever menu asks. */
export interface AudioSetters {
  toggleAudio(): void;
  setMusicVolume(value: number): void;
  setEngineVolume(value: number): void;
  setTyreVolume(value: number): void;
  setCrashVolume(value: number): void;
  setGlassVolume(value: number): void;
  setWorldVolume(value: number): void;
  setUiVolume(value: number): void;
}

/** The sound settings a menu shows: the HUD's values, and the calls that change them. */
export interface AudioLevels {
  on: boolean;
  music: number;
  engines: number;
  tyres: number;
  crashes: number;
  glass: number;
  world: number;
  interface: number;
  onToggle: () => void;
  onMusic: (value: number) => void;
  onEngines: (value: number) => void;
  onTyres: (value: number) => void;
  onCrashes: (value: number) => void;
  onGlass: (value: number) => void;
  onWorld: (value: number) => void;
  onInterface: (value: number) => void;
}

/** The sound settings as the race menus and the settings panel's Audio section both read and write them. */
export function audioLevels(state: Pick<CrashHudState, "audioOn" | "musicVolume" | "engineVolume" | "tyreVolume" | "crashVolume" | "glassVolume" | "worldVolume" | "uiVolume">, engine: { current: AudioSetters | null }): AudioLevels {
  return {
    on: state.audioOn,
    music: state.musicVolume,
    engines: state.engineVolume,
    tyres: state.tyreVolume,
    crashes: state.crashVolume,
    glass: state.glassVolume,
    world: state.worldVolume,
    interface: state.uiVolume,
    onToggle: () => engine.current?.toggleAudio(),
    onMusic: (value) => engine.current?.setMusicVolume(value),
    onEngines: (value) => engine.current?.setEngineVolume(value),
    onTyres: (value) => engine.current?.setTyreVolume(value),
    onCrashes: (value) => engine.current?.setCrashVolume(value),
    onGlass: (value) => engine.current?.setGlassVolume(value),
    onWorld: (value) => engine.current?.setWorldVolume(value),
    onInterface: (value) => engine.current?.setUiVolume(value),
  };
}
