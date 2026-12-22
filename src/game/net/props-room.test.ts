import { afterEach, describe, expect, it } from "vitest";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import type { PrefabId } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import { armSolids } from "../world/surfaces.ts";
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
  const hw = makeWorld();
  const gw = makeWorld();
  const game = worldGame(hw, "Ann").game;
  const host = new NetPlay(game, { connect: hub.connect, now: () => now });
  const guest = new NetPlay(worldGame(gw, "Zed").game, { connect: hub.connect, now: () => now });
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
  const join = (): void => {
    guest.join("R", "bc");
    step(60);
    expect(guest.status().car, "the guest got car 1").toBe(1);
  };
  step(5);
  return { hub, hw, gw, game, host, step, join };
}

/** How far (m) before the prop the car starts, and how far beyond it its way must be clear. */
const RUN_UP = 4.5;
const BEYOND = 6;

/** Car 0 of `w` driven at `speed` m/s at a `prefab` with a clear way to it and past it: its index in the course. */
function driveAt(w: World, prefab: PrefabId, speed: number): number {
  const solids = w.race.courseObstacles()!;
  for (const [index, p] of w.race["placed"].entries()) {
    if (p.prefab !== prefab || w.race.propKnocked(index)) continue;
    for (let turn = 0; turn < 8; turn++) {
      const yaw = (turn * Math.PI) / 4;
      const [dx, dz] = [detSin(yaw), detCos(yaw)];
      let clear = true;
      for (let d = -RUN_UP - 2; clear && d <= BEYOND; d += 0.5) clear = Math.abs(d) < 2.5 || !solids.blocked(p.x + dx * d, p.z + dz * d);
      if (!clear) continue;
      w.live()[0]!.spawnFacing(p.x - dx * RUN_UP, p.z - dz * RUN_UP, yaw, speed);
      return index;
    }
  }
  throw new Error(`no ${prefab} with a clear way to it`);
}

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
      expect(s.hw.race.propKnocked(index), "control: the host's is off its spot").toBe(true);
      const mine = seen.filter((knock) => knock.index === index);
      expect(mine.length, "knocks on the guest's machine").toBe(1);
      expect(mine[0]!.car, "by the host's car").toBe(0);
      expect(mine[0]!.speed, "at its speed (m/s)").toBeGreaterThan(8);
      expect(mine[0]!.gap, "the car drawn there is at it (m)").toBeLessThan(3.4);
      expect(s.gw.race.courseObstacles()!.blocked(s.gw.race["placed"][index]!.x, s.gw.race["placed"][index]!.z), "in the way on the guest's machine").toBe(false);
    });
  }

  it("when the host's car only leans a lamp post, then it leans as much on the guest's machine and nothing flies", () => {
    const s = room();
    s.join();
    const seen = knocksOf(s.gw);
    const index = driveAt(s.hw, PREFAB.acornLamp, 8);
    s.step(45);
    const lean = (w: World): number => w.race["solids"].posts!.lean(w.race["solids"].posts!.slotOf(index));
    expect(lean(s.hw), "control: the host's lean (rad)").toBeGreaterThan(0.1);
    expect(lean(s.gw), "the guest's lean (rad)").toBe(lean(s.hw));
    expect(seen.length, "knocks on the guest's machine").toBe(0);
  });

  it("when a guest joins after the lamp broke, then it is down on his machine too; when the host resets the room, then it stands on both", () => {
    const s = room();
    const index = driveAt(s.hw, PREFAB.acornLamp, 15);
    s.step(45);
    expect(s.hw.race.propKnocked(index), "control: the host's is broken").toBe(true);
    s.join();
    expect(s.gw.race.propKnocked(index), "broken on the late guest's machine").toBe(true);
    s.game.resetLobbyScene();
    s.step(30);
    expect([s.hw.race.propKnocked(index), s.gw.race.propKnocked(index)], "broken after the reset: host, guest").toEqual([false, false]);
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
    refuse("a byte too long", Uint8Array.from([...good, 0]));
    const noClock = good.slice();
    noClock.set(new Uint8Array(Float64Array.of(NaN).buffer), 1);
    refuse("no clock", noClock);
    expect(good[0], "the message's type").toBe(MSG.props);
    queue.take(new Reader().reset(good));
    expect(queue["held"].length, "control: the good one alone is held").toBe(1);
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
