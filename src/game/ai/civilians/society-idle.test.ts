import { describe, expect, it } from "vitest";
import { HELD } from "../../world/openworld/held-items.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { DECISION_HZ, FLAG, NEED, NEED_COUNT, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";
import { LegPose, legPose } from "./civilian-leg.ts";
import { civilianLine } from "./civilian-mood.ts";
import type { CityState } from "./civilian-state.ts";
import { isCrossingBetween } from "./society-crossing.ts";
import { HABITS, PASTIME, pastimeOf } from "./society-idle.ts";

const PEOPLE = 150;
const SEED = 1;
const map = buildOpenWorldMap(layOutLots());

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

describe("given a game day of the city as it is drawn", () => {
  // mutation: sed -i 's/^  const isHeadDown = (flags \& FLAG.headDown) !== 0;/  const isHeadDown = true;/' src/game/ai/civilians/society-phone.ts
  // mutation: sed -i 's/^const READS_WHILE_IT_SNIFFS = 0.4;/const READS_WHILE_IT_SNIFFS = 0;/' src/game/ai/civilians/society-phone.ts
  it("when people read their phones as they walk, then they are slower than their pace, and look up at a kerb and on the road, but for the few who keep their heads down and read on", () => {
    const crowd = newCrowd(map, PEOPLE, SEED);
    const { poses, state } = crowd;
    const pose = new LegPose();
    let reading = 0;
    let onTheRoad = 0;
    let headDown = 0;
    let atFullPace = 0;
    let besideDog = 0;
    for (let tick = 1; tick <= TICKS_PER_GAME_DAY; tick++) {
      crowd.step(tick / DECISION_HZ, [], true);
      for (let person = state.cast.length; person < poses.count; person++) {
        if (poses.shown[person] === 0 || poses.held[person] !== HELD.screen || tick >= intAt(state, person, RESIDENT_INT.arriveTick) || !legPose(state, person, tick / DECISION_HZ, pose)) continue;
        // She stands and reads while her dog sniffs at something.
        if (intAt(state, person, RESIDENT_INT.act) === ACTIVITY.leadDog) {
          besideDog++;
          continue;
        }
        reading++;
        if (pose.waiting || isCrossingBetween(state, pose.from, pose.to)) {
          if ((intAt(state, person, RESIDENT_INT.flags) & FLAG.headDown) !== 0) headDown++;
          else onTheRoad++;
        }
        const row = person * RESIDENT_FLOAT_STRIDE;
        if (state.floats[row + RESIDENT_FLOAT.speed]! > 0.95 * state.floats[row + RESIDENT_FLOAT.pace]!) atFullPace++;
      }
    }
    expect(reading, "moments somebody walks and reads").toBeGreaterThan(1000);
    expect(onTheRoad, "of them at a kerb or on the road, of those who look up").toBe(0);
    expect(headDown, "on the road with their heads down").toBeGreaterThan(0);
    expect(atFullPace, "of them at full pace").toBe(0);
    expect(besideDog, "moments somebody reads while the dog sniffs").toBeGreaterThan(0);
  });

  // mutation: sed -i 's/^  const first = stay.from + SETTLES_TICKS + (resident % OWN_TICKS);/  const first = 0;/; s/^  const every = ROUND_TICKS + ((resident >> 1) % OWN_TICKS);/  const every = ROUND_TICKS;/' src/game/ai/civilians/society-idle.ts
  it("when two stand about at one place, then they hardly ever begin the same thing at the same moment", () => {
    const crowd = newCrowd(map, PEOPLE, SEED);
    const { poses, state } = crowd;
    const before = new Uint8Array(poses.count);
    let begun = 0;
    let together = 0;
    for (let tick = 1; tick <= TICKS_PER_GAME_DAY; tick++) {
      crowd.step(tick / DECISION_HZ, [], true);
      const beginning = new Set<string>();
      for (let person = state.cast.length; person < poses.count; person++) {
        const activity = poses.shown[person] === 1 ? poses.activity[person]! : ACTIVITY.none;
        if (HABITS.has(activity) && before[person] !== activity) {
          const what = `${intAt(state, person, RESIDENT_INT.place)} ${activity}`;
          begun++;
          if (beginning.has(what)) together++;
          beginning.add(what);
        }
        before[person] = activity;
      }
    }
    expect(begun, "habits begun in a day").toBeGreaterThan(150);
    expect(together, "begun by two at one place in one tick").toBeLessThan(begun / 50);
  });
});

