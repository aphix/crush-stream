import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ParkingScene } from "./parking-scene.ts";
import { AMBULANCE_BOX, ServiceShells } from "./service-shells.ts";
import { CAR_STYLES, type CarStyleId } from "../vehicle/car-variants.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { makePaintMaterial } from "../vehicle/car-materials.ts";

const NONE = -1;
const makeStyled = (style: CarStyleId): DeformableCar => new DeformableCar({ name: "t", body: 0xf4f4f2, accent: 0x222222 }, new THREE.Scene(), null, style);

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
  it("when a car is the garage's tow truck, or another Rita Repo's, then its body is on that car, and its two lamps are lit in turn", () => {
    const seen = new Set<string>();
    for (let tenth = 0; tenth < 20; tenth++) {
      shells.update(cars, Int32Array.of(NONE, NONE, NONE, NONE, 0, 1), tenth / 10);
      seen.add(shells["lamps"].map(({ visible }) => (visible ? "lit" : "dark")).join(" "));
    }
    expect(cars[0]!.group.getObjectByName("service-tow")?.visible, "on car 0").toBe(true);
    expect(cars[1]!.group.getObjectByName("service-repo")?.visible, "on car 1").toBe(true);
    expect([...seen].sort().join(", "), "the garage's two, then hers").toBe("dark lit dark lit, lit dark lit dark");
    shells.update(cars, Int32Array.of(NONE, NONE, NONE, NONE, NONE, NONE));
  });

  /** The colours, by name, of the triangles `mesh` draws. */
  const coloursOf = ({ geometry }: THREE.Mesh): string => {
    const colour = geometry.getAttribute("color");
    const seen = new Set<string>();
    for (const vertex of geometry.index!.array) seen.add(new THREE.Color(colour.getX(vertex), colour.getY(vertex), colour.getZ(vertex)).getHexString());
    return [...seen].sort().join(" ");
  };

  // mutation: sed -i 's/(id.getX(vertex) === MAT.CAR_PAINT ? panels : trim).push/panels.push/' src/game/present/service-shells.ts
  // mutation: sed -i 's/makePaintMaterial(0xffffff, CAR_STYLES.pickup.paintFinish)/new THREE.MeshPhysicalMaterial()/' src/game/present/service-shells.ts
  // mutation: sed -i 's/^      shell.castShadow = !rest.castShadow;/      shell.castShadow = true;/' src/game/present/service-shells.ts
  it("when the seven bodies are read, then their painted panels are drawn by the cars' own paint and their glass, rubber, steel, hazard strips and lamps are not, and each casts one shadow", () => {
    const paint = makePaintMaterial(0xffffff);
    const painted: string[] = [];
    for (const shell of shells["shells"]) {
      const trim = shell.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
      expect(shell.material.customProgramCacheKey(), `${shell.name}: the paint's program`).toBe(paint.customProgramCacheKey());
      expect(shell.material.clearcoat, `${shell.name}: its clear coat`).toBe(paint.clearcoat);
      expect(trim.material.customProgramCacheKey(), `${trim.name}: none of it`).not.toContain("car-paint");
      expect(shell.geometry.index!.count + trim.geometry.index!.count, `${shell.name}: every triangle once`).toBe(shell.geometry.getAttribute("position").count);
      expect([shell, trim].filter(({ castShadow }) => castShadow).length, `${shell.name}: shadows`).toBe(1);
      painted.push(coloursOf(shell));
      expect(coloursOf(trim), `${trim.name}: its glass or rubber`).toMatch(/18212a|15171a/);
    }
    // White; two greens; two yellows; pink and cream; the garage's blue; white and red.
    expect(painted.join(", ")).toBe("e9ecef, 24553a 2f6b46, b98814 e0a81c, f2b6c1 fbf3e4, 1f4f8f, 5b2145, c4242b f4f4f2");
  });

  // mutation: sed -i 's/^      if (car.paintRoughness !== undefined) shell.material.roughness = car.paintRoughness;/      void car.paintRoughness;/' src/game/present/service-shells.ts
  it("when the paint of the car under a body is scuffed dull, then that body's paint is as dull, and no other's", () => {
    const car = makeStyled("pickup");
    car.setPaintRoughness(0.8);
    shells.update([car], Int32Array.of(0, NONE, NONE, NONE, NONE));
    expect(shells["shells"].slice(0, 2).map(({ material }) => material.roughness).join(), "the bus's and the truck's").toBe("0.8,0.42");
    shells.update(cars, Int32Array.of(NONE, NONE, NONE, NONE, NONE));
  });

  // mutation: sed -i 's/^        shell.traverse(shownToCamera);/        void shownToCamera;/' src/game/present/service-shells.ts
  it("when the car a body is on drives off so far that its small parts leave the camera, and another car then becomes that service, then the camera sees every part of the body on it", () => {
    shells.update(cars, Int32Array.of(NONE, NONE, NONE, NONE, 0));
    const tow = cars[0]!.group.getObjectByName("service-tow")!;
    tow.traverse((part) => part.layers.disable(0));
    shells.update(cars, Int32Array.of(NONE, NONE, NONE, NONE, 1));
    let unseen = 0;
    tow.traverse((part) => void (unseen += part.layers.isEnabled(0) ? 0 : 1));
    expect(tow.parent, "on car 1").toBe(cars[1]!.group);
    expect(unseen, "parts the camera does not see").toBe(0);
    shells.update(cars, Int32Array.of(NONE, NONE, NONE, NONE, NONE));
  });

  /** The lowest and highest of the ambulance's body, or of one of its doors, where `wants` says. */
  const spanOf = (wants: (x: number, y: number, z: number) => boolean) => {
    const at = (scene.getObjectByName("service-ambulance") as THREE.Mesh).geometry.getAttribute("position");
    const span = { low: Infinity, back: Infinity, count: 0 };
    for (let vertex = 0; vertex < at.count; vertex++) {
      if (!wants(at.getX(vertex), at.getY(vertex), at.getZ(vertex))) continue;
      span.count++;
      span.low = Math.min(span.low, at.getY(vertex));
      span.back = Math.min(span.back, at.getZ(vertex));
    }
    return span;
  };
  const NO_SERVICE = Int32Array.of(NONE, NONE, NONE, NONE, NONE);

  // mutation: sed -i 's/^    this.swing(seconds, loading);/    void loading;/' src/game/present/service-shells.ts
  it("when a car is the ambulance and loads, then its body is on that car, its back doors swing out behind it, and are shut again once it has loaded", () => {
    for (let tick = 0; tick < 30; tick++) shells.update(cars, NO_SERVICE, 50 + tick / 10, 1);
    expect(scene.getObjectByName("service-ambulance")!.parent, "on car 1").toBe(cars[1]!.group);
    const shut = spanOf(() => true).back;
    for (let tick = 0; tick < 30; tick++) shells.update(cars, NO_SERVICE, 53 + tick / 10, 1, true);
    expect(shut - spanOf(() => true).back, "how far the doors stand out behind (m)").toBeGreaterThan(0.4);
    expect(spanOf((x, y, z) => Math.abs(x) < 0.6 && y > 0.8 && z < AMBULANCE_BOX.back - 0.02).count, "corners of a door in the way in").toBe(0);
    for (let tick = 0; tick < 30; tick++) shells.update(cars, NO_SERVICE, 56 + tick / 10, 1);
    expect(spanOf(() => true).back, "shut").toBeCloseTo(shut, 5);
  });

  // mutation: sed -i 's/\[front, 1.16\], /[0.9, 1.4], /' src/game/present/service-shells.ts
  it("when it is seen out of from its wheel or from over its hood, then no part of its body is before the lens", () => {
    const { camera, dims, seats } = CAR_STYLES.pickup;
    expect(spanOf((_x, _y, z) => z > camera!.hood[0] - 0.5).count, "corners at the hood view's lens").toBe(0);
    expect(spanOf((_x, _y, z) => z > seats.front[2] - 0.5).low, "the lowest over the cab (m)").toBeGreaterThan(dims.height);
  });

  // mutation: sed -i 's/^    this.flash(cars\[ambulance\] ?? null);/    void 0;/' src/game/present/service-shells.ts
  it("when its siren is on, then its lamps burn and light the street at both ends of its brow, red on the left and blue on the right in turn, and a car that is the ambulance no more has none", () => {
    const car = makeStyled("pickup");
    scene.add(car.group);
    const field = [cars[0]!, car];
    shells.update(field, NO_SERVICE, 60, 1);
    car.setSirens(true);
    const seen: string[] = [];
    for (const now of [0.01, 0.26]) {
      car.flashSirens(now);
      shells.update(field, NO_SERVICE, 60 + now, 1);
      const pos = new THREE.Vector3();
      const dir = new THREE.Vector3();
      for (let lamp = 0; lamp < car.lampCount; lamp++) {
        const kind = car.lampWorld(lamp, pos, dir);
        if (kind !== "red" && kind !== "blue") continue;
        car.group.worldToLocal(pos);
        seen.push(`${kind} ${pos.x > 0 ? "left" : "right"} ${pos.z > -1 ? "front" : "back"} ${pos.y > 2 ? "brow" : "low"}`);
      }
      seen.push(shells["flashes"].map(({ visible }) => (visible ? "lit" : "dark")).join("/"));
    }
    expect(seen.join(", ")).toBe("red left front brow, red left back brow, lit/dark, blue right front brow, blue right back brow, dark/lit");
    const lamps = car.lampCount;
    shells.update(field, NO_SERVICE, 61);
    expect(lamps - car.lampCount, "lamps it had as one").toBe(4);
    car.flashSirens(0.01);
    scene.remove(car.group);
  });

  it("when its meshes are counted, then it draws no more than the garage's tow truck does", () => {
    const drawn = (name: string): number => {
      let count = 0;
      scene.getObjectByName(name)!.traverse((object) => void (count += object instanceof THREE.Mesh ? 1 : 0));
      return count;
    };
    // The lettering, and the names on the tow truck's doors, need a page: one mesh more here, two there; of either's lamps one burns at a time.
    expect(drawn("service-ambulance") + 1).toBeLessThanOrEqual(drawn("service-tow") + 2);
  });

  it("when a car is the ice cream truck, then its body is on that car alone, its awning reaches out over the kerb side and not the street side, and its cone is the highest thing in the street's traffic", () => {
    shells.update(cars, Int32Array.of(NONE, NONE, NONE, 1, NONE));
    const body = cars[1]!.group.getObjectByName("service-ice-cream") as THREE.Mesh;
    expect(body.visible, "on car 1").toBe(true);
    body.geometry.computeBoundingBox();
    const { min, max } = body.geometry.boundingBox!;
    expect(min.x, "the kerb side (m)").toBeLessThan(-1.25);
    expect(max.x, "the street side (m)").toBeLessThan(0.92);
    expect(max.y, "its cone (m)").toBeGreaterThan(3);
    shells.update(cars, Int32Array.of(NONE, NONE, NONE, NONE, NONE));
  });

  it("when the sweeper's or the tow truck's amber lamps flash, then between two flashes each still stands there, unlit", () => {
    const lampsOf = { "service-sweeper": [[0, -0.86, 2.25]], "service-tow": [[-0.4, -0.68, 2.08], [0.4, -0.68, 2.08]] } as const;
    const spot = new THREE.Vector3();
    for (let tenth = 0; tenth < 20; tenth++) {
      shells.update(cars, Int32Array.of(NONE, NONE, 1, NONE, 0), tenth / 10);
      for (const [name, lamps] of Object.entries(lampsOf)) {
        const truck = scene.getObjectByName(name)!;
        truck.updateWorldMatrix(true, true);
        for (const [x, z, height] of lamps) {
          let top = -Infinity;
          truck.traverseVisible((object) => {
            if (!(object instanceof THREE.Mesh)) return;
            const at = object.geometry.getAttribute("position");
            for (let vertex = 0; vertex < at.count; vertex++) {
              truck.worldToLocal(object.localToWorld(spot.fromBufferAttribute(at, vertex)));
              if (Math.hypot(spot.x - x, spot.z - z) < 0.1) top = Math.max(top, spot.y);
            }
          });
          expect(top, `${name}, the lamp at x ${x}, ${tenth / 10} s: its top (m)`).toBeGreaterThan(height);
        }
      }
    }
    shells.update(cars, Int32Array.of(NONE, NONE, NONE, NONE, NONE));
  });

  // mutation: sed -i 's/^    this.beacon.visible = lit === 0;/    this.beacon.visible = true;/' src/game/present/service-shells.ts
  // mutation: sed -i 's/^    ...brush(0.72),$//' src/game/present/service-shells.ts
  it("when a car is the street sweeper, then its own body is on that car alone, a brush down to the street before each front wheel, and its beacon flashes", () => {
    const seen = new Set<boolean>();
    for (let tenth = 0; tenth < 20; tenth++) {
      shells.update(cars, Int32Array.of(NONE, NONE, 1, NONE, NONE), tenth / 10);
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
    shells.update(cars, Int32Array.of(NONE, NONE, NONE, NONE, NONE));
  });
});
