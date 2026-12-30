import { Layers } from "./dummy-clear.ts";
import { placeOver, Skin, type Aim, type Seat } from "./dummy-lay.ts";
import { BUILD, ROLE, SUITED, TORSO, type Fit, type Place, type Shell } from "./dummy-rig.ts";

/** A suit's neck, laid on the body in layers: the shirt front, the shirt's collar over it, then the blazer's collar and lapels over both. */

/** The shirt's V between the lapels (m): its top's height and half width, and its point at the button. */
const V_TOP = 1.455;
const V_POINT = 1.1;
const V_HALF_WIDTH = 0.085;
/** Its rows (m): close together where a chest falls away fastest, and on a woman's bust's top and bottom. */
const V_HEIGHTS = [V_TOP, 1.42, 1.38, 1.33, 1.26, 1.18, V_POINT] as const;
const WOMAN_V_HEIGHTS = [V_TOP, 1.42, 1.385, 1.345, 1.311, 1.28, 1.25, 1.21, 1.15, V_POINT] as const;
const V_COLUMNS = 5;
/** The V's point is this wide (m, half): no triangle without an area. */
const V_LEAST = 0.0005;
/** The shirt's front reaches no farther (m, half) at its top than the lapels cover there. */
const FRONT_MOST = 0.072;
const vHalfAt = (y: number): number => Math.max(V_LEAST, (V_HALF_WIDTH * (y - V_POINT)) / (V_TOP - V_POINT));

/** How far (m) each layer stands off the skin at the least, the inner ones first. */
const LAYER = { tuck: -0.002, front: 0.0105, shirtBand: 0.0095, shirtLeaf: 0.0115, lapel: 0.0065, lapelRoll: 0.0095, blazer: 0.012, blazerRoll: 0.0145 } as const;
/** ...and how far (m) over whatever lies under it. */
const OVER = 0.002;
/** The most (m) that a collar, and the shirt's front, whose edges the lapels hide, are raised for a neck that turns under them. */
const COLLAR_RAISED = 0.013;
const FRONT_RAISED = 0.016;

/** Where the shirt's collar folds over at its top and where its leaf ends, and where the blazer's folds and where its outer edge lies, each from the front round to the nape. */
type Neckline = { neckZ: number; top: readonly Aim[]; leaf: readonly Aim[]; fold: readonly Aim[]; edge: readonly Aim[] };

/** A lapel up to the collar's notch: along the V's edge, and out over the chest to its peak. */
const LAPEL_FOLD: readonly Aim[] = [1.092, 1.16, 1.23, 1.29, 1.335, 1.37, 1.395].map((y) => ["ahead", vHalfAt(y), y]);
const LAPEL_EDGE: readonly Aim[] = [["ahead", 0.008, 1.088], ["ahead", 0.038, 1.16], ["ahead", 0.07, 1.238], ["ahead", 0.1, 1.31], ["ahead", 0.124, 1.37], ["ahead", 0.088, 1.386], ["ahead", 0.108, 1.412]];
/** A woman's, the same lines with their rows close together round the front of her bust: a row on its front and none beside it stood off her as a point, and one in the hollow under it as a tab. */
const WOMAN_FOLD: readonly Aim[] = [1.092, 1.175, 1.2, 1.23, 1.265, 1.33, 1.395].map((y) => ["ahead", vHalfAt(y), y]);
const WOMAN_EDGE: readonly Aim[] = [["ahead", 0.008, 1.088], ["ahead", 0.044, 1.175], ["ahead", 0.056, 1.205], ["ahead", 0.084, 1.273], ...LAPEL_EDGE.slice(4)];

