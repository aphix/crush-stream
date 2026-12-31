import { hypot2 } from "../../kernel/physics-core.js";
import { hash01 } from "../../kernel/scalar.ts";
import { MAX_CARS } from "../../scenes/fleet.ts";
import { rightX, rightZ } from "../../world/openworld/openworld-roads.ts";
import type { CarStyleId } from "../../vehicle/car-variants.ts";
import { isWreck } from "./mover-fleet.ts";
import { BOOKKEEPING_SECONDS, FORGOTTEN_SECONDS, KERB_BESIDE, KERB_EVICT_MARGIN, KERB_JITTER_SIDE, KERB_JITTER_YAW, KERB_KEEP, KERB_REACH, OFF_SPACE_M, PRIME_PASSES, SIGHT_RADIUS, TRAFFIC_SEED } from "./traffic-constants.ts";
import { residentBody, residentColour } from "./traffic-look.ts";
import { heldByHuman, RESIDENT_CAPACITY, spotBlocked, spotUnseen, STANDING, type TrafficContext } from "./traffic-ports.ts";
import type { ParkedResidentCars } from "./traffic-sight.ts";

/** Kerb cars placed per bookkeeping pass at most: the nearest first. */
const PLACES_PER_PASS = 2;

/**
 * The cars that stand at the kerb: real cars drawn from a pool that never drives. A space where a car stands for good (`stays`) or where a resident's car is parked gets one when a player is
 * within `KERB_REACH` m and no eye sees the space (the first passes show every space in reach, so the first view is not empty); one that no eye sees and no player is near is put away again.
 */
export class KerbCars {
  readonly first: number;
  readonly size: number;
  private readonly context: TrafficContext;
  private readonly staticSpots: Int32Array;
  private readonly slotOfSpot: Int16Array;
  private readonly spotOfSlot: Int32Array;
  /** Per slot, how long (s) its car has stood where it does not belong: a wreck, dragged off its space or left somewhere by a player. */
  private readonly strayFor: Float64Array;
  private readonly eyeX = new Float64Array(MAX_CARS);
  private readonly eyeZ = new Float64Array(MAX_CARS);
  private eyes = 0;
  /** How far (m) the space `nearestWanted` found is from the nearest player. */
  private wantedDistance = 0;
  /** The resident whose car the space `nearestWanted` found is for; -1 for a space a car stands in for good. */
  private wantedResident = -1;
  private wantedSpot = -1;
  /** The crowd second of the last step. */
  private seconds = 0;
  /** Per slot, the resident whose car it stands as (-1: a car that stands for good there): a resident's car is never given up for another's. */
  private readonly residentOfSlot: Int32Array;
  /** Per slot, the crowd second a clip holds its car until (`bring`): it is not put away before. */
  private readonly heldUntil: Float64Array;
  private sinceBookkeeping = 0;
  private passes = 0;

  constructor(context: TrafficContext, first: number, size: number) {
    this.context = context;
    this.first = first;
    this.size = size;
    const { spots } = context;
    const stays: number[] = [];
    for (let spot = 0; spot < spots.count; spot++) if (spots.stays[spot] === 1) stays.push(spot);
    this.staticSpots = Int32Array.from(stays);
    this.slotOfSpot = new Int16Array(spots.count).fill(-1);
    this.spotOfSlot = new Int32Array(size).fill(-1);
    this.strayFor = new Float64Array(size);
    this.residentOfSlot = new Int32Array(size).fill(-1);
    this.heldUntil = new Float64Array(size);
  }

  /** Kerb cars standing now. */
  shownCount(): number {
    let count = 0;
    for (let slot = 0; slot < this.size; slot++) if (this.spotOfSlot[slot]! >= 0) count++;
    return count;
  }

  /** Whether kerb car `id` is standing at a space now. */
  holds(id: number): boolean {
    const slot = id - this.first;
    return slot >= 0 && slot < this.size && this.spotOfSlot[slot]! >= 0;
  }

