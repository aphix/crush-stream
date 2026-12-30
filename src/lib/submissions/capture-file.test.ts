import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isLocalHost } from "../../game/kernel/local-host.ts";
import { captureDir } from "./capture-file.server.ts";
import { MAX_JSON_BYTES } from "./kinds.ts";
import { handleSubmissions } from "./submissions.server.ts";

const CLIP = "U0NITAAqIAAAAAAAAAAA";
const PICTURE = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";

describe("given a server run from a checkout on this PC", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "captures-"));
  });
  afterEach(() => rm(root, { recursive: true }));

  let from = 0;
  const post = (clip: string): Request => {
    const body = { kind: "moment", sha: "3295bad", at: Date.UTC(2026, 11, 30, 1, 2, 3), ua: "Test", screen: { w: 800, h: 600, dpr: 1 }, scene: "openworld", settings: { seed: 7 }, payload: { picture: PICTURE, log: [], clip } };
    return new Request("http://x/api/submissions", { method: "POST", headers: { "content-type": "application/json", "content-encoding": "gzip", "x-forwarded-for": `10.77.0.${++from}` }, body: gzipSync(JSON.stringify(body)) });
  };
  const noDatabase = () => Promise.reject(new Error("a capture on this PC needs no database"));

  // mutation: sed -i 's/existsSync(join(root, ".git"))/true/' src/lib/submissions/capture-file.server.ts
  it("when a server asks where captures go, then only one run from a checkout has a folder", async () => {
    expect(captureDir(root), "a deployed server").toBe(null);
    await mkdir(join(root, ".git"));
    expect(captureDir(root)).toBe(join(root, ".bench/captures"));
  });

  // mutation: sed -i 's/ || \/^192.*$/;/' src/game/kernel/local-host.ts
  it("when a page's host is read, then this PC and its own network are local and nothing else is", () => {
    for (const host of ["localhost:8080", "127.0.0.1:8081", "[::1]:8080", "192.168.1.20:8080", "10.0.0.4", "172.20.3.1:80"]) expect(isLocalHost(host), host).toBe(true);
    for (const host of ["", "example.org", "10.example.org", "172.32.0.1", "localhost.example.org"]) expect(isLocalHost(host), host).toBe(false);
  });

  // mutation: sed -i 's/if (parsed.data.kind === KIND.moment \&\& files !== null)/if (false)/' src/lib/submissions/submissions.server.ts
  it("when a capture is posted, then it lies in the folder under its time and scene with its clip whole, and the answer says where", async () => {
    const reply = await handleSubmissions(post(CLIP), noDatabase, undefined, 0, root);
    expect(reply.status).toBe(201);
    const { id, file } = (await reply.json()) as { id: string; file: string };
    expect(await readdir(root)).toEqual([`2026-12-30T01-02-03-openworld-${id}.json`]);
    const kept = JSON.parse(await readFile(file, "utf8")) as { submission: { payload: { clip: string } } };
    expect(kept.submission.payload.clip).toBe(CLIP);
  });

  // mutation: sed -i '/^  if (bytes.length > MAX_JSON_BYTES\[kind\]) return/d' src/lib/submissions/submissions.server.ts
  it("when a capture is over its limit, then it is refused as too large and nothing is written", async () => {
    const reply = await handleSubmissions(post("A".repeat(MAX_JSON_BYTES.moment)), noDatabase, undefined, 0, root);
    expect(reply.status).toBe(413);
    expect(await reply.json()).toEqual({ error: "too large" });
    expect(await readdir(root)).toHaveLength(0);
  });
});
