import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { DeformableCar } from "../vehicle/car.ts";
import { armedCar } from "../world/solid-parity.test-util.ts";
import { paint } from "../vehicle/test-support.ts";
import { makeCar } from "../vehicle/ground-probe.test-util.ts";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { SNOW_RELIEF } from "../vehicle/snow-relief.ts";
import { FOOTPRINT, KIND, SNOW_MAP_UNIFORMS, TREAD } from "./snow-tracks.ts";
import { applyMarkMap, SkidMarks, type MarkRenderer } from "./engine-marks.ts";
import { lensAt } from "./snow-lens.test-util.ts";
import { OFF_MENU, TRACKS } from "../world/tracks/index.ts";
import { Track } from "../world/track.ts";
import { FLAT_GROUND } from "../world/ground.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";

/** Wall seconds a frame adds to the fade's clock: far under the 0.6 s fade period over a test's few frames. */
const WALL_DT = 0.001;
const FADE_DUE_DT = 1;
const MAP_SIZE = 64;
/** The camera's ground position the map's window follows, in the rows that do not move it. */
const FOCUS = [0, 0] as const;
/** A tyre's mark width (m), `TYRE_W` in engine-marks.ts. */
const TYRE_W = 0.24;
/** A wheel pass over no cars: it tells the map only whether a sim step ran. */
const NO_CARS: readonly DeformableCar[] = [];
/** The map sizes the FX tiers use (`MARK_RES` in engine-cine.ts). */
const TIER_MAP_SIZES = [1024, 2048] as const;

/** A renderer that counts the `render()` calls into the mark map and the stamp quads each one draws. */
function countingRenderer(marks: SkidMarks) {
  const stamp = marks.scene.children[0];
  if (!(stamp instanceof THREE.Mesh)) throw new Error("the mark scene's first child is the stamp mesh");
  const drawn = { renders: 0, quads: 0 };
  const renderer: MarkRenderer = {
    autoClear: true,
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    getClearColor: (target) => target,
    getClearAlpha: () => 1,
    setClearColor: () => {},
    clear: () => {},
    render: () => {
      drawn.renders++;
      if (stamp.visible) drawn.quads += stamp.geometry.drawRange.count / 6;
    },
  };
  return { renderer, drawn };
}

/** A map with its first (wipe) flush done, so what follows is steady-state frames. */
function settledMarks() {
  const marks = new SkidMarks(4);
  marks.setResolution(MAP_SIZE);
  const { renderer, drawn } = countingRenderer(marks);
  marks.flush(renderer, WALL_DT, ...FOCUS);
  return { marks, renderer, drawn };
}

function layStamp(marks: SkidMarks): void {
  marks["queue"](0, 0, 0, 1, 0, 0.24, 0, 1);
}

describe("given a car thrown sideways over the road", () => {
  /** The most any wheel of it slips, as its marks, smoke and squeal read it, over a street with this much `ice`. */
  function slipOn(ice: number): number {
    FLAT_GROUND.setFrost(ice, 0);
    const car = new DeformableCar(paint(), new THREE.Scene());
    car.spawnFacing(0, 0, 0, 0);
    car.velocity.set(12, 0, 0);
    car.group.updateMatrixWorld(true);
    car.refreshBasis();
    car.restoreContact();
    const { marks } = settledMarks();
    const cars = [car];
    marks.update(cars, 1 / FRAME_HZ);
    car.group.position.x += 0.2;
    marks.update(cars, 1 / FRAME_HZ);
    FLAT_GROUND.setFrost(0, 0);
    return Math.max(...marks.wheels.slip);
  }

  // mutation: sed -i 's/ ? spin : 0) \* slick;/ ? spin : 0);/' src/game/present/engine-marks.ts
  it("when the street is iced over, then it leaves a quarter of the mark, smoke and squeal it does in the dry", () => {
    expect(slipOn(0), "in the dry").toBe(1);
    expect(slipOn(1), "on ice").toBeCloseTo(0.25, 6);
  });
});

describe("given the mark map with a wheel laying one stamp every frame", () => {
  it("when 60 frames queue and flush, then the map is drawn once per two frames and every stamp is in a draw", () => {
    const { marks, renderer, drawn } = settledMarks();
    for (let frame = 0; frame < 60; frame++) {
      layStamp(marks);
      marks.flush(renderer, WALL_DT, ...FOCUS);
    }
    expect(drawn.renders, "render() calls into the mark map").toBe(30);
    expect(drawn.quads, "stamp quads drawn: none dropped, none drawn twice").toBe(60);
  });

  it("when the map is drawn again after a draw took its stamps, then each stamp buffer's next upload reuses the same range object, as long as the stamps drawn", () => {
    const { marks, renderer } = settledMarks();
    const stamp = marks.scene.children[0] as THREE.Mesh;
    const buffers = [stamp.geometry.getAttribute("position"), stamp.geometry.getAttribute("aInk")] as THREE.BufferAttribute[];
    const drawTwoFrames = (): void => {
      for (let frame = 0; frame < 2; frame++) {
        layStamp(marks);
        marks.flush(renderer, WALL_DT, ...FOCUS);
      }
    };
    drawTwoFrames();
    const ranges = buffers.map((buffer) => buffer.updateRanges[0]);
    for (const buffer of buffers) buffer.clearUpdateRanges();
    drawTwoFrames();
    for (const [b, buffer] of buffers.entries()) {
      expect(buffer.updateRanges.length, `buffer ${b}: ranges waiting`).toBe(1);
      expect(buffer.updateRanges[0] === ranges[b], `buffer ${b}: the range sent before`).toBe(true);
      expect(buffer.updateRanges[0]!.count, `buffer ${b}: two quads' floats`).toBe(2 * 4 * buffer.itemSize);
    }
  });

  it("when the first stamp is queued, then it is drawn by the next frame's flush", () => {
    const { marks, renderer, drawn } = settledMarks();
    layStamp(marks);
    marks.flush(renderer, WALL_DT, ...FOCUS);
    expect(drawn.renders, "the first frame's stamp waits for the second").toBe(0);
    marks.flush(renderer, WALL_DT, ...FOCUS);
    expect(drawn.quads, "the second flush draws it").toBe(1);
  });
});

