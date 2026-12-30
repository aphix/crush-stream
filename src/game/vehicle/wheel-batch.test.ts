import { describe, expect, test, vi } from "vitest";
import * as THREE from "three";
import { NodeFrame, NodeMaterial, TextureNode } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { DETAIL_LEVELS } from "../present/car-detail.ts";
import { WorldStage } from "../present/engine-world.ts";
import { provideNodePatches } from "../present/node-patches.ts";
import { installNodePatches } from "../present/webgpu-boot.ts";
import { buildAsDrawn, buildShader, shaderRenderer, textureReads, upscalerRenderer, vertexAttributes, writesTo } from "../present/wgsl-build.test-util.ts";
import { makeWheelGeometry, RUBBER, treadNormalMap, WHEEL_DESIGNS, type WheelDesign } from "./car-materials.ts";
import { DeformableCar } from "./car.ts";
import { assertSameNumbers, paint, stageBatch } from "./test-support.ts";
import { STYLE_WHEELS, WHEEL_SHADOW_LAYER, WheelBatch } from "./wheel-batch.ts";
import { travelTexture } from "./wheel-travel.ts";
import { CAR_STYLE_IDS, CAR_STYLES, type CarStyleId } from "./car-variants.ts";
import { PLATFORM_TYRE } from "../kernel/rig-spec.ts";
import { detCos, detSin } from "../kernel/physics-core.js";
import { must } from "../kernel/must.test-util.ts";

stubBrowser();

/** The instance matrix is float32: a wheel's position of a few hundred metres is stored within 1e-4 m. */
const FLOAT32_SLACK = 1e-4;
const FAR_BEYOND = DETAIL_LEVELS[0]!.far;

/** The buffer a wheel draw's spoke blur and tyre shape share: it is what is sent, and what carries their version. */
function tyresOf(lane: THREE.InstancedMesh): THREE.InterleavedBuffer {
  const blur = lane.geometry.getAttribute("blur");
  must(blur instanceof THREE.InterleavedBufferAttribute && lane.geometry.getAttribute("tyreLoad") instanceof THREE.InterleavedBufferAttribute, "the blur and the tyre's shape in a shared buffer");
  return blur.data;
}

/** The full-wheel draw of a style's rim design. */
const nearOf = (batch: WheelBatch, id: CarStyleId) => batch.meshes[WHEEL_DESIGNS.indexOf(STYLE_WHEELS[id].design)]!;
const farOf = (batch: WheelBatch) => batch.meshes.at(-2)!;

/** The renderer is a shadow pass that records whether the prisms are visible inside it. */
function stage() {
  const seen: boolean[] = [];
  const renderer = { shadowMap: { render: () => void seen.push(shadow.visible) } };
  const s = stageBatch((detail) => new WheelBatch(16, (car) => detail.isFar(car)), (b, cars) => b.sync(cars, renderer));
  const shadow = s.batch.meshes.at(-1)!;
  return { ...s, renderer, seen, shadow };
}

const triangles = (mesh: THREE.Mesh): number => mesh.geometry.index!.count / 3;
const passRuns = (renderer: { shadowMap: { render: THREE.WebGLShadowMap["render"] } }) => renderer.shadowMap.render([], new THREE.Scene(), new THREE.PerspectiveCamera());

describe("given a car on the road", () => {
  test("when the page's graphics context came back with a new shadow pass, then the wheels are shown to that one (they cast no shadow from then on)", () => {
    const { car, draw, renderer, seen, shadow } = stage();
    const cars = [car(10)];
    draw(cars);
    renderer.shadowMap = { render: () => void seen.push(shadow.visible) };
    draw(cars);
    passRuns(renderer);
    expect(seen, "wheels visible to the new pass").toEqual([true]);
  });

  // mutation: sed -i 's/^          t.step = wrapPi(w.rotation.x - t.angle);/          t.step = w.rotation.x - t.angle;/' src/game/vehicle/wheel-batch.ts
  test("when its wheels roll 0.1 rad a frame through half a turn, where a wheel's angle jumps from pi to -pi, then no frame's spokes are smeared; at 1 rad a frame they are", () => {
    for (const { step, smeared } of [{ step: 0.1, smeared: false }, { step: 1, smeared: true }]) {
      const { batch, car, draw } = stage();
      const cars = [car(10)];
      const smears: number[] = [];
      for (let frame = 0; frame < 40; frame++) {
        for (const wheel of cars[0]!.wheels) wheel.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 1.5 + frame * step);
        draw(cars);
        if (frame > 0) smears.push(nearOf(batch, "sedan").geometry.getAttribute("blur").getX(0));
      }
      expect(Math.max(...smears) > 0, `${step} rad a frame: the largest smear is ${Math.max(...smears)}`).toBe(smeared);
    }
  });
});

