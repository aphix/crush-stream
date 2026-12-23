/** Two runs of the bench loop side by side, map by map: the lines `fetch-submissions.mjs --pair` prints. */

/** The stretches of a run (the bench's own `PAGE_PHASES`): a hitch row holds an index into them. */
const STRETCHES = ["warm", "window", "ab-pace", "ab-detail", "ab-fx", "ab-sky", "replay", "sweep", "ab-draw", "ab-scale", "ab-shadow", "ab-time", "ab-fx-scale"];
const WARM = "warm";
const WINDOW = "window";
const SKY = "ab-sky";
const REPLAY = "replay";
/** Each A/B's cells on the card (`field`), its stretch of the run, and its title in the card's `switches`. */
const AB_GROUPS = [
  { field: "abPace", stretch: "ab-pace", title: "pacer" },
  { field: "abDetail", stretch: "ab-detail", title: "detail" },
  { field: "abFx", stretch: "ab-fx", title: "fx" },
  { field: "abSky", stretch: SKY, title: "sky" },
  { field: "abDraw", stretch: "ab-draw", title: "draw" },
  { field: "abFxScale", stretch: "ab-fx-scale", title: "fx × scale" },
  { field: "abShadow", stretch: "ab-shadow", title: "shadow" },
  { field: "abTime", stretch: "ab-time", title: "time" },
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
/** A hitch is stamped at a frame's end, the blocks are summed gaps with a hang capped at 100 ms: the two clocks part by a few frames. */
const CLOCK_SLACK_S = 0.1;
const VALUE_CHARS = 60;
const WITHIN_SPREAD = "within spread";

const LEGEND = [
  "A / B in every column. B against A: only the differences larger than the base cell's spread on that map (its highest less its lowest, the wider side's) are called; the rest are within spread.",
  "Flags: refresh = at the display's limit; focus = the page lost focus or left full screen while the cell was scored; unsteady = the sim's cost swung 20 % or more second to second; upscaled = drawn under scale 1 by one renderer's upscaler; hitch = hitches that moved the cell's mean by over 1 %.",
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

/** The scale a run's scene was drawn at. */
const sceneScale = (settings) => settings.sceneScale ?? settings.pixelRatio;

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
  };
}

/** Every cell of a card by the name its row prints, as an A/B block carries its numbers. */
function cellsOf(result) {
  const { frameMs, cpuMs, renderMs, gpuMs } = result;
  const cells = new Map([
    [WINDOW, { fps: result.fps, wallS: result.wallS, simSpreadPct: result.simSpreadPct, cpuMs: cpuMs.mean, drawMs: renderMs.mean, gpuMs: gpuMs?.mean }],
    ["window median", { fps: 1000 / frameMs.p50, cpuMs: cpuMs.p50, drawMs: renderMs.p50, gpuMs: gpuMs?.p50 }],
    ["window 1 % low", { fps: result.fpsLow1 }],
  ]);
  for (const { field } of AB_GROUPS) for (const [arm, block] of Object.entries(result[field] ?? {})) cells.set(`${field} ${arm}`, block);
  for (const [tier, t] of Object.entries(result.replay?.tiers ?? {})) cells.set(`replay ${tier}`, { fps: t.fps, cpuMs: t.cpuMs.mean, drawMs: t.renderMs.mean, gpuMs: t.gpuMs });
  return cells;
}

/** When each cell was scored, seconds into its stretch: an A/B is its switches in turn, each a settle and then a block. The replay's tiers have no times on the card, so each has the whole stretch. */
function blocksOf(result) {
  const switches = rowsOf(result.switches);
  const blocks = [{ cell: WINDOW, stretch: WINDOW, from: 0, to: Infinity }];
  for (const { field, stretch, title } of AB_GROUPS) {
    const own = switches.filter((s) => s.stretch === title);
    let end = 0;
    for (const { arm, settleS } of own) {
      const from = end + settleS;
      end = from + result[field][arm].wallS / own.filter((s) => s.arm === arm).length;
      blocks.push({ cell: `${field} ${arm}`, stretch, from, to: end });
    }
  }
  for (const tier of Object.keys(result.replay?.tiers ?? {})) blocks.push({ cell: `replay ${tier}`, stretch: REPLAY, from: 0, to: Infinity });
  return blocks;
}

/** The cell whose numbers a hitch is in. None after a switch (the log marks those frames), in the warm-up, in the replay, and past the last sky block, where the run's own sky is drawn again unmarked. */
function cellOfHitch(hitch, blocks) {
  if (hitch.causes.includes("setting-switch") || hitch.stretch === REPLAY) return undefined;
  const own = blocks.filter((b) => b.stretch === hitch.stretch);
  if (hitch.stretch === SKY && hitch.atS > own.at(-1)?.to + CLOCK_SLACK_S) return undefined;
  return own.findLast((b) => b.from <= hitch.atS + CLOCK_SLACK_S)?.cell;
}

