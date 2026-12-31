import { thingHints, type ThingControls } from "@/game/hud/drive-keys";
import type { FootHud } from "@/game/hud/hud-store";
import { cn } from "@/lib/utils";

/** Over the right thumb's column on an upright phone, whose tallest is the pedal strip (`touch-strip.tsx`) over the dial's slot; between the two thumbs on one held sideways. */
const PLACE = "bottom-[22%] pointer-coarse:portrait:bottom-[calc(min(36vh,280px)_+_8.5rem_+_env(safe-area-inset-bottom))]";
const WIDTH = "max-w-md phone-landscape:max-w-80";
/** The hold's ring, in the units of its own box. */
const RING = { box: 24, radius: 9 } as const;
const ROUND = 2 * Math.PI * RING.radius;

/** The hold that takes him back to his car: a ring that fills with `share` (0 to 1), and what it is for, so whoever slipped lets go. */
function BackToCar({ share }: { share: number }) {
  const middle = RING.box / 2;
  return (
    <div role="progressbar" aria-label="Hold: back to your car" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} className="flex items-center gap-2 rounded-md bg-surface/85 px-3 py-1.5 text-sm font-semibold text-fg">
      <svg viewBox={`0 0 ${RING.box} ${RING.box}`} className="size-7 -rotate-90" aria-hidden="true">
        <circle cx={middle} cy={middle} r={RING.radius} fill="none" strokeWidth={4} className="stroke-fg/25" />
        <circle cx={middle} cy={middle} r={RING.radius} fill="none" strokeWidth={4} className="stroke-signal-amber" strokeDasharray={ROUND} strokeDashoffset={ROUND * (1 - share)} />
      </svg>
      Hold: back to your car
    </div>
  );
}

/**
 * On foot in the open world: what the get-in control does at a car's door he faces and how a fight for its wheel stands, else what the interact control does now, under it what each control does with a thing in his hands, and what somebody just said to him, else what the radio tells (`onAir`, at the wheel too).
 * `button`, `hands`, `door`, `gas`, `up` (gets him up from a seat): the controls' names (null on a touch screen, whose own buttons say it).
 */
export function FootPrompt({ foot, onAir, button, hands, door, gas, up }: { foot: FootHud | null; onAir: FootHud["said"]; button: string | null; hands: ThingControls | null; door: string | null; gas: string | null; up: string | null }) {
  const said = foot?.said ?? onAir;
  const act = foot !== null && button !== null ? foot.act : null;
  const hints = foot?.thing == null ? [] : thingHints(foot.thing, hands);
  const atDoor = foot?.door ?? null;
  // The door's own key is told where the interact control is spent on something nearer.
  const byDoor = atDoor !== null && !atDoor.first && act !== null && door !== null ? ` · ${door}: ${atDoor.text}` : "";
  const orUp = foot?.seated === true && up !== null ? ` · ${up}: Stand up` : "";
  const [key, text] = atDoor !== null && byDoor === "" ? [atDoor.seated ? gas : atDoor.first ? button : door, atDoor.text] : act !== null ? [button, `${act.text}${act.verb === "Stand" ? "" : orUp}`] : [null, ""];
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
      {foot !== null && foot.resetHold > 0 ? <BackToCar share={foot.resetHold} /> : null}
      {key !== null || (atDoor !== null && atDoor.grip > 0) ? (
        <p className="rounded-md bg-surface/85 px-3 py-1.5 text-sm text-fg first-letter:uppercase">
          {key !== null ? <kbd className="mr-2 rounded border border-fg/40 px-1.5 font-semibold">{key}</kbd> : null}
          {text}
          {byDoor}
        </p>
      ) : null}
      {hints.length > 0 ? (
        <p data-foot-hands className={cn("flex flex-wrap justify-center gap-x-4 gap-y-1 rounded-md bg-surface/85 px-3 py-1.5 text-sm text-fg", WIDTH)}>
          {hints.map(([control, does]) => (
            <span key={control} className="whitespace-nowrap">
              <kbd className="mr-1.5 rounded border border-fg/40 px-1.5 font-semibold">{control}</kbd>
              {does}
            </span>
          ))}
        </p>
      ) : null}
      {atDoor !== null && atDoor.grip > 0 ? (
        <div role="progressbar" aria-label="Your hold on the wheel" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(atDoor.grip * 100)} className="h-2 w-40 overflow-hidden rounded-full bg-surface/85">
          <div className="h-full bg-fg" style={{ width: `${atDoor.grip * 100}%` }} />
        </div>
      ) : null}
    </div>
  );
}
