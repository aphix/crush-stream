import { detAtan2 } from "../../kernel/physics-core.js";
import { fittingBox, type Roof, type RoofBox, ROOF_KIT, roofPoint } from "./openworld-roofs.ts";
import type { Place } from "./walk-graph.ts";

/** The roof golf's houses: the driving range over two homes that share one level, the way up through the first one's hatch, and the mini golf on the shop beside them, a step down. */
const RANGE_PLACES = { hatch: "807 Tasker St", home: "805 Tasker St", course: "Cut Above Barbers" } as const;

/** The three roofs by their numbers in the map's `roofs`. */
export type RangeSite = Record<keyof typeof RANGE_PLACES, number>;

/** Where the range is on this map; null on one without its houses. */
export function rangeSiteOf(places: readonly Pick<Place, "name" | "x" | "z">[], roofs: readonly Roof[]): RangeSite | null {
  const roofNumber = (name: string): number => {
    const place = places.find((each) => each.name === name);
    return place === undefined ? -1 : roofs.findIndex((roof) => roof.x === place.x && roof.z === place.z);
  };
  const site = { hatch: roofNumber(RANGE_PLACES.hatch), home: roofNumber(RANGE_PLACES.home), course: roofNumber(RANGE_PLACES.course) };
  return Object.values(site).includes(-1) ? null : site;
}

/** A flat patch in a roof's own frame (`fittingBox`), m: across the front, and back from the street edge. */
export type Patch = { x0: number; x1: number; back0: number; back1: number };
/** A spot in the same frame. */
type Spot = { x: number; back: number };

/** A tee: the ball and the golfer beside it, who faces it with the street at his left hand; the mat under both; the bucket of balls. */
type Tee = { on: "hatch" | "home"; ball: Spot; golfer: Spot; mat: Patch; bucket: Spot };
export const TEES: readonly Tee[] = [
  // The one of whoever runs the range.
  { on: "home", ball: { x: -2.2, back: 1.1 }, golfer: { x: -1.4, back: 1.1 }, mat: { x0: -2.6, x1: -1, back0: 0.35, back1: 1.85 }, bucket: { x: -2.5, back: 2.15 } },
  { on: "hatch", ball: { x: 1.4, back: 1.1 }, golfer: { x: 2.2, back: 1.1 }, mat: { x0: 1, x1: 2.6, back0: 0.35, back1: 1.85 }, bucket: { x: 1.1, back: 2.15 } },
  { on: "home", ball: { x: -0.4, back: 1.1 }, golfer: { x: 0.4, back: 1.1 }, mat: { x0: -0.8, x1: 0.8, back0: 0.35, back1: 1.85 }, bucket: { x: -0.7, back: 2.15 } },
];

/** Who stands where on the range, as `Place.roofSpots` lists them: a golfer on each mat, whoever runs it on the first, and two who watch from behind the nets. `from`: the turn of the way there, behind the nets. */
type Stand = { on: "hatch" | "home"; at: Spot; from: Spot; facing: "street" | "ball" };
const STANDS: readonly Stand[] = [
  ...TEES.map((tee): Stand => ({ on: tee.on, at: tee.golfer, from: { x: tee.golfer.x - 0.5, back: 3.4 }, facing: "ball" })),
  { on: "hatch", at: { x: 1.1, back: 3.65 }, from: { x: 1.1, back: 4.2 }, facing: "street" },
  { on: "home", at: { x: -0.9, back: 3.8 }, from: { x: -0.9, back: 4.3 }, facing: "street" },
];
/** The spot of whoever runs the range. */
export const RANGE_HOST = 0;
/** The mat nearest the club bag is left free for players: no resident takes it. */
export const PLAYERS_TEE = 2;
/** Whether spot `spot` of the range is on a mat. */
export const isTee = (spot: number): boolean => spot >= 0 && spot < TEES.length;

/** The world point of a spot on `roof`. */
const pointOf = (roof: Roof, { x, back }: Spot): { x: number; z: number } => roofPoint(roof, roof.halfDepth - back, -x);

/** A mat lies this high (m) over its roof, and a ball on it. */
export const MAT_HEIGHT = 0.035;

