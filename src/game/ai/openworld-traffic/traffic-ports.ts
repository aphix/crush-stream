import { detSin, hypot2 } from "../../kernel/physics-core.js";
import type { CarStyleId } from "../../vehicle/car-variants.ts";
import { HEADING_DX, HEADING_DZ, rightX, rightZ, type RoadNetwork } from "../../world/openworld/openworld-roads.ts";
import { laneOfSpot, type ParkingSpots } from "../../world/openworld/openworld-parking.ts";
import type { AiCar } from "../derby-ai.ts";
import { SIGHT_RADIUS, SPAWN_CLEAR } from "./traffic-constants.ts";
import type { TrafficSight, WalkerField } from "./traffic-sight.ts";

/** What traffic reads of a car of the field (a `DeformableCar` has all of it). */
export type TrafficCar = {
  readonly group: { visible: boolean; readonly position: { readonly x: number; readonly z: number }; readonly matrixWorld: { readonly elements: ArrayLike<number> } };
  readonly velocity: { readonly x: number; readonly z: number };
  readonly yaw: number;
  readonly crashed: boolean;
  /** The revs (0-1) of an engine held on its brakes (`DeformableCar.gridRev`). */
  gridRev: number;
  readonly stored: boolean;
  readonly driverOut: unknown;
  readonly deform: { readonly drivetrainAlive: boolean };
  readonly style: { readonly id: CarStyleId };
};

/** What traffic needs of the engine: the field's cars (index = car id) and a few things only it can do to one. */
export type TrafficPorts = {
  cars(): readonly TrafficCar[];
  /** Grows the field to at least `count` cars; a new car of slot `id` is built as body `bodyOf(id)` (null: the slot's own). */
  ensureCars(count: number, bodyOf?: (id: number) => CarStyleId | null): void;
  /** A human drives car `id` (this browser's player, or a peer). */
  seated(id: number): boolean;
  /** Whether another player is in the room, who draws the city himself and finds a resident's car by its body. */
  hasGuest(): boolean;
  /** The hook has a cable on car `id`: it is towed or dragged, so it is neither put away nor stood elsewhere meanwhile. */
  roped(id: number): boolean;
  /** Car `id` is the one some player last drove: his own, wherever he left it. */
  kept(id: number): boolean;
  /** A player rides in car `id` and none drives it: it is not put away under him, and sets out on no new trip. */
  ridden(id: number): boolean;
  /** Every cable of the hook that has a car on it, a row of `CABLE_ROW` numbers each, into `out`; how many. */
  cables(out: Float64Array): number;
  /** Stands car `id` on (x, z) facing `yaw`, repaired and at rest, drawn and simulated, in paint `colour` (sRGB; null: the car's own). */
  place(id: number, x: number, z: number, yaw: number, colour: number | null): void;
  /** Car `id`'s sirens are on: its light bar, or the ambulance's lights, flash. */
  sirens(id: number, on: boolean): void;
  /** Car `id`'s driver's door, or the `far` one across from it, stands open `radians` (0: shut and latched). */
  openDoor(id: number, radians: number, far?: boolean): void;
  /** The ground's height (m) at (x, z). */
  groundAt(x: number, z: number): number;
  /** Puts car `id` away: hidden, still, and not simulated. */
  putAway(id: number): void;
  /** Kerb car `from` drives on as car `to` of the pool, in its place: whoever sits in it or fights for its wheel goes with it. */
  carBecomes(from: number, to: number): void;
  /** Car `id` is simulated again (a car put away is not): called when traffic lets go of the pool for good, so a scene that reuses the car finds it running. */
  release(id: number): void;
  /** Car `id` is rebuilt as a car of body `style` (and that body's class), unless it is one already: new meshes, materials and buffers, so only as traffic starts. */
  setBody(id: number, style: CarStyleId): void;
  /** Cars `from` to `from + count - 1` wear the police look (a light bar); a count of 0 gives every car its own look back. */
  markPolice(from: number, count: number): void;
};

/** What a space holds: nothing, a car that drives (parked for now), or a kerb car that only stands. */
export const STANDING = { none: 0, mover: 1, kerb: 2 } as const;

/** What `residentSpot` holds for a resident whose car the player took: no car, and none is claimed for him again. */
export const CARLESS = -2;

/** A human has car `id`: sat in it, or took it for good and left it where it stands. */
export function heldByHuman(context: TrafficContext, id: number): boolean {
  return context.ports.seated(id) || context.humans[id] === 1;
}

/** Most residents the open world's society has: the size of the per-resident tables. */
export const RESIDENT_CAPACITY = 1024;

/** What the parts of traffic share: the roads and spaces, which spaces a car has claimed (a per-space 0/1) and what stands in each, where each resident's car stands, the engine, the sight field and every car as the drivers see it. */
export type TrafficContext = {
  network: RoadNetwork;
  spots: ParkingSpots;
  taken: Uint8Array;
  standing: Uint8Array;
  residentSpot: Int32Array;
  ports: TrafficPorts;
  sight: TrafficSight;
  /** Per engine car id, 1 once the player took the car for good (`OpenWorldTraffic.takeCar`): traffic never drives, stores or paints it again. */
  humans: Uint8Array;
  /** Cars that drive (the mover pool's size), the first sight id traffic claimed (movers, then kerb cars) and the one it tests spaces with. */
  movers: number;
  sightBase: number;
  probe: number;
  snaps: AiCar[];
  /** The id of the first pool car: a car before it is a player's. */
  first: number;
  /** The players on foot, the foot cops and the medics (`OpenWorldTraffic.setWalkers`); null: none are known. */
  walkers: WalkerField | null;
};

