import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { BOOST } from "../vehicle/car-drive.ts";
import { applyDrive, idleDrive, type DriveInput } from "../vehicle/car-drive.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { classStats } from "../vehicle/vehicle-classes.ts";
import { fleetStyle } from "../scenes/fleet.ts";
import { setGround } from "../world/ground.ts";
import { blankAiCar, type AiCar } from "./derby-ai.ts";
import { BRAKE_SHARE, RaceBrain, copyDrive } from "./race-ai.ts";
import { race, raced, summarize } from "./race-ai.test-util.ts";
import { AI_DIFFICULTIES, AI_EVERY_SLICE, BRAKE_THROTTLE, BUST, GUARD_BRAKE_IDX, GUARD_LEAD_IDX, OFF_GAS_S, REVERSE_THROTTLE, SLIP_RECOVER, SLIP_WINDOW } from "./constants.ts";
import { fieldAggression, mood } from "./ai-aggression.ts";
import { Track } from "../world/track.ts";
import { parseTrack } from "../world/track-schema.ts";
import { TRACKS } from "../world/tracks/index.ts";
import { assertSameNumbers, DT } from "../vehicle/test-support.ts";

const at = (id: number, x: number, z: number, vz: number): AiCar => ({ ...blankAiCar(id), x, z, vz });
const oval = new Track(TRACKS[0]);

const f64 = new Float64Array(5);
const bits = new Uint32Array(f64.buffer);
/** FNV-1a over the bits of one brain output: any change to any float, however small, changes it. */
function fold(h: number, o: DriveInput): number {
  f64.set([o.throttle, o.steer, o.brake, o.boost ? 1 : 0, o.ebrake ? 1 : 0]);
  for (let k = 0; k < bits.length; k++) h = Math.imul(h ^ bits[k]!, 16777619) >>> 0;
  return h;
}
/** A hard brain's output, hashed over each of 8 cars' first 300 and first 600 thinks: marks[2 * car] and marks[2 * car + 1]. */
function hardMarks(track: Track): string[] {
  const hash = new Uint32Array(8).fill(2166136261);
  const count = new Int32Array(8);
  const marks: string[] = [];
  race(track, 8, 0, 3, 20, "hard", (id, out) => {
    if (count[id]! >= 600) return;
    hash[id] = fold(hash[id]!, out);
    if (++count[id]! % 300 === 0) marks[2 * id + count[id]! / 300 - 1] = hash[id]!.toString(16);
  });
  return marks;
}
/**
 * `hardMarks` of the hard brain driving the 8 cars from the grid: the tiers must leave hard's outputs bit for bit as they were. The marks hash those
 * outputs along a real drive, so a change to the drive under the brain re-pins them; these are the marks on the constant-power drive with the
 * traction cap and rolling resistance (the brain was not touched by it beyond planning with the surface's terminal), re-pinned when the plan's braking went from 0.5 to the guard's
 * 0.72 of the class brake (`BRAKE_SHARE`: the plan's decel is what moved, so the brake and throttle outputs hash differently), the guard took a car ahead to shed the
 * whole class brake, and the harness began to give each car its class (`setClass`: the mix of fleet styles plans with its own figures, as the game does), and re-pinned when the contact guard's push and braking demand began to be held and released over time instead of coming and going with the contact on its 0.1 s look-ahead grid (`contact-guard.ts` `PUSH_RELEASE_S`: a bug fix, the racer's wheel reversed 32 times a second on a grazing contact),
 * and when every AI's wheel was held to a pad player's 12 of lock a second (`applyAiDrive`, which the harness drives through as the game does) and the guard's push kept its side on a contact near the path's centre (`SIDE_BAND`): bug fixes, AI wheels flipped full lock in a step;
 * and when that side was kept only while the guard steers clear, not while it brakes: a bug fix, the push steered toward a car crossing the centre line,
 * and when every style's cabin cages came from its own panels (the fleet's hatchback, wagon, coupe and pickup meet each other on new contact shapes),
 * and when a tyre in its springs on a slope began to be pulled down it by the weight it carries, at any slope (a coasting or driven car on rally's and stunt's grades met a different pull; oval is flat and keeps its marks),
 * and when a coasting car's rigid tyre rows' straight-up lift came off its plan speed instead of adding to it (stunt's cars 0 and 1 between thinks 300 and 600: 6c1aa909 -> 480dfde1 and 27444265 -> 1bbd006a; the other 14 marks, and oval's and rally's, stand),
 * and when the pull down a face became the plan part of each tyre's real load (the spring's push over the face's normal, not a fixed share of the weight): every rally and stunt mark changes (a loaded bank and a crest read their own load), oval is flat and keeps its marks,
 * and when a rigid tread on the world's ground began to push along the face's normal, not straight up (stunt's cars 0 to 7 between thinks 300 and 600, 9 of its 16 marks: its kicker and crests meet the normal's plan push; oval's and rally's stand),
 * and when the contact guard's arc was held to the yaw rate the tyres give (`GUARD_GRIP_IDX`: grip / speed, as `applyDrive` caps it) and began to count a stopped car lying across the way at its true reach (rally's cars 1 to 7 and stunt's 3 to 7 between thinks 300 and 600: the cars that meet traffic; oval's marks stand),
 * and when the contact guard began to see dead-engine wrecks and the brain began to plan at 12 Hz with human pedal rates, a brake band, a boost burst hold and a wreck pass (`pedals.ts`, `plan-clock.ts`, `wreck-pass.ts`): every mark changes, as every output does,
 * and when drivers began to see only what the road's bends leave open, to react after a reaction time and to look seconds of closing speed ahead (`sight.ts`), to pass moving cars by predicted lane and to back off a nose-to-nose standoff: every mark changes again,
 * and when a rival racer was passed at the capped closing speed again, only traffic and cops being passed at speed when the lane change finishes in time (`clearsInTime`: a rival passed at 14 m/s over cut back in front of the car it passed and was rear-ended on corner entry), and the contact guard kept its steer side on a contact within 0.1 m of its path's centre while it brakes (`DEAD_AHEAD`: the sign of a few centimetres flipped the push every step in a pack): oval's and stunt's marks all change, rally's all but car 0's and car 1's first,
 * and when each class drove and planned on its own tyre (`TYRES`) and the classes' pace was spread for road and loose ground (hatch, SUV, truck and monster tops, turns and grips): every mark changes but oval's car 0, the sedan on asphalt,
 * and when a wreck pass began to drive the lane it picks no faster than stops short of a stopped car further on in it (`WreckPass.stopSpeed`: a racer crept at 2 m/s into a stopped car its pass lane still held): oval's cars 3, 4, 6 and 7, every rally mark and stunt's cars 1 to 7 change,
 * and when the contact guard began to act at any speed over its tap and to brake a contact down to half the sim's arming closing (`TAP`, `ARM_CLOSING`: a clean car crept into a stopped one under 2 m/s, and met one at up to 1.5 m/s, a crash): cars 1 to 7 of every course change (each starts behind another on the grid), car 0's marks stand,
 * and when the class tyres and pace met the wreck pass's stop speed and the guard's `ARM_CLOSING` brake (each pinned alone before; measured on their union): oval's car 0 (e0fc741b, c8d226fc) and stunt's car 0 (443c4b75, e94652a0) stand at the class pin, every other mark is new (oval car 1 at 300: 64cce7b1 class, cf384a57 traffic -> f6a0a853; rally car 0 at 300: 296d8819 class, 92fba2df traffic -> 48cf9133; stunt car 1 at 300: 9fafcd5b class, c7a0d647 traffic -> e9f6318d).
 * and when the racers were kept on the gas (a braking racer keeps `BRAKE_THROTTLE` of it, and one off it at a crawl for `OFF_GAS_S` backs out; a stopped racer is passed at speed, a boxed-in one pushes through, one a faster car or a cop closes on evades, one about to be busted drives on, one facing away from its line reverses toward it): every mark changes again, re-pinned from the run,
 * and when any car holding a racer under its clear-road speed became one to route round on a free line of its own (the nearest free lateral clear of every car ahead, no fixed lane slots), every lane holding a stopped car within the look-ahead counted as held and a blockade went for its biggest gap on the gas, and a car the guard drives round got a handbrake flick away from it instead of a brake: every mark changes again, re-pinned from the run,
 * and when a boxed-in racer (every line held) went for the biggest gap, the line farthest from every car, instead of the line fewest cars hold: oval's and rally's cars 2 to 7, and stunt's car 1 at 600 and cars 2 to 7, change (cars 0 and 1 start clear of the pack), re-pinned from the run,
 * and when a racer gave up a shortcut mouth with a racer on its tail, dropped a pass line it could not finish crossing a rival's lane on, and kept the side of a rival it was on: oval's car 0, 1 and 2 at 600 and cars 3 to 7, rally's cars 2 to 7 and stunt's car 1 at 600 and cars 2 to 7 change (oval's cars 0 to 2 at 300, rally's cars 0 and 1 and stunt's car 0 and car 1 at 300 stand), re-pinned from the run; then when a boxed-in racer's biggest gap was held to the same crossing check, so it no longer swings across the rival's lane it just dropped, re-pinned again; then when a boxed-in racer took the gap nearest its planned line among those within a third of a metre of the biggest and followed, rather than passed, a moving car in its way when it would fly a crest ahead (oval's cars 2 to 7, every rally mark, stunt's car 1 at 600 and cars 2 to 7 change), re-pinned once more; then when the tie was narrowed from half a metre to a third (`GAP_TIE`: a gap 0.35 m clearer is a real one) and a rival cutting across the racer's way stopped being one it must not cross in front of (rally's cars 1 to 7 and stunt's car 1 at 600 and cars 2 to 7 change; oval's marks stand), re-pinned from the run;
 * then when the tie went back to half a metre and, among the gaps within it, the one fewest cars hold was taken before the nearest the wanted line (the owner's blockade, whose roomiest line is the road's edge held by one car, over a midpoint two cars hold, and the city start's near-equal gaps, which the narrower tie broke): rally's cars 1 to 7 and stunt's car 1 at 600 and cars 2 to 7 change (oval's marks stand), re-pinned from the run.
 */
