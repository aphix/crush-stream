import { afterEach, describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { headstoneProps, stoneSpot } from "../world/openworld/graveyard.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { SECTOR } from "../world/openworld/walk-graph.ts";
import { propColliders, solidsOf, type Placed } from "../world/placements.ts";
import { armSolids } from "../world/surfaces.ts";
import { launch, makeCar, makeWorld, tickWorld } from "./crash-scenarios.test-util.ts";
import { propContact, type PropHits } from "./prop-contact.ts";

/** The city's graveyard turned so that its stones face a car coming along +z, and moved so that stone 0 stands this far (m) ahead of the car. */
const AHEAD = 14;
const GATE_TO_CAR = Math.PI / 2;
const RUN_S = 4;
const SPEED = 8;

const lots = layOutLots();
const burial = lots.places.find((place) => place.sector === SECTOR.burial)!;
const turned = { ...burial, x: 0, z: 0, yaw: GATE_TO_CAR };
const first = { x: 0, z: 0, yaw: 0 };
stoneSpot(turned, 0, first);
const plot = { ...turned, x: -first.x, z: AHEAD - first.z };

/** A car driven at stone 0 with that stone `standing` or not: how far it got (m) and how often it met a solid. */
function drive(standing: boolean): { z: number; met: number; knocks: number } {
  const car = makeCar("shape");
  const world = makeWorld([car], false, false, null);
  const placed = headstoneProps({ places: [plot] }).slice(0, 1).map((prop): Placed => ({ ...prop, y: 0, sx: prop.size[0], sy: prop.size[1], sz: prop.size[2] }));
  const solids = solidsOf([], propColliders(placed));
  armSolids(solids);
  if (!standing) solids.standPrism(0, false);
  let met = 0;
  let knocks = 0;
  const hits: PropHits = { knock: () => knocks++, fx: () => {}, wall: () => met++ };
  const knocked = new Uint8Array(1);
  world.world.collide = (c, i, h) => propContact(c, i, solids, knocked, hits, h);
  launch(car, 0, 0, 0, 0, SPEED);
  for (let i = 0; i < RUN_S * FRAME_HZ; i++) tickWorld(world);
  return { z: car.group.position.z, met, knocks };
}

describe("given a headstone in the way of a car", () => {
  afterEach(() => armSolids(null));

  // mutation: sed -i 's/(knocked\[id\] === 1 || P\[o + PR_MASS\] === 0)/(knocked[id] === 1)/' src/game/contact/prop-contact.ts
  it("when the car drives at it, then the stone stops it where it stands; when the grave has no stone yet, then the car drives over the spot and meets nothing", () => {
    const stopped = drive(true);
    expect(stopped.met, "times it met the stone").toBeGreaterThan(0);
    expect(stopped.z, "how far it got (m)").toBeLessThan(AHEAD);
    expect(stopped.knocks, "stones knocked loose").toBe(0);
    const over = drive(false);
    expect(over.z, "how far it got with no stone there (m)").toBeGreaterThan(AHEAD + 3);
    expect(over.met + over.knocks, "times it met something there").toBe(0);
  });
});
