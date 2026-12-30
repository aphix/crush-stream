import { useState } from "react";
import { useCoarsePointer } from "@/components/use-coarse-pointer";
import { useStoredString } from "@/components/use-stored-string";

/** A scene panel folded to its header row: everything after the first child hides (the `idle:` panels already rely on the header being the first child). */
export const FOLDED = "[&>:not(:first-child)]:hidden";
/** An unfolded phone panel scrolls inside instead of growing over the road. */
export const UNFOLDED_SCROLL = "pointer-coarse:max-h-[50dvh] pointer-coarse:overflow-y-auto pointer-coarse:overscroll-contain";

/** A phone panel's open state; null on a fine pointer, where every panel is always open and keeps its desktop header. */
export type PanelFold = { open: boolean; toggle: () => void };

export function usePanelFold(startOpen: boolean): PanelFold | null {
  const touch = useCoarsePointer();
  const [open, setOpen] = useState(startOpen);
  return touch ? { open, toggle: () => setOpen(!open) } : null;
}

const OPEN = "open";

/** A fold the player set stays as he left it in this browser (shut until he opens it), whatever takes its panel away meanwhile: a cop or an animal between two people, a reload. */
export function useKeptOpen(key: string): [boolean, (open: boolean) => void] {
  const [kept, keep] = useStoredString(key, "", "");
  return [kept === OPEN, (open) => keep(open ? OPEN : "")];
}

/** `usePanelFold`, kept under `key` (`useKeptOpen`). */
export function useKeptPanelFold(key: string): PanelFold | null {
  const touch = useCoarsePointer();
  const [open, setOpen] = useKeptOpen(key);
  return touch ? { open, toggle: () => setOpen(!open) } : null;
}