describe("given a near car and a far car, at two distances from the camera", () => {
  test("when a car is inside the far distance and another beyond it, then the near car's four wheels take its design's full wheel and the far car's four the far wheel", () => {
    const { batch, car, draw } = stage();
    const cars = [car(10), car(FAR_BEYOND + 20)];
    draw(cars);
    const full = nearOf(batch, "sedan");
    const far = farOf(batch);
    expect(full.count).toBe(4);
    expect(far.count).toBe(4);
    const matrix = new THREE.Matrix4();
    far.getMatrixAt(0, matrix);
    // The one wheel mesh is the platform tyre: the drawn matrix is the wheel group's, scaled to the style's own tyre.
    const { r, halfW } = cars[1]!.frame.rig.tyre;
    const expected = cars[1]!.wheels[0]!.matrixWorld.clone().scale(new THREE.Vector3(halfW / PLATFORM_TYRE.halfW, r / PLATFORM_TYRE.r, r / PLATFORM_TYRE.r));
    assertSameNumbers(matrix.elements, expected.elements, "the far wheel stands where the car's wheel group does, at the car's tyre size", FLOAT32_SLACK);
  });

  test("when the far car comes back inside the distance, then all eight wheels are full wheels", () => {
    const { batch, car, draw } = stage();
    const cars = [car(10), car(FAR_BEYOND + 20)];
    draw(cars);
    cars[1]!.group.position.z = 12;
    draw(cars);
    expect(nearOf(batch, "sedan").count).toBe(8);
    expect(farOf(batch).count).toBe(0);
  });

  test("when every design's full wheel is compared with the far wheel, then the far wheel has at most a fifth of its triangles and the same attributes", () => {
    const { batch } = stage();
    const far = farOf(batch);
    for (const full of batch.meshes.slice(0, WHEEL_DESIGNS.length)) {
      expect(triangles(far) * 5, `${triangles(far)} of ${triangles(full)}`).toBeLessThanOrEqual(triangles(full));
      expect(Object.keys(far.geometry.attributes).sort().join()).toBe(Object.keys(full.geometry.attributes).sort().join());
    }
  });

  test("when the wheels are drawn, then every wheel design uses the one shared tread texture", () => {
    const { batch } = stage();
    for (const mesh of batch.meshes.slice(0, -1)) expect((mesh.material as THREE.MeshStandardMaterial).normalMap).toBe(treadNormalMap());
    expect(new Set(batch.meshes.slice(0, -1).map((mesh) => mesh.material)).size, "materials the near and far wheels switch between").toBe(1);
  });
});

describe("given wheels drawn for a renderer's shadow pass", () => {
  test("when the shadow pass runs, then the prisms are shown during it and hidden before and after, and the wheel draws cast nothing", () => {
    const { batch, car, draw, renderer, seen, shadow } = stage();
    draw([car(10)]);
    expect(shadow.visible, "hidden while the main pass builds its list").toBe(false);
    passRuns(renderer);
    expect(seen.length).toBe(1);
    expect(seen[0], "visible inside the pass").toBe(true);
    expect(shadow.visible, "hidden again once the pass is done").toBe(false);
    expect(shadow.castShadow).toBe(true);
    expect(batch.meshes.slice(0, -1).some((m) => m.castShadow)).toBe(false);
  });

  test("when a near car and a far car are drawn, then one prism stands at each of the eight wheels and each prism is at most a tenth of a full wheel's triangles", () => {
    const { batch, car, draw, shadow } = stage();
    draw([car(10), car(FAR_BEYOND + 20)]);
    expect(shadow.count).toBe(8);
    for (const full of batch.meshes.slice(0, WHEEL_DESIGNS.length)) expect(triangles(shadow) * 10, `${triangles(shadow)} of ${triangles(full)}`).toBeLessThanOrEqual(triangles(full));
  });

  test("when the wheels are drawn twice before the shadow pass, then the pass shows the prisms once, not once per draw", () => {
    const { car, draw, renderer, seen } = stage();
    const cars = [car(10)];
    draw(cars);
    draw(cars);
    passRuns(renderer);
    expect(seen.length).toBe(1);
  });

  test("when the wheels are discarded, then the renderer's own shadow pass no longer shows the prisms", () => {
    const { batch, car, draw, renderer, seen } = stage();
    draw([car(10)]);
    batch.dispose();
    passRuns(renderer);
    expect(seen[0]).toBe(false);
  });
});

