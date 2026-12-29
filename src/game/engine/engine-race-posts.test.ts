import { afterEach, describe, expect, it } from "vitest";
import { hypot2 } from "../kernel/physics-core.js";
import type { HighlightClip } from "../match/highlights.ts";
import { Reader, Writer } from "../net/codec.ts";
import { LEAN_ROW, MAX_LEANS, readCourseKey } from "../net/course-key.ts";
import { MovedProps } from "../net/moved-props.ts";
import { PREFAB } from "../world/constants.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-course.ts";
import { propColliders, type PropCollider } from "../world/placements.ts";
import { makeWorld, type World } from "../world/race-world.test-util.ts";
import { setGround } from "../world/ground.ts";
import { armSolids } from "../world/surfaces.ts";
import { blankPoint, blankProjection, pointOn, type Track } from "../world/track.ts";
import { agreement, recordField } from "./replay-fidelity.test-util.ts";

/** The lamp post of `w`'s course with the most room round it: nothing but the lamp takes a hit there. */
function loneLamp(w: World): PropCollider {
  const colliders = propColliders(w.race["placed"]);
  const room = (c: PropCollider): number => Math.min(...colliders.filter((o) => o.index !== c.index).map((o) => hypot2(o.x - c.x, o.z - c.z) - o.r));
  return colliders.filter((c) => c.prefab === "lamp").reduce((best, c) => (room(c) > room(best) ? c : best));
}

/** Prop `index`'s bit alone in a keyframe's knocked bits. */
function bitOf(w: World, index: number): Uint8Array {
  const bits = new Uint8Array((w.race["knocked"].length + 7) >> 3);
  bits[index >> 3] = 1 << (index & 7);
  return bits;
}

afterEach(() => {
  setGround(null);
  armSolids(null);
});

describe("given the oval in play and one of its lamp posts", () => {
  it("when a record says the lamp is broken, then neither the drivers' way nor the cameras' sight has it; when the props are reset, then both have it again", () => {
    const w = makeWorld();
    w.race.showLobby("oval");
    const lamp = loneLamp(w);
    const at = propColliders(w.race["placed"]).findIndex((c) => c.index === lamp.index);
    const has = (): boolean[] => [w.race.courseObstacles()!.blocked(lamp.x, lamp.z), w.race.courseSight()!.occ[at]!.y0 < lamp.top];
    expect(has(), "standing: the way, the sight").toEqual([true, true]);
    w.race.knockTo(bitOf(w, lamp.index));
    expect(has(), "broken: the way, the sight").toEqual([false, false]);
    w.race.resetProps();
    expect(has(), "reset: the way, the sight").toEqual([true, true]);
  });

  it("when a record says it leans, then it leans so here, and the record of a broken post, of no post and of no prop at all leans nothing", () => {
    const w = makeWorld();
    w.race.showLobby("oval");
    const lamp = loneLamp(w);
    const posts = w.race["solids"].posts!;
    const slot = posts.slotOf(lamp.index);
    const other = posts.prop[slot === 0 ? 1 : 0]!;
    const notPost = w.race["placed"].findIndex((_, index) => posts.slotOf(index) < 0);
    w.race.knockTo(bitOf(w, other));
    w.race.leanTo(Float32Array.of(lamp.index, 0.25, 0, 0.3, other, 0.25, 0, 0.3, notPost, 0.25, 0, 0.3, 65535, 0.25, 0, 0.3));
    expect(posts.lean(slot), "its lean (rad)").toBeCloseTo(0.25, 6);
    expect(posts.bent[slot], "its bending (rad)").toBeCloseTo(0.3, 6);
    expect(Array.from({ length: posts.count }, (_, k) => k).filter((k) => posts.leans(k)).length, "posts that lean").toBe(1);
    w.race.resetProps();
    expect(posts.leans(slot), "leaning after a reset").toBe(false);
  });
});