describe("given wheels sliding on a screen faster than the sim, a stamp laid on every frame", () => {
  it("when a sim step runs on every third of 60 frames, then the map is drawn once a step, 20 times, and no stamp is lost", () => {
    const { marks, renderer, drawn } = settledMarks();
    for (let frame = 0; frame < 60; frame++) {
      marks.update(NO_CARS, WALL_DT, false, frame % 3 === 0);
      layStamp(marks);
      marks.flush(renderer, WALL_DT, ...FOCUS);
    }
    expect(drawn.renders, "render() calls into the mark map").toBe(20);
    for (let frame = 0; frame < 2; frame++) marks.flush(renderer, WALL_DT, ...FOCUS);
    expect(drawn.quads, "stamp quads drawn once the last frames' are in").toBe(60);
  });

  it("when every wheel of a pile-up slides and no step runs for 10 frames, then the map is drawn before its buffers overflow and no stamp is lost", () => {
    const { marks, renderer, drawn } = settledMarks();
    const slots = marks.wheels.slip.length;
    for (let frame = 0; frame < 10; frame++) {
      marks.update(NO_CARS, WALL_DT, false, false);
      for (let slot = 0; slot < slots; slot++) marks["queue"](slot, frame, slot, frame + 1, slot, TYRE_W, 0, 1);
      marks.flush(renderer, WALL_DT, ...FOCUS);
    }
    for (let frame = 0; frame < 2; frame++) marks.flush(renderer, WALL_DT, ...FOCUS);
    expect(drawn.quads, "stamp quads drawn once the last frames' are in").toBe(10 * slots);
  });
});

/** The speed (m/s) the car rolls at. */
const ROLL = 20;

/** The speeds (m/s) a wheel read of a car rolling from (`at`, `at`), 0.5 rad off the axes, over frames of `frames` sim s: one for each frame that read it. */
function rolledSpeeds(at: number, frames: readonly number[]): number[] {
  const car = new DeformableCar(paint(), new THREE.Scene());
  car.spawnFacing(at, at, 0.5, 0);
  const marks = new SkidMarks(1);
  const cars = [car];
  const { vx, vz } = marks.wheels;
  marks.update(cars, 1);
  const speeds: number[] = [];
  for (const dt of frames) {
    car.group.position.addScaledVector(car.fwdFlat, ROLL * dt);
    vx.fill(NaN);
    marks.update(cars, dt);
    if (!Number.isNaN(vx[0]!)) speeds.push(Math.sqrt(vx[0]! ** 2 + vz[0]! ** 2));
  }
  return speeds;
}

describe("given a car rolling at 20 m/s in the slow motion and hit-stop of a crash, on a fast screen", () => {
  it("when frames too short to read its wheels are drawn between longer ones, then the time they took is not lost: the wheels read the speed it rolls at", () => {
    const speeds = rolledSpeeds(0, [8e-6, 3.3e-5, 4e-6, 4e-6, 4e-6, 6e-5]);
    expect(speeds, "frames that read its wheels").toHaveLength(3);
    for (const speed of speeds) expect(speed, "the speed a wheel read (m/s)").toBeCloseTo(ROLL, 1);
  });

  it("when it is 900 m out on a course, then its wheels still read the speed it rolls at, not the rounding of their places", () => {
    const speeds = rolledSpeeds(900, Array.from({ length: 50 }, () => 1.2e-5));
    expect(speeds, "frames that read its wheels").toHaveLength(50);
    expect(Math.min(...speeds), "the slowest a wheel read (m/s)").toBeCloseTo(ROLL, 1);
    expect(Math.max(...speeds), "the fastest a wheel read (m/s)").toBeCloseTo(ROLL, 1);
  });
});

/** A settled map holding ink (one stamp drawn into it, so a due fade has marks to take off), its counts back at zero. */
function inkedMarks() {
  const settled = settledMarks();
  layStamp(settled.marks);
  settled.marks.flush(settled.renderer, WALL_DT, ...FOCUS);
  settled.marks.flush(settled.renderer, WALL_DT, ...FOCUS);
  Object.assign(settled.drawn, { renders: 0, quads: 0 });
  return settled;
}

describe("given a stamp waiting for the next frame's draw", () => {
  it("when the fade comes due that frame, then the stamp goes in with the fade, not a frame later", () => {
    const { marks, renderer, drawn } = inkedMarks();
    layStamp(marks);
    marks.flush(renderer, FADE_DUE_DT, ...FOCUS);
    expect(drawn.renders, "renders").toBe(1);
    expect(drawn.quads, "quads").toBe(1);
  });

  it("when the map is cleared, then the waiting stamp is dropped with the old marks", () => {
    const { marks, renderer, drawn } = settledMarks();
    layStamp(marks);
    marks.flush(renderer, WALL_DT, ...FOCUS);
    marks.clear();
    marks.flush(renderer, WALL_DT, ...FOCUS);
    marks.flush(renderer, WALL_DT, ...FOCUS);
    expect(drawn.renders, "renders").toBe(0);
    expect(drawn.quads, "quads").toBe(0);
  });
});

