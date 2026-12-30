#!/usr/bin/env node
/**
 * What a capture (`.bench/captures/*.json`, or a clip's pasted text) holds, and its replay run without a screen:
 *
 *   node scripts/last-ten.mjs <file> [--picture out.jpg] [--no-replay]
 *
 * Prints the mode, the cars, the impacts and the throws, then runs the replay and prints each car's top speed and how far it ends from where the game had it
 * (the game's place is read up to a frame later). `scripts/headless-frame.mjs --clip <file> --at <s>` draws it. Exit 1 when it does not replay on this build.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const game = (path) => import(new URL(`../src/game/${path}`, import.meta.url).href);
const KPH = 3.6;
/** Seconds the scene stands before a clip plays in it: its cars and its course are made. */
const SCENE_S = 0.5;

const capturePayload = (text) => {
  if (!text.trimStart().startsWith("{")) return null;
  const file = JSON.parse(text);
  return (file.submission ?? file).payload ?? file;
};

/** The build a capture was made on, as the page sent it; null in a clip's bare text. */
const buildOf = (text) => (text.trimStart().startsWith("{") ? (JSON.parse(text).submission?.sha ?? null) : null);

/** The clip's text in a file's: a capture's own, else the file is one. */
export function clipTextOf(text) {
  const payload = capturePayload(text);
  if (payload === null) return text.trim();
  if (typeof payload.clip !== "string") throw new Error(`the capture has no replay: ${(payload.notes ?? []).join(" ")}`);
  return payload.clip;
}

/** `engine` in the scene clip `text` plays in, some frames in; the clip decoded, or why it cannot be. */
export async function enterClipScene(engine, text, advance) {
  const { decodeSaved } = await game("net/reel-codec.ts");
  const { carLayout } = await game("net/car-pose.ts");
  const { DERBY_CLIP } = await game("match/highlights.ts");
  const { OPENWORLD_ID } = await game("world/openworld/openworld-constants.ts");
  const clip = await decodeSaved(text, carLayout(engine["cars"][0]));
  if (typeof clip === "string") return clip;
  if (clip.trackId === OPENWORLD_ID || clip.trackId === DERBY_CLIP) {
    engine["setScene"](clip.trackId === DERBY_CLIP ? "derby" : "openworld");
    advance(SCENE_S);
  } else if (!engine["race"].active) engine.toggleRace();
  return clip;
}

function printCapture(payload) {
  const { hud, start, moments = [], cars = [], notes = [], errors = [] } = payload;
  console.log(`mode ${payload.mode}, ${payload.seconds.toFixed(1)} s, ${payload.address || "no settings changed"}`);
  if (start) console.log(`city seed ${start.seed}, started at hour ${start.startHour}, weather ${start.weather}, second ${moments.at(-1)?.city?.second}, clock minute ${hud?.gameMinute}`);
  for (const note of notes) console.log(`note: ${note}`);
  for (const error of errors) console.log(`error: ${error}`);
  console.log(`${cars.length} cars out, ${cars.filter((car) => car.crashed).length} crashed, ${cars.filter((car) => car.thrown).length} without a driver`);
  const last = moments.at(-1)?.city;
  if (!last) return;
  console.log(`${moments.length} rows of the city: ${last.people.length} people near and ${last.cops.length} cops out at the end`);
  const modes = new Map();
  for (const { city } of moments) for (const s of city?.suspects ?? []) modes.set(`case ${s.case} ${s.actor >= 0 ? `player ${s.actor}` : `resident ${s.resident}`}`, [...(modes.get(`case ${s.case} ${s.actor >= 0 ? `player ${s.actor}` : `resident ${s.resident}`}`) ?? []), `${s.mode}${s.holder >= 0 ? ` (cop ${s.holder})` : ""}`]);
  for (const [who, all] of modes) console.log(`  ${who}: ${all.filter((mode, at) => mode !== all[at - 1]).join(" > ")}`);
}

async function replay(text, live) {
  await (await game("deform/skin-kernel.test-util.ts")).loadSkinKernelForTest();
  await game("kernel/rapier-node.test-util.ts");
  const { bootEngine, runSeconds, stubBrowser } = await game("engine/engine-headless.test-util.ts");
  stubBrowser();
  const engine = await bootEngine({ pacer: true });
  const clip = await enterClipScene(engine, text, (seconds) => runSeconds(engine, seconds));
  if (typeof clip === "string") return clip;
  const length = clip.h.reduce((sum, h) => sum + h, 0);
  console.log(`replay: ${clip.trackId}, ${length.toFixed(2)} s, ${clip.h.length} steps, ${clip.keys.length} keyframes, ${clip.cars.length} cars, ${clip.pokes.length} doors, shots and grip changes, ${clip.knocks.length} props knocked`);
  const name = (car) => (car < 0 ? "a wall or prop" : `${clip.cars[car].slot} ${clip.cars[car].name}`);
  for (const hit of clip.hits) console.log(`  impact at ${hit.t.toFixed(2)} s: ${name(hit.a)} and ${name(hit.b)}, at ${hit.x.toFixed(1)}, ${hit.z.toFixed(1)}`);
  if (clip.hits.length > 0) console.log(`  hardest ${clip.peakKph.toFixed(0)} km/h`);
  for (const throwOut of clip.ejections) console.log(`  driver of ${name(throwOut.e.car)} thrown out at ${(clip.h.slice(0, throwOut.step).reduce((sum, h) => sum + h, 0)).toFixed(2)} s`);
  for (const strike of clip.strikes) console.log(`  somebody run down by ${name(strike.s.car)}`);
  const refused = await engine.playClip(text);
  if (refused !== null) return refused;
  const { sim } = engine["highlights"]["solo"];
  engine["race"].resetProps();
  sim.restart();
  const top = new Float64Array(sim.cars.length);
  while (!sim.done) {
    sim.advanceTo(sim.time + 1 / 60);
    for (const [at, car] of sim.cars.entries()) top[at] = Math.max(top[at], car.velocity.length());
  }
  for (const [at, { slot, style, name: called }] of clip.cars.entries()) {
    const car = sim.cars[at];
    if (car.stored) continue;
    const { x, z } = car.group.position;
    const was = live.find((one) => one.index === slot);
    const off = was === undefined ? "" : `, ${Math.hypot(was.x - x, was.z - z).toFixed(2)} m from the game's`;
    console.log(`  car ${slot} ${called} (${style}): top ${(top[at] * KPH).toFixed(0)} km/h, ends at ${x.toFixed(1)}, ${z.toFixed(1)} doing ${(car.velocity.length() * KPH).toFixed(0)}${car.crashed ? ", wrecked" : ""}${off}`);
  }
  return null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { picture: { type: "string" }, "no-replay": { type: "boolean" } } });
  if (positionals.length !== 1) throw new Error("usage: node scripts/last-ten.mjs <file> [--picture out.jpg] [--no-replay]");
  const text = readFileSync(positionals[0], "utf8");
  const payload = capturePayload(text);
  if (payload !== null) printCapture(payload);
  if (values.picture !== undefined) writeFileSync(values.picture, Buffer.from(payload.picture.split(",")[1] ?? "", "base64"));
  if (!values["no-replay"] && (payload === null || payload.clip !== null)) {
    const refused = await replay(clipTextOf(text), payload?.cars ?? []);
    if (refused !== null) console.error(`It does not replay on this build: ${refused}. It was made on ${buildOf(text) ?? "a build the file does not name"}: check that commit out.`);
    process.exit(refused === null ? 0 : 1);
  }
}