describe("given a resting near car and far car whose wheels were drawn once", () => {
  /** The near, far and shadow wheels of a drawn pair of cars, and how often each of their buffers was sent. */
  function drawnPair() {
    const { batch, car, draw, shadow } = stage();
    const cars = [car(10), car(FAR_BEYOND + 20)];
    draw(cars);
    const lanes = [nearOf(batch, "sedan"), farOf(batch)];
    const moving = (): string => [...lanes.map((lane) => lane.instanceMatrix.version), shadow.instanceMatrix.version].join();
    const tints = (): string => lanes.map((lane) => lane.instanceColor!.version).join();
    const tyres = (): string => lanes.map((lane) => tyresOf(lane).version).join();
    return { cars, draw, lanes, moving, tints, tyres };
  }

  test("when they are drawn again with nothing moved, then none of their buffers is sent", () => {
    const { cars, draw, lanes, moving, tints, tyres } = drawnPair();
    expect(lanes.map((lane) => lane.count).join(), "control: wheels drawn near and far").toBe("4,4");
    const before = [moving(), tints(), tyres()].join(" ");
    draw(cars);
    expect([moving(), tints(), tyres()].join(" "), "sends of the matrices, tints and tyre shapes").toBe(before);
  });

  test("when the cars move, then their wheels' places are sent and their tints are not; when the rims are repainted, then the tints are", () => {
    const { cars, draw, lanes, moving, tints } = drawnPair();
    const [placed, tinted] = [moving(), tints()];
    for (const car of cars) car.group.position.x += 0.5;
    draw(cars);
    for (const [i, version] of moving().split(",").entries()) expect(Number(version), `draw ${i}'s places`).toBeGreaterThan(Number(placed.split(",")[i]));
    expect(tints(), "sends of the tints").toBe(tinted);
    for (const car of cars) for (const wheel of car.wheels) wheel.userData.rim = new THREE.Color(1, 0, 0);
    draw(cars);
    for (const [i, version] of tints().split(",").entries()) expect(Number(version), `draw ${i}'s tints`).toBeGreaterThan(Number(tinted.split(",")[i]));
    expect(lanes[0]!.instanceColor!.getX(0), "the red it draws").toBe(1);
  });

  test("when the cars slide with their wheels still, then the tyres' shared buffer is not sent; when the wheels turn, then it is, all five floats of each wheel", () => {
    const { cars, draw, lanes, tyres } = drawnPair();
    const before = tyres();
    for (const car of cars) car.group.position.x += 0.5;
    draw(cars);
    expect(tyres(), "sends while the wheels stand still").toBe(before);
    for (const lane of lanes) tyresOf(lane).clearUpdateRanges();
    for (const car of cars) for (const wheel of car.wheels) wheel.rotation.x += 0.3;
    draw(cars);
    for (const [i, version] of tyres().split(",").entries()) expect(Number(version), `draw ${i}'s tyres`).toBeGreaterThan(Number(before.split(",")[i]));
    for (const lane of lanes) expect(tyresOf(lane).updateRanges.map(({ start, count }) => `${start}+${count}`).join(), "floats sent for four wheels").toBe("0+20");
  });

  test("when a car is hidden, moves and is shown again, then its wheels' draw sends nothing while it is away and all three of its buffers when it is back, where it stands now", () => {
    const { cars, draw, lanes } = drawnPair();
    const far = lanes[1]!;
    const sent = (): number[] => [far.instanceMatrix.version, tyresOf(far).version, far.instanceColor!.version];
    const before = sent();
    cars[1]!.group.visible = false;
    cars[1]!.group.position.x += 0.5;
    draw(cars);
    expect(far.visible, "control: the far wheels are away").toBe(false);
    expect(sent().join(), "sends while it is away").toBe(before.join());
    cars[1]!.group.visible = true;
    draw(cars);
    expect(far.count, "wheels drawn when it is back").toBe(4);
    for (const [i, version] of sent().entries()) expect(version, `buffer ${i}: places, tyres, tints`).toBeGreaterThan(before[i]!);
    expect(far.instanceMatrix.array[12], "the first wheel's x (m)").toBeCloseTo(cars[1]!.wheels[0]!.matrixWorld.elements[12]!, 4);
  });

  test("when the cars move on every frame, then each send reuses the same range object", () => {
    const { cars, draw, lanes } = drawnPair();
    const attr = lanes[0]!.instanceMatrix;
    const range = attr.updateRanges[0];
    attr.clearUpdateRanges();
    for (const car of cars) car.group.position.x += 0.5;
    draw(cars);
    expect(attr.updateRanges.length, "ranges waiting").toBe(1);
    expect(attr.updateRanges[0] === range, "the range sent before").toBe(true);
  });
});

/** One car of style `id` alone in a batch that draws everything full, synced once. */
function drawnAlone(id: CarStyleId) {
  const batch = new WheelBatch(4, () => false);
  const car = new DeformableCar(paint(), new THREE.Scene(), null, id);
  car.group.updateMatrixWorld(true);
  const sync = () => {
    car.group.updateMatrixWorld(true);
    batch.sync([car], { shadowMap: { render: () => {} } });
  };
  sync();
  return { batch, car, sync, mesh: nearOf(batch, id) };
}

