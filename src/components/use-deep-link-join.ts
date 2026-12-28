import { useEffect, useRef, type RefObject } from "react";
import type { CrashEngine } from "@/game/engine/engine";
import { netDeepLink } from "@/game/hud/share-url";

/** `?net=join&room=CODE[&tx=bc]` joins that room once, when the engine is up (`booted`). Lives with the page, not with the online entry, which comes and goes with the HUD. */
export function useDeepLinkJoin(engine: RefObject<CrashEngine | null>, booted: boolean): void {
  /** The page builds its engine again for another renderer: the link has had its join by then, and the room is in the `#` while he is in it. */
  const joined = useRef(false);
  useEffect(() => {
    if (!booted || joined.current) return;
    joined.current = true;
    const link = netDeepLink(window.location.search);
    if (!link?.join) return;
    engine.current?.net.join(link.code, link.tx);
  }, [engine, booted]);
}
