import { areBarriersUp, type BlockParty, isStreetShut, type PartyCalendar } from "../ai/civilians/block-party.ts";
import { TICKS_PER_GAME_MINUTE } from "../ai/civilians/civilian-constants.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { partyStreet } from "../world/openworld/party-street.ts";
import type { BrokenThing, RepairPorts } from "./city-works.ts";

type StreetPorts = Pick<RepairPorts, "isTakenAway" | "isHeld" | "canStand" | "mend" | "placeOf" | "passing" | "putAway">;
type Road = { closeLanes(lanes: readonly number[]): void };

const OPEN: readonly number[] = [];
/** How often (ticks) it looks at its things. */
const LOOK_EVERY = 2;
/** A jump of the clock as long as this (ticks) has them where they belong at once. */
const JUMP_TICKS = 40;
/** A barrier goes up out of everybody's sight, but this long (game minutes) before the party in any case. */
const HASTE_BEFORE = 10;

/** The machine that has the city: the block party's street is closed in time, its barriers stand across both ends as long as it lasts, and then it is a street again. */
export class StreetParty {
  readonly calendar: PartyCalendar;
  private readonly ports: StreetPorts;
  private readonly seen: (x: number, z: number) => boolean;
  private readonly barriers: readonly number[];
  private readonly spot: BrokenThing = { isDown: false, x: 0, z: 0, lieX: 0, lieZ: 0 };
  private isShut = false;
  private last = -Infinity;

  constructor(city: Pick<CityState, "parties">, ports: StreetPorts, seen: (x: number, z: number) => boolean) {
    this.calendar = city.parties;
    this.ports = ports;
    this.seen = seen;
    this.barriers = ports.passing();
  }

  /** One look at city tick `tick`; `road`: the traffic, null where there is none. */
  step(tick: number, road: Road | null): void {
    if (tick >= this.last && tick < this.last + LOOK_EVERY) return;
    const isJump = Math.abs(tick - this.last) > JUMP_TICKS;
    this.last = tick;
    const party = this.calendar.ofWeek(tick);
    const isShut = party !== null && isStreetShut(party, tick);
    if (isShut !== this.isShut) {
      this.isShut = isShut;
      road?.closeLanes(isShut ? partyStreet().lanes : OPEN);
    }
    for (let at = 0; at < this.barriers.length; at++) this.tend(this.barriers[at]!, party, tick, isJump);
  }

  /** Barrier `index`: brought, or taken away. One that was knocked over lies there until the party is over. */
  private tend(index: number, party: BlockParty | null, tick: number, isJump: boolean): void {
    const { ports, spot } = this;
    const isAway = ports.isTakenAway(index);
    const isWanted = party !== null && areBarriersUp(party, tick);
    if (isWanted !== isAway || ports.isHeld(index)) return;
    ports.placeOf(index, spot);
    const isHasty = isJump || (isWanted ? tick >= party.from - HASTE_BEFORE * TICKS_PER_GAME_MINUTE : !this.isShut);
    if (!isHasty && (this.seen(spot.x, spot.z) || (spot.isDown && !isAway && this.seen(spot.lieX, spot.lieZ)))) return;
    if (!isWanted) ports.putAway(index);
    else if (ports.canStand(index)) ports.mend(index, !isJump);
  }
}
