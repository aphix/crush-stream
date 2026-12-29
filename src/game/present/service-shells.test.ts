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
      shells.update(cars, Int32Array.of(NONE, NONE, 0), tenth / 10);
      seen.add(shells["lamps"].map(({ visible }) => (visible ? "lit" : "dark")).join(" "));
    }
    expect(cars[0]!.group.getObjectByName("service-tow")?.visible, "on car 0").toBe(true);
    expect([...seen].sort().join(", ")).toBe("dark lit, lit dark");
    shells.update(cars, Int32Array.of(NONE, NONE, NONE));
  });
});