const HARD_MARKS: Record<string, string[]> = {
  oval: ["d64e123c", "c691b5c9", "9b12057", "624e5be9", "5662af6c", "a0c4a913", "23f7d890", "a0987240", "cebdca4", "3d9b8fa6", "7c039f46", "438ca77b", "ed6a5ea4", "15440ad2", "6ad6e0e6", "ecfd67a1"],
  rally: ["2e6e1668", "e88de6ee", "c424d31a", "9a300b8d", "e80d9d58", "42c35d32", "5f2bf0c6", "6df63fbf", "63df93e", "be205160", "f7258b0b", "cd0ae2d5", "d185b916", "c57383cd", "b3aa90a8", "6db32a43"],
  stunt: ["8f7d22f1", "5e28301d", "8d6a481b", "185df759", "cb4ee351", "8fbef650", "ea4c1c49", "e4da238b", "c30c7fc3", "4db0ed07", "9fd41e89", "ff6ac209", "d8c9c78e", "24b0e7ff", "7c5faa10", "5dd7a93f"],
};

describe("given 8 clean AI cars (aggression 0) on the grid of the oval", () => {
  for (const difficulty of AI_DIFFICULTIES) {
    it(`when they race 3 laps at ${difficulty} difficulty, then all 8 finish, they stay on the road at least 95% of the time, and the winner finishes within the time bound`, (t) => {
      const r = raced(oval, difficulty);
      t.annotate(`${oval.id} ${difficulty}: winner ${r.winner.toFixed(1)} s, best lap ${Math.min(...r.lapTimes).toFixed(2)} s, slowest lap ${Math.max(...r.lapTimes).toFixed(2)} s, on road ${(100 * r.share).toFixed(1)}%, mistakes ${r.mistakes}`);
      expect(r.finished, `finished ${r.finished}/8 by ${r.time.toFixed(0)} s (bound ${r.limit.toFixed(0)} s); laps ${r.laps}`).toBe(8);
      expect(r.share, `on the road ${(r.share * 100).toFixed(1)}% of ${r.samples} samples`).toBeGreaterThanOrEqual(0.95);
      expect(r.winner).toBeLessThan(r.limit);
    });
  }

  it("when easy races hard, then easy's winner is at least 8% slower, and medium's is faster than easy's", () => {
    const [e, m, h] = AI_DIFFICULTIES.map((d) => raced(oval, d).winner);
    expect(e! > h! && m! < e!, `winner easy ${e!.toFixed(1)} s, medium ${m!.toFixed(1)} s, hard ${h!.toFixed(1)} s`).toBeTruthy();
    expect(e! / h!, `easy takes ${((e! / h! - 1) * 100).toFixed(1)}% longer than hard`).toBeGreaterThanOrEqual(1.08);
  });

  it("when they race 3 laps, then easy makes mistakes and hard makes exactly none", () => {
    expect(raced(oval, "easy").mistakes, "easy made no mistake").toBeGreaterThan(0);
    expect(raced(oval, "hard").mistakes).toBe(0);
  });
});

describe("given the same 8 easy AI cars raced twice from the grid of the oval", () => {
  it("when both runs finish, then every car's lap times are identical, to the bit (slips and sway are seeded, not random)", () => {
    const once = raced(oval, "easy");
    const again = summarize(oval, "easy");
    expect(once.mistakes, "a run with no mistakes proves nothing about their seeding").toBeGreaterThan(0);
    assertSameNumbers(again.lapTimes, once.lapTimes, "lap times, run twice");
    expect(again.mistakes).toBe(once.mistakes);
  });
});

describe("given a driver holding the drive it planned on clear road, with a stopped traffic car 8 m ahead of it at 17 m/s", () => {
  for (const difficulty of AI_DIFFICULTIES) {
    it(`when the step's contact guard reads the held drive at ${difficulty} difficulty, then it brakes where the held input drove on`, () => {
      const me = at(0, pt.x, pt.z, 17);
      const parked = at(1, pt.x, pt.z + 8, 0);
      const far = at(2, pt.x, pt.z - 400, 0);
      // The stopped car is traffic (id 1 between the one racer and `guarded`): a stopped rival racer is steered round at speed, not braked for (`contact-guard.test.ts`).
      const brain = new RaceBrain(oval, 1);
      brain.guarded = 2;
      brain.setDifficulty(0, difficulty);
      const held = idleDrive();
      copyDrive(brain.think(me, [me, far], { next: 1, lap: 0 }, DT), held);
      expect(held.throttle > 0 && held.brake === 0, `the held drive is clear road: throttle ${held.throttle}, brake ${held.brake}`).toBeTruthy();
      const guarded = brain.guard(me, [me, parked], held);
      expect(guarded.brake > 0 && guarded.throttle === BRAKE_THROTTLE, `guard brakes for the stopped car, keeping a touch of gas: brake ${guarded.brake.toFixed(2)}, throttle ${guarded.throttle.toFixed(2)}`).toBeTruthy();
    });
  }
});

describe("given a hard brain driving 8 cars from the grid of a course", () => {
  for (const [id, expected] of Object.entries(HARD_MARKS)) {
    it(`when each thinks 600 times on ${id}, then every checkpoint of its output is bit for bit what it was before the tiers existed`, () => {
      const got = hardMarks(new Track(TRACKS.find((j) => parseTrack(j).id === id)!));
      const first = got.findIndex((m, k) => m !== expected[k]);
      expect(first < 0 && got.length === expected.length, `${got.length}/${expected.length} checkpoints, first differing: ${first} (car ${first >> 1}, think ${first % 2 ? 600 : 300})`).toBeTruthy();
    });
  }
});

const s0 = 40;
const lane = (brain: RaceBrain, self: AiCar, others: AiCar[], steps: number) => {
  let steer = 0;
  for (let k = 0; k < steps; k++) steer = brain.think(self, others, { next: 1, lap: 0 }, DT).steer;
  return steer;
};
const pt = oval.pointAt(s0, { x: 0, y: 0, z: 0, tx: 0, tz: 1, half: 0 });
/** A car on `track`'s centre line `s` m along, `off` m to the left of it (+), doing `v` m/s along the road. */
const onRoad = (track: Track, id: number, s: number, off: number, v: number): AiCar => {
  const p = track.pointAt(s, { x: 0, y: 0, z: 0, tx: 0, tz: 1, half: 0 });
  return { ...blankAiCar(id), x: p.x + off * p.tz, z: p.z - off * p.tx, yaw: Math.atan2(p.tx, p.tz), vx: p.tx * v, vz: p.tz * v };
};

