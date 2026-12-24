/**
 * How every drawn part of every car sits on what the game binds it to, in every state (`src/game/vehicle/fit-table.test-util.ts`), worst first. No GL. Exit 1 when a part is over a limit a row holds, or could not be read.
 *
 *   node --disable-warning=ExperimentalWarning --import ./scripts/test-setup.mjs scripts/fit.mjs [--style sedan,wagon] [--part plate,cover] [--state open,torn] [--against <checkout>] [--json <file>] [--sheet <png> --sculta <binary>]
 *   … scripts/fit.mjs --backs [--style …] [--part …] [--state torn] [--json <file>]: how far each part is seen through from behind, torn off and on the car
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { thereBeside } from "./lib/fit-against.mjs";
import { stubBrowser } from "../src/game/engine/engine-headless.test-util.ts";
import { CAR_STYLE_IDS } from "../src/game/vehicle/car-variants.ts";
import { ON_CAR, onCarBacks, TORN_FROM, tornBacks, wheelBacks } from "../src/game/vehicle/fit-backs.test-util.ts";
import { builtFit, CarFit, UNCALIBRATED, UNREAD } from "../src/game/vehicle/fit-read.test-util.ts";
import { carInFitState, FIT_STATES } from "../src/game/vehicle/fit-states.test-util.ts";

const { values } = parseArgs({
  options: { backs: { type: "boolean", default: false }, style: { type: "string" }, part: { type: "string" }, state: { type: "string" }, against: { type: "string" }, json: { type: "string" }, sheet: { type: "string" }, sculta: { type: "string", default: "sculta" } },
});

/** Marks to look at, not limits: a part that has moved this far (cm) off or into its surface, or floats so far as built, or this much (cm²) more than as built showing through it. */
const LOOK = { cm: 2, cm2: 5 };
const SHEET_PLACES = 6;

/** Those of `all` that `filter` (a comma list) names, by any part of their name. */
const picked = (all, filter) => (filter === undefined ? all : all.filter((name) => filter.split(",").some((word) => name.includes(word))));
const styles = values.style === undefined ? CAR_STYLE_IDS : values.style.split(",");
const states = picked(FIT_STATES, values.state);
const strange = styles.filter((id) => !CAR_STYLE_IDS.includes(id));
if (strange.length > 0 || states.length === 0) throw new Error(`no style ${strange.join()} or no state ${values.state}: styles ${CAR_STYLE_IDS.join()}, states ${FIT_STATES.join()}`);

const cmOf = ({ off }) => off;
const cm2Of = ({ through }) => through?.fault ?? 0;
const isUnread = ({ note }) => note.startsWith(UNREAD) || note.startsWith(UNCALIBRATED);
const isOver = (row) => row.most !== null && cm2Of(row) > row.most;
const badness = (row) => (isUnread(row) ? 1e9 : isOver(row) ? 1e6 : 0) + Math.max(cmOf(row) / LOOK.cm, cm2Of(row) / (row.most ?? LOOK.cm2));

function sweep() {
  stubBrowser();
  const rows = [];
  const unclaimed = { known: new Set(), other: new Set() };
  const words = values.part?.split(",");
  const isNamed = ({ part, kind }, word) => part.includes(word) || kind.includes(word);
  // Of the other checkout (`FIT_ROOT`) a part it has not is told as not drawn there.
  const unnamed = process.env.FIT_ROOT ? [] : (words ?? []).filter((word) => !styles.some((style) => builtFit(style).held.some((held) => isNamed(held, word))));
  if (unnamed.length > 0) throw new Error(`no part or kind ${unnamed.join()} on ${styles.join()}`);
  for (const style of styles) {
    for (const state of states) {
      const fit = state === "built" ? builtFit(style) : new CarFit(style, state, carInFitState(style, state));
      for (const held of fit.held) if (words === undefined || words.some((word) => isNamed(held, word))) rows.push(...fit.rows(held.part));
      const left = fit.unclaimed();
      for (const name of left.known) unclaimed.known.add(name);
      for (const name of left.other) unclaimed.other.add(name);
    }
  }
  return { rows, known: [...unclaimed.known], other: [...unclaimed.other] };
}