const MAN: Neckline = {
  neckZ: -0.04,
  top: [["ahead", 0.014, 1.453], ["ahead", 0.033, 1.459], ["round", 52, 1.472], ["round", 78, 1.481], ["round", 102, 1.487], ["round", 128, 1.491], ["round", 154, 1.493], ["round", 180, 1.493]],
  leaf: [["ahead", 0.043, 1.395], ["ahead", 0.056, 1.41], ["ahead", 0.066, 1.436], ["round", 78, 1.466], ["round", 102, 1.47], ["round", 128, 1.47], ["round", 154, 1.47], ["round", 180, 1.47]],
  fold: [...LAPEL_FOLD, ["ahead", 0.077, 1.424], ["round", 68, 1.449], ["round", 78, 1.469], ["round", 102, 1.473], ["round", 128, 1.473], ["round", 154, 1.473], ["round", 180, 1.473]],
  edge: [...LAPEL_EDGE, ["up", 0.116, 0.016], ["up", 0.122, 0.0], ["up", 0.13, -0.035], ["up", 0.122, -0.075], ["round", 135, 1.42], ["round", 156, 1.415], ["round", 180, 1.415]],
};
const WOMAN: Neckline = {
  neckZ: -0.05,
  top: [["ahead", 0.006, 1.45], ["ahead", 0.022, 1.456], ["round", 52, 1.468], ["round", 78, 1.478], ["round", 102, 1.486], ["round", 128, 1.492], ["round", 154, 1.496], ["round", 180, 1.496]],
  leaf: [["ahead", 0.034, 1.395], ["ahead", 0.05, 1.408], ["ahead", 0.062, 1.432], ["round", 78, 1.455], ["round", 102, 1.462], ["round", 128, 1.468], ["round", 154, 1.47], ["round", 180, 1.47]],
  fold: [...WOMAN_FOLD, ["ahead", 0.074, 1.424], ["round", 68, 1.443], ["round", 78, 1.459], ["round", 102, 1.466], ["round", 128, 1.471], ["round", 154, 1.473], ["round", 180, 1.473]],
  edge: [...WOMAN_EDGE, ["up", 0.11, 0.012], ["up", 0.112, 0.0], ["up", 0.118, -0.035], ["up", 0.112, -0.075], ["round", 135, 1.412], ["round", 156, 1.402], ["round", 180, 1.402]],
};
const PORTLY: Neckline = {
  neckZ: -0.065,
  top: [["ahead", 0.016, 1.458], ["ahead", 0.037, 1.463], ["round", 52, 1.485], ["round", 78, 1.503], ["round", 102, 1.508], ["round", 128, 1.51], ["round", 154, 1.51], ["round", 180, 1.51]],
  leaf: [["ahead", 0.045, 1.395], ["ahead", 0.062, 1.408], ["round", 50, 1.442], ["round", 78, 1.472], ["round", 102, 1.482], ["round", 128, 1.482], ["round", 154, 1.481], ["round", 180, 1.481]],
  fold: [...LAPEL_FOLD, ["ahead", 0.088, 1.424], ["round", 64, 1.46], ["round", 78, 1.482], ["round", 102, 1.489], ["round", 128, 1.488], ["round", 154, 1.486], ["round", 180, 1.486]],
  edge: [...LAPEL_EDGE, ["up", 0.122, 0.012], ["up", 0.135, -0.01], ["up", 0.15, -0.055], ["up", 0.142, -0.105], ["round", 137, 1.424], ["round", 157, 1.419], ["round", 180, 1.418]],
};

const mirrored = (aim: Aim): Aim => (aim[0] === "round" ? ["round", -aim[1], aim[2]] : [aim[0], -aim[1], aim[2]]);

/** The seats of `aims` (one side's, front to nape) round the whole neck, from the front of the -x side over the nape to the front of the +x side. */
function seatsRound(skin: Skin, aims: readonly Aim[]): Seat[] {
  return [...aims.map((aim) => skin.seat(mirrored(aim))), ...aims.slice(0, -1).reverse().map((aim) => skin.seat(aim))];
}

/** The four gaps about the nape stay as they are: little turns under them. */
const isNape = (k: number, count: number): boolean => Math.abs(k - count / 2) < 2;
/** `seats` round the neck with one more on the skin halfway between every two, but at the nape: a neck turns under them. */
const halved = (skin: Skin, seats: readonly Seat[]): Seat[] => seats.flatMap((seat, k) => (k === 0 || isNape(k, seats.length) ? [seat] : [skin.between(seats[k - 1]!, seat), seat]));

/** ...only behind the lapels, which lie flat. */
const halvedRound = (skin: Skin, seats: readonly Seat[]): Seat[] => [...seats.slice(0, LAPEL_FOLD.length), ...halved(skin, seats.slice(LAPEL_FOLD.length, -LAPEL_FOLD.length)), ...seats.slice(-LAPEL_FOLD.length)];

const lay = (kinds: number, role: number, rows: readonly (readonly Place[])[], over: Partial<Shell> = {}): Shell => ({
  x: 0, sides: rows[0]!.length, kinds, bone: TORSO, rings: rows.map(() => [0, 1, 1, 0, role] as const), places: rows, ...over,
});

