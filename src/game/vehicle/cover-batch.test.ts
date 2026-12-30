import { describe, expect, test, vi } from "vitest";
import * as THREE from "three";
import { DETAIL_LEVELS } from "../present/car-detail.ts";
import { coverIndex } from "./bumper-lamps.ts";
import type { DeformableCar } from "./car.ts";
import { CAR_STYLE_IDS } from "./car-variants.ts";
import { CoverBatch } from "./cover-batch.ts";
import { type FlatBacking, PART_KIND } from "./part-geometry.ts";
import { CARRIED_SNOW_ATTRIBUTE } from "./standing-snow.ts";
import { drawnPart } from "./part-variants.ts";
import { assertSameNumbers, stageBatch } from "./test-support.ts";

/** The batch's matrices are float32: a part a hundred metres out is stored within 1e-4 m. */
const FLOAT32_SLACK = 1e-4;
const NEAR = 10;
const MID = (DETAIL_LEVELS[0]!.mid + DETAIL_LEVELS[0]!.far) / 2;
const FAR = DETAIL_LEVELS[0]!.far + 25;
/** The parts that close a car's openings: both doors, the hood and the boot lid. */
const CLOSERS = 4;
const PANES = 6;

/** Cars stand broadside. */
const stage = (capacity = 4) => stageBatch(() => new CoverBatch(capacity), (b, cars) => b.sync(cars), Math.PI / 2);

/** A part a lane draws this frame: its source geometry and where the lane's skinning puts the part's first vertex in the world. */
type Shown = { source: THREE.BufferGeometry; first: THREE.Vector3 };

/** What a lane draws this frame, read through three's own skinning of the lane mesh. */
function shown(batch: CoverBatch, lane: "paint" | "glass"): Shown[] {
  const l = batch[lane];
  if (!l.mesh.visible) return [];
  l.mesh.skeleton.update();
  return l["covers"].filter((c) => c.seen === l["frame"]).map((c) => ({ source: c.source, first: l.mesh.getVertexPosition(c.vertexStart, new THREE.Vector3()) }));
}

/** Whether the camera draws `part`: its own mesh on layer 0 under no hidden ancestor, or a cover of its geometry where it stands. */
function drawnSomehow(part: THREE.Mesh, covers: readonly Shown[]): boolean {
  if (part.layers.isEnabled(0)) {
    for (let p: THREE.Object3D | null = part; p; p = p.parent) if (!p.visible) return false;
    return true;
  }
  const cover = covers.find((c) => c.source === part.geometry);
  if (cover === undefined) return false;
  const first = new THREE.Vector3().fromBufferAttribute(part.geometry.attributes.position as THREE.BufferAttribute, 0).applyMatrix4(part.matrixWorld);
  assertSameNumbers(cover.first.toArray(), first.toArray(), "the cover stands where the part does", FLOAT32_SLACK);
  return true;
}

