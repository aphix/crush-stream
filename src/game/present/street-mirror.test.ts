import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { CubeRenderTarget, type WebGPURenderer } from "three/webgpu";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { EYE_HEIGHT, STREET } from "../vehicle/street-node.ts";
import { drawNextFrame, type GpuStandIn, standInRenderer } from "./gpu-device.test-util.ts";
import { LookChains } from "./look-chains.ts";
import { StreetMirror } from "./street-mirror.ts";

stubBrowser();

/** Frames that draw a cube twice over, whatever share of them draws a face. */
const TWO_ROUNDS = 40;
/** A second of a parked car's frames. */
const PARKED = 60;

/** A sky as three's prefilter leaves one. */
function skyOf(renderer: WebGPURenderer): THREE.Texture {
  const target = new CubeRenderTarget(4);
  Object.assign(target.texture, { isPMREMTexture: true, mipmaps: [{ width: 4, height: 4 }] });
  renderer.initRenderTarget(target);
  return target.texture;
}

/** A course of one house under a sky and a sun, its mirror ready to draw. */
async function street(recording = true) {
  const { renderer, gpu } = await standInRenderer();
  const scene = new THREE.Scene().add(new THREE.DirectionalLight());
  scene.environment = skyOf(renderer);
  const course = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(8, 12, 8), new THREE.MeshStandardMaterial()));
  scene.add(course);
  // As the game's frame has it: three builds one shader without a pause.
  new LookChains(renderer);
  const mirror = new StreetMirror(undefined, recording);
  const at = new THREE.Vector3();
  /** One frame's mirror, its car `step` m further on: the faces it drew. */
  const frame = (step: number): number => {
    at.x += step;
    mirror.aim(course, at);
    const draws = vi.spyOn(renderer, "render");
    mirror.draw(renderer, scene);
    const faces = draws.mock.calls.length;
    draws.mockRestore();
    return faces;
  };
  frame(0);
  // The course's shaders are built between frames.
  await vi.waitFor(() => expect(mirror["built"]).toBe(true));
  return { renderer, gpu, scene, course, mirror, at, frame };
}

afterEach(() => {
  STREET.amount.value = 0;
});

