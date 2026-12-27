import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { DEPTH_STEPS, NO_CAR_PICK, SPRAY_FINE_STEPS, SPRAY_PART_RANGE } from "../match/look-data.ts";
import { CAR_SPRAY, sprayFace, sprayPlace, SPRAY_FACE } from "../vehicle/spray-box.ts";
import { ensureRestFrame, REST_POSITION } from "../vehicle/car-detail-map.ts";
import { compileHooks } from "../vehicle/car-detail-map.test-util.ts";
import { applyCarFinish, finishOn } from "../vehicle/car-finish.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { PRIMER_ATTRIBUTE } from "../vehicle/constants.ts";
import { PART_KIND } from "../vehicle/part-geometry.ts";
import { paint } from "../vehicle/test-support.ts";
import { sprayCovers, wearCarLook } from "./car-look.ts";
import { SprayBitmap } from "./spray.ts";
import { BARE_SPRAY_DEPTH, CAR_SPRAY_DEPTH_BAND, carSprayDepthTexture, type RestTriangles } from "./spray-depth.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";

const INK = 4;
/** Samples of a triangle (weights of its corners) inside it on a grid of sixths: a corner or an edge is shared with the next surface. */
const SAMPLES = [1, 2, 3, 4].flatMap((i) => [1, 2, 3, 4].filter((j) => i + j < 6).map((j) => [i / 6, j / 6, (6 - i - j) / 6]));
/** A painted fragment's `primer` lies within this of 0: past it the bare steel, the well, the black trim or the cabin's take over the spray. */
const PAINTED = 0.3;
/** A ray cast from this far (m) out meets its fragment first when it lands within this of it (m). */
const RAY_START = 3;
const SURFACE_HIT = 0.005;
/** A frame fragment stands this far (m) clear of the door's outline in its face's plane: past the two texels round an outline that read bare (`OUTLINE_KEEP`), 6.7 mm each up a flank. */
const OUTLINE_CLEAR = 0.0175;
/** The skin asked beside the door's outline: within this (m) of the door's box. */
const BESIDE_DOOR = 0.05;
/** `sprayCovers`' left door. */
const LEFT_DOOR = 2;
const AXES = [new THREE.Vector3(-1, 0, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)];
const _uv = new Float64Array(2);

/** A painted point of a part at rest (its rest frame, `sprayPos`), with its normal. */
type Fragment = { p: THREE.Vector3; n: THREE.Vector3 };

/** `mesh`'s painted fragments (primer, where it has one, near 0 at every corner), sampled across each of its triangles in the rest frame. */
function paintedFragments(mesh: THREE.Mesh): Fragment[] {
  const geometry = mesh.geometry;
  const rest = geometry.getAttribute(REST_POSITION);
  const normal = geometry.getAttribute("sprayNrm");
  const primer = geometry.hasAttribute(PRIMER_ATTRIBUTE) ? geometry.getAttribute(PRIMER_ATTRIBUTE) : null;
  const index = geometry.index!;
  const out: Fragment[] = [];
  const at = (attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, corners: readonly number[], weights: readonly number[]): THREE.Vector3 =>
    corners.reduce((sum, v, k) => sum.addScaledVector(new THREE.Vector3().fromBufferAttribute(attribute, v), weights[k]!), new THREE.Vector3());
  for (let t = 0; t < index.count; t += 3) {
    const corners = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
    if (primer && corners.some((v) => Math.abs(primer.getX(v)) > PAINTED)) continue;
    for (const weights of SAMPLES) out.push({ p: at(rest, corners, weights), n: at(normal, corners, weights).normalize() });
  }
  return out;
}

/** Triangles in the car frame as a mesh, both sides: what a ray from outside the car meets. */
function restMesh({ positions, index }: RestTriangles): THREE.Mesh {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
  if (index) geometry.setIndex(Array.from(index));
  geometry.computeBoundingBox();
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
}

/** `face`'s axis length in the layout's box (m): x on the sides, y on the top, z on the ends. */
function axisSpan(face: number): number {
  const axis = face === SPRAY_FACE.left || face === SPRAY_FACE.right ? 0 : face === SPRAY_FACE.top ? 1 : 2;
  return CAR_SPRAY.max[axis]! - CAR_SPRAY.min[axis]!;
}

/** The first hit of a ray from `RAY_START` m out along `direction` through `p`, among `meshes`. */
function firstHit(ray: THREE.Raycaster, meshes: readonly THREE.Mesh[], p: THREE.Vector3, direction: THREE.Vector3): THREE.Intersection | undefined {
  ray.set(p.clone().addScaledVector(direction, RAY_START), direction.clone().negate());
  return ray.intersectObjects([...meshes], false)[0];
}

