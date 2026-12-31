import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { EVENT_KIND, EVENT_TRIPLE, NEWS, NO_PLACE, SPECIES } from "../ai/civilians/civilian-constants.ts";
import { LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { knockedOf } from "../ai/civilians/civilian-events.ts";
import { residentFirstName } from "../ai/civilians/civilian-mood.ts";
import { isDownAt, isRunDown } from "../ai/civilians/civilian-state.ts";
import { nearestPlaceTo } from "../ai/civilians/civilian-map-index.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { animalPoses, animalRow } from "../ai/civilians/dog-spot.ts";
import { playerOwner } from "../ai/civilians/dog-table.ts";
import { canWake } from "../ai/civilians/society-helped.ts";
import { CAR_COP } from "../ai/openworld-crime/crime-constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { BODY_KIND, BODY_POSTURE } from "../net/body-codec.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import type { OpenWorldLaw } from "./engine-openworld-law.ts";
import type { OpenWorldBodies } from "./openworld-bodies.ts";
import type { OpenWorldPlayers } from "./openworld-players.ts";
import type { OpenWorldShared } from "./openworld-shared.ts";
import { idOf, kindOf, personOf } from "./people-index.ts";

/** How somebody lies there: knocked off her feet, hurt with nobody called yet, hurt with the ambulance called, asleep out of doors. */
export const DOWN = { no: 0, fell: 1, hurt: 2, called: 3, asleep: 4 } as const;

/** Somebody down waits for the hand of a player on his feet this near (m). Tuned by feel. */
const HAND_NEAR_M = 2.5;

type DownedWorld = {
  crowd: CivilianCrowd;
  players: OpenWorldPlayers;
  bodies(): OpenWorldBodies | null;
  shared(): OpenWorldShared | null;
  law(): OpenWorldLaw | null;
  /** Until which crowd second a body or dummy lies for each resident and dog somebody ran down. */
  liesUntil(): Float64Array;
  /** Whether a cable holds the ragdoll in pool slot `slot`. */
  roped(slot: number): boolean;
  ownCar(): number;
  /** This machine's own player on foot, into `out`; false while he is not. */
  foot(out: { x: number; z: number; velocityX: number; velocityZ: number }): boolean;
  peerName(car: number): string | null;
  harmedBy(car: number): boolean;
  isClient(): boolean;
  /** This machine's own walker, lying, gets up. */
  raiseOwn(): void;
};

type Spot = { x: number; y: number; z: number };

const _knocked = { x: 0, z: 0 };
const _at: Spot = { x: 0, y: 0, z: 0 };
const _foot = { x: 0, z: 0, velocityX: 0, velocityZ: 0 };

/** Whether the ambulance has been called for `who` since she was last run down, by the crowd's log. */
function isCalled(log: Float64Array, who: number): boolean {
  for (let at = log.length - EVENT_TRIPLE; at >= 0; at -= EVENT_TRIPLE) {
    if (log[at] === EVENT_KIND.ambulance && log[at + 1] === who) return true;
    if (log[at] === EVENT_KIND.knock && knockedOf(log[at + 1]!) === who) return false;
  }
  return false;
}

/** Row `row` of `poses`, if she is drawn laid flat, into `out`. */
function flatAt(poses: Pick<CrowdPoses, "shown" | "lying" | "x" | "z" | "feetY">, row: number, out: Spot): boolean {
  if (poses.shown[row] === 0 || poses.lying[row] !== 1) return false;
  out.x = poses.x[row]!;
  out.y = poses.feetY[row]!;
  out.z = poses.z[row]!;
  return true;
}

/** Whoever lies in the city, numbered as `personOf` has them, and what a player can do for them: every machine sees the same, and the host's word is what happens. */
export class OpenWorldDowned {
  private readonly world: DownedWorld;

  constructor(world: DownedWorld) {
    this.world = world;
  }

  /** One past the last of them. */
  get count(): number {
    return personOf(BODY_KIND.medic, 0, this.capacity);
  }

  private get capacity(): number {
    return this.world.crowd.poses.bodies;
  }

  isAnimal(who: number): boolean {
    const { crowd } = this.world;
    return who < this.capacity && animalPoses(crowd, who).look[animalRow(crowd, who)]! >>> LOOK.speciesShift !== SPECIES.person;
  }

  isCop(who: number): boolean {
    return kindOf(who, this.capacity) === BODY_KIND.cop;
  }

  /** How `who` lies there (`DOWN`), and where into `out`: not while a cable holds her. */
  at(who: number, out: Spot): number {
    const kind = kindOf(who, this.capacity);
    if (kind === BODY_KIND.civilian) return this.civilianAt(who, out);
    if (kind === BODY_KIND.cop) return this.copAt(who, out) ? DOWN.fell : DOWN.no;
    return kind === BODY_KIND.player && this.playerAt(idOf(who, this.capacity), out) ? DOWN.fell : DOWN.no;
  }

  private civilianAt(who: number, out: Spot): number {
    const { crowd } = this.world;
    const { poses, state } = crowd;
    if (who < poses.count && poses.shown[who] === 1 && poses.activity[who] === ACTIVITY.asleep) {
      if (!canWake(state, who, tickAt(crowd.crowdSeconds))) return DOWN.no;
      out.x = poses.x[who]!;
      out.y = poses.surfaceY[who]!;
      out.z = poses.z[who]!;
      return DOWN.asleep;
    }
    const isFlat = flatAt(animalPoses(crowd, who), animalRow(crowd, who), out);
    if (!isFlat && !this.bodyLies(who, out)) return DOWN.no;
    const isHurt = crowd.crowdSeconds < this.world.liesUntil()[who]! || (who < poses.count ? isRunDown(state, who) : isDownAt(state, who, _knocked));
    // Whoever only fell lies in her own body: a dummy of somebody not hurt is one the police have thrown down.
    if (!isHurt) return isFlat || this.world.bodies()?.has(who) === true ? DOWN.fell : DOWN.no;
    return isCalled(crowd.eventLog(), who) ? DOWN.called : DOWN.hurt;
  }

  /** The body or the thrown dummy that lies for `who`. */
  private bodyLies(who: number, out: Spot): boolean {
    const bodies = this.world.bodies();
    if (bodies !== null && bodies.has(who)) return !bodies.standing(who) && !bodies.ropedPerson(who) && bodies.torsoOf(who, out);
    return this.dummyLies(who, out);
  }

  private dummyLies(who: number, out: Spot): boolean {
    const shared = this.world.shared();
    return shared !== null && shared.dummyAt(who, out) && !this.world.roped(shared.dummy(who));
  }

  /** The patrol car's cop has no beat to get up for. */
  private copAt(who: number, out: Spot): boolean {
    const cop = idOf(who, this.capacity);
    const law = this.world.law();
    if (law === null || cop === CAR_COP) return false;
    return flatAt(law.copPoses, cop, out) || (law.copPoses.shown[cop] === 0 && this.dummyLies(who, out));
  }

  private playerAt(car: number, out: Spot): boolean {
    const { armsSeen, armsPlace } = this.world.players;
    if (car === this.world.ownCar() || armsSeen[car] !== 1 || armsPlace[car]!.posture !== BODY_POSTURE.down) return false;
    out.x = armsPlace[car]!.x;
    out.y = armsPlace[car]!.y;
    out.z = armsPlace[car]!.z;
    return true;
  }

  /** What the prompt calls `who`, who is no animal. */
  nameOf(who: number): string {
    const kind = kindOf(who, this.capacity);
    if (kind === BODY_KIND.civilian) return residentFirstName(this.world.crowd.state, who);
    return kind === BODY_KIND.cop ? "the officer" : (this.world.peerName(idOf(who, this.capacity)) ?? "the driver");
  }

  /** Whether a player on his feet is near enough to (x, z) to hold out a hand. */
  isHandNear(x: number, z: number): boolean {
    if (this.world.foot(_foot) && hypot2(_foot.x - x, _foot.z - z) < HAND_NEAR_M) return true;
    const { armsSeen, armsPlace } = this.world.players;
    for (let car = 0; car < MAX_CARS; car++) {
      if (armsSeen[car] !== 1) continue;
      const place = armsPlace[car]!;
      if (place.posture === BODY_POSTURE.stand && hypot2(place.x - x, place.z - z) < HAND_NEAR_M) return true;
    }
    return false;
  }

  /** The player of car `helper` gives `who` a hand, or shakes her awake: this machine's own player gets up by it, everybody else by the host's word. */
  helpUp(who: number, helper: number): void {
    if (who === personOf(BODY_KIND.player, this.world.ownCar(), this.capacity)) {
      this.world.raiseOwn();
      return;
    }
    const how = this.at(who, _at);
    if (this.world.isClient() || (how !== DOWN.fell && how !== DOWN.asleep)) return;
    const kind = kindOf(who, this.capacity);
    if (kind === BODY_KIND.cop) this.world.law()!.helpCop(idOf(who, this.capacity));
    else if (kind === BODY_KIND.civilian) this.helpCivilian(who, helper, how === DOWN.asleep);
  }

  private helpCivilian(who: number, helper: number, isAsleep: boolean): void {
    const { crowd } = this.world;
    this.world.bodies()?.helpUp(who);
    // Whoever put her there gets no thanks for it.
    if (who >= crowd.poses.count || (!isAsleep && this.world.harmedBy(helper))) return;
    crowd.raiseEvent(EVENT_KIND.helped, who);
    if (!isAsleep && !this.isAnimal(who)) crowd.raiseNews(NEWS.helpedSomebody, playerOwner(helper), nearestPlaceTo(crowd.state.index, _at.x, _at.z, NO_PLACE));
  }

  /** A player phones for the ambulance (the vet's is the same one) for `who`, who lies hurt with nobody called. */
  callFor(who: number): void {
    if (!this.world.isClient() && this.at(who, _at) === DOWN.hurt) this.world.crowd.callAmbulance(who, _at.x, _at.z);
  }
}
