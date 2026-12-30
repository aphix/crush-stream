import * as THREE from "three";
import { CAR_COP } from "../ai/openworld-crime/crime-constants.ts";
import { ageOf } from "../ai/civilians/civilian-state.ts";
import { isFreePerson } from "../ai/civilians/society-reactions.ts";
import type { DrivenCar } from "../ai/openworld-traffic/mover-fleet.ts";
import { MAX_SEATS } from "../vehicle/car-seats.ts";
import type { OnFootRig } from "./engine-onfoot.test-util.ts";

/** Seconds the traffic needs to stand its first cars. */
const SETTLE_S = 3;
/** How far (m) from the player's own car a staged trip goes: nearer to where the city starts him, the space that is free next to its end is the one it sets out from. */
const TRIP_M = 120;
/** A trip gets a car within this long (s): the time one parked must have been out of sight, and a look or two more. */
const LEASE_WAIT_S = 8;
const GROWN_UP = 18;
/** The hour a car sets out about town at: before six nobody has time for the round, and its driver would have no name. */
const ABOUT_HOUR = 7;

/** Sends a police car after the player, who is at (x, z), and nobody else: every foot cop is in the hospital. Its number, once it is out in the lane: one that still swings out of its space listens to nobody. */
export function policeCarFor(rig: OnFootRig, x: number, z: number): number {
  const scene = rig.engine["openWorld"]["law"]!["scene"];
  const { cops, seconds } = scene.foot;
  for (let cop = 0; cop < CAR_COP; cop++) cops.knockDown(cop, seconds + 1000);
  const patrol = scene["patrol"]!;
  const slot = patrol.enlist(x, z, seconds);
  if (slot < 0) throw new Error("no police car to send");
  const car = patrol.carIndexOf(slot);
  const { exit } = rig.engine["openWorld"]["traffic"]!["driver"];
  for (let waited = 0; waited < 2 || exit.isSwinging(car); waited += 0.5) {
    if (waited > 20) throw new Error("the police car never came out of its space");
    rig.run(0.5);
  }
  return car;
}

/**
 * A row's start: the player at the wheel of his own car, in a city made again from its seed. The rows of a file share one engine, and what one leaves behind is in the next one's way: a car whose driver got out stands there, out of the traffic's
 * pool, for a minute and a half (six rows used up a pool of six), and people stay hurt or in the street.
 */
export function freshCity(rig: OnFootRig): void {
  rig.freshAtWheel();
  rig.engine["openWorld"].restart();
  rig.run(SETTLE_S);
}

/** `count` free grown-ups nobody sees, who have come out of no car yet: they can sit in one. */
export function somebodies(rig: OnFootRig, count: number): number[] {
  const { state, poses } = rig.engine["openWorld"]["crowd"]!;
  const found: number[] = [];
  for (let resident = 0; resident < state.capacity && found.length < count; resident++) {
    if (isFreePerson(state, resident) && poses.shown[resident] === 0 && ageOf(state, resident, 0) >= GROWN_UP && state.outOfCars.untilTick[resident] === 0) found.push(resident);
  }
  if (found.length < count) throw new Error(`only ${found.length} of ${count} people are free`);
  return found;
}

/** The car `ask` leases: asked for again as the traffic asks, until one that is parked has been out of the player's sight long enough to be taken from where it stands. */
export function leased(rig: OnFootRig, ask: () => DrivenCar | null): DrivenCar {
  for (let waited = 0; waited < LEASE_WAIT_S; waited += 0.5) {
    const trip = ask();
    if (trip !== null) return trip;
    rig.run(0.5);
  }
  throw new Error(`the traffic has no car for a trip: ${JSON.stringify(rig.engine["openWorld"]["traffic"]!.counts())}`);
}

/** A car on a trip of `driver`'s (-1: leased to nobody), stood `aheadM` m ahead of the player's own in its lane. */
function driven(rig: OnFootRig, driver: number, aheadM: number): DrivenCar {
  const traffic = rig.engine["openWorld"]["traffic"]!;
  const own = rig.cars()[0]!.group;
  const { x, z } = own.position;
  const trip = leased(rig, () => traffic.spawnDrivenCar(driver, traffic.nearestSpot(x, z), traffic.nearestSpot(x + TRIP_M, z)));
  const ahead = new THREE.Vector3(0, 0, 1).applyQuaternion(own.quaternion);
  rig.cars()[trip.index]!.spawnFacing(x + aheadM * ahead.x, z + aheadM * ahead.z, Math.atan2(ahead.x, ahead.z), 0);
  return trip;
}

/** `inside` sit in the first seats of the car of the first of them, each until he comes out of it. As in the game, who sits where is as fresh as the last read of the rows. */
function seat(rig: OnFootRig, inside: readonly number[]): void {
  const { people } = rig.engine["openWorld"];
  const { outOfCars } = rig.engine["openWorld"]["crowd"]!.state;
  const seats = people["seats"]!;
  const read = seats.read.bind(seats);
  const since = inside.map((who) => outOfCars.untilTick[who]);
  seats.read = (tick) => {
    read(tick);
    for (const [at, who] of inside.entries()) if (outOfCars.untilTick[who] === since[at]) seats["inSeat"][inside[0]! * MAX_SEATS + at] = who;
  };
  people.read();
}

/** A resident's car on a trip, `aheadM` m ahead of the player's own, with `inside` in its first seats, the driver first; none of them: a driver the city has no name for. The car's number. */
export function tripCar(rig: OnFootRig, inside: readonly number[], aheadM: number): number {
  const { index } = driven(rig, inside[0] ?? -1, aheadM);
  if (inside.length > 0) seat(rig, inside);
  rig.engine["openWorld"].people.note(rig.engine["openWorld"]["traffic"]!);
  return index;
}

/** A car that only goes about town, `aheadM` m ahead of the player's own: the trip is handed back to the traffic, and one of the city's who is in at home or at work drives it. The car's number. */
export function aboutCar(rig: OnFootRig, aheadM: number): number {
  if (!rig.engine["openWorld"].setHour(ABOUT_HOUR)) throw new Error("the clock was not set");
  rig.run(SETTLE_S);
  const traffic = rig.engine["openWorld"]["traffic"]!;
  const trip = driven(rig, -1, aheadM);
  traffic.despawn(trip);
  rig.engine["openWorld"].people.note(traffic);
  return trip.index;
}
