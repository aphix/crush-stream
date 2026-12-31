import { describe, expect, it } from "vitest";
import { EVENT_KIND } from "../ai/civilians/civilian-constants.ts";
import { EVENT_LOG_CAPACITY } from "../ai/civilians/civilian-crowd-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { newCrowd, stepUntilShown } from "../ai/civilians/civilian-crowd.test-util.ts";
import { SERVICE } from "../ai/civilians/litter-table.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { CarPeople } from "./engine-openworld-car-people.ts";
import { ServiceCars, TOW_CAR } from "./engine-openworld-services.ts";
import { SeatTable } from "../scenes/seat-table.ts";

const map = buildOpenWorldMap(layOutLots());
const PEOPLE = 60;
const people = new CarPeople(() => new SeatTable());

/** A host whose traffic has made each of `given` (service, car) in turn its service's car, and a guest who has read its log. */
function hostAndGuest(given: readonly (readonly [service: number, car: number])[]): { host: ServiceCars; guest: ServiceCars } {
  const crowd = newCrowd(map, PEOPLE);
  stepUntilShown(crowd);
  const host = new ServiceCars();
  const desk = host.desk(map, crowd, people);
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

  // mutation: sed -i 's/^const CARS_TOLD = SERVICE_COUNT + 1;/const CARS_TOLD = SERVICE_COUNT;/' src/game/engine/engine-openworld-services.ts
  it("when the host sends the garage's tow truck out beside the bus, then who joins has both, and none once it is in again", () => {
    const crowd = newCrowd(map, PEOPLE);
    stepUntilShown(crowd);
    const host = new ServiceCars();
    host.desk(map, crowd, people).car(SERVICE.bus, 8);
    host.tell(crowd, TOW_CAR, 10);
    const joiner = new ServiceCars();
    joiner.hear(crowd.eventLog());
    expect([joiner.carOf[SERVICE.bus], joiner.carOf[TOW_CAR]], "the joiner's").toEqual([8, 10]);
    host.tell(crowd, TOW_CAR, -1);
    joiner.hear(crowd.eventLog());
    expect([joiner.carOf[SERVICE.bus], joiner.carOf[TOW_CAR]], "it is in").toEqual([8, -1]);
  });

  // mutation: in engine-openworld-services.ts `desk`, `if (this.carOf[service] === carIndex) return;` before the event is raised
  it("when the log has forgotten the morning's cars and the same two are stood up again, then who joins then knows them (he saw two plain pickups)", () => {
    const crowd = newCrowd(map, PEOPLE);
    stepUntilShown(crowd);
    const host = new ServiceCars();
    const desk = host.desk(map, crowd, people);
    const standUp = (): void => {
      desk.car(SERVICE.bus, 8);
      desk.car(SERVICE.truck, 9);
    };
    standUp();
    for (let event = 0; event < EVENT_LOG_CAPACITY; event++) crowd.raiseEvent(EVENT_KIND.footChase, 0);
    const early = new ServiceCars();
    early.hear(crowd.eventLog());
    expect([...early.carOf], "control: the log names none").toEqual([-1, -1, -1, -1, -1, -1]);
    standUp();
    const joiner = new ServiceCars();
    joiner.hear(crowd.eventLog());
    expect([joiner.carOf[SERVICE.bus], joiner.carOf[SERVICE.truck]], "the joiner's").toEqual([8, 9]);
  });

  // mutation: in engine-openworld-services.ts `hear`, start at the length the log had when it was last read
  it("when the log is full and the phone's one car turns from the bus into the truck, then a guest who was there all along sees it turn (it drove the truck's round dressed as the bus)", () => {
    const crowd = newCrowd(map, PEOPLE);
    stepUntilShown(crowd);
    const desk = new ServiceCars().desk(map, crowd, people);
    for (let event = 0; event < EVENT_LOG_CAPACITY; event++) crowd.raiseEvent(EVENT_KIND.footChase, 0);
    const guest = new ServiceCars();
    desk.car(SERVICE.bus, 4);
    guest.hear(crowd.eventLog());
    expect(guest.carOf[SERVICE.bus], "control: the bus").toBe(4);
    desk.car(SERVICE.truck, 4);
    guest.hear(crowd.eventLog());
    expect([guest.carOf[SERVICE.bus], guest.carOf[SERVICE.truck]], "the guest's").toEqual([-1, 4]);
  });

  /** The bodies on car `car` as `cars` has them drawn, by service. */
  const wornBy = (cars: ServiceCars, car: number): number[] => cars.bodies.flatMap((set) => Array.from(set, (on, service) => (on === car ? service : -1)).filter((service) => service >= 0));
  const joining = (crowd: CivilianCrowd): ServiceCars => {
    const joiner = new ServiceCars();
    joiner.hear(crowd.eventLog());
    return joiner;
  };

  // mutation: sed -i 's/^      if (car !== NO_CAR) this.wears\[car\] = service === PLAIN ? NO_CAR : service;/      if (car !== NO_CAR) this.wears.fill(NO_CAR), (this.wears[car] = service === PLAIN ? NO_CAR : service);/' src/game/engine/engine-openworld-services.ts
  // mutation: sed -i 's/^    for (let car = 0; car < MAX_CARS; car++) if (this.wears\[car\]! !== NO_CAR \&\& now\[this.wears\[car\]!\] !== car) this.tell(crowd, this.wears\[car\]!, car);/    void now;/' src/game/engine/engine-openworld-services.ts
  it("when a service loses its car or has another at work, then the old one wears its body on, for the host, a guest and one who joins once the log has forgotten it, until it is put away (it turned into a plain pickup as its driver got out)", () => {
    const crowd = newCrowd(map, PEOPLE);
    stepUntilShown(crowd);
    const [host, guest] = [new ServiceCars(), new ServiceCars()];
    const desk = host.desk(map, crowd, people);
    const [LEFT, STOLEN, AT_WORK] = [8, 9, 10];
    host.tell(crowd, TOW_CAR, LEFT);
    host.tell(crowd, TOW_CAR, -1);
    for (const car of [STOLEN, AT_WORK]) desk.car(SERVICE.bus, car);
    guest.hear(crowd.eventLog());
    for (let event = 0; event < EVENT_LOG_CAPACITY; event++) crowd.raiseEvent(EVENT_KIND.footChase, 0);
    host.tellAgain(crowd);
    guest.hear(crowd.eventLog());
    for (const [who, cars] of Object.entries({ host, guest, joiner: joining(crowd) })) {
      expect([LEFT, STOLEN, AT_WORK].map((car) => wornBy(cars, car).join()).join(" "), `${who}: one body each`).toBe(`${TOW_CAR} ${SERVICE.bus} ${SERVICE.bus}`);
      expect(cars.carOf[TOW_CAR], `${who}: no tow truck at work`).toBe(-1);
      expect(cars.carOf[SERVICE.bus], `${who}: the bus at work`).toBe(AT_WORK);
    }
    const field = Array.from({ length: 11 }, (_, car) => ({ stored: car !== AT_WORK }));
    host.strip(crowd, field);
    guest.hear(crowd.eventLog());
    for (const [who, cars] of Object.entries({ host, guest, joiner: joining(crowd) })) expect([LEFT, STOLEN, AT_WORK].map((car) => wornBy(cars, car).length), `${who}: two were put away`).toEqual([0, 0, 1]);
  });

  // mutation: in engine-openworld-services.ts `disown`, leave out the loop
  it("when the host leaves and a guest's traffic goes on, then the cars the old host named are nobody's until his own are stood up (a parked car wore the rubbish truck's body)", () => {
    const crowd = newCrowd(map, PEOPLE);
    stepUntilShown(crowd);
    const old = new ServiceCars().desk(map, crowd, people);
    old.car(SERVICE.bus, 8);
    old.car(SERVICE.truck, 9);
    const heir = new ServiceCars();
    heir.hear(crowd.eventLog());
    expect(heir.carOf[SERVICE.truck], "control: as the guest he had the old host's").toBe(9);
    heir.takeOver();
    heir.disown(crowd);
    heir.strip(crowd, []);
    expect(wornBy(heir, 9), "the old truck, put away with all his cars").toEqual([]);
    heir.desk(map, crowd, people).car(SERVICE.bus, 4);
    expect([heir.carOf[SERVICE.bus], heir.carOf[SERVICE.truck]], "his bus and his truck").toEqual([4, -1]);
  });
});
