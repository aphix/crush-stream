import { Cloud, CloudFog, CloudHail, CloudLightning, CloudRain, CloudSnow, type LucideIcon, Minus, Plus, Snowflake, Sun } from "lucide-react";
import { type ReactNode, useId } from "react";
import { Button } from "@/components/ui/button";
import { FOCUS, FOCUS_WITHIN } from "@/components/race-menu-styles";
import { TIMES_OF_DAY, type TimeOfDay } from "@/game/match/types";
import { COURSE_WEATHERS, courseWeatherName, type WeatherChoice } from "@/game/world/openworld/weather";
import { cn } from "@/lib/utils";

/** A ←/→ adjustable row of the race menus: a number (and with `slider` a range input) stepped by `step`; pad and keyboard drive its `data-step` buttons. */
export function Stepper({
  label,
  value,
  min,
  max,
  step,
  shown,
  slider,
  hint,
  onSet,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  shown: string;
  slider?: boolean;
  /** One line under the row, inside the focus ring. */
  hint?: string;
  onSet: (value: number) => void;
}) {
  const hintId = useId();
  const set = (v: number) => onSet(Math.min(max, Math.max(min, Math.round(v * 100) / 100)));
  return (
    <div
      data-nav
      data-adjust
      tabIndex={0}
      role={slider ? "slider" : "spinbutton"}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={shown}
      aria-describedby={hint ? hintId : undefined}
      className={cn("flex min-h-11 flex-wrap items-center gap-x-2 rounded-md bg-surface-2 py-0.5 pl-2 pr-0.5 shadow-[var(--shadow-border)] pointer-fine:min-h-8", FOCUS_WITHIN)}
    >
      <span className={cn("hud-label shrink-0 text-muted", slider && "w-24 sm:w-32 phone-landscape:w-16")}>{label}</span>
      {slider ? (
        <input
          type="range"
          tabIndex={-1}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => set(Number(e.target.value))}
          aria-label={label}
          className="h-8 min-w-0 flex-1 cursor-pointer accent-current pointer-coarse:h-11"
        />
      ) : (
        <span className="flex-1" />
      )}
      <Button variant="ghost" size="icon" className="pointer-fine:size-8" tabIndex={-1} data-step="-1" aria-label={`Less ${label.toLowerCase()}`} disabled={value <= min} onClick={() => set(value - step)}>
        <Minus />
      </Button>
      {/* A word needs more room than a number; a set width, so the two buttons stay under the finger from one to the next. */}
      <span className={cn("shrink-0 text-center font-display text-lg font-semibold tabular-nums", /^\D/.test(shown) ? "w-20" : "w-10")}>{shown}</span>
      <Button variant="ghost" size="icon" className="pointer-fine:size-8" tabIndex={-1} data-step="1" aria-label={`More ${label.toLowerCase()}`} disabled={value >= max} onClick={() => set(value + step)}>
        <Plus />
      </Button>
      {hint ? (
        <p id={hintId} className="basis-full pb-1.5 pr-2 text-xs leading-snug text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** A two-way row: ←/→ or a tap on a side picks it, a tap on the row flips it. */
export function Choice({ label, off, on, value, onSet }: { label: string; off: string; on: string; value: boolean; onSet: (value: boolean) => void }) {
  const set = (v: boolean) => {
    if (v !== value) onSet(v);
  };
  const segment = (lit: boolean) =>
    cn(
      "h-11 rounded-md px-2 font-display text-sm font-medium transition-colors duration-[var(--motion-quick)] pointer-fine:h-7",
      lit ? "bg-accent text-accent-fg" : "text-muted hover:text-fg",
    );
  return (
    <div
      data-nav
      data-adjust
      tabIndex={0}
      role="group"
      aria-label={`${label}: ${value ? on : off}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) set(!value);
      }}
      className={cn("flex min-h-11 items-center gap-2 rounded-md bg-surface-2 py-0.5 pl-2 pr-0.5 shadow-[var(--shadow-border)] pointer-fine:min-h-8", FOCUS_WITHIN)}
    >
      <span className="hud-label w-24 shrink-0 text-muted sm:w-32 phone-landscape:w-16">{label}</span>
      <div className="grid flex-1 grid-cols-2 gap-0.5 rounded-md bg-surface p-0.5">
        <button type="button" tabIndex={-1} data-step="-1" aria-pressed={!value} onClick={() => set(false)} className={segment(!value)}>
          {off}
        </button>
        <button type="button" tabIndex={-1} data-step="1" aria-pressed={value} onClick={() => set(true)} className={segment(value)}>
          {on}
        </button>
      </div>
    </div>
  );
}

const TIME_OF_DAY_LABEL: Record<TimeOfDay, string> = { daytime: "Daytime", sunset: "Sunset", nighttime: "Nighttime" };

/** The setup menus' Time of day row (the Race and Survival menus share it): the sky and the light the course is drawn in. */
export function TimeOfDayRow({ value, onSet }: { value: TimeOfDay; onSet: (value: TimeOfDay) => void }) {
  return (
    <Stepper
      label="Time of day"
      value={TIMES_OF_DAY.indexOf(value)}
      min={0}
      max={TIMES_OF_DAY.length - 1}
      step={1}
      shown={TIME_OF_DAY_LABEL[value]}
      hint="The sky and the light: midday sun, a low golden sunset, or moonlight with the street lamps on"
      onSet={(k) => onSet(TIMES_OF_DAY[k]!)}
    />
  );
}

/** The one Weather row of every menu that sets a race up or runs one again. */
export function WeatherRow({ value, onSet }: { value: WeatherChoice; onSet: (value: WeatherChoice) => void }) {
  const at = Math.max(0, COURSE_WEATHERS.findIndex((choice) => choice === value));
  return (
    <Stepper
      label="Weather"
      value={at}
      min={0}
      max={COURSE_WEATHERS.length - 1}
      step={1}
      shown={courseWeatherName(COURSE_WEATHERS[at]!)}
      hint="Rain, storm and fog are for the eyes; sleet, snow and ice take the grip from everybody alike, rivals too"
      onSet={(k) => onSet(COURSE_WEATHERS[k]!)}
    />
  );
}

const WEATHER_ICON: Record<WeatherChoice, LucideIcon> = { auto: Cloud, clear: Sun, rain: CloudRain, storm: CloudLightning, fog: CloudFog, sleet: CloudHail, ice: Snowflake, snow: CloudSnow };

/** The small mark on a campaign course that gives it a weather of its own, a press a step; muted while it has the campaign's (`value` absent). `isTight`: the icon alone. */
export function WeatherMark({ course, value, onTap, isTight, className }: { course: string; value: WeatherChoice | undefined; onTap: () => void; isTight?: boolean; className?: string }) {
  const Icon = WEATHER_ICON[value ?? "auto"];
  const shown = value ? courseWeatherName(value) : "Campaign's weather";
  const label = `Weather on ${course}: ${value ? shown : "the campaign's"}`;
  return (
    <button
      type="button"
      data-nav
      aria-label={label}
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onTap}
      className={cn("relative flex h-11 shrink-0 items-center gap-1.5 rounded-md bg-surface-2 text-xs shadow-[var(--shadow-border)] hover:bg-surface pointer-fine:h-8", isTight ? "w-11 justify-center" : "px-2", value ? "text-fg" : "text-muted", FOCUS, "focus:z-10", className)}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      {isTight ? null : shown}
    </button>
  );
}

/** A course card of a setup menu's grid: name over blurb, lit when picked (`round`: the campaign's play order, shown before the name; `mark`: its `WeatherMark`). */
export function CourseCard({ name, blurb, on, round, mark, onPick }: { name: string; blurb: string; on: boolean; round?: number; mark?: ReactNode; onPick: () => void }) {
  return (
    <div className="flex flex-col gap-px">
      <button
        type="button"
        data-nav
        aria-pressed={on}
        onClick={onPick}
        className={cn(
          "relative flex min-h-11 flex-1 flex-col items-start rounded-md px-2 py-1.5 text-left shadow-[var(--shadow-border)] transition-colors duration-[var(--motion-quick)]",
          on ? "bg-accent text-accent-fg" : "bg-surface-2 text-fg hover:bg-surface",
          mark && "rounded-b-none",
          FOCUS,
          "focus:z-10",
        )}
      >
        <span className="font-display text-lg font-semibold leading-tight">
          {round ? <span data-round={round}>{round}. </span> : null}
          {name}
        </span>
        <span className={cn("mt-1 text-xs leading-snug", on ? "text-accent-fg" : "text-muted")}>{blurb}</span>
      </button>
      {mark}
    </div>
  );
}