describe("given an intact car broadside to the camera, whose far-cut parts are drawn by a shared batch", () => {
  for (const style of CAR_STYLE_IDS) {
    test(`when a ${style} stands ${FAR} m away (the far cut), then both doors, the hood over its engine bay, the boot lid over its boot and all six panes are still drawn, by the cover batch`, () => {
      const { batch, car, draw } = stage();
      const probe = car(FAR, style);
      draw([probe]);
      expect(probe.body.layers.isEnabled(0), "the control: the body draws").toBe(true);
      expect(probe.apertureParts.filter((d) => d.layers.isEnabled(0)).length, "the control: the far cut took the doors and lids").toBe(0);
      expect(`${probe["hood"].layers.isEnabled(0)} ${probe["trunk"].layers.isEnabled(0)}`, "the control: the far cut took the hood and the boot lid").toBe("false false");
      const painted = shown(batch, "paint");
      const glass = shown(batch, "glass");
      for (const door of probe.apertureParts) expect(drawnSomehow(door, painted), `a ${style} door or lid is a hole`).toBeTruthy();
      expect(drawnSomehow(probe["hood"], painted), `the ${style}'s engine bay is open: its hood is not drawn`).toBeTruthy();
      expect(drawnSomehow(probe["trunk"], painted), `the ${style}'s boot is open: its lid is not drawn`).toBeTruthy();
      for (const pane of probe.glassPanes) expect(drawnSomehow(pane.mesh, glass), `the ${style}'s ${pane.name} pane is a hole`).toBeTruthy();
      expect(`${painted.length} ${glass.length}`).toBe(`${CLOSERS} ${PANES}`);
    });
  }

  test(`when it stands ${MID} m away (the mid cut), then its panes draw through the batch and its doors as their own meshes`, () => {
    const { batch, car, draw } = stage();
    const probe = car(MID);
    draw([probe]);
    const glass = shown(batch, "glass");
    expect(probe.glassPanes.filter((g) => g.mesh.layers.isEnabled(0)).length, "the control: the mid cut took the panes").toBe(0);
    for (const door of probe.apertureParts) expect(drawnSomehow(door, []), "a door or lid drawn by its own mesh").toBeTruthy();
    for (const pane of probe.glassPanes) expect(drawnSomehow(pane.mesh, glass), `the ${pane.name} pane is a hole`).toBeTruthy();
    expect(`${shown(batch, "paint").length} ${glass.length}`).toBe(`0 ${PANES}`);
  });

  test(`when it stands ${NEAR} m away, or comes back there from the far cut, then the batch draws nothing of it`, () => {
    const { batch, car, draw } = stage();
    const probe = car(FAR);
    draw([probe]);
    probe.group.position.z = NEAR;
    draw([probe]);
    expect(`${shown(batch, "paint").length} ${shown(batch, "glass").length}`).toBe("0 0");
    expect(`${batch["paint"].mesh.visible} ${batch["glass"].mesh.visible}`, "a lane covering nothing draws nothing").toBe("false false");
    const collapsed = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const c of batch["paint"]["covers"]) expect(c.bone.matrixWorld.equals(collapsed), "a part no car draws there collapses to a point").toBeTruthy();
    for (const door of probe.apertureParts) expect(drawnSomehow(door, []), "its doors and lids draw themselves").toBeTruthy();
  });
});

describe("given two far-cut cars in the snow, one capped and one swept bare, drawn by a shared batch", () => {
  // mutation: sed -i 's/^    if (cover.snow !== snow) this.cap(cover, snow);/    if (cover.snow < 0) this.cap(cover, 0);/' src/game/vehicle/cover-batch.ts
  // mutation: sed -i '/^      this.cap(moved, c.snow);/d' src/game/vehicle/cover-batch.ts
  test("when they are drawn, then each car's doors, lids and panes carry that car's snow, also after it changed and after the lane was laid out anew", () => {
    const { batch, car, draw } = stage(1);
    const [capped, bare] = [car(FAR), car(FAR)];
    capped.setStandingSnow(0.75);
    /** What the vertices of `probe`'s parts carry in `lane`. */
    const carried = (probe: DeformableCar, lane: "paint" | "glass"): number[] => {
      const own = new Set(lane === "paint" ? probe.apertureParts.map((part) => part.geometry) : probe.glassPanes.map((pane) => pane.mesh.geometry));
      const snow = batch[lane].mesh.geometry.getAttribute(CARRIED_SNOW_ATTRIBUTE);
      const covers = batch[lane]["covers"].filter((cover) => own.has(cover.source));
      expect(covers.length, "control: its parts in the lane").toBe(own.size);
      return [...new Set(covers.flatMap((cover) => Array.from({ length: cover.vertices }, (_, v) => snow.getX(cover.vertexStart + v))))];
    };
    draw([capped]);
    // The second car outgrows a lane made for one.
    draw([capped, bare]);
    for (const lane of ["paint", "glass"] as const) {
      expect(carried(capped, lane), `${lane} of the capped`).toEqual([0.75]);
      expect(carried(bare, lane), `${lane} of the bare`).toEqual([0]);
    }
    capped.setStandingSnow(0.25);
    draw([capped, bare]);
    expect(carried(capped, "paint"), "blown down").toEqual([0.25]);
  });
});

