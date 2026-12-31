import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronRight, ChevronUp, Globe, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/sheet";
import type { HudProps } from "@/components/hud";
import { PlayOnline } from "@/components/play-online";
import { publicKindOf } from "@/components/scene-picks";
import { useAutoNext } from "@/components/use-auto-next";
import { useCoarsePointer } from "@/components/use-coarse-pointer";
import { HostForm } from "@/components/online-host";
import { newDraft, type HostDraft } from "@/components/online-host-shared";
import { JoinForm } from "@/components/online-join";
import { useOnlineSlot } from "@/components/online-slot";
import { SessionDetails } from "@/components/online-session";
import { useLiveRooms, useNetStatus } from "@/components/use-live-rooms";
import { stepRow } from "@/components/use-pad-menu";
import { leaveFollowUp } from "@/game/hud/online-leave";
import { netDeepLink } from "@/game/hud/share-url";
import { sessionText } from "@/game/net/session-text";
import { NET_TX, type NetTx } from "@/game/net/net-ports";
import { cn } from "@/lib/utils";

/** Taps stay 44 px tall on phones, 32 px with a mouse. */
const TAP = "h-11 pointer-fine:h-8";
/** What the open desktop panel leaves free at the screen edge and between it and the pill. */
const PANEL_GAP_PX = 8;
const keepFocus = (e: { preventDefault: () => void }): void => e.preventDefault();

type Tab = "host" | "join";

/**
 * The one online entry (docs/MULTIPLAYER.md), under the title at the top left, or in the header corner of whichever race menu is up
 * (`online-slot.ts`: above the menu's backdrop, never over its text). Offline it is "Play online" (one tap into a public room of the game
 * in play) and "Online", whose panel hosts a room (every game, public or private) or joins one (the live list of every game, or a
 * password). Once a session is on, or a search runs, it is the chip instead, with Leave, and its panel holds the room's password, QR,
 * lobby gate, peers and ping. It polls the relay only while the Join list is open, and its buttons never take keyboard focus from the game.
 */
