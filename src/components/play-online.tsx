import type { RefObject } from "react";
import { GAME_LABEL } from "@/components/game-label";
import { Button } from "@/components/ui/button";
import type { CrashEngine } from "@/game/engine/engine";
import type { PublicKind } from "@/game/net/net-ports";

type PlayOnlineProps = { engine: RefObject<CrashEngine | null>; kind: PublicKind; className: string; onPlay: () => void };

/** One tap into the best open public room of `kind`, or a fresh one. No icon: with one, it and the Online pill are wider than the 152 px a 360 px phone has for both. */
export function PlayOnline({ engine, kind, className, onPlay }: PlayOnlineProps) {
  const label = `Play online: ${GAME_LABEL[kind]}`;
  const play = (): void => {
    onPlay();
    void engine.current?.net.publicMatch(kind);
  };
  return (
    <Button size="sm" className={className} onMouseDown={(e) => e.preventDefault()} onClick={play} aria-label={label} title={label}>
      Play online
    </Button>
  );
}