describe("given a far-cut car that has lost parts, drawn by a shared batch", () => {
  test("when its left door is torn off, then the batch covers neither that door nor the pane it carries: the hole is real", () => {
    const { batch, car, draw } = stage();
    const probe = car(FAR);
    draw([probe]);
    const door = probe["parts"].find((p) => p.name === "doorL")!;
    probe["detachPart"](door, 10);
    draw([probe]);
    const painted = shown(batch, "paint");
    const glass = shown(batch, "glass");
    expect(`${painted.length} ${glass.length}`).toBe(`${CLOSERS - 1} ${PANES - 1}`);
    const sidePane = probe.glassPanes.find((g) => g.name === "doorL")!;
    expect(!glass.some((c) => c.source === sidePane.mesh.geometry), "the torn door's pane is not covered").toBe(true);
    let flying = 0;
    door.object.traverse((o) => void ((o as THREE.Mesh).isMesh && o.layers.isEnabled(0) && flying++));
    expect(flying, "the torn door draws itself in the world").toBeGreaterThanOrEqual(1);
  });

  test("when a pane is shattered, then the batch leaves its opening open", () => {
    const { batch, car, draw } = stage();
    const probe = car(FAR);
    probe.hitGlass("quarterL");
    probe.hitGlass("quarterL");
    draw([probe]);
    const quarter = probe.glassPanes.find((g) => g.name === "quarterL")!;
    expect(quarter.state, "the control").toBe("shattered");
    const glass = shown(batch, "glass");
    expect(glass.length).toBe(PANES - 1);
    expect(!glass.some((c) => c.source === quarter.mesh.geometry)).toBe(true);
  });

  test("when a pane's skin moves (a wreck's crushed windshield), then the batch draws the moved shape", () => {
    const { batch, car, draw } = stage();
    const probe = car(FAR);
    draw([probe]);
    const pane = probe.glassPanes.find((g) => g.name === "windshield")!.mesh;
    const pos = pane.geometry.attributes.position!;
    pos.setY(0, pos.getY(0) - 0.2);
    pos.needsUpdate = true;
    draw([probe]);
    expect(drawnSomehow(pane, shown(batch, "glass")), "the cover's first vertex is the moved one, where it stands").toBeTruthy();
  });
});

