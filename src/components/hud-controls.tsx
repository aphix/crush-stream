import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Number boxes and the time-scale field: 44 px tall on touch, 32 px with a fine pointer. */
export const FIELD =
  "h-11 w-14 shrink-0 rounded-md bg-surface-2 px-1.5 text-right font-display text-xs tabular-nums text-fg shadow-[var(--shadow-border)] pointer-fine:h-8";
/** Option buttons inside a segmented track: 44 px on touch. Five-option tracks wrap at three per row: one row of five overflows the panel. */
export const SEGMENT = "h-11 px-1 text-xs pointer-fine:h-7";
/** The grid a segmented track's option buttons sit in; the row sets its columns. */
export const TRACK = "grid min-w-0 flex-1 gap-0.5 rounded-md bg-surface-2 p-0.5";
/** A dot in the margin left of a label (or at the end of a chip): this setting differs from its default. Hidden from the page, the section's reset row names it. */
export function ChangedDot({ on, className }: { on: boolean; className?: string }) {
  return on ? <span aria-hidden className={className ?? "absolute -left-1.5 top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-accent"} data-changed /> : null;
}

const AUTO_CHOICES: readonly (readonly [string, boolean | null])[] = [
  ["Auto", null],
  ["On", true],
  ["Off", false],
];

/** A setting that is on or off, with a word beside it on how that is going (`note`). */
export function OnOffRow({ label, title, note, value, changed, disabled, onPick }: { label: string; title: string; note: string; value: boolean; changed: boolean; disabled: boolean; onPick: (value: boolean) => void }) {
  return (
    <div className="flex items-center gap-2">
      <span className="hud-label relative w-12 shrink-0" title={title}>
        {label}
        <ChangedDot on={changed} />
      </span>
      <div className={cn(TRACK, "grid-cols-2")} role="group" aria-label={label}>
        {([true, false] as const).map((pick) => (
          <Button key={String(pick)} className={SEGMENT} variant={value === pick ? "default" : "ghost"} aria-pressed={value === pick} disabled={disabled} onClick={() => onPick(pick)}>
            {pick ? "On" : "Off"}
          </Button>
        ))}
      </div>
      <span role="status" className="w-24 shrink-0 text-right text-xs tabular-nums text-fg/70">
        {note}
      </span>
    </div>
  );
}

/** A setting that is on, off, or the game's own to decide (`autoTitle` says how it does). */
export function AutoRow({ label, title, autoTitle, value, changed, onPick }: { label: string; title: string; autoTitle: string; value: boolean | null; changed: boolean; onPick: (value: boolean | null) => void }) {
  return (
    <div className="flex items-center gap-2">
      <span className="hud-label relative w-12 shrink-0" title={title}>
        {label}
        <ChangedDot on={changed} />
      </span>
      <div className={cn(TRACK, "grid-cols-3")} role="group" aria-label={label}>
        {AUTO_CHOICES.map(([choice, pick]) => (
          <Button key={choice} className={SEGMENT} variant={value === pick ? "default" : "ghost"} aria-pressed={value === pick} aria-label={`${label} ${choice}`} title={pick === null ? autoTitle : undefined} onClick={() => onPick(pick)}>
            {choice}
          </Button>
        ))}
      </div>
    </div>
  );
}

/**
 * Label, range slider, then either a read-out (`shown`, the rig panels' narrow rows) or a typed number field
 * (`digits`, the settings column). 44 px tall on touch, 24 px with a fine pointer.
 */
export function RangeRow({
  label,
  name = label,
  title,
  value,
  min,
  max,
  step,
  onValue,
  disabled,
  changed = false,
  stacked = false,
  ...end
}: {
  label: string;
  /** Accessible name of the slider (the number field adds " value"); defaults to `label`. */
  name?: string;
  /** Hover help for the whole row. */
  title?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onValue: (v: number) => void;
  /** Greys the slider; the row stays in place. */
  disabled?: boolean;
  /** Marks the row: the value differs from its default. */
  changed?: boolean;
  /** The label on a line of its own above the slider, for a long one (the Epicenter knobs': a narrow column wraps them a word to a line). */
  stacked?: boolean;
} & ({ shown: string } | { digits: number })) {
  return (
    <label className={stacked ? "flex flex-wrap items-center gap-x-2" : "flex items-center gap-2"} title={title}>
      <span className={stacked ? "hud-label relative w-full" : "shown" in end ? "hud-label relative w-10 shrink-0" : "hud-label relative w-12 shrink-0"}>
        {label}
        <ChangedDot on={changed} />
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onValue(Number(e.target.value))}
        aria-label={name}
        disabled={disabled}
        className={cn("h-11 min-w-0 cursor-pointer accent-current disabled:cursor-not-allowed disabled:opacity-40 pointer-fine:h-6", stacked ? "flex-1" : "w-full")}
      />
      {"shown" in end ? (
        <span className="w-14 shrink-0 text-right font-display text-xs tabular-nums text-fg">{end.shown}</span>
      ) : (
        <NumberField value={value} digits={end.digits} min={min} max={max} step={step} label={`${name} value`} onValue={onValue} />
      )}
    </label>
  );
}

/**
 * Typed number box. While focused it shows the user's own text (a controlled `toFixed` value would rewrite "0" as "0.00"
 * mid-typing), commits each keystroke that parses inside [min, max], and on blur or Enter commits an out-of-range entry
 * (the engine clamps it) and shows the engine's value again.
 */
export function NumberField({
  value,
  digits,
  min,
  max,
  step,
  label,
  onValue,
}: {
  value: number;
  digits: number;
  min: number;
  max: number;
  step: number;
  label: string;
  onValue: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft ?? value.toFixed(digits)}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = e.target.value.trim() === "" ? NaN : Number(e.target.value);
        if (n >= min && n <= max) onValue(n);
      }}
      onBlur={() => {
        const n = draft == null || draft.trim() === "" ? NaN : Number(draft);
        if (Number.isFinite(n) && (n < min || n > max)) onValue(n);
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      aria-label={label}
      className={FIELD}
    />
  );
}