describe("given AI drivers at about 17 m/s on the oval course's back straight, with another car close by", () => {
  it("when a slower car is ahead on its line near the left edge, so the only pass is to the right, then a clean driver pulls right to pass while an aggressive one stays on the slow car's line, keeping the throttle in to ram it", () => {
    // Back straight runs +Z at x = −55: left of travel is +X. Both near the left edge, so the only pass is to the right.
    const me = at(0, pt.x + 6, pt.z, 17);
    const slow = at(1, pt.x + 6, pt.z + 9, 8);
    const clean = new RaceBrain(oval, 2);
    const passing = lane(clean, me, [me, slow], 40);
    const brute = new RaceBrain(oval, 2);
    brute.setAggression(0, 1);
    const ramming = lane(brute, me, [me, slow], 40);
    expect(passing, `clean pulls right to pass, steer ${passing.toFixed(3)}`).toBeLessThan(-0.05);
    expect(Math.abs(ramming) < 0.06 && Math.abs(ramming) < Math.abs(passing) / 3, `aggressive stays on the slow car's line, steer ${ramming.toFixed(3)} vs clean ${passing.toFixed(3)}`).toBeTruthy();
    const charge = brute.think(me, [me, slow], { next: 1, lap: 0 }, DT);
    expect(charge.throttle > 0 && charge.brake === 0, "and keeps the throttle in").toBeTruthy();
  });

  it("when a faster car comes through just behind on its left, then an aggressive driver steers left into its path to close the door and a clean one moves away to give it room", () => {
    const me = at(0, pt.x, pt.z, 12);
    const fast = at(1, pt.x + 3, pt.z - 5, 18);
    const clean = new RaceBrain(oval, 2);
    const brute = new RaceBrain(oval, 2);
    brute.setAggression(0, 1);
    const yields = lane(clean, me, [me, fast], 40);
    const blocks = lane(brute, me, [me, fast], 40);
    expect(blocks, `aggressive steers into its path (left is +), steer ${blocks.toFixed(3)}`).toBeGreaterThan(0.02);
    expect(yields, `clean moves away from it, steer ${yields.toFixed(3)}`).toBeLessThan(-0.02);
  });

  it("when a rival ahead is closed on at a ram's speed (9 m/s) or a nudge's (1 m/s), then a middling driver passes the rammable car, wrecked or not, and pushes the nudge-speed one unless it is itself the more wrecked car, while a full-aggression driver rams regardless of its own state", () => {
    const me = at(0, pt.x + 6, pt.z, 17);
    const mid = () => {
      const b = new RaceBrain(oval, 2);
      b.setAggression(0, 0.5);
      return b;
    };
    // A rival 9 m ahead doing 8 m/s is a ram (closing 9 m/s): passed, wrecked or not. One doing 16 m/s is a nudge (1 m/s): pushed.
    const slow = at(1, pt.x + 6, pt.z + 9, 8);
    const pace = at(1, pt.x + 6, pt.z + 9, 16);
    expect(lane(mid(), me, [me, slow], 40), "passes the slow car it would ram").toBeLessThan(-0.05);
    expect(lane(mid(), me, [me, { ...slow, damage: 0.6 }], 40), "and a wrecked one too").toBeLessThan(-0.05);
    expect(Math.abs(lane(mid(), me, [me, pace], 40)), "pushes the one it closes on at a nudge").toBeLessThan(0.06);
    const hurtMe = { ...me, damage: 0.8 };
    expect(lane(mid(), hurtMe, [hurtMe, { ...pace, damage: 0.6 }], 40), "but not when it is the more wrecked of the two").toBeLessThan(-0.05);
    const brute = new RaceBrain(oval, 2);
    brute.setAggression(0, 1);
    expect(Math.abs(lane(brute, hurtMe, [hurtMe, slow], 40)), "full aggression rams regardless of its own state").toBeLessThan(0.06);
  });

  it("when a rival is abreast 2.6 m to its left, then a clean driver steers away, a full-aggression driver always shoves, and a middling one shoves only a safe rival: not one 1.5 m off the wall, not at a ram's closing speed, not over the stunt course's crest", () => {
    const stunt = new Track(TRACKS.find((j) => parseTrack(j).id === "stunt"));
    // `me` abreast of a rival 2.6 m to its left (+) on `track` at `s`, doing `my` and `its` m/s, the rival `lean` m left of the road's middle: the steer after a second.
    // A middling driver's shove swings over gently (0.5 m/s: the two close at a nudge), so its steer stays about level where a clean driver's goes away.
    const abreast = (aggression: number, track: Track, s: number, lean: number, my = 15, its = 15) => {
      const b = new RaceBrain(track, 2);
      b.setAggression(0, aggression);
      const self = onRoad(track, 0, s, lean - 2.6, my);
      return lane(b, self, [self, onRoad(track, 1, s + 0.5, lean, its)], 60);
    };
    const edge = pt.half - 1.5;
    expect(abreast(0, oval, s0, 1.3), "a clean driver steers away").toBeLessThan(-0.05);
    expect(abreast(1, oval, s0, 1.3), "a full one shoves").toBeGreaterThan(0.15);
    expect(abreast(0.5, oval, s0, 1.3), "a middling one shoves a rival mid-road, level").toBeGreaterThan(0);
    expect(abreast(0.5, oval, s0, edge), "but not one 1.5 m off the wall it would be pushed into").toBeLessThan(-0.05);
    expect(abreast(1, oval, s0, edge), "where a full driver shoves regardless").toBeGreaterThan(0.15);
    expect(abreast(0.5, oval, s0, 1.3, 15, 12), "nor closing on it at 3 m/s").toBeLessThan(-0.05);
    expect(abreast(0.5, oval, s0, 1.3, 12, 15), "nor with the rival the faster by 3 m/s").toBeLessThan(-0.05);
    expect(abreast(0.5, stunt, 300, 1.3, 20, 20), "on level road at 20 m/s it shoves").toBeGreaterThan(0.1);
    expect(abreast(0.5, stunt, 899.5, 1.3, 20, 20), "the same pair on the stunt course's crest (a car leaves it above 17 m/s): it keeps off").toBeLessThan(-0.05);
    expect(abreast(1, stunt, 899.5, 1.3, 20, 20), "and a full driver shoves there regardless").toBeGreaterThan(0.1);
  });

  it("when a rival 6 m ahead drives at the driver's own 17 m/s pace, then a hungry driver boosts to catch it", () => {
    const me = at(0, pt.x, pt.z, 17);
    const rival = at(1, pt.x, pt.z + 6, 17);
    const brute = new RaceBrain(oval, 2);
    brute.setAggression(0, 1);
    const hunt = brute.think(me, [me, rival], { next: 1, lap: 0 }, DT);
    expect(hunt.boost && hunt.throttle > 0, `hungry boosts into it: throttle ${hunt.throttle.toFixed(2)}, boost ${hunt.boost}`).toBeTruthy();
  });

  it("when a rival 6 m ahead drives at the driver's own 17 m/s pace, then a clean driver does not queue behind it: for a second it never brakes, keeps the gas, steers off the line and boosts", () => {
    const me = at(0, pt.x, pt.z, 17);
    const rival = at(1, pt.x, pt.z + 6, 17);
    const brain = new RaceBrain(oval, 2);
    let braked = 0;
    let swung = 0;
    let boosted = false;
    let throttle = 0;
    for (let k = 0; k < 1 / DT; k++) {
      const out = brain.think(me, [me, rival], { next: 1, lap: 0 }, DT);
      braked = Math.max(braked, out.brake);
      swung = Math.max(swung, Math.abs(out.steer));
      boosted = boosted || out.boost;
      throttle = out.throttle;
    }
    expect(braked, "a car in the way that a free side lets it go round is not braked behind").toBe(0);
    expect(throttle, "on the gas at the end of the second").toBe(1);
    expect(swung, `steers off the line: most steer ${swung.toFixed(2)}`).toBeGreaterThan(0.05);
    expect(boosted, "boosts on a full meter while it goes round").toBe(true);
  });

  it("when a rival is 2.6 m to its left at 15 m/s, then a hungry driver steers left into it and a clean one steers away, and at a 2 m/s crawl a hungry driver steers the same as if it were alone", () => {
    // Left of travel is +X on this straight: the rival sits on our left.
    const me = at(0, pt.x, pt.z, 15);
    const rival = at(1, pt.x + 2.6, pt.z + 0.5, 15);
    const brute = new RaceBrain(oval, 2);
    brute.setAggression(0, 1);
    const shove = lane(brute, me, [me, rival], 20);
    const shy = lane(new RaceBrain(oval, 2), me, [me, rival], 20);
    expect(shove, `hungry steers left into it, steer ${shove.toFixed(3)}`).toBeGreaterThan(0.05);
    expect(shy, `clean steers away, steer ${shy.toFixed(3)}`).toBeLessThan(-0.02);
    const slowMe = at(0, pt.x, pt.z, 2);
    const slowRival = at(1, pt.x + 2.6, pt.z + 0.5, 2);
    const hungry = () => {
      const b = new RaceBrain(oval, 2);
      b.setAggression(0, 1);
      return b;
    };
    const withRival = lane(hungry(), slowMe, [slowMe, slowRival], 20);
    const alone = lane(hungry(), slowMe, [slowMe], 20);
    expect(Math.abs(withRival - alone), `at a crawl it drives its line as if alone (two hungry cars wedged each other on a wall): ${withRival.toFixed(3)} vs ${alone.toFixed(3)}`).toBeLessThan(0.01);
  });

  it("when a driver crawling at 2 m/s comes up on a parked car 5.5 m ahead, then it keeps rolling without braking and steers round it", () => {
    const me = at(0, pt.x, pt.z, 2);
    const parked = at(1, pt.x, pt.z + 5.5, 0);
    const out = new RaceBrain(oval, 2).think(me, [me, parked], { next: 1, lap: 0 }, DT);
    expect(out.throttle > 0 && out.brake === 0, `keeps rolling: throttle ${out.throttle.toFixed(2)}, brake ${out.brake.toFixed(2)}`).toBeTruthy();
    expect(Math.abs(lane(new RaceBrain(oval, 2), me, [me, parked], 40)), "and steers round it").toBeGreaterThan(0.05);
  });
});

