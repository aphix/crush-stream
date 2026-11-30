import type { RenderJob } from "./ambient-jobs.ts";

/** What the stand-in for the audio worker did: `held` queues each bank job until `deliver` sends it; `mainCalls` counts the synthesis calls made outside it. */
export const bank = {
  held: false,
  inWorker: false,
  mainCalls: 0,
  queue: [] as (() => void)[],
  deliver(count: number): void {
    for (let sent = 0; sent < count && this.queue.length > 0; sent++) this.queue.shift()!();
  },
};

/** `render` that counts a call made outside the worker stand-in in `bank.mainCalls`. */
export function counted<Args extends unknown[]>(render: (...args: Args) => void): (...args: Args) => void {
  return (...args) => {
    if (!bank.inWorker) bank.mainCalls++;
    render(...args);
  };
}

const rendered = new Map<string, Float32Array>();

/** The `audio-render-remote` module with the worker replaced by `runJob` run here, once per distinct job in the file, handed over at once or held for `bank.deliver`. */
export async function workerStandIn(): Promise<{ renderOffThread: (jobs: RenderJob[], onResult: (job: RenderJob, data: Float32Array | null) => void) => { cancel: () => void } }> {
  // Dynamic: a static import would load hit-synth while its own mock factory waits on this file.
  const { runJob } = await import("./ambient-jobs.ts");
  const samplesOf = (job: RenderJob): Float32Array => {
    const key = JSON.stringify(job);
    let data = rendered.get(key);
    if (data === undefined) {
      bank.inWorker = true;
      try {
        data = runJob(job);
      } finally {
        bank.inWorker = false;
      }
      rendered.set(key, data);
    }
    return data;
  };
  return {
    renderOffThread: (jobs, onResult) => {
      let live = true;
      for (const job of jobs) {
        const deliver = (): void => {
          if (live) onResult(job, samplesOf(job));
        };
        if (bank.held) bank.queue.push(deliver);
        else deliver();
      }
      return {
        cancel: () => {
          live = false;
        },
      };
    },
  };
}
