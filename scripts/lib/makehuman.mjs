// MakeHuman's base mesh, shape targets, joints and bone weights (CC0 1.0), read from a cache in assets-src/ (git-ignored) that is filled from the project's repository at one commit.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const COMMIT = "a8bc2d54ff0ac92e78ff71431b1023eda42bf482";
const SOURCE = `https://raw.githubusercontent.com/makehumancommunity/makehuman/${COMMIT}/makehuman/data`;
const CACHE = resolve(import.meta.dirname, "..", "..", "assets-src", "makehuman", COMMIT);
/** Each asset file says so itself: the .obj and .target files in their first lines, the weights in a field. */
const CC0 = /released as CC0|"license": "CC0"/;

/** The text of MakeHuman's data file `path`; throws when it does not state that it is CC0. */
async function read(path) {
  const file = join(CACHE, path);
  if (!existsSync(file)) {
    const answer = await fetch(`${SOURCE}/${path}`);
    if (!answer.ok) throw new Error(`${SOURCE}/${path}: HTTP ${answer.status}`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, await answer.text());
  }
  const text = readFileSync(file, "utf8");
  if (!CC0.test(text.slice(0, 2000))) throw new Error(`${path} does not state that it is CC0`);
  return text;
}

/** The base mesh: `positions` (decimetres, y up, facing +z) of the body and its helpers, the body's `quads`, and each helper group's vertices by name. */
export async function readBase() {
  const positions = [];
  const groups = new Map();
  let faces = [];
  for (const line of (await read("3dobjs/base.obj")).split("\n")) {
    const [kind, ...rest] = line.trim().split(/\s+/);
    if (kind === "v") positions.push(...rest.map(Number));
    else if (kind === "g") groups.set(rest[0], (faces = groups.get(rest[0]) ?? []));
    else if (kind === "f") faces.push(rest.map((corner) => Number(corner.split("/")[0]) - 1));
  }
  const verticesOf = (name) => [...new Set(groups.get(name).flat())];
  return { positions: Float64Array.from(positions), quads: groups.get("body"), verticesOf };
}

/** One target: the vertices it moves and how far each goes at its whole weight. */
export async function readTarget(name) {
  const vertices = [];
  const moves = [];
  for (const line of (await read(`targets/${name}.target`)).split("\n")) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 4 || parts[0] === "#") continue;
    vertices.push(Number(parts[0]));
    moves.push(Number(parts[1]), Number(parts[2]), Number(parts[3]));
  }
  return { vertices, moves };
}

/** `positions` with each target of `mix` (name: weight) added. */
export async function blended(positions, mix) {
  const out = positions.slice();
  for (const [name, weight] of Object.entries(mix)) {
    const { vertices, moves } = await readTarget(name);
    for (let i = 0; i < vertices.length; i++) for (let k = 0; k < 3; k++) out[vertices[i] * 3 + k] += weight * moves[i * 3 + k];
  }
  return out;
}

/** The default skeleton's weights: bone name to [vertex, weight] pairs. */
export async function readWeights() {
  return new Map(Object.entries(JSON.parse(await read("rigs/default_weights.mhw")).weights));
}