export function OnlineEntry({ engine, state }: Pick<HudProps, "engine" | "state">) {
  const race = state.race;
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("host");
  const [draft, setDraft] = useState<HostDraft | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [joinTx, setJoinTx] = useState<NetTx>(NET_TX.rtc);
  /** A `?net=host&room=CODE` link: fills the hosting form with a private room of that password. */
  const [seed, setSeed] = useState<{ code: string; tx: NetTx } | null>(null);
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const coarse = useCoarsePointer();
  const slot = useOnlineSlot();
  const status = useNetStatus(engine);
  const online = status !== null && (status.role !== "off" || status.finding);
  const hasSession = status !== null && status.role !== "off";
  const rooms = useLiveRooms(!online && open && tab === "join", true);
  const [autoNext] = useAutoNext();

  // `?net=host&room=CODE` opens the panel with the password filled in (hosting takes a click); `?net=join` joins on load (use-deep-link-join.ts).
  useEffect(() => {
    const link = netDeepLink(window.location.search);
    if (!link || link.join) return;
    setOpen(true);
    setTab("host");
    setSeed({ code: link.code, tx: link.tx });
  }, []);

  // The desktop panel hangs from the pill, fixed to the screen (a menu's box clips anything absolute) and scrolling inside the space left below it, so it never runs off a short screen. A phone gets a full-screen sheet instead and needs none of this.
  useLayoutEffect(() => {
    if (!open || coarse) return;
    const fit = (): void => {
      const pill = anchor.current;
      if (!pill) return;
      const r = pill.getBoundingClientRect();
      const side = slot ? { right: Math.max(PANEL_GAP_PX, window.innerWidth - r.right) } : { left: Math.max(PANEL_GAP_PX, r.left) };
      setPlace({ top: r.bottom + 4, maxHeight: Math.max(0, window.innerHeight - r.bottom - 2 * PANEL_GAP_PX), ...side });
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [open, online, coarse, slot]);

  const leave = (): void => {
    const e = engine.current;
    if (!e) return;
    const followUp = leaveFollowUp(e.net.role, race !== null, e.showOpenWorld);
    e.net.leave();
    if (followUp === "close-race") e.toggleRace();
    else if (followUp === "quit-race") e.raceCommand({ type: "quit" });
    setOpen(false);
  };

  const menu = open && !hasSession ? engine.current?.net.courseMenu() : undefined;
  const hosting = draft ?? (menu ? { ...newDraft(menu), ...(seed ? { visibility: "private" as const, code: seed.code, tx: seed.tx } : {}) } : null);
  const tabButton = (t: Tab, label: string) => (
    <Button key={t} className={cn(TAP, "flex-1 px-2 text-xs pointer-coarse:text-sm")} variant={tab === t ? "default" : "secondary"} aria-pressed={tab === t} onMouseDown={keepFocus} onClick={() => setTab(t)}>
      {label}
    </Button>
  );
  // The panel is a form of its own: its keys never reach the open menu's (Esc, Enter, arrows) or the game's; a release goes through, or a key held as it opened would stay down.
  const panelKeys = {
    onKeyDown: (e: KeyboardEvent<HTMLElement>): void => {
      if (e.key === "Escape") setOpen(false);
      const row = (e.key === "ArrowLeft" || e.key === "ArrowRight") && e.target instanceof Element ? e.target.closest("[data-adjust]") : null;
      if (row) stepRow(row, e.key === "ArrowLeft" ? -1 : 1);
      e.nativeEvent.stopPropagation();
    },
  };
  const body = hasSession ? (
    // On a phone the chip carries no Leave (a stray tap on it must not drop the room): the sheet does.
    <SessionDetails engine={engine} state={state} status={status} onLeave={coarse ? leave : undefined} />
  ) : (
    <div className="space-y-2">
      <div className="flex gap-1" role="group" aria-label="Online">
        {tabButton("host", "Host")}
        {tabButton("join", "Join")}
      </div>
      {tab === "host" && hosting ? (
        <HostForm engine={engine} draft={hosting} weather={state.weather} onDraft={setDraft} onHosted={() => setOpen(false)} />
      ) : (
        <JoinForm engine={engine} rooms={rooms} code={joinCode} onCode={setJoinCode} tx={joinTx} onTx={setJoinTx} onJoined={() => setOpen(false)} />
      )}
    </div>
  );
  const panelOpen = open && (hasSession || !online);

  const entry = (
    // Watching a car, a phone on its side has no room for it: Prev and Next stand where it would end.
    <div ref={anchor} data-online-entry className={cn("pointer-events-auto relative w-fit max-w-[calc(100vw-1rem)]", !hasSession && race === null && state.seat !== "global" && "phone-landscape:hidden")}>
      {/* Mounted before its words, or a screen reader says nothing. A search is spoken by `RoomNotice`, which is there when this is not. */}
      <span className="sr-only" role="status" aria-live="polite">{hasSession ? sessionText(status, false) : ""}</span>
      {online ? (
        <div className="hud-panel flex items-center gap-1 py-1 pl-1 pr-1 pointer-coarse:p-0">
          <button
            type="button"
            disabled={!hasSession}
            className={cn(TAP, "flex min-w-0 items-center gap-2 rounded-md px-2 text-left")}
            onMouseDown={keepFocus}
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            aria-label="Online session details"
          >
            <span className="size-2 shrink-0 rounded-full bg-signal-green" aria-hidden />
            <p className="min-w-0 font-display text-sm leading-tight tabular-nums pointer-fine:max-sm:text-xs" aria-hidden>
              {sessionText(status)}
            </p>
            {hasSession ? coarse ? <ChevronRight className="shrink-0" /> : open ? <ChevronUp className="shrink-0" /> : <ChevronDown className="shrink-0" /> : null}
          </button>
          {/* A search has no sheet to leave from, so its chip has Leave on a phone too. */}
          {coarse && hasSession ? null : (
            <Button variant="ghost" size="sm" className={cn(TAP, "shrink-0 px-2 pointer-coarse:min-w-11")} onMouseDown={keepFocus} onClick={leave} aria-label="Leave online match" data-touch-control={hasSession ? undefined : "leave-search"}>
              <LogOut />
              <span className="hidden sm:inline">Leave</span>
            </Button>
          )}
        </div>
      ) : (
        <div className="flex items-center gap-1">
          <PlayOnline engine={engine} kind={publicKindOf(state)} autoNext={autoNext} className={cn(TAP, "px-3")} onPlay={() => setOpen(false)} />
          <Button variant="secondary" size="sm" className={cn(TAP, "gap-1.5 px-3 pointer-coarse:min-w-11")} onMouseDown={keepFocus} onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Online: host or join a room">
            <Globe />
            {coarse ? null : "Online"}
            {coarse ? null : open ? <ChevronUp /> : <ChevronDown />}
          </Button>
        </div>
      )}
      {panelOpen && !coarse ? (
        <div className="hud-panel fixed z-50 w-[min(20rem,calc(100vw-1rem))] overflow-y-auto p-2 text-xs" style={{ background: "var(--color-surface)", ...place }} {...panelKeys}>
          {body}
        </div>
      ) : null}
      {/* The phone's panel is a full-screen sheet on the page itself: the pill may sit in a menu card whose transform would make `fixed` relative to the card. */}
      {panelOpen && coarse
        ? createPortal(
            <div className="fixed inset-0 z-50" {...panelKeys}>
              <Sheet edge="full" title="Online" onClose={() => setOpen(false)}>
                <div className="mx-auto w-full max-w-md space-y-2 pb-2 pr-2 text-sm phone-landscape:max-w-3xl">{body}</div>
              </Sheet>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
  return slot ? createPortal(entry, slot) : <div className="pointer-events-none relative z-20 mt-1">{entry}</div>;
}
