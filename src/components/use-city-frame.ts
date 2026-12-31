import { useEffect, useEffectEvent } from "react";
import type { HudProps } from "@/components/hud";

/** Calls `draw` every frame with where the players are and which way the camera looks (`CITY_VIEW`): what follows them writes its transforms itself, so nothing is rendered again for a step or a turn. */
export function useCityFrame(engine: HudProps["engine"], draw: (view: Float32Array) => void): void {
  const drawNow = useEffectEvent(() => {
    const view = engine.current?.cityView();
    if (view) draw(view);
  });
  useEffect(() => {
    let frame = 0;
    const next = (): void => {
      drawNow();
      frame = requestAnimationFrame(next);
    };
    next();
    return () => cancelAnimationFrame(frame);
  }, []);
}
