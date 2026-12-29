import { describe, expect, it } from "vitest";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { must } from "../../kernel/must.test-util.ts";
import type { DrivenCar, OpenWorldTraffic } from "./openworld-traffic.ts";
import { HALF_LONG, HALF_WIDE } from "../contact-guard.ts";
import { WHEEL } from "./shot-wheel.ts";
import { STUCK_SECONDS } from "./traffic-constants.ts";
import { spotBlocked } from "./traffic-ports.ts";
import { Clock, cornerGap, FakeField, KinematicCar, makeTraffic, runSeconds, STEP_SECONDS } from "./traffic-world.test-util.ts";

const FAR = 1500;
/** A car this far (m) from its space is out of it and on its way. */
const AWAY_M = 14;
/** The lane is this far (m) to the left of the spaces. */
const LANE_M = 2.75;
/** It has come into its lane by now (s), and does not go round one that stands there yet. */
const IN_LANE_S = 5;
/** The spaces the rows are run at: eight, all over the city, each with another 6 m ahead of it on the same lane. */
const SPACES = 8;
const APART_M = 6;

/** Who stands round the space, as metres along the street from its middle and to the left of it (the street's side); `rolls`: on along the street at so many m/s. */
type Spot = { along: number; left?: number; rolls?: number };
type Staged = { field: FakeField; traffic: OpenWorldTraffic; trip: DrivenCar; stands: KinematicCar[]; run: (seconds: number) => void; seen: { least: number; back: number; away: number; at: number; over: number }; put: (at: Spot) => { x: number; z: number } };

/** The spaces of the rows, by number. */
function spaces(): number[] {
  const { parkingSpots: spots } = makeTraffic(new FakeField(), { movers: 1, kerb: 0 });
  const paired = Array.from({ length: spots.count - 1 }, (_, spot) => spot).filter((spot) => spots.heading[spot] === spots.heading[spot + 1] && Math.abs(hypot2(spots.x[spot + 1]! - spots.x[spot]!, spots.z[spot + 1]! - spots.z[spot]!) - APART_M) < 0.1);
  return Array.from({ length: SPACES }, (_, k) => paired[Math.floor(((k + 0.5) * paired.length) / SPACES)]!);
}

/** A cable lies where it is once its ends have stayed there for a while: it is there this long (s) before the car is told to go. */
const CABLE_LIES_S = 30;

/** A car told to leave `space` for one across the city, cars with nobody in them standing at `others`, the first two of them tied to each other with `cable`. `seen`: how near (m) it has come to any of them, how far back it has rolled, how far off it has got, when (s) it was away, and how far (m) a front corner of it has got over the street's middle (below 0: it never did). */
function told(space: number, others: readonly Spot[], { siren = false, cable = false } = {}): Staged {
  const field = new FakeField();
  while (field.cars.length < others.length + 1) field.cars.push(new KinematicCar());
  for (let id = 1; id < field.cars.length; id++) field.seats.add(id);
  field.cars[0]!.stand(FAR, FAR, 0);
  const traffic = makeTraffic(field, { movers: 2, kerb: 0, patrol: 1 });
  // Seated only until the pool has its own cars: then they are nobody's.
  for (let id = 1; id <= others.length; id++) field.seats.delete(id);
  const { parkingSpots: spots } = traffic;
  const yaw = spots.yaw[space]!;
  const put = ({ along, left = 0 }: Spot) => ({ x: spots.x[space]! + detSin(yaw) * along + detCos(yaw) * left, z: spots.z[space]! + detCos(yaw) * along - detSin(yaw) * left });
  const stands = others.map((at, index) => {
    const car = field.cars[index + 1]!;
    const { x, z } = put(at);
    car.stand(x, z, yaw);
    return car;
  });
  const clock = new Clock();
  if (cable) {
    field.tie(1, 2);
    runSeconds(field, traffic, clock, CABLE_LIES_S);
  }
  const from = clock.seconds;
  const trip = traffic.spawnDrivenCar(-1, space, traffic.nearestSpot(-spots.x[space]!, -spots.z[space]!), { urgent: siren });
  must(trip, "a car was leased");
  trip.onCall = siren;
  const car = field.cars[trip.index]!;
  const seen = { least: Infinity, back: 0, away: 0, at: Infinity, over: -Infinity };
  const run = (seconds: number): void =>
    runSeconds(field, traffic, clock, seconds, () => {
      for (const [index, { rolls }] of others.entries()) {
        if (rolls === undefined) continue;
        stands[index]!.group.position.x += detSin(yaw) * rolls * STEP_SECONDS;
        stands[index]!.group.position.z += detCos(yaw) * rolls * STEP_SECONDS;
        stands[index]!.velocity.x = detSin(yaw) * rolls;
        stands[index]!.velocity.z = detCos(yaw) * rolls;
      }
      if (car.stored) return;
      const me = car.snapshot(trip.index);
      for (const [index, other] of stands.entries()) seen.least = Math.min(seen.least, cornerGap(me, other.snapshot(index + 1)), cornerGap(other.snapshot(index + 1), me));
      const dx = me.x - spots.x[space]!;
      const dz = me.z - spots.z[space]!;
      seen.back = Math.max(seen.back, -(dx * detSin(yaw) + dz * detCos(yaw)));
      seen.away = Math.max(seen.away, hypot2(dx, dz));
      const turned = me.yaw - yaw;
      if (seen.away < AWAY_M) seen.over = Math.max(seen.over, dx * detCos(yaw) - dz * detSin(yaw) + HALF_LONG * detSin(turned) + HALF_WIDE * detCos(turned) - traffic["context"].network.parkingOffset);
      if (seen.at === Infinity && seen.away > AWAY_M) seen.at = clock.seconds - from;
    });
  return { field, traffic, trip, stands, run, seen, put };
}

