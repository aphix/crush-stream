import { execFile, execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";

/**
 * WSL serves `/mnt/c` over 9p, where inotify never fires (measured: 0 `fs.watch` events for a WSL-side write), so
 * Vite's watcher misses every change there and the page never reloads. Poll the checked-out commit instead (reading
 * two small files: ~4 ms a second; stat-polling the source tree costs ~550 ms per pass over 9p), replay the files each
 * new commit changed as watcher events (Vite invalidates them, and restarts on a config change), then reload the page:
 * a merge is a new build, and hot-swapping the engine module would keep the old engine's state.
 * ponytail: commits only; an uncommitted edit under /mnt still needs a manual reload.
 */
function gitHeadWatchPlugin(): Plugin {
  return {
    name: "crush:git-head-watch",
    apply: "serve",
    configureServer(server) {
      const root = server.config.root;
      const git = join(root, ".git");
      // Only a main checkout on a Windows drive: a worktree's `.git` is a file, and ext4 has working inotify.
      if (process.platform !== "linux" || !root.startsWith("/mnt/") || !existsSync(join(git, "HEAD"))) return;
      const head = (): string | null => {
        try {
          const h = readFileSync(join(git, "HEAD"), "utf8").trim();
          if (!h.startsWith("ref: ")) return h;
          const ref = h.slice(5);
          if (existsSync(join(git, ref))) return readFileSync(join(git, ref), "utf8").trim();
          const packed = readFileSync(join(git, "packed-refs"), "utf8").split("\n");
          return packed.find((l) => l.endsWith(` ${ref}`))?.slice(0, 40) ?? null;
        } catch {
          return null;
        }
      };
      let seen = head();
      const timer = setInterval(() => {
        const now = head();
        if (!now || now === seen) return;
        const from = seen;
        seen = now;
        if (!from) return;
        execFile("git", ["diff", "--name-status", "--no-renames", from, now], { cwd: root }, (err, out) => {
          if (err) return server.config.logger.warn(`[git-head-watch] ${err.message}`);
          let n = 0;
          for (const line of out.split("\n")) {
            const [status, file] = line.split("\t");
            if (!file) continue;
            server.watcher.emit(status === "A" ? "add" : status === "D" ? "unlink" : "change", join(root, file));
            n++;
          }
          server.config.logger.info(`[git-head-watch] ${from.slice(0, 7)} -> ${now.slice(0, 7)}: ${n} files`, { timestamp: true });
          if (n) setTimeout(() => server.ws.send({ type: "full-reload", path: "*" }), 1000);
        });
      }, 1000);
      timer.unref();
      server.httpServer?.on("close", () => clearInterval(timer));
    },
  };
}

/** What of three only a page drawn by WebGPU loads (`present/webgpu-boot.ts`, by a dynamic import): the WebGPU builds and the TSL addons, which import them (`BloomNode`). */
const THREE_WEBGPU_BUILD = /[\\/]node_modules[\\/]three[\\/](?:build[\\/]three\.(?:webgpu|tsl)(?:\.nodes)?\.js$|examples[\\/]jsm[\\/]tsl[\\/])/;
const THREE_MODULE = /[\\/]node_modules[\\/]three[\\/]/;
const isWebGlVendorThree = (id: string): boolean => THREE_MODULE.test(id) && !THREE_WEBGPU_BUILD.test(id);

// Build-time deploy knobs (docs/DEPLOY.md): APP_BASE serves the app under a
// sub-path ("/crush/"; TanStack Start derives the router basepath from it), and
// NITRO_PRESET picks the server target ("node-server" for self-hosting).
const base = process.env.APP_BASE || "/";
const preset = process.env.NITRO_PRESET || "node-server";

/** The commit the bench card reports (`engine-bench.ts`); "dev" where the build has no git (a tarball, a CI without the repo). */
function buildSha(): string {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || "dev";
  } catch {
    return "dev";
  }
}

const BUILD_SHA = buildSha();

/**
 * `<base>version.json` (`{ "sha": "<short sha>" }`) in the client build, beside the assets: what a running page polls to learn a newer
 * build is deployed (`src/lib/deploy/update-check.ts`). It comes out of the same build as the page it is served with, so it can
 * never name a release the server is not yet serving.
 */
function versionFilePlugin(sha: string): Plugin {
  return {
    name: "crush:version-file",
    applyToEnvironment: (environment) => environment.name === "client",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ sha }) });
    },
  };
}