describe("given the field's aggression slider (the most aggressive any rival may be)", () => {
  it("when 15 rivals roll their own values under a slider of 0.6, then each is between 0 and 0.6 with a real spread, the same seed gives the same field, a new race rolls again, a slider of 0 gives all 0, and the mood to hit is negative at aggression 0 and positive at full aggression", () => {
    const rolls = Array.from({ length: 15 }, (_, id) => fieldAggression(0.6, 4, id + 1));
    expect(rolls.every((a) => a >= 0 && a <= 0.6)).toBeTruthy();
    expect(Math.max(...rolls) - Math.min(...rolls), "a spread, not one value").toBeGreaterThan(0.3);
    assertSameNumbers(rolls, Array.from({ length: 15 }, (_, id) => fieldAggression(0.6, 4, id + 1)), "same seed, same field");
    const reroll = Array.from({ length: 15 }, (_, id) => fieldAggression(0.6, 5, id + 1));
    expect(reroll.some((a, i) => a !== rolls[i]), "a new race rolls again").toBeTruthy();
    expect(Array.from({ length: 15 }, (_, id) => fieldAggression(0, 4, id)).every((a) => a === 0)).toBeTruthy();
    expect(mood(0, 0, 1) < 0 && mood(1, 1, 0) > 0).toBeTruthy();
  });
});

describe("given an AI driver at 17 m/s alone on a clear straight with a full boost meter", () => {
  it("when it drives for 10 s, then it boosts in bursts no longer than a full meter and in total no more than a full meter plus what the meter refills over the run", () => {
    const me = at(0, pt.x, pt.z, 17);
    const brain = new RaceBrain(oval, 1);
    const T = 10;
    let boosted = 0;
    let run = 0;
    let longest = 0;
    for (let k = 0; k < T / DT; k++) {
      const b = brain.think(me, [me], { next: 1, lap: 0 }, DT).boost;
      boosted += b ? DT : 0;
      run = b ? run + DT : 0;
      longest = Math.max(longest, run);
    }
    expect(longest, `first burst ${longest.toFixed(2)} s`).toBeGreaterThanOrEqual(BOOST.full - 2 * DT);
    expect(longest, `one burst ${longest.toFixed(2)} s, a full meter is ${BOOST.full} s`).toBeLessThanOrEqual(BOOST.full + DT);
    // A full meter plus what it refills over the run.
    const budget = BOOST.full + (T * BOOST.full) / BOOST.recharge;
    expect(boosted, `boosted ${boosted.toFixed(2)} s of ${T} s, budget ${budget.toFixed(2)} s`).toBeLessThanOrEqual(budget + DT);
  });
});

describe("given a road only 6 m wide with a driver at 15 m/s coming up on a 6 m/s car 7 m ahead", () => {
  it("when the driver reaches it, then it brakes with only the brake's touch of gas and follows instead of passing", () => {
    const narrow = new Track({ ...(TRACKS[0] as object), road: { width: 6, runoff: [3, 3], surface: "asphalt", runoffSurface: "concrete" } });
    const p = narrow.pointAt(s0, { x: 0, y: 0, z: 0, tx: 0, tz: 1, half: 0 });
    const me = at(0, p.x, p.z, 15);
    const slow = at(1, p.x, p.z + 7, 6);
    const brain = new RaceBrain(narrow, 2);
    const out = brain.think(me, [me, slow], { next: 1, lap: 0 }, DT);
    expect(out.brake > 0 && out.throttle === BRAKE_THROTTLE, `brake ${out.brake} throttle ${out.throttle}`).toBeTruthy();
  });
});

describe("given an AI driver at 30 m/s on the oval's back straight, alone, its nose 0.6 rad off the road's heading toward the left edge", () => {
  it("when it is 1 m past the left edge, so steering back onto its line asks for more than full lock off the road, then it brakes with only the brake's touch of gas; and on the road's centre line, pointed the same way, it keeps the throttle on", () => {
    // Of the two headings 0.6 rad off the road's, the one with a component along the road's left (tz, -tx).
    const roadYaw = Math.atan2(pt.tx, pt.tz);
    const yaw = Math.sin(roadYaw + 0.6) * pt.tz - Math.cos(roadYaw + 0.6) * pt.tx > 0 ? roadYaw + 0.6 : roadYaw - 0.6;
    const pointedOut = (off: number): AiCar => ({ ...onRoad(oval, 0, s0, off, 0), yaw, vx: 30 * Math.sin(yaw), vz: 30 * Math.cos(yaw) });
    const offRoad = pointedOut(pt.half + 1);
    const wide = new RaceBrain(oval, 1).think(offRoad, [offRoad], { next: 1, lap: 0 }, DT);
    expect(wide.brake > 0 && wide.throttle === BRAKE_THROTTLE, `off the road: brake ${wide.brake} throttle ${wide.throttle}`).toBeTruthy();
    const centred = pointedOut(0);
    const onLine = new RaceBrain(oval, 1).think(centred, [centred], { next: 1, lap: 0 }, DT);
    expect(onLine.throttle > 0 && onLine.brake === 0, `on the road: brake ${onLine.brake} throttle ${onLine.throttle}`).toBeTruthy();
  });
});

describe("given an easy driver whose slip starts on the oval's open road, then held in traffic past the slip's whole length", () => {
  it("when the road clears, then its slip timer has run out and it plans unshaken top speed, not `shaken` x top", () => {
    const brain = new RaceBrain(oval, 2);
    brain.setDifficulty(0, "easy");
    brain["slipP"][0] = 1;
    const race = { next: 1, lap: 0 };
    const slip = onRoad(oval, 0, 70, 0, 17);
    brain.think(slip, [slip], race, DT);
    expect(brain["slip"][0], "a corner on an open road started the slip").toBe(SLIP_WINDOW + SLIP_RECOVER);
    // On the back straight (no corner in the plan), an 8 m/s car 9 m ahead on its line: it follows, so the road is not open.
    const me = onRoad(oval, 0, 340, 0, 17);
    const slow = onRoad(oval, 1, 349, 0, 8);
    for (let k = 0; k < Math.ceil((SLIP_WINDOW + SLIP_RECOVER + 1) / DT); k++) brain.think(me, [me, slow], race, DT);
    expect(brain["busy"][0], "the slow car held it in traffic").toBe(1);
    let out = brain.think(me, [me], race, DT);
    for (let k = 0; k < Math.ceil(1.5 / DT); k++) out = brain.think(me, [me], race, DT);
    expect(brain["busy"][0], "the road cleared").toBe(0);
    expect(brain["slip"][0], "the slip aged out in traffic").toBe(0);
    expect(out.throttle === 1 && out.brake === 0, `unshaken: throttle ${out.throttle} brake ${out.brake}`).toBeTruthy();
  });
});

/** The deceleration (m/s²) a sedan really sheds at full brake from `v` m/s on the oval's back straight, over one second: the drive model's own. */
function realBrake(v: number): number {
  setGround(oval.ground());
  const car = new DeformableCar({ body: 0x808080, accent: 0x404040, name: "brake" }, new THREE.Scene(), null, fleetStyle(0));
  car.spawnFacing(pt.x, pt.z, Math.atan2(pt.tx, pt.tz), v);
  const full = { ...idleDrive(), brake: 1 };
  let t = 0;
  for (; t < 1 - 1e-9; t += DT) {
    applyDrive(car, full, DT);
    car.integrate(DT);
  }
  setGround(null);
  return (v - Math.hypot(car.velocity.x, car.velocity.z)) / t;
}

