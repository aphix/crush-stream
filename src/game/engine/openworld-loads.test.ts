import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { fieldOff } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { ACT, Act } from "../net/act-codec.ts";
import { Reader, Writer } from "../net/codec.ts";
import { MOVED, MovedProps, readMovedProps } from "../net/moved-props.ts";
import type { RagdollSystem } from "../present/engine-ragdoll.ts";
import { loadedRagdolls } from "../present/ragdoll-throws.test-util.ts";
import type { PrefabId } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import { type Placed, placeProps } from "../world/placements.ts";
import { parseTrack } from "../world/track-schema.ts";
import { square } from "../world/track.test-util.ts";
import { Track } from "../world/track.ts";
import { LET_GO, OpenWorldLoads } from "./openworld-loads.ts";

const FRAME = 1 / FRAME_HZ;
const HOST = 0;
const GUEST = 1;
const OTHER = 2;
const BIN = 0;
const FAR_BIN = 1;
const BENCH = 2;
/** A load in somebody's hands is this far (m) ahead of him, along +z, and this high. */
const HANDS_AHEAD = 0.5;
const HANDS_UP = 1.1;
/** Half a bin's height (m). */
const BIN_HALF = 0.475;

const standing = (prefab: PrefabId, x: number): Placed => ({ prefab, x, y: 0, z: 0, yaw: 0, sx: 1, sy: 1, sz: 1 });
const PROPS = [standing(PREFAB.litterBin, 0), standing(PREFAB.litterBin, 20), standing(PREFAB.bench, 1)];

type People = { x: number; z: number; up: boolean }[];
type Body = { at: THREE.Vector3; still: boolean };
type Flight = { index: number; slot: number; v: number[] };
/** What a row may change of a room before a guest reaches. */
type Staged = { people: People; wall: { up: boolean }; guestHolds(): void };
/** Real props in the dummies' own world, in place of the stand-ins. */
type Physics = { ragdolls: RagdollSystem; props: readonly Placed[] };

/** One machine of a room: its table, its copies of the props, and what its loads asked of them. */
function machine(own: number, people: People, wall: { up: boolean }, physics: Physics | null = null) {
  const moved = new MovedProps();
  const knocked = new Set<number>();
  const bodies = new Map<number, Body>();
  const flights: Flight[] = [];
  const laden = new Set<number>();
  const acts: Act[] = [];
  const carry = { index: -1 };
  const told = { times: 0 };
  const loads = new OpenWorldLoads({
    ragdolls: physics?.ragdolls ?? {
      holdProp: (index, { at, share }) => {
        const body = bodies.get(index);
        if (body === undefined) bodies.set(index, { at: at.clone(), still: false });
        else {
          body.still = false;
          if (share === 1) body.at.copy(at);
        }
        return true;
      },
      propHalfHeight: () => BIN_HALF,
      letGoProp: (index, slot, v) => void flights.push({ index, slot, v: v.toArray() }),
      propAt: (index, out) => {
        const body = bodies.get(index);
        if (body !== undefined) out.copy(body.at);
        return body !== undefined;
      },
      propRests: (index, pose) => {
        const body = bodies.get(index);
        if (body?.still !== true) return false;
        pose.set([body.at.x, body.at.y, body.at.z, 0, 0, 0, 1]);
        return true;
      },
    },
    race: {
      props: physics?.props ?? PROPS,
      moved,
      propKnocked: (index) => knocked.has(index),
      takeProp: (index) => void knocked.add(index),
      tellMoved: () => void told.times++,
    },
    guest: () => own !== HOST,
    own: () => own,
    ownCarry: () => carry.index,
    actorPlace: (actor, out) => {
      out.x = people[actor]!.x;
      out.y = 1;
      out.z = people[actor]!.z;
      out.heading = 0;
      return true;
    },
    upright: (car) => people[car]!.up,
    handsOf: (car, { at, turn }) => {
      at.set(people[car]!.x, HANDS_UP, people[car]!.z + HANDS_AHEAD);
      turn.identity();
      return true;
    },
    yawOf: () => 0,
    slotOf: (car) => 10 + car,
    holdLoad: (slot, held) => void (held ? laden.add(slot) : laden.delete(slot)),
    wallBetween: () => wall.up,
    sendAct: (kind, arg, eye, dir, name) => {
      const act = new Act();
      Object.assign(act, { kind, arg, eyeX: eye.x, eyeY: eye.y, eyeZ: eye.z, dirX: dir.x, dirY: dir.y, dirZ: dir.z });
      if (name) Object.assign(act.named, name);
      acts.push(act);
    },
  });
  return { own, loads, moved, knocked, bodies, flights, laden, acts, carry, told };
}

