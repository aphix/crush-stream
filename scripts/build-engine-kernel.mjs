#!/usr/bin/env node
/**
 * Build `kernels/engine` (Rust) into `kernels/engine/engine-kernel.wasm`, the engine sound model `npm run build:motor` embeds in the worklet.
 * The deploy box has no cargo: rebuild and commit the .wasm whenever `lib.rs` changes. Needs the `wasm32-unknown-unknown` target; builds through
 * `mbx` when it is installed (`scripts/cargo.mjs`). Scalar code, no imports: a plain `WebAssembly.instantiate` runs it, in a worklet too.
 */
import { cargo } from "./cargo.mjs";
import { copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CRATE = join(ROOT, "kernels/engine");
const OUT = join(CRATE, "engine-kernel.wasm");
const env = { ...process.env, RUSTFLAGS: `--remap-path-prefix=${ROOT}=/src` };

cargo(["build", "--release", "--locked", "--target", "wasm32-unknown-unknown", "--manifest-path", join(CRATE, "Cargo.toml")], { env });
copyFileSync(join(CRATE, "target/wasm32-unknown-unknown/release/engine_kernel.wasm"), OUT);
console.log(`wrote ${OUT}`);
