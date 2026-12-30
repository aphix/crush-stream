import { describe, expect, it } from "vitest";
import { AutoWatch, WATCH, type Cand, type Wreck } from "./auto-watch.ts";

/** A car parked far from every other (no contact, no battle: nothing happens to it), place id + 1. */
function car(id: number, over: Partial<Cand> = {}): Cand {
  return { id, x: id * 500, z: 0, vx: 0, vz: 0, place: id + 1, split: null, stopped: 0, air: false, racing: true, down: false, limp: false, winning: false, ...over };
}

/** Cars `a` and `b` head on, `gap` m apart on a line at z = 1000, each doing `v` m/s toward the other: contact in gap / 2v s at 2v closing. */
function headOn(a: number, b: number, gap: number, v: number): [Cand, Cand] {
  return [car(a, { x: 0, z: 1000 + a, vx: v }), car(b, { x: gap, z: 1000 + a, vx: -v })];
}

/** A logged switch, field by field (a missing entry fails on `t`). */
function expectSwitch(entry: AutoWatch["log"][number] | undefined, t: number, from: number, to: number, why: string) {
  expect(entry?.t, "switch t").toBe(t);
  expect(entry?.from, "switch from").toBe(from);
  expect(entry?.to, "switch to").toBe(to);
  expect(entry?.why, "switch why").toBe(why);
}

/** A car already held at `t`: Auto on car 0 from `t` with `cuts`. */
function watching(t = 0, cuts = -1): AutoWatch {
  const w = new AutoWatch();
  w.follow(0, t, cuts);
  return w;
}

const NONE: Wreck[] = [];

describe("given the Auto spectator view is following a car with nothing going on (an idle car), while other cars could be of more interest", () => {
  it("when another pair of cars is 1 s from a head-on contact, then the view leaves the idle car for that contact once it has watched 4 s (logged with the reason `contact`), and at 3.9 s it stays", () => {
    // 14 m apart at 7 m/s each: contact in 1 s (not under crashTtc), closing 14 m/s.
    const field = [car(0), ...headOn(1, 2, 14, 7)];
    const early = watching(0.1);
    expect(early.step(4, field, NONE, -1, true), "3.9 s on the car: stays").toBe(0);
    expect(early.log.length).toBe(0);
    const w = watching(0);
    for (let t = 0; t < WATCH.floor; t += 0.25) expect(w.step(t, field, NONE, -1, true), `stays at ${t}`).toBe(0);
    expect(w.step(4, field, NONE, -1, true), "held 4 s: switches").toBe(1);
    expect(w.log, "switches logged").toHaveLength(1);
    expectSwitch(w.log[0], 4, 0, 1, "contact");
  });

  it("when the camera is between cuts, then the idle car is kept, and the next camera cut moves the view to the car about to make contact (the imminent-crash exception aside)", () => {
    const field = [car(0), ...headOn(1, 2, 14, 7)];
    const w = watching(0, 0);
    expect(w.step(10, field, NONE, 0, false)).toBe(0);
    expect(w.step(10.25, field, NONE, 1, true), "the next cut takes it").toBe(1);
  });

  it("when the view leaves the car because of a wreck, a police bust, a close battle or a sudden slowdown, then the logged reason names it: wreck, bust, battle or jolt", () => {
    const why = (field: Cand[], wrecks: Wreck[] = NONE): string => {
      const w = watching(0);
      w.step(0, field, wrecks, -1, true);
      w.step(5, field, wrecks, -1, true);
      return w.log[0]?.why ?? "none";
    };
    expect(why([car(0), car(1)], [{ cars: 1 << 1, age: 0.5, score: 6 }])).toBe("wreck");
    expect(why([car(0), car(1, { stopped: 3 })])).toBe("bust");
    // Places 2 and 3, 20 m apart, 0.3 s apart at the last gate.
    expect(why([car(0, { split: 0 }), car(1, { split: 5 }), car(2, { split: 5.3, x: 520 })])).toBe("battle");
    // A car that was doing 20 m/s and is now at 8: a hit or a hard brake.
    const w = watching(0);
    for (let t = 0; t < 2; t += 0.25) w.step(t, [car(0), car(1, { vx: 20 })], NONE, -1, true);
    for (let t = 2; t < 4; t += 0.25) w.step(t, [car(0), car(1, { vx: 20 })], NONE, -1, true);
    expect(w.step(4, [car(0), car(1, { vx: 8 })], NONE, -1, true)).toBe(1);
    expect(w.log[0]!.why).toBe("jolt");
  });

  it("when a wreck has gone quiet, a lone 20 km/h tap happens, or a car is only airborne, then none is worth leaving the car for", () => {
    const w = watching(0);
    const field = [car(0), car(1, { air: true }), car(2)];
    expect(w.step(5, field, [{ cars: 1 << 2, age: 1.6, score: 20 }], -1, true), "ledger cluster past QUIET_GAP").toBe(0);
    expect(w.step(6, field, [{ cars: 1 << 2, age: 0.1, score: 2.3 }], -1, true), "a 20 km/h tap (score 2.3)").toBe(0);
    expect(w.step(7, field, NONE, -1, true), "air alone").toBe(0);
  });

  it("when the watched car is in a contact, or has just overtaken, then the view stays on it, and only leaves once the overtake is 3 s old", () => {
    const hot = car(3, { stopped: 3 });
    // Car 0 itself in a head-on with car 4, closing 12, 1.2 s out: interest well over idle.
    const [a, b] = headOn(0, 4, 14.4, 6);
    const w = watching(0);
    expect(w.step(5, [a, car(1), car(2), hot, b], NONE, -1, true), "in a contact").toBe(0);
    // Steps are 0.25 s apart: a car unseen for half a second starts its history over.
    const p = watching(0);
    const bust = car(1, { stopped: 3 });
    for (let t = 0; t < 5; t += 0.25) {
      const place = t < 2 ? 3 : 2;
      const got = p.step(t, [car(0, { place }), bust], NONE, -1, true);
      if (t < 4.75) expect(got, `overtook at 2 s, still watched at ${t}`).toBe(0);
    }
    expect(p.step(5, [car(0, { place: 2 }), bust], NONE, -1, true), "3 s on: idle again, leaves").toBe(1);
    expect(p.log[0]!.why).toBe("bust");
  });
});

