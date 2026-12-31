import { describe, expect, it } from "vitest";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { WEATHER_CHOICES } from "../../world/openworld/weather.ts";
import { buildCityTransit } from "../civilians/city-transit.ts";
import { SERVICE_COUNT } from "../civilians/litter-table.ts";
import { DECISION_HZ } from "../civilians/civilian-constants.ts";
import { OpenWorldTraffic, type DrivenCar } from "./openworld-traffic.ts";
import { Clock, FakeField, ProximitySight, stepField } from "./traffic-world.test-util.ts";

const map = buildOpenWorldMap(layOutLots());
/** He sees a car this near (m) that is not behind him. */
const SEES_M = 60;
const GRACE_S = 3;

/** One player's eyes: all before him up to `SEES_M`, no walls, and how long it is since he saw each thing. */
class EyeSight extends ProximitySight {
  override readonly hideGrace = GRACE_S;
  private readonly lastSeen = new Map<number, number>();
  private readonly field: FakeField;

  constructor(field: FakeField) {
    super(field.ports);
    this.field = field;
  }

  sees(x: number, z: number): boolean {
    const { group, yaw } = this.field.cars[0]!;
    const dx = x - group.position.x;
    const dz = z - group.position.z;
    return hypot2(dx, dz) < SEES_M && dx * detSin(yaw) + dz * detCos(yaw) > 0;
  }

  override observe(id = 0, x = 0, z = 0, _radius = 0, at = 0): boolean {
    const isSeen = this.sees(x, z);
    if (isSeen || !this.lastSeen.has(id)) this.lastSeen.set(id, at);
    return isSeen;
  }

  override unseenFor(id = 0, at = 0): number {
    return at - (this.lastSeen.get(id) ?? at);
  }
}

/** Where he stands through the day, a few game hours at each. */
const CORNERS = [
  { x: -43, z: 24 },
  { x: 60, z: 30 },
  { x: -30, z: -40 },
  { x: 100, z: -30 },
] as const;
const CORNER_S = 180;
const LOOK_S = 40;
const WRECK_EVERY_S = 75;
const DAY_S = 720;

/** Half a game day in which every 75 s the car nearest a player is wrecked before his eyes, police cars are called and let go beside him, and trips set off all over town: the cars that were gone from one step to the next while he looked. */
function watchDay(seed: number): { vanished: string[]; wrecks: number; calls: number } {
  const field = new FakeField();
  const clock = new Clock();
  const sight = new EyeSight(field);
  const city = { transit: buildCityTransit(map, 150), seed: 0, weather: WEATHER_CHOICES.indexOf("rain"), startHour: 10, startWeekday: 5, litter: { ints: new Int32Array(SERVICE_COUNT) } };
  const desk = { city, car: () => {}, out: (service: number) => void (city.litter.ints[service] = Math.ceil((clock.seconds + 180) * DECISION_HZ)) };
  const { putAway } = field.ports;
  field.ports.putAway = (id) => {
    field.cars[id]!.deform.drivetrainAlive = true;
    putAway(id);
  };
  const traffic = new OpenWorldTraffic(map.places, field.ports, sight, { movers: 14, kerb: 10, patrol: 3, ambulance: 1, service: 2 }, null, desk);
  const player = field.cars[0]!;
  const out = { vanished: Array.from({ length: 0 }, String), wrecks: 0, calls: 0 };
  let nextWreck = 20 + seed;
  let call: DrivenCar | null = null;
  const was = field.cars.map(() => ({ x: 0, z: 0, isSeen: false }));
  while (clock.seconds < DAY_S) {
    const corner = CORNERS[(Math.floor(clock.seconds / CORNER_S) + seed) % CORNERS.length]!;
    player.stand(corner.x, corner.z, Math.floor(clock.seconds / LOOK_S) * 1.9 + seed);
    for (let id = 1; id < field.cars.length; id++) {
      const { x, z } = field.cars[id]!.group.position;
      Object.assign(was[id]!, { x, z, isSeen: !field.cars[id]!.stored && sight.sees(x, z) });
    }
    stepField(field, traffic, clock);
    // The pool settles first, as the city opens.
    if (clock.seconds < 10) continue;
    for (let id = 1; id < field.cars.length; id++) {
      const { x, z, isSeen } = was[id]!;
      const isGone = isSeen && hypot2(field.cars[id]!.group.position.x - x, field.cars[id]!.group.position.z - z) > 5;
      // Another car of the pool that stands just there took over from it.
      if (isGone && !field.cars.some((car, other) => other > 0 && !car.stored && hypot2(car.group.position.x - x, car.group.position.z - z) < 1.5)) out.vanished.push(`car ${id} at ${clock.seconds.toFixed(0)} s`);
    }
    if (clock.seconds < nextWreck) continue;
    nextWreck += WRECK_EVERY_S;
    const near = field.cars.filter((car, id) => id > 0 && !car.stored && car.deform.drivetrainAlive && sight.sees(car.group.position.x, car.group.position.z));
    near.sort((a, b) => hypot2(a.group.position.x - corner.x, a.group.position.z - corner.z) - hypot2(b.group.position.x - corner.x, b.group.position.z - corner.z));
    if (near[0] !== undefined) {
      near[0].deform.drivetrainAlive = false;
      near[0].crashed = true;
      out.wrecks++;
    }
    if (call !== null) traffic.despawn(call);
    call = traffic.spawnDrivenCar(-1, traffic.nearestSpot(corner.x + 25, corner.z), traffic.nearestSpot(-corner.x, -corner.z), { urgent: true });
    if (call !== null) out.calls++;
  }
  return out;
}

describe("given a player who stands at the city's corners and watches wrecks, police cars let go beside him and the traffic", () => {
  // mutation: sed -i 's/^    if (this.isUnwatched(this.first + slot)) this.tow(slot);/    if (slot >= 0) this.tow(slot);/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when half a game day has passed, then no car was gone from before his eyes", () => {
    for (const seed of [0, 1, 2, 3]) {
      const { vanished, wrecks, calls } = watchDay(seed);
      expect(wrecks, `day ${seed}: control: cars wrecked before his eyes`).toBeGreaterThan(5);
      expect(calls, `day ${seed}: control: police cars called`).toBeGreaterThan(2);
      expect(vanished.join(", "), `day ${seed}: cars that vanished as he looked`).toBe("");
    }
  });
});