  /** The space kerb car `id` stands in, -1 when it is none of this fleet's or stands in none. */
  spotOf(id: number): number {
    const slot = id - this.first;
    return slot >= 0 && slot < this.size ? this.spotOfSlot[slot]! : -1;
  }

  /** The resident whose car kerb car `id` stands as, -1 for nobody's. */
  residentOf(id: number): number {
    const slot = id - this.first;
    return slot >= 0 && slot < this.size ? this.residentOfSlot[slot]! : -1;
  }

  /** Kerb car `id` stands in empty `spot` from now on, wherever it had its space: it was set down there. */
  moveTo(id: number, spot: number): void {
    const slot = id - this.first;
    const before = this.spotOfSlot[slot]!;
    if (before >= 0) {
      this.slotOfSpot[before] = -1;
      this.context.standing[before] = STANDING.none;
    }
    this.spotOfSlot[slot] = spot;
    this.slotOfSpot[spot] = slot;
    this.context.standing[spot] = STANDING.kerb;
  }

  /** Whether somebody is about to get into kerb car `id`, or just got out (`bring`, `keep`). */
  isHeld(id: number): boolean {
    return this.heldUntil[id - this.first]! > this.seconds;
  }

  /** The engine id of the kerb car standing in `spot`, -1 when none does. */
  carAt(spot: number): number {
    const slot = this.slotOfSpot[spot]!;
    return slot < 0 ? -1 : this.first + slot;
  }

  /** The car of `spot` is on the hook, or was dragged off by it: nobody drives off in it. */
  dragged(spot: number): boolean {
    const slot = this.slotOfSpot[spot]!;
    if (slot < 0) return false;
    const { ports, spots } = this.context;
    const { x, z } = ports.cars()[this.first + slot]!.group.position;
    return ports.roped(this.first + slot) || hypot2(x - spots.x[spot]!, z - spots.z[spot]!) > OFF_SPACE_M;
  }

  /** Kerb car `id` stays for `seconds` more. */
  keep(id: number, seconds: number): void {
    const slot = id - this.first;
    if (slot >= 0 && slot < this.size) this.heldUntil[slot] = Math.max(this.heldUntil[slot]!, this.seconds + seconds);
  }

  /** The car in `spot` leaves it (a resident drives off in a car that stood there). */
  clearSpot(spot: number): void {
    const slot = this.slotOfSpot[spot]!;
    if (slot < 0) return;
    this.context.ports.putAway(this.first + slot);
    this.vacate(slot);
  }

  /** Every resident's car is put away at once, seen or not, but the hook's, a human's and those that are kept, and the pool shows the kerbs' cars as it does when the city opens (`OpenWorldTraffic.clockJumped`). */
  clearResidents(isKept: (id: number) => boolean): void {
    for (let slot = 0; slot < this.size; slot++) {
      const spot = this.spotOfSlot[slot]!;
      if (spot >= 0 && this.residentOfSlot[slot]! >= 0 && !this.dragged(spot) && !heldByHuman(this.context, this.first + slot) && !isKept(this.first + slot)) this.clearSpot(spot);
    }
    this.passes = 0;
  }

  /**
   * Stands a kerb car in empty `spot` as resident `resident`'s for a clip that starts now, held `hold` crowd seconds: a pooled car that stands nowhere, one of his body first, else a spare standing one nobody sees (`farthestSpare`).
   * With a guest in the room only one of his body will do. False when the space is not empty, an eye sees it, or there is no such car.
   */
  bring(spot: number, resident: number, eyeX: number, eyeZ: number, hold: number): boolean {
    if (this.context.standing[spot] !== STANDING.none || !spotUnseen(this.context, spot)) return false;
    const body = residentBody(resident);
    const onlyHis = this.context.ports.hasGuest();
    let slot = this.pooledSlot(body);
    if (slot < 0 || (onlyHis && !this.wears(slot, body))) slot = this.farthestSpare(eyeX, eyeZ, onlyHis ? body : null, false);
    if (slot < 0) return false;
    this.wantedResident = resident;
    this.standIn(slot, spot);
    this.heldUntil[slot] = this.seconds + hold;
    return true;
  }