describe("given the Auto spectator view is following a car while other cars keep becoming interesting", () => {
  it("when every other car is held beside a police car for 60 s, then the view switches at least 10 times but never moves more than once per 4 s", () => {
    // Every car but the watched one is held beside a police car (bust interest); the watched one never is.
    const w = watching(0);
    for (let t = 0; t < 60; t += 0.25) {
      const field = [0, 1, 2, 3].map((i) => car(i, { stopped: i === w.current ? 0 : 3 }));
      w.step(t, field, NONE, -1, true);
    }
    expect(w.log.length, `${w.log.length} switches in 60 s`).toBeGreaterThanOrEqual(10);
    for (let k = 1; k < w.log.length; k++) expect(w.log[k]!.t - w.log[k - 1]!.t, `switch ${k} came ${w.log[k]!.t - w.log[k - 1]!.t} s after the one before`).toBeGreaterThanOrEqual(WATCH.floor);
  });

  it("when 400 s of constant switching pass, then the switch log keeps only the last 32 switches", () => {
    const w = watching(0);
    for (let t = 0; t < 400; t += 0.25) {
      const field = [0, 1].map((i) => car(i, { stopped: i === w.current ? 0 : 3 }));
      w.step(t, field, NONE, -1, true);
    }
    expect(w.log.length).toBe(32);
    expect(w.log[31]!.t).toBeGreaterThan(380);
  });
});

