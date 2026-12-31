import { memo, useEffect, useState, type ReactNode } from "react";
import {
  ArrowUp,
  Braces,
  Bug,
  ChevronDown,
  CircleDashed,
  ClipboardCopy,
  CornerUpRight,
  CloudRain,
  MessageCircle,
  Moon,
  Orbit,
  Repeat,
  Route,
  Spline,
  Timer,
  Undo2,
  Users,
  Vibrate,
  VibrateOff,
  Volume2,
  VolumeX,
  Droplets,
  History,
  Sparkles,
  Zap,
} from "lucide-react";
import type { HudProps } from "@/components/hud";
import { ControlsSection } from "@/components/controls-section";
import { LookRows } from "@/components/hud-look-rows";
import { Sheet } from "@/components/sheet";
import { useCoarsePointer } from "@/components/use-coarse-pointer";
import { sameSettings } from "@/game/hud/hud-readout";
import { captureSubmitShown } from "@/game/hud/submit-rules";
import { copyText } from "@/lib/clipboard";
import { sendSubmission, type Parcel } from "@/lib/submissions/status";
import { ChangedDot, FIELD, NumberField, RangeRow, SEGMENT, TRACK } from "@/components/hud-controls";
import type { CrashEngine } from "@/game/engine/engine";
import { SETTING_KEY } from "@/game/engine/constants";
import { KNOBS } from "@/game/hud/knobs";
import { SUBSECTION_OPEN, SUBSECTION_STORAGE_KEY, subsectionOf, type DebugSubsection } from "@/game/hud/debug-subsections";
import { activeCameraPreset, CAMERA_PRESETS, cameraPresetValues } from "@/game/hud/camera-presets";
import { DRIVER_CARS } from "@/game/match/types";
import { Button } from "@/components/ui/button";
import { WEATHER_CHOICES } from "@/game/world/openworld/weather";
import { FX_TIERS } from "@/game/present/engine-post";
import { SKY_MODES } from "@/game/present/sky-dome";
import { INITIAL_HUD, KNOB_RANGES, STROKE_RANGE_M, squashForStroke, strokeAt56 } from "@/game/hud/hud-store";
import { changedSettings, drawnByWebGpu, fleetLaunched, hasWeather, isChanged, SETTINGS, type SectionId, type SettingId } from "@/game/hud/settings-changes";
import { audioLevels } from "@/game/hud/audio-levels";
import { useStoredString } from "@/components/use-stored-string";
import { VoiceDevicePickers } from "@/components/voice-device-pickers";
import { useDriver } from "@/components/use-driver";
import { QualityRows, RendererRow } from "@/components/quality-rows";
import { useQualityPrefs } from "@/components/use-quality";
import { StationRow } from "@/components/station-row";
import { cn } from "@/lib/utils";

/** The storage key of the open sections: the menu reads it to know whether any is open (`HudSections` writes it). */
const HUD_SECTIONS_KEY = "crush.hud.sections";

/** The accordion's sections: the settings' own plus the touch-only Controls (the scheme, left-handed, tilt). */
type AccordionId = SectionId | "controls";

/**
 * The settings accordion. On a desktop it is the panel in the HUD grid's `settings` area. Given `onClose` (on touch, and from the Pause card everywhere) it is a docked
 * `Sheet` (right half on a phone on its side, bottom 70 % upright) so a slider's effect shows beside it; the sheet owns Back and the
 * scroll, and Controls is its first section.
 */