/** A host and two guests, each a metre from the first bin. */
function room() {
  const people: People = [HOST, GUEST, OTHER].map(() => ({ x: 0, z: -1, up: true }));
  const wall = { up: false };
  const [host, guest, other] = [machine(HOST, people, wall), machine(GUEST, people, wall), machine(OTHER, people, wall)];
  const guests = [guest, other];
  const all = [host, ...guests];
  /** The guests' acts reach the host, and his table reaches them as it does on the wire. */
  const talk = (): void => {
    for (const { own, acts } of guests) for (const act of acts.splice(0)) host.loads.hear(own, act);
    const w = new Writer();
    host.moved.write(w);
    const bytes = w.done().slice();
    for (const { moved, knocked } of guests) {
      moved.copy(readMovedProps(new Reader().reset(bytes)));
      knocked.clear();
      for (const index of host.knocked) knocked.add(index);
    }
  };
  const run = (seconds: number): void => {
    for (let f = 0; f < Math.round(seconds / FRAME); f++) for (const { loads } of all) loads.frame(FRAME);
  };
  /** The first guest has the bin in his hands, on every machine. */
  const guestHolds = (): void => {
    guest.loads.ask(BIN);
    talk();
    guest.loads.take(BIN);
    run(0.5);
  };
  return { people, wall, host, guest, other, all, talk, run, guestHolds };
}

const AHEAD = new THREE.Vector3(0, HANDS_UP, -1 + HANDS_AHEAD);

describe("given a host and two guests by a litter bin", () => {
  it("when both guests reach for it, then the first to be heard has it on every machine, the second is refused, then and once it is in the first one's hands, and it is where those are", () => {
    const r = room();
    r.guest.loads.ask(BIN);
    expect(r.guest.loads.given(), "in his hands before the host has said so").toBe(-1);
    r.other.loads.ask(BIN);
    r.talk();
    r.run(0.5);
    expect(fieldOff({ first: r.guest.loads.given(), second: r.other.loads.given() }, { first: BIN, second: -1 }), "in whose hands").toBeUndefined();
    // Before a frame is drawn the bin has no place he could reach; now it has, and only its holder refuses him.
    r.other.loads.ask(BIN);
    r.talk();
    r.run(0.5);
    expect(fieldOff({ first: r.guest.loads.given(), second: r.other.loads.given() }, { first: BIN, second: -1 }), "in whose hands once the second has reached again").toBeUndefined();
    expect([r.guest.loads.taken(BIN), r.other.loads.taken(BIN), r.host.loads.taken(BIN)], "another player's: to the first, the second, the host").toEqual([false, true, true]);
    for (const side of [r.host, r.other]) {
      expect(side.bodies.get(BIN)!.at.distanceTo(AHEAD), "from the first one's hands (m)").toBeLessThan(1e-6);
      expect(fieldOff({ count: side.laden.size, his: side.laden.has(10 + GUEST) }, { count: 1, his: true }), "bodies with their arms out").toBeUndefined();
    }
  });

  it("when a guest with a bin in his hands leaves the room, then he holds it still, as the only player there is", () => {
    const r = room();
    r.guestHolds();
    r.guest.carry.index = BIN;
    expect(r.guest.moved.heldBy(GUEST), "control: the table's row of it").toBe(0);
    r.guest.loads.leaveRoom();
    expect(r.guest.moved.who[0], "whose hands the table has it in").toBe(HOST);
  });

  const refusals: { it: string; index: number; stage: (r: Staged) => void }[] = [
    { it: "he is 5 m from it", index: BIN, stage: (r) => void (r.people[GUEST]!.z = -5) },
    { it: "he lies on the ground", index: BIN, stage: (r) => void (r.people[GUEST]!.up = false) },
    { it: "a wall is between", index: BIN, stage: (r) => void (r.wall.up = true) },
    { it: "it is a bench", index: BENCH, stage: () => {} },
    { it: "the street has no such thing", index: 900, stage: () => {} },
    { it: "he has another in his hands", index: FAR_BIN, stage: (r) => {
      r.guestHolds();
      r.people[GUEST]!.x = 20;
    } },
  ];
  for (const { it: what, index, stage } of refusals) {
    it(`when a guest reaches for it and ${what}, then the host gives him nothing more`, () => {
      const r = room();
      stage(r);
      r.guest.loads.ask(index);
      r.talk();
      expect(r.host.moved.find(index), "its row in the host's table").toBe(-1);
      expect(r.host.knocked.has(index), "off its spot").toBe(false);
    });
  }
});

