import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { LOT_SPOTS } from "../../world/openworld/repo-lot.ts";
import { OpenWorldTraffic } from "./openworld-traffic.ts";
import type { RepoDesk } from "./repo-truck.ts";
import type { TowDesk } from "./tow-truck.ts";
import { SERVICE_CARS } from "./traffic-constants.ts";
import { CARLESS } from "./traffic-ports.ts";
import { Clock, FakeField, ProximitySight, STEP_SECONDS, stepField } from "./traffic-world.test-util.ts";

const map = buildOpenWorldMap(layOutLots());
/** From the middle of the truck to that of a car on a cable of no length (m). */
const APART = 4.6;
/** Her lot, at the west end of the alley, and how far off its middle a car of its row stands at most (m). */
const LOT = { x: -61, z: -70 } as const;
const LOT_REACH = 14;
const DRIVER = 9;
/** Where the player is while cars are put where he would see them come, and how long (s) they stay without him. */
const AWAY = 600;
const HELD_S = 5;
/** The longest way out, the hook and the way back (s). */
const TOW_S = 480;
const DAY_S = 1440;
/** Parked this far (m) off the middle of its space a car is crooked. */
const CROOKED = 0.3;

/** The city's traffic with Rita Repo's truck and the garage's, which has no driver, on kinematic cars. */
class RepoCity {
  readonly field = new FakeField();
  readonly clock = new Clock();
  readonly traffic: OpenWorldTraffic;
  readonly repo: NonNullable<OpenWorldTraffic["repo"]>;
  isDue = true;
  readonly told: string[] = [];
  /** Whose car she may not tow, and who has paid. */
  readonly spared = new Set<number>();
  readonly paid = new Set<number>();
  private tied = -1;
  private length = 0;

  constructor(service: number = SERVICE_CARS.desktop) {
    const cable = {
      steady: () => {},
      lift: () => {},
      tie: (truck: number, car: number) => {
        this.tied = car;
        this.field.ties.push([truck, car]);
        this.length = this.span();
        return 0;
      },
      span: () => (this.tied < 0 ? -1 : this.span()),
      wind: (_slot: number, length: number) => void (this.length = length),
      cut: () => {
        this.tied = -1;
        this.field.ties.length = 0;
      },
    };
    const garage: TowDesk = { ...cable, door: () => 0, isReported: () => false, driver: () => -1, takeOut: () => {}, comeIn: () => {}, gone: () => {} };
    const desk: RepoDesk = {
      ...cable,
      isDue: () => this.isDue,
      driver: () => DRIVER,
      takeOut: (_index, driver) => void this.told.push(`out ${driver}`),
      comeIn: () => void this.told.push("in"),
      gone: () => void this.told.push("gone"),
      mayTow: (owner) => !this.spared.has(owner),
      hooked: (owner) => void this.told.push(`hooked ${owner}`),
      hasPaid: (owner) => this.paid.has(owner),
    };
    this.traffic = new OpenWorldTraffic(map.places, this.field.ports, new ProximitySight(this.field.ports), { movers: 8 + service, kerb: 6, patrol: 2, ambulance: 0, service }, null, null, garage, desk);
    this.repo = this.traffic.repo!;
  }

  private at(id: number): { x: number; z: number } {
    return this.field.cars[id]!.group.position;
  }

  private span(): number {
    const [truck, car] = [this.at(this.repo.carIndex), this.at(this.tied)];
    return Math.max(0, hypot2(truck.x - car.x, truck.z - car.z) - APART);
  }

  private pull(): void {
    if (this.tied < 0 || this.repo.carIndex < 0) return;
    const [truck, car] = [this.at(this.repo.carIndex), this.at(this.tied)];
    const dx = car.x - truck.x;
    const dz = car.z - truck.z;
    const scale = (APART + this.length) / Math.max(1, hypot2(dx, dz));
    if (scale < 1) this.field.cars[this.tied]!.stand(truck.x + dx * scale, truck.z + dz * scale, Math.atan2(-dx, -dz));
  }

  run(seconds: number, done: () => boolean = () => false): number {
    const from = this.clock.seconds;
    while (this.clock.seconds - from < seconds) {
      stepField(this.field, this.traffic, this.clock);
      this.pull();
      if (done()) return this.clock.seconds - from;
    }
    return Infinity;
  }

  /** Resident `resident`'s car at the kerb nearest (x, z), `off` m out of the middle of its space, put there while the player is away. */
  park(resident: number, x: number, z: number, off: number): number {
    const { traffic, field } = this;
    field.cars[0]!.stand(AWAY, AWAY, 0);
    this.run(STEP_SECONDS);
    const { parkingSpots: spots } = traffic;
    const spot = traffic.nearestSpot(x, z);
    expect(traffic["kerb"].bring(spot, resident, 0, 0, HELD_S), `the car of ${resident} stands`).toBe(true);
    traffic["context"].residentSpot[resident] = spot;
    traffic["context"].taken[spot] = 1;
    const id = traffic["kerb"].carAt(spot);
    field.cars[id]!.stand(spots.x[spot]! + Math.cos(spots.yaw[spot]!) * off, spots.z[spot]! - Math.sin(spots.yaw[spot]!) * off, spots.yaw[spot]!);
    return id;
  }

