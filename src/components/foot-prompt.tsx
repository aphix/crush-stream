import type { FootHud } from "@/game/hud/hud-store";

/** On foot in the open world: what the interact control does now. `button`: the control's name (null on a touch screen, whose own button says it); `pad`: it is the pad's. */
export function FootPrompt({ foot, button, pad }: { foot: FootHud | null; button: string | null; pad: boolean }) {
  const act = foot?.act ?? null;
  if (act === null || button === null || (pad && !act.onPad)) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[22%] z-10 flex justify-center px-4 text-center">
      <p className="rounded-md bg-surface/85 px-3 py-1.5 text-sm text-fg">
        <kbd className="mr-2 rounded border border-fg/40 px-1.5 font-semibold">{button}</kbd>
        {act.text}
      </p>
    </div>
  );
}
