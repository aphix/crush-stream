import { remember, remembered, useStoredString } from "./use-stored-string.ts";
import type { RendererKind } from "@/game/kernel/renderer-kind";

/** localStorage keys of this browser's quality knobs. */
const QUALITY_KEY = { draw: "crush.quality.draw", scale: "crush.quality.scale", shadow: "crush.quality.shadow", renderer: "crush.quality.renderer" } as const;

/** This browser's Renderer pick, read before the engine is made (null until picked). */
export const savedRenderer = (): string | null => remembered(QUALITY_KEY.renderer);

/** The Renderer pick is forgotten: the next visit draws with the default. */
export const forgetRenderer = (): void => remember(QUALITY_KEY.renderer, null);

/** This browser's Draw distance, Render scale and Shadows ("auto" until picked); `CrashLab` mirrors them into the engine. */
export function useQualityPrefs(): { draw: string; scale: string; shadow: string; setDraw: (v: string) => void; setScale: (v: string) => void; setShadow: (v: string) => void; setRenderer: (v: RendererKind) => void } {
  const [draw, setDraw] = useStoredString(QUALITY_KEY.draw, "auto", "auto");
  const [scale, setScale] = useStoredString(QUALITY_KEY.scale, "auto", "auto");
  const [shadow, setShadow] = useStoredString(QUALITY_KEY.shadow, "auto", "auto");
  const [, setRenderer] = useStoredString(QUALITY_KEY.renderer, "", "");
  return { draw, scale, shadow, setDraw, setScale, setShadow, setRenderer };
}
