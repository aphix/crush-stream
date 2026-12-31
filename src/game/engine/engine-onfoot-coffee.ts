import type * as THREE from "three";
import { LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { areBarriersUp } from "../ai/civilians/block-party.ts";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { StandSpot, standSpotAt } from "../ai/civilians/society-seats.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { HELD } from "../world/openworld/held-items.ts";
import { CLERK_SPOTS, COUNTER_STRIDE, type InteriorKind, type OpenWorldMap } from "../world/openworld/walk-graph.ts";
import type { PeopleHere } from "./engine-onfoot-talk.ts";

/** How a counter serves him: over it by a clerk, not at all in a shut shop, or he takes it himself with nobody behind it. */
export type Service = "open" | "shut" | "unattended";

/** What each kind of shop has for him along its counter: the first in the middle, the next ones every `COUNTER_STEP` m to the one side and, from the last back, to the other. */
const MENUS: Partial<Record<InteriorKind, readonly number[]>> = {
  coffee: [HELD.cup, HELD.bagel, HELD.sandwich],
  bar: [HELD.glass, HELD.burger, HELD.tumbler, HELD.fries, HELD.bottle, HELD.shot, HELD.cocktail],
  store: [HELD.sandwich, HELD.soda, HELD.slice, HELD.hotDog, HELD.groceries, HELD.fries, HELD.can],
  market: [HELD.groceries, HELD.soda, HELD.sandwich, HELD.can],
  pizza: [HELD.slice, HELD.soda, HELD.fries, HELD.can],
  club: [HELD.bottle, HELD.cocktail, HELD.glass, HELD.shot, HELD.tumbler],
  parlor: [HELD.tumbler, HELD.cocktail, HELD.bottle],
  cards: [HELD.tumbler, HELD.bottle, HELD.shot],
};
const COUNTER_STEP = 0.4;
/** What stands on the block party's tables. */
const PARTY_MENU: readonly number[] = [HELD.hotDog, HELD.burger, HELD.can, HELD.soda, HELD.bottle];
/** Everything there is to buy, once each. */
export const SOLD: readonly number[] = [...new Set([...Object.values(MENUS).flat(), HELD.cone, ...PARTY_MENU])];
/** `OnFootCoffee.shop` for a counter in the street, which is no place of the map's, and for the block party's tables. */
const STREET = -2;
const TABLES = -3;

/** The counter is offered this far (m) from its customers' line, to somebody within 75° of facing it (cosine), and this far (m) either way along it. Tuned by feel. */
export const COUNTER_REACH = 1.2;
const COUNTER_ARC = 0.26;
const COUNTER_ALONG = 1.2;
/** On a stool at it he sits on its customers' line, within this far (m) of it, facing it, up to this far (m) along it: every stool of the city and no other seat (`engine-onfoot-counters.test.ts`). */
const STOOL_OFF_LINE = 0.3;
const STOOL_ALONG = 8;
/** A counter's or a seat's top this far (m) from his chest's height is on another floor. */
export const SAME_FLOOR = 1.2;
/** Somebody this near (m) a clerk's spot is serving: the crowd steps people that far apart. */
const AT_WORK = 0.5;

const _spot = new StandSpot();

/** The counters he can buy something to eat or drink at. A clerk and an opening hour are the city's own: they are read, never written. */
export class OnFootCoffee {
  /** The counter last found (`look`): its place, what it has where he stands (`HELD`), how it serves him, who does (-1: nobody), and the spot he stands at, facing it. */
  shop = -1;
  thing: number = HELD.cup;
  service: Service = "shut";
  clerk = -1;
  x = 0;
  z = 0;
  yaw = 0;
  top = 0;
  /** How far (m) along the counter from its middle he stands. */
  private along = 0;
  private shopsOf: OpenWorldMap | null = null;
  private readonly shops: number[] = [];
  /** The spots along the block party's tables (`Place.handouts`). */
  private tables: Float32Array | null = null;

  /**
   * The counter in reach of `torso` as he faces `facing`, into the fields: how far (m) he is from its customers' line; Infinity: none. `round`: -1 on his feet, else he sits, and it is how often he has been
   * served there: he cannot step along the counter for something else, so it has the next thing for him each time.
   */
  look(people: PeopleHere, torso: THREE.Vector3, facing: number, round = -1): number {
    const crowd = people.city;
    if (crowd === null) return Infinity;
    const { map } = crowd.state;
    if (this.shopsOf !== map) this.findShops(map);
    // The hatch in the street is served to people on their feet.
    const street = round < 0 ? people.streetCounter() : null;
    if (street !== null) {
      const gap = this.standAt(street.x, street.z, street.yaw, street.top, street.half, torso, facing, false);
      if (gap < Infinity) {
        this.shop = STREET;
        this.thing = HELD.cone;
        this.clerk = street.clerk;
        this.service = "open";
        return gap;
      }
    }
    if (round < 0 && this.partyOf(crowd)) {
      const rows = this.tables!;
      const last = rows.length - COUNTER_STRIDE;
      const gap = this.standAt(rows[0]!, (rows[1]! + rows[last + 1]!) / 2, rows[2]!, rows[3]!, Math.abs(rows[last + 1]! - rows[1]!) / 2, torso, facing, false);
      if (gap < Infinity) {
        this.shop = TABLES;
        this.thing = PARTY_MENU.at(Math.round(this.along / COUNTER_STEP) % PARTY_MENU.length)!;
        this.clerk = -1;
        this.service = "unattended";
        return gap;
      }
    }
    for (let at = 0; at < this.shops.length; at++) {
      const shop = this.shops[at]!;
      const counter = map.places[shop]!.counter!;
      const gap = this.standAt(counter[0]!, counter[1]!, counter[2]!, counter[3]!, COUNTER_ALONG, torso, facing, round >= 0);
      if (gap === Infinity) continue;
      const menu = MENUS[map.places[shop]!.interior!]!;
      this.shop = shop;
      this.thing = menu.at((Math.round(this.along / COUNTER_STEP) + Math.max(0, round)) % menu.length)!;
      this.clerk = this.clerkOf(crowd, shop);
      this.service = people.isClosed(shop) ? "shut" : this.clerk < 0 ? "unattended" : "open";
      return gap;
    }
    return Infinity;
  }

  /** He is at the counter whose customers' line has its middle at (x, z), runs `half` m either way and is faced at `yaw`, its top at `top`: the spot he stands at into the fields, and how far (m) he is from it; Infinity, and nothing written, out of reach. `isSeated`: on a stool of its line, which runs on past `half`. */
  private standAt(x: number, z: number, yaw: number, top: number, half: number, torso: THREE.Vector3, facing: number, isSeated: boolean): number {
    const sin = detSin(yaw);
    const cos = detCos(yaw);
    const dx = torso.x - x;
    const dz = torso.z - z;
    const along = dx * cos - dz * sin;
    // On his stool he has the bar before him, however far along it that is.
    const kept = isSeated ? along : Math.max(-half, Math.min(half, along));
    const back = dx * sin + dz * cos;
    const gap = isSeated ? Math.abs(back) : hypot2(along - kept, back);
    if ((isSeated ? gap > STOOL_OFF_LINE || Math.abs(along) > STOOL_ALONG : gap > 2 * COUNTER_REACH) || Math.abs(top - torso.y) > SAME_FLOOR || detCos(facing - yaw) < COUNTER_ARC) return Infinity;
    this.along = kept;
    this.x = x + kept * cos;
    this.z = z - kept * sin;
    this.yaw = yaw;
    this.top = top;
    return gap;
  }

  /** Whether the block party's tables stand in the street now. */
  private partyOf({ state, crowdSeconds }: CivilianCrowd): boolean {
    const tick = tickAt(crowdSeconds);
    const party = this.tables === null ? null : state.parties.ofWeek(tick);
    return party !== null && areBarriersUp(party, tick);
  }

  private findShops(map: OpenWorldMap): void {
    this.shopsOf = map;
    this.shops.length = 0;
    this.tables = map.places.find((place) => place.handouts !== undefined)?.handouts ?? null;
    for (const [at, place] of map.places.entries()) if (place.interior !== undefined && MENUS[place.interior] !== undefined && place.counter !== undefined && place.standSpots !== undefined) this.shops.push(at);
  }

  /** Who stands at one of `shop`'s clerks' spots, -1 for nobody. */
  private clerkOf(crowd: CivilianCrowd, shop: number): number {
    const { poses, state } = crowd;
    for (let stand = 0; stand < CLERK_SPOTS; stand++) {
      standSpotAt(state, shop, stand, true, _spot);
      for (let civilian = 0; civilian < poses.count; civilian++) {
        if (poses.shown[civilian] === 0 || poses.look[civilian]! >>> LOOK.speciesShift !== SPECIES.person) continue;
        if (hypot2(poses.x[civilian]! - _spot.x, poses.z[civilian]! - _spot.z) < AT_WORK) return civilian;
      }
    }
    return -1;
  }
}