describe("given the Auto spectator view in a field where some cars are no longer racing", () => {
  it("when cars that are not racing (finished, out, did not finish, respawning or police) are the most interesting, then the view is never switched to them, and rotation skips them too", () => {
    const w = watching(0);
    const field = [car(0), car(1, { racing: false, stopped: 4, air: true }), car(2, { racing: false, x: 14, z: 0, vx: -7 }), car(3, { racing: false, x: 0, z: 0, vx: 7 })];
    for (let t = 0; t < 60; t += 0.25) w.step(t, field, [{ cars: 1 << 1, age: 0, score: 20 }], 3 * t, true);
    expect(w.current).toBe(0);
    expect(w.log.length).toBe(0);
    // Rotation skips them too: the next car by place is the racing one after.
    const r = watching(0, 0);
    const f2 = [car(0), car(1, { racing: false }), car(2)];
    r.step(1, f2, NONE, 3, true);
    expect(r.step(5, f2, NONE, 3, true)).toBe(2);
  });

  it("when the watched car finishes, then the view leaves it for the best racing car after 1 s, not 4 s, and without waiting for a camera cut", () => {
    const w = watching(0);
    const field = [car(0, { racing: false }), car(1), car(2, { stopped: 3 })];
    expect(w.step(0.75, field, NONE, 0, false), "under the 1 s floor").toBe(0);
    expect(w.step(1, field, NONE, 0, false)).toBe(2);
    expect(w.log, "switches logged").toHaveLength(1);
    expectSwitch(w.log[0], 1, 0, 2, "invalid");
  });

  it("when no car is racing, then the view stays where it is", () => {
    const w = watching(0);
    expect(w.step(10, [car(0, { racing: false }), car(1, { racing: false })], NONE, 0, true)).toBe(0);
  });
});

describe("given the Auto spectator view has no car to follow yet", () => {
  it("when it first steps over a field of three cars, then it starts on the leader", () => {
    const w = new AutoWatch();
    expect(w.step(0, [car(0, { place: 3 }), car(1, { place: 1 }), car(2, { place: 2 })], NONE, -1, true)).toBe(1);
  });
});

describe("given the Auto spectator view is rotating between four plain cars", () => {
  const field = [car(0), car(1), car(2), car(3)];

  it("when the camera has shot the watched car 3 times, then the view moves to the next car by place, wrapping from last to the leader, but not after 2 shots, between cuts, or before 4 s", () => {
    const w = watching(0, 10);
    expect(w.step(6, field, NONE, 12, true), "2 shots").toBe(0);
    expect(w.step(6, field, NONE, 13, false), "3 shots but no cut now").toBe(0);
    expect(w.step(3.75, field, NONE, 13, true), "held under 4 s").toBe(0);
    expect(w.step(6, field, NONE, 13, true)).toBe(1);
    expectSwitch(w.log[0], 6, 0, 1, "rotate");
    // Shots count from the switch: the counter at the switch was 13.
    expect(w.step(12, field, NONE, 15, true)).toBe(1);
    expect(w.step(12.25, field, NONE, 16, true)).toBe(2);
    // Last place wraps to the leader.
    const last = new AutoWatch();
    last.follow(3, 0, 0);
    expect(last.step(9, field, NONE, 3, true)).toBe(0);
  });

  it("when the camera makes no cuts, then the view rotates on the clock, after 3 shots of 7 s (21 s)", () => {
    const w = watching(0);
    expect(w.step(20.75, field, NONE, -1, true)).toBe(0);
    expect(w.step(21, field, NONE, -1, true)).toBe(1);
    expect(w.log[0]!.why).toBe("rotate");
  });

  it("when something is going on at another car (held beside a police car), then rotation picks it over the next car by place", () => {
    const w = watching(0, 0);
    const f = [car(0), car(1), car(2, { stopped: 1.2 }), car(3)];
    expect(w.step(6, f, NONE, 3, true)).toBe(2);
  });

  it("when the watched car is mid-crash, then rotation never moves away from it, but when it is in a plain contact, rotation moves to the other car of that contact", () => {
    const wreck = [{ cars: 1 << 0, age: 0.2, score: 8 }];
    const w = watching(0, 0);
    for (let t = 0; t < 60; t += 0.25) expect(w.step(t, field, wreck, Math.floor(t), true), `at ${t}`).toBe(0);
    // A contact scores ~0.6: under `hot`.
    const [a, b] = headOn(0, 1, 14, 7);
    const c = watching(0, 0);
    // The best car to go to is the other half of the same contact.
    expect(c.step(6, [a, b, car(2), car(3)], NONE, 3, true)).toBe(1);
    expect(c.log[0]!.why).toBe("rotate");
  });
});