describe("given every body style drawn with its own tyre size on the one shared wheel shape", () => {
  for (const id of CAR_STYLE_IDS) {
    test(`when a ${id} is drawn, then its wheels are drawn at its tyre's width and radius`, () => {
      const { mesh } = drawnAlone(id);
      const m = new THREE.Matrix4();
      mesh.getMatrixAt(0, m);
      const across = new THREE.Vector3().setFromMatrixColumn(m, 0).length();
      const round = new THREE.Vector3().setFromMatrixColumn(m, 1).length();
      const { wheel } = CAR_STYLES[id].dims;
      assertSameNumbers([across, round], [wheel.width / (2 * PLATFORM_TYRE.halfW), wheel.radius / PLATFORM_TYRE.r], `${id} drawn tyre scale (width, radius)`, FLOAT32_SLACK);
    });
  }
});

/** The rim each reference car shows: sedan and SUV split ten-spoke (both silver, the SUV's on a larger rim), hatch and police five-spoke, muscle slotted mag, pickup six-spoke steel, monster beadlock. */
const REFERENCE_RIMS: Readonly<Record<CarStyleId, WheelDesign>> = {
  sedan: "split10",
  hatchback: "five",
  wagon: "split10l",
  coupe: "mag5",
  pickup: "six",
  police: "five",
  monster: "beadlock",
};

/** Vertex red (linear) under which a tone is dark: between the dark disc's and the alloy's. */
const DARK_RED = 0.2;
/** Angles sampled round each circle, 1 degree apart. */
const RING_SAMPLES = 360;
/** Radius (m) between a mag's slot windows' outer end and its lip, where its dish must show no dark all round. */
const DISH_RADII = [0.178] as const;
/** Radius (m) sampled across a mag's slot windows, outside its hub cap. */
const WINDOW_RADIUS = 0.11;
/** Radii (m, platform wheel) between a rim's hub and its barrel. */
const RIM_OPENING = [0.09, 0.12, 0.15, 0.175];
/** Barycentric slack: a sample on an edge every layer shares (all are 16-sided) must not fall out of both triangles by rounding. */
const EDGE_TOL = 1e-9;
/** The SUV reference's rim lip over its tyre's crown (side view: .74 against the tyre's height, .80 against its own); the road rim's is .675. */
const SUV_RIM_LIP = 0.75;

/** The +x face of `g` as seen from outside: whether the outermost +x-facing triangle over (y, z) is dark; throws where none covers it. */
function outwardFaceDark(g: THREE.BufferGeometry): (y: number, z: number) => boolean {
  const flat = g.toNonIndexed();
  const [pos, nrm, col] = [flat.getAttribute("position"), flat.getAttribute("normal"), flat.getAttribute("color")];
  const faces: { yz: [number, number, number, number, number, number]; x: number; dark: boolean }[] = [];
  for (let t = 0; t < pos.count; t += 3) {
    if (nrm.getX(t) <= 0.9) continue;
    faces.push({ yz: [pos.getY(t), pos.getZ(t), pos.getY(t + 1), pos.getZ(t + 1), pos.getY(t + 2), pos.getZ(t + 2)], x: pos.getX(t), dark: col.getX(t) < DARK_RED });
  }
  return (y, z) => {
    let top: (typeof faces)[number] | null = null;
    for (const f of faces) {
      const [y0, z0, y1, z1, y2, z2] = f.yz;
      const det = (z1 - z2) * (y0 - y2) + (y2 - y1) * (z0 - z2);
      if (det === 0) continue;
      const l0 = ((z1 - z2) * (y - y2) + (y2 - y1) * (z - z2)) / det;
      const l1 = ((z2 - z0) * (y - y2) + (y0 - y2) * (z - z2)) / det;
      if (l0 >= -EDGE_TOL && l1 >= -EDGE_TOL && l0 + l1 <= 1 + EDGE_TOL && (!top || f.x > top.x)) top = f;
    }
    must(top, `no +x face over y ${y.toFixed(3)} z ${z.toFixed(3)}`);
    return top.dark;
  };
}