/** Flush `n` frames, each with a fade due and no stamp. */
function fadeFrames(marks: SkidMarks, renderer: MarkRenderer, n: number): void {
  for (let i = 0; i < n; i++) marks.flush(renderer, FADE_DUE_DT, ...FOCUS);
}

describe("given the mark map's periodic fade", () => {
  it("when a wiped map that was never stamped sees 10 fade periods, then nothing is drawn into it", () => {
    const { marks, renderer, drawn } = settledMarks();
    fadeFrames(marks, renderer, 10);
    expect(drawn.renders).toBe(0);
  });

  it("when one stamp was drawn and 300 fade periods pass, then the map is faded 255 times, a full-ink texel's 8-bit steps, and then left alone", () => {
    const { marks, renderer, drawn } = inkedMarks();
    fadeFrames(marks, renderer, 300);
    expect(drawn.renders).toBe(255);
  });

  it("when a new stamp goes in with the 101st fade, then 255 more fades follow it", () => {
    const { marks, renderer, drawn } = inkedMarks();
    fadeFrames(marks, renderer, 100);
    layStamp(marks);
    fadeFrames(marks, renderer, 1 + 300);
    expect(drawn.renders).toBe(100 + 1 + 255);
  });

  it("when the map is cleared after a stamp, then no fade runs", () => {
    const { marks, renderer, drawn } = inkedMarks();
    marks.clear();
    marks.flush(renderer, WALL_DT, ...FOCUS);
    fadeFrames(marks, renderer, 10);
    expect(drawn.renders).toBe(0);
  });
});

/** The window rect and map the ground materials sample (`applyMarkMap`'s uniforms, read off a patched material's compile). */
function groundSample(): { rect: THREE.Vector4; map: THREE.Texture } {
  const material = new THREE.MeshStandardMaterial();
  applyMarkMap(material);
  const uniforms: Record<string, THREE.IUniform> = {};
  // The patch reads and writes only these three fields of the compile's parameters, and never the renderer.
  const shader = { uniforms, vertexShader: "", fragmentShader: "" } as THREE.WebGLProgramParametersWithUniforms;
  const renderer = {} as THREE.WebGLRenderer;
  material.onBeforeCompile(shader, renderer);
  return { rect: uniforms.uMarkRect!.value, map: uniforms.uMarkMap!.value };
}

