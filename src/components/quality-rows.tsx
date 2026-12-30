import type { HudProps } from "@/components/hud";
import { ChangedDot, RangeRow, SEGMENT, TRACK } from "@/components/hud-controls";
import { Button } from "@/components/ui/button";
import { useQualityPrefs } from "@/components/use-quality";
import { DRAW_DISTANCES, RENDER_SCALES, SHADOW_QUALITIES, type DrawDistance, type RenderScale, type ShadowQuality } from "@/game/present/player-quality";
import { RENDERER, RENDERER_IN_ROOM, RENDERER_KINDS, RENDERER_NAME, type RendererKind } from "@/game/kernel/renderer-kind";
import { gpuTrails } from "@/game/present/gpu-trail";
import { isChanged } from "@/game/hud/settings-changes";
import { cn } from "@/lib/utils";

const RENDERER_TEXT: Record<RendererKind, string> = { webgl: RENDERER_NAME.webgl, webgpu: `${RENDERER_NAME.webgpu} (new)` };
const RENDERER_TITLE: Record<RendererKind, string> = {
  webgl: "The renderer the game has always had; the scene starts again",
  webgpu: "The new renderer: an upscaler for Scale, street reflections, puddles; the scene starts again",
};

/** What each Draw distance and Shadows pick does, for the button's hover title. */
const DRAW_TITLE: Record<DrawDistance, string> = {
  auto: "The scene's own view distance and fog",
  far: "1.5× the view distance; the fog thins to match",
  max: "2× the view distance; the fog thins to match",
};
const SHADOW_TITLE: Record<ShadowQuality, string> = {
  auto: "1024² over 48 m",
  high: "2048² over 72 m",
  max: "4096² over 96 m",
};
/** Scale's numeric rungs: the slider's stops (Auto is the button beside it). */
const SCALE_STOPS = RENDER_SCALES.filter((s): s is Exclude<RenderScale, "auto"> => s !== "auto");
/** The stop nearest a pixel ratio: where the slider sits while Auto holds the scale. */
function nearestStop(ratio: number): number {
  let best = 0;
  for (let i = 1; i < SCALE_STOPS.length; i++) if (Math.abs(Number(SCALE_STOPS[i]) - ratio) < Math.abs(Number(SCALE_STOPS[best]) - ratio)) best = i;
  return best;
}

interface KnobTrackProps<T extends string> {
  /** The row's label, and the track's name (its group's and each button's aria-label prefix). */
  label: string;
  /** The track's grid columns (Tailwind class): three values to a row by default. */
  columns?: string;
  name: string;
  values: readonly T[];
  picked: T;
  /** What the pick gives now, beside the track. */
  readout: string;
  title: (value: T) => string;
  text: (value: T) => string;
  onPick: (value: T) => void;
}

/** One quality knob's row: its label (dotted when off Auto), a track of its values and what is in force. */
function KnobTrack<T extends string>({ label, name, columns = "grid-cols-3", values, picked, readout, title, text, onPick }: KnobTrackProps<T>) {
  return (
    <div className="flex items-center gap-2">
      <span className="hud-label relative w-12 shrink-0">
        {label}
        <ChangedDot on={picked !== "auto"} />
      </span>
      <div className={cn(TRACK, columns)} role="group" aria-label={name}>
        {values.map((value) => (
          <Button
            key={value}
            className={cn(SEGMENT, "capitalize")}
            variant={picked === value ? "default" : "ghost"}
            aria-pressed={picked === value}
            aria-label={`${name} ${value}`}
            title={title(value)}
            onClick={() => onPick(value)}
          >
            {text(value)}
          </Button>
        ))}
      </div>
      <span className="w-12 shrink-0 text-right font-display text-xs tabular-nums text-fg">{readout}</span>
    </div>
  );
}