describe("given the reference cars' rim designs", () => {
  for (const id of CAR_STYLE_IDS) {
    test(`when a ${id} alone is drawn, then its four wheels are all in its reference design's draw and no other wheel draw holds any`, () => {
      const { batch } = drawnAlone(id);
      const counts = batch.meshes.slice(0, WHEEL_DESIGNS.length).map((m, k) => `${WHEEL_DESIGNS[k]}:${m.count}`);
      expect(counts.filter((c) => !c.endsWith(":0")).join()).toBe(`${REFERENCE_RIMS[id]}:4`);
    });
  }

  for (const id of CAR_STYLE_IDS) {
    // mutation: sed -i 's/^const SPOKE_DISC_X = 0.07;/const SPOKE_DISC_X = 0;/' src/game/vehicle/car-materials.ts
    test(`when a ${id}'s wheels are looked at straight from the side, then no body shows between the spokes`, () => {
      const { car, mesh } = drawnAlone(id);
      const { body } = car.lookMeshes();
      const wheel = new THREE.Mesh(mesh.geometry, mesh.material);
      const ray = new THREE.Raycaster();
      const middle = new THREE.Vector3();
      let seen = 0;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, wheel.matrixWorld);
        middle.setFromMatrixPosition(wheel.matrixWorld);
        const side = Math.sign(middle.x);
        const round = new THREE.Vector3().setFromMatrixColumn(wheel.matrixWorld, 1).length();
        for (const r of RIM_OPENING) {
          for (let k = 0; k < RING_SAMPLES; k++) {
            const angle = (2 * Math.PI * k) / RING_SAMPLES;
            ray.set(new THREE.Vector3(middle.x + side, middle.y + r * round * detCos(angle), middle.z + r * round * detSin(angle)), new THREE.Vector3(-side, 0, 0));
            const [first] = ray.intersectObjects([wheel, body], false);
            must(first, `wheel ${i}: something at r ${r}, sample ${k}`);
            if (first.object === body) seen++;
          }
        }
      }
      expect(seen, "samples where the body shows through the wheel").toBe(0);
    });
  }

  test("when the designs' wheel geometries are compared, then each is its own shape and the SUV's split ten-spoke is the sedan's silver", () => {
    const { batch } = stage();
    const shapes = batch.meshes.slice(0, WHEEL_DESIGNS.length).map((m) => {
      const p = m.geometry.getAttribute("position");
      let sum = 0;
      for (let i = 0; i < p.count; i++) sum += Math.abs(p.getX(i)) + Math.abs(p.getY(i)) * 3 + Math.abs(p.getZ(i)) * 7;
      return `${p.count}/${sum.toFixed(3)}`;
    });
    expect(new Set(shapes).size, shapes.join(" ")).toBe(WHEEL_DESIGNS.length);
    expect(STYLE_WHEELS.wagon.tint.getHex(), `SUV rim ${STYLE_WHEELS.wagon.tint.getHexString()} against the sedan's silver`).toBe(STYLE_WHEELS.sedan.tint.getHex());
  });

  test("when the monster's rims are drawn, then they are the reference's dark gunmetal: their tint takes the alloy under a third of its light", () => {
    /** The most of the alloy's linear light the monster's tint keeps (its side plate's rims read ~0x3a-0x64 against the alloy's 0xc9). */
    const GUNMETAL_SHARE = 1 / 3;
    const { r, g, b } = STYLE_WHEELS.monster.tint;
    expect(Math.max(r, g, b), `monster rim tint ${STYLE_WHEELS.monster.tint.getHexString()}`).toBeLessThan(GUNMETAL_SHARE);
  });

  test("when the SUV's rim is built, then its lip reaches the reference's share of the tyre and its tyre's bead sits inside the lip, the sedan's rim unchanged", () => {
    const rubber = new THREE.Color(RUBBER[0]).toArray().map(Math.fround);
    const reach = (design: WheelDesign): [number, number] => {
      const g = makeWheelGeometry(design);
      const [pos, col] = [g.getAttribute("position"), g.getAttribute("color")];
      let [lip, bead] = [0, Infinity];
      for (let i = 0; i < pos.count; i++) {
        const r = Math.hypot(pos.getY(i), pos.getZ(i));
        if (col.getX(i) === rubber[0] && col.getY(i) === rubber[1] && col.getZ(i) === rubber[2]) bead = Math.min(bead, r);
        else lip = Math.max(lip, r);
      }
      return [lip / PLATFORM_TYRE.r, bead];
    };
    const [[suvLip, suvBead], [sedanLip]] = [reach("split10l"), reach("split10")];
    expect(suvLip >= SUV_RIM_LIP && suvBead < suvLip * PLATFORM_TYRE.r, `SUV lip ${suvLip.toFixed(3)} of the crown, bead ${suvBead.toFixed(4)} m`).toBeTruthy();
    expect(Math.abs(sedanLip - 0.216 / PLATFORM_TYRE.r), `sedan lip ${sedanLip.toFixed(4)} of the crown`).toBeLessThan(1e-6);
  });

  test("when the monster's beadlock is built, then its whole rim stands inboard of its tyre's bead and its dish shades as a bowl, tilting toward the axle at its edge", () => {
    const rubber = new THREE.Color(RUBBER[0]).toArray().map(Math.fround);
    const g = makeWheelGeometry("beadlock");
    const [pos, col, nrm] = [g.getAttribute("position"), g.getAttribute("color"), g.getAttribute("normal")];
    let [rimOut, beadR, beadX, dishX, dishTilt] = [0, Infinity, 0, Infinity, 0];
    for (let i = 0; i < pos.count; i++) {
      const [x, r] = [Math.abs(pos.getX(i)), Math.hypot(pos.getY(i), pos.getZ(i))];
      if (col.getX(i) === rubber[0] && col.getY(i) === rubber[1] && col.getZ(i) === rubber[2]) {
        if (r < beadR - 1e-6) [beadR, beadX] = [r, x];
      } else [rimOut, dishX] = [Math.max(rimOut, x), Math.min(dishX, x)];
    }
    // The dish is the face nearest the hub plane (its windows 1 mm proud of it); the hub's stub ends far outboard of both.
    for (let i = 0; i < pos.count; i++) if (Math.abs(Math.abs(pos.getX(i)) - dishX) < 0.002) dishTilt = Math.max(dishTilt, Math.acos(Math.min(1, Math.abs(nrm.getX(i)))));
    expect(rimOut, `the rim reaches x ${rimOut.toFixed(4)}, the tyre's bead stands at ${beadX.toFixed(4)}`).toBeLessThan(beadX);
    expect(dishTilt, `the dish's normals tilt at most ${dishTilt.toFixed(3)} rad`).toBeGreaterThan(0.45);
  });

  test("when the coupe's slotted mag is built, then its outward face is solid all round between its windows and its lip, and dark only in five windows inside", () => {
    const dark = outwardFaceDark(makeWheelGeometry("mag5"));
    const round = (r: number) => Array.from({ length: RING_SAMPLES }, (_, k) => dark(r * detCos((2 * Math.PI * k) / RING_SAMPLES), r * detSin((2 * Math.PI * k) / RING_SAMPLES)));
    for (const r of DISH_RADII) expect(round(r).filter(Boolean).length, `dark samples round r ${r}`).toBe(0);
    const windows = round(WINDOW_RADIUS);
    const runs = windows.filter((d, k) => d && !windows[(k + 1) % RING_SAMPLES]).length;
    expect(runs, `${windows.filter(Boolean).length} of ${RING_SAMPLES} samples dark round r ${WINDOW_RADIUS}`).toBe(5);
  });
});

