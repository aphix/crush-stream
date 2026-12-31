import { useSyncExternalStore } from "react";

/** A screen too small to hold more than the driving controls: a phone, upright or on its side, not a tablet. */
const SMALL = "(max-width: 639px), (max-height: 500px)";

function subscribe(onChange: () => void): () => void {
  const query = matchMedia(SMALL);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, () => matchMedia(SMALL).matches, () => false);
}