describe("given a guest with a litter bin in his hands", () => {
  it("when he throws it, then it leaves his hands on the host's and the other guest's machine once, at 8 m/s along his facing, and his own is left to fly", () => {
    const r = room();
    r.guestHolds();
    r.guest.loads.left(BIN, LET_GO.throw, AHEAD, 0, new THREE.Vector3(0, 2, 8));
    expect(r.guest.loads.given(), "in his hands before the host has heard").toBe(-1);
    r.talk();
    r.run(1);
    for (const side of [r.host, r.other]) {
      expect(side.flights.length, "times it was let go of").toBe(1);
      const { index, slot } = side.flights[0]!;
      expect(fieldOff({ index, slot }, { index: BIN, slot: 10 + GUEST }), "which, and whose body it leaves").toBeUndefined();
      expect(side.flights[0]!.v, "its velocity (m/s)").toEqual([0, 2, 8]);
      expect(side.laden.size, "bodies with their arms out").toBe(0);
    }
    expect(r.guest.flights.length, "times the table let go of his own").toBe(0);
  });

  it("when he puts it down, then it slides to that spot on the other machines and none throws it", () => {
    const r = room();
    r.guestHolds();
    const down = new THREE.Vector3(0, 0.48, -0.3);
    r.guest.loads.left(BIN, LET_GO.stand, down, 0, new THREE.Vector3());
    r.talk();
    r.run(1);
    for (const side of [r.host, r.other]) {
      expect(side.bodies.get(BIN)!.at.distanceTo(down), "from the spot (m)").toBeLessThan(0.01);
      expect(side.flights.at(-1)!.v, "let go of there at (m/s)").toEqual([0, 0, 0]);
    }
    expect(r.host.moved.who[0], "the host's row").toBe(MOVED.rest);
  });

  it("when he says he lets go of it 40 m away, then it falls from where the host has his hands", () => {
    const r = room();
    r.guestHolds();
    r.guest.loads.left(BIN, LET_GO.throw, new THREE.Vector3(40, 1, 0), 0, new THREE.Vector3(0, 2, 8));
    r.talk();
    expect(Math.hypot(r.host.moved.pose[0]! - AHEAD.x, r.host.moved.pose[2]! - AHEAD.z), "from his hands (m)").toBeLessThan(1e-3);
    expect(Array.from(r.host.moved.vel.subarray(0, 3)), "its velocity (m/s)").toEqual([0, 0, 0]);
  });

  for (const [dirX, dirZ] of [[0, 0], [1, 1]] as const) {
    it(`when he says he throws it along (${dirX}, ${dirZ}), which is no direction, then it falls from his hands at no speed`, () => {
      const r = room();
      r.guestHolds();
      const act = new Act();
      Object.assign(act, { kind: ACT.letGo, arg: LET_GO.throw, eyeX: AHEAD.x, eyeY: AHEAD.y, eyeZ: AHEAD.z, dirX, dirZ });
      r.host.loads.hear(GUEST, act);
      expect(r.host.moved.who[0], "control: it has left his hands").toBe(MOVED.loose);
      expect(Array.from(r.host.moved.vel.subarray(0, 3)), "its velocity (m/s)").toEqual([0, 0, 0]);
    });
  }

  it("when he says he puts it down 2 m under the street, then it stands on the street", () => {
    const r = room();
    r.guestHolds();
    r.guest.loads.left(BIN, LET_GO.stand, new THREE.Vector3(0, -2, -0.3), 0, new THREE.Vector3());
    r.talk();
    expect(r.host.moved.who[0], "control: put down there, not fallen").toBe(MOVED.rest);
    expect(r.host.moved.pose[1], "its middle over the street (m)").toBeCloseTo(BIN_HALF, 5);
  });

  it("when he lets go of it and takes it again before the host answers, then he has it once the host says so", () => {
    const r = room();
    r.guestHolds();
    r.guest.loads.left(BIN, LET_GO.drop, AHEAD, 0, new THREE.Vector3());
    r.guest.loads.ask(BIN);
    expect(r.guest.loads.given(), "before the answer").toBe(-1);
    r.talk();
    expect(r.guest.loads.given(), "after it").toBe(BIN);
  });

  it("when he puts it down and another picks it up before he hears of either, then the other's throw leaves his hands on this one's machine too", () => {
    const r = room();
    r.guestHolds();
    r.guest.loads.left(BIN, LET_GO.stand, AHEAD, 0, new THREE.Vector3());
    r.other.loads.ask(BIN);
    r.talk();
    r.other.loads.take(BIN);
    r.run(0.5);
    expect(r.host.moved.heldBy(OTHER), "control: the other has it").toBe(0);
    r.other.loads.left(BIN, LET_GO.throw, AHEAD, 0, new THREE.Vector3(0, 2, 8));
    r.talk();
    r.run(0.1);
    expect(r.guest.flights.length, "times it was let go of on the first one's machine").toBe(1);
  });

  it("when the props are reset while he holds it and it is knocked over later, then the host tells where it came to rest", () => {
    const r = room();
    r.guestHolds();
    r.host.knocked.clear();
    r.host.bodies.clear();
    r.run(FRAME);
    r.host.knocked.add(BIN);
    r.host.bodies.set(BIN, { at: new THREE.Vector3(0, 0.3, 3), still: true });
    r.run(0.5);
    expect(r.host.moved.find(BIN), "its row in the host's table").toBe(0);
    // On the other guest's machine it was in somebody else's hands when the props were reset.
    r.other.bodies.clear();
    r.talk();
    r.run(FRAME);
    expect(r.other.bodies.get(BIN)?.at.z, "where it lies on the other guest's machine (m)").toBeCloseTo(3, 2);
  });

  it("when he lets go and reaches again and again within one frame, then he is given it once more, and again only a quarter second later", () => {
    const r = room();
    r.guestHolds();
    const before = r.host.told.times;
    for (let again = 0; again < 20; again++) {
      r.guest.loads.left(BIN, LET_GO.drop, AHEAD, 0, new THREE.Vector3());
      r.guest.loads.ask(BIN);
      r.talk();
    }
    expect(r.host.told.times - before, "times the table was told: let go, given, let go").toBe(3);
    r.run(0.3);
    r.guest.loads.ask(BIN);
    r.talk();
    expect(r.guest.loads.given(), "in his hands").toBe(BIN);
  });

  it("when he falls, is seated or goes silent, then the host lets it fall from his hands and it is anybody's", () => {
    const r = room();
    r.guestHolds();
    r.people[GUEST]!.up = false;
    r.run(FRAME);
    r.talk();
    expect(r.host.moved.who[0], "the host's row").toBe(MOVED.loose);
    expect(r.guest.loads.given(), "in his hands").toBe(-1);
    r.other.loads.ask(BIN);
    r.talk();
    expect(r.other.loads.given(), "in the other guest's hands").toBe(BIN);
  });
});

