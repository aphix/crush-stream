import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ParkingScene } from "./parking-scene.ts";
import { ServiceShells } from "./service-shells.ts";

const NONE = -1;

describe("given the bus's and the rubbish truck's bodies in the game's scene, which takes its hidden children out each frame", () => {
  const scene = new ParkingScene();
  const shells = new ServiceShells();
  const cars = [new THREE.Group(), new THREE.Group()].map((group) => ({ group, crashed: false, deform: null as never }));
  scene.add(shells.waiting, ...cars.map(({ group }) => group));
  /** A frame with car `bus` the bus and `truck` the truck: where each body then is, and whether it is drawn. */
  const frame = (bus: number, truck: number): string => {
    shells.update(cars, Int32Array.of(bus, truck));
    scene.sync(true);
    return ["service-bus", "service-truck"]
      .map((name) => {
        const body = scene.getObjectByName(name);
        if (body === undefined) return "gone";
        const car = cars.findIndex(({ group }) => group === body.parent);
        return `${car === NONE ? "waiting" : `on ${car}`} ${body.visible ? "drawn" : "hidden"}`;
      })
      .join(", ");
  };

  it("when cars become the bus and the truck and stop being them, then each body is drawn on its car alone, and is in the scene, hidden, while it has none", () => {
    expect(frame(NONE, NONE), "no car is either yet").toBe("waiting hidden, waiting hidden");
    expect(frame(1, NONE), "car 1 is the bus").toBe("on 1 drawn, waiting hidden");
    expect(frame(1, NONE), "a frame later").toBe("on 1 drawn, waiting hidden");
    expect(frame(0, 1), "car 0 is the bus and car 1 the truck").toBe("on 0 drawn, on 1 drawn");
    expect(frame(NONE, 1), "no car is the bus").toBe("waiting hidden, on 1 drawn");
  });

  // mutation: sed -i 's/this.lamps\[lamp\]!.visible = lamp === lit;/this.lamps[lamp]!.visible = true;/' src/game/present/service-shells.ts
  it("when a car is the garage's tow truck, then its body is on that car, and its two lamps are lit in turn", () => {
    const seen = new Set<string>();
    for (let tenth = 0; tenth < 20; tenth++) {
      shells.update(cars, Int32Array.of(NONE, NONE, NONE, 0), tenth / 10);
      seen.add(shells["lamps"].map(({ visible }) => (visible ? "lit" : "dark")).join(" "));
    }
    expect(cars[0]!.group.getObjectByName("service-tow")?.visible, "on car 0").toBe(true);
    expect([...seen].sort().join(", ")).toBe("dark lit, lit dark");
    shells.update(cars, Int32Array.of(NONE, NONE, NONE, NONE));
  });

  // mutation: sed -i 's/^    this.beacon.visible = lit === 0;/    this.beacon.visible = true;/' src/game/present/service-shells.ts
  // mutation: sed -i 's/^    ...brush(0.72),$//' src/game/present/service-shells.ts
  it("when a car is the street sweeper, then its own body is on that car alone, a brush down to the street before each front wheel, and its beacon flashes", () => {
    const seen = new Set<boolean>();
    for (let tenth = 0; tenth < 20; tenth++) {
      shells.update(cars, Int32Array.of(NONE, NONE, 1, NONE), tenth / 10);
      seen.add(shells["beacon"].visible);
    }
    const body = cars[1]!.group.getObjectByName("service-sweeper") as THREE.Mesh;
    expect(body.visible, "on car 1").toBe(true);
    expect(cars[1]!.group.getObjectByName("service-truck"), "the truck's is not").toBeUndefined();
    const at = body.geometry.getAttribute("position");
    const low = (side: number): number => {
      let least = Infinity;
      for (let vertex = 0; vertex < at.count; vertex++) if (at.getX(vertex) * side > 0.6 && at.getZ(vertex) > 1.8) least = Math.min(least, at.getY(vertex));
      return least;
    };
    for (const side of [-1, 1]) expect(low(side), `the brush on side ${side}, over the street (m)`).toBeLessThan(0.05);
    expect(seen.size, "lit and dark").toBe(2);
    shells.update(cars, Int32Array.of(NONE, NONE, NONE, NONE));
  });
});