function readCard(one) {
  const { settings: loop, payload } = one.submission;
  const { result } = payload;
  const blocks = blocksOf(result);
  const hitches = rowsOf(result.hitches?.rows).map((h) => ({ ...h, stretch: STRETCHES[h.phase] }));
  return { id: one.id, loop, result, renderer: result.renderer ?? "webgl", cells: cellsOf(result), blocks, hitches: hitches.map((h) => ({ ...h, cell: cellOfHitch(h, blocks) })), events: rowsOf(result.pageEvents) };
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

function hitchFlag(card, side, cell) {
  const { fps, wallS } = card.cells.get(cell);
  const own = card.hitches.filter((h) => h.cell === cell);
  const movedPct = own.reduce((sum, h) => sum + h.ms - 1000 / fps, 0) / (10 * wallS);
  return movedPct > HITCH_FLAG_PCT ? [`hitch ${side} (${own.length}x, max ${longest(own)} ms, ${shown(movedPct, 1)} %)`] : [];
}

function flagsOf(cards, refresh, cell) {
  const flag = (name, holds, tail = "") => {
    const sides = SIDES.filter((_, i) => holds(cards[i], refresh[i]));
    return sides.length ? [`${name} ${sides.join("+")}${tail}`] : [];
  };
  const upscaled = (card) => card.renderer === "webgpu" && scaleOf(card, cell) < 1;
  return [
    ...flag("refresh", (card, rate) => rate !== null && card.cells.get(cell).fps >= AT_REFRESH * rate),
    ...flag("focus", (card) => lostFocus(card, cell)),
    ...flag("unsteady", (card) => card.cells.get(cell).simSpreadPct >= UNSTEADY_PCT),
    ...(cards[0].renderer === cards[1].renderer ? [] : flag("upscaled", upscaled)),
    ...flag("GPU", upscaled, " without the upscaler"),
    ...cards.flatMap((card, i) => hitchFlag(card, SIDES[i], cell)),
  ].join(", ");
}

/** The readings of the cell every A/B of a card holds in common, lowest first, a list a column. */
function baseReadings(card) {
  const held = heldSettings(card);
  const names = ["abPace coarse", `abFx ${held.tier}`, `abSky ${held.sky}`, `abDraw ${held.draw}`, `abFxScale ${held.tier}@${held.scale}`, `abShadow ${held.shadow}`, `abTime ${held.time}`];
  return COLUMNS.map(({ field }) => names.map((name) => card.cells.get(name)?.[field]).filter((value) => typeof value === "number").sort((a, b) => a - b));
}

function median(sorted) {
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

/** What of B against A is larger than the base cell's spread, a column's `spread` being null where a side read it less than twice. */
function called(a, b, spreads) {
  if (spreads.every((spread) => spread === null)) return "no spread measured";
  const differences = COLUMNS.flatMap(({ field, title, decimals }, i) => {
    if (spreads[i] === null || typeof a[field] !== "number" || typeof b[field] !== "number") return [];
    const by = b[field] - a[field];
    return Math.abs(by) > spreads[i] ? [`${title} ${by > 0 ? "+" : ""}${shown(by, decimals)}`] : [];
  });
  return differences.length ? `**${differences.join(", ")}**` : WITHIN_SPREAD;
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
const settingsOf = ({ loop, result }) => ({ antialias: result.settings.antialias, ...loop, build: result.build, ...result.settings, device: result.device });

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
    notes.push(`${side}: ${result.hitches.count} hitches, ${leftOut(result.hitches)} not on the card; sweep ${sweep.count}, ${leftOut(sweep)} not on the card (a table keeps its longest).`);
    if (!result.hitches.ownFrame) notes.push(`${side} is an older card: the causes here, and the cpu, sim and draw ms on its hitch rows, are unreliable (they are the next frame's); setting-switch holds.`);
  }
  return [...lines, ...notes];
}

function pairLines(step, cards, refresh) {
  const [a, b] = cards;
  const [heldA, heldB] = cards.map(heldSettings);
  const base = cards.map(baseReadings);
  const spreads = COLUMNS.map((_, i) => (base.every((columns) => columns[i].length > 1) ? Math.max(...base.map((columns) => columns[i].at(-1) - columns[i][0])) : null));
  const shared = [...a.cells.keys()].filter((cell) => b.cells.has(cell));
  const apart = cards.flatMap((card, i) => {
    const alone = [...card.cells.keys()].filter((cell) => !shared.includes(cell));
    return alone.length ? [`Only ${SIDES[i]} has: ${alone.join(", ")}`] : [];
  });
  const titles = COLUMNS.map((column) => column.title);
  return [
    "",
    `### ${step}: A ${a.id} ${a.renderer} / B ${b.id} ${b.renderer}`,
    "",
    `Every cell but what its name says: ${Object.entries(heldA).map(([name, value]) => `${name} ${value === heldB[name] ? value : `${value} / ${heldB[name]}`}`).join(", ")}`,
    `Settings that differ: ${differing(settingsOf(a), settingsOf(b)).join("; ") || "none"}`,
    "",
    ...tableHead(["Cell", ...titles, "B against A", "flags"]),
    ...shared.map((cell) => {
      const [x, y] = cards.map((card) => card.cells.get(cell));
      return tableRow([cell, ...COLUMNS.map(({ field, decimals }) => `${shown(x[field], decimals)} / ${shown(y[field], decimals)}`), called(x, y, spreads), flagsOf(cards, refresh, cell)]);
    }),
    ...apart,
    "",
    ...tableHead(["Base cell: lowest, median, highest", ...titles]),
    ...base.map((columns, i) => tableRow([`${SIDES[i]}, read ${columns[0].length} times`, ...columns.map((sorted, k) => (sorted.length ? [sorted[0], median(sorted), sorted.at(-1)].map((value) => shown(value, COLUMNS[k].decimals)).join(", ") : "n/a"))])),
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