describe("given a guest's oval whose lamp post is off its spot or leans", () => {
  // mutation: sed -i 's/^    else if (slot < 0 || !solids.posts!.leans(slot)) return;/    else return;/' src/game/engine/engine-race-field.ts
  it("when the host's props are heard with that post standing upright, then it alone stands upright here, solid, and the other that is down there is left", () => {
    const w = makeWorld();
    w.race.showLobby("oval");
    const lamp = loneLamp(w);
    const posts = w.race["solids"].posts!;
    const slot = posts.slotOf(lamp.index);
    const other = posts.prop[slot === 0 ? 1 : 0]!;
    const mended: string[] = [];
    w.onMend = (index, swing) => void mended.push(`${index} ${swing}`);
    const upright = { knocked: bitOf(w, other), leans: new Float32Array(0) };
    const broken = { ...upright, knocked: bitOf(w, other).map((bits, at) => bits | bitOf(w, lamp.index)[at]!) };
    w.race.hearProps({ ...upright, leans: Float32Array.of(lamp.index, 0.25, 0, 0.25) });
    expect(posts.leans(slot), "a lean heard").toBe(true);
    w.race.hearProps(upright, undefined, true);
    expect(posts.leans(slot), "it leans there no more").toBe(false);
    w.race.hearProps(broken);
    expect(w.race.courseObstacles()!.blocked(lamp.x, lamp.z), "in the way, broken").toBe(false);
    w.race.hearProps(broken);
    w.race.hearProps(upright);
    expect(w.race.courseObstacles()!.blocked(lamp.x, lamp.z), "in the way, standing again").toBe(true);
    expect([w.race.propKnocked(lamp.index), w.race.propKnocked(other)], "off their spots: the lamp, the other").toEqual([false, true]);
    expect(mended.join(), "stood up, and whether it swung").toBe(`${lamp.index} true,${lamp.index} false`);
  });
});

describe("given a guest's open world and a host's message that two bins are off their spots, one of them in the table of moved ones", () => {
  /** The message heard: its two bins, and the props that flew off here. */
  function heard() {
    const w = makeWorld();
    w.race.showLobby(OPENWORLD_ID);
    const flown: number[] = [];
    w.onKnock = (index) => void flown.push(index);
    const [held, struck] = [...w.race["placed"].entries()].filter(([, prop]) => prop.prefab === PREFAB.litterBin).map(([index]) => index);
    const knocked = bitOf(w, held!);
    knocked[struck! >> 3]! |= 1 << (struck! & 7);
    const moved = new MovedProps();
    moved.who[moved.add(held!)] = 2;
    w.race.hearProps({ knocked, leans: new Float32Array(0) }, moved);
    return { w, held: held!, struck: struck!, flown };
  }

  it("when it is heard, then both are off their spots, only the one not in the table topples, and the table says whose hands have the other", () => {
    const { w, held, struck, flown } = heard();
    expect([w.race.propKnocked(held), w.race.propKnocked(struck)], "off their spots").toEqual([true, true]);
    expect(flown.length, "props that flew").toBe(1);
    expect(flown[0], "the one that flew").toBe(struck);
    expect(w.race.moved.heldBy(2), "the row player 2 holds").toBe(0);
  });

  it("when a highlight clip puts the props back, then the table is kept; when the lobby is reset or another course is loaded, then it is empty", () => {
    const { w } = heard();
    w.race.resetProps();
    expect(w.race.moved.count, "rows after a clip").toBe(1);
    w.race.reset();
    expect(w.race.moved.count, "rows after a reset").toBe(0);
    w.race.moved.add(3);
    w.race.showLobby("oval");
    expect(w.race.moved.count, "rows on another course").toBe(0);
  });
});

describe("given a guest's open world with more posts leaning than a message holds", () => {
  it("when the host's props are heard, their list full and some that lean here not on it, then none stands up and each leans on", () => {
    const w = makeWorld();
    w.race.showLobby(OPENWORLD_ID);
    const posts = w.race["solids"].posts!;
    const rows: number[] = [];
    for (let slot = 0; slot < MAX_LEANS + 1; slot++) rows.push(posts.prop[slot]!, 0.2, 0, 0.2);
    w.race.leanTo(Float32Array.from(rows));
    const wire = new Writer();
    w.race.writeProps(wire);
    const key = readCourseKey(new Reader().reset(wire.done()));
    expect(key.leans.length / LEAN_ROW, "control: posts in the message").toBe(MAX_LEANS);
    w.race.hearProps(key);
    expect(Array.from({ length: posts.count }, (_, slot) => slot).filter((slot) => posts.leans(slot)).length, "posts that lean").toBe(MAX_LEANS + 1);
  });
});

