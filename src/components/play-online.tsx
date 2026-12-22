import type { RefObject } from "react";
import { LogOut } from "lucide-react";
import { GAME_LABEL } from "@/components/game-label";
import { Button } from "@/components/ui/button";
import type { CrashEngine } from "@/game/engine/engine";
import type { PublicKind } from "@/game/net/net-ports";

type PlayOnlineProps = { engine: RefObject<CrashEngine | null>; kind: PublicKind; autoNext: boolean; className: string; onPlay: () => void };

/** One tap into the best open public room of `kind`, or a fresh one. No icon: with one, it and the Online pill are wider than the 152 px a 360 px phone has for both. */
export function PlayOnline({ engine, kind, autoNext, className, onPlay }: PlayOnlineProps) {
  const label = `Play online: ${GAME_LABEL[kind]}`;
  const play = (): void => {
    onPlay();
    void engine.current?.net.publicMatch(kind, autoNext);
  };
  return (
    <Button size="sm" className={className} onMouseDown={(e) => e.preventDefault()} onClick={play} aria-label={label} title={label} data-touch-control="play-online">
      Play online
    </Button>
  );
}

/** Ends the search from the line over the game (`RoomNotice`), where the entry's chip is not on the screen. */
export function LeaveSearch({ engine }: Pick<PlayOnlineProps, "engine">) {
  return (
    <Button variant="secondary" size="sm" className="pointer-events-auto h-11 gap-1.5 px-3 pointer-fine:h-8" onMouseDown={(e) => e.preventDefault()} onClick={() => engine.current?.net.leave()} aria-label="Stop looking for a room" data-touch-control="leave-search">
      <LogOut />
      Leave
    </Button>
  );
}