/** What draws the game. A pick is saved for this browser once the engine has taken it; one that cannot be had stays greyed, with why. */
export function RendererRow({ state, engine }: Pick<HudProps, "state" | "engine">) {
  const quality = useQualityPrefs();
  const why = state.inRoom ? RENDERER_IN_ROOM : state.webgpuRefused;
  const trail = state.webgpuRefused === null ? undefined : gpuTrails()[0];
  const pick = async (kind: RendererKind): Promise<void> => {
    if (await engine.current?.setRenderer(kind)) quality.setRenderer(kind);
  };
  return (
    <>
      <div className="flex items-center gap-2">
        <span className="hud-label relative w-16 shrink-0">
          Renderer
          <ChangedDot on={isChanged(state, "renderer")} />
        </span>
        <div className={cn(TRACK, "grid-cols-2")} role="group" aria-label="Renderer">
          {RENDERER_KINDS.map((kind) => (
            <Button
              key={kind}
              className={SEGMENT}
              variant={state.renderer === kind ? "default" : "ghost"}
              aria-pressed={state.renderer === kind}
              aria-label={`Renderer ${RENDERER_TEXT[kind]}`}
              title={RENDERER_TITLE[kind]}
              disabled={state.renderer !== kind && (state.inRoom || (kind === RENDERER.webgpu && state.webgpuRefused !== null))}
              onClick={() => void pick(kind)}
            >
              {RENDERER_TEXT[kind]}
            </Button>
          ))}
        </div>
      </div>
      {why !== null ? <p className="hud-label">{why}</p> : null}
      {trail !== undefined ? <p className="break-words text-xs normal-case text-fg/60">Its last run: {trail}</p> : null}
    </>
  );
}

/** The player's Draw distance, Render scale and Shadows under Sky in the Playback section: each reaches the engine and is saved for this browser. */
export function QualityRows({ state, engine }: Pick<HudProps, "state" | "engine">) {
  const quality = useQualityPrefs();
  return (
    <>
      <KnobTrack
        label="Draw"
        name="Draw distance"
        values={DRAW_DISTANCES}
        picked={state.drawDistance}
        readout={`${state.viewFar} m`}
        title={(value) => DRAW_TITLE[value]}
        text={(value) => value}
        onPick={(value) => {
          engine.current?.setDrawDistance(value);
          quality.setDraw(value);
        }}
      />
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <RangeRow
            label="Scale"
            changed={state.renderScale !== "auto"}
            name="Render scale"
            title="Rendered pixels per screen pixel per side; under 1× WebGPU upscales the scene to the screen"
            value={state.renderScale === "auto" ? nearestStop(state.pixelRatio) : SCALE_STOPS.indexOf(state.renderScale)}
            min={0}
            max={SCALE_STOPS.length - 1}
            step={1}
            shown={`${state.pixelRatio}×`}
            onValue={(i) => {
              const value = SCALE_STOPS[i]!;
              engine.current?.setRenderScale(value);
              quality.setScale(value);
            }}
          />
        </div>
        <Button
          className="h-11 shrink-0 px-2 text-xs pointer-fine:h-8"
          variant={state.renderScale === "auto" ? "default" : "ghost"}
          aria-pressed={state.renderScale === "auto"}
          aria-label="Render scale automatic"
          title={state.renderer === RENDERER.webgpu ? "From 0.25× up to the screen's own (at most 1.5×) by how busy the GPU is in a match" : "1.5×, 1.25× or 1× by how busy the GPU is in a match (never above the screen's own)"}
          onClick={() => {
            engine.current?.setRenderScale("auto");
            quality.setScale("auto");
          }}
        >
          Auto
        </Button>
      </div>
      <KnobTrack
        label="Shadow"
        name="Shadow quality"
        values={SHADOW_QUALITIES}
        picked={state.shadowQuality}
        readout={`${state.shadowMap}²`}
        title={(value) => SHADOW_TITLE[value]}
        text={(value) => value}
        onPick={(value) => {
          engine.current?.setShadows(value);
          quality.setShadow(value);
        }}
      />
    </>
  );
}