describe("given a hard sedan brain flat out at the oval's sharpest bend (33 m/s there) on the back straight leading to it", () => {
  // The bend is sample 112 of the path; a car at the planned speed's edge (`err` -1.5 m/s) is the first to brake: its distance to the bend is the stop distance.
  const bend = (112 / oval.path.count) * oval.path.length;
  /** The distance (m) before the bend, scanning in from 60 m (the road before that is other bends), at which the brain first brakes a car doing `v` m/s down the road's centre. */
  const onset = (v: number): number => {
    for (let d = 60; d >= 0; d -= 0.25) {
      const me = onRoad(oval, 0, bend - d, 0, v);
      if (new RaceBrain(oval, 1).think(me, [me], { next: 1, lap: 0 }, DT).brake > 0) return d;
    }
    return NaN;
  };
  it("when it brakes from 50 and from 40 m/s, then the braking its onset distances imply is the share of the class brake the contact guard counts on, and a real car's full brake is more than that by the measured margin", (t) => {
    const sedan = classStats("sedan");
    // v² - vc² = 2 a d for both onsets (a car 1.5 m/s over the plan brakes): the corner speed drops out of the two-speed difference.
    const [far, near] = [onset(50), onset(40)];
    const planned = ((50 - 1.5) ** 2 - (40 - 1.5) ** 2) / (2 * (far - near));
    const real = realBrake(40);
    const brain = new RaceBrain(oval, 1);
    const me = onRoad(oval, 0, 40, 0, 17);
    brain.think(me, [me], { next: 1, lap: 0 }, DT);
    const tune = brain["tunes"][0]!;
    const want = sedan.brake * BRAKE_SHARE;
    t.annotate(`onsets ${far.toFixed(1)} m / ${near.toFixed(1)} m: plan sheds ${planned.toFixed(1)} m/s², guard ${tune[GUARD_BRAKE_IDX]!.toFixed(1)} m/s², a car ahead ${tune[GUARD_LEAD_IDX]!.toFixed(1)} m/s², real full brake ${real.toFixed(1)} m/s²`);
    expect(tune[GUARD_BRAKE_IDX], "the guard's own braking").toBe(want);
    expect(tune[GUARD_LEAD_IDX], "what a car ahead is taken to shed: the whole class brake, the most it can (the guard never counts on a leader stopping gentler than it can)").toBe(sedan.brake);
    // The onsets are found to 0.25 m but the plan reads the road every 3 m: against the 23 m the two speeds' stops differ by (measured) a 3 m step is 13 % of it, so 15 % is the least the reading can be trusted to; the old 0.5 share reads 14.0 m/s², 31 % under.
    expect(Math.abs(planned / want - 1), `the plan sheds ${planned.toFixed(1)} m/s², the guard counts on ${want.toFixed(1)}`).toBeLessThan(0.15);
    // The share is of what the car really sheds: full brake measures the class brake (28 m/s² for the sedan) within 5 %, so the plan asks for less than the car has by about the share.
    expect(Math.abs(real / sedan.brake - 1) < 0.05 && planned < real, `real full brake ${real.toFixed(1)} m/s² of the class's ${sedan.brake}, the plan ${planned.toFixed(1)}`).toBeTruthy();
  });
});

describe("given a racer on the oval's back straight with a car 12 m ahead at 2.3 m left of the centre line and a faster car 10 m behind, whose yield nudge pushes the planned lane to the narrow (left) side", () => {
  /** The lateral target (m, + = left) `line` picks for racer 0 doing 15 m/s with the blocker `gap` m ahead doing `blockerSpeed` m/s along the road (negative: oncoming). */
  const chosen = (blockerSpeed: number, gap = 12): { want: number; room: number } => {
    const brain = new RaceBrain(oval, 3);
    brain["traits"][0] = { ...brain["traits"][0]!, side: 1 };
    const me = onRoad(oval, 0, s0, 0, 15);
    const cars = [me, onRoad(oval, 1, s0 + gap, 2.3, blockerSpeed), onRoad(oval, 2, s0 - 10, 0, 25)];
    brain.think(me, cars, { next: 1, lap: 0 }, DT);
    return { want: brain["line"](me, brain["traits"][0]!, cars), room: pt.half - 1.4 };
  };
  it("when the blocker is stopped, or oncoming at 10 m/s, then the racer takes a free line round it: clear of the blocker's lane (2.3 m) by the 3.3 m a pass needs and on the road (owner: lanes are not predetermined by the road, make a line and go for it)", () => {
    for (const speed of [0, -10]) {
      const { want, room } = chosen(speed);
      expect(Math.abs(want - 2.3) >= 3.3 - 1e-9 && Math.abs(want) <= room + 1e-9, `blocker doing ${speed} m/s: chose ${want.toFixed(2)} m, room ${room.toFixed(1)} m`).toBeTruthy();
    }
  });
  it("when the blocker moves with it at 14 m/s 12 m ahead (6 s to reach it; the swing to the left across its lane takes 1.6 s), then the crossing fits and the planned side wins: the left pass, about 5.8 m", () => {
    const { want, room } = chosen(14);
    expect(want > 5 && want <= room, `chose ${want.toFixed(2)} m, the left pass is about 5.8 m (room ${room.toFixed(1)} m)`).toBeTruthy();
  });
  it("when the blocker moves with it at 8 m/s only 12 m ahead, where the crossing does not fit, then the swing to the left across its lane (5.1 m in the 0.86 s before it reaches it) is not made and the racer passes on the right, the side it is on", () => {
    const { want, room } = chosen(8);
    expect(want < 0 && want >= -room, `chose ${want.toFixed(2)} m, the right pass is about -1.2 m (room ${room.toFixed(1)} m)`).toBeTruthy();
  });
});

describe("given a racer whose contact guard runs after its think, with a traffic car stopped 10 m or 14 m ahead of it at 28 m/s on a boost it wants", () => {
  /** The oval at 100 m round, the brain's car doing 28 m/s along it with a car `gap` m ahead; 20 steps of think and guard. */
  function steps(gap: number): { out: DriveInput; meter: number } {
    // Traffic (id 1 between the one racer and `guarded`): a stopped rival racer would be steered round, not braked for.
    const brain = new RaceBrain(oval, 1);
    brain.guarded = 2;
    brain.setDifficulty(0, AI_EVERY_SLICE);
    brain.setAggression(0, 1);
    const p = oval.pointAt(100, { x: 0, y: 0, z: 0, tx: 0, tz: 1, half: 0 });
    const me = { ...blankAiCar(0), x: p.x, z: p.z, yaw: Math.atan2(p.tx, p.tz), vx: p.tx * 28, vz: p.tz * 28 };
    const all = [me, { ...blankAiCar(1), x: p.x + p.tx * gap, z: p.z + p.tz * gap, yaw: me.yaw }];
    const held = idleDrive();
    let out = held;
    for (let k = 0; k < 20; k++) {
      copyDrive(brain.think(me, all, { next: 1, lap: 0 }, DT), held);
      out = brain.guard(me, all, held, DT);
    }
    return { out: { ...out }, meter: brain.meter[0]! };
  }

  it("when the guard cancels the boost and the throttle, then the boost meter stays full: a boost never used is never drained", () => {
    for (const gap of [10, 14]) {
      const late = steps(gap);
      expect(late.out.brake > 0.5 && !late.out.boost, `${gap} m: the guard brakes and cancels the boost (brake ${late.out.brake.toFixed(2)})`).toBeTruthy();
      expect(late.meter, `${gap} m: the meter ${late.meter}`).toBe(1);
    }
  });
});

