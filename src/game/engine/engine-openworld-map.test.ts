import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { must } from "../kernel/must.test-util.ts";
import { CITY_VIEW, type CityHud, viewRow } from "../hud/city-view.ts";
import { PAD_BUTTON } from "../vehicle/gamepad.ts";
import { FRAME, holdPad, OnFootRig } from "./engine-onfoot.test-util.ts";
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
  beforeEach(() => {
    holdPad(null);
    rig.engine.showMap(false);
    freshCity(rig);
  });
  afterAll(() => rig.dispose());

  it("when he sits at his wheel, then the map has him where his car is; when he gets out and walks off, where he stands", () => {
    expect(shownAt().distanceTo(flat(rig.cars()[0]!.group.position)), "at the wheel").toBeLessThan(NEAR_M);
    rig.getOut();
    rig.hold("KeyW", 3);
    expect(flat(rig.torso()).distanceTo(flat(rig.cars()[0]!.group.position)), "control: he has walked off").toBeGreaterThan(2);
    expect(shownAt().distanceTo(flat(rig.torso())), "on foot").toBeLessThan(NEAR_M);
  });

  /** Where the map has the camera, and whether it says that is away from the player. */
  const cameraAt = (): { at: THREE.Vector3; isAway: boolean } => {
    const view = rig.engine.cityView();
    return { at: new THREE.Vector3(view[CITY_VIEW.eyeX], 0, view[CITY_VIEW.eyeZ]), isAway: view[CITY_VIEW.away] === 1 };
  };

  it("when he walks with the camera behind him, then the map's middle is exactly where he is, every frame", () => {
    rig.getOut();
    rig.engine["keys"].add("KeyW");
    for (let frame = 0; frame < 60; frame++) {
      rig.run(FRAME);
      expect(cameraAt().isAway, `frame ${frame}: away`).toBe(false);
      expect(cameraAt().at.distanceTo(shownAt()), `frame ${frame}: from his arrow (m)`).toBe(0);
    }
    rig.engine["keys"].clear();
  });

  it("when he sends the camera off to watch others, then the map's middle is whoever it films and his own arrow stays where he is; back with him, it is on him again", () => {
    rig.getOut();
    const stands = shownAt();
    rig.press("KeyT");
    rig.run(1);
    for (let tries = 0; tries < 8 && !cameraAt().isAway; tries++) {
      rig.press("KeyE");
      rig.run(1);
    }
    const { at, isAway } = cameraAt();
    expect(isAway, "away").toBe(true);
    expect(at.distanceTo(flat(rig.engine["view"].look)), "where the camera looks").toBeLessThan(NEAR_M);
    expect(shownAt().distanceTo(stands), "he has not moved").toBeLessThan(NEAR_M);
    rig.press("KeyT");
    rig.run(1);
    expect(cameraAt().isAway, "back with him").toBe(false);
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

  it("when he presses M, then the map is up, slow motion stays as it was, and the game goes on; M again puts it away", () => {
    const { autoSlomo } = rig.engine;
    const seconds = rig.engine["openWorld"].city!.crowdSeconds;
    rig.press("KeyM");
    expect(city().open, "up").toBe(true);
    rig.run(1);
    expect(rig.engine["openWorld"].city!.crowdSeconds, "the city's clock").toBeGreaterThan(seconds + 0.5);
    rig.press("KeyM");
    expect(city().open, "away").toBe(false);
    expect(rig.engine.autoSlomo, "slow motion").toBe(autoSlomo);
  });

  it("when he presses Esc with the map up, then only the map goes: the game is not paused", () => {
    rig.press("KeyM");
    rig.press("Escape");
    expect(city().open, "away").toBe(false);
    expect(rig.engine.playing, "the game runs").toBe(true);
    expect(rig.engine["race"].menuOpen, "no pause menu").toBe(false);
  });

  it("when he holds D-pad up, then the map is up; D-pad right picks the places from west to east, and B puts it away and the last one stays picked", () => {
    const tap = (button: number): void => {
      holdPad(button);
      rig.run(FRAME);
      holdPad(null);
      rig.run(FRAME);
    };
    holdPad(PAD_BUTTON.up);
    rig.run(0.2);
    expect(city().open, "a moment in").toBe(false);
    rig.run(0.3);
    expect(city().open, "held").toBe(true);
    expect(rig.engine["autoCamOn"], "the camera has not gone off to watch others").toBe(false);
    holdPad(null);
    rig.run(FRAME);
    const pickedAt = (): number => {
      const marker = city().markers.find(({ id }) => id === city().selected);
      must(marker, "a place is picked");
      return marker.x;
    };
    tap(PAD_BUTTON.right);
    const first = pickedAt();
    tap(PAD_BUTTON.right);
    expect(pickedAt(), "the next one is not west of it").toBeGreaterThanOrEqual(first);
    tap(PAD_BUTTON.left);
    expect(pickedAt(), "and back").toBe(first);
    tap(PAD_BUTTON.east);
    expect(city().open, "away").toBe(false);
    expect(pickedAt(), "still picked").toBe(first);
    rig.engine.pickMarker(null);
  });

  it("when he holds Tab at the wheel, then the senses come up in a fifth of a second, the picture behind them goes with them, and both are gone as fast when he lets go", () => {
    const { post } = rig.engine["cine"];
    const sense = (): number => rig.engine.cityView()[CITY_VIEW.sense]!;
    rig.engine["keys"].add("Tab");
    rig.run(0.1);
    expect(sense(), "a tap so far").toBe(0);
    rig.run(0.15);
    expect(sense(), "on the way up").toBeGreaterThan(0);
    expect(sense(), "on the way up").toBeLessThan(1);
    rig.run(0.2);
    expect(sense(), "up").toBe(1);
    expect(post.senses, "the picture").toBe(1);
    rig.engine["keys"].delete("Tab");
    rig.run(0.3);
    expect(sense(), "gone").toBe(0);
    expect(post.senses, "the picture").toBe(0);
    expect(city().sensing, "nothing left of them on the page").toBe(false);
  });

  it("when he only taps D-pad up, then the camera goes off to watch others, as before, and no map is up", () => {
    holdPad(PAD_BUTTON.up);
    rig.run(0.1);
    holdPad(null);
    rig.run(FRAME);
    expect(rig.engine["autoCamOn"], "watching others").toBe(true);
    expect(city().open, "no map").toBe(false);
    rig.press("KeyT");
  });

  it("when he presses M in the garage, then it is slow motion's key as in every scene but the open world", () => {
    rig.engine.toggleGarage();
    rig.run(1);
    const { autoSlomo } = rig.engine;
    rig.press("KeyM");
    expect(rig.engine.autoSlomo, "slow motion").toBe(!autoSlomo);
    expect(rig.engine["cityMap"].isOpen, "no map").toBe(false);
    rig.press("KeyM");
    rig.engine["setScene"]("openworld");
    rig.run(3);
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