/** Installable-app manifest under the base; `display: "fullscreen"` keeps a home-screen launch fullscreen. */
const MANIFEST = `${JSON.stringify({
  name: "Crush Stream",
  short_name: "Crush Stream",
  start_url: base,
  display: "fullscreen",
  background_color: "#09090b",
  theme_color: "#09090b",
  lang: "en",
  scope: base,
  id: base,
  icons: [
    { src: `${base}icons/icon-192.png`, sizes: "192x192", type: "image/png" },
    { src: `${base}icons/icon-512.png`, sizes: "512x512", type: "image/png" },
  ],
})}\n`;

/** No page registers a worker: this one only replaces and removes any worker an older build installed, so a reload always reaches the server. */
const SELF_UNREGISTERING_SW = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", async () => {
  await self.registration.unregister();
  for (const client of await self.clients.matchAll()) {
    if (client instanceof WindowClient) client.navigate(client.url);
  }
  for (const name of await self.caches.keys()) await self.caches.delete(name);
});
`;

const PWA_FILES = { "manifest.webmanifest": MANIFEST, "sw.js": SELF_UNREGISTERING_SW };

function pwaFilesPlugin(): Plugin {
  return {
    name: "crush:pwa-files",
    applyToEnvironment: (environment) => environment.name === "client",
    generateBundle() {
      for (const [fileName, source] of Object.entries(PWA_FILES)) this.emitFile({ type: "asset", fileName, source });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = Object.keys(PWA_FILES).find((name) => req.url?.split("?")[0] === `${base}${name}`);
        if (!file) return next();
        res.setHeader("Content-Type", file.endsWith(".js") ? "text/javascript" : "application/manifest+json");
        res.end(PWA_FILES[file as keyof typeof PWA_FILES]);
      });
    },
  };
}

// `0.0.0.0:8080` is the dev server, `127.0.0.1:8081` the preview server (docs/DEPLOY.md).
export default defineConfig(({ command, isPreview }) => ({
  base,
  define: { __BUILD_SHA__: JSON.stringify(BUILD_SHA) },
  server: {
    host: "0.0.0.0",
    port: 8080,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 8081,
    strictPort: true,
  },
  resolve: { tsconfigPaths: true },
  // Rapier's wasm-bindgen glue must be one module. Pre-bundled, the chunk kept its own copy (holding the instance) while the `.wasm`'s
  // imports loaded the package's file (no instance, its own object heap): every Rust throw and Rust-to-JS callback failed in dev and left Rapier's sets borrowed.
  // needle-rs (the Minds' worker) finds its `.wasm` with `new URL(…, import.meta.url)`: pre-bundled, that URL points into the deps cache, where no `.wasm` is. phonon-tts finds its worker and `.wasm` the same way.
  optimizeDeps: { exclude: ["@dimforge/rapier3d-simd", "needle-rs", "phonon-tts"] },
  worker: { format: "es" },
  build: {
    // three.js gets its own vendor chunk: it changes only on a three upgrade, so it stays cached across game deploys.
    // The WebGPU builds are left out of it (`isWebGlVendorThree`): a group takes its modules whether they are imported statically or not.
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: "three", test: isWebGlVendorThree }] } },
    },
    // Sized for the three chunk alone; every other client chunk is under the 500 kB default.
    chunkSizeWarningLimit: 700,
    // The 2.7 kB skin kernel is under the 4 kB inline limit: Vite would put it in the engine chunk as a data URL.
    // Keep every `.wasm` a file under `<base>assets/` (own cache entry, a fetch that can fail into the JS skin).
    assetsInlineLimit: (file) => (file.endsWith(".wasm") ? false : undefined),
  },
  plugins: [
    // Reload on commits/merges where the file watcher is blind (a /mnt checkout under WSL).
    gitHeadWatchPlugin(),
    pwaFilesPlugin(),
    tailwindcss(),
    tanstackStart(),
    ...(command === "build" ? [versionFilePlugin(BUILD_SHA)] : []),
    ...(command === "build" || isPreview
      ? [
          nitro({
            preset,
            baseURL: base,
            // The self-hosted server runs signaling on PGLite, and
            // PGLite loads its .wasm/.data beside its module: ship the whole package.
            ...(preset === "node-server" ? { traceDeps: ["@electric-sql/pglite*"] } : {}),
          }),
        ]
      : []),
    viteReact(),
  ],
}));
