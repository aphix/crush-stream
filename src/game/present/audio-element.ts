/** The element's event for "this source's file is known, its length and all" (once a source, not on a resume). */
export const LOADED_EVENT = "loadedmetadata";

/** Lets go of the element's file: it stops streaming. */
export function releaseSource(element: HTMLAudioElement): void {
  element.pause();
  element.removeAttribute("src");
  element.load();
}

/** Whether `play()` was only cut short, by a pause or another source right after it: no failure. */
export function isPlayAborted(reason: unknown): boolean {
  return reason instanceof DOMException && reason.name === "AbortError";
}
