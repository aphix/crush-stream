import { once } from "../../kernel/scalar.ts";
import { mulberry32 } from "../../world/placements.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { EVENT_KIND } from "./civilian-constants.ts";
import { CivilianCrowd } from "./civilian-crowd.ts";
import { CivilianRemote } from "./civilian-remote.ts";
import { OUT_HOW } from "./out-of-car.ts";
import { handFedSubject } from "./society-dogs.ts";

/** Crowd seconds in a game day, and between two steps: one decision tick. */
export const DAY_SECONDS = 1440;
export const STEP_SECONDS = 0.5;

/** The chance a step has of each: something the players or the police do to one person, something between two, litter, somebody put out of a car, a dog fed by the player in car 1, somebody who is out hit by a player. */
const CHANCE = { person: 0.05, pair: 0.03, litter: 0.02, out: 0.01, fed: 0.05, hit: 0.1 } as const;
const TO_ONE = [EVENT_KIND.knock, EVENT_KIND.bust, EVENT_KIND.jaywalk, EVENT_KIND.antics, EVENT_KIND.sentHome, EVENT_KIND.ran, EVENT_KIND.gotAway, EVENT_KIND.resisted] as const;
/** How far (m) from the middle of the map the litter and the cars are. */
const AROUND = 50;
/** How far (m) a player stands from whom he hits. */
const ARM = 0.8;

const cityMap = once(() => buildOpenWorldMap(layOutLots()));

function noFailure(err: Error): never {
  throw err;
}

/** A crowd of the open world with its lights and its bus; `city`: a host's to start from (`CivilianCrowd.packed`). */
export function cityOf(people: number, seed: number, city: Uint8Array | null = null): CivilianCrowd {
  return new CivilianCrowd(cityMap(), seed, people, CivilianRemote.open(noFailure), true, city);
}

/** A host's city whose players and police keep it busy, each time the same. */
export class BusyCity {
  readonly host: CivilianCrowd;
  seconds = 0;
  private readonly draw: () => number;

  constructor(people: number, seed: number) {
    this.host = cityOf(people, seed);
    this.draw = mulberry32(seed);
    this.host.step(0, [], true);
  }

  /** `seconds` go by; `each` is called after every step. */
  live(seconds: number, each: () => void = () => {}): void {
    for (const end = this.seconds + seconds; this.seconds < end; ) {
      this.seconds += STEP_SECONDS;
      this.host.step(this.seconds, [], true);
      this.host.takeStrikes();
      this.meddle();
      each();
    }
  }

  /** A player hits `resident`, if she is out: she may turn on him. */
  private hit(resident: number): void {
    const { x, z, shown } = this.host.poses;
    if (shown[resident] === 1) this.host.punched(resident, x[resident]! + ARM, z[resident]!, this.seconds);
  }

  private meddle(): void {
    const { host, draw } = this;
    const somebody = (): number => Math.floor(draw() * host.state.capacity);
    const spot = (): number => (draw() * 2 - 1) * AROUND;
    if (draw() < CHANCE.person) host.raiseEvent(TO_ONE[Math.floor(draw() * TO_ONE.length)]!, somebody());
    if (draw() < CHANCE.pair) host.raisePair(draw() < 0.5 ? EVENT_KIND.push : EVENT_KIND.fight, somebody(), somebody());
    if (draw() < CHANCE.litter) host.raiseLitter(EVENT_KIND.litterDown, 0, spot(), spot());
    if (draw() < CHANCE.out) host.putOut(somebody(), draw() < 0.5 ? OUT_HOW.pulled : OUT_HOW.fled, { x: spot(), y: 0, z: spot() }, { x: 1, z: 0 });
    if (draw() < CHANCE.fed) host.raiseEvent(EVENT_KIND.handFed, handFedSubject(Math.floor(draw() * host.state.dogs.capacity), 1));
    if (draw() < CHANCE.hit) this.hit(somebody());
  }
}
