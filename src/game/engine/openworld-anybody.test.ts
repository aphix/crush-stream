import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { birthDayFor } from "../ai/civilians/civilian-ages.ts";
import { dayOf, tickAt } from "../ai/civilians/civilian-clock.ts";
import { DECISION_HZ, EVENT_LEAD_TICKS, FLAG, HOSPITAL_TICKS, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, STREAM, WOUND_DEATH_CHANCE } from "../ai/civilians/civilian-constants.ts";
import { carAtWalker, FRAME_SECONDS, newCrowd, shownResident, stepUntilShown } from "../ai/civilians/civilian-crowd.test-util.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { residentDraws } from "../ai/civilians/civilian-draws.ts";
import { buildFixtureMap } from "../ai/civilians/civilian-graph.test-util.ts";
import { chestMet, LookRay } from "../ai/civilians/civilian-look.ts";
import { isDownAt } from "../ai/civilians/civilian-state.ts";
import { chestOver, sizeOf } from "../ai/civilians/crowd-poses.ts";
import { putOnStreet, whelp } from "../ai/civilians/dog-homes.ts";
import { NOBODY } from "../ai/civilians/dog-table.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import type { RagdollSystem } from "../present/engine-ragdoll.ts";
import { flatSystem } from "../present/ragdoll-throws.test-util.ts";
import { blankStrike, felled, FIGURE_KG, type FigureStrike } from "../scenes/figure-strike.ts";
import { FIST } from "../world/openworld/held-items.ts";
import { OpenWorldBodies } from "./openworld-bodies.ts";
import { RagdollBodyHost } from "./ragdoll-body-host.ts";

/** Whatever a car, the hook, a fist, a bullet or a throw meets in the street, and how it comes back: one way for a small child, a grown-up, a cat, a dog that is a resident and a dog of the table. */

const map = buildFixtureMap();
const SEEDS = [1, 2, 3] as const;
const TABLE_DOG = 0;
const SHOT_FROM = 20;
const SHOT_WITHIN = 0.35;
const SHOT_SPEED = 6;
const LIFTED = 1.5;
const _torso = { x: 0, y: 0, z: 0 };

type Out = { crowd: CivilianCrowd; who: number; seconds: number };

/** A host's crowd with a person of `age` out in the street. */
function personOf(age: number, seed: number): Out {
  const crowd = newCrowd(map, undefined, seed);
  let seconds = stepUntilShown(crowd);
  const who = shownResident(crowd);
  crowd.state.ints[who * RESIDENT_INT_STRIDE + RESIDENT_INT.birthDay] = birthDayFor(age, dayOf(tickAt(seconds), crowd.state.startHour));
  crowd.step((seconds += FRAME_SECONDS), [], true);
  return { crowd, who, seconds };
}

/** A host's crowd with an animal of `species` that is a resident out. */
function animalOf(species: number, seed: number): Out {
  const crowd = newCrowd(map, undefined, seed);
  let seconds = stepUntilShown(crowd);
  while (shownResident(crowd, species) < 0 && seconds < 3600) crowd.step((seconds += 0.5), [], true);
  return { crowd, who: shownResident(crowd, species), seconds };
}

/** A host's crowd with a stray of the table out. */
function strayOut(seed: number): Out {
  const crowd = newCrowd(map, undefined, seed);
  let seconds = stepUntilShown(crowd);
  whelp(crowd.state, TABLE_DOG);
  putOnStreet(crowd.state, TABLE_DOG, 0, tickAt(seconds));
  crowd.step((seconds += FRAME_SECONDS), [], true);
  return { crowd, who: crowd.poses.count + TABLE_DOG, seconds };
}

const WHO: readonly { name: string; out: (seed: number) => Out }[] = [
  { name: "a child of 4", out: (seed) => personOf(4, seed) },
  { name: "a grown-up", out: (seed) => personOf(30, seed) },
  { name: "a cat", out: (seed) => animalOf(SPECIES.cat, seed) },
  { name: "a dog of the rows", out: (seed) => animalOf(SPECIES.dog, seed) },
  { name: "a dog of the table", out: strayOut },
];