describe("given a bin that came to rest away from its spot", () => {
  /** It lies still at z = 6 at the host. */
  function rested() {
    const r = room();
    r.guestHolds();
    r.guest.loads.left(BIN, LET_GO.throw, AHEAD, 0, new THREE.Vector3(0, 2, 8));
    r.talk();
    r.run(0.1);
    Object.assign(r.host.bodies.get(BIN)!, { at: new THREE.Vector3(0, 0.3, 6), still: true });
    r.run(0.5);
    return r;
  }

  it("when a guest's copy lies 3 m from the host's, then it slides there in half a second; one 0.3 m from it stays", () => {
    const r = rested();
    // The thrower's own copy: his hands had it (`OnFootCarry`), which this room has not.
    r.guest.bodies.set(BIN, { at: new THREE.Vector3(0, 0.3, 3), still: true });
    Object.assign(r.other.bodies.get(BIN)!, { at: new THREE.Vector3(0, 0.3, 5.7), still: true });
    r.talk();
    r.run(0.5);
    expect(r.guest.bodies.get(BIN)!.at.z, "the one astray (m)").toBeCloseTo(6, 2);
    expect(r.other.bodies.get(BIN)!.at.z, "the one near enough (m)").toBe(5.7);
  });

  it("when a guest joins now, then it lies there on his machine in the first frame", () => {
    const r = rested();
    r.other.bodies.clear();
    r.talk();
    r.run(FRAME);
    expect(r.other.bodies.get(BIN)?.at.z, "where it lies (m)").toBeCloseTo(6, 2);
  });

  it("when nothing moves it, then the host tells nobody; when the room is reset, its row goes and the guests are told", () => {
    const r = rested();
    const before = r.host.told.times;
    r.run(2);
    expect(r.host.told.times, "told while it lay still").toBe(before);
    r.host.knocked.clear();
    r.run(FRAME);
    expect(fieldOff({ rows: r.host.moved.count, told: r.host.told.times }, { rows: 0, told: before + 1 }), "after the reset").toBeUndefined();
  });
});

