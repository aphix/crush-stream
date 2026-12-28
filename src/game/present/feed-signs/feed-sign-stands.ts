import type { SIGN_SPOTS } from "../../ai/civilians/resident-spine.ts";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { DOOR, drawnHalf, homeFrontages, STOOP } from "../../world/openworld/openworld-facade-solids.ts";
import { PREFABS } from "../../world/catalog.ts";
import { levelsOf } from "../../world/openworld/interior-kinds.ts";
import { SECTOR, type InteriorKind, type Place } from "../../world/openworld/walk-graph.ts";
import type { Placed } from "../../world/placements.ts";
import { roofTopOf } from "../facade-bays.ts";
import { isBusiness, SHOP_SIGN } from "../openworld-shop-signs.ts";
import type { Vec } from "./feed-sign-pieces.ts";

type Spot = keyof typeof SIGN_SPOTS;
type Spots = Partial<Record<Spot, Vec>>;

/** Where a place's signs stand: a point at the foot of its front, the turn that looks out of it, and each spot from there (x to the left as you look at the front, y up, z out to the street; m). `bare`: it has no building. */
export type SignStand = { x: number; z: number; yaw: number; bare: boolean; spots: Spots };

/** Out from a front to the middle of the kerb's furniture strip, where a sign stands clear of the walkers (m). */
const KERB_OUT = 3.65;
/** The places along a front tried for the kerb sign: the one farthest from trees, lamps and hydrants wins. */
const KERB_TRIES = [0, 0.7, -0.7, 1.4, -1.4, 2.1, -2.1] as const;
/** Props farther than this (m) from a front never touch its kerb. */
const PROP_REACH = 7;

/** A rowhome's spots; its bay stands left of the door as you look at it. */
const HOME_SPOTS: Spots = {
  wall: [0.9, 3.72, 0.88],
  line: [-1.35, 4.2, 0.35],
  door: [-DOOR.across, 2.3, 0.06],
  steps: [-2.34, STOOP.sill, 0.24],
  rail: [-1.05, 1.8, 0.5],
  window: [0.9, 2.35, 0.78],
  paint: [0.9, 0.47, 0.76],
  yard: [0.9, 0, 0.76],
  front: [0.9, 0, 1.32],
};

/** A lot with no building (the park, an alley, the bus stop): its signs stand round its way in. */
const BARE_SPOTS: Spots = { wall: [0, 2.4, 0], line: [0, 2.6, 0], door: [0, 1.6, 0], steps: [0, 0, 0.8], rail: [0, 0, 0.8], window: [0, 1.45, 0], paint: [0, 0.015, 1.2], yard: [0, 0, -0.6], front: [-1.1, 0, 0], kerb: [1.1, 0, 0] };

/** What hangs on a building with a name board (`SHOP_SIGN`) hangs clear of it: a flat's banner and its line of lights or washing over it, a trade's sign under it and over its own door, a trade's board beside it. */
function clearOfBoard(spots: Spots, door: number, flat: boolean): Spots {
  const boardTop = SHOP_SIGN.bottom + SHOP_SIGN.height;
  const side = door > 0 ? -1 : 1;
  return flat ? { ...spots, wall: [door + side * 1.5, boardTop + 0.6, 0.2], line: [door, boardTop + 1, 0.3] } : { ...spots, wall: [door + side * 1.4, 3.4, 0.2], line: [door, SHOP_SIGN.bottom - 0.35, 0.3] };
}

/** A shop's, an office's or a block's spots, round its door `door` m along the front and towards the lot's middle. */
function shopSpots(door: number): Spots {
  const side = door > 0 ? -1 : 1;
  return {
    wall: [door + side * 1.5, 3.4, 0.2],
    line: [door, 3.6, 0.3],
    door: [door, 1.9, 0.07],
    steps: [door - side * 0.85, 0, 0.35],
    rail: [door - side * 0.85, 0, 0.35],
    window: [door + side * 1.4, 1.75, 0.08],
    paint: [door + side * 1.6, 0.47, 0.06],
    yard: [door + side * 1.6, 0, 0.1],
    front: [door + side * 1.5, 0, 0.8],
  };
}