/** Clear of a body by at least this much (m): a hand's width, by the drivers' own measure, which is longer and wider than any car's body. */
const CLEAR_M = 0.12;

describe("given a car told to leave its kerb space with another standing right ahead", () => {
  // mutation: sed -i 's/^      if (way !== WAY_OUT.free) exit.begin(.*$//' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when it goes at eight spaces of the city, then every time it rolls back in its space first, is away within ten seconds and touches nobody (it drove 0.9 m into the one ahead)", () => {
    for (const space of spaces()) {
      const { run, seen } = told(space, [{ along: APART_M }]);
      run(10);
      expect(seen.back, `space ${space}: metres rolled back`).toBeGreaterThan(0.3);
      expect(seen.at, `space ${space}: away at (s)`).toBeLessThan(10);
      expect(seen.least, `space ${space}: nearest to the one ahead (m)`).toBeGreaterThan(CLEAR_M);
    }
  });

  // mutation: sed -i 's/ahead: 11, beside/ahead: 7, beside/' src/game/ai/openworld-traffic/traffic-constants.ts
  it("when the one ahead stands 7 to 11 m on, not in the next space, then it is away without rolling back and touches nobody", () => {
    const [space] = spaces();
    for (const along of [7, 8, 9, 10, 11]) {
      const { run, seen } = told(space!, [{ along }]);
      run(10);
      expect(seen.at, `${along} m on: away at (s)`).toBeLessThan(10);
      expect(seen.back, `${along} m on: metres rolled back`).toBeLessThan(0.05);
      expect(seen.least, `${along} m on: nearest (m)`).toBeGreaterThan(CLEAR_M);
    }
  });

  // mutation: sed -i 's/across(other.x, other.z, yaw) - kerb >= PULL_OUT.byKerb/side >= PULL_OUT.byKerb/' src/game/ai/openworld-traffic/pull-out.ts
  it("when another stands in its lane 11.5 to 16 m on, or rolls there from 8 to 9 m on, then it comes into the lane behind that one, its nose never over the middle of the street (it swung 0.7 m into the oncoming lane)", () => {
    for (const space of spaces())
      for (const [least, most, rolls] of [[11.5, 16, 0], [8, 9, 1.5], [8, 9, 2], [8, 9, 3]] as const)
        for (let along = least; along <= most; along += 0.5) {
          const { run, seen } = told(space, [{ along: APART_M }, { along, left: LANE_M, rolls }]);
          run(IN_LANE_S);
          const told_ = `space ${space}, one ${along} m on at ${rolls} m/s`;
          expect(seen.away, `${told_}: control: it has swung out (m)`).toBeGreaterThan(3);
          expect(seen.over, `${told_}: its nose over the middle (m)`).toBeLessThan(0);
          expect(seen.least, `${told_}: nearest to either (m)`).toBeGreaterThan(CLEAR_M);
        }
  });

  // mutation: sed -i '/^    this.exit.keepOff(self, cls, others, out);/d' src/game/ai/openworld-traffic/traffic-driver.ts
  it("when the one in its lane stands there for good, 10 to 16 m on, then it waits in its space or goes round that one too, and touches neither (its flank went 0.18 m into the parked one)", () => {
    let went = 0;
    for (const space of spaces())
      for (let along = 10; along <= 16; along += 0.25) {
        const { run, seen } = told(space, [{ along: APART_M }, { along, left: LANE_M }]);
        run(14);
        expect(seen.least, `space ${space}, one ${along} m on: nearest to either (m)`).toBeGreaterThan(0);
        if (seen.at < Infinity) went++;
      }
    expect(went, "control: times it went round").toBeGreaterThan(50);
  });

  // mutation: sed -i 's/^    if (swing !== null) return this.wheels.mode\[slot\] === WHEEL.stop ? this.wheels.braked(swing) : swing;/    if (swing !== null) return swing;/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when its driver ducks half way out, then the car stops where it is; driving as ever again it goes on out, and touches nobody", () => {
    const { run, seen, traffic, trip } = told(spaces()[0]!, [{ along: APART_M }]);
    run(2);
    expect(traffic["driver"].exit.isSwinging(trip.index), "control: it is on its way out").toBe(true);
    traffic.takeWheel(trip.index, WHEEL.stop, 0, 0);
    run(1);
    const stopped = seen.away;
    run(5);
    expect(seen.away - stopped, "metres it still went").toBeLessThan(0.05);
    traffic.takeWheel(trip.index, WHEEL.his, 0, 0);
    run(8);
    expect(seen.away, "metres from its space").toBeGreaterThan(AWAY_M);
    expect(seen.least, "nearest to the parked one (m)").toBeGreaterThan(CLEAR_M);
  });

  // mutation: sed -i '/^      for (let index = 0; index < this.nearCount; index++) if (bodyGap(next, /d' src/game/ai/openworld-traffic/pull-out.ts
  it("when one stands right behind it too, then it still gets out between the two and touches neither; with the one behind up to 1.1 m nearer it never touches it either; with the two 0.8 m nearer each it stays where it is", () => {
    for (const space of spaces()) {
      const { run, seen } = told(space, [{ along: APART_M }, { along: -APART_M }]);
      run(10);
      expect(seen.at, `space ${space}: away at (s)`).toBeLessThan(10);
      expect(seen.least, `space ${space}: nearest to either (m)`).toBeGreaterThan(CLEAR_M);
    }
    for (let nearer = 0.1; nearer <= 1.1; nearer += 0.1) {
      const { run, seen } = told(spaces()[0]!, [{ along: APART_M }, { along: nearer - APART_M }]);
      run(10);
      expect(seen.least, `the one behind ${nearer.toFixed(1)} m nearer: nearest to either (m)`).toBeGreaterThan(CLEAR_M);
    }
    const tight = told(spaces()[0]!, [{ along: 5.2 }, { along: -5.2 }]);
    tight.run(20);
    expect(tight.seen.away, "with no room: metres it moved").toBeLessThan(0.05);
  });

  // mutation: sed -i 's/clearAhead(walkers, null, self.x, self.z, yaw, clearAhead(people, people?.shown ?? null, self.x, self.z, yaw, PERSON_GAP, PERSON_REACH), PERSON_REACH) < PERSON_GAP/false/' src/game/ai/openworld-traffic/pull-out.ts
  for (const who of ["a player on foot", "somebody of the city"]) {
    it(`when ${who} stands behind it, then it stays where it is for as long as that one is there, and is away once the way back is free`, () => {
      const [space] = spaces();
      const staged = told(space!, [{ along: APART_M }]);
      const at = staged.put({ along: -3.2 });
      const field = { count: 1, x: Float32Array.of(at.x), z: Float32Array.of(at.z), shown: Uint8Array.of(1) };
      if (who === "a player on foot") staged.traffic.setWalkers(field);
      else staged.traffic["driver"].people = field;
      staged.run(12);
      expect(staged.seen.away, "metres it moved with somebody behind it").toBeLessThan(0.05);
      field.x[0] = FAR;
      staged.run(10);
      expect(staged.seen.at, "away at (s)").toBeLessThan(22);
      expect(staged.seen.least, "nearest to the one ahead (m)").toBeGreaterThan(CLEAR_M);
    });
  }

  // mutation: sed -i '/^      if (this.street.cables.lyingNear(/d' src/game/ai/openworld-traffic/pull-out.ts
  it("when a cable lies across the street right behind it, then it does not roll over it: it stays until the cable is gone", () => {
    const [space] = spaces();
    const staged = told(space!, [{ along: -3.4, left: -9 }, { along: -3.4, left: 13 }, { along: APART_M }], { cable: true });
    staged.run(12);
    expect(staged.seen.away, "metres it moved with the cable behind it").toBeLessThan(0.05);
    staged.field.ties.length = 0;
    staged.run(12);
    expect(staged.seen.at, "away at (s)").toBeLessThan(24);
  });
});