describe("given the Auto spectator view is following a car while two other cars, 16 m apart at 10 m/s each, are 0.8 s from a head-on crash", () => {
  // 16 m apart at 10 m/s each: contact in 0.8 s, closing 20 m/s (72 km/h).
  const crash = [car(0), ...headOn(1, 2, 16, 10)];

  it("when the watched car has been held 4 s, then the view switches to the crash even between cuts and not before, and stays on it once there", () => {
    const w = watching(0, 0);
    expect(w.step(3.75, crash, NONE, 0, false), "under the 4 s floor").toBe(0);
    expect(w.step(4, crash, NONE, 0, false)).toBe(1);
    expect(w.log[0]?.why, "why").toBe("crash");
    // Now in the crash itself: no further switch off it.
    expect(w.step(10, crash, NONE, 0, false)).toBe(1);
  });

  it("when the pair closes at only 10 m/s, or the two cars miss each other, then the view does not leave between cuts", () => {
    const tap = [car(0), ...headOn(1, 2, 8, 5)];
    const miss = [car(0), car(1, { x: 0, z: 1000, vx: 10 }), car(2, { x: 16, z: 1010, vx: -10 })];
    for (const field of [tap, miss]) {
      const w = watching(0, 0);
      for (let t = 0; t < 8; t += 0.25) expect(w.step(t, field, NONE, 0, false)).toBe(0);
    }
  });

  it("when the watched car is itself in the crash, then the view is not left and no switch is logged", () => {
    const w = new AutoWatch();
    w.follow(1, 0, 0);
    expect(w.step(5, crash, NONE, 0, false)).toBe(1);
    expect(w.log.length).toBe(0);
  });
});

/** Cars `ids` standing 3 m apart in a row round (x, 0). */
function standing(ids: readonly number[], x: number, over: Partial<Cand> = {}): Cand[] {
  return ids.map((id, k) => car(id, { x: x + 3 * k, ...over }));
}

/** The ledger's cluster of cars `ids`, its last impact `age` s ago. */
function wreckOf(ids: readonly number[], age: number, score = 8): Wreck {
  return { cars: ids.reduce((bits, id) => bits | (1 << id), 0), age, score };
}

describe("given the Auto spectator view is on a car that has just been struck, while two other cars are forever about to meet head-on", () => {
  /** Runs quarter-second steps from `from` to `to`; car 0 was struck at `blowAt`. */
  const run = (w: AutoWatch, field: Cand[], from: number, to: number, blowAt: number, ids: readonly number[] = [0]): void => {
    for (let t = from; t <= to; t += 0.25) w.step(t, field, t >= blowAt ? [wreckOf(ids, t - blowAt)] : NONE, 0, false);
  };

  // mutation: sed -i 's/^    if (crash > 0) return this.current;/    \/\/ gone/' src/game/match/auto-watch.ts
  it("when 4 s are up, then the view stays with the struck car until 3 s after the blow, and leaves for the coming crash then", () => {
    const field = [car(0), ...headOn(1, 2, 16, 10)];
    const w = watching(0, 0);
    run(w, field, 0, 5.75, 3);
    expect(w.current, "2.75 s after the blow").toBe(0);
    run(w, field, 6, 6, 3);
    expect(w.current, "3 s after it").toBe(1);
    expectSwitch(w.log[0], 6, 0, 1, "crash");
  });

  // mutation: sed -i 's/ || isWrecked) h.blowAt = t;/) h.blowAt = t;/' src/game/match/auto-watch.ts
  it("when the blow wrecked it, then the view stays on the wreck as long as on any struck car", () => {
    const [a, b] = headOn(1, 2, 16, 10);
    const w = watching(0, 0);
    w.step(3, [car(0), car(1), car(2)], NONE, 0, false);
    const wrecked = [car(0, { racing: false, down: true }), a, b];
    for (let t = 3.25; t < 6.25; t += 0.25) expect(w.step(t, wrecked, NONE, 0, false), `the wreck at ${t}`).toBe(0);
    expect(w.step(6.25, wrecked, NONE, 0, false), "3 s after it was wrecked").toBe(1);
  });

  // mutation: sed -i 's/^        if (h.loss.step(speed, t - h.seen) >= WATCH.blow || isWrecked)/        if (isWrecked)/' src/game/match/auto-watch.ts
  it("when a wall takes 12 m/s off it at once, which no ledger tells, then the view stays with it for 3 s; braking as hard as a car can does not hold it", () => {
    const others = headOn(1, 2, 16, 10);
    const watchedAfter = (speeds: (t: number) => number): number => {
      const w = watching(0, 0);
      for (let t = 0; t <= 4.5; t += 0.05) w.step(t, [car(0, { vx: speeds(t) }), ...others], NONE, 0, false);
      return w.current;
    };
    expect(watchedAfter((t) => (t < 3 ? 25 : 13)), "into the wall at 3 s").toBe(0);
    expect(watchedAfter((t) => Math.max(22, 30 - Math.max(0, t - 3) * 28)), "braked from 30 to 22 m/s at 3 s").toBe(1);
  });
});