/** What the rows read off a police car sprayed all over: its paint's spray uniforms, its body, and its covers at rest (the left door's own). */
function sprayedPolice() {
  const car = new DeformableCar(paint(), new THREE.Scene(), null, "police");
  const bitmap = new SprayBitmap(CAR_SPRAY);
  bitmap.load({ texels: new Uint8Array(CAR_SPRAY.w * CAR_SPRAY.h).fill(INK), palette: bitmap.palette });
  wearCarLook(car, NO_CAR_PICK, bitmap);
  const m = car.lookMeshes();
  const uniforms = compileHooks(m.bodyPaint).uniforms;
  const covers = sprayCovers(car).map((cover) => cover.triangles.map(restMesh));
  const body = restMesh({ positions: m.body.geometry.getAttribute(REST_POSITION).array, index: m.body.geometry.index!.array });
  const leftDoor = covers[LEFT_DOOR]!;
  const doorBox = new THREE.Box3();
  for (const mesh of leftDoor) doorBox.union(mesh.geometry.boundingBox!);
  return { car, m, uniforms, leftDoor, all: [body, ...covers.flat()], doorBox, fragments: paintedFragments(m.body) };
}

/** Whether fragment `f` shows its texel's paint, the shader's `sprayTexel` with `uniforms` (the depth map, its band and the torn flags, where it has them). */
function drawsPaint(f: Fragment, uniforms: Record<string, THREE.IUniform>): boolean {
  const face = sprayFace(CAR_SPRAY, f.p, f.n, _uv);
  if (face < 0) return false;
  const map = uniforms.sprayDepth?.value as THREE.DataTexture | undefined;
  if (!map) return true;
  const { data, width } = map.image as { data: Uint8Array; width: number };
  const [fx, fy, fw, fh] = CAR_SPRAY.faces[face]!.map((v) => (v * width) / CAR_SPRAY.w) as [number, number, number, number];
  const texel = (fy + Math.min(fh - 1, Math.floor(_uv[1]! * fh))) * width + fx + Math.min(fw - 1, Math.floor(_uv[0]! * fw));
  const code = data[2 * texel]!;
  const byte = data[2 * texel + 1]!;
  const cover = byte % SPRAY_PART_RANGE;
  const fine = (Math.floor(byte / SPRAY_PART_RANGE) / SPRAY_FINE_STEPS - 0.5) / DEPTH_STEPS;
  const under = ((code - 1) / DEPTH_STEPS + fine - sprayPlace(CAR_SPRAY, face, f.p, _uv)) * axisSpan(face);
  const torn = uniforms.sprayTorn?.value as THREE.Vector4 | undefined;
  return code === 0 || under <= (uniforms.sprayBand!.value as number) || (torn !== undefined && torn.getComponent(cover - 1) < 0.5);
}