describe("given a car driving on a course whose street its paint mirrors", () => {
  it("when the cube is drawn a face at a time, then nothing is mirrored before the sixth, and from then on the street is", async () => {
    const { frame } = await street();
    let faces = 0;
    const seen: { faces: number; amount: number }[] = [];
    for (let k = 0; k < TWO_ROUNDS; k++) {
      const drew = frame(0.5);
      expect(drew, "faces a frame").toBeLessThanOrEqual(1);
      faces += drew;
      seen.push({ faces, amount: STREET.amount.value });
    }
    expect(seen.filter((at) => at.faces < 6 && at.amount !== 0).length, "frames that mirror with faces missing").toBe(0);
    expect(seen.filter((at) => at.faces >= 6 && at.amount !== 1).length, "frames that mirror nothing with six faces drawn").toBe(0);
    expect(faces, "control: more than one round").toBeGreaterThanOrEqual(12);
    expect(STREET.eye.value.y, "the eye over the road").toBeCloseTo(EYE_HEIGHT);
  });

  it("when the faces are drawn from their recordings, rounds later, then each still looks its own way", async () => {
    const { gpu, mirror, frame } = await street();
    const views: string[] = [];
    while (views.length < 24) {
      gpu.forget();
      if (frame(0.5) === 1) views.push(gpu.drawn.join());
    }
    // One house, drawn once a face: what differs between two faces of a round is the view.
    expect([0, 6, 12, 18].map((from) => new Set(views.slice(from, from + 6)).size).join(), "different views in each round").toBe("6,6,6,6");
    const lens = new THREE.CubeCamera(mirror["camera"].near, mirror["camera"].far, STREET.targets[0] as unknown as THREE.WebGLCubeRenderTarget).children[0] as THREE.PerspectiveCamera;
    lens.coordinateSystem = THREE.WebGPUCoordinateSystem;
    lens.updateProjectionMatrix();
    expect(mirror["camera"].projectionMatrix.elements.join(), "the lens of three's cube camera").toBe(lens.projectionMatrix.elements.join());
  });

  it("when the browser loses its device over an indexed draw in a render bundle, then none is recorded, and the street is mirrored all the same, each side its own way", async () => {
    const indexedIn = async (recording: boolean): Promise<number> => {
      const { gpu, frame } = await street(recording);
      let indexed = 0;
      const encoder = gpu.createRenderBundleEncoder.bind(gpu);
      gpu.createRenderBundleEncoder = () => {
        const bundle = encoder();
        const draw = bundle.drawIndexed.bind(bundle);
        bundle.drawIndexed = () => {
          indexed++;
          draw();
        };
        return bundle;
      };
      const views = new Set<string>();
      for (let k = 0; k < TWO_ROUNDS; k++) {
        gpu.forget();
        if (frame(0.5) === 1 && gpu.drawn.length > 0) views.add(gpu.drawn.join());
      }
      expect(STREET.amount.value, "mirrored").toBe(1);
      expect(views.size, "views drawn").toBeGreaterThan(1);
      return indexed;
    };
    expect(await indexedIn(true), "control: recorded elsewhere").toBeGreaterThan(0);
    expect(await indexedIn(false)).toBe(0);
  });

  it("when a street lamp breaks and its dark head joins the course, then the street goes on being mirrored", async () => {
    const { course, frame } = await street();
    for (let k = 0; k < TWO_ROUNDS; k++) frame(0.5);
    course.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshStandardMaterial()));
    frame(0.5);
    expect(STREET.amount.value).toBe(1);
  });

  it("when the setting goes off and on again and again, then three keeps the records of one stage, not of each", async () => {
    const { renderer, scene, mirror, at, frame } = await street();
    const records = (): number => Reflect.get(Reflect.get(renderer, "_objects"), "_renderObjects").size;
    for (let k = 0; k < TWO_ROUNDS; k++) frame(0.5);
    const one = records();
    expect(one, "control: the stage has records").toBeGreaterThan(0);
    for (let times = 0; times < 4; times++) {
      mirror.aim(null, at);
      mirror.draw(renderer, scene);
      frame(0);
      await vi.waitFor(() => expect(mirror["built"]).toBe(true));
      for (let k = 0; k < TWO_ROUNDS; k++) frame(0.5);
    }
    expect(records()).toBe(one);
  });

  it("when the setting goes off while the course's shaders are being built, then the mirror stays off and nothing of the course is kept", async () => {
    const { renderer, scene, mirror, at, frame } = await street();
    const off = (): void => {
      mirror.aim(null, at);
      mirror.draw(renderer, scene);
    };
    off();
    frame(0);
    expect(mirror["built"], "control: its build is under way").toBe(false);
    off();
    await mirror.settled();
    for (let k = 0; k < TWO_ROUNDS; k++) off();
    expect(STREET.amount.value).toBe(0);
    expect(mirror["built"]).toBe(false);
    expect(Reflect.get(Reflect.get(renderer, "_objects"), "_renderObjects").size, "draw records").toBe(0);
  });

  it("when the tier drops to one that mirrors no street and comes back, then nothing is drawn or mirrored meanwhile, and the street is again within a round, from the copies it had", async () => {
    const { renderer, scene, course, mirror, at, frame } = await street();
    for (let k = 0; k < TWO_ROUNDS; k++) frame(0.5);
    expect(STREET.amount.value, "control: mirrored").toBe(1);
    const recorded = mirror["bundle"];
    const draws = vi.spyOn(renderer, "render");
    for (let k = 0; k < PARKED; k++) {
      at.x += 0.5;
      mirror.aim(course, at, false);
      mirror.draw(renderer, scene);
    }
    expect(draws.mock.calls.length, "faces drawn meanwhile").toBe(0);
    draws.mockRestore();
    expect(STREET.amount.value, "mirrored meanwhile").toBe(0);
    for (let k = 0; k < TWO_ROUNDS / 2; k++) frame(0.5);
    expect(STREET.amount.value, "mirrored again").toBe(1);
    expect(STREET.eye.value.x, "from where the car is now").toBeGreaterThan(at.x - TWO_ROUNDS / 4);
    expect(mirror["bundle"], "the same copies").toBe(recorded);
  });

  it("when another course comes while the tier mirrors no street, then nothing of either is kept, and the new one is built once the tier is back", async () => {
    const { renderer, scene, mirror, at } = await street();
    const other = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), new THREE.MeshStandardMaterial()));
    scene.add(other);
    const next = (shown: boolean): void => {
      mirror.aim(other, at, shown);
      mirror.draw(renderer, scene);
    };
    for (let k = 0; k < TWO_ROUNDS; k++) next(false);
    await mirror.settled();
    expect(mirror["built"], "built meanwhile").toBe(false);
    expect(Reflect.get(Reflect.get(renderer, "_objects"), "_renderObjects").size, "draw records").toBe(0);
    next(true);
    await vi.waitFor(() => expect(mirror["built"]).toBe(true));
  });

  it("when no car is watched for a moment, as between two clips of a reel, then the street stays as it was, without a new build", async () => {
    const { renderer, scene, course, mirror, frame } = await street();
    for (let k = 0; k < TWO_ROUNDS; k++) frame(0.5);
    const recorded = mirror["bundle"];
    mirror.aim(course, null);
    mirror.draw(renderer, scene);
    expect(STREET.amount.value).toBe(1);
    expect(mirror["bundle"]).toBe(recorded);
  });

  it("when a course leaves in the middle of its build and its geometry goes once the mirror has settled, then the GPU holds none of it", async () => {
    const { renderer, scene, mirror, at, frame } = await street();
    const before = renderer.info.memory.geometries;
    const big = new THREE.Group();
    for (let k = 0; k < 40; k++) big.add(new THREE.Mesh(new THREE.BoxGeometry(8, 8 + k, 8), new THREE.MeshStandardMaterial()));
    scene.add(big);
    mirror.aim(big, at);
    mirror.draw(renderer, scene);
    for (let k = 0; k < 1000 && renderer.info.memory.geometries === before; k++) await Promise.resolve();
    expect(renderer.info.memory.geometries, "control: the build has begun").toBeGreaterThan(before);
    expect(mirror["built"], "control: and is under way").toBe(false);
    frame(0);
    await mirror.settled();
    for (const mesh of big.children as THREE.Mesh[]) mesh.geometry.dispose();
    for (let k = 0; k < TWO_ROUNDS; k++) frame(0.5);
    expect(renderer.info.memory.geometries).toBe(before);
  });

  it("when another course comes, then the sky alone is mirrored at once, and with the setting off too", async () => {
    const { renderer, scene, mirror, at, frame } = await street();
    const drive = (): number => {
      for (let k = 0; k < TWO_ROUNDS; k++) frame(0.5);
      return STREET.amount.value;
    };
    expect(drive(), "control: the first course is mirrored").toBe(1);
    const other = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(8, 8, 8), new THREE.MeshStandardMaterial()));
    scene.add(other);
    mirror.aim(other, at);
    mirror.draw(renderer, scene);
    expect(STREET.amount.value, "the first course's street on the second").toBe(0);
    frame(0);
    await vi.waitFor(() => expect(mirror["built"]).toBe(true));
    expect(drive(), "control: mirrored again").toBe(1);
    mirror.aim(null, at);
    mirror.draw(renderer, scene);
    expect(STREET.amount.value, "off").toBe(0);
  });

  it("when the car stands still, then a second's frames draw no more than one round of six faces", async () => {
    const { frame } = await street();
    let driving = 0;
    for (let k = 0; k < PARKED; k++) driving += frame(0.5);
    let parked = 0;
    for (let k = 0; k < PARKED; k++) parked += frame(0);
    expect(parked).toBeLessThanOrEqual(6);
    expect(driving, "control: faces drawn in a second of driving").toBeGreaterThan(6);
  });
});

