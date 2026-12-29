/** Two runs of the bench loop side by side, map by map: the lines `fetch-submissions.mjs --pair` prints. */

/** The stretches of a run (the bench's own `PAGE_PHASES`): a hitch row holds an index into them. */
const STRETCHES = ["warm", "window", "ab-pace", "ab-detail", "ab-fx", "ab-sky", "replay", "sweep", "ab-draw", "ab-scale", "ab-shadow", "ab-time", "ab-fx-scale", "ab-sound"];
const WARM = "warm";
const WINDOW = "window";
const SKY = "ab-sky";
const REPLAY = "replay";
/** Each A/B's cells on the card (`field`), its stretch of the run, its title in the card's `switches`, and the held settings (`heldSettings`) its cells' names state in the run's place. */
const AB_GROUPS = [
  { field: "abPace", stretch: "ab-pace", title: "pacer", states: ["pace"] },
  { field: "abDetail", stretch: "ab-detail", title: "detail", states: ["detail"] },
  { field: "abFx", stretch: "ab-fx", title: "fx", states: ["tier"] },
  { field: "abSky", stretch: SKY, title: "sky", states: ["sky"] },
  { field: "abDraw", stretch: "ab-draw", title: "draw", states: ["draw"] },
  { field: "abFxScale", stretch: "ab-fx-scale", title: "fx × scale", states: ["tier", "scale"] },
  { field: "abShadow", stretch: "ab-shadow", title: "shadow", states: ["shadow"] },
  { field: "abTime", stretch: "ab-time", title: "time", states: ["time"] },
];
const COLUMNS = [{ field: "fps", title: "fps", decimals: 0 }, { field: "cpuMs", title: "CPU ms", decimals: 1 }, { field: "drawMs", title: "draw ms", decimals: 2 }, { field: "gpuMs", title: "GPU ms", decimals: 2 }];
const SIDES = ["A", "B"];

/** Keys of a card's settings that are the run's own draw or a reading, not a setting. */
const RUN_NOISE = new Set(["seed", "session", "casters", "probe", "level", "timerStepMs"]);
/** A side is at the display's limit within this share of its refresh rate, and a window ran steady at it when its slowest frames are at most this much longer than its median. */
const AT_REFRESH = 0.98;
const STEADY_RATIO = 1.1;
const UNSTEADY_PCT = 20;
const HITCH_FLAG_PCT = 1;
/** The most the bench counts of one gap in a cell's `wallS` (its `FRAME_DT_CAP_S`); a settle time and a hitch's own ms are whole. */
const GAP_CAP_MS = 100;
/** A stretch's clock starts within a frame of its first gap, and a cell's rounds differ by a frame: the timetable is right to a few frames. */
const CLOCK_SLACK_S = 0.1;
const VALUE_CHARS = 60;
const WITHIN_SPREAD = "within spread";
const NO_SPREAD = "no base cell to judge by";
const BASE_CELL = "base cell";
/** Held settings the line above the table leaves out: they are named only where two cards differ in them. */
const UNSHOWN = new Set(["page", "scenery", "strip"]);

const LEGEND = [
  "A / B in every column. A cell is compared only when every setting its name does not state is the same on both sides.",
  "The spread is how far the same setting moved by itself during this run: the base cell, which every A/B but the pacer's has, is read up to six times while the race goes on (highest over lowest, the wider side's).",
  "B against A calls a difference only when the larger number is more times the smaller than that spread, whichever run is named first; the rest are within spread. Its percentage is B's change in % of A.",
  "Not called: fps on a map whose base cell reached the refresh limit, where it could not move; GPU ms where one side's reading lacks the upscaler.",
  "Under the base cell: the medians' difference, and apart when every reading of one side is above every reading of the other, else overlap.",
  "Hitches inside a cell are taken out of its numbers (out of): fps, CPU and draw ms, on an older card fps alone; never GPU ms, since the card has no GPU time for one frame.",
  "Flags: refresh = at the display's limit; focus = the page lost focus or left full screen while the cell was scored; unsteady = the sim's cost swung 20 % or more second to second; upscaled = drawn under scale 1 by one renderer's upscaler; hitch = hitches still in a number that moved the mean by over 1 % (every tier of a replay says so: the card does not tell which tier they fell in).",
];