/** The same sweep with the other checkout's game under this checkout's measure, in a process of its own. */
function sweepOf(checkout) {
  const dir = mkdtempSync(join(tmpdir(), "fit-"));
  const file = join(dir, "rows.json");
  const filters = ["style", "part", "state"].flatMap((name) => (values[name] === undefined ? [] : [`--${name}`, values[name]]));
  const here = (path) => fileURLToPath(new URL(path, import.meta.url));
  const run = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "--max-old-space-size=2048", "--import", here("lib/from-checkout.mjs"), "--import", here("test-setup.mjs"), here("fit.mjs"), ...filters, "--json", file], { env: { ...process.env, FIT_ROOT: resolve(checkout) }, encoding: "utf8", maxBuffer: 1 << 26 });
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${checkout} could not be read (exit ${run.status}):\n${run.stderr.slice(-2000)}`, { cause: error });
  } finally {
    rmSync(dir, { recursive: true });
  }
}

const fixed = (n) => n.toFixed(1).padStart(6);
const place = (at) => at.map((v) => v.toFixed(3)).join(",");
/** What shows and where; of a lamp the fault by its name in `lamp-cover.test-util.ts`: `floats` is its lens over 8 mm off the skin, the others name what stands over what. */
const shownAt = ({ what, at, by }) => `${what || "shows"} at ${place(at)}${by > 0 ? `, ${by.toFixed(1)} cm ${what === "floats" ? "off the skin" : "before it"}` : ""}`;
const NOWHERE = { at: [], toEye: [0, 1, 0], text: "" };

/** Where the figure that marks `row` was read. */
function whereOf(row) {
  const { fit, through } = row;
  if (through !== null && through.cm2 > 0 && cm2Of(row) / (row.most ?? LOOK.cm2) >= cmOf(row) / LOOK.cm) return { at: through.at, toEye: through.toEye, text: shownAt(through) };
  const spot = fit === null ? null : row.state !== "built" ? fit.moved : fit.out.cm >= -fit.in.cm ? fit.out : fit.in;
  return spot === null || spot.at.length === 0 ? NOWHERE : { at: spot.at, toEye: spot.normal, text: `${place(spot.at)} on ${spot.surface} face ${spot.face}${fit.hiddenBy === "" ? "" : `, ${(fit.hidden * 100).toFixed(0)} % of it under the ${fit.hiddenBy}`}${fit.setIn ? ", let into it" : ""}` };
}

const figures = ({ fit, through }) => `${fit === null ? "     -      -      -" : `${fixed(fit.out.cm)} ${fixed(fit.in.cm)} ${fixed(fit.moved.cm)}`} ${through === null ? "           -" : `${through.built.toFixed(1).padStart(5)} >${through.cm2.toFixed(1).padStart(5)}`}`;

function besideOther(row, other) {
  if (other === undefined) return "| not drawn there";
  if (other.note === "no source") return "| no source there";
  if (other.note !== "") return `| ${other.note} there`;
  return `| ${figures(other)} ${thereBeside({ cm: cmOf(row), cm2: cm2Of(row) }, { cm: cmOf(other), cm2: cm2Of(other) })}`;
}

/** The short commit of a checkout, "-dirty" where it has changes of its own. */
const commitOf = (checkout) => execFileSync("git", ["-C", checkout, "describe", "--always", "--dirty", "--exclude", "*"], { encoding: "utf8" }).trim();

/** The list to choose work from: a line a kind of part, the most often off first: in how many cars and states it shows over `LOOK.cm2` more than as built, or has moved over `LOOK.cm` (as built: floats), and the worst of each. */
function printKinds(read) {
  const kinds = Map.groupBy(read, ({ kind, part }) => [kind, ...part.split(", ").slice(1)].join(", "));
  const pairs = (rows) => new Set(rows.map(({ style, state }) => `${style} ${state}`)).size;
  const worst = (rows, figure, unit) => {
    const [row] = rows.toSorted((a, b) => figure(b) - figure(a));
    return figure(row) < 0.05 ? "none" : `worst ${figure(row).toFixed(1)} ${unit} (${row.style}, ${row.state}, ${row.part.split(", ")[0]}: ${unit === "cm2" ? shownAt(row.through) : place((row.state === "built" ? row.fit.out : row.fit.moved).at)})`;
  };
  const lines = [...kinds].map(([kind, rows]) => ({ kind, all: pairs(rows), shows: rows.filter((row) => cm2Of(row) > LOOK.cm2), moved: rows.filter((row) => cmOf(row) > LOOK.cm), rows }));
  console.log(`\nby kind, of its cars and states: shows over ${LOOK.cm2} cm2 | moved over ${LOOK.cm} cm`);
  for (const { kind, all, shows, moved, rows } of lines.toSorted((a, b) => pairs([...b.shows, ...b.moved]) - pairs([...a.shows, ...a.moved]))) console.log(`${kind.padEnd(18)}${String(pairs(shows)).padStart(3)} of ${String(all).padStart(2)}, ${worst(rows, cm2Of, "cm2")} | ${pairs(moved)}, ${worst(rows, cmOf, "cm")}`);
}

/** The table: each part of each style once, in its worst state. */
function print({ rows, known, other }, against) {
  const there = against && new Map(against.rows.map((row) => [`${row.style} ${row.state} ${row.part}`, row]));
  const read = rows.filter((row) => row.note === "" || isUnread(row)).sort((a, b) => badness(b) - badness(a));
  const seen = new Set();
  if (there) console.log(`here: ${commitOf(fileURLToPath(new URL("..", import.meta.url)))}, there: ${commitOf(values.against)} (${values.against}); the last word of a line is said of there`);
  console.log(`mark ${"style".padEnd(10)}${"state".padEnd(13)}${"part".padEnd(30)}${"out".padStart(6)} ${"in".padStart(6)} ${"moved".padStart(6)} ${"cm2 built>now"}  read${there ? " | these four columns there, and what there is beside here" : ""} | where | sits on (source)`);
  for (const row of read) {
    const key = `${row.style} ${row.part}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const mark = isUnread(row) ? "FAIL" : isOver(row) ? "OVER" : badness(row) > 1 ? "look" : "    ";
    const share = row.fit === null ? "   -" : `${(row.fit.read * 100).toFixed(0).padStart(3)}%`;
    console.log(`${mark} ${row.style.padEnd(10)}${row.state.padEnd(13)}${row.part.padEnd(30)}${figures(row)}  ${share} ${there ? `${besideOther(row, there.get(`${row.style} ${row.state} ${row.part}`))} ` : ""}| ${row.note || whereOf(row).text} | ${row.on} (${row.source})${row.most === null ? "" : `, at most ${row.most} cm2`}`);
  }
  const notes = Map.groupBy(rows.filter((row) => !read.includes(row)), ({ note }) => note);
  for (const [note, group] of notes) if (note !== "no source") console.log(`not read, ${note}: ${[...new Set(group.map(({ part, state }) => `${part} (${state})`))].join(", ")}`);
  console.log(`no source: ${[...new Set([...(notes.get("no source") ?? []).map(({ part }) => part), ...known])].join(", ") || "none"}`);
  if (other.length > 0) console.log(`drawn, and in no line of the table: ${other.join(", ")}`);
  printKinds(read);
  return read;
}

