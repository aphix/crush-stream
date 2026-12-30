import { FRONT } from "./driver-look.ts";
import { JEANS_DECALS } from "./dummy-garments.ts";
import { ROLE, type Decal } from "./dummy-rig.ts";
import { BUTTON, collarPoint, FLAP, front, SEAM, STITCH, type Finish } from "./dummy-uniform.ts";

/** The fronts a tee or a long-sleeved top can have (`FRONT`), as marks on its cloth over the jeans' own: no garment shell, so none costs a vertex. */

/** What is painted in the accent colour (`DriverLook.accent`), which the collar role holds. */
const ACCENT: Finish = { raise: 0, shade: 1, paint: ROLE.COLLAR };
const CORD: Finish = { ...ACCENT, raise: FLAP.raise };
const ZIP: Finish = { ...STITCH, shade: 0.45 };

/** The scarf in a coat's collar: it shows down to this height (m), and is this wide (m) each side of the middle at the neck. */
const [SCARF_TO, SCARF_HALF] = [1.31, 0.062];
/** Marks end under the crew neck's ring (1.445 m in front) and start over the hem's lip (m, the man's rest). */
const [TOP, HEM] = [1.44, 1];
/** A half open jacket shows the shirt under it this far (m) either side of the middle at the neck, down to where its zip is closed; its edges stand `EDGE` outside that. */
const [OPEN_HALF, OPEN_TO, EDGE] = [0.06, 1.17, 0.008];

const both = (mark: (side: number) => Decal[]): Decal[] => [mark(1), mark(-1)].flat();
/** A mark between |x| `inner` and `outer` on side `side`. */
const onSide = (side: number, inner: number, outer: number, y0: number, y1: number, finish: Finish): Decal => front(Math.min(side * inner, side * outer), Math.max(side * inner, side * outer), y0, y1, finish);

/** A polo: its collar's points, and a short placket with three buttons. */
const POLO: readonly Decal[] = [
  front(-0.017, 0.017, 1.29, TOP, SEAM),
  ...[1.41, 1.365, 1.32].map((y) => front(-0.005, 0.005, y - 0.005, y + 0.005, BUTTON)),
  ...both(collarPoint),
];

/** A zipped hoodie: the zip in its band, a pouch pocket each side of it, and the hood's two cords. */
const HOODIE: readonly Decal[] = [
  front(-0.013, 0.013, HEM, TOP, SEAM),
  front(-0.003, 0.003, HEM, TOP, ZIP),
  ...both((side) => [onSide(side, 0.022, 0.135, 1.02, 1.125, SEAM), onSide(side, 0.115, 0.135, 1.03, 1.115, STITCH)]),
  ...both((side) => [onSide(side, 0.028, 0.035, 1.27, 1.425, CORD)]),
];

/** What lies under a front open from the neck, `half` wide each side there, down to `to`: the front's raised edges and the accent colour between them. */
const under = (half: number, to: number): Decal[] => [
  front(-half - EDGE, half + EDGE, to - EDGE, TOP, { ...FLAP, shade: 0.65, taper: 0.12 }),
  front(-half, half, to, TOP, { ...ACCENT, taper: 0 }),
];
const SLIT_POCKETS = both((side) => [onSide(side, 0.1, 0.108, 1.03, 1.13, STITCH)]);

/** A half open jacket: the shirt under it, the zip below, and a slit pocket each side. */
const OPEN: readonly Decal[] = [...under(OPEN_HALF, OPEN_TO), front(-0.003, 0.003, HEM, OPEN_TO, ZIP), ...SLIT_POCKETS];

/** A coat buttoned over: a scarf in its collar, the edge it closes at, two rows of buttons, and a slit pocket each side. */
const COAT: readonly Decal[] = [
  ...under(SCARF_HALF, SCARF_TO),
  front(0.062, 0.066, HEM, 1.37, STITCH),
  ...both((side) => [1.26, 1.17, 1.08].map((y) => onSide(side, 0.033, 0.047, y - 0.007, y + 0.007, BUTTON))),
  ...SLIT_POCKETS,
];

/** Each `FRONT`'s decal layer; a plain one wears the jeans' alone. */
export const TOP_DECALS: Readonly<Record<number, readonly Decal[]>> = {
  [FRONT.POLO]: [...JEANS_DECALS, ...POLO],
  [FRONT.HOODIE]: [...JEANS_DECALS, ...HOODIE],
  [FRONT.OPEN]: [...JEANS_DECALS, ...OPEN],
  [FRONT.COAT]: [...JEANS_DECALS, ...COAT],
};