  isAtLot(id: number): boolean {
    const { x, z } = this.at(id);
    return hypot2(x - LOT.x, z - LOT.z) < LOT_REACH;
  }
}

describe("given Rita Repo's truck and residents' cars at the kerb", () => {
  it("when one stands crooked and another straight, then she tows the crooked one to her lot, its owner has no car, and the garage leaves it there", () => {
    const city = new RepoCity();
    const straight = city.park(3, -30, -34, 0);
    const crooked = city.park(4, -6, -34, CROOKED);
    city.field.cars[0]!.stand(-20, -20, 0);
    const { residentSpot } = city.traffic["context"];
    expect(city.run(TOW_S, () => city.repo.ownerAtLot[crooked] === 4), "how long it took (s)").toBeLessThan(TOW_S);
    expect(city.isAtLot(crooked), "it stands at her lot").toBe(true);
    expect(residentSpot[4], "its owner has no car").toBe(CARLESS);
    expect([city.isAtLot(straight), residentSpot[3] === CARLESS], "the straight one: at the lot, gone").toEqual([false, false]);
    city.run(120);
    expect(city.traffic.holdOf(crooked)?.astray, "how long the garage has thought it astray (s)").toBe(0);
    expect(city.told[0], "who drove").toBe(`out ${DRIVER}`);
    expect(city.told, "she is in again").toContain("in");
  });

  it("when nobody comes for a car at her lot, then after a day it is its owner's again", () => {
    const city = new RepoCity();
    const crooked = city.park(4, -6, -34, CROOKED);
    city.field.cars[0]!.stand(-20, -20, 0);
    city.run(TOW_S, () => city.repo.ownerAtLot[crooked] === 4);
    city.isDue = false;
    expect(city.run(DAY_S + 60, () => city.repo.ownerAtLot[crooked] < 0), "how long it stood there (s)").toBeGreaterThan(DAY_S - 60);
    expect(city.traffic["context"].residentSpot[4], "its owner has a car again").not.toBe(CARLESS);
  });

  it("when the owner drives off before she is there, then she goes on to the next crooked car", () => {
    const city = new RepoCity();
    const first = city.park(4, -6, -34, CROOKED);
    const second = city.park(5, 20, -34, CROOKED);
    city.field.cars[0]!.stand(-20, -20, 0);
    expect(city.run(60, () => city.repo.target >= 0), "she sets out").toBeLessThan(60);
    const [driven, left] = city.repo.target === first ? [first, second] : [second, first];
    city.traffic["kerb"].bringBack(driven);
    city.field.cars[driven]!.stored = true;
    city.run(4);
    expect(city.repo.target, "the car she is after now").toBe(left);
  });

  it("when it is not her time, or every crooked car stands next door to her lot, then she stays in", () => {
    const late = new RepoCity();
    late.isDue = false;
    late.park(4, -6, -34, CROOKED);
    late.field.cars[0]!.stand(-20, -20, 0);
    const near = new RepoCity();
    near.park(4, -70, -74, CROOKED);
    near.field.cars[0]!.stand(-50, -60, 0);
    for (const city of [late, near]) {
      city.run(60);
      expect(city.told, "nothing told").toHaveLength(0);
    }
  });

  it("when the host has a phone's one service car, then she has no truck", () => {
    expect(new RepoCity(SERVICE_CARS.phone).traffic.repo).toBe(null);
  });

  it("when the owner has paid, then the car is hers again in the space it stands in, and that space is one of the lot's", () => {
    const city = new RepoCity();
    const car = city.park(4, -6, -34, CROOKED);
    city.field.cars[0]!.stand(-20, -20, 0);
    expect(city.run(TOW_S, () => city.repo.ownerAtLot[car] === 4), "how long the tow took (s)").toBeLessThan(TOW_S);
    expect(city.told, "she told whose it is").toContain("hooked 4");
    city.paid.add(4);
    expect(city.run(5, () => city.repo.ownerAtLot[car] === -1), "till it is handed over (s)").toBeLessThan(5);
    const { residentSpot } = city.traffic["context"];
    expect(LOT_SPOTS as readonly number[], "her space").toContain(residentSpot[4]);
    expect(city.traffic["kerb"].carAt(residentSpot[4]!), "the car in it").toBe(car);
  });

  it("when the only crooked car is one she may not tow, then she stays in", () => {
    const city = new RepoCity();
    city.park(4, -6, -34, CROOKED);
    city.spared.add(4);
    city.field.cars[0]!.stand(-20, -20, 0);
    city.run(60);
    expect(city.told).toHaveLength(0);
  });
});