/** `--backs`: how far each part is seen through (cm²) where the first of it an eye meets is turned away and not drawn: torn off, on the car, and its wheels. Each part of each style once, in its worst state, worst first; then by part. */
function printBacks() {
  stubBrowser();
  const words = values.part?.split(",");
  const found = styles.flatMap((style) => [...TORN_FROM.flatMap((from) => tornBacks(style, from)), ...ON_CAR.flatMap((state) => onCarBacks(style, state)), ...wheelBacks(style)]);
  const rows = found.filter(({ part, state }) => (words === undefined || words.some((word) => part.includes(word))) && (values.state === undefined || values.state.split(",").some((word) => state.includes(word))));
  if (values.json !== undefined) writeFileSync(values.json, JSON.stringify(rows));
  const line = ({ style, state, part, cm2, of, at, toEye }) => `${style.padEnd(10)}${state.padEnd(20)}${part.padEnd(18)}${cm2.toFixed(0).padStart(6)} of ${of.toFixed(0).padStart(6)} cm2 | ${place(at)} from ${toEye.map((v) => v.toFixed(2)).join()}`;
  const places = Map.groupBy(rows.toSorted((a, b) => b.cm2 - a.cm2), ({ style, state, part }) => `${style} ${part} ${state.startsWith("on,") ? "on" : "off"}`);
  const holes = [...places.values()].map(([row]) => row).filter(({ cm2 }) => cm2 > LOOK.cm2);
  for (const row of holes) console.log(line(row));
  console.log(`\nby part: the styles it is seen through on by over ${LOOK.cm2} cm2, off the car | on it, and the worst of each`);
  for (const [part, all] of Map.groupBy(rows, (row) => row.part)) {
    const [off, on] = [all.filter(({ state }) => !state.startsWith("on,")), all.filter(({ state }) => state.startsWith("on,"))].map((group) => {
      const over = group.filter(({ cm2 }) => cm2 > LOOK.cm2);
      return `${new Set(over.map(({ style }) => style)).size} of ${new Set(group.map(({ style }) => style)).size}, worst ${Math.max(0, ...group.map(({ cm2 }) => cm2)).toFixed(0)}`;
    });
    console.log(`${part.padEnd(18)}${off.padEnd(26)}| ${on}`);
  }
  return holes.length;
}

