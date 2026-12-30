import type { RefObject } from "react";
import { LeaveSearch } from "@/components/play-online";
import { useNetStatus } from "@/components/use-live-rooms";
import type { CrashEngine } from "@/game/engine/engine";
import { roomNoticeText, sessionText } from "@/game/net/session-text";
import { cn } from "@/lib/utils";

/**
 * One line under the top of the screen for a player in no room: why he has none, or that his search still runs, with Leave, wherever the
 * online entry's chip is not on the screen (a phone at the wheel or in a race); and there, for a guest, that there is no word from his host. Over the race menus (`MenuShell` is z-30), where Play online is tapped.
 */
export function RoomNotice({ engine }: { engine: RefObject<CrashEngine | null> }) {
  const status = useNetStatus(engine);
  const searching = status !== null && status.finding && status.role === "off";
  const waiting = status !== null && status.role === "client" && status.problem === "host-lost";
  const chipShown = (searching || waiting) && (document.querySelector("[data-online-entry]")?.getClientRects().length ?? 0) > 0;
  const showsSearch = searching && !chipShown;
  // The chip of a session is spoken itself, that of a search is not.
  const text = status === null || (waiting && chipShown) ? null : searching || waiting ? sessionText(status) : roomNoticeText(status);
  return (
    <div
      className={cn(
        "pointer-events-none fixed inset-x-0 top-[calc(max(0.5rem,env(safe-area-inset-top))+3.75rem)] z-40 flex items-center justify-center gap-1 px-4 text-center",
        // An upright phone's top strip wraps to three rows at the right, and the race standings hang at the left.
        showsSearch && "portrait:pointer-coarse:top-[calc(max(0.5rem,env(safe-area-inset-top))+11rem)] portrait:pointer-coarse:justify-end",
      )}
    >
      {/* Always there: a screen reader speaks what comes into a status it knows, not one that arrives with its words. */}
      <p role="status" className={cn("rounded-md bg-surface/85 px-3 py-1.5 text-sm text-fg", (text === null || chipShown) && "sr-only")}>
        {text}
      </p>
      {showsSearch ? <LeaveSearch engine={engine} /> : null}
    </div>
  );
}
