import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EVENT_KIND, EVENT_TRIPLE } from "../ai/civilians/civilian-constants.ts";
import { REPO_LEG } from "../ai/openworld-traffic/repo-truck.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { LOT_SPOTS } from "../world/openworld/repo-lot.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";

/** His car, left in the lane before the garage's block, and her truck ahead of it, back to it. */
const LEFT = { x: -47, z: 37.15, yaw: Math.PI / 2 } as const;
const TRUCK = { x: -40, z: 37.15, yaw: Math.PI / 2 } as const;
const MORNING = 9;
const HOOKED_WITHIN_S = 40;

describe("given the real engine's city, the player on foot beside the car he left in the lane, and Rita's truck before it", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;
  const world = () => rig.engine["openWorld"];
  const repo = () => world()["traffic"]!.repo!;
  const said = (): string => rig.engine["onFoot"]["shouts"].said?.line ?? "";

  function stand(id: number, { x, z, yaw }: { x: number; z: number; yaw: number }): void {
    const car = rig.cars()[id]!;
    const { y } = car.group.position;
    car.stored = false;
    car.group.visible = true;
    car.spawnFacing(x, z, yaw, 0);
    car.group.position.y = y;
  }

  /** Runs until what `isSo` says, at most `seconds`; what he was told meanwhile. */
  function until(isSo: () => boolean, seconds: number): string[] {
    const heard = new Set<string>();
    for (let t = 0; t < seconds && !isSo(); t += 0.25) {
      rig.run(0.25);
      if (said() !== "") heard.add(said());
    }
    expect(isSo(), `within ${seconds} s; he heard: ${[...heard].join(" / ")}`).toBe(true);
    return [...heard];
  }

  /** She is out for his car and lets her hook down; it hangs. */
  function hooked(): string[] {
    stand(0, LEFT);
    rig.run(1);
    rig.getOut();
    repo()["desk"].driver = () => world()["people"].towDriver();
    repo()["desk"].isWatched = () => true;
    // Her truck comes out of the lot only unseen: he looks the other way.
    rig.engine["view"]["angle"] = Math.PI;
    repo()["restsUntil"] = 0;
    until(() => repo().carIndex >= 0, 60);
    // Whomever she is out for, it is his car now.
    stand(repo().carIndex, TRUCK);
    repo()["hook"].unhook(repo().carIndex);
    repo()["hook"].aim(0);
    repo()["handle"]!.fetches = 0;
    repo()["isPlayers"] = true;
    repo()["owner"] = -1;
    repo()["begin"](REPO_LEG.hooks, true);
    return until(() => repo()["hook"].isTied, HOOKED_WITHIN_S);
  }

  beforeAll(async () => {
    rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  }, 60_000);

  beforeEach(() => {
    rig.freshAtWheel();
    world().setHour(MORNING);
    rig.run(2);
  });

  it("when it hangs on her hook, then she has called to him what he owes, and when he goes back to it by R, then the cable is off, his car is his and she shouts after him", () => {
    const { tethers } = rig.engine["world"];
    hooked();
    rig.run(0.5);
    expect(said(), "as it goes on the hook").toContain("till you pay");
    expect(tethers.count, "cables").toBe(1);
    rig.holdReset();
    const heard = until(() => tethers.count === 0, 5);
    rig.run(0.5);
    expect(rig.phase(), "he sits in it").toBe("inCar");
    expect(rig.engine["seat"].carIndex).toBe(0);
    expect([...heard, said()].join(" / ")).toContain("That's my tow!");
  });

  it("when she tows it off, then it comes to her lot on its wheels, and to him who stands where it stood it is said who has it", () => {
    hooked();
    until(() => repo().ownerAtLot[0]! >= 0, 240);
    const { x, z } = rig.cars()[0]!.group.position;
    const { parkingSpots: spots } = world()["traffic"]!;
    expect(Math.min(...LOT_SPOTS.map((spot) => hypot2(x - spots.x[spot]!, z - spots.z[spot]!))), "from the nearest of the lot's spaces (m)").toBeLessThan(4);
    expect(rig.cars()[0]!.deform.drivetrainAlive, "it still runs").toBe(true);
    world()["repoWords"]!["isTold"] = false;
    rig.run(0.5);
    expect(said()).toContain("Rita Repo has it");
  });

  it("when she has towed it 60 m, then the two have never touched, and it pushed her nowhere", () => {
    hooked();
    const truck = repo().carIndex;
    const isTheirs = (a: number, b: number): boolean => (a === truck && b === 0) || (a === 0 && b === truck);
    let contacts = 0;
    const engine = rig.engine as unknown as { pairHit(a: number, b: number, hit: unknown): void; partTouch(a: number, b: number): void };
    const spies = [vi.spyOn(engine, "pairHit").mockImplementation((a, b) => void (isTheirs(a, b) && contacts++)), vi.spyOn(engine, "partTouch").mockImplementation((a, b) => void (isTheirs(a, b) && contacts++))];
    const { x, z } = rig.cars()[0]!.group.position;
    const towed = (): number => hypot2(rig.cars()[0]!.group.position.x - x, rig.cars()[0]!.group.position.z - z);
    until(() => towed() > 60, 90);
    for (const spy of spies) spy.mockRestore();
    expect(contacts, "contacts between the two").toBe(0);
  });

  it("when the clock is moved between her two honks, so that her truck is gone, then no honk of no car is in the log: a guest would be refused the city", () => {
    const horns = (): number[] => {
      const log = world()["crowd"]!.eventLog();
      return Array.from(log).filter((_, at) => at % EVENT_TRIPLE === 1 && log[at - 1] === EVENT_KIND.horn);
    };
    hooked();
    until(() => horns().includes(repo().carIndex), 1);
    world().setHour(MORNING + 3);
    expect(repo().carIndex, "control: her truck").toBe(-1);
    expect(world()["playersTows"]!["honksLeft"], "control: a honk is still to come").toBe(1);
    rig.run(1);
    expect(world()["playersTows"]!["honksLeft"], "its time has come").toBe(0);
    expect(Math.min(...horns()), "the least number of a car that honked").toBeGreaterThanOrEqual(0);
  });
});
