import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { type CourseHydrants, hydrantWaterOf } from "../present/hydrant-water.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import type { PrefabId } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import { armSolids } from "../world/surfaces.ts";
import { colliderGap, propColliders } from "../world/placements.ts";
import { frame, makeWorld, type World } from "../world/race-world.test-util.ts";
import { MSG, Reader, Writer } from "./codec.ts";
import { FRAME_MS, Hub } from "./net-hub.test-util.ts";
import { NetPlay } from "./net-play.ts";
import { worldGame } from "./net-world-game.test-util.ts";
import { PropsOutbox, PropsQueue, writeProps } from "./props-link.ts";

const open: NetPlay[] = [];
afterEach(() => {
  for (const net of open.splice(0)) net.leave();
  setGround(null);
  armSolids(null);
});

/** A host in a room of the open world, one guest world that joins when told, on one clock. */
function room() {
  const hub = new Hub();
  let now = 1000;
  hub.now = () => now;
  const hw = makeWorld();
  const gw = makeWorld();
  const game = worldGame(hw, "Ann").game;
  const his = worldGame(gw, "Zed");
  const host = new NetPlay(game, { connect: hub.connect, now: () => now });
  const guest = new NetPlay(his.game, { connect: hub.connect, now: () => now });
  open.push(host, guest);
  host.hostRoom({ kind: "openworld", code: "R", tx: "bc", minPlayers: 1, course: "", playlist: [], autoNext: true });
  const state = { acc: 0 };
  /** `n` net frames of 1/30 s: the host's world steps two 1/60 s frames and sends, the guest draws. */
  const step = (n: number): void => {
    for (let k = 0; k < n; k++) {
      now += FRAME_MS;
      frame(hw, state);
      frame(hw, state);
      host.frame(FRAME_MS / 1000);
      guest.frame(FRAME_MS / 1000);
      hub.flush();
    }
  };
  /** The two on the wire. */
  const ends = (): [string, string] => [host["transport"]!.selfId, guest["transport"]!.selfId];
  /** The guest joins over a link `delay` ms long. */
  const join = (delay = 0): void => {
    guest.join("R", "bc");
    if (delay > 0) hub.impair(...ends(), { delay });
    step(60);
    expect(guest.status().car, "the guest got car 1").toBe(1);
  };
  step(5);
  return { hub, hw, gw, game, log: his.log, host, guest, step, join, ends };
}

/** How far (m) before the prop the car starts (at `NOSE_TO_IT`, its nose just short of it: a lobby's car is braked, and a slow one would come to it slower), how far beyond it its way must be clear, and how near (m) a neighbour's edge may come to the way: half a car and a hand. */
const RUN_UP = 4.5;
const NOSE_TO_IT = 2.5;
const BEYOND = 1.5;
const CLEAR = 1.2;

/** Car 0 of `w` driven at `speed` m/s at a `prefab` that nothing stands beside, before or behind, from `runUp` m before it: its index in the course. */
function driveAt(w: World, prefab: PrefabId, speed: number, runUp = RUN_UP): number {
  const colliders = propColliders(w.race["placed"]);
  for (const [index, p] of w.race["placed"].entries()) {
    if (p.prefab !== prefab || w.race.propKnocked(index)) continue;
    const near = colliders.filter((c) => c.index !== index && hypot2(c.x - p.x, c.z - p.z) < c.r + 2 * RUN_UP && c.base < p.y + 2);
    for (let turn = 0; turn < 8; turn++) {
      const yaw = (turn * Math.PI) / 4;
      const [dx, dz] = [detSin(yaw), detCos(yaw)];
      let clear = true;
      for (let along = -RUN_UP - 2.5; clear && along <= BEYOND; along += 0.5) clear = near.every((c) => colliderGap(c, p.x + dx * along, p.z + dz * along) > CLEAR);
      if (!clear) continue;
      w.live()[0]!.spawnFacing(p.x - dx * runUp, p.z - dz * runUp, yaw, speed);
      return index;
    }
  }
  throw new Error(`no ${prefab} with a clear way to it`);
}

/**
 * The most (m) the middles of a sedan and the prop it touches stand apart: 2.2 at a lamp, a hand more at a bin. A guest who took the message as he heard it would draw the car `INTERP_DELAY` short of that,
 * 0.8 m at the least at these speeds, the 1/30 s a message may take counted off.
 */