/** What is left once `who` is knocked down at crowd second `struck`: hidden and lying by the rows, for a hospital's stay, and then well again or gone by the one draw. */
function comesBack({ crowd, who }: Out, struck: number): void {
  const { state } = crowd;
  expect(crowd.poses.shown[who], "drawn on its feet").toBe(0);
  crowd.step(struck + 1 + EVENT_LEAD_TICKS / DECISION_HZ, [], true);
  expect(isDownAt(state, who, { x: 0, z: 0 }), "down by the rows").toBe(true);
  const hurt = tickAt(struck);
  expect(Math.abs(state.hiddenUntilTick[who]! - hurt - HOSPITAL_TICKS), "off the street for a hospital's stay (ticks off)").toBeLessThanOrEqual(1);
  const dies = residentDraws(state.seed, who, STREAM.wound, state.hiddenFromTick[who]!)() < WOUND_DEATH_CHANCE;
  crowd.skipThrough(struck + (HOSPITAL_TICKS + 2 * EVENT_LEAD_TICKS) / DECISION_HZ + 1);
  const dog = who - state.capacity;
  const base = who * RESIDENT_INT_STRIDE;
  const isThere = dog >= 0 ? state.dogs.isDog(dog) : state.ints[base + RESIDENT_INT.alive] === 1 && (state.ints[base + RESIDENT_INT.flags]! & FLAG.hurt) === 0;
  expect(isDownAt(state, who, { x: 0, z: 0 }) && isThere, "still down").toBe(false);
  // The slot of one that died may have somebody new in it by now.
  if (!dies) expect(isThere, "well again").toBe(true);
}

let sys: RagdollSystem | null = null;
afterEach(() => {
  sys?.dispose();
  sys = null;
});

/** A body stood by the hook for `who`, in the dummies' own world on open ground; `run` steps both, the crowd standing still. */
async function onTheHook(out: Out): Promise<{ world: RagdollSystem; bodies: OpenWorldBodies; slot: number; run: (seconds: number, until?: () => boolean) => void }> {
  const { crowd, who } = out;
  const { poses } = crowd;
  const world = (sys = await flatSystem());
  const bodies = new OpenWorldBodies(new RagdollBodyHost(() => world), [], poses.bodies, 3);
  const spot = { x: poses.x[who]!, z: poses.z[who]! };
  // Standing about on open ground, whatever it was at.
  poses.speed[who] = 0;
  poses.feetY[who] = 0;
  poses.activity[who] = ACTIVITY.none;
  const slot = bodies.stand(poses, who, spot.x, spot.z);
  let seconds = 0;
  const run = (length: number, until = (): boolean => false): void => {
    for (let frame = 0; frame < length / FRAME_SECONDS && !until(); frame++) {
      poses.x[who] = spot.x;
      poses.z[who] = spot.z;
      bodies.step(poses, spot.x, spot.z, (seconds += FRAME_SECONDS), FRAME_SECONDS);
      world.update(FRAME_SECONDS, [], true, true, null);
    }
  };
  return { world, bodies, slot, run };
}

/** How far (m) the body of `who` is from its spot. */
function lagOf(bodies: OpenWorldBodies, { crowd, who }: Out, from: { x: number; z: number }): number {
  expect(bodies.torsoOf(who, _torso), `a body stands for ${who} of ${crowd.poses.bodies}`).toBe(true);
  return hypot2(_torso.x - from.x, _torso.z - from.z);
}