describe("given a police car sprayed all over", () => {
  const police = sprayedPolice();
  const ray = new THREE.Raycaster();
  /** The torn flags its body's draw hands the paint now. */
  const tornNow = (): number[] | undefined => {
    Reflect.apply(police.m.body.onBeforeRender, police.m.body, []);
    return (police.uniforms.sprayTorn?.value as THREE.Vector4 | undefined)?.toArray();
  };

  it("when it is whole, then no fragment of its paint loses its livery, so it draws as it did", () => {
    const torn = tornNow();
    const refused = police.fragments.filter((f) => !drawsPaint(f, police.uniforms) && drawsPaint(f, {}));
    expect(refused.length, `fragments without their livery: ${refused.length}: ${refused.slice(0, 6).map((f) => f.p.toArray().map((v) => v.toFixed(3))).join("; ")}`).toBe(0);
    expect(firstMismatch(torn, [0, 0, 0, 0]), "torn flags of a whole car").toBeUndefined();
  });

  it("when its boot lid is torn off and its hood draws before its body, as seen from ahead, then the paint they share has the lid's flag already (it had last frame's: livery in the boot for a frame)", () => {
    const { car, m } = sprayedPolice();
    const torn = (compileHooks(m.bodyPaint).uniforms.sprayTorn!.value as THREE.Vector4).set(0, 0, 0, 0);
    car["detachPart"](car["parts"].find((p) => p.name === "trunk")!, 0);
    Reflect.apply(m.hood.onBeforeRender, m.hood, []);
    expect(firstMismatch(torn.toArray(), [0, 1, 0, 0]), "torn flags the hood's draw hands over").toBeUndefined();
  });

  it("when its left door is torn off, then the frame it, its glass and its card covered (jambs, sill, the skin under the door) reads no livery, where the box projection alone smeared it over them", () => {
    police.car["detachPart"](police.car["parts"].find((p) => p.name === "doorL")!, 0);
    const torn = tornNow();
    const frame = police.fragments.filter((f) => underLeftDoor(f));
    const drawn = frame.filter((f) => drawsPaint(f, police.uniforms));
    expect(frame.some((f) => f.n.y > 0.7), "the sill's top, under the glass and the card, is asked").toBeTruthy();
    expect(frame.filter((f) => drawsPaint(f, {})).length, `control: the box projection alone draws livery on the frame's ${frame.length} fragments`).toBeGreaterThan(30);
    expect(drawn.length, `frame fragments drawing livery of ${frame.length}: ${drawn.map((f) => f.p.toArray().map((v) => v.toFixed(3))).join("; ")}`).toBe(0);
    expect(firstMismatch(torn, [0, 0, 1, 0]), "torn flags with the left door off").toBeUndefined();
  });

  it("when its left door is torn off, then the skin round the opening that a ray down its face's axis meets first keeps its livery", () => {
    tornNow();
    const near = police.doorBox.clone().expandByScalar(BESIDE_DOOR);
    const outer = police.fragments.filter((f) => near.containsPoint(f.p) && seenDownAxis(f));
    const refused = outer.filter((f) => !drawsPaint(f, police.uniforms));
    expect(outer.length, `skin fragments asked: ${outer.length}`).toBeGreaterThan(100);
    expect(refused.length, `skin round the opening without its livery: ${refused.length} of ${outer.length}: ${refused.slice(0, 6).map((f) => f.p.toArray().map((v) => v.toFixed(3))).join("; ")}`).toBe(0);
  });

  /** Whether the left door (skin, glass or card) at rest covers `f` along its face's axis, more than the band out, at it and `OUTLINE_CLEAR` round it. */
  function underLeftDoor(f: Fragment): boolean {
    const face = sprayFace(CAR_SPRAY, f.p, f.n, _uv);
    if (face < 0 || f.p.x > 0 || !police.doorBox.containsPoint(new THREE.Vector3(police.doorBox.min.x, f.p.y, f.p.z))) return false;
    const axis = AXES[face]!;
    const spots = [f.p, ...AXES.filter((a) => Math.abs(a.dot(axis)) < 0.5).map((a) => f.p.clone().addScaledVector(a, OUTLINE_CLEAR))];
    return spots.every((p) => {
      const hit = firstHit(ray, police.all, p, axis);
      return hit !== undefined && police.leftDoor.includes(hit.object as THREE.Mesh) && RAY_START - hit.distance > CAR_SPRAY_DEPTH_BAND;
    });
  }

  /** Whether a ray down `f`'s face's axis meets it first on the whole car. */
  function seenDownAxis(f: Fragment): boolean {
    const face = sprayFace(CAR_SPRAY, f.p, f.n, _uv);
    if (face < 0) return false;
    const hit = firstHit(ray, police.all, f.p, AXES[face]!);
    return hit !== undefined && Math.abs(RAY_START - hit.distance) < SURFACE_HIT;
  }
});

