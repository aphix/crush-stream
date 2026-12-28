import { useState } from "react";
import { useCoarsePointer } from "@/components/use-coarse-pointer";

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