describe("given a car whose bumpers' insides a shared batch draws once they are open", () => {
  /** The bumpers whose inside is drawn, front then rear, and the lane's triangles (its seed apart). */
  const insides = (batch: CoverBatch, car: DeformableCar): { ends: string; triangles: number } => {
    const lane = batch["insides"];
    const seen = lane["covers"].filter((c) => c.seen === lane["frame"]).map((c) => c.source);
    return { ends: car["bumperMeshes"].map(({ geometry }) => seen.includes(geometry)).join(), triangles: lane.mesh.visible ? lane.mesh.geometry.drawRange.count / 3 - 1 : 0 };
  };
  const partOf = (car: DeformableCar, name: string) => car["parts"].find((p) => p.name === name)!;

  for (const style of CAR_STYLE_IDS) {
    test(`when a ${style} stands whole, then no inside is drawn and nothing is sent; when its front bumper is torn off, then that one's cover is drawn from inside, a triangle for each of its own, its lamps left out, and its grille's backing`, () => {
      const { batch, car, draw } = stage();
      const probe = car(NEAR, style);
      draw([probe]);
      const whole = insides(batch, probe);
      expect(`${whole.ends} ${whole.triangles}`, "whole: insides drawn, triangles").toBe("false,false 0");
      probe["detachPart"](partOf(probe, "bumperF"), 0);
      partOf(probe, "bumperF").object.updateMatrixWorld(true);
      draw([probe]);
      const torn = insides(batch, probe);
      expect(torn.ends, "torn: insides drawn").toBe("true,false");
      const backing = drawnPart(PART_KIND.grille, probe.style).geometry.userData.backing as FlatBacking;
      expect(backing.indices, "the control: a backing").toBeGreaterThan(0);
      expect(torn.triangles, "torn: triangles").toBe((coverIndex(probe["bumperMeshes"][0]!.geometry).length + backing.indices) / 3);
    });
  }

  for (const style of CAR_STYLE_IDS) {
    test(`when a ${style} loses both bumpers in a batch with room for one car, then all three insides fit the lane as it was made`, () => {
      const { batch, car, draw } = stage(1);
      const probe = car(NEAR, style);
      draw([probe]);
      const lane = batch["insides"];
      const { geometry, skeleton } = lane.mesh;
      for (const name of ["bumperF", "bumperR"]) probe["detachPart"](partOf(probe, name), 0);
      draw([probe]);
      expect(lane["covers"].length, "the control: insides held").toBe(3);
      expect(lane.mesh.geometry === geometry, "the same buffers").toBe(true);
      expect(lane.mesh.skeleton === skeleton, "the same bones").toBe(true);
    });
  }

  test("when fields of cars that lost both bumpers come and go, the batch cleared after each, then the lane keeps the buffers it was made with", () => {
    const { batch, car, draw } = stage(1);
    const lane = batch["insides"];
    const { geometry } = lane.mesh;
    for (let field = 0; field < 3; field++) {
      const probe = car(NEAR);
      for (const name of ["bumperF", "bumperR"]) probe["detachPart"](partOf(probe, name), 0);
      draw([probe]);
      expect(insides(batch, probe).ends, `field ${field}: insides drawn`).toBe("true,true");
      expect(lane.mesh.geometry === geometry, `field ${field}: the same buffers`).toBe(true);
      probe.dispose();
      batch.clear();
      draw([]);
      expect(lane.mesh.visible, "drawn with the field gone").toBe(false);
    }
  });

  for (const style of CAR_STYLE_IDS) {
    const hatch = style === "hatchback" || style === "wagon";
    test(`when a ${style}'s rear window is broken and its boot shut, then its rear bumper's inside is ${hatch ? "drawn: the lid carries the window" : "not drawn: the window is the body's"}`, () => {
      const { batch, car, draw } = stage();
      const probe = car(NEAR, style);
      const rear = probe.glassPanes[1]!;
      expect(rear.name, "the second pane").toBe("rear");
      draw([probe]);
      expect(insides(batch, probe).ends, "the window whole").toBe("false,false");
      probe.hitGlass("rear");
      probe.hitGlass("rear");
      expect(rear.state, "the control").toBe("shattered");
      draw([probe]);
      expect(insides(batch, probe).ends, "the window broken").toBe(`false,${hatch}`);
    });
  }

  test("when a police car's front bumper folds on it, then its grille's backing is drawn with the cover's inside, where the grille stands", () => {
    const { batch, car, draw } = stage();
    const probe = car(NEAR, "police");
    partOf(probe, "bumperF").folding = true;
    draw([probe]);
    const grille = probe.partSeats[PART_KIND.grille]!;
    expect(grille.loose, "the control: on the car").toBe(false);
    const lane = batch["insides"];
    const backing = lane["covers"].find((c) => c.seen === lane["frame"] && c.source === grille.body().geometry);
    expect(backing?.bone.matrixWorld.equals(grille.matrixWorld), "the backing drawn at the grille").toBe(true);
  });

  test("when a far car that lost both bumpers is drawn again with nothing changed, then no matrix is copied, no part looked up and nothing sent; one of its bumpers moved, then its inside stands with it, still at no copy", () => {
    const { batch, car, draw } = stage();
    const probe = car(FAR);
    for (const name of ["bumperF", "bumperR"]) probe["detachPart"](partOf(probe, name), 0);
    draw([probe]);
    // A torn bumper the far cut took is drawn from inside once it is on the camera again.
    for (const mesh of probe["bumperMeshes"]) mesh.layers.enable(0);
    batch.sync([probe]);
    expect(shown(batch, "paint").length, "the control: doors and lids drawn").toBe(CLOSERS);
    expect(insides(batch, probe).ends, "the control: insides drawn").toBe("true,true");
    const sent = (): string => batch.meshes.flatMap(({ geometry }) => [geometry.index!.version, ...Object.values(geometry.attributes).map((a) => (a as THREE.BufferAttribute).version)]).join();
    const before = sent();
    const lookups = (["paint", "glass", "insides"] as const).map((lane) => vi.spyOn(batch[lane]["bySource"], "get"));
    const copy = vi.spyOn(THREE.Matrix4.prototype, "copy");
    try {
      batch.sync([probe]);
      expect(lookups.reduce((sum, get) => sum + get.mock.calls.length, 0), "parts looked up with nothing changed").toBe(0);
      expect(copy.mock.calls.length, "matrices copied with nothing changed").toBe(0);
      expect(sent(), "buffers sent").toBe(before);
      const bumper = probe["bumperMeshes"][0]!;
      bumper.matrixWorld.elements[13] += 0.5;
      batch.sync([probe]);
      expect(copy.mock.calls.length, "matrices copied with a bumper moved").toBe(0);
      const cover = batch["insides"]["covers"].find((c) => c.source === bumper.geometry)!;
      expect(cover.bone.matrixWorld.elements[13], "the inside's height").toBe(bumper.matrixWorld.elements[13]);
    } finally {
      copy.mockRestore();
    }
  });

  test("when a far car is drawn beside a held one that is gone, and again with nothing changed, then no cover held is looked through; a whole car is asked for two insides, not for its grille's", () => {
    const { batch, car, draw } = stage();
    const [stays, left] = [car(FAR), car(FAR + 20)];
    draw([stays, left]);
    batch.sync([stays]);
    let read = 0;
    for (const lane of ["paint", "glass", "insides"] as const) {
      const held = batch[lane]["covers"];
      batch[lane]["covers"] = new Proxy(held, {
        get: (list, key) => {
          if (typeof key === "string" && /^\d+$/.test(key)) read++;
          return Reflect.get(list, key) as unknown;
        },
      });
    }
    const asked = vi.spyOn(stays, "openInside");
    batch.sync([stays]);
    expect(read, "covers looked through with nothing changed").toBe(0);
    expect(asked.mock.calls.map(([k]) => k).join(), "insides asked for").toBe("0,1");
    batch.sync([]);
    expect(read, "the control: all looked through once a car leaves").toBeGreaterThan(0);
    expect(batch.meshes.map((mesh) => mesh.visible).join(), "drawn with no car").toBe("false,false,false");
  });

  test("when the order of the cars drawn changes, one leaves and it comes back, then every part drawn stands at its own car", () => {
    const { batch, car, draw } = stage();
    const [near, far] = [car(FAR), car(FAR + 20, "hatchback")];
    draw([near, far]);
    for (const cars of [[far, near], [near], [far], [near, far], [near]]) {
      batch.sync(cars);
      const painted = shown(batch, "paint");
      const glass = shown(batch, "glass");
      expect(`${painted.length} ${glass.length}`, "parts drawn").toBe(`${cars.length * CLOSERS} ${cars.length * PANES}`);
      expect(batch["paint"]["covers"].filter((c) => c.bone.matrixWorld.determinant() !== 0).length, "doors and lids held that still stand").toBe(cars.length * CLOSERS);
      for (const one of cars) {
        for (const part of one.apertureParts) expect(drawnSomehow(part, painted), `a ${one.style.id} door or lid`).toBeTruthy();
        for (const pane of one.glassPanes) expect(drawnSomehow(pane.mesh, glass), `a ${one.style.id} pane`).toBeTruthy();
      }
    }
  });

  test("when the batch is cleared while it draws a far car, then the car's parts keep their own places, and the next frame draws every one again", () => {
    const { batch, car, draw } = stage();
    const probe = car(FAR);
    draw([probe]);
    const places = (): number[] => probe.apertureParts.flatMap((part) => [...part.matrixWorld.elements]);
    const stood = places();
    batch.clear();
    assertSameNumbers(places(), stood, "the doors' and lids' world matrices once cleared", 0);
    batch.sync([probe]);
    expect(shown(batch, "paint").length, "doors and lids drawn after the clear").toBe(CLOSERS);
    batch.sync([]);
    assertSameNumbers(places(), stood, "the doors' and lids' world matrices once the car is not drawn", 0);
  });

  test("when a front bumper torn off is dented once its inside is drawn, then the inside takes the moved vertex, its normal turned over", () => {
    const { batch, car, draw } = stage();
    const probe = car(NEAR);
    probe["detachPart"](partOf(probe, "bumperF"), 0);
    draw([probe]);
    const cover = probe["bumperMeshes"][0]!.geometry;
    const lane = batch["insides"];
    const { vertexStart } = lane["covers"].find((c) => c.source === cover)!;
    const { position, normal } = cover.attributes;
    position!.setXYZ(5, 0.25, 0.5, 0.75);
    normal!.setXYZ(5, 0, 0.6, 0.8);
    position!.needsUpdate = normal!.needsUpdate = true;
    draw([probe]);
    const { attributes } = lane.mesh.geometry;
    const at = vertexStart + 5;
    const read = [attributes.position!, attributes.normal!].flatMap((a) => [a.getX(at), a.getY(at), a.getZ(at)]);
    const want = [0.25, 0.5, 0.75, 0, -0.6, -0.8];
    expect(Math.max(...read.map((v, k) => Math.abs(v - want[k]!))), "the inside's vertex off the dented one").toBeLessThan(1e-6);
  });

  test("when a car whose front bumper left with its grille is as built again, then neither the cover's inside nor the grille's backing is drawn", () => {
    const { batch, car, draw } = stage();
    const probe = car(NEAR);
    probe["detachPart"](partOf(probe, "bumperF"), 0);
    draw([probe]);
    const lane = batch["insides"];
    const seen = (): number => lane["covers"].filter((c) => c.seen === lane["frame"]).length;
    expect(seen(), "the control: the cover's inside and the backing").toBe(2);
    probe.resetVisual();
    draw([probe]);
    expect(seen(), "as built again").toBe(0);
    expect(lane.mesh.visible, "the lane is drawn").toBe(false);
  });

  test("when a bumper folds on its car, or the lid over it is torn off or a boot lid open, then its inside is drawn; when the car is as built again, then none is", () => {
    const { batch, car, draw } = stage();
    const probe = car(NEAR);
    partOf(probe, "bumperF").folding = true;
    draw([probe]);
    expect(insides(batch, probe).ends, "the front one folding").toBe("true,false");
    partOf(probe, "bumperF").folding = false;
    probe["detachPart"](partOf(probe, "trunk"), 0);
    draw([probe]);
    expect(insides(batch, probe).ends, "the boot lid off").toBe("false,true");
    probe.resetVisual();
    draw([probe]);
    expect(insides(batch, probe).ends, "as built again").toBe("false,false");
    probe.setLidOpen(0.5);
    draw([probe]);
    expect(insides(batch, probe).ends, "the boot lid open").toBe("false,true");
  });

  test("when a front bumper is torn off, then each triangle of its inside is one of its cover's turned over, its normals too", () => {
    const { batch, car, draw } = stage();
    const probe = car(NEAR);
    probe["detachPart"](partOf(probe, "bumperF"), 0);
    draw([probe]);
    const cover = probe["bumperMeshes"][0]!.geometry;
    const lane = batch["insides"];
    const { vertexStart } = lane["covers"].find((c) => c.source === cover)!;
    const [own, turned] = [coverIndex(cover), lane.mesh.geometry.index!.array];
    const wrong = Array.from({ length: own.length / 3 }, (_, t) => t * 3).filter((k) => turned[3 + k] !== own[k]! + vertexStart || turned[4 + k] !== own[k + 2]! + vertexStart || turned[5 + k] !== own[k + 1]! + vertexStart);
    expect(wrong.length, "triangles not their cover's turned over").toBe(0);
    const [from, to] = [cover.getAttribute("normal").array, lane.mesh.geometry.getAttribute("normal").array];
    expect(Array.from(from).filter((v, k) => to[vertexStart * 3 + k] !== -v).length, "normals not turned over").toBe(0);
  });
});

