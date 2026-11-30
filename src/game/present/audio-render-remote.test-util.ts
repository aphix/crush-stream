import { type RenderJob, runJob } from "./ambient-jobs.ts";

/** A stand-in for `audio-render-remote.ts`: each distinct job is rendered once, on this thread, and every result is handed over before `renderOffThread` returns. */
export function syncRemote(): { renderOffThread: (jobs: RenderJob[], onResult: (job: RenderJob, data: Float32Array | null) => void) => { cancel(): void } } {
  const rendered = new Map<string, Float32Array>();
  return {
    renderOffThread: (jobs, onResult) => {
      for (const job of jobs) {
        const key = JSON.stringify(job);
        let data = rendered.get(key);
        if (data === undefined) rendered.set(key, (data = runJob(job)));
        onResult(job, data);
      }
      return { cancel: () => {} };
    },
  };
}