describe("given a car told to leave a space where it has no room to roll back or to swing out", () => {
  const tight = [{ along: 5.2 }, { along: -5.2 }];

  // mutation: sed -i 's/if (!pushes \&\& (way === WAY_OUT.boxed || !this.wayClear(slot))) return null;/if (way === WAY_OUT.boxed || (!pushes \&\& !this.wayClear(slot))) return null;/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when its siren is on, then it pushes its way out", () => {
    const { run, seen } = told(spaces()[0]!, tight, { siren: true });
    run(12);
    expect(seen.at, "away at (s)").toBeLessThan(12);
  });

  for (const [leaves, name] of [[0, "ahead"], [1, "behind"]] as const) {
    it(`when the one ${name} drives off after 15 s, then it is away within ten more, and has touched nobody`, () => {
      const { run, seen, stands } = told(spaces()[0]!, tight);
      run(15);
      expect(seen.away, "control: it waited").toBeLessThan(0.05);
      stands[leaves]!.stand(FAR, FAR, 0);
      run(10);
      expect(seen.at, "away at (s)").toBeLessThan(25);
      expect(seen.least, "nearest to either (m)").toBeGreaterThan(CLEAR_M);
    });
  }
});

describe("given a car told to leave its space and one that keeps it there for good, nobody looking", () => {
  const keeps = { "right ahead and one right behind": [{ along: 5.2 }, { along: -5.2 }], "in the lane beside it, left there by a player": [{ along: 0.5, left: LANE_M }] };
  for (const [where, others] of Object.entries(keeps)) {
    // mutation: sed -i 's/^    } else this\.stillFor\[slot\] = this\.stillFor\[slot\]! + passDt;/    } else this.stillFor[slot] = this.leaves[slot]! < 0 ? this.stillFor[slot]! + passDt : 0;/' src/game/ai/openworld-traffic/mover-fleet.ts
    it(`when it stands ${where}, then the car waits for as long as one stuck in a jam does and is then taken away, its space free: nobody waits for ever`, () => {
      const { run, trip, seen } = told(spaces()[0]!, others);
      run(STUCK_SECONDS - 5);
      expect(seen.away, "control: it waited (m)").toBeLessThan(0.05);
      expect(trip.lost, "taken away before that").toBe(false);
      run(10);
      expect(trip.lost, "taken away by then").toBe(true);
    });
  }
});

describe("given a car on its way out of its space and the empty space ahead of it", () => {
  // mutation: sed -i '/inSpace(spots, behind, x, z, LEAVING)) return true;/d' src/game/ai/openworld-traffic/traffic-ports.ts
  it("when a car is looked for a space to stand in, then that space is refused as long as the leaving one is still in its own (a kerb car appeared there and was rammed), and free once it is away", () => {
    for (const space of spaces()) {
      const { run, seen, traffic } = told(space, []);
      expect(spotBlocked(traffic["context"], space + 1), `space ${space}: before it sets out`).toBe(false);
      run(0.3);
      expect(seen.away > 0.01 && seen.away < 1, `control: it has begun to swing out (${seen.away.toFixed(2)} m)`).toBe(true);
      expect(spotBlocked(traffic["context"], space + 1), `space ${space}: as it swings out`).toBe(true);
      run(10);
      expect(spotBlocked(traffic["context"], space + 1), `space ${space}: once it is away`).toBe(false);
    }
  });
});