describe("given a shared batch of far-cut parts with room for one car", () => {
  test("when three fields of three far cars come and go, then every car is covered whole and the old fields' parts leave", () => {
    const { batch, car, draw } = stage(1);
    for (let field = 0; field < 3; field++) {
      const cars = [car(FAR), car(FAR + 5), car(FAR + 10)];
      draw(cars);
      // Again: the first frame made room (the buffers laid out anew), the second draws the same parts from it.
      draw(cars);
      const painted = shown(batch, "paint");
      const glass = shown(batch, "glass");
      for (const c of cars) {
        for (const door of c.apertureParts) expect(drawnSomehow(door, painted), `field ${field}: a door or lid is a hole`).toBeTruthy();
        for (const pane of c.glassPanes) expect(drawnSomehow(pane.mesh, glass), `field ${field}: a pane is a hole`).toBeTruthy();
      }
      expect(`${painted.length} ${glass.length}`).toBe(`${3 * CLOSERS} ${3 * PANES}`);
      for (const c of cars) c.dispose();
    }
  });
});

describe("given a far car whose parts a shared batch draws in two lanes (paint and glass)", () => {
  test("when their buffers are read, then every one keeps three's static usage hint (a dynamic one may sit in host memory the GPU reads every frame)", () => {
    const { batch, car, draw } = stage();
    draw([car(FAR)]);
    const dynamic: string[] = [];
    for (const lane of ["paint", "glass"] as const) {
      const geo = batch[lane].mesh.geometry;
      expect(geo.drawRange.count, `the control: the ${lane} lane holds the car`).toBeGreaterThan(3);
      for (const [name, a] of [...Object.entries(geo.attributes), ["index", geo.index!] as const]) if ((a as THREE.BufferAttribute).usage !== THREE.StaticDrawUsage) dynamic.push(`${lane}.${name}`);
    }
    expect(dynamic.join(",")).toBe("");
  });
});

