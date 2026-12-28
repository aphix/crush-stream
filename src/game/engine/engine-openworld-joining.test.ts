import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EVENT_KIND, EVENT_TRIPLE } from "../ai/civilians/civilian-constants.ts";
import { EVENT_LOG_CAPACITY, POPULATION_TIER } from "../ai/civilians/civilian-crowd-constants.ts";
import { setGround } from "../world/ground.ts";
import { OFF_MENU } from "../world/tracks/index.ts";
import { course, LateRoom, type Machine } from "./late-room.test-util.ts";

const HOST_SEED = 0x1234;
/** Net frames (1/30 s) in which a guest who joins is seated, hears of the city and asks for it. */
const JOIN_FRAMES = 60;
/** Net frames a guest waits for the host's city: 4 s. */
const WAIT_FRAMES = 120;
/** A second a host's clock may claim, a real day away: far enough to tell a part of the way from all of it, near enough to live to if it comes to that. And the age of an old city: six game days. */
const FAR_SECONDS = 86_400;
const OLD_SECONDS = 6 * 1440;
/** People the players run down in the host's city before anybody joins. */
const RUN_DOWN = [3, 9, 14, 22] as const;

beforeAll(() => void (OFF_MENU as unknown[]).push(course));
afterAll(() => void (OFF_MENU as unknown[]).splice((OFF_MENU as unknown[]).indexOf(course), 1));

/** Whether `guest` has asked the host for his city, and whether it is there and not taken yet. */
const hasAsked = ({ director }: Machine): boolean => !director["hasHeard"] ? false : director["awaited"]["key"] === director["heardKey"];
const hasGot = ({ director }: Machine): boolean => director["awaited"]["city"] !== null;

