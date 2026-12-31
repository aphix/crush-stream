import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LITTER, LITTER_CAP, PIECE, PIECE_INTS } from "../ai/civilians/litter-table.ts";
import { must } from "../kernel/must.test-util.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { LooseBatch, LooseMesh } from "../present/loose-mesh.ts";
import { PREFABS } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { roofPoint } from "../world/openworld/openworld-roofs.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";
import { BALL } from "./openworld-golf.ts";

/** A thing may be drawn this far (m) into what is drawn under it, and this far over it. */
const SUNK = 0.005;
const FLOATS = 0.01;
/** Things put down at once: `OpenWorldThings` moves twelve. */
const AT_ONCE = 12;
/** Longer (s) than a thing takes to be lowered, shorter than the city takes to have it among its litter. */
const PUT_DOWN_S = 0.6;
/** What lies there has its middle this near (m) to a spot. */
const REACH = 0.5;
/** Longer (m) than this it may lie on two kinds of ground at once: a pole. */
const LONGEST = 2.2;
/** The city is looked at under this many points of a thing each way, the outer ones this far (m) in from its sides. */
const UNDER = 5;
const INSET = 0.002;

/** A place to lay things: where, and how high the game has its ground. */
type Spot = { name: string; x: number; z: number; y: number };
/** One drawn thing: the box it fills. */
type Drawn = { mesh: string; at: number; box: THREE.Box3 };

