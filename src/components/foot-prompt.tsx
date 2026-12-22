import type { FootHud } from "@/game/hud/hud-store";

/** On foot in the open world: what the interact control does now, and what somebody just said to him. `button`: the control's name (null on a touch screen, whose own button says it); `pad`: it is the pad's. */
export function FootPrompt({ foot, button, pad }: { foot: FootHud | null; button: string | null; pad: boolean }) {
  if (foot === null) return null;
  const { said } = foot;
  const act = button !== null && (!pad || foot.act?.onPad === true) ? foot.act : null;
  if (said === null && act === null) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[22%] z-10 flex flex-col items-center gap-2 px-4 text-center">
      {said !== null ? (
        <p role="status" className="max-w-md rounded-md bg-surface/85 px-3 py-1.5 text-sm text-fg">
          <span className="font-semibold">{said.name}:</span> {said.line}
        </p>
      ) : null}
      {act !== null ? (
        <p className="rounded-md bg-surface/85 px-3 py-1.5 text-sm text-fg">
          <kbd className="mr-2 rounded border border-fg/40 px-1.5 font-semibold">{button}</kbd>
          {act.text}
        </p>
      ) : null}
    </div>
  );
}