/** Where the ball lies on each mat (x, y, z a mat), the way (rad) straight out over the street from there, and where the clubs stand in their bag. */
export function rangeTees(roofs: Record<"hatch" | "home", Roof>): { tees: Float64Array; ahead: number; bag: { x: number; y: number; z: number } } {
  const tees = TEES.flatMap(({ on, ball }) => {
    const { x, z } = pointOf(roofs[on], ball);
    return [x, roofs[on].top + MAT_HEIGHT, z];
  });
  const [near, out] = [1, 0].map((back) => pointOf(roofs.hatch, { x: 0, back }));
  return { tees: Float64Array.from(tees), ahead: detAtan2(out!.x - near!.x, out!.z - near!.z), bag: { ...pointOf(roofs.home, CLUB_BAG), y: roofs.home.top + CLUB_BAG.height } };
}

/** Where people stand on the range (`Place.roofSpots`), and their ways there over the roofs from the hatch (`Place.roofWays`). */
export function rangeStands(roofs: Record<"hatch" | "home", Roof>): { spots: Float32Array; ways: Float32Array } {
  const { hatch } = ROOF_KIT;
  const out = pointOf(roofs.hatch, { x: hatch.x, back: hatch.back - hatch.step });
  const ways = [out.x, out.z, -1, 0];
  const spots: number[] = [];
  /** A node of the way, turned to the one before it. */
  const add = (at: { x: number; z: number }, from: { x: number; z: number }, parent: number): void => void ways.push(at.x, at.z, parent, detAtan2(from.x - at.x, from.z - at.z));
  const turns = STANDS.map(({ on, from }) => pointOf(roofs[on], from));
  for (const turn of turns) add(turn, out, 0);
  for (const [number, { on, at, facing }] of STANDS.entries()) {
    const roof = roofs[on];
    const stand = pointOf(roof, at);
    add(stand, turns[number]!, number + 1);
    const tee = TEES[number];
    const ahead = facing === "ball" && tee !== undefined ? pointOf(roof, tee.ball) : pointOf(roof, { x: at.x, back: at.back - 1 });
    spots.push(stand.x, stand.z, detAtan2(ahead.x - stand.x, ahead.z - stand.z), 0, roof.top);
  }
  return { spots: Float32Array.from(spots), ways: Float32Array.from(ways) };
}

/** The nets (m) between the chairs, the tees and the step down: this high, from the parapet back past a swing. */
export const NET = { height: 2.25, back0: 0.25, back1: 3, thick: 0.05 } as const;
export const NETS: readonly { on: "hatch" | "home"; x: number }[] = [
  { on: "hatch", x: 0.3 },
  { on: "hatch", x: 2.75 },
  { on: "home", x: -0.9 },
  { on: "home", x: 1.9 },
];

/** The bag of clubs, on the second home's roof behind its tee. */
export const CLUB_BAG = { x: 1.1, back: 2.9, half: 0.17, height: 0.85 } as const;

/** The board over the street that says what is up here, on the mini golf's roof behind its parapet. */
export const RANGE_BOARD = { x0: -2, x1: 1.6, back: 0.48, bottom: 0.55, top: 1.65, thick: 0.07 } as const;

/** The rail along the mini golf's far side, which ends over a sidewalk. */
export const COURSE_RAIL = { x: 5.45, height: 1, thick: 0.09 } as const;

/** A hole: the felt, the boards a ball bounces off, where it is teed up and the cup. */
type Hole = { felt: readonly Patch[]; boards: readonly Patch[]; tee: Spot; cup: Spot };
/** How high (m) the felt lies over the roof. */
export const FELT_HEIGHT = 0.02;
/** How high (m) the boards round it stand: over a ball, under a foot's lift. */
export const BOARD_HEIGHT = 0.12;
/** How thick (m) they are. */
const BOARD_THICK = 0.08;
/** Every hole is teed up this far (m) back from the street edge, in one line. */
const TEE_BACK = 2.6;

/** A board from corner to corner, lying outside the felt it edges on the side `x` or `back` says (-1, 0 or 1). */
function board(x0: number, x1: number, back0: number, back1: number, x: number, back: number): Patch {
  const outX = x * BOARD_THICK;
  const outBack = back * BOARD_THICK;
  return { x0: x0 + Math.min(0, outX), x1: x1 + Math.max(0, outX), back0: back0 + Math.min(0, outBack), back1: back1 + Math.max(0, outBack) };
}

/** The four boards round a straight lane. */
const round = ({ x0, x1, back0, back1 }: Patch): Patch[] => [board(x0, x0, back0, back1, -1, 0), board(x1, x1, back0, back1, 1, 0), board(x0, x1, back0, back0, 0, -1), board(x0, x1, back1, back1, 0, 1)];