describe("given somebody who stands about at noon", () => {
  /** How often in a thousand rounds she takes each pastime, as tired and as strained as asked. */
  function rounds(rest: number, stress: number): Uint32Array {
    const { state } = newCrowd(map, PEOPLE, SEED);
    const person = state.cast.length;
    const base = person * RESIDENT_INT_STRIDE;
    const row = person * RESIDENT_FLOAT_STRIDE;
    const taken = new Uint32Array(Object.keys(PASTIME).length);
    for (let day = 0; day < 1000; day++) {
      const noon = (day + 1) * TICKS_PER_GAME_DAY + ((12 - state.startHour) * TICKS_PER_GAME_DAY) / 24;
      state.ints[base + RESIDENT_INT.legPurpose] = NEED.errand;
      for (const field of [RESIDENT_INT.departTick, RESIDENT_INT.arriveTick, RESIDENT_INT.bodyTick]) state.ints[base + field] = noon;
      state.ints[base + RESIDENT_INT.nextDecisionTick] = noon + 400;
      state.floats.fill(0, row + RESIDENT_FLOAT.needs, row + RESIDENT_FLOAT.needs + NEED_COUNT);
      state.floats[row + RESIDENT_FLOAT.needs + NEED.rest] = rest;
      state.floats[row + RESIDENT_FLOAT.stress] = stress;
      let begun: number = PASTIME.none;
      for (let tick = noon; tick < noon + 20 && begun === PASTIME.none; tick++) begun = pastimeOf(state, person, tick);
      taken[begun]!++;
    }
    return taken;
  }

  // mutation: sed -i 's/ + 0.8 \* needs\[NEED.rest\]! \*\* 2;/;/' src/game/ai/civilians/society-idle.ts
  it("when she is worn out, then she stretches at least twice as often as rested", () => {
    expect(rounds(1, 0)[PASTIME.stretch]!).toBeGreaterThan(2 * rounds(0, 0)[PASTIME.stretch]!);
  });

  // mutation: sed -i 's/^  weights\[PASTIME.none\] = 0.9 - 0.6 \* strain;/  weights[PASTIME.none] = 0.9;/; s/ + 0.6 \* strain);/);/' src/game/ai/civilians/society-idle.ts
  it("when she is at the end of her rope, then she stands still less than half as often and is on her phone more", () => {
    const [calm, strained] = [rounds(0, 0), rounds(0, 1)];
    expect(strained[PASTIME.none]!, "rounds with nothing begun").toBeLessThan(calm[PASTIME.none]! / 2);
    expect(strained[PASTIME.screen]!, "rounds with her phone").toBeGreaterThan(1.2 * calm[PASTIME.screen]!);
  });
});

describe("given a host and a guest who steps four times less often", () => {
  // mutation: sed -i 's/^  let left = drawnFor(state, resident, begins) \* total;/  let left = Math.random() * total;/' src/game/ai/civilians/society-idle.ts
  it("when three game hours pass, then both have the same people with the same phones in their hands and the same habits", () => {
    const host = newCrowd(map, PEOPLE, SEED);
    const guest = newCrowd(map, PEOPLE, SEED);
    let compared = 0;
    let differs = 0;
    for (let step = 1; step <= 3 * 60 * 16; step++) {
      host.step(step / 16, [], true);
      if (step % 4 !== 0) continue;
      guest.hear(host.eventLog());
      guest.step(step / 16, [], false);
      for (let person = 0; person < host.poses.count; person++) {
        // Two who brush past each other is each machine's own to see (`noteBump`), with the thing in hand as it was.
        const isBumped = host.poses.activity[person] === ACTIVITY.bump || guest.poses.activity[person] === ACTIVITY.bump;
        if (host.poses.shown[person] === 0 || isBumped || (host.poses.held[person] === HELD.none && !HABITS.has(host.poses.activity[person]!))) continue;
        compared++;
        if (guest.poses.held[person] !== host.poses.held[person] || guest.poses.activity[person] !== host.poses.activity[person]) differs++;
      }
    }
    expect(compared, "moments compared").toBeGreaterThan(1000);
    expect(differs, "moments they differ").toBe(0);
  });
});

describe("given somebody who has come out to phone for an ambulance", () => {
  // mutation: sed -i '/^  if (purpose === PURPOSE.callAmbulance) return ", on the phone for an ambulance";/d' src/game/ai/civilians/society-phone.ts
  it("when she is looked at, then the phone is in her hand and her line says what the call is about", () => {
    const crowd = newCrowd(map, PEOPLE, SEED);
    const { poses, state } = crowd;
    crowd.step(60, [], true);
    const tick = 60 * DECISION_HZ;
    const person = Array.from({ length: poses.count - state.cast.length }, (_, at) => at + state.cast.length).find((resident) => poses.shown[resident] === 1 && intAt(state, resident, RESIDENT_INT.act) === ACTIVITY.none)!;
    const base = person * RESIDENT_INT_STRIDE;
    state.ints[base + RESIDENT_INT.legPurpose] = PURPOSE.callAmbulance;
    state.ints[base + RESIDENT_INT.arriveTick] = tick - 10;
    state.ints[base + RESIDENT_INT.nextDecisionTick] = tick + 100;
    expect(civilianLine(state, person, tick)).toContain("on the phone for an ambulance");
  });
});