/** A window's middle is this high (m) over its floor. */
const WINDOW_MIDDLE = 1.4;

/** How high the middle of the windows on floor `level` is in a building of `storeys` storeys. */
const windowHeight = (kind: InteriorKind, storeys: number, level: number): number => levelsOf(kind, storeys).floors[level]! + WINDOW_MIDDLE;

function kerbSpot(stand: SignStand, props: readonly Placed[]): Vec {
  const cos = detCos(stand.yaw);
  const sin = detSin(stand.yaw);
  const near = props.filter((prop) => Math.abs(prop.x - stand.x) < PROP_REACH && Math.abs(prop.z - stand.z) < PROP_REACH);
  let best = 0;
  let bestGap = -1;
  for (const along of KERB_TRIES) {
    const x = stand.x + cos * along + sin * KERB_OUT;
    const z = stand.z - sin * along + cos * KERB_OUT;
    let gap = PROP_REACH;
    for (const prop of near) gap = Math.min(gap, hypot2(prop.x - x, prop.z - z));
    if (gap <= bestGap) continue;
    bestGap = gap;
    best = along;
  }
  return [best, 0, KERB_OUT];
}

/** The stand of every place with a door on the walk graph (null: none); a kerb sign keeps clear of what stands among `placed`. A place on a rowhome's roof shares the house's. */
export function signStands(places: readonly Place[], placed: readonly Placed[]): (SignStand | null)[] {
  const props = placed.filter((prop) => PREFABS[prop.prefab].body !== "none");
  const houses = new Map<string, SignStand>();
  const made = places.map((place): SignStand | null => {
    if (place.doorNode < 0 || place.onRowhomeRoof === true) return null;
    const yaw = place.yaw + Math.PI / 2;
    const bare = place.storeys === 0;
    if (bare) return { x: place.doorX, z: place.doorZ, yaw, bare, spots: BARE_SPOTS };
    const [house] = homeFrontages([place]);
    if (house !== undefined) {
      const roof = roofTopOf(house);
      const stand: SignStand = { x: house.x, z: house.z, yaw, bare, spots: { ...HOME_SPOTS, upper: [0.9, windowHeight("rowhome", place.storeys, 1), 0.86], roof: [0, roof, 0], roofLamp: [0, roof, 0], roofEdge: [0, roof, 0.06] } };
      stand.spots = { ...stand.spots, kerb: kerbSpot(stand, props) };
      houses.set(`${place.x},${place.z}`, stand);
      return stand;
    }
    const face = drawnHalf(place.depth);
    const door = -((place.doorX - place.x) * detSin(place.yaw) + (place.doorZ - place.z) * detCos(place.yaw));
    const stand: SignStand = { x: place.x + detCos(place.yaw) * face, z: place.z - detSin(place.yaw) * face, yaw, bare, spots: shopSpots(door) };
    stand.spots = { ...stand.spots, kerb: kerbSpot(stand, props) };
    if (place.host !== undefined && isBusiness(places[place.host]!)) stand.spots = clearOfBoard(stand.spots, door, place.sector === SECTOR.residential);
    // Its door is drawn as a sign too: a notice or a wreath hangs on the leaf, not in it.
    if (place.host !== undefined) stand.spots = { ...stand.spots, entrance: [door, 1.9, 0.07], door: [door, 1.9, 0.17] };
    if (place.host !== undefined && place.level! >= 0) stand.spots.upper = [0, windowHeight("store", places[place.host]!.storeys, place.level!), 0.1];
    return stand;
  });
  return made.map((stand, index) => (places[index]!.onRowhomeRoof === true ? (houses.get(`${places[index]!.x},${places[index]!.z}`) ?? null) : stand));
}