/** The instance's squash (`WheelLane`): hub-frame down y and z, flatten over crown radius, bulge in mesh units. */
function squashAt(mesh: THREE.InstancedMesh, k: number): [number, number, number, number] {
  const a = mesh.geometry.getAttribute("tyreLoad");
  return [a.getX(k), a.getY(k), a.getZ(k), a.getW(k)];
}

describe("given a car standing on its wheels, its tyres loaded with its class's rest weight", () => {
  test("when the wheels turn through a full revolution, then each wheel's loaded foot points at the body's down in the world at every angle", () => {
    const { car, sync, mesh } = drawnAlone("sedan");
    car.group.rotation.set(0.2, 0.9, -0.15);
    const down = new THREE.Vector3();
    const foot = new THREE.Vector3();
    const m = new THREE.Matrix4();
    for (const spin of [0, 0.7, 2, 3.1, 4.5, 5.9]) {
      for (const w of car.wheels) w.rotation.x = spin;
      sync();
      down.set(0, -1, 0).transformDirection(car.group.matrixWorld);
      for (let k = 0; k < 4; k++) {
        const [y, z] = squashAt(mesh, k);
        mesh.getMatrixAt(k, m);
        foot.set(0, y, z).transformDirection(m);
        assertSameNumbers(foot.toArray(), down.toArray(), `wheel ${k} foot at spin ${spin}`, 1e-5);
      }
    }
  });

  test("when a sedan is drawn, then its foot is 1.2-1.8 cm flattened over a 0.17-0.20 m patch with a 0.8-1.5 cm sidewall bulge", () => {
    const { car, mesh } = drawnAlone("sedan");
    const { r, halfW } = car.frame.rig.tyre;
    const [, , flat, bulge] = squashAt(mesh, 0);
    const patch = 2 * r * Math.sqrt((1 + flat) ** 2 - 1);
    const reading = `flatten ${(flat * r).toFixed(4)} m, patch ${patch.toFixed(3)} m, bulge ${((bulge * halfW) / PLATFORM_TYRE.halfW).toFixed(4)} m`;
    expect(flat * r >= 0.012 && flat * r <= 0.018, reading).toBeTruthy();
    expect(patch >= 0.17 && patch <= 0.2, reading).toBeTruthy();
    expect((bulge * halfW) / PLATFORM_TYRE.halfW >= 0.008 && (bulge * halfW) / PLATFORM_TYRE.halfW <= 0.015, reading).toBeTruthy();
  });

  test("when a sedan, a pickup and a monster are drawn, then the heavier class's tyre is flattened further", () => {
    const flattened = (["sedan", "pickup", "monster"] as const).map((id) => {
      const { car, mesh } = drawnAlone(id);
      return squashAt(mesh, 0)[2] * car.frame.rig.tyre.r * car.wheels[0]!.scale.y;
    });
    expect(flattened[0]! < flattened[1]! && flattened[1]! < flattened[2]!, flattened.map((f) => f.toFixed(4)).join(" < ")).toBeTruthy();
  });

  test("when a wheel leaves the ground, then its tyre is drawn round and the others stay loaded", () => {
    const { car, sync, mesh } = drawnAlone("sedan");
    car.wheelsDown = 0b1101;
    sync();
    expect([0, 1, 2, 3].map((k) => (squashAt(mesh, k)[2] > 0 ? "loaded" : "round")).join()).toBe("loaded,round,loaded,loaded");
  });
});

