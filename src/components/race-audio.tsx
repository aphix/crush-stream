import { Choice, Stepper } from "@/components/race-rows";
import { useStation } from "@/components/use-station";
import type { AudioLevels } from "@/game/hud/audio-levels";
import { KNOB_RANGES } from "@/game/hud/hud-store";

/** One pad or arrow press moves a volume by this much (the settings panel's sliders step 0.01). */
const VOLUME_STEP = 0.05;

const percent = (value: number): string => `${Math.round(value * 100)}%`;

/** Audio on/off, the radio station (with the sound on) and the seven volumes (music, engines, tyres, crashes, glass, world, interface) as rows of a race menu: the modal covers the settings panel, so the sound is set here. */
export function AudioRows({ audio }: { audio: AudioLevels }) {
  const { station, setStation } = useStation();
  return (
    <>
      <Choice label="Sound" off="Off" on="On" value={audio.on} onSet={audio.onToggle} />
      {audio.on && <Choice label="Radio" off="High Energy" on="Calm" value={station === "calm"} onSet={(calm) => setStation(calm ? "calm" : "high")} />}
      <Stepper label="Music" value={audio.music} min={KNOB_RANGES.musicVolume.min} max={KNOB_RANGES.musicVolume.max} step={VOLUME_STEP} shown={percent(audio.music)} slider onSet={audio.onMusic} />
      <Stepper label="Engines" value={audio.engines} min={KNOB_RANGES.engineVolume.min} max={KNOB_RANGES.engineVolume.max} step={VOLUME_STEP} shown={percent(audio.engines)} slider onSet={audio.onEngines} />
      <Stepper label="Tyres" value={audio.tyres} min={KNOB_RANGES.tyreVolume.min} max={KNOB_RANGES.tyreVolume.max} step={VOLUME_STEP} shown={percent(audio.tyres)} slider onSet={audio.onTyres} />
      <Stepper label="Crashes" value={audio.crashes} min={KNOB_RANGES.crashVolume.min} max={KNOB_RANGES.crashVolume.max} step={VOLUME_STEP} shown={percent(audio.crashes)} slider onSet={audio.onCrashes} />
      <Stepper label="Glass" value={audio.glass} min={KNOB_RANGES.glassVolume.min} max={KNOB_RANGES.glassVolume.max} step={VOLUME_STEP} shown={percent(audio.glass)} slider onSet={audio.onGlass} />
      <Stepper label="World" value={audio.world} min={KNOB_RANGES.worldVolume.min} max={KNOB_RANGES.worldVolume.max} step={VOLUME_STEP} shown={percent(audio.world)} slider onSet={audio.onWorld} />
      <Stepper label="Interface" value={audio.interface} min={KNOB_RANGES.uiVolume.min} max={KNOB_RANGES.uiVolume.max} step={VOLUME_STEP} shown={percent(audio.interface)} slider onSet={audio.onInterface} />
    </>
  );
}