/** The windmill on the second hole: a gate through its foot, and four blades whose tips sweep down across it. */
export const WINDMILL = { x: -0.9, back0: 5.7, back1: 6.7, half: 0.82, gate: 0.26, gateHeight: 0.4, hub: 1.3, blade: 1.24, bladeWide: 0.2, bladeOut: 0.1 } as const;
/** How fast (rad per crowd second) the blades turn: one is before the gate every 1.6 s. */
const WINDMILL_RATE = Math.PI / 2 / 1.6;

/** The turn (rad) of the blades at crowd second `seconds`, the same on every machine; at 0 one hangs before the gate. */
export function windmillTurn(seconds: number): number {
  const quarters = (seconds * WINDMILL_RATE) / (Math.PI / 2);
  return (quarters - Math.floor(quarters)) * (Math.PI / 2);
}

/** A blade is before the gate this far (rad) either side of hanging straight down: its tip is low enough there to stop a ball. */
const GATE_SHUT_RAD = 0.25;

/** Whether a blade is before the windmill's gate at crowd second `seconds`. */
export function isGateShut(seconds: number): boolean {
  const turn = windmillTurn(seconds);
  return Math.min(turn, Math.PI / 2 - turn) < GATE_SHUT_RAD;
}

const STRAIGHT: Patch = { x0: -4.4, x1: -3.2, back0: 2, back1: 8.5 };
const MILL_LANE: Patch = { x0: WINDMILL.x - WINDMILL.half, x1: WINDMILL.x + WINDMILL.half, back0: 2, back1: 10.5 };

export const HOLES: readonly Hole[] = [
  // Two half gates, one from either side.
  { felt: [STRAIGHT], boards: [...round(STRAIGHT), { x0: -4.4, x1: -3.75, back0: 4.4, back1: 4.55 }, { x0: -3.85, x1: -3.2, back0: 6, back1: 6.15 }], tee: { x: -3.8, back: TEE_BACK }, cup: { x: -3.8, back: 7.8 } },
  {
    felt: [MILL_LANE],
    boards: [...round(MILL_LANE), ...[-1, 1].map((side) => ({ x0: WINDMILL.x + (side < 0 ? -WINDMILL.half : WINDMILL.gate), x1: WINDMILL.x + (side < 0 ? -WINDMILL.gate : WINDMILL.half), back0: WINDMILL.back0, back1: WINDMILL.back1 }))],
    tee: { x: WINDMILL.x, back: TEE_BACK },
    cup: { x: WINDMILL.x, back: 9.7 },
  },
  // Round a corner.
  {
    felt: [{ x0: 1.7, x1: 2.9, back0: 2, back1: 9.2 }, { x0: 2.9, x1: 5, back0: 8, back1: 9.2 }],
    boards: [board(1.7, 1.7, 2, 9.2, -1, 0), board(1.7, 2.9, 2, 2, 0, -1), board(2.9, 2.9, 2, 8, 1, 0), board(2.9, 5, 8, 8, 0, -1), board(5, 5, 8, 9.2, 1, 0), board(1.7, 5, 9.2, 9.2, 0, 1)],
    tee: { x: 2.3, back: TEE_BACK },
    cup: { x: 4.4, back: 8.6 },
  },
];

/** What a walker cannot pass of the range on roof number `at`, which is `roof`. */
export function rangeBoxesOf(site: RangeSite | null, at: number, roof: Roof): RoofBox[] {
  if (site === null) return [];
  if (at === site.course) {
    const { x0, x1, back, top, thick } = RANGE_BOARD;
    const { x, back0, back1, half, hub } = WINDMILL;
    return [
      fittingBox(roof, { x0, x1, back0: back - thick, back1: back + thick }, 0, top),
      fittingBox(roof, { x0: x - half, x1: x + half, back0, back1 }, 0, hub),
      fittingBox(roof, { x0: COURSE_RAIL.x - COURSE_RAIL.thick / 2, x1: COURSE_RAIL.x + COURSE_RAIL.thick / 2, back0: 0, back1: 2 * roof.halfDepth }, 0, COURSE_RAIL.height),
    ];
  }
  const on = at === site.hatch ? "hatch" : at === site.home ? "home" : null;
  if (on === null) return [];
  const nets = NETS.filter((net) => net.on === on).map(({ x }) => fittingBox(roof, { x0: x - NET.thick / 2, x1: x + NET.thick / 2, back0: NET.back0, back1: NET.back1 }, 0, NET.height));
  if (on === "hatch") return nets;
  const { x, back, half, height } = CLUB_BAG;
  return [...nets, fittingBox(roof, { x0: x - half, x1: x + half, back0: back - half, back1: back + half }, 0, height)];
}
