import { detCos, detSin } from "../../kernel/physics-core.js";
import { PREFAB } from "../constants.ts";
import type { Placed } from "../placements.ts";

/** Whoever walks along a screen keeps her middle this far (m) off it: about half her width. */
const KEEP = 0.2;
/** A screen whose middle is farther off (m, along x) is out of reach: past the longest half (2.12 m) and any push of a neighbor's. */
const REACH = 5;
/** Floats a screen: its middle, the way its face looks (cosine and sine of its yaw), half its thickness and half its length (m). */
const SCREEN = { x: 0, z: 1, cos: 2, sin: 3, halfThick: 4, halfLong: 5, FLOATS: 6 } as const;

/** A screen of a piece in the piece's own frame: how far ahead and across its middle is, whether it runs front to back, and its halves. */
type Local = { ahead: number; across: number; isEnd?: true; halfThick: number; halfLong: number };

/** The sidewalk's lane may run on the line of the shelter's glass itself: its back screen stands a little inside that, so all who pass are behind it. It is read before the ends. */
const SCREENS: Partial<Record<Placed["prefab"], readonly Local[]>> = {
  [PREFAB.busShelter]: [
    { ahead: -0.47, across: 0, halfThick: 0.025, halfLong: 2.12 },
    ...[-1, 1].map((side): Local => ({ ahead: 0.05, across: side * 2.04, isEnd: true, halfThick: 0.075, halfLong: 0.48 })),
  ],
  [PREFAB.cafeSet]: [{ ahead: 0, across: 0, halfThick: 0.35, halfLong: 0.85 }],
};

/** The upright faces among `props` that neighbors might push somebody through, `SCREEN.FLOATS` floats each. */
export function screensOf(props: readonly Pick<Placed, "prefab" | "x" | "z" | "yaw">[]): Float64Array {
  return Float64Array.from(
    props.flatMap(({ prefab, x, z, yaw }) => {
      const cos = detCos(yaw);
      const sin = detSin(yaw);
      return (SCREENS[prefab] ?? []).flatMap(({ ahead, across, isEnd, halfThick, halfLong }) => [x + ahead * cos + across * sin, z - ahead * sin + across * cos, isEnd ? sin : cos, isEnd ? -cos : sin, halfThick, halfLong]);
    }),
  );
}

/** Keeps `xs[at]`, `zs[at]`, where a neighbor's push has somebody, on the side of every screen her own walk (`ownX[at]`, `ownZ[at]`) is on, and `KEEP` off it and its ends; past a screen's end that narrows at 45 degrees, so she slides round it. */
export function keepOffScreens(screens: Float64Array, xs: Float32Array, zs: Float32Array, at: number, ownX: Float32Array, ownZ: Float32Array): void {
  for (let row = 0; row < screens.length; row += SCREEN.FLOATS) {
    const dx = xs[at]! - screens[row + SCREEN.x]!;
    if (dx > REACH || dx < -REACH) continue;
    const dz = zs[at]! - screens[row + SCREEN.z]!;
    const cos = screens[row + SCREEN.cos]!;
    const sin = screens[row + SCREEN.sin]!;
    const beside = Math.abs(dx * sin + dz * cos) - screens[row + SCREEN.halfLong]!;
    if (beside >= KEEP + screens[row + SCREEN.halfThick]!) continue;
    const own = (ownX[at]! - screens[row + SCREEN.x]!) * cos - (ownZ[at]! - screens[row + SCREEN.z]!) * sin;
    if (Math.abs(own) < screens[row + SCREEN.halfThick]!) {
      // Her walk goes round its end just now, on neither side of it: no push has her nearer that end than she walks, or than `KEEP`.
      const along = (ownX[at]! - screens[row + SCREEN.x]!) * sin + (ownZ[at]! - screens[row + SCREEN.z]!) * cos;
      const end = along < 0 ? -1 : 1;
      const near = Math.min(KEEP, end * along - screens[row + SCREEN.halfLong]!) - (end * (dx * sin + dz * cos) - screens[row + SCREEN.halfLong]!);
      if (near <= 0) continue;
      xs[at] = xs[at]! + end * near * sin;
      zs[at] = zs[at]! + end * near * cos;
      continue;
    }
    const side = own < 0 ? -1 : 1;
    const short = screens[row + SCREEN.halfThick]! + KEEP - Math.max(0, beside) - side * (dx * cos - dz * sin);
    if (short <= 0) continue;
    xs[at] = xs[at]! + side * short * cos;
    zs[at] = zs[at]! - side * short * sin;
  }
}