/** `cube` on the GPU, holding `texels` in place of a picture. */
function hold(gpu: GpuStandIn, renderer: WebGPURenderer, cube: CubeRenderTarget, texels: string): void {
  renderer.initRenderTarget(cube);
  const { backend } = renderer;
  Object(Reflect.apply(Reflect.get(backend, "get"), backend, [cube.texture])).texture.texels = texels;
  gpu.forget();
}

describe("given paint that mirrors the street's two cubes in turn", () => {
  it("when the other cube is shown, then that very frame reads it", async () => {
    const { renderer, gpu } = await standInRenderer();
    const [first, second] = STREET.targets;
    hold(gpu, renderer, first, "first");
    hold(gpu, renderer, second, "second");
    STREET.setSky(skyOf(renderer));
    const { library } = renderer;
    const stock = library.fromMaterial.bind(library);
    library.fromMaterial = (source: THREE.Material) => Object.assign(stock(source)!, { envNode: STREET.onCars });
    const paint = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial());
    paint.frustumCulled = false;
    const scene = new THREE.Scene().add(paint);
    const camera = new THREE.PerspectiveCamera();
    const read = (cube: CubeRenderTarget): string => {
      STREET.show(cube, new THREE.Vector3());
      // The car drives on.
      paint.position.x += 1;
      gpu.forget();
      drawNextFrame(renderer, scene, camera);
      return ["first", "second"].filter((texels) => gpu.drawn[0]!.split("|").includes(texels)).join();
    };
    expect([first, second, first, second].map(read).join(" ")).toBe("first second first second");
  });
});