describe("given a clean racer at 28 m/s whose contact guard runs after its think, with a slower traffic car (14 m/s) 20 m ahead in its lane and the road free beside it", () => {
  it("when it drives 3 s of think and guard (the positions held, the gap not closing), then once the pedals have risen it never brakes and never lifts: the guard counts the pass's own lane change as room, so it goes round on the gas", () => {
    const brain = new RaceBrain(oval, 1);
    brain.guarded = 2;
    brain.setDifficulty(0, AI_EVERY_SLICE);
    const p = oval.pointAt(100, { x: 0, y: 0, z: 0, tx: 0, tz: 1, half: 0 });
    const yaw = Math.atan2(p.tx, p.tz);
    const me = { ...blankAiCar(0), x: p.x, z: p.z, yaw, vx: p.tx * 28, vz: p.tz * 28 };
    const slow = { ...blankAiCar(1), x: p.x + p.tx * 20, z: p.z + p.tz * 20, yaw, vx: p.tx * 14, vz: p.tz * 14 };
    const all = [me, slow];
    const held = idleDrive();
    let braked = 0;
    let lowest = 1;
    for (let k = 0; k < 3 / DT; k++) {
      copyDrive(brain.think(me, all, { next: 1, lap: 0 }, DT), held);
      const out = brain.guard(me, all, held, DT);
      if (k * DT < 0.5) continue;
      braked = Math.max(braked, out.brake);
      lowest = Math.min(lowest, out.throttle);
    }
    expect(braked, `most brake ${braked.toFixed(2)}`).toBe(0);
    expect(lowest, `lowest throttle ${lowest.toFixed(2)}`).toBe(1);
  });
});

/** A road only 6 m wide: a stopped car across its middle leaves no side free. */
const tight = new Track({ ...(TRACKS[0] as object), road: { width: 6, runoff: [3, 3], surface: "asphalt", runoffSurface: "concrete" } });
const tightPt = tight.pointAt(s0, { x: 0, y: 0, z: 0, tx: 0, tz: 1, half: 0 });
const RACING = { next: 1, lap: 0 };

describe("given a racer racing on a road 6 m wide, crawling at 1.5 m/s nose to tail behind a stopped rival with both sides held (no side to round it on)", () => {
  const me = at(0, tightPt.x, tightPt.z, 1.5);
  const stopped = at(1, tightPt.x, tightPt.z + 5.5, 0);
  /** Racer 0's throttle each step of `seconds`: its think, then the guard on what it held, the cars where they are. */
  const throttles = (seconds: number): number[] => {
    const brain = new RaceBrain(tight, 2);
    const held = idleDrive();
    const all = [me, stopped];
    const out: number[] = [];
    for (let k = 0; k < Math.ceil(seconds / DT); k++) {
      copyDrive(brain.think(me, all, RACING, DT), held);
      out.push(brain.guard(me, all, held, DT).throttle);
    }
    return out;
  };

  it("when it drives 2 s of think and guard, then it is never off the gas (a step with the throttle at or under BRAKE_THROTTLE and not reversing): it pushes at the blockade (owner: never more than half a second off the gas; gas it through a blockade)", () => {
    const drove = throttles(2);
    const off = drove.findIndex((t) => t >= 0 && t <= BRAKE_THROTTLE);
    expect(off, `first step off the gas: ${off} (${drove.slice(0, 40).map((t) => t.toFixed(2)).join(" ")})`).toBe(-1);
  });

  it("when it is held there for 8 s, then its throttle is never at or under BRAKE_THROTTLE (and not reversing) for more than OFF_GAS_S in a row, and it reverses more than once", () => {
    const drove = throttles(8);
    let run = 0;
    let longest = 0;
    let reverses = 0;
    for (let k = 0; k < drove.length; k++) {
      const t = drove[k]!;
      run = t >= 0 && t <= BRAKE_THROTTLE ? run + 1 : 0;
      longest = Math.max(longest, run);
      if (t < 0 && (k === 0 || drove[k - 1]! >= 0)) reverses++;
    }
    expect(longest * DT, `longest stretch off the gas ${(longest * DT).toFixed(2)} s over ${(OFF_GAS_S).toFixed(1)} s`).toBeLessThanOrEqual(OFF_GAS_S + 3 * DT);
    expect(reverses, "it keeps trying: a back-out each time the wait runs out").toBeGreaterThan(1);
  });
});

describe("given a racer at 30 m/s on the oval's back straight, 1 m past the left edge and pointed off the road, so it brakes", () => {
  it("when it drives for a second, then it brakes every step with BRAKE_THROTTLE of gas under the brake (at speed that is a corner's brake, not a stall), and never backs out", () => {
    const roadYaw = Math.atan2(pt.tx, pt.tz);
    const yaw = Math.sin(roadYaw + 0.6) * pt.tz - Math.cos(roadYaw + 0.6) * pt.tx > 0 ? roadYaw + 0.6 : roadYaw - 0.6;
    const me: AiCar = { ...onRoad(oval, 0, s0, pt.half + 1, 0), yaw, vx: 30 * Math.sin(yaw), vz: 30 * Math.cos(yaw) };
    const brain = new RaceBrain(oval, 1);
    let braking = 0;
    for (let k = 0; k < 1 / DT; k++) {
      const out = brain.think(me, [me], RACING, DT);
      if (out.brake > 0) {
        braking++;
        expect(out.throttle, `step ${k}: brake ${out.brake.toFixed(2)}`).toBe(BRAKE_THROTTLE);
      }
      expect(out.throttle, `step ${k}: never reversing at speed`).toBeGreaterThanOrEqual(0);
    }
    expect(braking, "it braked for most of the second").toBeGreaterThan(0.8 / DT);
    expect(brain["recover"][0], "no back-out").toBe(0);
  });
});

describe("given a racer at 15 m/s on the oval's back straight with a car 12 m behind it in its own lane doing 20 m/s", () => {
  const me = at(0, pt.x, pt.z, 15);
  /** Racer 0 (of 2; traffic is id 2, police from id 3) thinks once with `chaser` about: whether it evades, the lateral it plans (m, + left) and its drive. */
  const meets = (chaser: AiCar) => {
    const brain = new RaceBrain(oval, 2);
    brain.guarded = 3;
    const out = brain.think(me, [me, chaser], RACING, DT);
    return { evading: brain["planEvade"][0] === 1, want: brain["planWant"][0]!, throttle: out.throttle, brake: out.brake, boost: out.boost };
  };
  const chaser = (id: number, behind = 12, speed = 20, beside = 0): AiCar => at(id, pt.x + beside, pt.z - behind, speed);

  for (const [who, id] of [["a faster rival", 1], ["a police car", 3]] as const) {
    it(`when ${who} closes on it from behind, then it swings a car's width and a hand clear of that car's lane and keeps the gas and the boost on`, () => {
      const r = meets(chaser(id));
      expect(r.evading, "it evades").toBeTruthy();
      expect(Math.abs(r.want), `planned lane ${r.want.toFixed(2)} m: 3.3 m (LINE_W + 0.9) off the chaser's lane at 0`).toBeGreaterThanOrEqual(3.2);
      expect(r.throttle === 1 && r.brake === 0 && r.boost, `throttle ${r.throttle}, brake ${r.brake}, boost ${r.boost}`).toBeTruthy();
    });
  }

  it("when the car behind is no threat (no faster than it, a stopped or dead police car, traffic, 30 m back where it is not reached in the guard's HORIZON, or 4 m to the side), then it does not evade", () => {
    const cases: [string, AiCar][] = [
      ["a rival at its own pace", chaser(1, 12, 15)],
      ["a stopped police car", chaser(3, 12, 0)],
      ["a dead police car", { ...chaser(3), alive: false }],
      ["a traffic car", chaser(2)],
      ["a rival 30 m back", chaser(1, 30)],
      ["a rival 4 m to the side", chaser(1, 12, 20, 4)],
    ];
    for (const [what, car] of cases) expect(meets(car).evading, what).toBeFalsy();
  });
});

