import { cityDifference } from "../ai/civilians/city-compare.test-util.ts";
import { POPULATION_TIER } from "../ai/civilians/civilian-crowd-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { CitiesUnderWay } from "../net/cities-under-way.test-util.ts";
import { FRAME_MS, Hub } from "../net/net-hub.test-util.ts";
import { NetPlay } from "../net/net-play.ts";
import { worldGame } from "../net/net-world-game.test-util.ts";
import { fixtureLots } from "../world/openworld/openworld-lots.test-util.ts";
import { openWorldCourse } from "../world/openworld/openworld-course.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { frame, makeWorld } from "../world/race-world.test-util.ts";
import { OpenWorldDirector } from "./engine-openworld.ts";
import { idleOpenWorldPorts } from "./openworld-cull-ports.test-util.ts";

const lots = fixtureLots(8);
const map = buildOpenWorldMap(lots);
/** The course a room of the open world is on; a test file puts it on the menu's list for its rows. */
export const course = openWorldCourse(lots);

const SIM_STEP = 1 / FRAME_HZ;
/** Crowd seconds a city of one's own has been lived in when it opens: a game day. */
const LIVED_SECONDS = 1440;
/** Net frames in which a guest's tick is once the host's, and what the host has told has got to him. */
const LEVEL_FRAMES = 90;

/** One player's machine: his net and his open world, which goes by itself while he is no guest. */
export class Machine {
  readonly net: NetPlay;
  readonly director: OpenWorldDirector;
  private readonly world = makeWorld();
  private readonly clock = { acc: 0 };

  constructor(room: LateRoom, name: string, seed: number, tier: number) {
    const now = (): number => room.now;
    this.net = new NetPlay(worldGame(this.world, name, () => this.director.link()).game, { connect: room.hub.connect, now });
    room.cities.watch(this.net);
    this.director = new OpenWorldDirector({
      ...idleOpenWorldPorts(),
      isClient: () => this.net.client,
      inRoom: () => this.net.role !== "off",
      seed: () => seed,
      tier: () => tier,
      now: () => now() / 1000,
      livedSeconds: LIVED_SECONDS,
    });
    this.director.startOpenWorld(map);
  }

  /** The city he is in; throws when he is in none. */
  get city(): CivilianCrowd {
    const { city } = this.director;
    if (city === null) throw new Error("no city");
    return city;
  }

  host(code: string): void {
    this.net.hostRoom({ kind: "openworld", code, tx: "bc", minPlayers: 1, course: "", playlist: [], autoNext: true });
  }

  /** A net frame of his own sim and city. */
  live(): void {
    for (let sim = 0; sim < 2; sim++) {
      frame(this.world, this.clock);
      this.director.step(SIM_STEP);
      this.director.frame(SIM_STEP);
    }
  }
}

/** Machines in one room of the open world, whenever each of them joins it. */
export class LateRoom {
  readonly hub = new Hub();
  readonly cities = new CitiesUnderWay(this.hub);
  now = 1000;
  machines: Machine[] = [];

  add(name: string, seed: number, tier: number = POPULATION_TIER.phone): Machine {
    const machine = new Machine(this, name, seed, tier);
    this.machines.push(machine);
    return machine;
  }

  /** `count` net frames of 1/30 s; `each` is called after every one. */
  step(count: number, each: () => void = () => {}): void {
    for (let n = 0; n < count; n++) {
      this.now += FRAME_MS;
      for (const machine of this.machines) if (!machine.net.client) machine.live();
      for (const { net } of this.machines) net.frame(FRAME_MS / 1000);
      this.hub.flush();
      for (const { net, director } of this.machines) if (net.client) director.frame(FRAME_MS / 1000);
      each();
    }
  }

  /** Lets the cities being packed or unpacked get through, without a frame going by; whether it came to `isThere`. */
  async comesThrough(isThere: () => boolean): Promise<boolean> {
    await this.cities.settle();
    return isThere();
  }

  /** What `guest`'s city differs in from `host`'s once both are at one tick and all that was told is heard; null for nothing. */
  difference(host: Machine, guest: Machine): string | null {
    let found: string | null = "never at one tick";
    for (let n = 0; n < LEVEL_FRAMES && found !== null; n++) {
      this.step(1);
      if (host.city.state.nextTick === guest.city.state.nextTick) found = cityDifference(host.city.state, guest.city.state);
    }
    return found;
  }

  close(): void {
    for (const { net } of this.machines) net.leave();
  }
}