describe("given the mark map on every course at each tier's map size", () => {
  const courses = [...TRACKS, ...OFF_MENU].map((json) => new Track(json));
  for (const size of TIER_MAP_SIZES) {
    it(`when the ground samples a ${size}-texel map round the camera, then on every course a tyre is wider than a texel's diagonal (a stamp leaves no gaps)`, () => {
      const marks = new SkidMarks(4);
      marks.setResolution(size);
      const { renderer } = countingRenderer(marks);
      const coarse: string[] = [];
      for (const course of courses) {
        const b = course.bounds;
        marks.setBounds(b.minX, b.minZ, b.maxX, b.maxZ);
        marks.flush(renderer, WALL_DT, (b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2);
        const { rect, map } = groundSample();
        expect(map, "the ground samples this map").toBe(marks["rt"]!.texture);
        const texels = marks["rt"]!.width;
        const diagonal = Math.hypot(1 / (rect.z * texels), 1 / (rect.w * texels));
        if (diagonal >= TYRE_W) coarse.push(`${course.id} ${(diagonal * 100).toFixed(1)} cm`);
      }
      expect(coarse, "texel diagonals at least a tyre wide").toHaveLength(0);
    });
  }
});

/** A `size`-texel map (`size` × 10 cm window, 1/16 steps) on a course of `bounds`, each `clear` into it logged as its scissor rect "x,y,w,h". */
function wideCourseMarks(size = MAP_SIZE, bounds: readonly [number, number, number, number] = [-100, -100, 100, 100]) {
  const marks = new SkidMarks(4);
  marks.setResolution(size);
  marks.setBounds(...bounds);
  const { renderer } = countingRenderer(marks);
  const wiped: string[] = [];
  renderer.clear = () => {
    const s = marks["rt"]!.scissor;
    wiped.push(`${s.x},${s.y},${s.z},${s.w}`);
  };
  return { marks, renderer, wiped };
}

describe("given a course wider than the map's window", () => {
  it("when the shot's focus leaves the window's middle half along x, then one band of columns is wiped, where the window just reached", () => {
    const { marks, renderer, wiped } = wideCourseMarks();
    marks.flush(renderer, WALL_DT, 0.2, 0.1);
    wiped.length = 0;
    marks.flush(renderer, WALL_DT, 1.7, 0.1);
    expect(wiped.join(" "), "window x 3.2..4.8 m: columns 32-47").toBe(`32,0,16,${MAP_SIZE}`);
  });

  it("when the shot's focus jumps four steps across the map's edge, then the band is wiped in two parts: the last columns and the first", () => {
    const { marks, renderer, wiped } = wideCourseMarks();
    marks.flush(renderer, WALL_DT, 2.6, 0.1);
    wiped.length = 0;
    marks.flush(renderer, WALL_DT, 4.3, 0.1);
    expect(wiped.join(" "), "window x 5.6..7.2 m: columns 56-63 and 0-7").toBe(`56,0,8,${MAP_SIZE} 0,0,8,${MAP_SIZE}`);
  });

  // mutation: sed -i 's/^  if (Math.abs(focus - was - w \/ 2) <= w \/ 4) return was;/  void was;/' src/game/present/engine-marks.ts
  it("when the shot's focus goes about inside the window's middle half and comes back, then nothing is wiped", () => {
    const { marks, renderer, wiped } = wideCourseMarks();
    marks.flush(renderer, WALL_DT, 0.2, 0.1);
    wiped.length = 0;
    for (const [x, z] of [[1.5, 0.1], [-1.5, 1.5], [0.2, -1.5], [0.2, 0.1]] as const) marks.flush(renderer, WALL_DT, x, z);
    expect(wiped.length).toBe(0);
  });

  // mutation: sed -i 's/^    const isSame = !this.needsClear \&\& .*/    const isSame = true;/' src/game/present/engine-marks.ts
  it("when the map changes its size, then its window begins on the new size's grid, not where the old one's did", () => {
    const { marks, renderer } = wideCourseMarks();
    marks.flush(renderer, WALL_DT, 0.5, 0.5);
    marks.setResolution(2 * MAP_SIZE);
    marks.flush(renderer, WALL_DT, 0.5, 0.5);
    expect(groundSample().rect.x, "the window's start (m)").toBeCloseTo(-6.4, 6);
  });
});

/** The National Mall's mark rect (m), rounded out. */
const MALL_BOUNDS = [-2080, -1230, 730, 120] as const;
/** A first crash's spot on it, mid-texel. */
const FIRST_CRASH = [100.05, -300.05] as const;

describe("given a reel on the National Mall with its 2048² map, the first crash's marks laid with the window on that crash", () => {
  const directions = Array.from({ length: 8 }, (_, k) => (k * Math.PI) / 4);
  for (const away of [20, 30, 40]) {
    it(`when it cuts to a later crash ${away} m off in any of 8 directions, then no wipe touches the first crash's texel and the window still holds it`, () => {
      const hit: string[] = [];
      for (const a of directions) {
        const { marks, renderer, wiped } = wideCourseMarks(2048, MALL_BOUNDS);
        const [x, z] = FIRST_CRASH;
        marks.flush(renderer, WALL_DT, x, z);
        wiped.length = 0;
        marks.flush(renderer, WALL_DT, x + away * Math.cos(a), z + away * Math.sin(a));
        const { rect } = groundSample();
        const col = Math.floor((((x * rect.z) % 1) + 1) % 1 * 2048);
        const row = Math.floor((((z * rect.w) % 1) + 1) % 1 * 2048);
        const inside = (x - rect.x) * rect.z < 1 && x >= rect.x && (z - rect.y) * rect.w < 1 && z >= rect.y;
        const covered = wiped.some((r) => {
          const [rx, ry, rw, rh] = r.split(",").map(Number) as [number, number, number, number];
          return col >= rx && col < rx + rw && row >= ry && row < ry + rh;
        });
        if (!inside || covered) hit.push(`${((a * 180) / Math.PI).toFixed(0)}°: ${inside ? "wiped" : "outside the window"}`);
      }
      expect(hit.join("; "), "directions that lose the first crash's marks").toBe("");
    });
  }
});

/** Corner `v` (0 start left, 1 start right, 2 end right, 3 end left) of stamp quad `q` as (x, z). */
function corner(marks: SkidMarks, q: number, v: number): [number, number] {
  const p = marks["pos"];
  return [p[q * 12 + v * 3]!, p[q * 12 + v * 3 + 1]!];
}

/** Corner `v` of quad `q` as exact text, so two corners compare as one string. */
const cornerText = (marks: SkidMarks, q: number, v: number): string => corner(marks, q, v).join(",");

const edgeLength = (a: [number, number], b: [number, number]): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

describe("given a sedan and a monster truck, its tyres nearly three times as wide", () => {
  afterEach(() => {
    MATERIAL_SNOW.value = 0;
    SNOW_RELIEF.value = 0;
  });

  const CLASSES_SEEN = ["sedan", "monster"] as const;
  /** The narrowest and the widest start edge (m) of the first `count` quads whose corners `cornerOf` gives. */
  function widths(count: number, cornerOf: (quad: number, corner: number) => [number, number]): [number, number] {
    const all = Array.from({ length: count }, (_, quad) => edgeLength(cornerOf(quad, 0), cornerOf(quad, 1)));
    return [Math.min(...all), Math.max(...all)];
  }

  /** What a car of `cls` that moves 3 m, straight on or `sideways`, leaves under this much `snow`, and how wide (m) its tyres are drawn. */
  function tracksOf(cls: (typeof CLASSES_SEEN)[number], snow: number, sideways: boolean) {
    MATERIAL_SNOW.value = snow;
    SNOW_RELIEF.value = snow > 0 ? 1 : 0;
    const { marks } = settledMarks();
    const car = armedCar(cls);
    car.spawnFacing(0, 0, 0, 0);
    const way = sideways ? new THREE.Vector3(1, 0, 0) : car.fwdFlat;
    car.velocity.copy(way).multiplyScalar(0.1 * FRAME_HZ);
    const cars = [car];
    for (let frame = 0; frame <= 30; frame++) {
      marks.update(cars, 1 / FRAME_HZ, true);
      car.group.position.addScaledVector(way, 0.1);
    }
    const fine = marks["fine"];
    const at = fine.stamp.geometry.getAttribute("position");
    return {
      tyre: 2 * car.frame.rig.tyre.halfW * car.wheels[0]!.scale.x,
      wide: widths(marks["quads"], (quad, v) => corner(marks, quad, v)),
      // A strip's pressed part is as much of its quad as the tyre is of its tread and rims.
      pressed: widths(fine.quads, (quad, v) => [at.getX(quad * 4 + v), at.getZ(quad * 4 + v)]).map((width) => (width * TREAD.half) / TREAD.reach),
    };
  }

  for (const cls of CLASSES_SEEN) {
    it(`when a ${cls} rolls through snow, then its track is as wide as its tyre, near the lens and far off`, () => {
      const { tyre, wide, pressed } = tracksOf(cls, 1, false);
      for (const width of pressed) expect(width / tyre, "near the lens: the pressed strip, in tyres").toBeCloseTo(1, 2);
      for (const width of wide) expect(Math.abs(width / tyre - 1), "far off: the strip, in tyres").toBeLessThan(0.1);
    });

    it(`when a ${cls} slides sideways over a dry road, then its rubber is as wide as its tyre`, () => {
      const { tyre, wide } = tracksOf(cls, 0, true);
      for (const width of wide) expect(Math.abs(width / tyre - 1), "the mark, in tyres").toBeLessThan(0.1);
    });
  }
});

describe("given a wheel laying a stamp every frame round a 6 m turn", () => {
  const marks = new SkidMarks(4);
  marks.setResolution(MAP_SIZE);
  const STAMPS = 12;
  const at = (i: number): [number, number] => [6 * Math.sin(i * 0.08), 6 - 6 * Math.cos(i * 0.08)];
  for (let i = 1; i <= STAMPS; i++) marks["queue"](0, ...at(i - 1), ...at(i), TYRE_W, 0, 1);

  it("when its stamps are laid, then each starts exactly on the edge the one before ended on (one strip, no wedge gaps)", () => {
    for (let q = 1; q < STAMPS; q++) {
      expect(cornerText(marks, q, 0), `quad ${q} start left`).toBe(cornerText(marks, q - 1, 3));
      expect(cornerText(marks, q, 1), `quad ${q} start right`).toBe(cornerText(marks, q - 1, 2));
    }
  });

  it("when its stamps are laid, then every edge is a tyre wide", () => {
    for (let q = 0; q < STAMPS; q++) {
      expect(Math.abs(edgeLength(corner(marks, q, 0), corner(marks, q, 1)) - TYRE_W), `quad ${q} start edge`).toBeLessThan(1e-6);
      expect(Math.abs(edgeLength(corner(marks, q, 3), corner(marks, q, 2)) - TYRE_W), `quad ${q} end edge`).toBeLessThan(1e-6);
    }
  });
});

describe("given the mark map at each tier's size on a phone and on a desktop", () => {
  const [low, high] = TIER_MAP_SIZES;
  it("when a phone's FX tier flips low, high, low, high, then its map stays 1024 texels in the same target, never resized", () => {
    const marks = new SkidMarks(4);
    marks.phone = true;
    marks.setResolution(low);
    const rt = marks["rt"]!;
    let resized = 0;
    rt.addEventListener("dispose", () => resized++);
    for (const size of [high, low, high]) marks.setResolution(size);
    expect(marks["rt"], "the phone's map target").toBe(rt);
    expect(rt.width, "the phone's map edge").toBe(low);
    expect(resized, "resizes of the phone's map (setSize frees the old storage)").toBe(0);
  });

  it("when a desktop's FX tier goes to high, then its map is 2048 texels", () => {
    const marks = new SkidMarks(4);
    marks.setResolution(high);
    expect(marks["rt"]!.width).toBe(high);
  });
});

describe("given snow on the street", () => {
  afterEach(() => {
    MATERIAL_SNOW.value = 0;
    SNOW_RELIEF.value = 0;
    MATERIAL_SNOW.falls = false;
  });

  /** What waits to be drawn: each quad's ink (r, g, b, a) at its first corner. */
  const waiting = (marks: SkidMarks): number[][] => Array.from({ length: marks["quads"] }, (_, quad) => Array.from(marks["ink"].subarray(quad * 16, quad * 16 + 4)));

  /** A sedan rolls 3 m without a slip under `snow`; the inks its wheels leave. */
  function roll(snow: number): number[][] {
    MATERIAL_SNOW.value = snow;
    const { marks } = settledMarks();
    const car = new DeformableCar(paint(), new THREE.Scene());
    car.spawnFacing(0, 0, 0, 0);
    const cars = [car];
    for (let frame = 0; frame <= 30; frame++) {
      marks.update(cars, 1 / FRAME_HZ, true);
      car.group.position.addScaledVector(car.fwdFlat, 0.1);
    }
    return waiting(marks);
  }

  /** Every body is drawn. */
  const DRAWN = { isPosed: () => true };

  /** One walker, his feet planted at (0, 0) and (0.3, 0), facing +z; indoors or not. */
  const walkerWith = (indoors: boolean) => ({ active: true, hasGait: true, state: "stand", gait: { size: 1, touchdowns: new Uint32Array(2), plant: new Float64Array([0, 0, 0, 0.3, 0, 0]), planted: new Uint8Array(2).fill(1), pivot: new Uint8Array(2) }, loco: { yaw: 0 }, floor: { indoors: () => indoors } });

  // mutation: sed -i 's/if (snow > 0 \&\& this.on \&\& hadPrev/if (this.on \&\& hadPrev/' src/game/present/engine-marks.ts
  // mutation: sed -i 's/^      ink\[i + 3\] = pressed;/      ink[i + 3] = 0;/' src/game/present/engine-marks.ts
  it("when a car rolls 3 m with no slip, then each wheel presses the snow every 0.3 m, with no rubber; without snow it leaves nothing", () => {
    const inks = roll(1);
    expect(inks.length, "pieces of four strips").toBeGreaterThanOrEqual(4 * 7);
    expect(inks.length, "pieces of four strips").toBeLessThanOrEqual(4 * 10);
    for (const ink of inks) expect(ink, "ink (r, g, b, pressed)").toEqual([0, 0, 0, 1]);
    expect(roll(0), "a dry street").toHaveLength(0);
  });

  // mutation: sed -i 's/^      if (count < 0 || before === count || !isDown) continue;/      if (count < 0 || !isDown) continue;/' src/game/present/engine-marks.ts
  // mutation: sed -i 's/^      if (count < 0 || before === count || !isDown) continue;/      if (before < 0 || count < 0 || before === count) continue;/' src/game/present/engine-marks.ts
  // mutation: sed -i 's/^      const isDown = before >= 0 || .*/      const isDown = true;/' src/game/present/engine-marks.ts
  // mutation: sed -i 's/ || walker.floor.indoors(x, plant\[o + 1\]!, z)) continue;/) continue;/' src/game/present/engine-marks.ts
  it("when a walker is first seen standing, then both his feet print, but none he has in the air; when a foot comes down, it leaves one print, as long as a shoe, ahead of its heel; none in a room", () => {
    MATERIAL_SNOW.value = 1;
    const { marks } = settledMarks();
    const midStep = walkerWith(false);
    midStep.gait.planted.fill(0);
    marks.walk([midStep], DRAWN);
    expect(marks["quads"], "first seen with both feet in the air").toBe(0);
    marks.walk([], DRAWN);
    const walker = walkerWith(false);
    marks["stepsSeen"].fill(-1);
    marks.walk([walker], DRAWN);
    expect(marks["quads"], "first seen standing").toBe(2);
    walker.gait.touchdowns[1]!++;
    for (let frame = 0; frame < 3; frame++) marks.walk([walker], DRAWN);
    expect(marks["quads"], "and one that came down").toBe(3);
    expect(waiting(marks)[2]!.join(), "a print").toBe("0,0,0,1");
    const pos = marks["pos"].subarray(2 * 12);
    const xs = [0, 3, 6, 9].map((o) => pos[o]!);
    const zs = [1, 4, 7, 10].map((o) => pos[o]!);
    expect((Math.min(...xs) + Math.max(...xs)) / 2, "under the foot that came down").toBeCloseTo(0.3, 5);
    expect(Math.max(...zs), "the toe").toBeCloseTo(0.3, 5);
    expect(Math.min(...zs), "behind the heel").toBeCloseTo(-0.04, 5);
    const guest = walkerWith(true);
    marks.walk([guest], DRAWN);
    guest.gait.touchdowns[0]!++;
    marks.walk([guest], DRAWN);
    expect(marks["quads"], "a foot in a room").toBe(3);
  });

  // mutation: sed -i 's/ \&\& dummies.isPosed(foot >> 1) ? touchdowns/ ? touchdowns/' src/game/present/engine-marks.ts
  it("when a figure is drawn in a walker's place, then his own feet leave none, standing or stepping, and once he is drawn again both do", () => {
    MATERIAL_SNOW.value = 1;
    const { marks } = settledMarks();
    const veiled = { isPosed: () => false };
    const walker = walkerWith(false);
    marks.walk([walker], veiled);
    walker.gait.touchdowns[0]!++;
    marks.walk([walker], veiled);
    expect(marks["quads"], "while the figure is drawn").toBe(0);
    marks.walk([walker], DRAWN);
    expect(marks["quads"], "he himself again").toBe(2);
  });

  it("when he stands still and the lens is 40 m from him, then the fine window lies where it looks, not toward him", () => {
    MATERIAL_SNOW.value = 1;
    SNOW_RELIEF.value = 1;
    const { marks, renderer } = settledMarks();
    marks.walk([walkerWith(false), walkerWith(false), walkerWith(false), walkerWith(false)], DRAWN);
    marks.flush(renderer, 0.001, 49, 0, lensAt([40, 2, 0], [49, 0, 0]));
    const { x, z } = SNOW_MAP_UNIFORMS.uSnowRect.value;
    expect(x + 0.5 / z, "the window's middle (m)").toBeGreaterThan(45);
    SNOW_RELIEF.value = 0;
  });

  /** Dummies in slot 0 alone, every part a limb on the ground at x = 1, 0.2 m apart along z. */
  const dummies = { raised: () => 0, isPosed: (slot: number) => slot === 0, partPose: (_slot: number, part: number, at: THREE.Vector3, turn: THREE.Quaternion) => (at.set(1, 0.05, part * 0.2), turn.identity()), partHalf: (_slot: number, _part: number, out: THREE.Vector3) => out.set(0.05, 0.05, 0.14) };

  // mutation: sed -i 's/ \&\& !(walker !== undefined \&\& walker.active \&\& walker.hasGait \&\& walker.state === "stand");/;/' src/game/present/engine-marks.ts
  it("when a dummy lies there, each part leaves its print; a man on his feet leaves none but his feet's, a fallen one his body's", () => {
    MATERIAL_SNOW.value = 1;
    const standing = walkerWith(false);
    for (const [name, walkers, prints] of [["thrown", [], 12], ["on his feet", [standing], 0], ["fallen", [{ ...standing, state: "down" }], 12], ["on paws", [{ ...standing, hasGait: false }], 12]] as const) {
      const { marks } = settledMarks();
      for (let frame = 0; frame < 3; frame++) marks.lie(dummies, walkers, []);
      expect(marks["quads"], name).toBe(prints);
    }
    // Drawn on a sidewalk 6 cm over the ground he lies on: as deep in the snow as on the ground.
    const inks = [dummies, { ...dummies, raised: () => 0.06, partPose: (...[slot, part, at, turn]: Parameters<typeof dummies.partPose>) => (dummies.partPose(slot, part, at, turn), at.setY(at.y + 0.06), turn) }].map((who) => {
      const { marks } = settledMarks();
      for (let frame = 0; frame < 3; frame++) marks.lie(who, [], []);
      return marks["ink"].slice(0, 16 * marks["quads"]);
    });
    expect(inks[0]!.some((ink) => ink > 0), "control: he presses it").toBe(true);
    expect(firstMismatch(inks[1], inks[0]), "drawn up on the sidewalk").toBeUndefined();
  });

  // mutation: sed -i 's/ covering(f\[FP.wide\]!);/ f[FP.wide]! + PLAIN.foot;/' src/game/present/snow-tracks.ts
  // mutation: sed -i 's/^    const pawReach = Math.max(PAW.reach, .*/    const pawReach = PAW.reach;/' src/game/present/snow-tracks.ts
  it("when a pram's wheel or a paw presses it, narrower than the wide map draws anything, then the fine print covers the wide one and a texel round it", () => {
    MATERIAL_SNOW.value = 1;
    SNOW_RELIEF.value = 1;
    for (const [name, kind, wide, long] of [["a wheel", KIND.box, 0.02, 0.13], ["a paw", KIND.paw, 0.04, 0.05]] as const) {
      const { marks } = settledMarks();
      FOOTPRINT.set([1, 1, 0, 1, wide, long, 1, 1]);
      marks.print(kind);
      const reach = (corners: Float32Array, axis: number): number => Math.max(...[0, 3, 6, 9].map((corner) => Math.abs(corners[corner + axis]! - 1)));
      // The wide map's corners are x, z, edge; the fine one's x, y, z.
      for (const [axis, fine, coarse] of [["x", 0, 0], ["z", 2, 1]] as const) expect(reach(marks["fine"]["at"], fine), `${name}, along ${axis} (m)`).toBeGreaterThanOrEqual(reach(marks["pos"], coarse) + 0.0999);
    }
    SNOW_RELIEF.value = 0;
  });

  // mutation: sed -i 's/^        const loose = car?.looseBody(b) ?? null;/        const loose = null;/' src/game/present/engine-marks.ts
  it("when a torn door lies in the snow, then it leaves its print under it", () => {
    MATERIAL_SNOW.value = 1;
    const { marks } = settledMarks();
    const object = new THREE.Object3D();
    object.position.set(2, 0.04, 1);
    const door = { object, shape: { centre: new THREE.Vector3(), half: new THREE.Vector3(0.5, 0.04, 0.4), box: true, shell: false } };
    const car = Object.assign(Object.create(null) as DeformableCar, { stored: true, looseBody: (b: number) => (b === 3 ? door : null) });
    marks.lie({ ...dummies, isPosed: () => false }, [], [car]);
    expect(marks["quads"], "one print").toBe(1);
    const xs = [0, 3, 6, 9].map((o) => marks["pos"][o]!);
    expect((Math.min(...xs) + Math.max(...xs)) / 2, "under the door").toBeCloseTo(2, 5);
  });

  // mutation: sed -i '/^      this.wrecks.lie(c, car);/d' src/game/present/engine-marks.ts
  // mutation: sed -i '/^      this.wrecks.again();/d' src/game/present/engine-marks.ts
  it("when a sedan lies on its roof, then its body leaves prints, and when the window moves away and back it has them again", () => {
    MATERIAL_SNOW.value = 1;
    SNOW_RELIEF.value = 1;
    const { marks, renderer } = settledMarks();
    marks.flush(renderer, 0.001, 0, 0);
    const car = makeCar("sedan");
    car.group.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI);
    car.group.position.set(0, 1.35, 0);
    const lie = () => marks.lie({ ...dummies, isPosed: () => false }, [], [car]);
    lie();
    const laid = marks["quads"];
    expect(laid, "prints of its body").toBeGreaterThan(0);
    marks.flush(renderer, 0.001, 0, 0);
    lie();
    expect(marks["quads"], "at rest it leaves none anew").toBe(laid);
    let stamped = 0;
    const upload = marks["fine"].upload.bind(marks["fine"]);
    marks["fine"].upload = () => (stamped = upload());
    marks.flush(renderer, 0.001, 30, 0);
    marks.flush(renderer, 0.001, 0, 0);
    expect(stamped, "prints in the window's own draw").toBeGreaterThanOrEqual(laid);
    SNOW_RELIEF.value = 0;
  });

  // mutation: sed -i 's/^        if (shape.shell) {/        if (false) {/' src/game/present/engine-marks.ts
  it("when a torn panel that is a thin sheet lies in it, then only the points it stands on scratch it, not the box round it", () => {
    MATERIAL_SNOW.value = 1;
    const { marks } = settledMarks();
    const object = new THREE.Object3D();
    object.position.set(2, 0.04, 1);
    const points = Float64Array.from([-0.5, -0.04, 0, 0, -0.04, 0, 0.5, -0.04, 0]);
    const panel = { object, shape: { centre: new THREE.Vector3(), half: new THREE.Vector3(0.5, 0.04, 0.4), box: true, shell: true, points, count: 3 } };
    const car = Object.assign(Object.create(null) as DeformableCar, { stored: true, looseBody: (b: number) => (b === 3 ? panel : null) });
    marks.lie({ ...dummies, isPosed: () => false }, [], [car]);
    expect(marks["quads"], "a scratch a point").toBe(3);
    const zs = Array.from({ length: 12 }, (_, corner) => marks["pos"][corner * 3 + 1]!);
    expect(Math.max(...zs) - Math.min(...zs), "metres of snow across it").toBeLessThan(0.5);
  });

  // mutation: sed -i 's/^      this.bodies.again();/      void 0;/' src/game/present/engine-marks.ts
  it("when the window moves away and back, then who still lies there has his print again", () => {
    MATERIAL_SNOW.value = 1;
    SNOW_RELIEF.value = 1;
    const { marks, renderer } = settledMarks();
    marks.lie(dummies, [], []);
    marks.flush(renderer, 0.001, 0, 0);
    let stamped = 0;
    const upload = marks["fine"].upload.bind(marks["fine"]);
    marks["fine"].upload = () => (stamped = upload());
    marks.flush(renderer, 0.001, 30, 0);
    marks.flush(renderer, 0.001, 0, 0);
    expect(stamped, "prints in the window's own draw").toBeGreaterThanOrEqual(12);
    SNOW_RELIEF.value = 0;
  });

  it("when the player walks 40 m away from the camera, then the fine window stays on the ground the camera shows; when the camera comes after him, it is before the lens again", () => {
    MATERIAL_SNOW.value = 1;
    SNOW_RELIEF.value = 1;
    const { marks, renderer } = settledMarks();
    const own = walkerWith(false);
    own.gait.plant.set([40, 0, 12]);
    const others = [walkerWith(false), walkerWith(false), walkerWith(false)];
    /** Where the fine window's middle is with the lens at (x, z), 2 m up, looking along +x. */
    const middle = (x: number, z: number) => {
      marks.flush(renderer, WALL_DT, x, z, lensAt([x, 2, z], [x + 9, 0, z]));
      const rect = SNOW_MAP_UNIFORMS.uSnowRect.value;
      return [rect.x + 0.5 / rect.z, rect.y + 0.5 / rect.z] as const;
    };
    marks.walk([...others, own], DRAWN);
    expect(Math.hypot(middle(0, 0)[0] - 9, middle(0, 0)[1]), "from what the lens looks at (m)").toBeLessThan(4);
    own.gait.plant.set([80, 0, 12]);
    marks.walk([...others, own], DRAWN);
    expect(Math.hypot(middle(40, 12)[0] - 49, middle(40, 12)[1] - 12), "from what it looks at where it has come (m)").toBeLessThan(4);
    marks.dispose();
  });

  it("when the camera films the car from 40 m off, then the snow before the lens is in the fine window; from 5 m off, the car is well inside it", () => {
    MATERIAL_SNOW.value = 1;
    SNOW_RELIEF.value = 1;
    const { marks, renderer } = settledMarks();
    /** How far (m) a point `ahead` m from an eye `off` m beside the car, toward it, is inside the fine window. */
    const inside = (off: number, ahead: number) => {
      marks.flush(renderer, WALL_DT, ...FOCUS, lensAt([FOCUS[0] + off, 2, FOCUS[1]], [FOCUS[0], 0.5, FOCUS[1]]));
      const { x, y, z } = SNOW_MAP_UNIFORMS.uSnowRect.value;
      const atX = (FOCUS[0] + off - ahead - x) * z;
      const atZ = (FOCUS[1] - y) * z;
      return Math.min(atX, 1 - atX, atZ, 1 - atZ) / z;
    };
    expect(inside(40, 3), "3 m before the lens").toBeGreaterThan(1);
    expect(inside(40, 15), "15 m before it").toBeGreaterThan(1);
    expect(inside(5, 5), "the car itself").toBeGreaterThan(5);
    marks.dispose();
  });

  // mutation: sed -i 's/^const SNOW_DRAW_EVERY_FRAMES = 4;/const SNOW_DRAW_EVERY_FRAMES = 1;/' src/game/present/engine-marks.ts
  it("when something presses it every frame, then the map is drawn every fourth frame; when nothing does, not at all", () => {
    MATERIAL_SNOW.value = 1;
    const { marks, renderer, drawn } = settledMarks();
    for (let frame = 0; frame < 40; frame++) {
      layStamp(marks);
      marks.flush(renderer, WALL_DT, ...FOCUS);
    }
    expect(drawn.renders, "draws in 40 frames").toBe(10);
    expect(drawn.quads, "every stamp once").toBe(40);
    for (let frame = 0; frame < 40; frame++) marks.flush(renderer, 0, ...FOCUS);
    expect(drawn.renders, "draws in 40 more with nothing new").toBe(10);
  });

  // mutation: sed -i 's/MATERIAL_SNOW.falls || this.fades++ % TRACKS_KEEP === 0/true/' src/game/present/engine-marks.ts
  // mutation: sed -i 's/FADES_TO_EMPTY \* (MATERIAL_SNOW.value > 0 ? TRACKS_KEEP : 1)/FADES_TO_EMPTY/' src/game/present/engine-marks.ts
  it("when it has stopped snowing, then a track loses a step at one fade in four and is gone after four times as many; while it snows, at every fade", () => {
    const { marks, renderer, drawn } = inkedMarks();
    MATERIAL_SNOW.value = 1;
    layStamp(marks);
    marks.flush(renderer, FADE_DUE_DT, ...FOCUS);
    marks["fades"] = 0;
    drawn.renders = 0;
    /** The steps of the tracks' channel `fades` fades take. */
    const taken = (fades: number): number => {
      let steps = 0;
      for (let fade = 0; fade < fades; fade++) {
        const before = drawn.renders;
        fadeFrames(marks, renderer, 1);
        if (drawn.renders > before) steps += marks["uFade"].value.w * 255;
      }
      return steps;
    };
    expect(taken(8), "steps in 8 fades under a clear sky").toBeCloseTo(2, 6);
    MATERIAL_SNOW.falls = true;
    expect(taken(8), "in 8 while it snows").toBeCloseTo(8, 6);
    MATERIAL_SNOW.falls = false;
    expect(taken(1100), "all that is left, no more").toBeGreaterThan(245);
    expect(drawn.renders, "fades until it is left alone").toBe(4 * 255);
  });
});
