import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** The folder of the checkout, ignored by git, that captures go to. */
const CAPTURES = ".bench/captures";

/** Where a server run from the checkout `root` writes captures; null for a deployed one, which runs from none, whatever host a request names. */
export function captureDir(root = process.cwd()): string | null {
  return existsSync(join(root, ".git")) ? join(root, CAPTURES) : null;
}

/** Writes capture `data` as `<dir>/<time>-<scene>-<receipt>.json` and says where. */
export async function writeCapture(dir: string, id: string, data: { at: number; scene: string }): Promise<string> {
  const file = join(dir, `${new Date(data.at).toISOString().slice(0, 19).replaceAll(":", "-")}-${data.scene}-${id}.json`);
  await mkdir(dir, { recursive: true });
  await writeFile(file, JSON.stringify({ id, kind: "moment", submission: data }));
  console.info(`[capture] saved ${file}`);
  return file;
}