/** A card's list of records: the wire's `{ keys, rows }` table (each record an array of values in the keys' order) as records, or a list a card from before the tables carries as it is. */
export function rowsOf(table) {
  if (Array.isArray(table)) return table;
  if (!table || !Array.isArray(table.keys) || !Array.isArray(table.rows)) return [];
  return table.rows.map((row) => Object.fromEntries(table.keys.map((key, k) => [key, key === "causes" && typeof row[k] === "string" ? row[k].split("+").filter(Boolean) : row[k]])));
}

/** The key with the largest share in a card's `{ name: % }` record. */
export const topShare = (shares) => Object.entries(shares ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "?";

const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const shown = (value, decimals) => (typeof value === "number" ? value.toFixed(decimals) : "n/a");
const tableRow = (cells) => `| ${cells.join(" | ")} |`;
const tableHead = (titles) => [tableRow(titles), `|${titles.map(() => "---").join("|")}|`];
const longest = (hitches) => Math.round(Math.max(...hitches.map((h) => h.ms)));
const sum = (list, of) => list.reduce((total, one) => total + of(one), 0);
const signed = (value, decimals) => `${value > 0 ? "+" : ""}${shown(value, decimals)}`;
const afterSwitch = (hitch) => hitch.causes.includes("setting-switch");

/** The scale a run's scene was drawn at, to two decimals: in a browser zoomed out to 90 % WebGL holds the page's raw 0.8955 and WebGPU 0.9. */
const sceneScale = (settings) => Math.round((settings.sceneScale ?? settings.pixelRatio) * 100) / 100;

/** The page a run's canvas filled (CSS px), to a pixel or two: the canvas is the page times its ratio, floored. */
const pageOf = ({ canvas, pixelRatio }) => canvas.split("x").map((pixels) => Math.round(pixels / pixelRatio)).join("x");

/** Whether one page can fill both runs' canvases: floored at a ratio under 1, a canvas is that of several page sizes. */
function samePage(...runs) {
  return [0, 1].every((side) => {
    const [a, b] = runs.map(({ canvas, pixelRatio }) => ({ pixels: Number(canvas.split("x")[side]), ratio: pixelRatio }));
    return a.pixels / a.ratio < (b.pixels + 1) / b.ratio && b.pixels / b.ratio < (a.pixels + 1) / a.ratio;
  });
}

/** The strip a run was benched on, without where its leader got to; null on another map. */
const stripShape = ({ strip }) => (strip ? { spec: strip.spec, body: strip.body, racers: strip.racers } : null);

/** What every cell of a card holds but the setting its own name says. */
function heldSettings({ result }) {
  const { settings } = result;
  return {
    tier: settings.fxTier,
    scale: sceneScale(settings),
    canvas: settings.canvas,
    detail: topShare(result.detailPct),
    draw: settings.quality?.draw ?? "auto",
    shadow: settings.quality?.shadow ?? "auto",
    sky: settings.skyPin ?? settings.sky,
    time: settings.night ? "night" : "day",
    pace: "adaptive",
    epicenter: settings.epicenter ? "on" : "off",
    page: pageOf(settings),
    scenery: settings.scenery ?? "on",
    strip: JSON.stringify(stripShape(result)),
  };
}

/** The held settings two cards differ in. The canvas is not one: it follows from the page, the scale and the renderer (WebGL shrinks it to the scale, WebGPU upscales into it). */
function unequalSettings(a, b) {
  const [heldA, heldB] = [a, b].map(heldSettings);
  const differs = { canvas: () => false, page: () => !samePage(a.result.settings, b.result.settings) };
  return Object.keys(heldA).filter((name) => (differs[name] ? differs[name]() : heldA[name] !== heldB[name]));
}

/** The held settings a cell's own name states: none for the window and the base cell. */
function statedBy(cell) {
  const [field] = cell.split(" ");
  return field === REPLAY ? ["tier"] : (AB_GROUPS.find((group) => group.field === field)?.states ?? []);
}

/** The hitches still in a number whose frames ran at `fps` for `wallS` seconds, and how far they moved the mean (%). */
const stillIn = (hitches, { fps, wallS }) => ({ kept: hitches, movedPct: sum(hitches, (h) => h.ms - 1000 / fps) / (10 * wallS) });

/** A scored cell without its hitches: their frames, and what the bench counted of their gaps. An older card's hitch rows hold the next frame's costs, so its CPU and draw ms keep theirs. */
function withoutHitches(cell, hitches, ownFrame) {
  if (hitches.length === 0) return cell;
  const frames = cell.frames - hitches.length;
  const fps = frames / (cell.wallS - sum(hitches, (h) => Math.min(h.ms, GAP_CAP_MS)) / 1000);
  if (!ownFrame) return { ...cell, fps, out: hitches, ...stillIn(hitches, cell) };
  const mean = (field) => (cell[field] * cell.frames - sum(hitches, (h) => h[field])) / frames;
  return { ...cell, fps, cpuMs: mean("cpuMs"), drawMs: mean("drawMs"), out: hitches };
}

/** Every cell of a card by the name its row prints, as an A/B block carries its numbers. */
function cellsOf(result, hitches) {
  const { frameMs, cpuMs, renderMs, gpuMs } = result;
  const hitchesOf = (cell) => hitches.filter((h) => h.cell === cell);
  const scored = (cell, block) => [cell, withoutHitches(block, hitchesOf(cell), result.hitches?.ownFrame)];
  const cells = new Map([
    scored(WINDOW, { frames: result.frames, fps: result.fps, wallS: result.wallS, simSpreadPct: result.simSpreadPct, cpuMs: cpuMs.mean, drawMs: renderMs.mean, gpuMs: gpuMs?.mean }),
    ["window median", { fps: 1000 / frameMs.p50, cpuMs: cpuMs.p50, drawMs: renderMs.p50, gpuMs: gpuMs?.p50 }],
    // Without its hitches the low is a frame between the 95th and the 99th percentile, and the card lists none of those.
    ["window 1 % low", { fps: result.fpsLow1, ...stillIn(hitchesOf(WINDOW), result) }],
  ]);
  for (const { field } of AB_GROUPS) for (const [arm, block] of Object.entries(result[field] ?? {})) cells.set(...scored(`${field} ${arm}`, block));
  const inReplay = hitches.filter((h) => h.stretch === REPLAY);
  for (const [tier, t] of Object.entries(result.replay?.tiers ?? {})) cells.set(`replay ${tier}`, { fps: t.fps, cpuMs: t.cpuMs.mean, drawMs: t.renderMs.mean, gpuMs: t.gpuMs, ...stillIn(inReplay, t) });
  return cells;
}

/** When each cell was scored, seconds into its stretch: an A/B is its switches in turn, each a settle and then a block. The replay's tiers have no times on the card, so each has the whole stretch. */
function blocksOf(result, hitches) {
  const switches = rowsOf(result.switches);
  const blocks = [{ cell: WINDOW, stretch: WINDOW, from: 0, to: Infinity }];
  for (const { field, stretch, title } of AB_GROUPS) {
    const own = switches.filter((s) => s.stretch === title);
    const hangs = hitches.filter((h) => h.stretch === stretch && !afterSwitch(h) && h.ms > GAP_CAP_MS);
    let end = 0;
    for (const { arm, settleS } of own) {
      const from = end + settleS;
      end = from + result[field][arm].wallS / own.filter((s) => s.arm === arm).length;
      // What a hang ran past the cap is in no block's `wallS`, and puts every later one back.
      while (hangs[0]?.startS < end) end += (hangs.shift().ms - GAP_CAP_MS) / 1000;
      blocks.push({ cell: `${field} ${arm}`, stretch, from, to: end });
    }
  }
  for (const tier of Object.keys(result.replay?.tiers ?? {})) blocks.push({ cell: `replay ${tier}`, stretch: REPLAY, from: 0, to: Infinity });
  return blocks;
}

/** The cell whose numbers a hitch is in. None after a switch (the log marks those frames), in the warm-up, in the replay, and past the last sky block, where the run's own sky is drawn again unmarked. */
function cellOfHitch(hitch, blocks) {
  if (afterSwitch(hitch) || hitch.stretch === REPLAY) return undefined;
  const own = blocks.filter((b) => b.stretch === hitch.stretch);
  if (hitch.stretch === SKY && hitch.startS > own.at(-1)?.to + CLOCK_SLACK_S) return undefined;
  return own.findLast((b) => b.from <= hitch.startS + CLOCK_SLACK_S)?.cell;
}

/** A card's hitches, each with its stretch and when its gap began: `atS` is the end of the engine's work in the frame that made the gap, on an older card in the frame after it. */
function hitchesOf({ hitches }) {
  return rowsOf(hitches?.rows).map((h) => ({ ...h, stretch: STRETCHES[h.phase], startS: h.atS - (h.cpuMs + (hitches.ownFrame ? 0 : h.ms)) / 1000 }));
}

function readCard(one) {
  const { settings: loop, payload } = one.submission;
  const { result } = payload;
  const logged = hitchesOf(result);
  const blocks = blocksOf(result, logged);
  const hitches = logged.map((h) => ({ ...h, cell: cellOfHitch(h, blocks) }));
  return { id: one.id, loop, result, renderer: result.renderer ?? "webgl", cells: cellsOf(result, hitches), blocks, hitches, events: rowsOf(result.pageEvents) };
}

/** The cards of loop session `session` in its cycle `cycle`, by step; a step posted twice is its last card. */
function cardsOf(ones, session, cycle) {
  const own = ones.filter((one) => one.kind === "bench" && one.submission.settings?.session === session && one.submission.settings.loop === cycle);
  if (own.length === 0) throw new Error(`no bench card of loop session ${session}, cycle ${cycle}`);
  return new Map(own.toSorted((a, b) => a.receivedAt.localeCompare(b.receivedAt)).map((one) => [one.submission.settings.step, readCard(one)]));
}

/** The display's refresh rate as a session shows it: its highest fps, once a window ran steady at it; null when none did. */
function refreshOf(cards) {
  const results = cards.map((card) => card.result);
  const top = Math.max(...cards.flatMap((card) => [...card.cells.values()].filter((cell) => cell.wallS).map((cell) => cell.fps)));
  return results.some((r) => r.fps >= AT_REFRESH * top && r.frameMs.p95 <= STEADY_RATIO * r.frameMs.p50) ? top : null;
}

/** Whether the page was hidden, unfocused or out of full screen while `cell` was scored. */
function lostFocus({ blocks, events }, cell) {
  return blocks.some((block) => {
    if (block.cell !== cell) return false;
    const states = events.filter((e) => e.phase === block.stretch);
    return states.some((e, i) => !(e.visible && e.focused && e.fullscreen) && e.atS < block.to && (states[i + 1]?.atS ?? Infinity) > block.from);
  });
}

/** The scale a cell was drawn at: its own name's (`high@0.5`), else the run's. */
const scaleOf = (card, cell) => Number(/@([\d.]+)$/.exec(cell)?.[1] ?? sceneScale(card.result.settings));

/** WebGPU rebuilds a scale under 1 with an upscaler, whose passes its GPU timer does not time. */
const lacksUpscaler = (card, cell) => card.renderer === "webgpu" && scaleOf(card, cell) < 1;

function hitchFlags({ out, kept, movedPct }, side) {
  const [plural, max] = out?.length > 1 ? ["es", "max "] : ["", ""];
  return [
    ...(out ? [`${out.length} hitch${plural} out of ${side}${kept ? "'s fps" : ""} (${max}${longest(out)} ms)`] : []),
    ...(movedPct > HITCH_FLAG_PCT ? [`hitch ${side} (${kept.length}x, max ${longest(kept)} ms, ${shown(movedPct, 1)} %)`] : []),
  ];
}

function flagsOf(cards, refresh, cell) {
  const flag = (name, holds, tail = "") => {
    const sides = SIDES.filter((_, i) => holds(cards[i], refresh[i]));
    return sides.length ? [`${name} ${sides.join("+")}${tail}`] : [];
  };
  const upscaled = (card) => lacksUpscaler(card, cell);
  return [
    ...flag("refresh", (card, rate) => rate !== null && card.cells.get(cell).fps >= AT_REFRESH * rate),
    ...flag("focus", (card) => lostFocus(card, cell)),
    ...flag("unsteady", (card) => card.cells.get(cell).simSpreadPct >= UNSTEADY_PCT),
    ...(cards[0].renderer === cards[1].renderer ? [] : flag("upscaled", upscaled)),
    ...flag("GPU", upscaled, " without the upscaler"),
    ...cards.flatMap((card, i) => hitchFlags(card.cells.get(cell), SIDES[i])),
  ].join(", ");
}

/** The readings of the cell every A/B of a card but the pacer's (it pins the pacer) holds in common, lowest first, a list a column. */
function baseReadings(card) {
  const held = heldSettings(card);
  const names = [`abFx ${held.tier}`, `abSky ${held.sky}`, `abDraw ${held.draw}`, `abFxScale ${held.tier}@${held.scale}`, `abShadow ${held.shadow}`, `abTime ${held.time}`];
  return COLUMNS.map(({ field }) => names.map((name) => card.cells.get(name)?.[field]).filter((value) => typeof value === "number").sort((a, b) => a - b));
}

function median(sorted) {
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

const NO_YARDSTICK = { spreads: COLUMNS.map(() => null), cuts: {} };

/** The base cell's spread over both sides' readings (`base`), a column each; null where there is none to judge by, with why in `cuts`, by field: a side's fps reached its refresh limit, or a side read the column less than twice. */
function yardstickOf(base, refresh) {
  const cuts = {};
  const spreads = COLUMNS.map(({ field }, i) => {
    const readings = base.map((columns) => columns[i]);
    const fewest = Math.min(...readings.map((sorted) => sorted.length));
    if (field === "fps" && readings.some((fps, side) => refresh[side] !== null && fps.at(-1) >= AT_REFRESH * refresh[side])) cuts.fps = "base at refresh";
    else if (fewest < 2) cuts[field] = fewest === 1 ? "base read once" : "base not read";
    else return Math.max(...readings.map((sorted) => sorted.at(-1) / sorted[0]));
    return null;
  });
  return { spreads, cuts };
}

/** Why a column of `cell` is not called, by its field: the yardstick's own cuts, and a GPU reading without the upscaler on one side alone. */
function cutsOf(cards, cell, { cuts }) {
  const without = SIDES.filter((_, i) => lacksUpscaler(cards[i], cell));
  return without.length === 1 ? { ...cuts, gpuMs: `${without[0]} without the upscaler` } : cuts;
}

const changePct = (a, b) => (100 * (b - a)) / a;

/** Where A and B are further apart than the base cell's spread, the larger number over the smaller, each with B's change in % of A; then the columns `cuts` keeps from being called, with why. */
function called(a, b, spreads, cuts) {
  if (spreads.every((spread) => spread === null)) return NO_SPREAD;
  const read = COLUMNS.map((column, i) => ({ ...column, spread: spreads[i], cut: cuts[column.field] })).filter(({ field }) => typeof a[field] === "number" && typeof b[field] === "number");
  const judged = read.filter(({ cut }) => cut === undefined);
  const differences = judged.flatMap(({ field, title, decimals, spread }) => {
    const [ours, theirs] = [a[field], b[field]];
    const share = ours === 0 ? "" : ` (${signed(changePct(ours, theirs), 0)} %)`;
    return Math.max(ours, theirs) / Math.min(ours, theirs) > spread ? [`${title} ${signed(theirs - ours, decimals)}${share}`] : [];
  });
  const said = differences.length ? [`**${differences.join(", ")}**`] : judged.length ? [WITHIN_SPREAD] : [];
  return [...said, ...read.filter(({ cut }) => cut !== undefined).map(({ title, cut }) => `${title} not called (${cut})`)].join("; ");
}

/** B's readings of the base cell against A's, a column each: the medians' difference, and whether the two sides' readings overlap. */
function baseAgainst(base, cuts) {
  return COLUMNS.map(({ field }, i) => {
    if (cuts[field]) return `n/a (${cuts[field]})`;
    const [a, b] = base.map((columns) => columns[i]);
    return `${signed(changePct(median(a), median(b)), 0)} %, ${a[0] > b.at(-1) || b[0] > a.at(-1) ? "apart" : "overlap"}`;
  });
}

/** Every setting that differs between `a` and `b`, as `name A / B`. */
function differing(a, b, path = "") {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => !RUN_NOISE.has(key)).flatMap((key) => {
    if (isRecord(a[key]) && isRecord(b[key])) return differing(a[key], b[key], `${path}${key}.`);
    const [ours, theirs] = [a[key], b[key]].map((value) => JSON.stringify(value) ?? "none");
    return ours === theirs ? [] : [`${path}${key} ${ours.slice(0, VALUE_CHARS)} / ${theirs.slice(0, VALUE_CHARS)}`];
  });
}

/** A card's settings as one record, the ones the run really used over the page's own. Antialias comes first: WebGL and WebGPU runs differ in it, and it is part of what a draw costs. */
const settingsOf = ({ loop, result }) => ({ antialias: result.settings.antialias, ...loop, build: result.build, ...result.settings, strip: stripShape(result), device: result.device });

/** How many of a hitch table's hitches its rows leave out: it keeps the longest. */
const leftOut = (table) => table.count - rowsOf(table.rows).length;

function hitchLines(cards) {
  const row = (label, hitches) => {
    const causes = new Map();
    for (const cause of hitches.flatMap((h) => (h.causes.length ? h.causes : ["none seen"]))) causes.set(cause, (causes.get(cause) ?? 0) + 1);
    return tableRow([label, hitches.length, hitches.length ? longest(hitches) : "", [...causes].map(([cause, n]) => `${cause} ${n}`).join(", ")]);
  };
  const lines = tableHead(["Hitches", "count", "longest ms", "causes"]);
  const notes = [];
  for (const [i, { hitches, result }] of cards.entries()) {
    if (!result.hitches) continue;
    const side = SIDES[i];
    const sweep = result.sweepHitches ?? { count: 0, rows: [] };
    const inCell = hitches.filter((h) => h.cell !== undefined);
    const outside = hitches.filter((h) => h.cell === undefined);
    lines.push(
      row(`${side} in the window or a scored block`, inCell),
      row(`${side} after a switch, unscored`, outside.filter((h) => h.stretch !== WARM && h.stretch !== REPLAY)),
      row(`${side} warm-up`, outside.filter((h) => h.stretch === WARM)),
      row(`${side} replay`, outside.filter((h) => h.stretch === REPLAY)),
      row(`${side} sweep before the warm-up`, rowsOf(sweep.rows)),
    );
    notes.push(`${side}: ${result.hitches.count} hitches, ${leftOut(result.hitches)} not on the card; sweep ${sweep.count}, ${leftOut(sweep)} not on the card (a table keeps its longest: the others are still in the numbers of the cells they fell in).`);
    if (!result.hitches.ownFrame) notes.push(`${side} is an older card: the causes here, and the cpu, sim and draw ms on its hitch rows, are unreliable (they are the next frame's); setting-switch holds.`);
  }
  return [...lines, ...notes];
}

function pairLines(step, cards, refresh) {
  const [a, b] = cards;
  const [heldA, heldB] = cards.map(heldSettings);
  const heldLine = (name) => `${name} ${heldA[name] === heldB[name] ? heldA[name] : `${heldA[name]} / ${heldB[name]}`}`;
  const unequal = unequalSettings(a, b);
  const base = cards.map(baseReadings);
  const yardstick = unequal.length ? NO_YARDSTICK : yardstickOf(base, refresh);
  const unlike = (cell) => unequal.filter((name) => !statedBy(cell).includes(name)).map(heldLine).join(", ");
  const both = [...a.cells.keys()].filter((cell) => b.cells.has(cell));
  const shared = both.filter((cell) => unlike(cell) === "");
  const apart = [
    ...[...Map.groupBy([...both, BASE_CELL], unlike)].filter(([settings]) => settings !== "").map(([settings, cells]) => `Not compared, ${settings}: ${cells.join(", ")}`),
    ...cards.flatMap((card, i) => {
      const alone = [...card.cells.keys()].filter((cell) => !cards[1 - i].cells.has(cell));
      return alone.length ? [`Only ${SIDES[i]} has: ${alone.join(", ")}`] : [];
    }),
  ];
  const titles = COLUMNS.map((column) => column.title);
  return [
    "",
    `### ${step}: A ${a.id} ${a.renderer} / B ${b.id} ${b.renderer}`,
    "",
    `Every cell but what its name says: ${Object.keys(heldA).filter((name) => !UNSHOWN.has(name)).map(heldLine).join(", ")}`,
    `Settings that differ: ${differing(settingsOf(a), settingsOf(b)).join("; ") || "none"}`,
    "",
    ...tableHead(["Cell", ...titles, "B against A", "flags"]),
    ...shared.map((cell) => {
      const [x, y] = cards.map((card) => card.cells.get(cell));
      return tableRow([cell, ...COLUMNS.map(({ field, decimals }) => `${shown(x[field], decimals)} / ${shown(y[field], decimals)}`), called(x, y, yardstick.spreads, cutsOf(cards, cell, yardstick)), flagsOf(cards, refresh, cell)]);
    }),
    ...apart,
    "",
    ...tableHead(["Base cell: lowest, median, highest", ...titles]),
    ...base.map((columns, i) => tableRow([`${SIDES[i]}, read ${columns[0].length} times`, ...columns.map((sorted, k) => (sorted.length ? [sorted[0], median(sorted), sorted.at(-1)].map((value) => shown(value, COLUMNS[k].decimals)).join(", ") : "n/a"))])),
    tableRow(["B against A, medians", ...(unequal.length ? COLUMNS.map(() => "n/a") : baseAgainst(base, cutsOf(cards, BASE_CELL, yardstick)))]),
    tableRow(["Spread, the wider side's", ...yardstick.spreads.map((spread) => (spread === null ? "n/a" : `${shown(spread, 2)}x`))]),
    "",
    ...hitchLines(cards),
  ];
}

/** The lines that put loop sessions `sessions` (A, B) side by side over the steps both ran in cycle `cycle`, from `ones`, submissions as the script saves them. */
export function pairTables(ones, sessions, cycle = 1) {
  const runs = sessions.map((session) => cardsOf(ones, session, cycle));
  const refresh = runs.map((cards) => refreshOf([...cards.values()]));
  const [a, b] = runs;
  const alone = [[a, b], [b, a]].map(([own, other]) => [...own.keys()].filter((step) => !other.has(step)));
  return [
    `A ${sessions[0]} / B ${sessions[1]}, cycle ${cycle}. Refresh rate reached: ${refresh.map((rate) => (rate === null ? "no" : `${shown(rate, 0)} Hz`)).join(" / ")}.`,
    ...LEGEND,
    ...[...a].filter(([step]) => b.has(step)).flatMap(([step, card]) => pairLines(step, [card, b.get(step)], refresh)),
    ...alone.flatMap((steps, i) => (steps.length ? ["", `Only ${SIDES[i]} ran: ${steps.join(", ")}`] : [])),
  ];
}
