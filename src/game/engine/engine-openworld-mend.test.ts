import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { newCrowd } from "../ai/civilians/civilian-crowd.test-util.ts";
import { hypot2 } from "../kernel/physics-core.js";
import type { Impairment } from "../net/net-hub.test-util.ts";
import type { PrefabId } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { OFF_MENU } from "../world/tracks/index.ts";
import { BadRoom, course, GUEST } from "./bad-link.test-util.ts";
import { repairPortsOf, skipToHour } from "./city-works.test-util.ts";
import { CityWorks } from "./city-works.ts";
import { LET_GO } from "./openworld-loads.ts";

type Link = Impairment & { name: string; silentMs: number };

const LINKS: readonly Link[] = [
  { name: "a good link (40 ms)", delay: 40, jitter: 0, loss: 0, double: 0, seed: 1, silentMs: 1000 },
  { name: "a poor link (120 to 160 ms, 5 % lost)", delay: 120, jitter: 40, loss: 0.05, double: 0.05, seed: 2, silentMs: 1000 },
  { name: "an awful link (250 to 330 ms, 15 % lost)", delay: 250, jitter: 80, loss: 0.15, double: 0.05, seed: 4, silentMs: 1000 },
];
/** Longer (net frames) than anything said on any of the links takes to be heard. */
const HEARD = 5 * 30;

/** The crew's city, its step (s), and how long (s) a worker kneels before she takes a thing away. */
const cityMap = buildOpenWorldMap(layOutLots());
const CREW_STEP = 0.25;
const FETCHES_FOR = 4;

let room: BadRoom | null = null;
beforeAll(() => void (OFF_MENU as unknown[]).push(course));
afterAll(() => void (OFF_MENU as unknown[]).splice((OFF_MENU as unknown[]).indexOf(course), 1));
afterEach(() => {
  room?.close();
  room = null;
  setGround(null);
});

/** What a machine's engine was told of its props: per prop, all of it in order (`falls`, `stands`, `swings`, `gone`), and the bins' bodies follow. */
function toldOf(machine: BadRoom["host"]): Map<number, string[]> {
  const told = new Map<number, string[]>();
  const add = (index: number, what: string): void => void (told.get(index) ?? told.set(index, []).get(index)!).push(what);
  const { bins } = machine;
  const { letGoProp } = bins;
  // As in the dummies' world, letting go of a bin that is in no hands does nothing.
  bins.letGoProp = (index, slot, v) => {
    if (bins.bodies.has(index)) letGoProp(index, slot, v);
  };
  machine.world.onKnock = (index) => add(index, "falls");
  machine.world.onMend = (index, swing) => {
    add(index, swing === null ? "gone" : swing ? "swings" : "stands");
    bins.bodies.delete(index);
  };
  return told;
}

/** A host and a guest on foot by a bin on `link`, what both engines are told of the props, and how often the guest's scene is cleared. */
async function street(link: Impairment) {
  const r = (room = new BadRoom());
  await r.start(link);
  const cleared = vi.spyOn(r.guest.net["game"], "clearScene");
  const { race } = r.host.world;
  /** The first `prefab` whose spot is clear, the bin beside them left out. */
  const one = (prefab: PrefabId): number => race.props.findIndex((prop, index) => prop.prefab === prefab && index !== r.bin && race.canStand(index));
  const down = (): boolean[][] => [r.host, r.guest].map(({ world }) => world.race.props.map((_, index) => world.race.propKnocked(index)));
  return { r, race, cleared, one, down, told: toldOf(r.guest) };
}

