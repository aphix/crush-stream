import type { RefObject } from "react";
import { useNetStatus } from "@/components/use-live-rooms";
import type { CrashEngine } from "@/game/engine/engine";
import { lostRoomText } from "@/game/net/session-text";
import { cn } from "@/lib/utils";

/** One line under the top of the screen for a player his room was lost to: the room's chip, which says everything else, is gone with the room. */
export function RoomNotice({ engine }: { engine: RefObject<CrashEngine | null> }) {
  const status = useNetStatus(engine);
  const text = status === null ? null : lostRoomText(status);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(max(0.5rem,env(safe-area-inset-top))+3.75rem)] z-10 flex justify-center px-4 text-center">
      {/* Always there: a screen reader speaks what comes into a status it knows, not one that arrives with its words. */}
      <p role="status" className={cn("rounded-md bg-surface/85 px-3 py-1.5 text-sm text-fg", text === null && "sr-only")}>
        {text}
      </p>
    </div>
  );
}
