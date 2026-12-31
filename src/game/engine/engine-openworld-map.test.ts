import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { must } from "../kernel/must.test-util.ts";
import { CITY_VIEW, type CityHud, viewRow } from "../hud/city-view.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";
import { freshCity } from "./openworld-street.test-util.ts";

/** What the map says of somebody is this near (m) where he is. */
const NEAR_M = 0.5;

describe("given the real engine in the open world and what its compass and maps are told", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;
  const city = (): CityHud => {
    const hud = rig.engine["cityHud"]();
    must(hud, "the engine shows a city");
    return hud;
  };
  /** Where the map has the player. */
  const shownAt = (): THREE.Vector3 => {
    const view = rig.engine.cityView();
    const row = viewRow(0);
    expect(view[row + CITY_VIEW.known], "he is on the map").toBe(1);
    expect(view.every(Number.isFinite), "every number is one").toBe(true);
    return new THREE.Vector3(view[row + CITY_VIEW.x], 0, view[row + CITY_VIEW.z]);
  };
  const flat = (at: THREE.Vector3): THREE.Vector3 => new THREE.Vector3(at.x, 0, at.z);

  beforeAll(async () => {
    rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  });
  beforeEach(() => freshCity(rig));
  afterAll(() => rig.dispose());

  it("when he sits at his wheel, then the map has him where his car is; when he gets out and walks off, where he stands", () => {
    expect(shownAt().distanceTo(flat(rig.cars()[0]!.group.position)), "at the wheel").toBeLessThan(NEAR_M);
    rig.getOut();
    rig.hold("KeyW", 3);
    expect(flat(rig.torso()).distanceTo(flat(rig.cars()[0]!.group.position)), "control: he has walked off").toBeGreaterThan(2);
    expect(shownAt().distanceTo(flat(rig.torso())), "on foot").toBeLessThan(NEAR_M);
  });

  it("when he lies knocked over, then the map has him where he lies", () => {
    rig.getOut();
    rig.engine["ragdolls"].strikeWalker(rig.engine["ragdolls"]["walkers"].indexOf(rig.walker()), rig.torso(), new THREE.Vector3(1, 0.3, 0).normalize(), 6);
    rig.run(0.5);
    expect(rig.walker().state, "control: he is down").not.toBe("stand");
    expect(shownAt().distanceTo(flat(rig.torso())), "where he lies").toBeLessThan(NEAR_M);
  });

  it("when he is arrested, then the map has him where he stands in custody", () => {
    rig.getOut();
    const { law } = rig.engine["openWorld"]["ports"];
    must(law, "the engine gives law ports");
    law.footArrest.busted(0);
    rig.run(0.5);
    expect(rig.phase(), "control: he is in custody").toBe("arrested");
    expect(shownAt().distanceTo(flat(rig.torso())), "in custody").toBeLessThan(NEAR_M);
    expect(city().markers.length, "what there is in town").toBeGreaterThan(10);
  });

  it("when he rides in the back of another car, as in the bus, then the map has him where that car is", () => {
    const { table } = rig.engine["desk"];
    const bus = 2;
    rig.cars()[bus]!.spawnFacing(30, -36, 0, 0);
    table.leave(0);
    expect(table.sit(0, bus, 2), "control: he has a seat in it").toBe(true);
    expect(shownAt().distanceTo(flat(rig.cars()[bus]!.group.position)), "in the bus").toBeLessThan(NEAR_M);
    table.leave(0);
    table.sit(0, 0, 0);
  });

  it("when he picks a place, then it is the one he is led to; another takes its turn, the same again clears it, and one that is gone from town is dropped", () => {
    const [first, second] = city().markers;
    rig.engine.pickMarker(first!.id);
    expect(city().selected, "picked").toBe(first!.id);
    rig.engine.pickMarker(second!.id);
    expect(city().selected, "another").toBe(second!.id);
    rig.engine.pickMarker(second!.id);
    expect(city().selected, "the same again").toBe(null);
    rig.engine.pickMarker("blackout:0");
    rig.run(1.5);
    expect(city().selected, "a blackout that is over").toBe(null);
  });

  it("when he goes to the garage, then there is no city to show and asking where he is throws nothing; back in town there is one again", () => {
    rig.engine.toggleGarage();
    rig.run(1);
    expect(rig.engine["cityHud"](), "in the garage").toBe(null);
    expect(rig.engine.cityView().every(Number.isFinite), "every number is one").toBe(true);
    rig.engine["setScene"]("openworld");
    rig.run(3);
    expect(city().players[0]!.name, "the player in town").toBe("You");
  });
});
