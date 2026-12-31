import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import type { OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import { ADULT_AGE } from "../civilians/civilian-ages.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, EVENT_LEAD_TICKS, FLAG, NEVER_TICK, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_DAY, WITNESS_RADIUS } from "../civilians/civilian-constants.ts";
import { playerOwner } from "../civilians/dog-table.ts";
import { RUMOR, RUMOR_SLOTS } from "../civilians/rumor-table.ts";
import { placeNow } from "../civilians/civilian-leg.ts";
import { ageOf, isHomeless, isRunDown, type CityState } from "../civilians/civilian-state.ts";
import type { CrowdPoses } from "../civilians/crowd-poses.ts";
import { crimePlaceOf, isWanted } from "../civilians/society-crime.ts";
import type { Nerve, Spot, Walk } from "./offence-source.ts";
import { drunkOf, fitnessOf, strengthOf, stressOf, weightOf } from "../civilians/civilian-body.ts";
import { dayOf, hourOfDay, tickAt } from "../civilians/civilian-clock.ts";
import { EVENT_CODE } from "../civilians/civilian-names.ts";
import { hasLogged } from "../civilians/society-custody.ts";
import { snapLimitOf } from "../civilians/society-work.ts";
import { isOpenAt } from "../civilians/society-table.ts";
import { TRAIT, traitOf } from "../civilians/civilian-traits.ts";
import { wantsCell } from "../civilians/society-hunger.ts";
import { type Edge, WILL, willOf } from "./suspect-will.ts";

/** Within this of the stress she would walk out of a job at, somebody is at the end of her rope. */
const NEAR_SNAPPING = 0.1;
/** So is whoever lost the job in the last day: by herself, or let go. */
const LOST_WORK = [EVENT_CODE.walkedOut, EVENT_CODE.fired, EVENT_CODE.sackedAway] as const;

/** The crowd's owner: its society rows and its drawn poses. */
type CrowdView = { readonly state: CityState; readonly poses: CrowdPoses };

/** The law's reading of the society: crimes and fights are the brain's rows (`society-crime.ts`), a resident stands where the crowd draws them, else at their fight or crime place. */
export class StateOffenceSource {
  private readonly crowd: CrowdView;
  private readonly map: OpenWorldMap;
  private readonly scratch: Spot = { x: 0, z: 0 };

  constructor(crowd: CrowdView, map: OpenWorldMap) {
    this.crowd = crowd;
    this.map = map;
  }

  get residentCount(): number {
    return this.crowd.state.capacity;
  }

  readonly askedOfCount = RUMOR_SLOTS;

  askedOf(at: number): number {
    return Math.max(-1, this.crowd.state.rumors.get(at, RUMOR.suspect));
  }

  askedPlayer(actor: number): boolean {
    const { rumors } = this.crowd.state;
    for (let slot = 0; slot < RUMOR_SLOTS; slot++) if (rumors.get(slot, RUMOR.suspect) === playerOwner(actor)) return true;
    return false;
  }

  wanted(resident: number, tick: number): boolean {
    return isWanted(this.crowd.state, resident, tick);
  }

  spellOf(resident: number): number {
    return this.int(resident, RESIDENT_INT.wantedUntilTick);
  }

  fightTick(resident: number): number {
    return this.int(resident, RESIDENT_INT.fightTick);
  }

  fightPartner(resident: number): number {
    return this.int(resident, RESIDENT_INT.fightPartner);
  }

  standing(resident: number, seconds: number, out: Spot): boolean {
    const { poses } = this.crowd;
    if (poses.shown[resident] === 1) {
      out.x = poses.x[resident]!;
      out.z = poses.z[resident]!;
      return true;
    }
    if (this.fightTick(resident) !== NEVER_TICK) {
      out.x = this.int(resident, RESIDENT_INT.fightX) / CENTIMETRES_PER_METRE;
      out.z = this.int(resident, RESIDENT_INT.fightZ) / CENTIMETRES_PER_METRE;
      return true;
    }
    const crimePlace = crimePlaceOf(this.crowd.state, resident);
    return (crimePlace !== NO_PLACE && this.atDoor(crimePlace, out)) || this.atDoor(placeNow(this.crowd.state, resident, seconds * DECISION_HZ), out);
  }

  onStreet(resident: number, out: Walk): boolean {
    const { poses } = this.crowd;
    if (poses.shown[resident] !== 1) return false;
    out.x = poses.x[resident]!;
    out.z = poses.z[resident]!;
    out.dirX = detSin(poses.yaw[resident]!);
    out.dirZ = detCos(poses.yaw[resident]!);
    return true;
  }

  knocked(resident: number): boolean {
    return isRunDown(this.crowd.state, resident);
  }

  reportDoneTick(resident: number): number {
    const since = this.offenceTick(resident);
    if (since === NEVER_TICK || !this.offenceSpot(resident, this.scratch)) return NEVER_TICK;
    return this.callDoneTick(this.scratch.x, this.scratch.z, since);
  }

  callDoneTick(x: number, z: number, since: number): number {
    const { placeX, placeZ } = this.crowd.state.index;
    let done = NEVER_TICK;
    for (let caller = 0; caller < this.residentCount; caller++) {
      if (this.int(caller, RESIDENT_INT.legPurpose) !== PURPOSE.report || this.int(caller, RESIDENT_INT.departTick) < since) continue;
      const at = this.int(caller, RESIDENT_INT.place);
      if (hypot2(placeX[at]! - x, placeZ[at]! - z) > WITNESS_RADIUS) continue;
      done = Math.min(done, this.int(caller, RESIDENT_INT.nextDecisionTick));
    }
    return done;
  }

  nerveOf(resident: number, seconds: number, out: Nerve): void {
    const { state } = this.crowd;
    out.thrill = traitOf(state, resident, TRAIT.thrill);
    out.neuroticism = traitOf(state, resident, TRAIT.neuroticism);
    out.aggression = traitOf(state, resident, TRAIT.aggression);
    out.discipline = traitOf(state, resident, TRAIT.discipline);
    out.sociability = traitOf(state, resident, TRAIT.sociability);
    out.strength = strengthOf(state, resident);
    out.fitness = fitnessOf(state, resident);
    out.weight = weightOf(state, resident);
    out.drunk = drunkOf(state, resident, tickAt(seconds));
  }

  edgeOf(resident: number, seconds: number, out: Edge): void {
    const { state } = this.crowd;
    const tick = tickAt(seconds);
    const heldBefore = this.int(resident, RESIDENT_INT.holds) > 0;
    out.age = ageOf(state, resident, dayOf(tick, state.startHour));
    out.record = heldBefore || (this.int(resident, RESIDENT_INT.flags) & FLAG.criminal) !== 0;
    out.atEnd = heldBefore || isHomeless(state, resident) || stressOf(state, resident, tick) >= snapLimitOf(state, resident) - NEAR_SNAPPING;
    for (let at = 0; at < LOST_WORK.length; at++) out.atEnd ||= hasLogged(state, resident, LOST_WORK[at]!, tick - TICKS_PER_GAME_DAY);
  }

  willOf(resident: number, kind: number, nerve: Nerve, cops: number, unit: number): number {
    return wantsCell(this.crowd.state, resident, unit) ? WILL.givesUp : willOf(kind, nerve, cops, unit);
  }

  homeNode(resident: number): number {
    const home = this.int(resident, RESIDENT_INT.home);
    return home === NO_PLACE ? -1 : (this.map.places[home]?.doorNode ?? -1);
  }

  isOpen(place: number, seconds: number): boolean {
    const { state } = this.crowd;
    const tick = tickAt(seconds);
    return isOpenAt(state, place, tick, hourOfDay(tick, state.startHour));
  }

  /** The tick the resident's crime or fight happened, `NEVER_TICK` for neither. */
  private offenceTick(resident: number): number {
    return Math.min(this.int(resident, RESIDENT_INT.crimeTick), this.int(resident, RESIDENT_INT.fightTick));
  }

  /** Where the resident's crime or fight was: the crime place's door, or the fight's spot. */
  private offenceSpot(resident: number, out: Spot): boolean {
    if (this.int(resident, RESIDENT_INT.fightTick) !== NEVER_TICK) {
      out.x = this.int(resident, RESIDENT_INT.fightX) / CENTIMETRES_PER_METRE;
      out.z = this.int(resident, RESIDENT_INT.fightZ) / CENTIMETRES_PER_METRE;
      return true;
    }
    return this.atDoor(crimePlaceOf(this.crowd.state, resident), out);
  }

  legDepartSeconds(resident: number): number {
    return this.int(resident, RESIDENT_INT.departTick) / DECISION_HZ;
  }

  mayBeStopped(resident: number): boolean {
    return this.crowd.poses.age[resident]! >= ADULT_AGE && this.int(resident, RESIDENT_INT.species) === SPECIES.person && (this.int(resident, RESIDENT_INT.flags) & FLAG.cast) === 0;
  }

  walksOn(resident: number, seconds: number): boolean {
    const known = tickAt(seconds) + EVENT_LEAD_TICKS + 1;
    return this.int(resident, RESIDENT_INT.arriveTick) > known && this.int(resident, RESIDENT_INT.driveLeaveTick) === NEVER_TICK && this.int(resident, RESIDENT_INT.charge) === NO_PLACE;
  }

  held(resident: number): boolean {
    return (this.int(resident, RESIDENT_INT.flags) & FLAG.custody) !== 0;
  }

  private int(resident: number, field: number): number {
    return this.crowd.state.ints[resident * RESIDENT_INT_STRIDE + field]!;
  }

  private atDoor(place: number, out: Spot): boolean {
    if (place === NO_PLACE || place >= this.map.places.length) return false;
    const entry = this.map.places[place]!;
    if (entry.doorNode < 0) return false;
    out.x = entry.doorX;
    out.z = entry.doorZ;
    return true;
  }
}
