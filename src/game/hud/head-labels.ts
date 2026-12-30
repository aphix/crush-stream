/** Every label is drawn at the foot of a box this big (px: a name and two lines of words), so places are found without measuring the page: at its narrowest two fit side by side on a phone held upright, at its widest a place's whole name does. */
const HEAD_BOX = { narrow: 172, wide: 280, height: 52 } as const;
/** Between the two a label has this share of the page's width. */
const WIDTH_SHARE = 0.15;
/** On a page narrower than this (px) the words have one line and the box is this much lower (px): five of a knot's labels stack up over the nearest head on an upright phone. */
const NARROW = 640;
const LINE = 16;

/** Whether the words under a name have one line on a page `width` px wide. */
export function isShortLine(width: number): boolean {
  return width < NARROW;
}

/** How wide (px) a label's box is on a page `width` px wide. */
export function headWidth(width: number): number {
  return Math.max(HEAD_BOX.narrow, Math.min(HEAD_BOX.wide, WIDTH_SHARE * width));
}

/** How high (px) a label's box is on a page `width` px wide. */
export function headHeight(width: number): number {
  return isShortLine(width) ? HEAD_BOX.height - LINE : HEAD_BOX.height;
}
/** People labelled at once: more would cover a phone. */
export const HEADS_SHOWN = 5;
/** Labels keep this far (px) apart. */
const GAP = 4;
/** Where a label with no place is put (px): off any screen. */
const AWAY = -9999;

/**
 * Places `count` labels on a `width` x `height` (px) view: left and top of each into `out`. `points` holds each head's x, y, z (m; NaN: not to be drawn), nearest first, and `clip` is the camera's projection times view (16, by column).
 * A nearer label keeps its place over its head; one that would cover it goes above it, and one pushed off the top is not drawn. Allocates nothing.
 */
export function layHeads(clip: ArrayLike<number>, points: Float32Array, count: number, width: number, height: number, out: Float32Array): void {
  const box = headHeight(width);
  const wide = headWidth(width);
  for (let at = 0; at < count; at++) {
    const x = points[at * 3]!;
    const y = points[at * 3 + 1]!;
    const z = points[at * 3 + 2]!;
    const depth = clip[3]! * x + clip[7]! * y + clip[11]! * z + clip[15]!;
    const across = ((clip[0]! * x + clip[4]! * y + clip[8]! * z + clip[12]!) / depth / 2 + 0.5) * width;
    const down = (0.5 - (clip[1]! * x + clip[5]! * y + clip[9]! * z + clip[13]!) / depth / 2) * height;
    out[at * 2] = AWAY;
    out[at * 2 + 1] = AWAY;
    if (!(depth > 0 && across >= 0 && across <= width && down >= 0 && down <= height)) continue;
    const left = Math.max(0, Math.min(width - wide, across - wide / 2));
    let top = down - box;
    for (let other = 0; other < at; other++) {
      if (Math.abs(out[other * 2]! - left) >= wide + GAP || Math.abs(out[other * 2 + 1]! - top) >= box + GAP) continue;
      top = out[other * 2 + 1]! - box - GAP;
      // Moved: it may cover one it was clear of. It only ever goes up, so this ends.
      other = -1;
    }
    if (top < 0) continue;
    out[at * 2] = left;
    out[at * 2 + 1] = top;
  }
}
