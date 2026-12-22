import type { FootHud } from "@/game/hud/hud-store";
import { cn } from "@/lib/utils";

/** Over the right thumb's column on an upright phone, whose tallest is the pedal strip (`touch-strip.tsx`) over the dial's slot; between the two thumbs on one held sideways. */
const PLACE = "bottom-[22%] pointer-coarse:portrait:bottom-[calc(min(36vh,280px)_+_8.5rem_+_env(safe-area-inset-bottom))]";
const WIDTH = "max-w-md phone-landscape:max-w-80";

/** On foot in the open world: what the interact control does now, and what somebody just said to him. `button`: the control's name (null on a touch screen, whose own button says it); `pad`: it is the pad's. */
export function FootPrompt({ foot, button, pad }: { foot: FootHud | null; button: string | null; pad: boolean }) {
  const said = foot?.said ?? null;
  const act = foot !== null && button !== null && (!pad || foot.act?.onPad === true) ? foot.act : null;
  return (
    <div className={cn("pointer-events-none fixed inset-x-0 z-10 flex flex-col items-center gap-2 px-4 text-center", PLACE)}>
      {/* Always there: a screen reader speaks what comes into a status it knows, not one that arrives with its words. */}
      <p role="status" data-foot-said className={cn("rounded-md bg-surface/85 px-3 py-1.5 text-sm text-fg", WIDTH, said === null && "sr-only")}>
        {said !== null ? (
          <>
            <span className="font-semibold">{said.name}:</span> {said.line}
          </>
        ) : null}
      </p>
      {act !== null ? (
        <p className="rounded-md bg-surface/85 px-3 py-1.5 text-sm text-fg">
          <kbd className="mr-2 rounded border border-fg/40 px-1.5 font-semibold">{button}</kbd>
          {act.text}
        </p>
      ) : null}
    </div>
  );
}