describe("given a racer about to be busted: under BUST.kph with a police car within BUST.near m, and a stopped traffic car 6.2 m ahead", () => {
  const slow = (BUST.kph / 3.6) * 0.9;
  const fast = (BUST.kph / 3.6) * 1.2;
  /** Racer 0 at `speed` (cars by id: a far rival 1, the traffic 2, a stopped cop 3 `copAway` m to its side) after one think and the guard's read of it. */
  const guarded = (speed: number, copAway: number): DriveInput => {
    const me = at(0, pt.x, pt.z, speed);
    const all = [me, at(1, pt.x, pt.z - 400, 0), at(2, pt.x, pt.z + 6.2, 0), at(3, pt.x + copAway, pt.z, 0)];
    const brain = new RaceBrain(oval, 2);
    brain.guarded = 3;
    const held = idleDrive();
    copyDrive(brain.think(me, all, RACING, DT), held);
    return { ...brain.guard(me, all, held, DT) };
  };
  /** The lowest throttle racer 0 drives in 22 steps (0.37 s) pinned at a standstill against the traffic car, `copAway` m from the cop. */
  const pinned = (copAway: number): number => {
    const me = at(0, pt.x, pt.z, 0);
    const all = [me, at(1, pt.x, pt.z - 400, 0), at(2, pt.x, pt.z + 2, 0), at(3, pt.x + copAway, pt.z, 0)];
    const brain = new RaceBrain(oval, 2);
    brain.guarded = 3;
    const held = idleDrive();
    let lowest = Infinity;
    for (let k = 0; k < 22; k++) {
      copyDrive(brain.think(me, all, RACING, DT), held);
      lowest = Math.min(lowest, brain.guard(me, all, held, DT).throttle);
    }
    return lowest;
  };

  it("when the cop is within BUST.near m and it is under BUST.kph, then the guard steers it clear but keeps its gas on and its brake off, with the boost; with the cop out of the near range, or over BUST.kph, the guard brakes for the traffic car as before", () => {
    const hunted = guarded(slow, BUST.near / 2);
    expect(hunted.throttle > 0 && hunted.brake === 0 && hunted.boost, `hunted: throttle ${hunted.throttle.toFixed(2)}, brake ${hunted.brake.toFixed(2)}, boost ${hunted.boost}`).toBeTruthy();
    expect(guarded(slow, BUST.near * 2).brake, "cop out of range: brakes").toBeGreaterThan(0.5);
    expect(guarded(fast, BUST.near / 2).brake, "over BUST.kph: brakes").toBeGreaterThan(0.5);
  });

  it("when it is pinned at a standstill against the traffic car with the cop near, then it backs out within 0.37 s (pushing 0.3 s), where without the cop it is still pushing", () => {
    expect(pinned(BUST.near / 2), "with the cop near").toBeLessThan(0);
    expect(pinned(BUST.near * 2), "with the cop out of range").toBeGreaterThanOrEqual(0);
  });
});

describe("given a racer stopped on the oval's back straight with its nose turned away from its line", () => {
  const roadYaw = Math.atan2(pt.tx, pt.tz);
  const facing = (turn: number): AiCar => ({ ...onRoad(oval, 0, s0, 0, 0), yaw: roadYaw + turn });

  it("when its nose is 2.8 rad off, then it reverses with the wheel toward the line; at 1.2 rad it drives forward instead", () => {
    const away = facing(2.8);
    const brain = new RaceBrain(oval, 1);
    const out = brain.think(away, [away], RACING, DT);
    expect(Math.abs(brain["alpha"]), `heading error ${brain["alpha"].toFixed(2)} rad`).toBeGreaterThan(1.9);
    expect(out.throttle, "reverses").toBe(REVERSE_THROTTLE);
    expect(out.steer, "with the lock toward the line").toBe(Math.sign(brain["alpha"]));
    const slant = facing(1.2);
    expect(new RaceBrain(oval, 1).think(slant, [slant], RACING, DT).throttle, "1.2 rad off it drives forward").toBeGreaterThan(0);
  });

  it("when it reverses against something that does not move (no motion under reverse gas), then once the stuck test trips it drives forward instead, with no back-out", () => {
    const away = facing(2.8);
    const brain = new RaceBrain(oval, 1);
    let recovered = false;
    let reversed = false;
    let forwardAt = -1;
    for (let k = 0; k < 1.6 / DT && forwardAt < 0; k++) {
      const t = brain.think(away, [away], RACING, DT).throttle;
      recovered ||= brain["recover"][0]! > 0;
      if (t < 0) reversed = true;
      else if (reversed && t > 0) forwardAt = k;
    }
    expect(reversed, "it reversed first").toBeTruthy();
    expect(forwardAt * DT, `forward at ${(forwardAt * DT).toFixed(2)} s: the stuck test trips at the patience + 0.4 s (0.95 to 1.35 s) of reverse gas without motion`).toBeGreaterThan(0.9);
    expect(forwardAt >= 0 && !recovered, `forward at step ${forwardAt}, backed out ${recovered}`).toBeTruthy();
  });
});

const rally = new Track(TRACKS.find((j) => parseTrack(j).id === "rally")!);

describe("given a racer at 30 m/s on rally's loop short of a shortcut mouth whose coin for it is heads", () => {
  /** The route racer 0 plans after one think `short` m before the mouth, with a rival at the same 30 m/s `behind` m back in its lane (none: -1); -1 is the loop. */
  const entry = (short: number, behind: number): number => {
    const brain = new RaceBrain(rally, 2);
    let lap = 0;
    while (!brain["takes"](0, lap, 0)) lap++;
    const wrap = (s: number): number => (s + rally.length) % rally.length;
    const s = wrap(brain["mouthS"][0]! - short);
    const me = onRoad(rally, 0, s, 0, 30);
    const cars = behind < 0 ? [me] : [me, onRoad(rally, 1, wrap(s - behind), 0, 30)];
    brain.think(me, cars, { next: (rally.shortcuts[0]!.from + 1) % rally.gates.length, lap }, DT);
    return brain["entry"];
  };

  it("when it is 80 m short of the mouth (the car brakes for it from here) or 30 m short (the coin is tossed), then with no rival it takes the shortcut", () => {
    expect(entry(80, -1), "80 m short").toBe(0);
    expect(entry(30, -1), "30 m short").toBe(0);
  });

  it("when a rival 15 m behind it would be cut across by its braking turn-in, then it keeps the loop at 80 m and at 30 m short; with the rival 60 m behind (over a second of its speed) it takes the shortcut", () => {
    expect(entry(80, 15), "80 m short, rival 15 m back").toBe(-1);
    expect(entry(30, 15), "30 m short, rival 15 m back").toBe(-1);
    expect(entry(80, 60), "80 m short, rival 60 m back").toBe(0);
    expect(entry(30, 60), "30 m short, rival 60 m back").toBe(0);
  });
});

/** Where the oval's straight on x = -55 is (m of arc): it runs from (-55, -42), 42 m before the start line, to (-55, 42), 84 m on which the road is straight; 35 m short of the line is inside it, with 40 m ahead of that inside it too. */
const flatS = oval.length - 35;
const ahead = (s: number): number => (flatS + s) % oval.length;

describe("given a racer at 30 m/s on a straight of the oval, 25 m behind a rival in its own lane", () => {
  /** Racer 0's follow speed after one think with the rival doing `speed` m/s (NaN: it is not following, it goes round). */
  const follow = (speed: number): number => {
    const brain = new RaceBrain(oval, 2);
    const me = onRoad(oval, 0, flatS, 0, 30);
    brain.think(me, [me, onRoad(oval, 1, ahead(25), 0, speed)], RACING, DT);
    return brain["planFollow"][0]!;
  };

  it("when the rival does 5 m/s, so the car reaches it in 0.76 s and a lane change clear of its lane takes 0.88 s, then it follows the rival instead of swinging across its tail; at 15 m/s (1.27 s to reach it) it goes round", () => {
    expect(Number.isNaN(follow(5)), `follow speed ${follow(5)}`).toBe(false);
    expect(Number.isNaN(follow(15)), `follow speed ${follow(15)}`).toBe(true);
  });
});

describe("given a racer at 30 m/s on a straight of the oval, 40 m behind a rival doing 15 m/s in the middle of the road, whose own line is left of the rival", () => {
  /** The lateral (m, + left) racer 0 plans at `offset` m from the rival's lane, with both sides free. */
  const chosen = (offset: number): number => {
    const brain = new RaceBrain(oval, 2);
    brain["traits"][0] = { ...brain["traits"][0]!, side: 1 };
    const me = onRoad(oval, 0, flatS, offset, 30);
    const cars = [me, onRoad(oval, 1, ahead(40), 0, 15)];
    brain.think(me, cars, RACING, DT);
    return brain["line"](me, brain["traits"][0]!, cars);
  };

  it("when it is 2 m right of the rival's lane, then it passes on the right and does not swap to the left of the rival, though its own line is there; from 2 m left it passes on the left", () => {
    expect(chosen(-2), "from the right").toBeLessThan(-2);
    expect(chosen(2), "from the left").toBeGreaterThan(2);
  });
});

describe("given a racer at 30 m/s on a straight of the oval, 0.5 m right of a rival's lane that it reaches in 0.9 s, with two traffic cars holding every line on the right", () => {
  /** The lateral (m, + left) racer 0 plans: the rival (id 1) 15 m ahead at 20 m/s on the centre line, traffic cars (ids 2, 3) 16 m ahead at 3.5 m and 7 m right of it. */
  const chosen = (): number => {
    const brain = new RaceBrain(oval, 2);
    brain.setAggression(0, 0);
    const me = onRoad(oval, 0, flatS, -0.5, 30);
    const cars = [me, onRoad(oval, 1, ahead(15), 0, 20), onRoad(oval, 2, ahead(16), -3.5, 20), onRoad(oval, 3, ahead(16), -7, 20)];
    brain.think(me, cars, RACING, DT);
    return brain["line"](me, brain["traits"][0]!, cars);
  };

  it("when the left edge of the rival's lane takes 1.03 s to cross to ((2.8 + 0.5) / 3.2 m/s) against the 0.9 s it takes to reach it ((15 - 6) / (30 - 20)), then every left line is dropped, and with every right line held the biggest gap among the right lines is taken (the midpoint of the two traffic cars, 5.25 m right), not the road's left edge past the rival", () => {
    expect(chosen(), "the line chosen (m, + left of the rival's lane at 0)").toBeLessThan(0);
  });
});