describe("given an oval race in which a racer has leaned a lamp post and, seconds later, breaks it at the same speed on the way into a head-on", () => {
  /** Frames after which the car is driven at the lamp (the start's countdown is over), and then again: past the clip's pre-roll, so its first keyframe holds the lean. */
  const LEAN_FRAME = 5 * 60;
  const BREAK_FRAME = LEAN_FRAME + 5 * 60;
  /** The most frames run after that for the crash's clip to be kept. */
  const CRASH_FRAMES = 20 * 60;
  /** How far (m) before the lamp the car starts both times (its nose just short of it, so no brake its driver takes counts), and its speed (m/s): one hit leans it, the same again would only lean one that stood upright. */
  const RUN_UP = 2.5;
  const SPEED = 9;
  /** The car met beyond the lamp: how far (m; near, so the head-on is at the lamp, yet its nose comes there after the lamp broke), and how fast (m/s) it comes. */
  const BEYOND = 6;
  const ONCOMING = 22;

  it("when the crash's clip is replayed, then the lamp leans and breaks there as it did and every car is where the live sim had it at every step", () => {
    const w = makeWorld();
    w.skin = false;
    w.race.enter();
    let frame = 0;
    let slot = -1;
    let index = -1;
    let leant = 0;
    let crashAt = Infinity;
    let met = "never met";
    w.onPairContact = (a, b) => {
      if (crashAt !== Infinity && met === "never met" && a === 0 && b === 2) met = `met at ${w.cars[0]!.speed.toFixed(1)} and ${w.cars[2]!.speed.toFixed(1)} m/s`;
    };
    /** Whether a clip shows the crash: car 0 in it, its first impact after the second hit's start and its start before. */
    const ofCrash = (clip: HighlightClip): boolean => clip.cars.some((c) => c.slot === 0) && clip.t0 <= crashAt && clip.t0 + clip.firstImpact >= crashAt;
    const heading = { x: 0, z: 0, tx: 0, tz: 0, roadX: 0, roadZ: 0 };
    const spot = (car: number, along: number, turned: boolean, speed: number): void => w.cars[car]!.spawnFacing(heading.x + heading.tx * along, heading.z + heading.tz * along, Math.atan2(heading.tx, heading.tz) + (turned ? Math.PI : 0), speed);
    const recs = recordField(w, {
      options: { trackId: "oval", laps: 3, aiCount: 5, noReset: true, aggression: 0, police: false, spectate: true },
      seed: 1,
      before: () => {
        frame++;
        if (frame === LEAN_FRAME) {
          const lamp = loneLamp(w);
          const track: Track = w.race["track"]!;
          const pt = pointOn(track.path, track.project(lamp.x, lamp.z, -1, blankProjection()).s, blankPoint());
          Object.assign(heading, { x: lamp.x, z: lamp.z, tx: pt.tx, tz: pt.tz, roadX: pt.x, roadZ: pt.z });
          index = lamp.index;
          slot = w.race["solids"].posts!.slotOf(index);
          spot(0, -RUN_UP, false, SPEED);
        }
        // Back on the road once the lamp leans: left there, its driver would shove at the lamp until the second hit.
        if (frame === LEAN_FRAME + 60) w.cars[0]!.spawnFacing(heading.roadX, heading.roadZ, Math.atan2(heading.tx, heading.tz), 0);
        if (frame !== BREAK_FRAME) return;
        leant = w.race["solids"].posts!.lean(slot);
        w.race.recorder.ledger.clear();
        crashAt = w.race.recorder.now;
        spot(0, -RUN_UP, false, SPEED);
        spot(2, BEYOND, true, ONCOMING);
      },
      done: () => w.race.recorder.ledger.kept.some(ofCrash),
      maxFrames: BREAK_FRAME + CRASH_FRAMES,
    });
    expect(leant, "control: the first hit leaned it (rad)").toBeGreaterThan(0.2);
    expect(w.race.propKnocked(index), "control: the second hit broke it").toBe(true);
    const rec = recs.find((r) => ofCrash(r.clip))!;
    expect(rec, `control: a clip of the crash among those kept (from ${recs.map((r) => r.clip.t0.toFixed(1)).join(", ")} s, the crash at ${crashAt.toFixed(1)} s; cars 0 and 2 ${met})`).toBeDefined();
    const posts = w.race["solids"].posts!;
    let atStart = -1;
    const restored = rec.scene.leans!;
    rec.scene.leans = (leans) => {
      restored(leans);
      atStart = posts.lean(slot);
    };
    const a = agreement(rec, () => w.race.resetProps());
    expect(atStart, "its lean as the clip starts (rad)").toBe(leant);
    expect(w.race.propKnocked(index), "broken in the replay").toBe(true);
    expect([a.pose.max, a.vel.max, a.crush.max, a.wreckMismatch], "how far a car strays (m, m/s, m, wreck flags)").toEqual([0, 0, 0, 0]);
  });
});
