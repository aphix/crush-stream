import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { Ellipsis, Sparkles } from "lucide-react";
import { PanelHeader } from "@/components/hud-panels";
import { Named, PersonSearch } from "@/components/person-links";
import { FOLDED, UNFOLDED_SCROLL, useKeptOpen, useKeptPanelFold } from "@/components/use-panel-fold";
import type { CrashEngine } from "@/game/engine/engine";
import { headHeight, headWidth, isShortLine } from "@/game/hud/head-labels";
import type { HeadHud, LevelHud, MindHud } from "@/game/hud/mind-readers";
import type { MindNeedleHud, NeedleHud } from "@/game/hud/needle-report";
import type { SocietyHud } from "@/game/hud/society-report";
import type { NeedleAsk, ThoughtNow } from "@/game/present/minds/ask-log";
import { cn } from "@/lib/utils";

/** Whose thought it is: a spark for Needle's own, dots while it still thinks, nothing for the rules'. */
function ThoughtMark({ by }: { by: ThoughtNow["by"] }) {
  if (by === "rules") return null;
  return by === "needle" ? <Sparkles role="img" aria-label="Needle's own" className="mr-1 inline size-3 text-accent" /> : <Ellipsis role="img" aria-label="Needle is thinking" className="mr-1 inline size-3 text-accent" />;
}