describe("given a racer boxed in behind a rival at 0 with traffic cars 3 m and 8 m to its left, a gap of 2.5 m clear between them and the wanted line 5.2 m left, 2.2 m clear", () => {
  /** The line `biggestGap` picks (m, + left) with those cars in the blocker's window and `want` as the only candidate. */
  const picked = (): number => {
    const brain = new RaceBrain(oval, 2);
    brain["nearCount"] = 3;
    brain["nearId"].set([1, 2, 3]);
    brain["nearAhead"].set([10, 10, 10]);
    brain["nearLat"].set([0, 3, 8]);
    brain["cand"][0] = 5.2;
    return brain["biggestGap"](1, 0, 1, 10, 9, 5.2, false, 0, Infinity, 0);
  };

  // mutation: sed -i 's/^const GAP_TIE = 0.5;/const GAP_TIE = 0;/' src/game/ai/race-ai.ts
  it("when the biggest gap is only 0.3 m clearer than the wanted line, then the wanted line is kept: gaps within half a metre are equally big, and the wanted line is held by fewer cars", () => {
    expect(picked(), "the line chosen (m, + left of the rival's lane at 0)").toBeCloseTo(5.2, 6);
  });
});

describe("given a racer boxed in behind a rival at 0 that cuts across the road leftward at 5 m/s, traffic 7 m to its right and 5 m to its left, and either lane change too slow to finish before it reaches the rival", () => {
  it("when the biggest gap is past the rival on the left, the side it drives into, then that gap is skipped and the racer takes the right edge behind it", () => {
    const brain = new RaceBrain(oval, 2);
    brain["nearCount"] = 3;
    brain["nearId"].set([1, 2, 3]);
    brain["nearAhead"].set([10, 10, 10]);
    brain["nearLat"].set([0, -7, 5]);
    brain["cand"][0] = -9;
    brain["cand"][1] = 9;
    expect(brain["biggestGap"](2, 0, 1, 10, 9, 0, false, 0, 0.5, 5), "the line chosen (m, + left)").toBe(-9);
    expect(brain["biggestGap"](2, 0, 1, 10, 9, 0, false, 0, Infinity, 0), "control: with no rival to cross, the bigger left gap").toBe(9);
  });
});

const kicker = new Track(TRACKS.find((j) => parseTrack(j).id === "stunt")!);

describe("given a racer at 25 m/s on the stunt course 11 m short of the kicker's crest, 20 m behind a rival doing 15 m/s in its lane", () => {
  /** The speed (m/s) racer 0 plans to follow the rival at on `track` `s` m along (NaN: it goes round). */
  const follow = (track: Track, s: number): number => {
    const brain = new RaceBrain(track, 2);
    brain.setAggression(0, 0);
    const me = onRoad(track, 0, s, 0, 25);
    brain.think(me, [me, onRoad(track, 1, s + 20, 0, 15)], RACING, DT);
    return brain["planFollow"][0]!;
  };

  // mutation: sed -i 's/(crestSpeed(this.path, s + d) < speed) return true;/(crestSpeed(this.path, s + d) < 0) return true;/' src/game/ai/race-ai.ts
  it("when the car would fly the crest at 25 m/s, then it follows the rival up to it instead of passing (an airborne car can neither steer nor brake); on the flat oval the same cars pass", () => {
    expect(Number.isNaN(follow(kicker, 886)), `follow speed on the kicker ${follow(kicker, 886)}`).toBe(false);
    expect(Number.isNaN(follow(oval, flatS)), `follow speed on the oval ${follow(oval, flatS)}`).toBe(true);
  });
});

const figure8 = new Track(TRACKS.find((j) => parseTrack(j).id === "figure-8")!);

describe("given two racers on opposite arms of the figure-8 (at 30 m/s unless said), each some metres short of the crossing", () => {
  /**
   * After 40 steps of one think each, whether racer 0 (`shortA` m short of its arm's crossing) and racer 1 (`shortB` m short of the other arm's) hold back, as the speed (m/s) each plans to follow (NaN: it goes on).
   * Both cars do `speed` m/s; `target`, when given, is the road plan's target (m/s) each last planned.
   */
  const follows = (shortA: number, shortB: number, speed = 30, target?: number): [number, number] => {
    const brain = new RaceBrain(figure8, 2);
    const arms = brain["crossS"];
    const cars = [onRoad(figure8, 0, arms[0]! - shortA, 0, speed), onRoad(figure8, 1, arms[1]! - shortB, 0, speed)];
    // The two cars plan at staggered steps (`PLAN_PHASE_STEP`): the field stands still for a plan period so both have planned.
    for (let step = 0; step < 40; step++) {
      for (const car of cars) {
        if (target !== undefined) brain["planTarget"][car.id] = target;
        brain.think(car, cars, RACING, DT);
      }
    }
    return [brain["planFollow"][0]!, brain["planFollow"][1]!];
  };

  it("when the loop is read, then the figure-8 has one crossing, two arms, and the oval none", () => {
    expect(new RaceBrain(figure8, 2)["crossS"], "figure-8's arms").toHaveLength(2);
    expect(new RaceBrain(oval, 2)["crossS"], "oval's arms").toHaveLength(0);
  });

  it("when the higher id reaches it 0.17 s after the lower (55 m short against 50), then the higher id slows to arrive after the other has cleared it and the lower id does not", () => {
    const [first, second] = follows(50, 55);
    expect(Number.isNaN(first), `racer 0 follow ${first}`).toBe(true);
    expect(second, "racer 1 follow (m/s)").toBeLessThan(25);
  });

  it("when the lower id reaches it 0.3 s after the higher (59 m short against 50), then the lower id is the one that slows", () => {
    const [low, high] = follows(59, 50);
    expect(low, "racer 0 follow (m/s)").toBeLessThan(25);
    expect(Number.isNaN(high), `racer 1 follow ${high}`).toBe(true);
  });

  // mutation: sed -i 's/        const mine = t \/ own;/        const mine = t \/ go;/' src/game/ai/race-ai.ts
  it("when both do 20 m/s with a road plan target of 40 and the higher id is 2 m farther from the crossing (40 m short against 42), then it alone slows: each judges the order by arc over current speed, so one of them yields", () => {
    const [first, second] = follows(40, 42, 20, 40);
    expect(Number.isNaN(first), `racer 0 follow ${first}`).toBe(true);
    expect(second, "racer 1 follow (m/s)").toBeLessThan(20);
  });

  // mutation: sed -i 's/ || this.ticks - this.mainTick\[o.id\]! >= this.racers//' src/game/ai/race-ai.ts
  it("when racer 1 has been projected once and then not thought for over 40 steps of racer 0 (the player took its seat), then racer 0, 59 m short against its 50, is no longer held back by it; with both thinking, it is", () => {
    const brain = new RaceBrain(figure8, 2);
    const arms = brain["crossS"];
    const cars = [onRoad(figure8, 0, arms[0]! - 59, 0, 30), onRoad(figure8, 1, arms[1]! - 50, 0, 30)];
    brain.think(cars[1]!, cars, RACING, DT);
    for (let step = 0; step < 40; step++) brain.think(cars[0]!, cars, RACING, DT);
    expect(Number.isNaN(brain["planFollow"][0]!), `racer 0 follow ${brain["planFollow"][0]}`).toBe(true);
    for (let step = 0; step < 40; step++) for (const car of cars) brain.think(car, cars, RACING, DT);
    expect(brain["planFollow"][0]!, "racer 0 follow with racer 1 thinking (m/s)").toBeLessThan(25);
  });

  it("when the later one reaches it 1.5 s after the other (75 m short against 30), then it is already slower to arrive than the other's clearing needs, and neither slows (guard)", () => {
    const [low, high] = follows(75, 30);
    expect(Number.isNaN(low), `racer 0 follow ${low}`).toBe(true);
    expect(Number.isNaN(high), `racer 1 follow ${high}`).toBe(true);
  });
});