describe("given a room whose host's city is a game day old, some of its people run down since", () => {
  let room: LateRoom;
  let host: Machine;

  beforeEach(() => {
    room = new LateRoom();
    host = room.add("Ann", HOST_SEED);
    host.host("R");
    room.step(30);
    for (const resident of RUN_DOWN) host.city.raiseEvent(EVENT_KIND.knock, resident);
    room.step(300);
  });

  afterEach(() => {
    room.close();
    setGround(null);
    vi.restoreAllMocks();
  });

  /** The host's log is full of later things: what was done to the people is no longer in it. */
  function fillTheLog(): void {
    for (let at = 0; at < EVENT_LOG_CAPACITY; at++) host.city.raiseEvent(EVENT_KIND.danger, at % 7);
    expect(host.city.eventLog().length, "control: the log is full").toBe(EVENT_LOG_CAPACITY * EVENT_TRIPLE);
    expect(host.city.eventLog()[0], "control: its oldest entry").toBe(EVENT_KIND.danger);
  }

  // mutation: sed -i '/^      this.cityWire.answer(crowd, t, this.now());/d' src/game/net/net-play.ts
  // mutation: sed -i 's/^    if (client \&\& !isUp \&\& this.awaited.isWaiting(wallDt)) {/    if (client \&\& !isUp \&\& this.awaited.isWaiting(1e9)) {/' src/game/engine/engine-openworld.ts
  it("when his log is full and two players come over from cities of their own at once, then he packs his once, neither is in another one for a frame after he has heard of it, and both have the host's, then and 10 s later", async () => {
    fillTheLog();
    const packed = vi.spyOn(host.director, "packedCity");
    const guests = [room.add("Zed", 5), room.add("Bo", 6)];
    room.step(30);
    for (const guest of guests) {
      expect(guest.city.poses.count, "control: he is in a city of his own").toBeGreaterThan(0);
      guest.net.join("R", "bc");
    }
    let elsewhere = 0;
    room.step(JOIN_FRAMES, () => {
      for (const guest of guests) if (hasAsked(guest) && guest.director.city !== null) elsewhere++;
    });
    expect(guests.every(hasAsked), "both have asked").toBe(true);
    expect(elsewhere, "frames in another city after he heard of the host's").toBe(0);
    expect(await room.comesThrough(() => guests.every(hasGot)), "the city is there").toBe(true);
    expect(packed, "cities packed").toHaveBeenCalledTimes(1);
    for (const guest of guests) expect(room.difference(host, guest), "his city and the host's").toBe(null);
    room.step(300);
    for (const guest of guests) expect(room.difference(host, guest), "10 s later").toBe(null);
  });

  // mutation: sed -i 's/^const CITY_WAIT_SECONDS = 4;/const CITY_WAIT_SECONDS = 1e9;/' src/game/engine/engine-openworld-joining.ts
  it("when the city never comes, then the guest sees nobody for 4 s and works it out from the log after that", () => {
    vi.spyOn(host.director, "packedCity").mockReturnValue(null);
    const guest = room.add("Zed", 5);
    guest.net.join("R", "bc");
    let empty = 0;
    room.step(JOIN_FRAMES + WAIT_FRAMES, () => {
      if (hasAsked(guest) && guest.director.city === null) empty++;
    });
    expect(Math.abs(empty - WAIT_FRAMES), `frames with nobody (${empty}) against 4 s`).toBeLessThanOrEqual(2);
    expect(room.difference(host, guest), "his city and the host's").toBe(null);
  });

  // mutation: sed -i 's/^      if (!crowd.catchUp(seconds)) return;/      crowd.catchUp(seconds);/' src/game/engine/engine-openworld.ts
  it("when no city comes and the host's clock names a second a day away, then no frame of the guest's takes more than 120 ticks of it, and he sees nobody on the way", () => {
    vi.spyOn(host.director, "packedCity").mockReturnValue(null);
    vi.spyOn(host.director, "crowdTime").mockReturnValue(FAR_SECONDS);
    const guest = room.add("Zed", 5);
    guest.net.join("R", "bc");
    let taken = 0;
    let most = 0;
    let shown = 0;
    room.step(JOIN_FRAMES + WAIT_FRAMES + 30, () => {
      const { city } = guest.director;
      if (city === null) return;
      most = Math.max(most, city.state.nextTick - taken);
      taken = city.state.nextTick;
      shown += city.poses.shown.filter((is) => is === 1).length;
    });
    expect(taken, "control: he is on his way (ticks)").toBeGreaterThan(1000);
    expect(most, "the most ticks in a frame").toBeLessThanOrEqual(120);
    expect(shown, "people seen on the way").toBe(0);
  });

  // mutation: sed -i 's/^const REBUILD_SECONDS = .*/const REBUILD_SECONDS = 1e9;/' src/game/engine/engine-openworld.ts
  it("when the host leaves and the heir's device is another size, then he goes on in a young city at his own size and in an old one at the host's, at the same second", async () => {
    const heirOf = async (name: string): Promise<Machine> => {
      const heir = room.add(name, 5, POPULATION_TIER.desktop);
      heir.net.join("R", "bc");
      room.step(JOIN_FRAMES);
      expect(await room.comesThrough(() => hasGot(heir)), "control: the city came").toBe(true);
      room.step(30);
      heir.net.leave();
      room.step(5);
      return heir;
    };
    const { capacity } = host.city.state;
    expect((await heirOf("Zed")).city.state.capacity, "rows of the young city, against the host's").toBeGreaterThan(capacity);
    host.city.skipThrough(OLD_SECONDS);
    host.director["seconds"] = OLD_SECONDS;
    const heir = await heirOf("Bo");
    expect(heir.city.state.capacity, "rows of the old city").toBe(capacity);
    expect(Math.abs(heir.city.crowdSeconds - host.city.crowdSeconds), "between his clock and the host's (s)").toBeLessThan(1);
  });

  // mutation: sed -i 's/^    if (fault !== null) return `${name}: ${fault}`;/    if (fault !== null \&\& name === "") return fault;/' src/game/ai/civilians/city-snapshot.ts
  it("when what comes is no city, then the guest drops it, says so, and has the host's from the log", async () => {
    const pack = host.director.packedCity.bind(host.director);
    vi.spyOn(host.director, "packedCity").mockImplementation(() => {
      const city = pack();
      // The end of the seventh kilobyte lies in the residents' rows: a place, a tick or a flag that is out of every range.
      if (city !== null) new Int32Array(city.buffer).fill(-2_000_000_000, 1700, 1760);
      return city;
    });
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const guest = room.add("Zed", 5);
    guest.net.join("R", "bc");
    room.step(JOIN_FRAMES);
    expect(await room.comesThrough(() => hasGot(guest)), "something came").toBe(true);
    expect(room.difference(host, guest), "his city and the host's").toBe(null);
    expect(String(warned.mock.calls[0]?.[1]), "what he said of it").toMatch(/^ints: /);
  });

  // mutation: sed -i 's/^    return this.crowd !== null \&\& this.crowdHosted ? this.crowd.packed() : null;/    return this.crowd !== null \&\& this.ownSeed === 0x1234 ? this.crowd.packed() : null;/' src/game/engine/engine-openworld.ts
  it("when the host leaves and a guest who came late goes on as the next host, then who joins him has his city", async () => {
    fillTheLog();
    const heir = room.add("Zed", 5);
    heir.net.join("R", "bc");
    room.step(JOIN_FRAMES);
    expect(await room.comesThrough(() => hasGot(heir)), "the first host's city came").toBe(true);
    room.step(30);
    host.net.leave();
    heir.net.leave();
    room.machines = [heir];
    room.step(30);
    heir.host("S");
    room.step(30);
    const next = room.add("Bo", 6);
    next.net.join("S", "bc");
    room.step(JOIN_FRAMES);
    expect(await room.comesThrough(() => hasGot(next)), "the next host's city came").toBe(true);
    expect(room.difference(heir, next), "his city and the next host's").toBe(null);
  });
});
