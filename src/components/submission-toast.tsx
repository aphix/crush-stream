import { useState, useSyncExternalStore } from "react";
import { Check, Copy, X } from "lucide-react";
import { copyText } from "@/lib/clipboard";
import { dismissStatus, getStatus, subscribeStatus, type Status } from "@/lib/submissions/status";

const WHAT = { bench: "Benchmark", capture: "Capture", flag: "Flagged clip", report: "Report", moment: "Last 10 seconds" } as const;
/** A replay's text longer than this is copied by its receipt id: a chat window takes no more. */
const PASTE_MAX = 60_000;

/**
 * The last submission's outcome over the game (whatever started it): the receipt id to keep, with a copy button, or why
 * nothing went. It stays until dismissed, so a solo view's exit tap or the bench loop moving on does not lose it.
 */
export function SubmissionToast() {
  const status = useSyncExternalStore(subscribeStatus, getStatus, () => null);
  if (!status) return null;
  return (
    <div
      role={status.phase === "failed" ? "alert" : "status"}
      className="pointer-events-auto fixed bottom-24 left-1/2 z-[60] flex max-w-[calc(100vw-1rem)] -translate-x-1/2 items-center gap-2 rounded-lg bg-surface px-3 py-2 text-xs text-fg shadow-[var(--shadow-border)] sm:bottom-16"
    >
      <Line status={status} />
      {status.phase === "sending" ? null : (
        <button type="button" aria-label="Dismiss" title="Dismiss" className="grid size-7 shrink-0 place-items-center rounded text-muted hover:text-fg" onClick={dismissStatus}>
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}

/** The last ten seconds kept: what was saved, the text to paste (its receipt when that is too long), and where it went. */
function Kept({ status }: { status: Exclude<Status, { phase: "sending" }> }) {
  const [copied, setCopied] = useState(false);
  const text = status.text ?? "";
  const sent = status.phase === "sent";
  const value = sent && (text === "" || text.length > PASTE_MAX) ? status.id : text;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className={sent ? "text-sm font-semibold" : "text-signal-red"}>{sent ? status.said : `Not sent: ${status.message}`}</span>
      {value === "" ? null : (
        <span className="flex items-center gap-2">
          <input readOnly value={value} aria-label="Text to paste" className="h-9 w-56 min-w-0 rounded bg-surface-2 px-2 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
          <button
            type="button"
            className="h-9 shrink-0 rounded bg-surface-2 px-3 font-semibold hover:bg-accent hover:text-accent-fg"
            onClick={() => {
              void copyText(value).then((ok) => {
                if (!ok) return;
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1600);
              });
            }}
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </span>
      )}
      {sent && status.file !== undefined ? <code className="truncate text-muted">{status.file}</code> : null}
    </div>
  );
}

function Line({ status }: { status: Status }) {
  const [copied, setCopied] = useState(false);
  if (status.phase !== "sending" && status.said !== undefined) return <Kept status={status} />;
  if (status.phase === "sending") return <span>Sending {WHAT[status.kind].toLowerCase()}...</span>;
  if (status.phase === "failed") {
    return (
      <span className="text-signal-red">
        {WHAT[status.kind]} not sent: {status.message}
      </span>
    );
  }
  return (
    <>
      <span>{WHAT[status.kind]} sent. Receipt</span>
      <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-sm tracking-wider select-all">{status.id}</code>
      <button
        type="button"
        aria-label="Copy receipt id"
        title="Copy receipt id"
        className="grid size-7 shrink-0 place-items-center rounded bg-surface-2 hover:bg-accent hover:text-accent-fg"
        onClick={() => {
          void copyText(status.id).then((ok) => {
            if (!ok) return;
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
          });
        }}
      >
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
      </button>
    </>
  );
}