describe.each(SEEDS.flatMap((seed) => WHO.map(({ name, out }) => ({ name, seed, out: () => out(seed) }))))("given $name out in the street of city $seed", ({ out }) => {
  // mutation: sed -i 's/^      for (let resident = 0; resident < bodies; resident++) {/      for (let resident = 0; resident < bodies; resident++) { if (sizeOf(this.poses, resident) < 1) continue;/' src/game/ai/civilians/civilian-crowd.ts
  it("when a car comes at 14 m/s, then it is thrown once, lies, is taken off for a hospital's stay, and comes back or does not by the one draw", () => {
    const it = out();
    const { crowd, who } = it;
    const { car, place } = carAtWalker(crowd, who, 6, 14);
    const strikes: FigureStrike[] = [];
    let seconds = it.seconds;
    while (strikes.length === 0 && seconds < it.seconds + 2) {
      seconds += FRAME_SECONDS;
      place(seconds - it.seconds);
      crowd.step(seconds, [car], true);
      strikes.push(...crowd.takeStrikes().filter((strike) => strike.guard === who));
    }
    expect(strikes.length, "times thrown").toBe(1);
    expect(crowd.aftermath["ambulanceDue"][who], "an ambulance is due (s)").toBeLessThan(Infinity);
    comesBack(it, seconds);
  });

  // mutation: sed -i 's/^    const wide = radius \* sizeOf(poses, figure);/    if (sizeOf(poses, figure) < 1) continue; const wide = radius * sizeOf(poses, figure);/' src/game/ai/civilians/civilian-look.ts
  it("when a bullet's level ray comes 20 m along the street at its chest, then it is what the ray meets, and it goes down along the shot and comes back by the same rule", () => {
    const it = out();
    const { crowd, who, seconds } = it;
    const { poses } = crowd;
    const ray = Object.assign(new LookRay(), { eyeX: poses.x[who]! - SHOT_FROM, eyeY: poses.feetY[who]! + chestOver(poses, who), eyeZ: poses.z[who]!, dirX: 1, dirY: 0, dirZ: 0 });
    const others = Uint8Array.from({ length: poses.bodies }, (_, row) => (row === who ? 0 : 1));
    expect(chestMet(poses, poses.bodies, others, ray, SHOT_WITHIN, 2 * SHOT_FROM, { index: -1, along: 0 }).index, "whom the ray meets").toBe(who);
    crowd.shoot(who, seconds, 1, 0, SHOT_SPEED);
    const strike = crowd.takeStrikes().find(({ guard }) => guard === who);
    expect(strike?.vx, "thrown along the shot (m/s)").toBe(SHOT_SPEED);
    comesBack(it, seconds);
  });

  // mutation: sed -i 's/^    for (let resident = 0; resident < this.poses.bodies; resident++) {/    for (let resident = 0; resident < this.poses.bodies; resident++) { if (sizeOf(this.poses, resident) < 1) continue;/' src/game/ai/civilians/civilian-crowd.ts
  it("when a fist lands from a metre off, then the blow is its own, with a body it staggers and keeps its feet, and the one that knocks it out fells it, and it comes back by the same rule", async () => {
    const it = out();
    const { crowd, who, seconds } = it;
    const { x, z, yaw, feetY } = crowd.poses;
    const dirX = detSin(yaw[who]!);
    const dirZ = detCos(yaw[who]!);
    const others = Uint8Array.from({ length: crowd.poses.bodies }, (_, row) => (row === who ? 0 : 1));
    expect(crowd.punchTarget(x[who]! - dirX, feetY[who]!, z[who]! - dirZ, dirX, dirZ, others), "whom the fist meets").toBe(who);
    const { bodies, run } = await onTheHook(it);
    run(0.5);
    expect(bodies.punch(x[who]! - dirX, 0, z[who]! - dirZ, dirX, dirZ, FIST), "whose body takes it").toBe(who);
    run(0.5);
    expect(bodies.standing(who), "on its feet").toBe(true);
    crowd.knockOut(who, seconds, dirX, dirZ);
    expect(crowd.takeStrikes().filter(({ guard }) => guard === who).length, "times felled").toBe(1);
    comesBack(it, seconds);
  });

  // mutation: sed -i 's/^    const half = rig.parts\[k\]!.h;/    const half = PARTS[k]!.h;/' src/game/present/ragdoll-body.ts
  it("when the hook takes it, then a body of its own size and weight stands where it was drawn, and stays on its feet", async () => {
    const it = out();
    const { crowd, who } = it;
    const from = { x: crowd.poses.x[who]!, z: crowd.poses.z[who]! };
    const { world, bodies, slot, run } = await onTheHook(it);
    expect(slot, "a pool slot").toBeGreaterThan(0);
    run(1.5);
    expect(bodies.standing(who), "on its feet").toBe(true);
    expect(lagOf(bodies, it, from), "off its spot (m)").toBeLessThan(0.3);
    const weight = world["dolls"][slot]!.bodies.reduce((kg, part) => kg + part.collider(0).mass(), 0);
    expect(weight / (FIGURE_KG * sizeOf(crowd.poses, who) ** 3), "its weight, to what one of its size has").toBeCloseTo(1, 1);
  });

  // mutation: sed -i 's/^      if (this.downFor\[body\]! > GET_UP_AFTER) this.host.getUp(slot);/      void GET_UP_AFTER;/' src/game/engine/openworld-bodies.ts
  it("when it is thrown at 6 m/s, then its body flies at least 1.5 m, lies on the ground, gets up by itself and is back at its spot within 12 s", async () => {
    const it = out();
    const { crowd, who } = it;
    const from = { x: crowd.poses.x[who]!, z: crowd.poses.z[who]! };
    const { bodies, run } = await onTheHook(it);
    run(1);
    const strike = felled(who, from.x, 0, from.z, 1, 0, blankStrike());
    strike.vx = 6;
    bodies.tumble(crowd.poses, who, from.x, from.z, strike);
    run(1.2);
    expect(lagOf(bodies, it, from), "how far it flew (m)").toBeGreaterThan(1.5);
    expect(bodies.standing(who), "down").toBe(false);
    expect(_torso.y, "its middle over the ground (m)").toBeGreaterThan(0.02);
    expect(bodies.isAstray(who), "in nobody's hand").toBe(true);
    run(12, () => !bodies.isAstray(who));
    expect(bodies.standing(who), "on its feet again").toBe(true);
    expect(lagOf(bodies, it, from), "off its spot (m)").toBeLessThan(3.1);
  });

  // mutation: sed -i '/^      if (kept) this.downFor\[body\] = Math.min(/d' src/game/engine/openworld-bodies.ts
  it("when the hook's rope carries it up and lets go, then it hangs well off the ground, and once down it is on its feet; and what the ambulance takes away is gone", async () => {
    const it = out();
    const { crowd, who } = it;
    const from = { x: crowd.poses.x[who]!, z: crowd.poses.z[who]! };
    const { world, bodies, slot, run } = await onTheHook(it);
    run(0.5);
    expect(world.ropeAttach(0, { kind: "doll", id: slot, at: new THREE.Vector3(from.x, 0.2, from.z).toArray() }, { kind: "world", at: [from.x, 6, from.z] }), "the rope's number").toBeGreaterThan(0);
    world.ropeReel(true);
    run(1);
    world.ropeReel(false);
    // The winch jerks it up: it hangs still before it is let go.
    run(4);
    expect(bodies.torsoOf(who, _torso) && _torso.y, "its middle, carried (m)").toBeGreaterThan(LIFTED);
    expect(bodies.isAstray(who), "in nobody's hand").toBe(true);
    world.ropeCut(0);
    run(15, () => bodies.standing(who));
    expect(bodies.standing(who), "on its feet again").toBe(true);
    expect(bodies.remove(who), "the crew takes it").toBe(true);
    expect(bodies.slotOf(who), "no body left").toBe(NOBODY);
  });
});