describe("given the Auto spectator view is on a car in a pile", () => {
  const others = headOn(10, 11, 16, 10);

  // mutation: sed -i 's/if (this.pile\[k\]! <= this.crash || !near(a, cands\[k\]!)) continue;/if (k !== cur || this.pile[k] === 0) continue;/' src/game/match/auto-watch.ts
  it("when cars go on running into the pile, then the view stays though its own car was never struck, and leaves 3 s after the last blow", () => {
    const w = watching(0, 0);
    // Cars 0 to 4 stand over 12 m, 1 to 4 since a crash at 2 s; car 5 stands 24 m from the watched one, in the pile of the others.
    const field = [...standing([0, 1, 2, 3, 4], 0), car(5, { x: 24 }), ...others];
    const blows = (t: number, last: number): Wreck[] => [wreckOf([5], last), ...(t >= 2 ? [wreckOf([1, 2, 3, 4], t - 2)] : [])];
    for (let t = 0; t < 8; t += 0.25) expect(w.step(t, field, blows(t, t % 2), 0, false), `blows go on at ${t}`).toBe(0);
    for (let t = 8; t < 10.75; t += 0.25) w.step(t, field, blows(t, t - 8), 0, false);
    expect(w.current, "2.5 s after the last blow").toBe(0);
    expect(w.step(11, field, NONE, 0, false), "the pile rests").toBe(10);
  });

  // mutation: sed -i 's/Math.max(WATCH.pile, 2 \* crash, crash + WATCH.more)/WATCH.pile/' src/game/match/auto-watch.ts
  it("when another pile goes on elsewhere, then the view leaves for it only if it has twice the cars and three more", () => {
    const switched = (mine: number, theirs: number): number => {
      const w = watching(0, 0);
      const here = Array.from({ length: mine }, (_, k) => k);
      const there = Array.from({ length: theirs }, (_, k) => 12 + k);
      const field = [...standing(here, 0), ...standing(there, 300, { z: 400 }).map((c, k) => ({ ...c, x: 300 + (k % 4) * 3, z: 400 + Math.floor(k / 4) * 3 }))];
      for (let t = 0; t <= 5; t += 0.25) w.step(t, field, [wreckOf(here, 0.5), wreckOf(there, 0.5)], 0, false);
      return w.current;
    };
    expect(switched(5, 9), "9 cars against 5").toBe(0);
    expect(switched(5, 10), "10 against 5").toBeGreaterThanOrEqual(12);
    expect(switched(2, 4), "4 against 2").toBe(0);
    expect(switched(2, 5), "5 against 2").toBeGreaterThanOrEqual(12);
  });

  // mutation: sed -i 's/^    } else if (held >= WATCH.invalidFloor \&\& t - this.pileAt < WATCH.rest) {/    } else if (false) {/; s/if (cur < 0 || this.putBack) {/if (cur < 0) {/' src/game/match/auto-watch.ts
  it("when the watched car is put back on the course, then the view does not go along but to another car of the pile", () => {
    const w = watching(0, 0);
    const pile = standing([1, 2, 3, 4], 3);
    for (let t = 0; t < 2; t += 0.25) w.step(t, [car(0, { racing: false, down: true }), ...pile, ...others], [wreckOf([1, 2, 3, 4], 0.2)], 0, false);
    expect(w.current, "it lies in the pile").toBe(0);
    const to = w.step(2, [car(0, { x: 900 }), ...pile, ...others], [wreckOf([1, 2, 3, 4], 0.2)], 0, false);
    expect(to >= 1 && to <= 4, `went to car ${to}`).toBe(true);
  });

  // mutation: sed -i 's/ \&\& !this.putBack) {/) {/' src/game/match/auto-watch.ts
  // mutation: sed -i 's/      if (isPutBack \&\& c.id === this.current) this.putBack = true;/      void isPutBack;/' src/game/match/auto-watch.ts
  it("when the watched car is put back beside another pile, then the view stays with the one it was in", () => {
    const w = watching(0, 0);
    const mine = standing([5, 6, 7, 8], 3);
    const theirs = standing([1, 2, 3, 4], 900);
    const blows = [wreckOf([5, 6, 7, 8], 0.2), wreckOf([1, 2, 3, 4], 0.2)];
    for (let t = 0; t < 2; t += 0.25) w.step(t, [car(0, { racing: false, down: true }), ...theirs, ...mine], blows, 0, false);
    expect(w.step(2, [car(0, { x: 896 }), ...theirs, ...mine], blows, 0, false)).toBeGreaterThanOrEqual(5);
  });

  // mutation: sed -i 's/^    } else if (held >= WATCH.invalidFloor \&\& t - this.pileAt < WATCH.rest) {/    } else if (false) {/' src/game/match/auto-watch.ts
  it("when the watched car drives on out of a pile that goes on without it, then the view stays with the pile, on its slowest car, 1 s after it came at the earliest", () => {
    const pile = [car(1, { x: 3, vx: 2 }), car(2, { x: 6, vx: 1 }), car(3, { x: 9, vx: 3 }), car(4, { x: 12, vx: 3 })];
    const drivesOnAt = (start: number): AutoWatch => {
      const w = watching(0, 0);
      for (let t = 0; t <= 6; t += 0.25) {
        const gone = Math.max(0, t - start);
        w.step(t, [car(0, { x: -15 * gone, vx: gone > 0 ? -15 : 0 }), ...pile, ...others], [wreckOf([1, 2, 3, 4], t % 1)], 0, false);
        if (w.log.length > 0) break;
      }
      return w;
    };
    expectSwitch(drivesOnAt(2).log[0], 2.25, 0, 2, "pile");
    expectSwitch(drivesOnAt(0.25).log[0], 1, 0, 2, "pile");
  });

  // mutation: sed -i 's/(speed < WATCH.stand ? WATCH.lie : WATCH.rest)/(speed < WATCH.stand ? Infinity : WATCH.rest)/' src/game/match/auto-watch.ts
  it("when cars were wrecked together, then they count as one pile for 10 s and no more, though another car is struck among them then", () => {
    const old = standing([1, 2, 3, 4, 5, 6], 3, { racing: false, down: true });
    const pileAfter = (seconds: number): number => {
      const w = watching(0, 0);
      let t = 0;
      for (; t < seconds; t += 0.25) w.step(t, [car(0), ...old], [wreckOf([1, 2, 3, 4, 5, 6], t)], 0, false);
      w.step(t, [car(0), ...old], [wreckOf([0], 0)], 0, false);
      return w.crash;
    };
    expect(pileAfter(9), "9 s on").toBe(7);
    expect(pileAfter(11), "11 s on").toBe(1);
  });

  it("when the grid stands before the start, then a pile no blow fell in holds nobody (guard)", () => {
    const w = watching(0, 0);
    const field = [...standing([0, 1, 2, 3, 4, 5, 6, 7], 0), ...others];
    expect(w.step(5, field, NONE, 0, false)).toBe(10);
  });
});

