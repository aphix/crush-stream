/** A drawn box: its low and its high corner (x, y, z), and its colour as text. */
export type DrawnBox = { low: readonly number[]; high: readonly number[]; colour: string };

/** Smaller overlaps than this (m²) are nobody's to see. */
const LEAST_AREA = 1e-4;
/** Closer than this (m) is the same: the boxes are kept in single precision. */
const HAIR = 1e-4;

/** Whether `box` lies over the whole patch `from` to `to` (on the two axes across `axis`) and out past `plane` on the side `out`. */
function covers(box: DrawnBox, axis: number, plane: number, out: number, from: readonly number[], to: readonly number[]): boolean {
  const past = out > 0 ? box.high[axis]! > plane + HAIR && box.low[axis]! < plane + HAIR : box.low[axis]! < plane - HAIR && box.high[axis]! > plane - HAIR;
  return past && [1, 2].every((step) => box.low[(axis + step) % 3]! <= from[step - 1]! + HAIR && box.high[(axis + step) % 3]! >= to[step - 1]! - HAIR);
}

/** The pairs of boxes of two colours that show two faces the same way less than `apart` m from one plane, over the same patch, with nothing over it: which of them is seen there flickers with the eye. Faces that look down are left out: nobody sees them. */
export function facesInOnePlane(boxes: readonly DrawnBox[], apart: number): string[] {
  const found: string[] = [];
  for (const [at, one] of boxes.entries()) {
    for (const other of boxes.slice(at + 1)) {
      if (one.colour === other.colour) continue;
      for (const [axis, out] of [[0, 1], [0, -1], [1, 1], [2, 1], [2, -1]] as const) {
        const [a, b] = [one, other].map((box) => (out > 0 ? box.high : box.low)[axis]!);
        if (Math.abs(a! - b!) >= apart - HAIR) continue;
        const from = [1, 2].map((step) => Math.max(one.low[(axis + step) % 3]!, other.low[(axis + step) % 3]!));
        const to = [1, 2].map((step) => Math.min(one.high[(axis + step) % 3]!, other.high[(axis + step) % 3]!));
        const wide = to.map((end, side) => end - from[side]!);
        if (wide[0]! <= 0 || wide[1]! <= 0 || wide[0]! * wide[1]! < LEAST_AREA) continue;
        const plane = out > 0 ? Math.max(a!, b!) : Math.min(a!, b!);
        if (boxes.some((third) => third !== one && third !== other && covers(third, axis, plane, out, from, to))) continue;
        found.push(`${one.colour} and ${other.colour}, ${(1000 * Math.abs(a! - b!)).toFixed(1)} mm apart facing ${out > 0 ? "+" : "-"}${"xyz"[axis]}, at ${one.low.map((low, side) => ((low + one.high[side]!) / 2).toFixed(2)).join(" ")}`);
      }
    }
  }
  return found;
}
