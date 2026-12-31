import type { HudProps } from "@/components/hud";
import { CityRows } from "@/components/city-rows";
import { AutoRow, OnOffRow, RangeRow } from "@/components/hud-controls";
import { Button } from "@/components/ui/button";
import { KNOB_RANGES, type SpeechState } from "@/game/hud/hud-store";
import { isChanged } from "@/game/hud/settings-changes";
import { VOICE_MODEL } from "@/game/present/voice-model";

/** `off` for an unset look, else its strength as a percentage. */
const strengthText = (v: number | null): string => (v === null ? "off" : `${Math.round(v * 100)}%`);

/** How the voices are coming along, in a word or two. */
function speechNote(phase: SpeechState["phase"], megabytes: number): string {
  switch (phase) {
    case "none":
      return "desktop only";
    case "loading":
      return `${megabytes} of ${VOICE_MODEL.megabytes} MB`;
    case "on":
      return "ready";
    case "failed":
      return "failed";
    case "off":
      return `${VOICE_MODEL.megabytes} MB`;
  }
}

/** The looks under Cel in the Playback section: the procedural sky, the two print looks (post tiers only), the people's rim light and minds, and the material and car contour strengths. */
export function LookRows({ state, engine }: Pick<HudProps, "state" | "engine">) {
  const noPost = state.fxTier === "off" || state.fxTier === "minimal";
  return (
    <>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <RangeRow
            label="Clouds"
            changed={isChanged(state, "psky")}
            name="Procedural sky cloud cover"
            title="Draws a procedural sky with this much cloud in place of the painted one"
            value={state.proceduralSky ?? 0}
            min={KNOB_RANGES.psky.min}
            max={KNOB_RANGES.psky.max}
            step={0.01}
            shown={state.proceduralSky === null ? "picture" : strengthText(state.proceduralSky)}
            onValue={(v) => engine.current?.setProceduralSky(v)}
          />
        </div>
        <Button
          className="h-11 shrink-0 px-2 text-xs pointer-fine:h-8"
          variant={state.proceduralSky === null ? "default" : "ghost"}
          aria-pressed={state.proceduralSky === null}
          aria-label="Sky picture"
          title="The time of day's painted sky; the slider draws a procedural one with this much cloud"
          onClick={() => engine.current?.setProceduralSky(null)}
        >
          Picture
        </Button>
      </div>
      {state.sky === "off" ? <p className="hud-label">Sky is off</p> : null}
      <RangeRow
        label="Dots"
        changed={isChanged(state, "halftone")}
        name="Halftone dots"
        value={state.halftone ?? 0}
        min={KNOB_RANGES.dots.min}
        max={KNOB_RANGES.dots.max}
        step={0.01}
        shown={strengthText(state.halftone)}
        disabled={noPost}
        onValue={(v) => engine.current?.setHalftone(v)}
      />
      <RangeRow
        label="Hatch"
        changed={isChanged(state, "hatch")}
        name="Pencil hatching"
        value={state.hatching ?? 0}
        min={KNOB_RANGES.hatch.min}
        max={KNOB_RANGES.hatch.max}
        step={0.01}
        shown={strengthText(state.hatching)}
        disabled={noPost}
        onValue={(v) => engine.current?.setHatching(v)}
      />
      <RangeRow
        label="Rim"
        changed={isChanged(state, "rim")}
        name="Rim light on people"
        value={state.rimLight ?? 0}
        min={KNOB_RANGES.rim.min}
        max={KNOB_RANGES.rim.max}
        step={0.01}
        shown={strengthText(state.rimLight)}
        onValue={(v) => engine.current?.setRimLight(v)}
      />
      <AutoRow
        label="Minds"
        title="Open world residents' thoughts in the look panel, refined by Needle 2 in a worker (a 13.7 MB download on first use)"
        autoTitle="On for a desktop at FX high or ultra"
        value={state.minds}
        changed={isChanged(state, "minds")}
        onPick={(value) => engine.current?.setMinds(value)}
      />
      <OnOffRow
        label="Voices"
        title={`The pirate radio's host is heard, on her roof and from the radios of whoever listens to her (a ${VOICE_MODEL.megabytes} MB download on first use)`}
        note={speechNote(state.speechPhase, state.speechMegabytes)}
        value={state.speech}
        changed={isChanged(state, "speech")}
        disabled={state.speechPhase === "none"}
        onPick={(value) => engine.current?.setSpeech(value)}
      />
      {state.openworld ? <CityRows state={state} engine={engine} /> : null}
      <RangeRow
        label="Materials"
        changed={isChanged(state, "materials")}
        name="Material strength"
        title="How much each surface class cuts the studio's reflection and how coarse its grain is: 0 is the old uniform shine, 100% the default"
        value={state.materialStrength}
        min={KNOB_RANGES.material.min}
        max={KNOB_RANGES.material.max}
        step={0.01}
        shown={strengthText(state.materialStrength)}
        onValue={(v) => engine.current?.setMaterialStrength(v)}
      />
      <RangeRow
        label="Candy"
        changed={isChanged(state, "candy")}
        name="Candy paint"
        title="Car exteriors: deeper saturated color under a full, sharp clear coat, and on FX high and ultra a thin-film hue shift in its reflection. Scaled by Materials; 0 is the plain paint, 100% the default"
        value={state.candyStrength}
        min={KNOB_RANGES.candy.min}
        max={KNOB_RANGES.candy.max}
        step={0.01}
        shown={strengthText(state.candyStrength)}
        onValue={(v) => engine.current?.setCandyStrength(v)}
      />
      <RangeRow
        label="Contour"
        changed={isChanged(state, "contours")}
        name="Car contour"
        title="How round a car's facets are drawn, crushed or not (its normals pulled toward their neighbors', creases and panel edges kept): 0 is the faceted original, 25% the default (one pass), 100% three passes, 200% six"
        value={state.contourStrength}
        min={KNOB_RANGES.contour.min}
        max={KNOB_RANGES.contour.max}
        step={0.01}
        shown={strengthText(state.contourStrength)}
        onValue={(v) => engine.current?.setContourStrength(v)}
      />
    </>
  );
}