const TOUCHING = 2.7;

type Knock = { index: number; car: number; speed: number; gap: number };

/** Every knock `w`'s race hands its engine from now on, with how far the car named is drawn from the prop. */
function knocksOf(w: World): Knock[] {
  const out: Knock[] = [];
  w.onKnock = (index, car, vx, _vy, vz) => {
    const p = w.race["placed"][index]!;
    const at = car < 0 ? null : w.live()[car]!.group.position;
    out.push({ index, car, speed: hypot2(vx, vz), gap: at === null ? Infinity : hypot2(at.x - p.x, at.z - p.z) });
  };
  return out;
}

describe("given a host and a guest in the open world", () => {
  for (const prefab of [PREFAB.acornLamp, PREFAB.litterBin] as const) {
    it(`when the host's car goes through a ${prefab}, then on the guest's machine it flies once, from the car drawn there reaching it, and is solid no more`, () => {
      const s = room();
      s.join();
      const seen = knocksOf(s.gw);
      const index = driveAt(s.hw, prefab, 15);
      s.step(45);
      const car = s.hw.live()[0]!;
      const spot = s.hw.race["placed"][index]!;
      expect(s.hw.race.propKnocked(index), `control: the host's is off its spot (his car ${hypot2(car.group.position.x - spot.x, car.group.position.z - spot.z).toFixed(1)} m from it at ${car.speed.toFixed(1)} m/s)`).toBe(true);
      const mine = seen.filter((knock) => knock.index === index);
      expect(mine.length, "knocks on the guest's machine").toBe(1);
      expect(mine[0]!.car, "by the host's car").toBe(0);
      expect(mine[0]!.speed, "at its speed (m/s)").toBeGreaterThan(8);
      expect(mine[0]!.gap, "the car drawn there is at it (m)").toBeLessThan(TOUCHING);
      expect(s.gw.race.courseObstacles()!.blocked(s.gw.race["placed"][index]!.x, s.gw.race["placed"][index]!.z), "in the way on the guest's machine").toBe(false);
    });
  }

  it("when a bin with no car near is tied to the host's hook, twice over, then on both machines it is off its spot, and on the guest's it topples once where it stood", () => {
    const s = room();
    s.join();
    const seen = knocksOf(s.gw);
    const index = s.hw.race["placed"].findIndex((p) => p.prefab === PREFAB.litterBin && s.hw.live().every((car) => hypot2(car.group.position.x - p.x, car.group.position.z - p.z) > 20));
    expect(index, "control: a bin far from every car").toBeGreaterThanOrEqual(0);
    s.hw.race.hookProp(index);
    const told = s.hw.race.propsSerial;
    s.hw.race.hookProp(index);
    expect(s.hw.race.propsSerial, "the second cable on it tells nothing new").toBe(told);
    s.step(45);
    expect(s.hw.race.propKnocked(index), "the host's: off its spot").toBe(true);
    expect(s.gw.race.propKnocked(index), "the guest's: off its spot").toBe(true);
    expect(seen.map((knock) => `${knock.index} by ${knock.car}`).join(), "knocks on the guest's machine").toBe(`${index} by -1`);
  });

  it("when the host's car only leans a lamp post, then it leans as much on the guest's machine and nothing flies", () => {
    const s = room();
    s.join();
    const seen = knocksOf(s.gw);
    const index = driveAt(s.hw, PREFAB.acornLamp, 8, NOSE_TO_IT);
    s.step(45);
    const lean = (w: World): number => w.race["solids"].posts!.lean(w.race["solids"].posts!.slotOf(index));
    expect(lean(s.hw), "control: the host's lean (rad)").toBeGreaterThan(0.1);
    expect(lean(s.gw), "the guest's lean (rad)").toBe(lean(s.hw));
    expect(seen.length, "knocks on the guest's machine").toBe(0);
  });

  // mutation: sed -i 's/this.colliders.some((c) => c.index === i \&\& (this.carOn(c) || /this.colliders.some((c) => c.index === i \&\& (/' src/game/engine/engine-race-field.ts
  it("when a guest joins after the lamp broke, then it is down on his machine too; when the host resets the room, then it stands on both once his car is off it, and the guest's scene is never cleared", () => {
    const s = room();
    const index = driveAt(s.hw, PREFAB.acornLamp, 15);
    s.step(45);
    expect(s.hw.race.propKnocked(index), "control: the host's is broken").toBe(true);
    s.join();
    expect(s.gw.race.propKnocked(index), "broken on the late guest's machine").toBe(true);
    const { x, z } = s.hw.race["placed"][index]!;
    const car = s.hw.live()[0]!;
    expect(hypot2(car.group.position.x - x, car.group.position.z - z), "control: his car stopped over it (m)").toBeLessThan(2);
    for (const stands of [false, true]) {
      if (stands) car.spawnFacing(x + 8, z, 0, 0);
      s.game.resetLobbyScene();
      s.step(30);
      expect([s.hw.race, s.gw.race].map((race) => race.propKnocked(index)).join(), `broken after the reset, his car ${stands ? "off it" : "on it"}: host, guest`).toBe(stands ? "false,false" : "true,true");
    }
    expect(s.log.cleared, "scenes cleared on the guest's machine").toBe(0);
  });

  /** The guest has long joined; the link is silent while `meanwhile` runs (3.2 s of it), so that he gives his host up, and is heard for two seconds after. */
  function silentWhile(s: ReturnType<typeof room>, meanwhile: () => void): void {
    s.hub.impair(...s.ends(), { delay: 10 });
    // Past the ten seconds in which a new guest is told of the props again and again.
    s.step(300);
    // The host's race state comes once a second: from then on the guest has 3.5 s before he leaves the race.
    for (let frames = 0; s.guest["raceSilentFor"] > 0.04; frames++) {
      expect(frames, "control: he hears the race state").toBeLessThan(60);
      s.step(1);
    }
    s.hub.setCut(...s.ends(), true);
    meanwhile();
    s.hub.setCut(...s.ends(), false);
    let lost = false;
    let inRace = true;
    for (let n = 0; n < 60; n++) {
      s.step(1);
      lost ||= s.guest.status().problem === "host-lost";
      inRace &&= s.gw.race.active;
    }
    expect(lost, "control: he gave his host up").toBe(true);
    expect(inRace, "control: he never left the race").toBe(true);
    expect(s.guest.status().problem, "his link after it").toBeNull();
  }

  // mutation: sed -i 's/^    this.propsOut.joined(this.now() \/ 1000);/    void 0;/' src/game/net/net-play.ts
  it("when a lamp and a bin fall in 3.2 s of silence, in which the guest gives his host up, then he has his seat again and both are down on his machine too", () => {
    const s = room();
    s.join(80);
    let fallen: number[] = [];
    silentWhile(s, () => {
      fallen = [PREFAB.acornLamp, PREFAB.litterBin].map((prefab) => {
        const index = driveAt(s.hw, prefab, 15);
        s.step(48);
        return index;
      });
    });
    for (const [n, index] of fallen.entries()) {
      expect(s.hw.race.propKnocked(index), `control: thing ${n} is off its spot on the host's`).toBe(true);
      expect(s.gw.race.propKnocked(index), `thing ${n} is off its spot on the guest's`).toBe(true);
    }
  });

  // mutation: sed -i 's/^    this.propsOut.joined(this.now() \/ 1000);/    void 0;/' src/game/net/net-play.ts
  it("when a lamp stands up again in 3.2 s of silence and a bin that lay stays down, then on the guest's machine it is the same", () => {
    const s = room();
    s.join(80);
    const lamp = driveAt(s.hw, PREFAB.acornLamp, 15);
    s.step(48);
    const bin = driveAt(s.hw, PREFAB.litterBin, 15);
    s.step(48);
    expect([s.gw.race.propKnocked(lamp), s.gw.race.propKnocked(bin)], "control: both down there").toEqual([true, true]);
    silentWhile(s, () => {
      s.step(48);
      s.hw.race.mend(lamp);
      s.step(48);
    });
    expect([s.hw.race, s.gw.race].map((race) => [race.propKnocked(lamp), race.propKnocked(bin)].join()).join(" "), "lamp and bin down: host, guest").toBe("false,true false,true");
  });

  // mutation: sed -i 's/^      if (isAway || moved.find(i) >= 0) this.fell(i);/      if (moved.find(i) >= 0) this.fell(i);/' src/game/engine/engine-race-field.ts
  // mutation: sed -i 's/^    this.repairs\[i\] = word;/    void 0;/' src/game/engine/engine-race-field.ts
  it("when a guest joins with one bench down, one taken away, one mended and one mended and down again, then he sees the first and the last topple once, one gone and one standing, and the taken one stands up later", () => {
    const s = room();
    const seen = knocksOf(s.gw);
    const mended: string[] = [];
    s.gw.onMend = (index, swing) => void mended.push(`${index} ${swing === null ? "gone" : "up"}`);
    const [down, away, up, again] = [...s.hw.race["placed"].entries()].filter(([, p]) => p.prefab === PREFAB.bench).map(([index]) => index) as [number, number, number, number];
    for (const index of [down, away, up, again]) s.hw.race.hookProp(index);
    s.hw.race.takeAway(away);
    for (const index of [up, again]) s.hw.race.mend(index);
    s.hw.race.hookProp(again);
    s.step(5);
    s.join();
    expect(seen.map((knock) => knock.index).join(), "those that topple").toBe(`${down},${again}`);
    expect([down, away, up, again].map((index) => s.gw.race.propKnocked(index)), "off their spots").toEqual([true, true, false, true]);
    s.hw.race.mend(away);
    s.step(30);
    expect(s.gw.race.propKnocked(away), "the taken one, mended").toBe(false);
    expect(mended.join(), "what he saw of it").toBe(`${away} gone,${away} up`);
  });

  it("when a message about the props is cut short, too long or of no clock, then the guest keeps what he has", () => {
    const s = room();
    s.join();
    const w = new Writer();
    writeProps(w, s.hw.race, 0);
    const good = w.done().slice();
    const queue = new PropsQueue();
    const refuse = (name: string, bytes: Uint8Array): void => expect(() => queue.take(new Reader().reset(bytes)), name).toThrow(RangeError);
    refuse("cut short", good.slice(0, -1));
    const unsaid = good.slice();
    unsaid[good.length - 2] = 1;
    refuse("a mended prop named and not there", unsaid);
    refuse("a byte too long", Uint8Array.from([...good, 0]));
    const noClock = good.slice();
    noClock.set(new Uint8Array(Float64Array.of(NaN).buffer), 1);
    refuse("no clock", noClock);
    expect(good[0], "the message's type").toBe(MSG.props);
    queue.take(new Reader().reset(good));
    expect(queue["held"].length, "control: the good one alone is held").toBe(1);
  });
});