describe("given a guest who carries a bin about", () => {
  it("when 600 frames are drawn on the other machines, then the loads' own work, the physics aside, allocates under 8 KB", () => {
    const r = room();
    r.guestHolds();
    const frames = (): void => {
      for (let f = 0; f < 600; f++) {
        r.host.loads.frame(FRAME);
        r.other.loads.frame(FRAME);
      }
    };
    for (let warm = 0; warm < 200; warm++) frames();
    expect(untilQuiet(() => allocatedBytes(frames), 8192), "bytes").toBeLessThanOrEqual(8192);
    expect(r.host.moved.heldBy(GUEST), "control: he holds it throughout").toBe(0);
  });
});

describe("given two bins that lie at rest in the dummies' real world", () => {
  /** The host's machine once both are in his table. */
  async function atRest() {
    const spots = [60, 70].map((z) => ({ prefab: PREFAB.litterBin, x: 60, z, yaw: 0, scale: 1 }));
    const track = new Track(parseTrack(square({ props: spots })));
    const props = placeProps(track);
    const ragdolls = await loadedRagdolls();
    setGround(track.ground());
    ragdolls.setCourse(track, props, null);
    const step = (): void => ragdolls.update(FRAME, [], true, false, null);
    step();
    const host = machine(HOST, [{ x: 0, z: 0, up: true }], { up: false }, { ragdolls, props });
    for (const [index, { prefab }] of props.entries()) {
      if (prefab !== PREFAB.litterBin) continue;
      host.knocked.add(index);
      ragdolls.knockProp(index, -1, 0, 1, 2);
    }
    for (let f = 0; f < 10 * FRAME_HZ && host.moved.count < 2; f++) {
      step();
      host.loads.frame(FRAME);
    }
    return { host, ragdolls };
  }

  it("when 600 frames are drawn, then they allocate under 8 KB", async () => {
    const { host, ragdolls } = await atRest();
    try {
      expect(host.moved.count, "control: bins at rest in the table").toBe(2);
      const frames = (): void => {
        for (let f = 0; f < 600; f++) host.loads.frame(FRAME);
      };
      for (let warm = 0; warm < 50; warm++) frames();
      expect(untilQuiet(() => allocatedBytes(frames), 8192), "bytes").toBeLessThanOrEqual(8192);
    } finally {
      ragdolls.dispose();
      setGround(null);
    }
  });
});

describe("given an act that is about no load", () => {
  it("when the loads hear it, then they leave it to the rest", () => {
    const r = room();
    const punch = new Act();
    punch.kind = ACT.punch;
    expect(r.host.loads.hear(GUEST, punch)).toBe(false);
  });
});