/** Who the people nearest the eye are and what they think or do, over their heads. The page asks the engine for the places each frame, and only while labels are up. */
export function HeadThoughts({ heads, engine }: { heads: HeadHud[] | null; engine: RefObject<CrashEngine | null> }) {
  const labels = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(() => {
    if (heads === null || heads.length === 0) return;
    const ids = heads.map((head) => head.id);
    let frame = 0;
    const place = () => {
      const spots = engine.current?.layHeads(ids, window.innerWidth, window.innerHeight);
      for (let at = 0; spots !== undefined && at < ids.length; at++) {
        const label = labels.current[at];
        if (label) label.style.transform = `translate(${spots[at * 2]}px, ${spots[at * 2 + 1]}px)`;
      }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [heads, engine]);
  if (heads === null) return null;
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
      {heads.map((head, at) => (
        <div
          key={head.id}
          ref={(label) => {
            labels.current[at] = label;
          }}
          className="absolute left-0 top-0 flex flex-col justify-end"
          style={{ width: headWidth(window.innerWidth), height: headHeight(window.innerWidth), transform: "translate(-9999px, 0)" }}
        >
          <div className="rounded-md bg-surface/85 px-1.5 py-0.5 text-center text-xs leading-4 text-fg">
            <p className="truncate font-semibold">{head.name}</p>
            <p className={isShortLine(window.innerWidth) ? "truncate" : "line-clamp-2"}>{head.line}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

/** localStorage keys of what the player folds away here: the two panels and Needle's exchange. */
const KEPT = { mind: "crush.hud.mind", society: "crush.hud.society", needle: "crush.hud.needle" } as const;

function DebugPanel({ title, about, reading, kept, children }: { title: string; about?: number; reading?: string; kept: string; children: ReactNode }) {
  const fold = useKeptPanelFold(kept);
  return (
    // Opaque: the labels over people's heads pass behind it.
    <aside className={cn("hud-panel pointer-events-auto mt-1 bg-surface min-h-0 w-64 max-w-full space-y-1.5 overflow-y-auto overscroll-contain p-2 text-xs", UNFOLDED_SCROLL, fold?.open === false && FOLDED)} aria-label={title}>
      {fold ? (
        <PanelHeader title={title} reading={reading} fold={fold} />
      ) : (
        <p className="font-display text-sm font-semibold leading-tight">
          <Named text={title} own={about} />
        </p>
      )}
      {children}
    </aside>
  );
}

function Levels({ levels }: { levels: LevelHud[] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
      {levels.map(({ label, level }) => (
        <div key={label} className="grid min-w-0 grid-cols-[1fr_auto] gap-x-1">
          <dt className="truncate text-muted first-letter:uppercase">{label}</dt>
          <dd className="tabular-nums">{Math.round(level * 100)} %</dd>
          <dd aria-hidden className="col-span-2 h-1 overflow-hidden rounded-full bg-surface-2">
            <span className="block h-full bg-accent" style={{ width: `${level * 100}%` }} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Lines({ title, lines }: { title: string; lines: { resident: number; text: string }[] }) {
  if (lines.length === 0) return null;
  return (
    <section>
      <p className="hud-label">{title}</p>
      <ul className="space-y-0.5 text-muted">
        {lines.map(({ resident, text }, row) => (
          <li key={row}>
            <Named text={text} own={resident} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Counts({ title, counts }: { title: string; counts: { label: string; count: number }[] }) {
  if (counts.length === 0) return null;
  return (
    <section>
      <p className="hud-label">{title}</p>
      <dl className="grid grid-cols-2 gap-x-3">
        {counts.map(({ label, count }) => (
          <div key={label} className="flex min-w-0 justify-between gap-1">
            <dt className="truncate text-muted">{label}</dt>
            <dd className="tabular-nums">{count}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** What Needle picked beside what the rules alone would have; loud where the two differ. */
function Judgement({ ask }: { ask: NeedleAsk }) {
  return (
    <>
      <p className={cn(ask.differs ? "font-semibold text-accent" : "text-muted")}>
        {ask.became} after {ask.seconds.toFixed(1)} s{ask.differs ? ", unlike the rules" : ""}
      </p>
      {ask.pick === null ? null : <p>{ask.kind === "decision" ? "Needle's idea" : "Needle"}: {ask.pick}</p>}
      <p className="text-muted">Rules alone: {ask.rules}</p>
    </>
  );
}

/** What Needle was asked about one person and what it said, word for word, folded away: a debug reading, not hers. */
function NeedleExchange({ needle }: { needle: MindNeedleHud }) {
  const [open, setOpen] = useKeptOpen(KEPT.needle);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="space-y-0.5 break-words">
      {/* The keys stay the game's: a header that kept the focus would take Space and Enter. */}
      <summary onMouseDown={(e) => e.preventDefault()} className="hud-label cursor-pointer select-none hover:text-fg">
        Needle: {needle.status}
      </summary>
      {needle.idea === null ? null : <p>{needle.idea.text}</p>}
      {needle.asks.length === 0 ? <p className="text-muted">Not asked lately</p> : null}
      {needle.asks.map((ask) => (
        <div key={ask.kind} className="space-y-0.5">
          <p>
            <span className="text-muted">Asked for a {ask.kind}: </span>
            <Named text={ask.query} own={ask.resident} />
          </p>
          <p>
            <span className="text-muted">Could pick: </span>
            {ask.choices}
          </p>
          <p>
            <span className="text-muted">Said: </span>
            <span className="font-mono">{ask.answer ?? "nothing in time"}</span>
          </p>
          <Judgement ask={ask} />
        </div>
      ))}
    </details>
  );
}

/** Needle's totals and its latest asks. */
function NeedleFeed({ needle }: { needle: NeedleHud }) {
  return (
    <section className="space-y-1 break-words">
      <p className="hud-label">Needle: {needle.status}</p>
      <p>{needle.totals}</p>
      <ul className="space-y-1">
        {needle.asks.map((ask, row) => (
          <li key={row}>
            <p className="font-semibold">
              <Named text={ask.who} own={ask.resident} />
            </p>
            <Judgement ask={ask} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The facts a folded mind panel still reads (a phone's): how she feels, why, and what she is doing. */
const READ_FACTS = 3;

/** One person's whole mind, or what is known of a cop or an animal: whoever is aimed at, or stands beside the player. */
export function MindPanel({ mind }: { mind: MindHud }) {
  const hers = (lines: string[]) => lines.map((text) => ({ resident: mind.id, text }));
  return (
    <DebugPanel title={mind.title} about={mind.id} reading={mind.facts.slice(0, READ_FACTS).map(({ text }) => text).join(" · ")} kept={KEPT.mind}>
      {mind.needle?.thought == null ? null : (
        <p className="text-sm leading-snug">
          <ThoughtMark by={mind.needle.thought.by} />
          {mind.needle.thought.text}
        </p>
      )}
      <Levels levels={mind.levels} />
      <dl className="space-y-0.5">
        {mind.facts.map(({ label, text }) => (
          <div key={label}>
            <dt className="inline text-muted">{label}: </dt>
            <dd className="inline">
              <Named text={text} />
            </dd>
          </div>
        ))}
      </dl>
      <Lines title="Today" lines={hers(mind.plan)} />
      {/* A cop and an animal weigh nothing the game could show. */}
      <section className={cn(mind.verdict === null && mind.options.length === 0 && "hidden")}>
        <p className="hud-label">Weighed at the last decision</p>
        {mind.verdict === null ? null : <p>{mind.verdict}</p>}
        <ul>
          {mind.options.map((option, row) => (
            <li key={row} className={cn("flex justify-between gap-2", option.chosen ? "font-semibold text-fg" : "text-muted")}>
              <span className="min-w-0 truncate">{option.text}</span>
              <span className="tabular-nums">{option.score}</span>
            </li>
          ))}
        </ul>
      </section>
      <Lines title="Feed" lines={hers(mind.feed)} />
      {mind.needle === null ? null : <NeedleExchange needle={mind.needle} />}
    </DebugPanel>
  );
}

/** The society's numbers, live. */
export function SocietyPanel({ society, stat }: { society: SocietyHud; stat: number }) {
  return (
    <DebugPanel title={`Society, day ${society.day}: ${society.alive} people`} reading={society.whereabouts.map(({ label, count }) => `${count} ${label}`).join(" · ")} kept={KEPT.society}>
      <PersonSearch stat={stat} ranking={society.ranking} />
      <Counts title="Where they are" counts={society.whereabouts} />
      <Counts title="In trouble" counts={society.law} />
      <section>
        <p className="hud-label">Average needs</p>
        <Levels levels={society.needs} />
      </section>
      {society.needle === null ? null : <NeedleFeed needle={society.needle} />}
      <Counts title="Moods" counts={society.moods} />
      <Counts title="Set out for this hour" counts={society.chosen} />
      <Counts title="Today" counts={society.today} />
      <Lines title="Latest" lines={society.events} />
    </DebugPanel>
  );
}