function HudSectionsView({ onClose, ...props }: HudProps & { onClose?: () => void }) {
  const touch = useCoarsePointer();
  // Every section starts closed: the 3D view comes first, settings are a click away.
  const [stored, setStored] = useStoredString(HUD_SECTIONS_KEY, "", "");
  const openIds = stored.split(",").filter(Boolean);
  const fold = (id: AccordionId) => ({
    id,
    open: openIds.includes(id),
    onToggle: (open: boolean) => {
      if (open !== openIds.includes(id)) setStored((open ? [...openIds, id] : openIds.filter((s) => s !== id)).join(","));
    },
  });
  const section = (id: SectionId) => ({ ...fold(id), changed: changedSettings(props.state, id), engine: props.engine });
  const sheeted = onClose !== undefined;
  const accordion = (
    <div
      className={sheeted ? "min-w-0 divide-y divide-border pr-2" : "hud-panel hud-settings pointer-events-auto divide-y divide-border self-end overflow-y-auto idle:hidden"}
      style={sheeted ? undefined : { gridArea: "settings" }}
    >
      {touch ? (
        <Section {...fold("controls")} changed={[]} engine={props.engine} title="Controls">
          <ControlsSection />
        </Section>
      ) : null}
      <Section {...section("playback")} title="Playback">
        <PlaybackSection {...props} />
      </Section>
      <Section {...section("audio")} title="Audio">
        <AudioSection {...props} />
      </Section>
      <Section {...section("driving")} title="Driving">
        <DrivingSection {...props} />
      </Section>
      <Section {...section("tuning")} title="Cars & crash">
        <TuningSection {...props} />
      </Section>
      <Section {...section("debug")} title="Debug views">
        <DebugSection {...props} />
      </Section>
    </div>
  );
  return sheeted ? (
    <Sheet edge="dock" title="Settings" onClose={onClose}>
      {accordion}
    </Sheet>
  ) : (
    accordion
  );
}

/** The accordion is rendered again when what it reads changes, not as the sim's readouts do (`HUD_READOUT`); its `onClose` only ever closes the sheet it is in. */
export const HudSections = memo(
  HudSectionsView,
  (before, after) => before.engine === after.engine && before.onlineShown === after.onlineShown && (before.onClose === undefined) === (after.onClose === undefined) && sameSettings(before.state, after.state),
);

/**
 * One section: its header counts the settings changed from their defaults, and a row of reset chips undoes each on its
 * own (the Defaults button resets them all).
 */
function Section({ id, title, changed, engine, open, onToggle, children }: { id: AccordionId; title: string; changed: SettingId[]; engine: HudProps["engine"]; open: boolean; onToggle: (open: boolean) => void; children: ReactNode }) {
  const driver = useDriver();
  const quality = useQualityPrefs();
  return (
    <details open={open} onToggle={(e) => onToggle(e.currentTarget.open)} className="group">
      <summary
        data-hud-section={id}
        className="flex h-11 w-full cursor-pointer list-none select-none items-center justify-between rounded-lg px-2 font-display text-xs font-medium uppercase tracking-[0.16em] text-muted transition-colors duration-[var(--motion-quick)] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-open:text-fg pointer-fine:h-8 [&::-webkit-details-marker]:hidden"
      >
        <span className="flex items-center gap-2">
          {title}
          {changed.length > 0 ? (
            <span
              data-changed-count={changed.length}
              aria-label={`${changed.length} changed from the default`}
              className="rounded-sm bg-accent px-1 tracking-normal text-accent-fg tabular-nums"
            >
              {changed.length}
            </span>
          ) : null}
        </span>
        <ChevronDown className="size-4 transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)] group-open:rotate-180" />
      </summary>
      {open ? (
        <div className="space-y-1.5 px-2 pb-2">
          {changed.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Changed settings">
              <span className="hud-label w-12 shrink-0">Changed</span>
              {changed.map((s) => (
                <Button
                  key={s}
                  variant="ghost"
                  className="h-11 gap-1 px-1.5 text-xs pointer-fine:h-8"
                  aria-label={`Reset ${SETTINGS[s].label} to its default`}
                  onClick={() => {
                    if (s === "car") driver.setCar(INITIAL_HUD.playerCar);
                    if (s === SETTING_KEY.renderer) quality.setRenderer(INITIAL_HUD.renderer);
                    engine.current?.resetSetting(s);
                  }}
                >
                  <Undo2 className="size-3.5" />
                  {SETTINGS[s].label}
                </Button>
              ))}
            </div>
          ) : null}
          {children}
        </div>
      ) : null}
    </details>
  );
}

/** On/off chip: filled when on, like every other toggle in the HUD; a dot at its end when it differs from its default. */
function Toggle({ on, label, onClick, changed, children }: { on: boolean; label: string; onClick: () => void; changed: boolean; children: ReactNode }) {
  return (
    <Button
      onClick={onClick}
      variant={on ? "default" : "ghost"}
      aria-pressed={on}
      aria-label={label}
      className="h-11 min-w-0 justify-start gap-1.5 px-1.5 text-xs pointer-fine:h-8"
    >
      {children}
      <ChangedDot on={changed} className="ml-auto size-1.5 shrink-0 rounded-full bg-current" />
    </Button>
  );
}