/** How far (m) from a space's middle, along it and across it, a car standing any way round, or a body on foot, may touch the car put there. */
const CAR_IN_SPACE = { along: 5, across: 3.5 } as const;
const BODY_IN_SPACE = { along: 3, across: 1.6 } as const;
/** The same of a car of traffic's in line with the street: one queueing or passing in the lane beside the space (2.7 m across and more) is clear of it. */
const LINED_CAR_IN_SPACE = { along: 5, across: 2.5 } as const;
/** The same of a car of traffic's that is still in the space it leaves, or rolls into one. */
const LEAVING = { along: 3, across: 2.5 } as const;
/** The way a car comes into a space on, from before it looks into its swing (`PARK_LOOK`) and one bookkeeping pass more; of the cars there those within `KERB_LINE` of the spaces' line are parked. */
const COMING = { along: 15, across: 4 } as const;
const KERB_LINE = { along: 15, across: 1.2 } as const;
/** How far (m) from the middle of a space a car's own is that stands in it, and in no lane. */
const STANDS_IN = { along: 3, across: 1.5 } as const;
/** A car whose heading is more than this (the sine) off the street's stands across it. */
const TURNED = 0.3;

function inSpace(spots: ParkingSpots, spot: number, x: number, z: number, reach: { along: number; across: number }): boolean {
  const heading = spots.heading[spot]!;
  const dx = x - spots.x[spot]!;
  const dz = z - spots.z[spot]!;
  return Math.abs(dx * HEADING_DX[heading]! + dz * HEADING_DZ[heading]!) <= reach.along && Math.abs(dx * rightX(heading) + dz * rightZ(heading)) <= reach.across;
}

/** Whether a car, whoever's but `own`, stands in the space behind `spot`. */
export function carBehind(context: TrafficContext, spot: number, own: number): boolean {
  const { ports, spots } = context;
  if (spot === spots.laneStart[laneOfSpot(spots, spot)]!) return false;
  const cars = ports.cars();
  for (let id = 0; id < cars.length; id++) {
    const { group, stored } = cars[id]!;
    if (!stored && id !== own && inSpace(spots, spot - 1, group.position.x, group.position.z, STANDS_IN)) return true;
  }
  return false;
}

/**
 * Whether a car put in space `spot` would stand in another car (a player's, driven or left there; one of traffic's, such as the last one there still pulling out; never `own`, the car to be put there), in the way of one that
 * swings out of the space behind or into the one ahead, or on a body on foot.
 */
export function spotBlocked(context: TrafficContext, spot: number, own = -1): boolean {
  const { first, ports, spots, standing, taken, walkers } = context;
  const cars = ports.cars();
  const lane = laneOfSpot(spots, spot);
  // The space behind is nobody's any more though a car is still in it: that one is on its way out, through this one.
  const behind = spot > spots.laneStart[lane]! && standing[spot - 1] === STANDING.none ? spot - 1 : -1;
  // The space ahead is somebody's who is not there yet: near it, he swings in through the corner of this one, and can lay his way no wider any more.
  const ahead = spot + 1 < spots.laneStart[lane + 1]! && taken[spot + 1] === 1 && standing[spot + 1] === STANDING.none ? spot + 1 : -1;
  for (let id = 0; id < cars.length; id++) {
    const car = cars[id]!;
    const { x, z } = car.group.position;
    if (car.stored || id === own) continue;
    if (behind >= 0 && id >= first && !heldByHuman(context, id) && inSpace(spots, behind, x, z, LEAVING)) return true;
    if (ahead >= 0 && id >= first && !heldByHuman(context, id) && inSpace(spots, ahead, x, z, COMING) && !inSpace(spots, ahead, x, z, KERB_LINE)) return true;
    if (!inSpace(spots, spot, x, z, CAR_IN_SPACE)) continue;
    if (id < first || heldByHuman(context, id) || Math.abs(detSin(car.yaw - spots.yaw[spot]!)) > TURNED || inSpace(spots, spot, x, z, LINED_CAR_IN_SPACE)) return true;
  }
  if (walkers === null) return false;
  for (let index = 0; index < walkers.count; index++) if (inSpace(spots, spot, walkers.x[index]!, walkers.z[index]!, BODY_IN_SPACE)) return true;
  return false;
}

/** Whether space `spot` is a place a car may appear: no player's car driven within `SPAWN_CLEAR` m of it, nothing in it but `own` (`spotBlocked`) and no eye sees it. */
export function spotUnseen(context: TrafficContext, spot: number, own = -1): boolean {
  const { spots, sight } = context;
  const x = spots.x[spot]!;
  const z = spots.z[spot]!;
  for (let index = 0; index < context.snaps.length; index++) {
    const car = context.snaps[index]!;
    if ((context.ports.seated(car.id) || context.ports.ridden(car.id)) && hypot2(car.x - x, car.z - z) < SPAWN_CLEAR) return false;
  }
  return !spotBlocked(context, spot, own) && !sight.observe(context.probe, x, z, SIGHT_RADIUS, undefined, context.ports.hasGuest());
}