describe("given a car painted a colour, as traffic stands one", () => {
  it("when it wears no spray, then no depth map is made for it; when it is dented and then sprayed, then it has its style's own, read from its doors and lids at rest", () => {
    const depthOf = (car: DeformableCar): THREE.DataTexture => compileHooks(car.lookMeshes().bodyPaint).uniforms.sprayDepth!.value as THREE.DataTexture;
    // A style of its own: the maps are kept per style object, and the other rows of this file make some.
    const car = new DeformableCar(paint(), new THREE.Scene(), null, "wagon");
    const whole = car.lookMeshes().hood.geometry.getAttribute("position").array.slice();
    wearCarLook(car, { ...NO_CAR_PICK, body: 0x2244cc }, null);
    expect(depthOf(car), "painted: nothing made").toBe(BARE_SPRAY_DEPTH);
    const hood = car.lookMeshes().hood.geometry.getAttribute("position");
    for (let v = 0; v < hood.count; v++) hood.setY(v, hood.getY(v) - 0.3);
    wearCarLook(car, NO_CAR_PICK, new SprayBitmap(CAR_SPRAY));
    const dented = depthOf(car);
    expect(dented, "sprayed: its style's map").not.toBe(BARE_SPRAY_DEPTH);
    hood.array.set(whole);
    expect(firstMismatch(dented.image.data as Uint8Array, carSprayDepthTexture(sprayCovers(car)).image.data as Uint8Array), "first byte that is not the undented car's").toBeUndefined();
  });

  it("when it is one colour all over, then its hood, boot and doors draw in the body's one paint; when its hood is picked in another, then the hood alone has a paint of its own, and gives it up when it matches again", () => {
    const car = new DeformableCar(paint(), new THREE.Scene(), null, "hatchback");
    const ownPaints = (): string => {
      const m = car.lookMeshes();
      return Object.entries({ hood: m.hood, trunk: m.trunk, doorL: m.doors[0]!, doorR: m.doors[1]! }).filter(([, mesh]) => mesh.material !== m.bodyPaint).map(([name]) => name).join();
    };
    const hoodColour = (): number => (car.lookMeshes().hood.material as THREE.MeshPhysicalMaterial).color.getHex();
    wearCarLook(car, { ...NO_CAR_PICK, body: 0x2244cc }, null);
    expect(ownPaints(), "panels in a paint of their own, one colour all over").toBe("");
    expect(hoodColour(), "the hood's colour with the body's").toBe(0x2244cc);
    wearCarLook(car, { ...NO_CAR_PICK, body: 0x2244cc, hood: 0xcc2222 }, null);
    expect(ownPaints(), "panels in a paint of their own, the hood picked red").toBe("hood");
    expect(hoodColour(), "the red hood").toBe(0xcc2222);
    wearCarLook(car, { ...NO_CAR_PICK, body: 0x2244cc, hood: 0x2244cc }, null);
    expect(ownPaints(), "panels in a paint of their own, the hood back in the body's colour").toBe("");
  });

  it("when its hood is torn off and then picked in another colour, then the loose hood's own paint draws the finish the body draws", () => {
    const scene = new THREE.Scene();
    const car = new DeformableCar(paint(), scene, null, "hatchback");
    wearCarLook(car, { ...NO_CAR_PICK, body: 0x2244cc }, null);
    applyCarFinish(car.group, true);
    const { hood, bodyPaint } = car.lookMeshes();
    expect(finishOn(bodyPaint), "control: the body draws the finish").toBe(true);
    car["detachPart"](car["parts"].find((p) => p.name === "hood")!, 0);
    wearCarLook(car, { ...NO_CAR_PICK, body: 0x2244cc, hood: 0xcc2222 }, null);
    expect(hood.material, "control: the hood has a paint of its own").not.toBe(bodyPaint);
    expect(finishOn(hood.material as THREE.Material), "the loose hood draws the finish").toBe(true);
  });

  it("when it is freed, then the paints its panels had put by are freed with it", () => {
    const car = new DeformableCar(paint(), new THREE.Scene(), null, "hatchback");
    wearCarLook(car, { ...NO_CAR_PICK, hood: 0xcc2222 }, null);
    let freed = 0;
    (car.lookMeshes().hood.material as THREE.Material).addEventListener("dispose", () => freed++);
    wearCarLook(car, NO_CAR_PICK, null);
    expect(freed, "freed while the car lives").toBe(0);
    car.dispose();
    expect(freed, "times the hood's own paint was freed").toBeGreaterThan(0);
  });

  it("when the first car of its style to be sprayed has a dented door, then the door's card stays where the dent put it", () => {
    const car = new DeformableCar(paint(), new THREE.Scene(), null, "coupe");
    const card = car.partSeats[PART_KIND.liningL]!;
    card.matrix.setPosition(0.05, 0, 0);
    sprayCovers(car);
    expect(card.matrix.elements[12], "the card, pushed in by the dent (m)").toBe(0.05);
  });
});

describe("given the spray depth map each car style's covers make", () => {
  /** FNV-1a over the bytes of a depth map. */
  const fnv = (bytes: ArrayLike<number>): number => {
    let h = 2166136261;
    for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i]!, 16777619) >>> 0;
    return h;
  };
  // Made by the code before its rasterise and outline passes were hoisted, early-skipped and made separable: the maps are bit for bit what they were.
  // The coupe's alone is of a later body (REPLAY 286: its sail, lid and sills changed shape); the other six hold the claim.
  const DIGESTS = { sedan: 1230918604, hatchback: 69049883, wagon: 2131159430, coupe: 1251733001, pickup: 1490530516, police: 1230918604, monster: 1810257249 } as const;

  it("when each style's map is made, then its bytes are the ones the unhoisted code made", () => {
    for (const [style, digest] of Object.entries(DIGESTS)) {
      const car = new DeformableCar(paint(), new THREE.Scene(), null, style as keyof typeof DIGESTS);
      const meshes = car.lookMeshes();
      for (const mesh of [meshes.body, meshes.hood, meshes.trunk, ...meshes.doors]) ensureRestFrame(mesh, car.group);
      expect(fnv(carSprayDepthTexture(sprayCovers(car)).image.data as Uint8Array), `${style}'s depth map`).toBe(digest);
    }
  });
});