function PlaybackSection({ state, engine }: HudProps) {
  const ch = (id: SettingId) => isChanged(state, id);
  const [scaleText, setScaleText] = useState("");
  useEffect(() => {
    setScaleText(state.userTimeScale == null ? "" : String(state.userTimeScale));
  }, [state.userTimeScale]);

  return (
    <>
      <div className="grid grid-cols-3 gap-1">
        <Toggle on={state.looping} changed={ch("loop")} label="Toggle loop" onClick={() => engine.current?.toggleLoop()}>
          <Repeat />
          Loop
        </Toggle>
        <Toggle on={state.autoSlomo} changed={ch("slomo")} label="Toggle impact slow-motion" onClick={() => engine.current?.toggleSlomo()}>
          <Timer />
          Slow-mo
        </Toggle>
        <Toggle on={state.autoRotate} changed={ch("orbit")} label="Toggle camera auto-rotate" onClick={() => engine.current?.toggleOrbit()}>
          <Orbit />
          Orbit
        </Toggle>
        <Toggle on={state.night} changed={ch("night")} label="Toggle night lighting" onClick={() => engine.current?.setNight(!state.night)}>
          <Moon />
          Night
        </Toggle>
        <Toggle on={state.wet} changed={ch("wet")} label="Toggle wet asphalt" onClick={() => engine.current?.setWet(!state.wet)}>
          <CloudRain />
          Wet
        </Toggle>
        <Toggle on={state.boostZoom} changed={ch("bzoom")} label="Toggle boost zoom blur" onClick={() => engine.current?.setBoostZoom(!state.boostZoom)}>
          <Zap />
          Boost zoom
        </Toggle>
      </div>
      {hasWeather(state) ? (
        <div className="flex items-center gap-2" title="Auto is the city's own weather, clear on a course; in a room everybody has the host's">
          <span className="hud-label relative w-12 shrink-0">
            Weather
            <ChangedDot on={ch("weather")} />
          </span>
          <div className={cn(TRACK, "grid-cols-4")} role="group" aria-label="Weather">
            {WEATHER_CHOICES.map((choice) => (
              <Button
                key={choice}
                className={cn(SEGMENT, "capitalize")}
                variant={state.weather === choice ? "default" : "ghost"}
                aria-pressed={state.weather === choice}
                aria-label={`Weather ${choice}`}
                onClick={() => engine.current?.setWeather(choice)}
              >
                {choice}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      <RendererRow state={state} engine={engine} />
      {drawnByWebGpu(state) ? (
        <div className="flex items-center gap-2" title="Drawn on WebGPU alone: reflections on FX high and ultra, puddles on ultra">
          <span className="hud-label w-12 shrink-0">Street</span>
          <div className="grid flex-1 grid-cols-2 gap-1">
            <Toggle on={state.reflections} changed={ch("refl")} label="Toggle street reflections on the cars" onClick={() => engine.current?.setReflections(!state.reflections)}>
              <Sparkles />
              Reflections
            </Toggle>
            <Toggle on={state.puddles} changed={ch("puddle")} label="Toggle puddles on wet pavement" onClick={() => engine.current?.setPuddles(!state.puddles)}>
              <Droplets />
              Puddles
            </Toggle>
          </div>
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        <span className="hud-label relative w-12 shrink-0">
          FX
          <ChangedDot on={ch("fx")} />
        </span>
        <div className={cn(TRACK, "grid-cols-3")} role="group" aria-label="Cinematic FX quality">
          {FX_TIERS.map((tier) => (
            <Button
              key={tier}
              className={cn(SEGMENT, "capitalize")}
              variant={state.fxTier === tier ? "default" : "ghost"}
              aria-pressed={state.fxTier === tier}
              aria-label={`Cinematic FX ${tier}`}
              title={tier === "ultra" ? "Desktop GPU: HDRI daylight, soft shadows, PBR ground (about 3.5 MB, fetched on the first pick)" : undefined}
              disabled={tier === "ultra" && state.fxLoading}
              onClick={() => engine.current?.setFxTier(tier)}
            >
              {tier === "ultra" && state.fxLoading ? "loading…" : tier}
            </Button>
          ))}
          <Button
            className={SEGMENT}
            variant={state.fxAuto ? "default" : "ghost"}
            aria-pressed={state.fxAuto}
            aria-label="Cinematic FX automatic"
            title="Picks the tier from the frame rate"
            onClick={() => engine.current?.setFxAuto()}
          >
            Auto
          </Button>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span className="hud-label relative w-12 shrink-0">
          Sky
          <ChangedDot on={ch("sky")} />
        </span>
        <div className={cn(TRACK, "grid-cols-4")} role="group" aria-label="Sky picture">
          {SKY_MODES.map((mode) => (
            <Button
              key={mode}
              className={cn(SEGMENT, "capitalize")}
              variant={state.sky === mode ? "default" : "ghost"}
              aria-pressed={state.sky === mode}
              aria-label={`Sky ${mode}`}
              title={mode === "auto" ? "The sky the FX tier affords: none on minimal and off" : undefined}
              onClick={() => engine.current?.setSky(mode)}
            >
              {mode}
            </Button>
          ))}
        </div>
      </div>
      <QualityRows state={state} engine={engine} />
      {/* The cel look is part of the post chain: low / high only (minimal and off draw straight to the canvas). */}
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <RangeRow
            label="Cel"
            changed={ch("cel")}
            name="Cel look strength"
            title="Cel look held on at this strength; the scene-switch pulse still plays over it"
            value={state.celLook ?? 0}
            min={KNOB_RANGES.cel.min}
            max={KNOB_RANGES.cel.max}
            step={0.01}
            shown={state.celLook === null ? "auto" : `${Math.round(state.celLook * 100)}%`}
            disabled={state.fxTier === "off" || state.fxTier === "minimal"}
            onValue={(v) => engine.current?.setCelLook(v)}
          />
        </div>
        <Button
          className="h-11 shrink-0 px-2 text-xs pointer-fine:h-8"
          variant={state.celLook === null ? "default" : "ghost"}
          aria-pressed={state.celLook === null}
          aria-label="Cel look automatic"
          title="Cel look only during the scene-switch pulse"
          onClick={() => engine.current?.setCelLook(null)}
        >
          Auto
        </Button>
      </div>
      {state.fxTier === "off" || state.fxTier === "minimal" ? <p className="hud-label">Cel, dots and hatch need FX low, high or ultra</p> : null}
      <LookRows state={state} engine={engine} />
      <label className="flex items-center gap-2">
        <span className="hud-label relative w-12 shrink-0">
          Time
          <ChangedDot on={ch("ts")} />
        </span>
        <span className="flex-1 text-xs text-muted">{state.timeNote ?? "Fixed scale; clear for auto"}</span>
        <input
          type="text"
          inputMode="decimal"
          value={scaleText}
          placeholder="auto"
          onChange={(e) => {
            const raw = e.target.value;
            setScaleText(raw);
            if (raw.trim() === "") engine.current?.setTimeScale(null);
          }}
          onBlur={() => {
            if (scaleText.trim() === "") {
              engine.current?.setTimeScale(null);
              return;
            }
            const n = Number(scaleText);
            if (Number.isFinite(n)) engine.current?.setTimeScale(n);
            else setScaleText(state.userTimeScale == null ? "" : String(state.userTimeScale));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          aria-label="Typed time scale, clear for normal"
          className={FIELD}
        />
      </label>
    </>
  );
}

/** Audio on/off, the five volume sliders and the voice chat devices: the same `audioLevels` the race menus' Sound rows use. */
function AudioSection({ state, engine }: HudProps) {
  const ch = (id: SettingId) => isChanged(state, id);
  const audio = audioLevels(state, engine);
  return (
    <>
      <div className="grid grid-cols-3 gap-1">
        <Toggle on={audio.on} changed={ch("audio")} label="Toggle audio" onClick={audio.onToggle}>
          {audio.on ? <Volume2 /> : <VolumeX />}
          Audio
        </Toggle>
      </div>
      <RangeRow label="Music" name="Music volume" value={audio.music} min={KNOB_RANGES.musicVolume.min} max={KNOB_RANGES.musicVolume.max} step={0.01} digits={2} changed={ch("music")} onValue={audio.onMusic} />
      <RangeRow label="Engines" name="Engine volume" value={audio.engines} min={KNOB_RANGES.engineVolume.min} max={KNOB_RANGES.engineVolume.max} step={0.01} digits={2} changed={ch("engines")} onValue={audio.onEngines} />
      <RangeRow label="Tires" name="Tire volume" value={audio.tyres} min={KNOB_RANGES.tyreVolume.min} max={KNOB_RANGES.tyreVolume.max} step={0.01} digits={2} changed={ch("tyreSound")} onValue={audio.onTyres} />
      <RangeRow label="Crashes" name="Crash volume" value={audio.crashes} min={KNOB_RANGES.crashVolume.min} max={KNOB_RANGES.crashVolume.max} step={0.01} digits={2} changed={ch("crashes")} onValue={audio.onCrashes} />
      <RangeRow label="Glass" name="Glass volume" value={audio.glass} min={KNOB_RANGES.glassVolume.min} max={KNOB_RANGES.glassVolume.max} step={0.01} digits={2} changed={ch("glass")} onValue={audio.onGlass} />
      <RangeRow label="World" name="World volume" value={audio.world} min={KNOB_RANGES.worldVolume.min} max={KNOB_RANGES.worldVolume.max} step={0.01} digits={2} changed={ch("world")} onValue={audio.onWorld} />
      <RangeRow label="Interface" name="Interface volume" value={audio.interface} min={KNOB_RANGES.uiVolume.min} max={KNOB_RANGES.uiVolume.max} step={0.01} digits={2} changed={ch("interface")} onValue={audio.onInterface} />
      <StationRow />
      <VoiceDevicePickers engine={engine} />
    </>
  );
}

function TuningSection({ state, engine }: HudProps) {
  const driver = useDriver();
  const quality = useQualityPrefs();
  const ch = (id: SettingId) => isChanged(state, id);
  // Only the fleet and the corkscrew launch their cars at a spawn speed; every other scene places its own.
  const launched = fleetLaunched(state);
  return (
    <>
      <RangeRow label="Cars" name="Number of cars" value={state.carCount} min={1} max={32} step={1} digits={0} changed={ch("cars")} onValue={(n) => engine.current?.setCarCount(n)} />
      {launched ? (
        <div className="flex items-center gap-2">
          <span className="hud-label relative w-12 shrink-0">
            Spawn
            <ChangedDot on={ch("spawn")} />
          </span>
          <span className="flex-1 text-xs text-muted">m/s</span>
          {/* Each box live-commits only inside the other's bound, so typing never re-sorts the pair under the user. */}
          <NumberField
            value={state.speedMin}
            digits={1}
            min={0}
            max={state.speedMax}
            step={0.5}
            label="Minimum spawn speed"
            onValue={(n) => engine.current?.setSpeedRange(n, state.speedMax)}
          />
          <span className="text-xs text-muted">to</span>
          <NumberField
            value={state.speedMax}
            digits={1}
            min={state.speedMin}
            max={KNOB_RANGES.speed.max}
            step={0.5}
            label="Maximum spawn speed"
            onValue={(n) => engine.current?.setSpeedRange(state.speedMin, n)}
          />
        </div>
      ) : null}
      <RangeRow
        label="Stroke"
        changed={ch("stroke")}
        name="Crush stroke @56 km/h (m)"
        title={`Crush stroke @56 km/h: how far a full-width 56 km/h barrier hit pushes the nose in, in metres. Real cars take 0.35–0.55 m; 0.45–0.55 m here keeps every scored crash in its measured real band. Default ${strokeAt56(INITIAL_HUD.squash).toFixed(2)} m.`}
        value={strokeAt56(state.squash)}
        min={STROKE_RANGE_M.min}
        max={STROKE_RANGE_M.max}
        step={0.01}
        digits={2}
        onValue={(m) => engine.current?.setSquash(squashForStroke(m))}
      />
      <RangeRow
        label="Wrinkle"
        changed={ch("wrinkle")}
        name="Panel wrinkle"
        title="Panel wrinkle: size of the sheet-metal folds drawn around a dent. Visual only — crush depth changes by under 3 cm across the range."
        value={state.buckle}
        min={KNOB_RANGES.buckle.min}
        max={KNOB_RANGES.buckle.max}
        step={0.01}
        digits={2}
        onValue={(v) => engine.current?.setBuckle(v)}
      />
      <RangeRow label="FX" name="Particle density" value={state.fxDensity} min={KNOB_RANGES.fxDensity.min} max={KNOB_RANGES.fxDensity.max} step={0.01} digits={2} changed={ch("fxd")} onValue={(v) => engine.current?.setFxDensity(v)} />
      <div className="flex items-center gap-2">
        <span className="hud-label relative w-16 shrink-0">
          Solver
          <ChangedDot on={ch("deform")} />
        </span>
        <div className={cn(TRACK, "grid-cols-2")} role="group" aria-label="Deformer">
          {(["shape", "lattice"] as const).map((mode) => (
            <Button
              key={mode}
              className={SEGMENT}
              variant={state.deformMode === mode ? "default" : "ghost"}
              aria-pressed={state.deformMode === mode}
              aria-label={mode === "shape" ? "Shape-matching deformer" : "Lattice deformer"}
              onClick={() => {
                if (state.deformMode !== mode) engine.current?.toggleDeformMode();
              }}
            >
              {mode === "shape" ? "Shape" : "Lattice"}
            </Button>
          ))}
        </div>
      </div>
      {/* The epicenter activation's own switch (`epi.on`, the Debug panel's Epicenter group row and the link's `#epi.on=1`): whole = every crashed car solves every slice, epicenter = a quiet wreck freezes. */}
      <div className="flex items-center gap-2">
        <span className="hud-label relative w-16 shrink-0">
          Activation
          <ChangedDot on={ch("epi.on")} />
        </span>
        <div className={cn(TRACK, "grid-cols-2")} role="group" aria-label="Deformation activation">
          {([0, 1] as const).map((on) => (
            <Button
              key={on}
              className={SEGMENT}
              variant={state["epi.on"] === on ? "default" : "ghost"}
              aria-pressed={state["epi.on"] === on}
              aria-label={on === 0 ? "Whole-car activation" : "Epicenter activation"}
              onClick={() => engine.current?.setKnob("epi.on", on)}
            >
              {on === 0 ? "Whole" : "Epicenter"}
            </Button>
          ))}
        </div>
      </div>
      <Button
        onClick={() => {
          // Defaults is the player's own action, so it puts the saved car and renderer picks back too.
          driver.setCar(INITIAL_HUD.playerCar);
          quality.setRenderer(INITIAL_HUD.renderer);
          engine.current?.resetDefaults();
        }}
        variant="secondary"
        className="h-11 w-full text-xs pointer-fine:h-8"
        aria-label="Reset all settings to defaults"
      >
        <Undo2 />
        Defaults
      </Button>
    </>
  );
}

/** Spawn JSON to the clipboard. */
async function copyTrace(engine: CrashEngine | null): Promise<boolean> {
  const json = engine?.copyTraceJson();
  return json ? copyText(json) : false;
}

/** The capture's trace for Submit, or why there is none to send. */
async function captureParcel(engine: CrashEngine | null): Promise<Parcel> {
  return engine?.submitCapture() ?? "there is no capture data to send";
}

/** What is on screen and how it came to it, for the quick report. */
async function reportParcel(engine: CrashEngine | null): Promise<Parcel> {
  return (await engine?.quickReport()) ?? "the game is not running";
}

function DebugSection({ state, engine }: HudProps) {
  const [copied, setCopied] = useState(false);
  return (
    <>
      <p className="hud-label">
        {state.sensorCount} sensors · {state.cageCount} cages
      </p>
      <div className="grid grid-cols-2 gap-1">
        <Toggle on={state.showRig} changed={isChanged(state, "rig")} label="Toggle deformation rig" onClick={() => engine.current?.toggleRig()}>
          <Spline />
          Rig
        </Toggle>
        <Toggle on={state.showParticles} changed={isChanged(state, "particles")} label="Toggle control particles" onClick={() => engine.current?.toggleParticles()}>
          <CircleDashed />
          Particles
        </Toggle>
        <Toggle on={state.captureTrace} changed={isChanged(state, "capture")} label="Toggle JSON trace capture" onClick={() => engine.current?.toggleCapture()}>
          <Braces />
          Capture
        </Toggle>
        <Toggle on={state.showTrackDebug} changed={isChanged(state, "trackDebug")} label="Toggle track debug (node indices, checkpoint gates; place names in the open world)" onClick={() => engine.current?.toggleTrackDebug()}>
          <Route />
          Track
        </Toggle>
        <Toggle on={state.showLastTen} changed={isChanged(state, "lastTen")} label="Toggle the Last 10 s button, its key (F8) and the pad's Back held: they save the last ten seconds as a replay" onClick={() => engine.current?.toggleLastTen()}>
          <History />
          Last 10 s
        </Toggle>
        {state.openworld ? (
          <>
            <Toggle on={state.showThoughts} changed={isChanged(state, "thoughts")} label="Toggle people's thoughts over their heads, and the whole mind of whoever you aim at or stand beside" onClick={() => engine.current?.toggleThoughts()}>
              <MessageCircle />
              Thoughts
            </Toggle>
            <Toggle on={state.showSociety} changed={isChanged(state, "society")} label="Toggle the society panel" onClick={() => engine.current?.toggleSociety()}>
              <Users />
              Society
            </Toggle>
          </>
        ) : null}
        <Button
          onClick={() => {
            void copyTrace(engine.current).then((ok) => {
              if (!ok) return;
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1600);
            });
          }}
          variant="secondary"
          aria-label="Copy spawn JSON"
          className="h-11 justify-start gap-1.5 px-1.5 text-xs pointer-fine:h-8"
        >
          <ClipboardCopy />
          {copied ? "Copied" : `JSON ${state.traceSamples}`}
        </Button>
        <Button
          onClick={() => void sendSubmission("report", () => reportParcel(engine.current))}
          variant="secondary"
          aria-label="Send a quick report"
          title="Send the picture on screen, the last minute and a half and the city as it stands to the developer; you get a receipt id"
          className="h-11 justify-start gap-1.5 px-1.5 text-xs pointer-fine:h-8"
        >
          <Bug />
          Report
        </Button>
        {captureSubmitShown(state) ? (
          <Button
            onClick={() => void sendSubmission("capture", () => captureParcel(engine.current))}
            variant="secondary"
            aria-label="Submit capture JSON"
            title="Send this capture to the developer; you get a receipt id"
            className="col-span-2 h-11 justify-start gap-1.5 px-1.5 text-xs pointer-fine:h-8"
          >
            <ArrowUp />
            Submit {state.traceSamples} samples
          </Button>
        ) : null}
      </div>
      <ChaseKnobs state={state} engine={engine} />
      <p className="mt-1 text-[11px] text-muted">Build {__BUILD_SHA__}</p>
    </>
  );
}

/** One slider row per knob of `group` in sub-section `of`: settings like the rest (dot, reset chip, share URL). The epicenter's labels are long, so they sit above their slider. */
function KnobGroup({ group, of, state, engine }: Pick<HudProps, "state" | "engine"> & { group: string; of: DebugSubsection }) {
  const epicenter = of === "epicenter";
  return (
    <div>
      {epicenter ? null : <p className="hud-label mt-1">{`Camera: ${group.toLowerCase()}`}</p>}
      {KNOBS.map((k) =>
        k.group === group && subsectionOf(k) === of ? (
          <RangeRow
            key={k.id}
            label={k.label}
            name={epicenter ? `Epicenter ${k.label}` : `Camera ${group.toLowerCase()} ${k.label}`}
            value={state[k.id]}
            min={k.min}
            max={k.max}
            step={k.step}
            digits={Math.max(0, Math.ceil(-Math.log10(k.step)))}
            changed={isChanged(state, k.id)}
            stacked={epicenter}
            onValue={(v) => engine.current?.setKnob(k.id, v)}
          />
        ) : null,
      )}
    </div>
  );
}

/** A collapsible sub-section of the Debug views: a header with the changed count and a chevron, its body only while open, the open state remembered (closed by default). */
function SubSection({ id, title, changed, children }: { id: DebugSubsection; title: string; changed: number; children: ReactNode }) {
  const [open, setOpen] = useStoredString(SUBSECTION_STORAGE_KEY[id], "", "");
  const isOpen = open === SUBSECTION_OPEN;
  return (
    <>
      <button
        type="button"
        data-hud-subsection={id}
        aria-expanded={isOpen}
        onClick={() => setOpen(isOpen ? "" : SUBSECTION_OPEN)}
        className="group mt-1 flex h-11 w-full items-center justify-between rounded-lg px-1 font-display text-xs font-medium uppercase tracking-[0.16em] text-muted transition-colors duration-[var(--motion-quick)] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-expanded:text-fg pointer-fine:h-8"
      >
        <span className="flex items-center gap-2">
          {title}
          {changed > 0 ? (
            <span aria-label={`${changed} changed from the default`} className="rounded-sm bg-accent px-1 tracking-normal text-accent-fg tabular-nums">
              {changed}
            </span>
          ) : null}
        </span>
        <ChevronDown className={cn("size-4 transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)]", isOpen && "rotate-180")} />
      </button>
      {isOpen ? (
        <div data-hud-subsection-body={id} className="space-y-1.5">
          {children}
        </div>
      ) : null}
    </>
  );
}

/**
 * The Debug views' two knob sub-sections, each closed until opened: the chase camera's tunables (the talk's convergence, momentum and damping, then
 * look-ahead, slide, landing and impact), led by the presets, and the epicenter activation's tuning sliders (`KNOBS`; its on/off is the Activation row in Cars & crash).
 */
function ChaseKnobs({ state, engine }: Pick<HudProps, "state" | "engine">) {
  const groupsOf = (of: DebugSubsection) => [...new Set(KNOBS.filter((k) => subsectionOf(k) === of).map((k) => k.group))];
  const changedIn = (of: DebugSubsection) => KNOBS.filter((k) => subsectionOf(k) === of && isChanged(state, k.id)).length;
  const picked = activeCameraPreset(state);
  return (
    <>
      <SubSection id="camera" title="Camera convergence" changed={changedIn("camera")}>
        <div className={cn(TRACK, "grid-cols-3")} role="group" aria-label="Camera presets">
          {CAMERA_PRESETS.map((p) => (
            <Button
              key={p.label}
              className={SEGMENT}
              variant={picked === p ? "default" : "ghost"}
              aria-pressed={picked === p}
              aria-label={`Camera preset ${p.label}`}
              onClick={() => engine.current?.setKnobs(cameraPresetValues(p))}
            >
              {p.label}
            </Button>
          ))}
        </div>
        {groupsOf("camera").map((group) => (
          <KnobGroup key={group} group={group} of="camera" state={state} engine={engine} />
        ))}
      </SubSection>
      <SubSection id="epicenter" title="Epicenter tuning" changed={changedIn("epicenter")}>
        {groupsOf("epicenter").map((group) => (
          <KnobGroup key={group} group={group} of="epicenter" state={state} engine={engine} />
        ))}
      </SubSection>
    </>
  );
}

/** The player's car type, one button per `DRIVER_CARS` entry: the settings' Driving section and the garage. */
export function CarTypeButtons({ playerCar, engine, className }: { playerCar: string; engine: HudProps["engine"]; className?: string }) {
  const driver = useDriver();
  return (
    <div className={cn(TRACK, className ?? "grid-cols-3")} role="group" aria-label="Your car type">
      {DRIVER_CARS.map((c) => (
        <Button
          key={c.id}
          className={SEGMENT}
          variant={playerCar === c.id ? "default" : "ghost"}
          aria-pressed={playerCar === c.id}
          onClick={() => {
            // The user's own pick is the saved one (`useDriver`, which the race setup reads too); the engine follows now, as a link or a reset does without saving.
            driver.setCar(c.id);
            engine.current?.setPlayerCar(c.id);
          }}
        >
          {c.label}
        </Button>
      ))}
    </div>
  );
}

/** The player's car type (every `DRIVER_CARS` entry) and the one arcade ↔ realistic axis (assists, grip, when damage kills). */
function DrivingSection({ state, engine }: HudProps) {
  return (
    <>
      <div className="flex items-center gap-2">
        <span className="hud-label relative w-12 shrink-0">
          Car
          <ChangedDot on={isChanged(state, "car")} />
        </span>
        <CarTypeButtons playerCar={state.playerCar} engine={engine} />
      </div>
      <RangeRow
        label="Realism"
        changed={isChanged(state, "realism")}
        name="Arcade to realistic handling and damage"
        value={state.realism}
        min={KNOB_RANGES.realism.min}
        max={KNOB_RANGES.realism.max}
        step={0.05}
        digits={2}
        onValue={(v) => engine.current?.setRealism(v)}
      />
      <div className="flex justify-between pl-14 pr-16 text-xs text-muted" aria-hidden>
        <span>Arcade</span>
        <span>Realistic</span>
      </div>
      <Toggle on={state.rumble} changed={isChanged(state, "rumble")} label="Toggle gamepad rumble" onClick={() => engine.current?.setRumble(!state.rumble)}>
        {state.rumble ? <Vibrate /> : <VibrateOff />}
        Pad rumble
      </Toggle>
      <Toggle on={state.showTurns} changed={isChanged(state, "turns")} label="Toggle the turns ahead in a race" onClick={() => engine.current?.setTurns(!state.showTurns)}>
        <CornerUpRight />
        Turns ahead
      </Toggle>
    </>
  );
}