  /** The standing car of body `body` (null: any) that may be taken away: one that stands for good (no resident's), with nobody thrown from it and no human's; one nobody sees or, `evenSeen`, with none such one that is seen; then the farthest from (eyeX, eyeZ). -1 when there is none. */
  private farthestSpare(eyeX: number, eyeZ: number, body: CarStyleId | null, evenSeen: boolean): number {
    const { ports, sight } = this.context;
    let best = -1;
    let bestDistance = -1;
    let bestUnseen = false;
    for (let slot = 0; slot < this.size; slot++) {
      const car = ports.cars()[this.first + slot];
      if (this.spotOfSlot[slot]! < 0 || this.residentOfSlot[slot]! >= 0 || car === undefined || car.driverOut !== null || heldByHuman(this.context, this.first + slot) || ports.roped(this.first + slot) || !this.wears(slot, body)) continue;
      const unseen = sight.unseenFor(this.context.sightBase + this.context.movers + slot, this.seconds) >= sight.hideGrace;
      if (!unseen && !evenSeen) continue;
      const distance = hypot2(car.group.position.x - eyeX, car.group.position.z - eyeZ);
      if (best >= 0 && (bestUnseen ? !unseen || distance <= bestDistance : !unseen && distance <= bestDistance)) continue;
      best = slot;
      bestDistance = distance;
      bestUnseen = unseen;
    }
    return best;
  }

  /** The engine id of a car for a player at (x, z) who has none: a pooled one that stands nowhere, else a spare standing one (`farthestSpare`), one that is seen too: a player without a car matters more than one that is gone from the kerb. -1 when every car is somebody's. */
  spareCar(x: number, z: number): number {
    for (let slot = 0; slot < this.size; slot++) if (this.isPooled(slot)) return this.first + slot;
    const spare = this.farthestSpare(x, z, null, true);
    return spare < 0 ? -1 : this.first + spare;
  }

  /** One sim step: the bookkeeping pass when it is due; `parked` lists the residents' cars at kerbs. */
  step(seconds: number, dt: number, parked: ParkedResidentCars | null): void {
    this.seconds = seconds;
    this.sinceBookkeeping += dt;
    if (this.sinceBookkeeping < BOOKKEEPING_SECONDS) return;
    const passDt = this.sinceBookkeeping;
    this.sinceBookkeeping = 0;
    this.passes++;
    this.findEyes();
    for (let slot = 0; slot < this.size; slot++) this.tend(slot, passDt);
    for (let place = 0; place < PLACES_PER_PASS; place++) {
      const spot = this.nearestWanted(parked);
      if (spot < 0) break;
      const limit = this.wantedResident >= 0 ? 0 : this.wantedDistance + KERB_EVICT_MARGIN;
      const body = this.wantedResident < 0 ? null : residentBody(this.wantedResident);
      if (!this.show(spot) && !(this.evictFarthest(limit, body) && this.show(spot))) break;
    }
  }

  private findEyes(): void {
    const { snaps, ports } = this.context;
    this.eyes = 0;
    for (let index = 0; index < snaps.length; index++) {
      const car = snaps[index]!;
      if (!ports.seated(car.id) && !ports.ridden(car.id)) continue;
      this.eyeX[this.eyes] = car.x;
      this.eyeZ[this.eyes] = car.z;
      this.eyes++;
    }
  }

  private distanceToEyes(x: number, z: number): number {
    let nearest = Infinity;
    for (let eye = 0; eye < this.eyes; eye++) nearest = Math.min(nearest, hypot2(this.eyeX[eye]! - x, this.eyeZ[eye]! - z));
    return nearest;
  }