/** The hydrants' water of `w`'s race, which runs headless and draws none of its own; `on`: the world whose course it is of (a guest has none before he joins). */
function waterOf(w: World, on = w): CourseHydrants {
  stubBrowser();
  const water = hydrantWaterOf(on.race["placed"], new THREE.MeshBasicMaterial())!;
  Object.defineProperty(w.race, "hydrants", { value: water });
  return water;
}

describe("given a host and a guest in the open world, each drawing its hydrants' water", () => {
  // mutation: sed -i 's/^      if (fresh \&\& !isAway) this.hydrants?.burst(i);/      void fresh;/' src/game/engine/engine-race-field.ts
  it("when the host's car breaks a hydrant, then its water runs on both machines", () => {
    const s = room();
    s.join();
    const [host, guest] = [waterOf(s.hw), waterOf(s.gw)];
    const index = driveAt(s.hw, PREFAB.hydrant, 20);
    s.step(45);
    expect(s.hw.race.propKnocked(index), "control: the host's is broken").toBe(true);
    expect([host.active, guest.active], "water: host, guest").toEqual([true, true]);
  });

  // mutation: sed -i 's/^    this.hydrants?.mend(i);/    void 0;/' src/game/engine/engine-race-field.ts
  // mutation: sed -i 's/^    const row = this.whose.indexOf(index);/    const row = this.whose.findIndex((at) => at >= 0);/' src/game/present/hydrant-water.ts
  it("when two are broken and the one that broke last is mended, then its water stops and the other's runs on, on both machines; when that one is mended too, none runs", () => {
    const s = room();
    s.join();
    const waters = [waterOf(s.hw), waterOf(s.gw)];
    const running = (): string => waters.map((water) => [...water["whose"]].filter((index) => index >= 0).join()).join(" | ");
    const first = driveAt(s.hw, PREFAB.hydrant, 20);
    s.step(45);
    const second = driveAt(s.hw, PREFAB.hydrant, 20);
    s.step(45);
    expect(running(), "control: hydrants whose water runs, host and guest").toBe(`${first},${second} | ${first},${second}`);
    s.hw.race.mend(second);
    s.step(30);
    expect(running(), "one mended").toBe(`${first} | ${first}`);
    s.hw.race.mend(first);
    s.step(30);
    expect(waters.map((water) => water.active), "water, both mended: host, guest").toEqual([false, false]);
  });

  // mutation: sed -i 's/^      this.art?.props.lean(index, x, z);/      this.hydrants?.burst(index);/' src/game/engine/engine-race-field.ts
  it("when the host's car only leans one, then none runs on either", () => {
    const s = room();
    s.join();
    const [host, guest] = [waterOf(s.hw), waterOf(s.gw)];
    const index = driveAt(s.hw, PREFAB.hydrant, 9, NOSE_TO_IT);
    s.step(45);
    const posts = s.hw.race["solids"].posts!;
    expect(posts.lean(posts.slotOf(index)), "control: the host's lean (rad)").toBeGreaterThan(0.05);
    expect([host.active, guest.active], "water: host, guest").toEqual([false, false]);
  });

  // mutation: sed -i 's/^    const fresh = this.following;/    const fresh = true;/' src/game/net/props-link.ts
  it("when a guest joins after one broke, then it is down on his machine with no water; when another breaks then, that one runs", () => {
    const s = room();
    const old = driveAt(s.hw, PREFAB.hydrant, 20);
    s.step(45);
    const guest = waterOf(s.gw, s.hw);
    s.join();
    expect(s.gw.race.propKnocked(old), "broken on the late guest's machine").toBe(true);
    expect(guest.active, "water of the old break").toBe(false);
    const index = driveAt(s.hw, PREFAB.hydrant, 20);
    s.step(45);
    expect(s.gw.race.propKnocked(index), "control: the second is broken there too").toBe(true);
    expect(guest.active, "water of the new break").toBe(true);
  });
});