describe("given a shared batch that has covered two far cars and one of them comes back near", () => {
  test("when it draws, then its index run holds the car left far and no other: its vertices only, and the seed", () => {
    const { batch, car, draw } = stage();
    const left = car(FAR);
    const back = car(FAR + 5);
    draw([left, back]);
    back.group.position.z = NEAR;
    draw([left, back]);
    for (const lane of ["paint", "glass"] as const) {
      const l = batch[lane];
      const live = l["covers"].filter((c) => c.seen === l["frame"]);
      const idx = l.mesh.geometry.index!.array as Uint32Array;
      const used = live.reduce((n, c) => n + c.source.index!.count, 3);
      expect(l.mesh.geometry.drawRange.count, `the ${lane} lane draws the car left far only`).toBe(used);
      const first = Math.min(...live.map((c) => c.vertexStart));
      const last = Math.max(...live.map((c) => c.vertexStart + c.source.attributes.position!.count));
      for (let k = 3; k < used; k++) expect(idx[k]! >= first && idx[k]! < last, `${lane} index ${k} is a vertex of a live cover`).toBe(true);
      const dead = l["covers"].filter((c) => c.seen !== l["frame"]);
      expect(dead.length, `the control: the ${lane} lane holds the car that left`).toBeGreaterThan(0);
      for (let k = 3; k < used; k++) for (const c of dead) expect(idx[k]! >= c.vertexStart && idx[k]! < c.vertexStart + c.source.attributes.position!.count, `${lane} index ${k} is a vertex of a cover that left`).toBe(false);
    }
  });
});