if (values.backs) {
  const began = performance.now();
  const holes = printBacks();
  console.log(`${styles.length} styles in ${((performance.now() - began) / 1000).toFixed(0)} s: ${holes} parts seen through`);
  process.exit(holes > 0 ? 1 : 0);
}

const against = values.against === undefined ? null : sweepOf(values.against);
const began = performance.now();
const swept = sweep();
if (values.json !== undefined) writeFileSync(values.json, JSON.stringify(swept));
const read = print(swept, against);
const [over, unread] = [read.filter(isOver), read.filter(isUnread)];
console.log(`${styles.length} styles, ${states.length} states, ${read.length} readings in ${((performance.now() - began) / 1000).toFixed(0)} s, each part calibrated 1 cm out and in: ${over.length} over a limit, ${unread.length} not read or not calibrated, ${read.filter((row) => badness(row) > 1 && !isOver(row) && !isUnread(row)).length} to look at`);

if (values.sheet !== undefined) {
  const { drawSheet } = await import("./lib/fit-sheet.mjs");
  const places = read.filter((row) => !isUnread(row) && whereOf(row).at.length > 0).slice(0, SHEET_PLACES).map((row) => {
    const fit = new CarFit(row.style, row.state, carInFitState(row.style, row.state));
    const [part] = row.part.split(", ");
    return { title: [`${row.style}, ${row.state}: ${row.part}`, `moved ${cmOf(row).toFixed(1)} cm, ${cm2Of(row).toFixed(1)} cm2 shown`], shapes: fit.shapes(part), spot: whereOf(row).at, toEye: whereOf(row).toEye };
  });
  await drawSheet(values.sculta.includes("/") ? resolve(values.sculta) : values.sculta, values.sheet, places);
  console.log(values.sheet);
}
process.exit(over.length + unread.length > 0 ? 1 : 0);
