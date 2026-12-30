import { createFileRoute } from "@tanstack/react-router";
import { isLocalHost } from "@/game/kernel/local-host";
import { getSql } from "@/lib/db";
import { captureDir } from "@/lib/submissions/capture-file.server";
import { handleSubmissions } from "@/lib/submissions/submissions.server";

const handle = ({ request }: { request: Request }) =>
  handleSubmissions(request, getSql, process.env.SUBMISSIONS_OWNER_TOKEN?.trim() || undefined, Date.now(), isLocalHost(request.headers.get("host") ?? "") ? captureDir() : null);

export const Route = createFileRoute("/api/submissions")({
  server: { handlers: { GET: handle, POST: handle } },
});