describe("given a host and a guest on foot, and a bench, a lamp, a hydrant and a bin off their spots on both machines", () => {
  for (const { name, silentMs, ...link } of LINKS) {
    for (const between of [0, 5]) {
      // mutation: sed -i 's/^      const stood = here !== there \&\& (here | TAKEN_AWAY) !== there;/      const stood = false;/' src/game/engine/engine-race-field.ts
      it(`when each is taken away, mended and hit again in ${silentMs / 1000} s of silence, ${between} net frames between, over ${name}, then on the guest's each lies again, fallen from its own spot`, async () => {
        const { r, race, cleared, one, down, told } = await street(link);
        const things = [PREFAB.bench, PREFAB.acornLamp, PREFAB.hydrant, PREFAB.litterBin].map(one);
        for (const index of things) race["flyFrom"](index);
        r.step(HEARD);
        expect(things.every((index) => told.get(index)?.join() === "falls"), "control: he saw each fall").toBe(true);
        r.silence(silentMs);
        for (const what of [(index: number) => race.takeAway(index), (index: number) => race.mend(index), (index: number) => race["flyFrom"](index)]) {
          r.step(between);
          for (const index of things) what(index);
        }
        r.step(HEARD);
        // What of it he hears apart he sees apart; all heard at once, it stands and falls in one frame.
        for (const index of things) expect(told.get(index)!.join(), `${race.props[index]!.prefab}: all he saw of it`).toMatch(between === 0 ? /^falls,stands,falls$/ : /^falls,(gone,)?(stands|swings),falls$/);
        expect(down()[1]!.join(), "off their spots: the guest's").toBe(down()[0]!.join());
        expect(r.guest.world.race["repairs"].join(), "how often each stood up").toBe(race["repairs"].join());
        expect(cleared.mock.calls.length, "scenes cleared").toBe(0);
      });
    }

    // mutation: sed -i 's/^    if (isAway) this.takeAway(i);$//' src/game/engine/engine-race-field.ts
    // mutation: sed -i 's/^      ports.mend(index, false);$/      void 0;/' src/game/engine/city-works.ts
    it(`when City Works takes things away and mends them while others fall over ${name}, then the street is the same on both machines each time all is heard, and whole at the end`, async () => {
      const { r, race, cleared, one, down, told } = await street(link);
      const things = [PREFAB.bench, PREFAB.acornLamp, PREFAB.hydrant, PREFAB.litterBin].map(one);
      const spots = things.map((index) => race.props[index]!);
      const eyes = { watched: spots[0]! };
      const isWatched = (x: number, z: number): boolean => hypot2(x - eyes.watched.x, z - eyes.watched.z) < 1;
      const lies = new Map(things.map((index, at) => [index, { x: spots[at]!.x + 6, z: spots[at]!.z }]));
      const works = new CityWorks(r.host.city, r.host.city.state.map, repairPortsOf(race, lies), { seen: isWatched, anyoneNear: () => false }, null, 1);
      let now = r.host.city.crowdSeconds;
      const crewSteps = (seconds: number): void => {
        for (let second = 0; second < seconds; second++) works.step((now += 1.01));
      };
      for (const [round, watched] of spots.entries()) {
        eyes.watched = watched;
        for (const index of things) if (!race.propKnocked(index)) race["flyFrom"](index);
        crewSteps(1);
        r.silence(silentMs);
        for (const index of things) works.book.dueTick[index] = 1;
        crewSteps(3);
        r.step(HEARD);
        expect(things.map((index) => race.propKnocked(index)).join(), `round ${round}: only the one whose spot he looks at is down, and gone`).toBe(things.map((_, at) => at === round).join());
        expect(down()[1]!.join(), `round ${round}: off their spots, the guest's`).toBe(down()[0]!.join());
        expect(r.guest.world.race["repairs"][things[round]!], "how often that one stood up and that it is gone, the guest's").toBe(race["repairs"][things[round]!]);
        expect(told.get(things[round]!)!.at(-1), "the last his engine was told of it").toBe("gone");
      }
      eyes.watched = { ...spots[0]!, x: 1e6 };
      crewSteps(3);
      r.step(HEARD);
      expect(down().map((his) => his.some((isDown) => isDown)), "anything down, host and guest").toEqual([false, false]);
      expect(cleared.mock.calls.length, "scenes cleared").toBe(0);
    });

    // mutation: sed -i 's/^    if (this.atIt < FETCH_S || !this.isStillSo(tick)) return;$/    if (this.atIt < FETCH_S) return;/' src/game/engine/city-works.ts
    it(`when the host resets the scene the moment before a worker takes a bench away over ${name}, then it stands, drawn and in the way, on both machines, and stays so`, async () => {
      const { r, race, cleared, one, told } = await street(link);
      const hosts = toldOf(r.host);
      const bench = one(PREFAB.bench);
      const { x, z } = race.props[bench]!;
      // The room's streets are eight lots with no depot: the crew comes from the whole city.
      const crowd = newCrowd(cityMap, 300, 5);
      let now = skipToHour(crowd, 10);
      const works = new CityWorks(crowd, cityMap, repairPortsOf(race, new Map([[bench, { x: x + 6, z }]])), { seen: () => true, anyoneNear: () => true }, null, 5);
      crowd.overlay = (_poses, seconds) => works.step(seconds);
      const crew = (seconds: number, isDone = (): boolean => false): boolean => {
        for (const end = now + seconds; now < end && !isDone(); ) crowd.step((now += CREW_STEP), [], true);
        return isDone();
      };
      race["flyFrom"](bench);
      crew(1.5);
      r.step(HEARD);
      works.book.dueTick[bench] = 1;
      expect(crew(400, () => works["isFetching"] && works["atIt"] + CREW_STEP >= FETCHES_FOR), "control: she is about to take it").toBe(true);
      r.host.net.resetScene();
      crew(20);
      r.step(HEARD);
      expect([hosts, told].map((his) => his.get(bench)?.at(-1)).join(), "the last each engine was told of the bench: host's, guest's").toBe("swings,swings");
      for (const world of [r.host.world, r.guest.world]) {
        expect(world.race.propKnocked(bench), "off its spot").toBe(false);
        expect(world.race.isTakenAway(bench), "taken away").toBe(false);
      }
      expect(cleared.mock.calls.length, "scenes cleared").toBe(0);
    });

    // mutation: sed -i 's/^    return (row >= 0 \&\& this.moved.who\[row\]! < MAX_CARS) || this.host.hooked(i);/    return this.host.hooked(i);/' src/game/engine/engine-race-field.ts
    it(`when the host resets the scene while the guest holds a bin over ${name}, then he holds it still and stands where he stood, his scene is not cleared, and what was clear swings up`, async () => {
      const { r, race, cleared, one, told } = await street(link);
      const bench = one(PREFAB.bench);
      const lamp = one(PREFAB.acornLamp);
      for (const index of [bench, lamp]) race["flyFrom"](index);
      expect(r.until(() => r.guest.holdsBin(r.bin)), "control: he gets the bin").toBe(true);
      r.step(HEARD);
      const feet = { ...r.guest.feet! };
      r.host.net.resetScene();
      r.step(HEARD);
      expect(r.guest.loads.given(), "the bin the host says he holds").toBe(r.bin);
      expect([race, r.guest.world.race].every(({ moved }) => moved.prop[moved.heldBy(GUEST)] === r.bin), "in his hands by the host's table and by his").toBe(true);
      expect(hypot2(r.guest.feet!.x - feet.x, r.guest.feet!.z - feet.z), "from where he stood (m)").toBe(0);
      expect([bench, lamp].map((index) => told.get(index)!.join()), "the bench, the lamp").toEqual(["falls,swings", "falls,swings"]);
      expect(cleared.mock.calls.length, "scenes cleared").toBe(0);
      r.guest.letsGoOfBin(LET_GO.stand);
      r.step(HEARD);
      expect(r.differences().join("; "), "what differs once he has put it down").toBe("");
    });

    // mutation: sed -i 's/^      if (this.knocked\[i\] === 1 \&\& (!isDown || stood)) this.mend(i, fresh \&\& !isDown);/      if (this.knocked[i] === 1 \&\& stood) this.mend(i, false);/' src/game/engine/engine-race-field.ts
    it(`when the host resets the scene while the bin the guest threw is on its way over ${name}, then on both machines the bin is in one place, wherever the throw was heard`, async () => {
      const { r, race, cleared, down } = await street(link);
      toldOf(r.host);
      for (const frames of [0, 6, 45]) {
        expect(r.until(() => r.guest.holdsBin(r.bin)), "control: he gets the bin").toBe(true);
        r.step(30);
        r.guest.letsGoOfBin(LET_GO.throw);
        r.step(frames);
        r.host.net.resetScene();
        r.step(HEARD);
        expect(r.differences().join("; "), `${frames} frames after the throw: what differs`).toBe("");
        expect(down()[1]![r.bin], "off its spot, the guest's").toBe(race.propKnocked(r.bin));
        // One the throw was heard of after the reset lies out there: it stands up now, for the next throw.
        r.host.net.resetScene();
        r.step(HEARD);
        expect(down().map((his) => his[r.bin]), "off its spot after another reset: host, guest").toEqual([false, false]);
      }
      expect(cleared.mock.calls.length, "scenes cleared").toBe(0);
    });

    // mutation: sed -i 's/ || this.host.hooked(i);/;/' src/game/engine/engine-race-field.ts
    it(`when the host resets the scene while a cable of the guest's is out and a hook is on a bench over ${name}, then his cable and that bench stay as they are and another bench stands`, async () => {
      const { r, race, cleared, one } = await street(link);
      const tied = one(PREFAB.bench);
      race.hookProp(tied);
      const other = one(PREFAB.bench) === tied ? race.props.findIndex((prop, index) => prop.prefab === PREFAB.bench && index !== tied && race.canStand(index)) : one(PREFAB.bench);
      race.hookProp(other);
      r.host.world.hooked.add(tied);
      for (const box of [0, 1]) {
        r.guest.firesHook(box);
        r.step(30);
      }
      r.step(HEARD);
      expect(r.cablesOf(GUEST), "control: his cable").toBe(1);
      r.host.net.resetScene();
      r.step(HEARD);
      expect(r.cablesOf(GUEST), "his cable").toBe(1);
      expect(r.guest.feet, "on foot").not.toBeNull();
      expect([tied, other].map((index) => [race, r.guest.world.race].map((his) => his.propKnocked(index)).join()), "off its spot, host and guest: the tied one, the other").toEqual(["true,true", "false,false"]);
      expect(r.differences().join("; "), "what differs").toBe("");
      expect(cleared.mock.calls.length, "scenes cleared").toBe(0);
    });
  }
});
