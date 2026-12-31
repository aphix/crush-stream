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
  /** The car a player left, -1 for none, and whether he has it before his eyes. */
  his = -1;
  isWatched = true;
  isInIt = false;
  /** The police are after him. */
  isChased = false;
  /** Something holds the car on the cable where it is. */
  isCaught = false;
  /** It stands in a space somebody keeps. */
  isKept = false;
  /** An officer sees her. */
  isSeen = false;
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
      playersCar: (isFit) => (this.his >= 0 && isFit(this.his) ? this.his : -1),
      isWatched: () => this.isWatched,
      isChased: () => this.isChased,
      isKept: () => this.isKept,
      isDriven: () => this.isInIt,
      hookedPlayers: (car) => void this.told.push(`his ${car}`),
      keepsPlayers: () => {},
      isStopped: () => this.isSeen,
      fined: () => void this.told.push("fined"),
      dropped: (owner) => void this.told.push(`dropped ${owner}`),
      isTowed: (owner) => !this.paid.has(owner),
      gotBack: (car, end) => void this.told.push(`back ${car} ${["dropped", "hook", "lot"][end]}`),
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
    if (this.tied < 0 || this.repo.carIndex < 0 || this.isCaught) return;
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

  /** A player's car left in the street, off every space, with no resident's crooked one about. */
  function left(): RepoCity {
    const city = new RepoCity();
    city.run(STEP_SECONDS);
    city.field.cars[0]!.stand(-20, -36, 0.3);
    city.his = 0;
    return city;
  }

  it("when a player has left his car across the street and watches, then she tows it to her lot, and once he sits in it there it is his again", () => {
    const city = left();
    expect(city.run(TOW_S, () => city.repo.ownerAtLot[0]! >= 0), "how long it took (s)").toBeLessThan(TOW_S);
    expect(city.told, "she told of it").toContain("his 0");
    expect(city.isAtLot(0), "it stands at her lot").toBe(true);
    city.isInIt = true;
    city.run(2);
    expect(city.told, "he is in it").toContain("back 0 lot");
    expect(city.repo.ownerAtLot[0]).toBe(-1);
  });

  it("when he looks away by the time she is there, then she leaves it standing", () => {
    const city = left();
    city.run(5);
    city.isWatched = false;
    city.run(TOW_S);
    expect(city.told.filter((told) => told.startsWith("his"))).toHaveLength(0);
    expect(city.told, "she was out for it").toContain("in");
    expect(city.field.cars[0]!.group.position.x, "where it stands").toBeCloseTo(-20, 1);
  });

  it("when he gets into it as it hangs, then the cable is off, she tells of it and goes home without", () => {
    const city = left();
    expect(city.run(TOW_S, () => city.told.includes("his 0")), "how long till it was on the hook (s)").toBeLessThan(TOW_S);
    city.isInIt = true;
    city.run(2);
    expect(city.told).toContain("back 0 hook");
    expect(city.field.ties, "cables").toHaveLength(0);
  });

  it("when his car stands in a space as it should, then she has no business with it, unless somebody keeps that space for himself", () => {
    const city = left();
    const { parkingSpots: spots } = city.traffic;
    const spot = city.traffic.nearestSpot(-20, -36);
    city.field.cars[0]!.stand(spots.x[spot]!, spots.z[spot]!, spots.yaw[spot]!);
    city.run(60);
    expect(city.told).toHaveLength(0);
    city.isKept = true;
    expect(city.run(TOW_S, () => city.told.includes("his 0")), "in a space somebody keeps for himself: how long till it hung (s)").toBeLessThan(TOW_S);
  });

  it("when the clock is moved by hand while his car hangs on her hook, then she is in and it stands at her lot, his to fetch", () => {
    const city = left();
    expect(city.run(TOW_S, () => city.told.includes("his 0")), "how long till it was on the hook (s)").toBeLessThan(TOW_S);
    city.traffic.clockJumped();
    expect(city.repo.carIndex, "her truck").toBe(-1);
    expect(city.isAtLot(0), "his car at her lot").toBe(true);
    expect(city.told.filter((told) => told.startsWith("back")), "he has not had it back").toHaveLength(0);
    city.isInIt = true;
    city.run(2);
    expect(city.told).toContain("back 0 lot");
  });

  it("when the clock is moved by hand past the hour a neighbor has fetched hers, then it stands at the lot no more; one still owed for does", () => {
    for (const hasPaid of [true, false]) {
      const city = new RepoCity();
      const car = city.park(4, -6, -34, CROOKED);
      city.field.cars[0]!.stand(-20, -20, 0);
      expect(city.run(TOW_S, () => city.repo.ownerAtLot[car] === 4), "control: it is at the lot").toBeLessThan(TOW_S);
      if (hasPaid) city.paid.add(4);
      city.traffic.clockJumped();
      expect(city.isAtLot(car), hasPaid ? "paid for" : "owed for").toBe(!hasPaid);
      expect(city.repo.ownerAtLot[car]).toBe(hasPaid ? -1 : 4);
    }
  });

  it("when an officer sees her with a car behind her, then she is fined, leaves it there, its owner has it again, and she goes home without; seen with nothing on the hook she drives on", () => {
    const city = new RepoCity();
    const car = city.park(4, -6, -34, CROOKED);
    city.field.cars[0]!.stand(-20, -20, 0);
    city.isSeen = true;
    expect(city.run(TOW_S, () => city.told.includes("fined")), "how long till she was stopped (s)").toBeLessThan(TOW_S);
    expect(city.told, "it was on the hook by then").toContain("hooked 4");
    expect(city.told, "its owner").toContain("dropped 4");
    expect(city.traffic["context"].residentSpot[4]).not.toBe(CARLESS);
    city.run(TOW_S, () => city.told.includes("in"));
    expect(city.isAtLot(car), "it is at her lot").toBe(false);
    expect(city.told.filter((told) => told === "fined"), "fines").toHaveLength(1);
    const next = city.park(5, 20, -34, CROOKED);
    city.field.cars[0]!.stand(-20, -20, 0);
    city.repo["restsUntil"] = 0;
    expect(city.run(TOW_S, () => city.repo.ownerAtLot[next] === 5), "having paid she is let through with the next (s)").toBeLessThan(TOW_S);
    expect(city.told.filter((told) => told === "fined"), "fines").toHaveLength(1);
  });

  it("when something holds his car and it never comes, then he is told of it once, and it is given back as nobody's doing", () => {
    const city = left();
    city.isCaught = true;
    expect(city.run(TOW_S, () => city.told.includes("back 0 dropped")), "how long till she gave up (s)").toBeLessThan(TOW_S);
    expect(city.told.filter((told) => told === "his 0"), "told").toHaveLength(1);
    expect(city.told).not.toContain("back 0 hook");
  });

  it("when the police are after him with it on the hook, or between two of her tries, then she lets go of it at once, and he has taken nothing from her", () => {
    for (const isCaught of [false, true]) {
      const city = left();
      city.isCaught = isCaught;
      const hangs = (): boolean => city.told.includes("his 0") && (!isCaught || !city.repo["hook"].isTied);
      expect(city.run(TOW_S, hangs), "control: it has hung (s)").toBeLessThan(TOW_S);
      city.isChased = true;
      expect(city.run(1, () => city.told.includes("back 0 dropped")), "how long till it was free (s)").toBeLessThan(1);
      expect(city.field.ties, "cables").toHaveLength(0);
    }
  });
});