describe("given a guest's queue of the host's props", () => {
  /** A queue, the message the host sends at `time` (s), and whether each message applied was told as news of the moment. */
  function queued() {
    const w = makeWorld();
    w.race.showLobby("oval");
    const queue = new PropsQueue();
    const told: boolean[] = [];
    const state = { reel: false };
    const race = Object.assign(Object.create(w.race) as typeof w.race, { hearProps: (_key: unknown, _moved: unknown, fresh: boolean) => void told.push(fresh) });
    const game = { race: () => race, reelPlaying: () => state.reel };
    const send = (time: number): void => {
      const out = new Writer();
      writeProps(out, w.race, time);
      queue.take(new Reader().reset(out.done().slice()));
    };
    return { queue, told, state, game, send };
  }

  // mutation: sed -i 's/^      if (rt - this.newest.time > FRESH_S) this.following = false;//' src/game/net/props-link.ts
  it("when the first comes, one in time, and two at once after his page slept, then only the one in time is news of the moment", () => {
    const { queue, told, game, send } = queued();
    send(1);
    queue.due(1, game);
    send(5);
    queue.due(5.1, game);
    send(10);
    send(60);
    queue.due(60, game);
    expect(told).toEqual([false, true, false]);
  });

  // mutation: sed -i '/^      this.applied = false;$/{n;s/^      this.following = false;$//}' src/game/net/props-link.ts
  it("when a reel has played over them, then what is told again after it is no news", () => {
    const { queue, told, state, game, send } = queued();
    send(1);
    queue.due(1, game);
    state.reel = true;
    queue.due(2, game);
    state.reel = false;
    queue.due(3, game);
    expect(told).toEqual([false, false]);
  });
});

describe("given the host's outbox for the props", () => {
  it("when nothing moves, then nothing goes out; when a prop does or a guest joined within ten seconds and a keyframe is due, then it does", () => {
    const out = new PropsOutbox();
    expect(out.due(4, 100, false), "the first state").toBe(true);
    expect([out.due(4, 101, false), out.due(4, 102, true)], "unchanged: a frame, a keyframe").toEqual([false, false]);
    expect(out.due(5, 103, false), "a prop moved").toBe(true);
    out.joined(104);
    expect([out.due(5, 105, false), out.due(5, 105, true), out.due(5, 113.9, true), out.due(5, 114.1, true)], "after a join: a frame, a keyframe, one at 9.9 s, one at 10.1 s").toEqual([false, true, true, false]);
  });
});