  /** A shown car is put away when no eye sees it and no player is near, or when it has lain there as nobody's, a wreck, dragged off its space or left by a player, for `FORGOTTEN_SECONDS`. */
  private tend(slot: number, passDt: number): void {
    const spot = this.spotOfSlot[slot]!;
    const { ports, sight } = this.context;
    const id = this.first + slot;
    const car = ports.cars()[id];
    if (car === undefined) return;
    if (heldByHuman(this.context, id)) {
      this.vacate(slot);
      return;
    }
    if (spot < 0 && !car.group.visible && car.stored) return;
    const x = car.group.position.x;
    const z = car.group.position.z;
    const sightId = this.context.sightBase + this.context.movers + slot;
    sight.observe(sightId, x, z, SIGHT_RADIUS, this.seconds, ports.hasGuest());
    const isAstray = spot < 0 || isWreck(car) || this.dragged(spot);
    this.strayFor[slot] = isAstray && !ports.roped(id) ? this.strayFor[slot]! + passDt : 0;
    if (this.heldUntil[slot]! > this.seconds || ports.roped(id)) return;
    if (this.strayFor[slot]! < FORGOTTEN_SECONDS && (sight.near(x, z, KERB_KEEP) || sight.unseenFor(sightId, this.seconds) < sight.hideGrace)) return;
    ports.putAway(id);
    this.vacate(slot);
  }

  /** Whether kerb car `id` has been a wreck, or off its space, or nobody's anywhere, since the last pass. */
  isAstray(id: number): boolean {
    const slot = id - this.first;
    return slot >= 0 && slot < this.size && this.strayFor[slot]! > 0;
  }

  /** Kerb car `id`, fetched, is back in the store, whole. */
  bringBack(id: number): void {
    const slot = id - this.first;
    if (slot < 0 || slot >= this.size) return;
    this.context.ports.putAway(id);
    this.vacate(slot);
  }

  /** Whether slot `slot`'s car waits in the store, nobody's. */
  private isPooled(slot: number): boolean {
    return this.spotOfSlot[slot]! < 0 && this.context.ports.cars()[this.first + slot]?.stored === true && !heldByHuman(this.context, this.first + slot);
  }

  /** The slot of the shown car that stands for good, past `limit` m from the players' cars, none of the players near it and unseen for the grace: one that wears `body` (null: any) before the farthest one; -1 when there is none. */
  private farthestUnseen(limit: number, body: CarStyleId | null): number {
    const { ports, sight } = this.context;
    let farthest = -1;
    let farthestDistance = limit;
    let farthestMatches = false;
    for (let slot = 0; slot < this.size; slot++) {
      if (this.spotOfSlot[slot]! < 0 || this.residentOfSlot[slot]! >= 0) continue;
      const car = ports.cars()[this.first + slot];
      if (car === undefined || ports.roped(this.first + slot)) continue;
      const distance = this.distanceToEyes(car.group.position.x, car.group.position.z);
      const isBeside = this.passes > PRIME_PASSES && sight.near(car.group.position.x, car.group.position.z, KERB_BESIDE);
      if (distance <= limit || isBeside || sight.unseenFor(this.context.sightBase + this.context.movers + slot, this.seconds) < sight.hideGrace) continue;
      const matches = body !== null && car.style.id === body;
      if (farthest >= 0 && (farthestMatches ? !matches || distance <= farthestDistance : !matches && distance <= farthestDistance)) continue;
      farthestDistance = distance;
      farthestMatches = matches;
      farthest = slot;
    }
    return farthest;
  }

  /** Puts away the car `farthestUnseen` finds; false when there is none. */
  private evictFarthest(limit: number, body: CarStyleId | null): boolean {
    const slot = this.farthestUnseen(limit, body);
    if (slot < 0) return false;
    this.context.ports.putAway(this.first + slot);
    this.vacate(slot);
    return true;
  }

  private vacate(slot: number): void {
    const spot = this.spotOfSlot[slot]!;
    if (spot >= 0) {
      this.slotOfSpot[spot] = -1;
      if (this.context.standing[spot] === STANDING.kerb) this.context.standing[spot] = STANDING.none;
    }
    this.spotOfSlot[slot] = -1;
    this.residentOfSlot[slot] = -1;
    this.strayFor[slot] = 0;
    this.heldUntil[slot] = 0;
  }

