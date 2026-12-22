import type * as THREE from "three";
import { LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { StandSpot, standSpotAt } from "../ai/civilians/society-seats.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { smoothstep } from "../present/walker-math.ts";
import { CLERK_SPOTS, type OpenWorldMap } from "../world/openworld/walk-graph.ts";
import type { PeopleHere } from "./engine-onfoot-talk.ts";

/** What a counter has for him: a coffee, a shut shop, or nobody behind it. */
type Service = "open" | "shut" | "unattended";

/** The counter is offered this far (m) from its customers' line, to somebody within 75° of facing it (cosine), and this far (m) either way along it. Tuned by feel. */
export const COUNTER_REACH = 1.2;
const COUNTER_ARC = 0.26;
const COUNTER_ALONG = 1.2;
/** A counter whose top is this far (m) from his chest's height is on another floor. */
const SAME_FLOOR = 1.2;
/** Somebody this near (m) a clerk's spot is serving: the crowd steps people that far apart. */
const AT_WORK = 0.5;
/** A cup is this many sips; one takes these seconds up, at the mouth and down again. Tuned by feel. */
const SIPS = 5;
const SIP_UP = 0.3;
const SIP_HELD = 0.5;
const SIP_DOWN = 0.4;
const SIP_S = SIP_UP + SIP_HELD + SIP_DOWN;
/** The hand closes round a new cup over this long (s). */
const GRIP_S = 0.35;
/** At the mouth the cup is tipped this far (rad). Tuned by eye. */
const SIP_TILT = 0.7;

const _spot = new StandSpot();

/** The cup in his hand, and the coffee counters he can buy it at. A clerk and an opening hour are the city's own: they are read, never written. */
export class OnFootCoffee {
  held = false;
  /** The counter last found (`look`): its place, what it has for him, who serves (-1: nobody), and the spot he stands at, facing it. */
  shop = -1;
  service: Service = "shut";
  clerk = -1;
  x = 0;
  z = 0;
  yaw = 0;
  top = 0;
  private sips = 0;
  private sipFor = SIP_S;
  private heldFor = 0;
  private shopsOf: OpenWorldMap | null = null;
  private readonly shops: number[] = [];

  frame(dt: number): void {
    this.sipFor = Math.min(SIP_S, this.sipFor + dt);
    this.heldFor += dt;
  }

  /** A full cup is in his hand. */
  take(): void {
    this.held = true;
    this.sips = SIPS;
    this.sipFor = SIP_S;
    this.heldFor = 0;
  }

  drop(): void {
    this.held = false;
  }

  /** He drinks, one sip at a time; false: the cup is empty. */
  sip(): boolean {
    if (this.sipFor < SIP_S) return true;
    if (this.sips === 0) return false;
    this.sips--;
    this.sipFor = 0;
    return true;
  }

  /** How he holds it, for his arm: 0 no cup, to 1 as his hand closes on it, to 2 at his mouth. */
  grip(): number {
    return this.held ? Math.min(1, this.heldFor / GRIP_S) + this.raised() : 0;
  }

  /** How far (rad) the cup is tipped to his mouth. */
  tilt(): number {
    return SIP_TILT * this.raised() ** 2;
  }

  private raised(): number {
    const down = SIP_S - this.sipFor;
    return smoothstep(Math.max(0, Math.min(1, this.sipFor / SIP_UP, down / SIP_DOWN)));
  }

  /** The counter in reach of `torso` as he faces `facing`, into the fields: how far (m) he is from its customers' line; Infinity: none. */
  look(people: PeopleHere, torso: THREE.Vector3, facing: number): number {
    const crowd = people.city;
    if (crowd === null) return Infinity;
    const { map } = crowd.state;
    if (this.shopsOf !== map) this.findShops(map);
    for (let at = 0; at < this.shops.length; at++) {
      const shop = this.shops[at]!;
      const counter = map.places[shop]!.counter!;
      const sin = detSin(counter[2]!);
      const cos = detCos(counter[2]!);
      const dx = torso.x - counter[0]!;
      const dz = torso.z - counter[1]!;
      const along = dx * cos - dz * sin;
      const kept = Math.max(-COUNTER_ALONG, Math.min(COUNTER_ALONG, along));
      const gap = hypot2(along - kept, dx * sin + dz * cos);
      if (gap > 2 * COUNTER_REACH || Math.abs(counter[3]! - torso.y) > SAME_FLOOR || detCos(facing - counter[2]!) < COUNTER_ARC) continue;
      this.shop = shop;
      this.x = counter[0]! + kept * cos;
      this.z = counter[1]! - kept * sin;
      this.yaw = counter[2]!;
      this.top = counter[3]!;
      this.clerk = this.clerkOf(crowd, shop);
      this.service = people.isClosed(shop) ? "shut" : this.clerk < 0 ? "unattended" : "open";
      return gap;
    }
    return Infinity;
  }

  private findShops(map: OpenWorldMap): void {
    this.shopsOf = map;
    this.shops.length = 0;
    for (const [at, place] of map.places.entries()) if (place.interior === "coffee" && place.counter !== undefined && place.standSpots !== undefined) this.shops.push(at);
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