describe("given the Auto spectator view and a car that drives on in trouble (on its side, up a wall, short of a wheel)", () => {
  // mutation: sed -i 's/^  limp: 0.7,/  limp: 0,/' src/game/match/auto-watch.ts
  it("when nothing happens to the watched car, then the view goes to the one in trouble at the next cut, keeps it past a coming crash, and lets it go after 12 s on screen", () => {
    const field = [car(0), ...headOn(1, 2, 16, 10), car(3, { limp: true, vx: 15 })];
    const w = watching(0, 0);
    expect(w.step(4, [car(0), car(3, { limp: true, vx: 15 })], NONE, 0, true)).toBe(3);
    expectSwitch(w.log[0], 4, 0, 3, "limp");
    for (let t = 4.25; t <= 16; t += 0.25) expect(w.step(t, field, NONE, 0, false), `kept at ${t}`).toBe(3);
    expect(w.step(16.25, field, NONE, 0, false), "past its 12 s").toBe(1);
  });
});

describe("given the Auto spectator view and a leader about to win", () => {
  const leader = car(3, { vx: 30, winning: true });

  // mutation: sed -i 's/if (cands\[k\]!.winning \&\& cands\[k\]!.racing) return k;/void k;/' src/game/match/auto-watch.ts
  it("when he is on his last 4 s to the line, then the view goes to him between cuts, 1 s after it came to its car at the earliest, and stays past the line for 1 s", () => {
    const w = watching(0, 0);
    expect(w.step(0.75, [car(0), leader], NONE, 0, false), "just come").toBe(0);
    expect(w.step(1, [car(0), leader], NONE, 0, false)).toBe(3);
    expectSwitch(w.log[0], 1, 0, 3, "finish");
    const others = headOn(1, 2, 16, 10);
    for (let t = 1.25; t <= 5; t += 0.25) expect(w.step(t, [car(0), leader, ...others], NONE, 0, false), `a crash elsewhere at ${t}`).toBe(3);
    const home = car(3, { vx: 30, racing: false });
    for (let t = 5.25; t < 6; t += 0.25) expect(w.step(t, [car(0), home, ...others], NONE, 0, false), `past the line at ${t}`).toBe(3);
    expect(w.step(6, [car(0), home, ...others], NONE, 0, false), "1 s past it").not.toBe(3);
  });

  // mutation: sed -i 's/ \&\& (crash === 0 || t - this.crashSince >= WATCH.young)) {/) {/' src/game/match/auto-watch.ts
  it("when the watched car has just crashed, then the view goes to him once the crash is 2 s old", () => {
    const crashed = watching(0, 0);
    crashed.step(3, [car(0), car(3)], NONE, 0, false);
    for (let t = 3.25; t < 5.25; t += 0.25) expect(crashed.step(t, [car(0), leader], [wreckOf([0], t - 3.25)], 0, false), `the crash at ${t}`).toBe(0);
    expect(crashed.step(5.25, [car(0), leader], [wreckOf([0], 2)], 0, false)).toBe(3);
  });

  it("when the watched car drives beside him, then the view stays: both are in the picture", () => {
    const w = watching(0, 0);
    expect(w.step(3, [car(0, { x: 1490, vx: 30 }), leader], NONE, 0, false)).toBe(0);
  });
});

describe("given the Auto spectator view run twice over the same pseudo-random 8-car field for 120 s", () => {
  it("when both runs are compared, then the same inputs give the same switches, and the scenario does switch", () => {
    const run = (): string => {
      const w = watching(0, 0);
      let s = 12345;
      const rnd = (): number => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
      let cuts = 0;
      for (let t = 0; t < 120; t += 0.25) {
        const field = Array.from({ length: 8 }, (_, i) => car(i, { x: rnd() * 150, z: rnd() * 150, vx: (rnd() - 0.5) * 40, vz: (rnd() - 0.5) * 40, place: 1 + ((i + Math.floor(t / 20)) % 8), stopped: rnd() < 0.03 ? 3 : 0, racing: rnd() < 0.95 }));
        if (rnd() < 0.1) cuts++;
        w.step(t, field, rnd() < 0.05 ? [{ cars: 1 << Math.floor(rnd() * 8), age: rnd(), score: rnd() * 10 }] : NONE, cuts, rnd() < 0.3);
      }
      return JSON.stringify(w.log);
    };
    const a = run();
    expect(JSON.parse(a).length, "the scenario switches").toBeGreaterThan(3);
    expect(run()).toBe(a);
  });
});
