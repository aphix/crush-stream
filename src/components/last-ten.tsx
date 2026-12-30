import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { History } from "lucide-react";
import type { HudProps } from "@/components/hud";
import { Button } from "@/components/ui/button";
import type { CrashEngine } from "@/game/engine/engine";
import type { HudStore } from "@/game/hud/hud-store";
import { sendSubmission } from "@/lib/submissions/status";
import { cn } from "@/lib/utils";

const never = () => () => {};

/** The capture tool's button, a thumb wide, in the flow of the corner it stands in so that it covers nothing; nothing while the tool is off. The server draws none: it cannot know whose page it is. */
export function LastTenButton({ state, engine, className }: Pick<HudProps, "state" | "engine"> & { className?: string }) {
  const inPage = useSyncExternalStore(never, () => true, () => false);
  if (!inPage || !state.showLastTen) return null;
  return (
    <Button
      variant="ghost"
      data-touch-control="last-ten"
      data-keep-idle
      aria-label="Save the last 10 seconds"
      title="Save the last 10 seconds (F8, or hold Back on the pad)"
      className={cn("hud-panel pointer-events-auto h-14 touch-none select-none gap-2 px-4 text-sm font-semibold [&_svg]:size-6", className)}
      onClick={() => engine.current?.captureLastTen()}
    >
      <History />
      Last 10 s
    </Button>
  );
}

/** Sends what each press kept, once, whichever of the button, the key and the pad it was. */
export function LastTenSender({ store, engine }: { store: HudStore; engine: RefObject<CrashEngine | null> }) {
  const presses = useSyncExternalStore(store.subscribe, () => store.get().lastTenPresses, () => 0);
  const sent = useRef(0);
  useEffect(() => {
    if (presses === sent.current) return;
    sent.current = presses;
    const kept = engine.current?.takeLastTen();
    if (kept) void sendSubmission("moment", () => kept.catch((error: unknown) => (error instanceof Error ? error.message : "the capture failed")));
  }, [presses, engine]);
  return null;
}
