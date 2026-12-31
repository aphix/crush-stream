import { once } from "../../kernel/scalar.ts";
import { LAYOUT } from "./openworld-constants.ts";
import { openWorldGeometry } from "./openworld-layout.ts";
import { buildParkingSpots, type ParkingSpots } from "./openworld-parking.ts";
import { alongX, buildRoadNetwork, HEADING, type RoadNetwork } from "./openworld-roads.ts";

/** A kerb space asked for: on street row `row` (or column, for a lane along z), driving `heading`, nearest `along` (x, or z). */
type KerbWish = { heading: number; street: number; along: number };

/** Where the bus stops, in the order it comes to them: east along Moore St from the bus stop at the corner, back west along the street a block north. */
const BUS_WISHES: readonly KerbWish[] = [
  { heading: HEADING.east, street: 2, along: -174.8 },
  { heading: HEADING.east, street: 2, along: -14 },
  { heading: HEADING.east, street: 2, along: 128 },
  { heading: HEADING.west, street: 1, along: 160 },
  { heading: HEADING.west, street: 1, along: 14 },
  { heading: HEADING.west, street: 1, along: -128 },
];

/** The four rounds of the rubbish truck, one a morning in turn, each driven clockwise round its blocks so every bin is on the kerb side: the kerb spaces it stops in. The last one goes round the park. */
const TRUCK_WISHES: readonly (readonly KerbWish[])[] = [
  [
    { heading: HEADING.east, street: 0, along: -144 },
    { heading: HEADING.east, street: 0, along: -47 },
    { heading: HEADING.east, street: 0, along: 177 },
    { heading: HEADING.west, street: 1, along: 149 },
    { heading: HEADING.west, street: 1, along: 47 },
    { heading: HEADING.west, street: 1, along: -139 },
  ],
  [
    { heading: HEADING.east, street: 1, along: -106 },
    { heading: HEADING.east, street: 1, along: 85 },
    { heading: HEADING.east, street: 1, along: 149 },
    { heading: HEADING.west, street: 2, along: 82 },
    { heading: HEADING.west, street: 2, along: -141 },
  ],
  [
    { heading: HEADING.east, street: 2, along: -116 },
    { heading: HEADING.east, street: 2, along: 0 },
    { heading: HEADING.east, street: 2, along: 158 },
    { heading: HEADING.west, street: 3, along: 177 },
    { heading: HEADING.west, street: 3, along: -178 },
  ],
  [
    { heading: HEADING.east, street: 1, along: -42 },
    { heading: HEADING.east, street: 1, along: 0 },
    { heading: HEADING.east, street: 1, along: 42 },
    { heading: HEADING.south, street: 2, along: 0 },
    { heading: HEADING.west, street: 2, along: 42 },
    { heading: HEADING.west, street: 2, along: 0 },
    { heading: HEADING.west, street: 2, along: -42 },
    { heading: HEADING.north, street: 1, along: 0 },
  ],
];

/** The ice cream truck's first stop, by the school's door. */
const SCHOOL_WISH: KerbWish = { heading: HEADING.east, street: 2, along: 36 };

/** The roads, the kerb spaces and the spaces the city's own vehicles stop in: nobody else's car may stand there. */
type ServiceKerbs = {
  network: RoadNetwork;
  spots: ParkingSpots;
  /** The bus's stops in order, as kerb spaces. */
  bus: readonly number[];
  /** Per round of the rubbish truck, its stops in order. */
  truck: readonly (readonly number[])[];
  /** Per round of the street sweeper, the truck's stops it goes by: along one street, round the end of the block and back along the next one; then the streets between them; the last goes round the park. */
  sweeper: readonly (readonly number[])[];
  /** Per round of the ice cream truck, its stops: by the school's door, then one of the truck's that it is at in the mornings: north of the park, or east of it, where many children live. A third would be after their bedtime. */
  iceCream: readonly (readonly number[])[];
  /** Where the sweeper and the ice cream truck go home to: the truck's stop by the bus stop, where the city's sweepers work. */
  depot: number;
  /** The space ahead of each stop, kept empty as at a real bus stop: with a car in it there is no room to swing out. The ice cream truck's own stop is among them, kept clear for it. */
  ahead: readonly number[];
};

/** The next space of `spot`'s own lane the way its cars face, -1 at the lane's end. */
function spaceAhead(spots: ParkingSpots, spot: number): number {
  const next = spot + 1;
  return next < spots.count && spots.junction[next] === spots.junction[spot] && spots.heading[next] === spots.heading[spot] ? next : -1;
}

/** The space nearest the wish on its lane that a car would stand in for good, as in the one ahead of it: with both kept clear, no resident's own choice of space moves. Neither may be one of `others`' spaces: a truck and a bus at one stop would each wait for the other to leave. */
function spaceFor(network: RoadNetwork, spots: ParkingSpots, wish: KerbWish, others: ReadonlySet<number>): number {
  const runsAlongX = alongX(wish.heading);
  let best = -1;
  let bestOff = Infinity;
  for (let spot = 0; spot < spots.count; spot++) {
    const next = spaceAhead(spots, spot);
    if (spots.heading[spot] !== wish.heading || spots.stays[spot] === 0 || (next >= 0 && spots.stays[next] === 0) || others.has(spot) || others.has(next)) continue;
    const column = spots.junction[spot]! % network.junctionColumns;
    const row = Math.floor(spots.junction[spot]! / network.junctionColumns);
    if ((runsAlongX ? row : column) !== wish.street) continue;
    const off = Math.abs((runsAlongX ? spots.x[spot]! : spots.z[spot]!) - wish.along);
    if (off >= bestOff) continue;
    best = spot;
    bestOff = off;
  }
  if (best < 0) throw new Error(`openworld: no kerb space for a stop near ${wish.along} on street ${wish.street}`);
  return best;
}

/** The stops of the bus and the truck on the shipped layout, worked out once: pure, the same on every peer and in the brain's worker. */
export const serviceKerbs = once((): ServiceKerbs => {
  const network = buildRoadNetwork(openWorldGeometry(LAYOUT));
  const spots = buildParkingSpots(network);
  const aheadOf = (stops: readonly number[]): number[] => stops.map((spot) => spaceAhead(spots, spot)).filter((spot) => spot >= 0);
  const bus = BUS_WISHES.map((wish) => spaceFor(network, spots, wish, new Set()));
  const buses = new Set([...bus, ...aheadOf(bus)]);
  const truck = TRUCK_WISHES.map((round) => round.map((wish) => spaceFor(network, spots, wish, buses)));
  const sweeper = [...truck.slice(0, 3).map((round) => [round[0]!, round[2]!, round.at(-1)!]), [truck[2]![1]!, truck[3]!.at(-1)!, truck[0]![4]!], [0, 3, 6, 7].map((stop) => truck[3]![stop]!)];
  const school = spaceFor(network, spots, SCHOOL_WISH, new Set([...truck.flat(), ...aheadOf(truck.flat())]));
  const iceCream = [[school, truck[0]![4]!], [school, truck[1]![1]!]];
  return { network, spots, bus, truck, sweeper, iceCream, depot: truck[2]![0]!, ahead: [school, ...aheadOf([...bus, ...truck.flat(), school])] };
});
