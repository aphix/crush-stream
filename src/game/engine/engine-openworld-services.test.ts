import { describe, expect, it } from "vitest";
import { newCrowd, stepUntilShown } from "../ai/civilians/civilian-crowd.test-util.ts";
import { SERVICE } from "../ai/civilians/litter-table.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { ServiceCars } from "./engine-openworld-services.ts";

const map = buildOpenWorldMap(layOutLots());
const PEOPLE = 60;

/** A host whose traffic has made each of `given` (service, car) in turn its service's car, and a guest who has read its log. */
function hostAndGuest(given: readonly (readonly [service: number, car: number])[]): { host: ServiceCars; guest: ServiceCars } {
  const crowd = newCrowd(map, PEOPLE);
  stepUntilShown(crowd);
  const host = new ServiceCars();
  const desk = host.desk(map, crowd);
  for (const [service, car] of given) desk.car(service, car);
  const guest = new ServiceCars();
  guest.hear(crowd.eventLog());
  return { host, guest };
}

describe("given the services' cars told through the host's log", () => {
  // mutation: sed -i '/^      this.carOf\[service\] = car;/d' src/game/engine/engine-openworld-services.ts
  it("when the host makes car 8 the bus and car 9 the rubbish truck, then the guest has the same two", () => {
    const { host, guest } = hostAndGuest([[SERVICE.bus, 8], [SERVICE.truck, 9]]);
    expect([host.carOf[SERVICE.bus], host.carOf[SERVICE.truck]], "the host's").toEqual([8, 9]);
    expect([guest.carOf[SERVICE.bus], guest.carOf[SERVICE.truck]], "the guest's").toEqual([8, 9]);
  });

  // mutation: sed -i 's/if (this.carOf\[other\] === car) this.carOf\[other\] = NO_CAR;/void other;/' src/game/engine/engine-openworld-services.ts
  it("when a phone's one car is the bus and then the rubbish truck, then it is the truck alone on both", () => {
    const { host, guest } = hostAndGuest([[SERVICE.bus, 4], [SERVICE.truck, 4]]);
    expect([host.carOf[SERVICE.bus], host.carOf[SERVICE.truck]], "the host's").toEqual([-1, 4]);
    expect([guest.carOf[SERVICE.bus], guest.carOf[SERVICE.truck]], "the guest's").toEqual([-1, 4]);
  });
});