describe("given one of everything small that can lie about, on every kind of ground in the city", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;
  let spots: Spot[];

  /** How high the city itself is drawn at (x, z), looked down on from `from` m: its ground, its paving, its houses. Paint and the road's own ribbon hide nothing (`ground-stack.ts`); the ribbon's depth does. */
  function cityAt(x: number, z: number, from: number): number {
    const scene = rig.engine["scene"];
    const ray = new THREE.Raycaster(new THREE.Vector3(x, from, z), new THREE.Vector3(0, -1, 0), 0, from + 1);
    const city = scene.children.filter((child) => child.name === "track-art" || child.name.startsWith("facade") || child.name.startsWith("roof"));
    const isGround = (object: THREE.Object3D): boolean => {
      if (!object.visible || !(object instanceof THREE.Mesh) || (object.name.startsWith("prop:") && object.name !== `prop:${PREFAB.sidewalk}`)) return false;
      return [object.material].flat().every((material: THREE.Material) => material.depthWrite);
    };
    const hit = ray.intersectObjects(city, true).find(({ object }) => isGround(object));
    must(hit !== undefined, `something drawn at ${x}, ${z}`);
    return hit.point.y;
  }

  /** Every thing a `LooseMesh` or a `LooseBatch` draws now within reach of `spot`, whoever put it there. */
  function thingsAt({ x, z }: Spot): Drawn[] {
    const things: Drawn[] = [];
    const matrix = new THREE.Matrix4();
    const point = new THREE.Vector3();
    const measure = (mesh: string, at: number, geometry: THREE.BufferGeometry, first: number, count: number): void => {
      if (hypot2(matrix.elements[12]! - x, matrix.elements[14]! - z) > REACH) return;
      const box = new THREE.Box3();
      const position = geometry.getAttribute("position");
      for (let vertex = first; vertex < first + count; vertex++) box.expandByPoint(point.fromBufferAttribute(position, vertex).applyMatrix4(matrix));
      things.push({ mesh, at, box });
    };
    rig.engine["scene"].traverseVisible((mesh) => {
      if (mesh instanceof LooseMesh) {
        for (let at = 0; at < mesh.count; at++) {
          mesh.getMatrixAt(at, matrix);
          measure(mesh.name || mesh.geometry.uuid, at, mesh.geometry, 0, mesh.geometry.getAttribute("position").count);
        }
      } else if (mesh instanceof LooseBatch) {
        for (let at = 0; at < mesh.instanceCount; at++) {
          if (!mesh.getVisibleAt(at)) continue;
          const { vertexStart, vertexCount } = mesh.getGeometryRangeAt(mesh.getGeometryIdAt(at))!;
          mesh.getMatrixAt(at, matrix);
          measure(mesh.name, at, mesh.geometry, vertexStart, vertexCount);
        }
      }
    });
    return things;
  }

  /** What is wrong with how `thing` lies at `spot`: nothing for one on the highest the city is drawn under it. */
  function faultOf({ box: { min, max } }: Drawn, spot: Spot): string | null {
    let under = -Infinity;
    const along = (from: number, to: number, step: number): number => from + INSET + ((to - from - 2 * INSET) * step) / (UNDER - 1);
    for (let i = 0; i < UNDER; i++) for (let j = 0; j < UNDER; j++) under = Math.max(under, cityAt(along(min.x, max.x, i), along(min.z, max.z, j), spot.y + 0.6));
    const over = min.y - under;
    return over < -SUNK || over > FLOATS ? `${(over * 1000).toFixed(0)} mm over the ${spot.name}` : null;
  }

  beforeAll(async () => {
    rig = await OnFootRig.boot("#scene=openworld&seed=beef");
    rig.getOut();
    rig.run(1);
    const { engine } = rig;
    const map = engine["openWorld"]["map"];
    must(map !== null && map.roofs !== undefined, "the city");
    const floor = engine["drawnFloor"];
    must(floor !== null, "its street as drawn");
    const { x, z } = rig.cars()[0]!.group.position;
    const top = (px: number, pz: number): number => {
      const point = Float64Array.of(px, 0, pz, 0);
      floor.top(point, 3);
      return point[3]!;
    };
    /** The first point going out from his car, and along it, where the street is drawn as `isIt` says, a clear way round. */
    const near = (isIt: (px: number, pz: number) => boolean): { x: number; z: number } => {
      for (let out = 1; out < 60; out += 0.05) for (const side of [1, -1]) for (const [px, pz] of [[x + side * out, z], [x, z + side * out]] as const) if (isIt(px, pz)) return { x: px, z: pz };
      throw new Error("no such ground near");
    };
    const all = (is: (height: number) => boolean) => (px: number, pz: number): boolean => [-0.8, 0, 0.8].every((dx) => [-0.8, 0, 0.8].every((dz) => is(top(px + dx, pz + dz))));
    const alley = map.places.find(({ name }) => name.endsWith(" alley"));
    must(alley !== undefined, "an alley");
    const { roof } = map.roofs[0]!;
    const isEdge = (px: number, pz: number): boolean => [[0.05, 0], [0, 0.05]].some(([dx, dz]) => Math.abs(top(px + dx!, pz + dz!) - top(px - dx!, pz - dz!)) > 0.03);
    const plans: { name: string; at: { x: number; z: number }; from?: number }[] = [
      { name: "sidewalk", at: near(all((height) => height > 0.055)) },
      { name: "curb's edge", at: near(isEdge) },
      { name: "street", at: near(all((height) => height > 0 && height < 0.03)) },
      { name: "lawn", at: near(all((height) => height === 0)) },
      { name: "alley", at: { x: alley.doorX + 4, z: alley.doorZ } },
      { name: "roof", at: roofPoint(roof, roof.halfDepth - 1.4, 0), from: roof.top + 0.6 },
    ];
    // The game has its streets flat at 0; a roof is where it is drawn.
    spots = plans.map(({ name, at, from }) => ({ name, ...at, y: from === undefined ? 0 : cityAt(at.x, at.z, from) }));
  });
  afterAll(() => rig.dispose());

  it("when each thing that hands can hold is put down, then it is drawn on what is drawn there, neither sunk in it nor over it", () => {
    const things = rig.engine["things"];
    const ids = Object.entries(HELD).filter(([, id]) => id !== HELD.none);
    const faults: string[] = [];
    for (const spot of spots) {
      for (let from = 0; from < ids.length; from += AT_ONCE) {
        things.clear();
        rig.run(0.05);
        const before = thingsAt(spot).length;
        const batch = ids.slice(from, from + AT_ONCE);
        const at = new THREE.Vector3(spot.x, spot.y, spot.z);
        for (const [, id] of batch) things.stand(0, id, at.clone().setY(spot.y + 1), at);
        rig.run(PUT_DOWN_S);
        const lying = thingsAt(spot);
        expect(lying.length - before, `control: all of ${batch.map(([name]) => name).join(", ")} are drawn by one that lifts, on the ${spot.name}`).toBe(batch.length);
        for (const thing of lying) {
          const fault = faultOf(thing, spot);
          if (fault !== null) faults.push(`${thing.mesh}: ${fault}`);
        }
      }
    }
    things.clear();
    expect(faults.length, [...new Set(faults)].join("; ")).toBe(0);
  });

  it("when a piece of each kind of litter and a golf ball lie there, then so are they", () => {
    const world = rig.engine["openWorld"];
    const { litter, golf } = { litter: world["crowd"]!.state.litter, golf: world["golf"] };
    must(golf !== null, "the golf balls");
    const kinds = Object.values(LITTER);
    const faults: string[] = [];
    for (const spot of spots) {
      for (const [k, kind] of kinds.entries()) {
        const base = litter.pieceBase + (LITTER_CAP - 1 - k) * PIECE_INTS;
        litter.ints[base + PIECE.kind] = kind;
        litter.ints[base + PIECE.x] = Math.round(spot.x * 100);
        litter.ints[base + PIECE.y] = Math.round(spot.y * 100);
        litter.ints[base + PIECE.z] = Math.round(spot.z * 100);
      }
      litter.version++;
      Object.assign(golf.x, { 0: spot.x });
      Object.assign(golf.y, { 0: spot.y });
      Object.assign(golf.z, { 0: spot.z });
      golf.state[0] = BALL.lies;
      golf["struck"][0] = world["seconds"];
      golf["restedAt"][0] = 0;
      // He stands by, as whoever sees them does: farther off they are not drawn.
      rig.standAt(spot.x + 2, spot.z, 0);
      rig.run(0.1);
      const lying = thingsAt(spot);
      expect(lying.length, `control: litter of ${kinds.length} kinds and a ball are drawn on the ${spot.name}`).toBeGreaterThanOrEqual(kinds.length + 1);
      for (const thing of lying) {
        const fault = faultOf(thing, spot);
        if (fault !== null) faults.push(`${thing.mesh} ${thing.mesh === "city-litter" ? (Object.keys(LITTER)[LITTER_CAP - 1 - thing.at] ?? "of the city's own") : ""}: ${fault}`);
      }
    }
    expect(faults.length, [...new Set(faults)].join("; ")).toBe(0);
  });

  it("when each kind of thing a car can knock over lies there, then so does it", () => {
    const race = rig.engine["race"];
    const { props } = race;
    const tumble = race["art"]!.props;
    must(tumble !== null, "the props");
    const faults: string[] = [];
    const seen = new Set<string>();
    for (const [index, { prefab, sx, sy, sz }] of props.entries()) {
      const { body, size } = PREFABS[prefab];
      const [w, h, d] = [size[0] * sx, size[1] * sy, size[2] * sz];
      if (body !== "knock" || seen.has(prefab) || Math.max(w, h, d) > LONGEST) continue;
      seen.add(prefab);
      const lies = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
      for (const spot of spots) {
        tumble.place(index, new THREE.Vector3(spot.x, spot.y + d / 2, spot.z - h / 2), lies);
        const matrix = new THREE.Matrix4();
        tumble["meshes"][tumble["cell"][index]!]![0]!.getMatrixAt(tumble["slot"][index]!, matrix);
        const box = new THREE.Box3(new THREE.Vector3(-size[0] / 2, 0, -size[2] / 2), new THREE.Vector3(size[0] / 2, size[1], size[2] / 2)).applyMatrix4(matrix);
        const fault = faultOf({ mesh: prefab, at: index, box }, spot);
        if (fault !== null) faults.push(`${prefab}: ${fault}`);
      }
    }
    expect(seen.size, `control: kinds looked at (${[...seen].join()})`).toBeGreaterThan(3);
    expect(faults.length, faults.join("; ")).toBe(0);
  });
});