/** WebGPU's default `maxVertexBuffers`. */
const VERTEX_BUFFER_LIMIT = 8;

describe("given the wheel draws built as node materials for WebGPU", () => {
  test("when each full and far wheel draw is built, then it binds at most eight vertex buffers: the geometry's nine attributes and the instance data are interleaved", () => {
    provideNodePatches();
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    const { batch } = stage();
    for (const mesh of batch.meshes.slice(0, -1)) {
      must(!Array.isArray(mesh.material), "one material");
      const node = renderer.library.fromMaterial(mesh.material);
      must(node instanceof NodeMaterial, "a node material");
      expect(buildShader(renderer, mesh, node).buffers, `vertex buffers of a wheel draw of ${mesh.geometry.getAttribute("position").count} vertices`).toBeLessThanOrEqual(VERTEX_BUFFER_LIMIT);
    }
  });
});

describe("given the wheel draws built for a WebGPU pass that writes motion", () => {
  test("when each full and far wheel draw is built, then last frame's vertex is this frame's less what its wheel went, and none of three's copies of last frame's matrices, which hold the spin, is bound", () => {
    provideNodePatches();
    const renderer = upscalerRenderer();
    installNodePatches(renderer.library);
    const { batch } = stage();
    for (const mesh of batch.meshes.slice(0, -1)) {
      must(!Array.isArray(mesh.material), "one material");
      const node = renderer.library.fromMaterial(mesh.material);
      must(node instanceof NodeMaterial, "a node material");
      const shader = buildShader(renderer, mesh, node);
      expect(textureReads(shader.vertex).loads, "reads of its wheel's travel").toBe(1);
      const read = /(nodeVar\d+) = textureLoad\([^;]*instanceIndex/.exec(shader.vertex)?.[1];
      const gone = /\( positionLocal - (nodeVarying\d+) \)/.exec(shader.fragment)?.[1];
      expect(shader.vertex, "taken from where the vertex is now: added, it would smear backwards").toContain(`varyings.${gone} = ${read}.xyz;`);
      expect(writesTo(shader.vertex, "positionPrevious"), "last frame's own place").toEqual([]);
      expect(vertexAttributes(shader), "vertex inputs").toBeLessThanOrEqual(16);
    }
  });
});

describe("given two wheel draws, which three gives one shader", () => {
  test("when each is drawn with it, then each reads its own wheels' travel", () => {
    provideNodePatches();
    const renderer = upscalerRenderer();
    installNodePatches(renderer.library);
    const [first, second] = stage().batch.meshes;
    must(first && second && !Array.isArray(first.material), "two draws of one material each");
    const updated: unknown = Reflect.get(buildAsDrawn(renderer, first, first.material), "updateNodes");
    must(Array.isArray(updated), "the build lists what it updates");
    const reads = updated.filter((node): node is TextureNode => node instanceof TextureNode && node.value === travelTexture(first));
    const frame = new NodeFrame();
    const own = [second, first].map((mesh) => {
      frame.object = mesh;
      for (const read of reads) frame.updateNode(read);
      return reads.map((read) => read.value === travelTexture(mesh)).join();
    });
    expect(own.join(" ")).toBe("true true");
  });
});

describe("given cars drawn frame by frame for a WebGPU pass that writes motion, each frame packed twice", () => {
  /** `went(row)`: what the wheel packed in `row` of the sedans' draw went since the frame before (m). */
  function followed() {
    let drawn = 0;
    const s = stageBatch((detail) => new WheelBatch(16, (c) => detail.isFar(c)), (b, cars) => b.sync(cars, null, drawn));
    const next = (cars: DeformableCar[]) => {
      drawn++;
      s.draw(cars);
      s.draw(cars);
    };
    const went = (row = 0): string => {
      const rows = travelTexture(nearOf(s.batch, "sedan"))?.image.data;
      must(rows instanceof Float32Array, "the draw keeps its wheels' travel");
      return Array.from(rows.subarray(row * 4, row * 4 + 3), (metres) => metres.toFixed(2)).join(" ");
    };
    return { ...s, next, went, skip: () => void drawn++ };
  }

  test("when a car drives half a metre on wheels that turn 78 degrees, then each wheel went half a metre and its turn is no part of it", () => {
    const { car, next, went } = followed();
    const own = car(10);
    next([own]);
    own.group.position.x += 0.5;
    for (const wheel of own.wheels) wheel.rotation.x += 1.36;
    next([own]);
    expect([0, 1, 2, 3].map(went).join(", ")).toBe("0.50 0.00 0.00, 0.50 0.00 0.00, 0.50 0.00 0.00, 0.50 0.00 0.00");
  });

  test("when the game is paused after a car drove, then its wheels go nowhere from the first paused frame on, and drive on from there after it", () => {
    const { car, next, went } = followed();
    const own = car(10);
    const metres = [0, 0.5, 0, 0, 0.3].map((by) => {
      own.group.position.x += by;
      next([own]);
      return went();
    });
    expect(metres.join(", ")).toBe("0.00 0.00 0.00, 0.50 0.00 0.00, 0.00 0.00 0.00, 0.00 0.00 0.00, 0.30 0.00 0.00");
  });

  test("when a car is put on a spot 2 m on by a reset, then its wheels went nowhere, and what it drives after counts", () => {
    const { car, next, went } = followed();
    const own = car(10);
    next([own]);
    const { x, z } = own.group.position;
    own.spawnFacing(x + 2, z, 0, 0);
    next([own]);
    expect(went(), "in the reset's frame").toBe("0.00 0.00 0.00");
    own.group.position.x += 0.5;
    next([own]);
    expect(went(), "in the frame after").toBe("0.50 0.00 0.00");
  });

  test("when a guest's car stands 40 m on because its host respawned it, then its wheels went nowhere", () => {
    const { car, next, went } = followed();
    const own = car(10);
    next([own]);
    own.group.position.x += 40;
    next([own]);
    expect(went()).toBe("0.00 0.00 0.00");
  });

  test("when a wheel is torn off, then it goes its own way from where it was and not the car's", () => {
    const { car, next, went } = followed();
    const own = car(10);
    own.deform.armMasses(own.group, own.velocity, own.angular);
    own["dropWheel"](0, "hubFL");
    own.wheels[0]!.updateMatrixWorld(true);
    next([own]);
    own.group.position.x += 0.5;
    own.wheels[0]!.position.z += 0.2;
    own.wheels[0]!.updateMatrixWorld(true);
    next([own]);
    expect([went(0), went(1)].join(", ")).toBe("0.00 0.00 0.20, 0.50 0.00 0.00");
  });

  test("when a car leaves the picture and the next car's wheels take its rows, then each wheel went what its own car drove", () => {
    const { car, next, went } = followed();
    const [gone, stays] = [car(10), car(14)];
    next([gone, stays]);
    stays.group.position.x += 0.5;
    next([stays]);
    expect(went()).toBe("0.50 0.00 0.00");
  });

  test("when a car was out of the picture for a frame and stands 3 m on, then its wheels went nowhere", () => {
    const { car, next, skip, went } = followed();
    const own = car(10);
    next([own]);
    skip();
    own.group.position.x += 3;
    next([own]);
    expect(went()).toBe("0.00 0.00 0.00");
  });

  test("when the batch is let go, then so is the travel of each of its draws", () => {
    const { batch } = followed();
    const released = vi.fn();
    const draws = batch.meshes.slice(0, -1);
    for (const mesh of draws) travelTexture(mesh)!.addEventListener("dispose", released);
    batch.dispose();
    expect(released).toHaveBeenCalledTimes(draws.length);
  });

  test("when the wheels are drawn by WebGL, then no travel is kept", () => {
    const { batch, car, draw } = stage();
    draw([car(10)]);
    expect(batch["near"].map((lane) => lane["travels"]).every((rows) => rows === null)).toBe(true);
  });
});

describe("given the wheel shadow prisms on the WebGPU path, whose shadow pass has no hook to show them in", () => {
  test("when the batch is synced with no shadow pass to hook, then the prisms are shown, one for each wheel, on a layer the main camera does not see", () => {
    const { batch, car, draw } = stageBatch((detail) => new WheelBatch(16, (c) => detail.isFar(c)), (b, cars) => b.sync(cars, null));
    draw([car(10)]);
    const prisms = batch.meshes.at(-1)!;
    expect(prisms.visible, "shown").toBe(true);
    expect(prisms.count, "a prism a wheel").toBe(4);
    expect(prisms.layers.test(new THREE.PerspectiveCamera().layers), "seen by the main camera").toBe(false);
  });

  test("when the world stage makes the sun, then its shadow camera sees the prisms' layer and the main camera's own layer still", () => {
    const camera = new WorldStage(new THREE.Scene()).sun.shadow.camera;
    expect(camera.layers.isEnabled(WHEEL_SHADOW_LAYER), "the prisms' layer").toBe(true);
    expect(camera.layers.isEnabled(0), "the default layer").toBe(true);
  });
});