const rowOver = (seats: readonly Seat[], off: number): Place[] => seats.map((seat) => placeOver(seat, off));

function shirtFront(skin: Skin, layers: Layers, kinds: number, heights: readonly number[]): Shell {
  const seats = heights.map((y) => Array.from({ length: V_COLUMNS }, (_, k) => skin.seat(["ahead", Math.min(FRONT_MOST, vHalfAt(y)) * (1 - (2 * k) / (V_COLUMNS - 1)), y])));
  return lay(kinds, ROLE.COLLAR, layers.lay(seats, seats.map((row) => row.map(() => LAYER.front)), OVER, FRONT_RAISED), { coarseSides: [0, 2, 4], coarseRings: [0, 2, 4, heights.length - 1] });
}

/** The sides the coarse loft keeps of the shirt's collar and of the blazer's: the same to the left and right, the notch among them. */
const COARSE_SHIRT = [0, 4, 8, 12, 16, 20, 24] as const;
const COARSE_BLAZER = [0, 2, 4, 6, 7, 11, 15, 17, 19, 23, 27, 28, 30, 32, 34] as const;

function shirtCollar(skin: Skin, layers: Layers, kinds: number, { top, leaf }: Neckline): Shell {
  const [band, ends] = [halved(skin, seatsRound(skin, top)), halved(skin, seatsRound(skin, leaf))];
  const seats = [band, band.map((seat, k) => skin.between(seat, ends[k]!)), ends];
  const off = seats.map((row, r) => row.map(() => (r === 0 ? LAYER.shirtBand : LAYER.shirtLeaf)));
  // Its edges stay open: the neck fills its top, and the blazer lies over its foot.
  // The leaf's edge turns in toward the front: the light falls off along it, and white shows on white.
  return lay(kinds, ROLE.COLLAR, [...layers.lay(seats, off, OVER, COLLAR_RAISED), rowOver(ends, LAYER.front)], { coarseSides: COARSE_SHIRT, coarseRings: [0, 2] });
}

function blazerCollar(skin: Skin, layers: Layers, kinds: number, { fold, edge }: Neckline): Shell {
  const [rolls, edges] = [halvedRound(skin, seatsRound(skin, fold)), halvedRound(skin, seatsRound(skin, edge))];
  const seats = [rolls, rolls.map((seat, k) => skin.between(seat, edges[k]!)), edges];
  const isLapel = (k: number): boolean => Math.min(k, rolls.length - 1 - k) < LAPEL_FOLD.length;
  const off = [
    rolls.map((_, k) => (isLapel(k) ? LAYER.lapelRoll : LAYER.blazerRoll)),
    rolls.map((_, k) => (isLapel(k) ? LAYER.lapel : LAYER.blazer)),
    rolls.map(() => LAYER.lapel),
  ];
  return lay(kinds, ROLE.SHIRT, [rowOver(rolls, LAYER.tuck), ...layers.lay(seats, off, OVER, COLLAR_RAISED), rowOver(edges, LAYER.tuck)], { coarseSides: COARSE_BLAZER, coarseRings: [1, 3] });
}

const necklineOf = (build: number): Neckline => (build === BUILD.WOMAN ? WOMAN : build === BUILD.PORTLY ? PORTLY : MAN);

/** What a suit has about the neck of build `build`, whose body as the suit hangs on it is `hung`. */
export function suitNeck(build: number, hung: Fit): Shell[] {
  const line = necklineOf(build);
  const skin = new Skin(hung, line.neckZ);
  const kinds = build | SUITED;
  const layers = new Layers(hung);
  return [shirtFront(skin, layers, kinds, build === BUILD.WOMAN ? WOMAN_V_HEIGHTS : V_HEIGHTS), shirtCollar(skin, layers, kinds, line), blazerCollar(skin, layers, kinds, line)];
}

/** The outline of the lapels on build `build` as the suit hangs on it (`hung`), from the button up round the notch to the shoulder: (x, y) m on the man at rest, his left, where the cloth's marks are painted. */
export function lapelOutline(build: number, hung: Fit): (readonly [x: number, y: number])[] {
  const skin = new Skin(hung, 0);
  return necklineOf(build).edge.slice(0, LAPEL_EDGE.length).map((aim) => skin.seat(aim).mark);
}