  /** The nearest space in reach of a player that wants a kerb car and shows none, a resident's car's before a car that stands for good; during the first passes any, else only those no eye sees. -1 when none. */
  private nearestWanted(parked: ParkedResidentCars | null): number {
    const prime = this.passes <= PRIME_PASSES;
    this.wantedDistance = KERB_REACH;
    this.wantedSpot = -1;
    this.wantedResident = -1;
    if (parked !== null) for (let index = 0; index < parked.count; index++) this.consider(this.residentCarSpot(parked.resident[index]!), parked.resident[index]!, prime);
    if (this.wantedSpot < 0) for (let index = 0; index < this.staticSpots.length; index++) this.consider(this.staticSpots[index]!, -1, prime);
    return this.wantedSpot;
  }

  /** Space `spot` (for resident `resident`, -1 for none) is the wanted one if it is empty (and, for a car that stands for good, not held by the start formation's mask: `taken` is 1 there), nearer a player than the best so far, and unseen (in the first passes only clear of cars and bodies). */
  private consider(spot: number, resident: number, prime: boolean): void {
    const { spots, standing, taken } = this.context;
    if (spot < 0 || standing[spot] !== STANDING.none || (resident < 0 && taken[spot] === 1)) return;
    const distance = this.distanceToEyes(spots.x[spot]!, spots.z[spot]!);
    if (distance >= this.wantedDistance || (prime ? spotBlocked(this.context, spot) : !spotUnseen(this.context, spot))) return;
    this.wantedDistance = distance;
    this.wantedSpot = spot;
    this.wantedResident = resident;
  }

  private residentCarSpot(resident: number): number {
    return resident >= 0 && resident < RESIDENT_CAPACITY ? this.context.residentSpot[resident]! : -1;
  }

  /** Whether slot `slot`'s car wears `body` (null: any does). */
  private wears(slot: number, body: CarStyleId | null): boolean {
    return body === null || this.context.ports.cars()[this.first + slot]!.style.id === body;
  }

  /** The slot of a car that stands nowhere: the first that wears `body` (null: any), else the first of all; -1 when the pool is all out. */
  private pooledSlot(body: CarStyleId | null): number {
    let first = -1;
    for (let slot = 0; slot < this.size; slot++) {
      if (!this.isPooled(slot)) continue;
      if (this.wears(slot, body)) return slot;
      if (first < 0) first = slot;
    }
    return first;
  }

  /**
   * Stands a pooled car in `spot`; false when the pool is all out. A resident's car is one that wears his body: a spare one, else one standing for good that no eye sees; with neither, a spare one as it is, which gets
   * no clip while a guest is in the room (`OpenWorldTraffic.clipFits`). None is rebuilt: that is a frame of 20 ms and more.
   */
  private show(spot: number): boolean {
    const body = this.wantedResident < 0 ? null : residentBody(this.wantedResident);
    let slot = this.pooledSlot(body);
    if (slot < 0) return false;
    if (!this.wears(slot, body)) {
      const elsewhere = this.farthestUnseen(0, body);
      if (elsewhere >= 0 && this.wears(elsewhere, body)) slot = elsewhere;
    }
    this.standIn(slot, spot);
    return true;
  }

  /** Stands slot `slot`'s car in `spot` as `wantedResident`'s, out of the space it stood in, nudged a little off true so a row of them does not look stamped. */
  private standIn(slot: number, spot: number): void {
    const { ports, spots, standing, sight } = this.context;
    this.vacate(slot);
    const heading = spots.heading[spot]!;
    const side = (hash01(spot, TRAFFIC_SEED) - 0.5) * 2 * KERB_JITTER_SIDE;
    const turn = (hash01(spot, TRAFFIC_SEED + 1) - 0.5) * 2 * KERB_JITTER_YAW;
    ports.place(this.first + slot, spots.x[spot]! + rightX(heading) * side, spots.z[spot]! + rightZ(heading) * side, spots.yaw[spot]! + turn, this.wantedResident < 0 ? null : residentColour(this.wantedResident));
    sight.reset(this.context.sightBase + this.context.movers + slot);
    this.spotOfSlot[slot] = spot;
    this.slotOfSpot[spot] = slot;
    this.residentOfSlot[slot] = this.wantedResident;
    standing[spot] = STANDING.kerb;
  }
}
