import { X } from "lucide-react";

/** What became of the Renderer the player (or his link) asked for: the engine being built again on it, or why WebGL draws instead. Over the engine's black veil, behind which WebGPU opens. */
export function RendererNotice({ starting, refused, onDismiss }: { starting: boolean; refused: string | null; onDismiss: () => void }) {
  const text = starting ? "Starting the renderer…" : refused === null ? null : `${refused}: drawing with WebGL`;
  if (text === null) return null;
  return (
    <div role="status" className="pointer-events-auto fixed bottom-24 left-1/2 z-[110] flex max-w-[calc(100vw-1rem)] -translate-x-1/2 items-center gap-2 rounded-lg bg-surface px-3 py-2 text-xs text-fg shadow-[var(--shadow-border)] sm:bottom-16">
      <span>{text}</span>
      {starting ? null : (
        <button type="button" aria-label="Dismiss" title="Dismiss" className="grid size-7 shrink-0 place-items-center rounded text-muted hover:text-fg" onClick={onDismiss}>
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}
