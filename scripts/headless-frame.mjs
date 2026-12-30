#!/usr/bin/env node
/**
 * The game's real `CrashEngine` drawing in node, for shots, counts and link checks: WebGL2 through headless GL (`@kmamal/gl`,
 * ANGLE on the host's GL), the game's own canvases through Skia (`@napi-rs/canvas`), the page's files read from `public/`. A derby
 * field past its green light (or the scene a share `--hash` names), drawn by the engine's own frame at one FX tier, is written as a
 * PNG, with one JSON line on stdout: the GPU, a yardstick shader's ms (a CPU rasterizer shows here), the frame's counts, and every
 * program that failed to link. Exit 1 on a link failure or a GL error. Not a frame-time judge: the browser bench is.
 *
 *   node --disable-warning=ExperimentalWarning scripts/headless-frame.mjs [--tier high] [--out screenshots/headless-frame-high.png] [--keys Digit5*8,Digit8*4]
 *     [--frames 60] [--size 1280x800] [--root <checkout>] [--hash scene=garage&car=sedan] [--camera 2.4,0.12,2.1] [--view hood] [--at 8] [--tear hood,bumperF]
 *     [--view side|top|iso|rear-iso --view-camera <json>] [--backdrop '#ffffff'] [--detail 2] [--paint '#8b8a8d' | --paint coupe=#2a313e,...] [--state intact|open|stripped] [--boost 1.5]
 *
 * `--root` draws another checkout's game on its own node_modules (same seed, same clock): two trees give a before/after pair.
 * `--hash` boots the page on a share link's `#` (the scene, the car, the settings) instead of the derby; `--camera radius,pitch,angle`
 * frames the orbit camera by hand (metres, radians), as readme-shots' `frame()` does; `--view hood|chase|far|dutch` follows the hash's car
 * (`car=<id>`) in that drive view instead, e.g. `--hash 'scene=race&car=coupe'`; `--at` is the sim seconds before the drawn frames.
 * `--tear` tears the named parts (`DetachPart.name`: hood, bumperF, archFL, ...) off every car before the framing and hides them, to
 * show what is under them (the engine bay, the crash bars, the bare metal). `--open doorL,doorR,trunk,quarterL,quarterR` swings those
 * doors and the lid to their stops and peels those quarter panels as the Doors scene does, on every car, to show their inner faces.
 * `--time sunset` (daytime, nighttime) lights a scene outside a race and the open world as a race at that time of day.
 * `--lay bumperF` tears that part off every car and lays it, its outside down, at 0,0,4, to show its inside.
 * `--state` poses the hash's cars (`showPose`); `--camera r,pitch,angle[,x,y,z]` in a free-eye scene (the showcase) sets the eye about
 * the point x,y,z (default the origin), looking at it. The showcase's own `cam=` (the owner's link, the same six numbers) in `--hash`
 * puts the eye there with no `--camera`, which wins when both are given.
 * `--free` detaches any scene's camera into the free eye first, so a 6-number `--camera r,pitch,angle,x,y,z` puts it anywhere (a course seen
 * from overhead: pitch 1.5, the free eye's steepest, angle 3.14159 is north up; a steeper pitch is clamped and the view slides off x,z); `--no-fog` drops the scene's fog for the shot (a whole course from hundreds of metres up), reaches the far plane to the course's farthest corner and lifts the near plane with the eye's height (the JSON's `far`; a 0.1 m near at 300 m+ lets the road's layers z-fight); `scripts/course-shots.mjs` runs it for every course.
 * `--keys Digit5*8,Digit8*4` presses those keys (a code, `*n` times) before the drawn frames, the cursor swept across the lower view: the showcase's throws. The JSON's `frameMs` is the drawn frames' mean wall ms, each synced by a 1 px read (CPU sim and draw, and the GPU's).
 * `--uploads` tallies the bytes the drawn frames upload to the GPU (buffer and texture sub-uploads, the bytes a call sends, not the array it reads from) and runs the page's upload check (`?debug=uploads`, `upload-check.ts`): the JSON's `uploadKBPerFrame`, `uploadCallsPerFrame`, and `dummiesOut`, the most dummies out at once in a drawn frame.
 * `--sirens` flashes every light bar (with `night=1` in the hash: the lamps as seen in a night pursuit). `--break headL,headR,tailL,tailR`
 * breaks those lamps on every car, as a corner crush does. `--smash rear,windshield,...` shatters those panes (`GLASS_NAMES`) on every car. `--brake` holds every car's brake pedal down (its brake lamps lit).
 * `--view side|top|iso|rear-iso` draws the hash's car through the camera spec trace-car writes for that view (`--camera-out`,
 * `trace-camera.mjs`: car space, orthographic for side and top), at the spec's size, so the shot lines up with trace-car's overlay;
 * `scripts/landing-shots.mjs` runs the pair. `--backdrop <colour>` draws the car alone over that colour (no garage room, no fog).
 * With a view camera the JSON's `wheelsPx` is where the shot drew each wheel (`wheelMarks`), for landing-shots' registration.
 * `--detail <rung>` pins the distance-detail ladder's rung (`DETAIL_LEVELS`: 0 desktop, 2 the phone's start; `off`: no cuts, the bench's
 * detail A/B arms) with its governor off; the JSON counts the cars cut to their body (`farCars`).
 * `--paint <colour>` paints the hash's car that colour, `--paint <style>=<colour>,...` every car of those styles (a livery, the
 * police's, stays): the landing shots and lineup sheets in each reference's colour.
 * `--draw`, `--scale` and `--shadow` pin the quality knobs (`?draw=`, `?scale=`, `?shadow=`); `--sunedge 0` draws desktop High's sun shadows with the plain edge (`?sunedge=0`). A numeric `--scale` keeps the shot's size and shrinks the CSS box (`--size` over the scale), so the drawing buffer stays `--size`.
 * `--boost <seconds>` takes the driver's seat and holds its gas for that many sim seconds, then the Boost button too (the touch pad's) through the drawn frames
 * (`--gas-only` leaves the Boost button up: the same drive camera without the boost). The JSON's `boostZoom` is the seat's mode and the zoom strength the director then reads.
 * `--hold` keeps the driven car where it stands through `--boost`'s seconds, as the piston rig's Hold car does (its masses' mean motion taken off each
 * frame): its wheels spin in place under the gas, for wheel-slip looks (tyre smoke, surface spatter) on a car that stays in frame.
 * `--race-start` starts the race (a `scene=race` hash) before `--at`'s seconds run, as the race menu's Start does: the field on its course, racing.
 * `--teleport x,z,yaw` stands the hash's race car (car 0) at that spot, facing that yaw (rad, 0 = +z), before `--view` frames it: a shot of any part of any course (`scene=race&track=<id>`).
 * `--bench '?bench=city'` enters the bench page's scene as the card sets it up (`enterBenchScene`: its course, the bench race on its seed) instead of the derby, `--at` sim seconds before the drawn frames; `--parts n` then runs n frames of the bench's own frame loop and adds the JSON's `parts`: the cpu, sim and draw ms a frame and, as the card's `frameParts` and `frameCounts`, each named part's ms (mean, p95) and each counter's mean (docs/PERF_BENCH.md "Where the frame's time goes").
 * `--clip <file>` plays a saved clip's text, or the clip of a capture (`.bench/captures/*.json`), in the scene it was cut in, through the race menu's own Play and holds it at `--at`, the clip's own seconds, in the reel's shot unless `--free --camera` puts the eye.
 * `--clip-any-version` drops the version check; `--clip-parts` first prints a JSON line of each loose dummy's parts against his car's roof.
 * `--hour <0 up to 24>` (open world, solo) skips the city's clock to that game hour after `--at`, people and light together, then settles a framing's seconds; `--phone` answers no fine pointer, so the engine takes the phone device class. Both are in the JSON.
 * `--stage <file.mjs>` calls that file's default export after `--hour`, with the engine, `game(path)` (imports of `src/game`), `run(seconds)` and `settle()`: who stands where, for a picture no share link can ask for.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { inflateRawSync } from "node:zlib";
import { detCos, detSin, hypot3 } from "../src/game/kernel/physics-core.js";
import { makeCanvasElement } from "./headless-canvas.mjs";
import { clipTextOf, enterClipScene } from "./last-ten.mjs";
import { loadHeadlessGl, NO_CONTEXT, presentingFrames } from "./headless-gl.mjs";

/** Any fixed seed: the same derby field in both trees of a diff. */
const SEED = 12641919;
/** Sim seconds before the drawn frames, by default: the derby tests' wait, past the green light with the field engaged. */
const START_S = 8;
/** Sim seconds a hand `--camera` framing gets to settle before the drawn frames (readme-shots' `at: 0.3`). */
const FRAMING_S = 0.3;
/** The same before a street of shops: their rooms are built one after another, some ten frames each, and their windows then open over half a second. */
const STREET_FRAMING_S = 2.5;
/** Sim seconds a `--view` gets to settle before the drawn frames: the chase springs' convergence. */
const VIEW_S = 2;
/** `--view`'s names for the seat's views. */
const SEAT_VIEWS = { hood: "first", chase: "third", far: "far", dutch: "dutch" };
/** `--view`'s landing views: the car through a trace-car camera spec. */
const LANDING_VIEWS = ["side", "top", "iso", "rear-iso"];
/** What the sim's pacer reads as its clock advances by on every read, so its time budget never depends on the host's speed. */
const PACE_STEP_S = 0.001;
/** A saved clip's bytes before its deflated body: magic, versions, sim fingerprint. */
const SAVED_HEADER = 11;
/** Clip seconds: the replay's summed steps end this near the clip's length. */
const CLIP_SLACK_S = 1e-6;
/** Wall seconds a clip runs between looks at its clock: only a run's last frame draws. */
const CLIP_RUN_S = 0.5;
/** The yardstick shader's timed frames. */
const YARDSTICK_FRAMES = 60;
/** Its untimed first frames: they pay for compiling and paging in. */
const YARDSTICK_WARM = 5;
/** A fixed full-screen fragment load: under a millisecond on a GPU at 1280x800, tens of milliseconds on a CPU rasterizer (llvmpipe). */
const YARDSTICK_FS = `#version 300 es
precision highp float; uniform float t; out vec4 o;
void main() { vec2 u = gl_FragCoord.xy / 800.; float v = 0.; for (int i = 0; i < 64; i++) v += sin(u.x * float(i) + t) * cos(u.y * float(i) - t); o = vec4(v, v * .5, 1. - v, 1.); }`;
const YARDSTICK_VS = "#version 300 es\nlayout(location = 0) in vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }";
/** The vertex built-ins headless GL's ANGLE (2.1.24078) counts as attributes; Chrome's newer ANGLE does not. */
const BUILTIN_IDS = /\bgl_(VertexID|InstanceID)\b/g;
/** A wheel-batch instance centred this near (m) one of the shot car's wheels is that wheel (another car's stands metres off). */
const WHEEL_MATCH_M = 0.5;
/** `--no-fog`'s near plane as a share of the eye's height: nothing in a course stands within 3/4 of that height of an eye high enough to see all of it, and the course's tallest (the Mall's obelisk, 170 m) is far below a 2 km eye. */
const NEAR_PER_EYE_HEIGHT = 0.25;

const { values } = parseArgs({
  options: {
    tier: { type: "string", default: "high" },
    out: { type: "string" },
    frames: { type: "string", default: "60" },
    size: { type: "string", default: "1280x800" },
    root: { type: "string", default: join(import.meta.dirname, "..") },
    hash: { type: "string" },
    camera: { type: "string" },
    free: { type: "boolean" },
    "no-fog": { type: "boolean" },
    view: { type: "string" },
    "view-camera": { type: "string" },
    backdrop: { type: "string" },
    detail: { type: "string" },
    paint: { type: "string" },
    at: { type: "string", default: String(START_S) },
    tear: { type: "string" },
    lay: { type: "string" },
    open: { type: "string" },
    state: { type: "string", default: "intact" },
    sirens: { type: "boolean" },
    break: { type: "string" },
    smash: { type: "string" },
    brake: { type: "boolean" },
    "gas-only": { type: "boolean" },
    "race-start": { type: "boolean" },
    hold: { type: "boolean" },
    teleport: { type: "string" },
    boost: { type: "string" },
    draw: { type: "string" },
    scale: { type: "string" },
    shadow: { type: "string" },
    sunedge: { type: "string" },
    keys: { type: "string" },
    uploads: { type: "boolean" },
    bench: { type: "string" },
    parts: { type: "string" },
    clip: { type: "string" },
    "clip-any-version": { type: "boolean" },
    "clip-parts": { type: "boolean" },
    hour: { type: "string" },
    time: { type: "string" },
    phone: { type: "boolean" },
    stage: { type: "string" },
  },
});
const root = resolve(values.root);
const tier = values.tier;
const frames = Number(values.frames);
const size = /^(\d+)x(\d+)$/.exec(values.size);
const atS = Number(values.at);
const camera = values.camera?.split(",").map(Number);
if (!Number.isInteger(frames) || frames < 1) throw new Error(`--frames ${values.frames}: a whole number of frames, at least 1`);
if (size === null) throw new Error(`--size ${values.size}: width x height, e.g. 1280x800`);
if (!(atS >= 0)) throw new Error(`--at ${values.at}: sim seconds, 0 or more`);
if (camera !== undefined && ((camera.length !== 3 && camera.length !== 6) || !camera.every(Number.isFinite))) throw new Error(`--camera ${values.camera}: radius,pitch,angle[,x,y,z], e.g. 2.4,0.12,2.1`);
if (values.clip !== undefined && (values.hash !== undefined || values.bench !== undefined)) throw new Error("--clip brings its own scene: not with --hash or --bench");
if (values.clip === undefined && (values["clip-any-version"] || values["clip-parts"])) throw new Error("--clip-any-version and --clip-parts need --clip <file>");
if (values.hour !== undefined && !(Number(values.hour) >= 0 && Number(values.hour) < 24)) throw new Error(`--hour ${values.hour}: game hours, 0 up to 24`);
const seatView = values.view === undefined ? undefined : SEAT_VIEWS[values.view];
const landingView = LANDING_VIEWS.includes(values.view) ? JSON.parse(readFileSync(resolve(values["view-camera"] ?? ""), "utf8")) : null;
if (values.view !== undefined && seatView === undefined && landingView === null) throw new Error(`--view ${values.view}: ${Object.keys(SEAT_VIEWS).join(", ")}, ${LANDING_VIEWS.join(", ")}`);
if (landingView !== null && landingView.view !== values.view) throw new Error(`--view-camera ${values["view-camera"]}: a ${landingView.view} camera, not ${values.view}`);
const W = landingView?.W ?? Number(size[1]);
const H = landingView?.H ?? Number(size[2]);
// The headless context cannot grow: a render scale draws the same buffer from a smaller CSS box.
const renderScale = Number(values.scale);
const CSS_W = renderScale > 0 ? Math.round(W / renderScale) : W;
const CSS_H = renderScale > 0 ? Math.round(H / renderScale) : H;
const out = resolve(values.out ?? `screenshots/headless-frame-${tier}.png`);
const detail = values.detail === undefined ? null : values.detail === "off" ? "off" : Number(values.detail);
if (typeof detail === "number" && !(Number.isInteger(detail) && detail >= 0)) throw new Error(`--detail ${values.detail}: a rung of the distance-detail ladder (0 or more) or off`);

let createGL;
try {
  createGL = await loadHeadlessGl();
} catch (err) {
  console.error(`headless-frame: ${err.message}`);
  process.exit(2);
}
const { createCanvas, ImageData, loadImage } = await import("@napi-rs/canvas");
// This checkout's, not `--root`'s: an older tree draws through the same page `Worker`.
const { PageWorker } = await import("../src/game/engine/page-worker.test-util.ts");

const game = (path) => import(pathToFileURL(join(root, "src/game", path)).href);
const { mulberry32 } = await game("world/placements.ts");
// Seeded before the engine's modules load: boot's own draws (procedural textures) are then the same in every run. Three's uuids draw from a
// stream of their own: a tree that creates fewer objects (a cache, a pool) would otherwise shift every later draw, and its frame would differ for that alone.
const drawRandom = mulberry32(SEED);
const uuidRandom = mulberry32(SEED + 1);
Math.random = () => {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 3;
  const fromUuid = new Error().stack.includes("generateUUID");
  Error.stackTraceLimit = limit;
  return fromUuid ? uuidRandom() : drawRandom();
};
await (await game("deform/skin-kernel.test-util.ts")).loadSkinKernelForTest();
await game("kernel/rapier-node.test-util.ts");
const { element, stubBrowser } = await game("engine/engine-headless.test-util.ts");
const { CrashEngine } = await game("engine/engine.ts");
const { HudStore } = await game("hud/hud-store.ts");
const { FX_TIERS } = await game("present/engine-post.ts");
const { FRAME_HZ } = await game("kernel/constants.ts");
const { PAD_BUTTON } = await game("vehicle/gamepad.ts");
const { DRIVER_CARS } = await game("match/types.ts");
/** The body style the hash's `car=` boots (a car-menu id: a class, e.g. `muscle` for the coupe body), or null; any other id would boot the default sedan unnoticed. */
const hashStyle = (() => {
  const id = new URLSearchParams(values.hash ?? "").get("car");
  if (id === null) return null;
  const style = DRIVER_CARS.find((d) => d.id === id)?.style;
  if (style === undefined) throw new Error(`--hash car=${id}: not a car-menu id (${DRIVER_CARS.map((d) => `${d.id} = ${d.style}`).join(", ")})`);
  return style;
})();
if (!FX_TIERS.includes(tier)) throw new Error(`--tier ${tier}: one of ${FX_TIERS.join(", ")}`);

// Referenced for the process's life: @kmamal/gl aborts the process when the garbage collector frees a context.
const yardstickContext = webgl2({});
const yardstickMs = yardstick(yardstickContext);
const gl = webgl2({ antialias: false, alpha: false });
const renderer = nativeRenderer(gl);
/** `--uploads`: what the page sends the GPU in buffer and texture uploads, tallied over the drawn frames (`uploads`). */
const uploads = { bytes: 0, calls: 0 };
if (values.uploads) tallyUploads(gl, uploads);

stubBrowser();
const page = new URL(location.href);
const q = new URLSearchParams({ fx: tier });
for (const k of ["draw", "scale", "shadow", "sunedge"]) if (values[k] !== undefined) q.set(k, values[k]);
if (values.uploads) q.set("debug", "uploads");
location.search = `?${q}`;
if (values.hash !== undefined) location.hash = `#${values.hash.replace(/^#/, "")}`;
const stubElement = document.createElement;
document.createElement = (tag) => (tag === "canvas" ? makeCanvasElement(createCanvas) : stubElement(tag));
Object.assign(globalThis, {
  innerWidth: CSS_W,
  innerHeight: CSS_H,
  // A desktop browser's pointer, so the engine takes the device class a desktop does.
  matchMedia: (query) => ({ matches: !values.phone && query === "(pointer: fine)", addEventListener() {} }),
  // three's file loader builds a `Request` from the page-relative URL, and reports its download with `ProgressEvent`s.
  Request: class extends Request {
    constructor(input, init) {
      super(typeof input === "string" ? new URL(input, page) : input, init);
    }
  },
  ProgressEvent: class extends Event {
    constructor(type, init) {
      super(type);
      Object.assign(this, init);
    }
  },
  fetch: (input) => track(servePublic(input)),
  createImageBitmap: (blob, options) => track(decodeBitmap(blob, options)),
  // The page's workers on threads; the ragdoll world stays inline, as without one: its answers at thread timing would make two runs differ.
  Worker: class extends PageWorker {
    constructor(url) {
      if (String(url).includes("ragdoll-worker")) {
        // The expected path, not a failure: the engine logs the refusal, so it carries no stack and prints as one line.
        const inline = new Error("headless-frame: the ragdoll world runs inline");
        inline.stack = inline.message;
        throw inline;
      }
      super(url);
    }
  },
});
const canvas = element();
// The engine fits its lens to the canvas's box (`coverLens` reads all four edges).
const box = { left: 0, top: 0, right: CSS_W, bottom: CSS_H, width: CSS_W, height: CSS_H };
Object.assign(canvas, { clientWidth: CSS_W, clientHeight: CSS_H, getBoundingClientRect: () => box, getContext: () => gl });

/** The page's file loads in flight (fetches, decodes), waited out by `settle`. */
const loads = new Set();
function track(load) {
  loads.add(load);
  return load.finally(() => loads.delete(load));
}

/** The page's own files, read from the checkout's `public/`; a missing one answers 404 as the server would. */
async function servePublic(input) {
  const url = new URL(input instanceof Request ? input.url : String(input), page);
  if (url.origin !== page.origin) throw new Error(`headless-frame: no network, asked for ${url}`);
  try {
    return new Response(await readFile(join(root, "public", decodeURIComponent(url.pathname))));
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
    return new Response(null, { status: 404 });
  }
}

/**
 * A decoded picture as an `ImageData` (headless GL uploads its pixels; a canvas bitmap uploads as black), turned upside down when
 * asked as `createImageBitmap` would. Its `close` has nothing to free early: the garbage collector takes the pixels.
 */
async function decodeBitmap(blob, options) {
  const image = await loadImage(Buffer.from(await blob.arrayBuffer()));
  const bitmap = createCanvas(image.width, image.height);
  const ctx = bitmap.getContext("2d");
  if (options?.imageOrientation === "flipY") ctx.setTransform(1, 0, 0, -1, 0, image.height);
  ctx.drawImage(image, 0, 0);
  return Object.assign(ctx.getImageData(0, 0, image.width, image.height), { close() {} });
}

const bootAt = performance.now();
const engine = new CrashEngine(canvas, new HudStore(), element());
const three = engine.renderer;
// A still has no next frame for the rest of a dent draw: each is whole in its own.
engine.paintScratches.work = Infinity;
const linkFailures = [];
const builtinQuirk = [];
const quirkPrograms = new Set();
three.debug.onShaderError = (context, program, vertex, fragment) => {
  const made = three.info.programs.find((p) => p.program === program);
  const log = [context.getProgramInfoLog(program), context.getShaderInfoLog(vertex), context.getShaderInfoLog(fragment)];
  const failure = { material: made.type, name: made.name, log: log.join("\n").trim() };
  if (linksWithoutBuiltins(vertex, fragment)) {
    quirkPrograms.add(made);
    builtinQuirk.push(failure);
  } else {
    linkFailures.push(failure);
  }
};
await engine.ready;
const readyMs = Math.round(performance.now() - bootAt);
// The sky's clouds and stars run on the wall clock (`SkyDome`'s `uTime`, from `performance.now()`): pinned, so two runs of one command draw the same sky.
const skyClock = engine.stage.sky["mat"]?.uniforms.uTime;
if (skyClock !== undefined) engine.stage.sky["mesh"].onBeforeRender = () => (skyClock.value = 0);
if (tier === "ultra" && !(await engine.loadUltra())) throw new Error("headless-frame: the Ultra look did not load (see the console)");
// A pick of Ultra switches once its warm-up has linked the look (`pickUltra`): the promise ends then.
await engine.setFxTier(tier);
if (detail !== null) {
  if (detail === "off") engine.detail.setDistances(Infinity, Infinity);
  else engine.detail.setLevel(detail);
  engine.detailGov.frame = () => null;
}

const FRAME = 1 / FRAME_HZ;
/** Where `--lay` puts a part (m along the scene's z), clear of the car. */
const LAID_Z = 4;
engine.fadeScenes = false;
engine.pinnedSeed = SEED;
let paceClock = 0;
engine.pace.now = () => (paceClock += PACE_STEP_S);
if (values.hash === undefined && values.bench === undefined && values.clip === undefined) engine.toggleDerby();
if (values["race-start"]) engine.raceCommand({ type: "start" });
if (values.bench !== undefined) {
  const { enterBenchScene } = await game("engine/bench-scene.ts");
  const { benchPlan } = await game("engine/engine-bench-plan.ts");
  enterBenchScene(engine, engine.benchParts(), benchPlan(values.bench));
}
if (values.clip === undefined) engine.advance(atS, { frameDt: FRAME });
else {
  const clip = await playSavedClip(clipTextOf(readFileSync(resolve(values.clip), "utf8")), values["clip-any-version"] === true);
  await settle();
  clip.advanceTo(atS);
  if (values["clip-parts"]) {
    const { dummyPlaces } = await game("present/ragdoll-roof.test-util.ts");
    process.stdout.write(`${JSON.stringify({ clip: values.clip, at: atS, dummies: dummyPlaces(engine["ragdolls"], engine["live"]()) })}\n`);
  }
}
await settle();
if (values.hour !== undefined) {
  if (!engine["openWorld"].setHour(Number(values.hour))) throw new Error("--hour: needs the open world (--hash scene=openworld), solo, past its first frame");
  engine.advance(FRAMING_S, { frameDt: FRAME });
  await settle();
}
if (values.stage !== undefined) {
  const { default: stage } = await import(pathToFileURL(resolve(values.stage)).href);
  await stage({ engine, game, settle, run: (seconds) => engine.advance(seconds, { frameDt: FRAME }) });
  await settle();
}
if (values.time !== undefined) {
  const { TIMES_OF_DAY } = await game("match/types.ts");
  if (!TIMES_OF_DAY.includes(values.time)) throw new Error(`--time ${values.time}: one of ${TIMES_OF_DAY.join(", ")}`);
  const { stage } = engine;
  stage.setTime(values.time);
  // A race's director keeps the sun on its car; in any other scene it is put there once.
  stage.sun.position.copy(stage.sunOffset);
}
for (const name of values.tear?.split(",") ?? []) {
  for (const car of engine["live"]()) {
    const part = car["parts"].find((p) => p.name === name);
    if (!part) throw new Error(`--tear ${name}: no such part on the ${car.style.id}`);
    car["detachPart"](part, 0);
    part.object.visible = false;
  }
}
if (values.lay !== undefined) {
  const { Box3 } = await import("three");
  for (const car of engine["live"]()) {
    const part = car["parts"].find((p) => p.name === values.lay);
    if (!part) throw new Error(`--lay ${values.lay}: no such part on the ${car.style.id}`);
    car["detachPart"](part, 0);
    const { object } = part;
    // Its outside, which looks along z as built, down.
    object.rotation.set(values.lay === "bumperR" ? -Math.PI / 2 : Math.PI / 2, 0, 0);
    object.position.set(0, 0, LAID_Z);
    object.updateMatrixWorld(true);
    object.position.y = -new Box3().setFromObject(object).min.y;
    part.velocity.set(0, 0, 0);
    part.angular.set(0, 0, 0);
    // At rest there, so the loose step leaves it as it lies.
    Object.assign(part.shape, { asleep: true, sleepX: 0, sleepZ: LAID_Z });
  }
}
/** `--open`'s poses: a door or the lid at its stop (the swing clamps), a quarter panel peeled the Doors scene's way. */
const OPEN = {
  doorL: (car) => car.setDoorOpen(-1, Math.PI),
  doorR: (car) => car.setDoorOpen(1, Math.PI),
  trunk: (car) => car.setLidOpen(Math.PI),
  quarterL: (car) => car.setPanelOpen(-1, 0.45),
  quarterR: (car) => car.setPanelOpen(1, 0.45),
};
for (const name of values.open?.split(",") ?? []) {
  if (!(name in OPEN)) throw new Error(`--open ${name}: one of ${Object.keys(OPEN).join(", ")}`);
  for (const car of engine["live"]()) OPEN[name](car);
}
// `--state`: the hash's cars in a presentation pose (`showPose`, the showcase's): as built, every door and lid open, or every part off.
if (!["intact", "open", "stripped"].includes(values.state)) throw new Error(`--state ${values.state}: intact, open or stripped`);
if (values.state !== "intact") for (const car of engine["live"]()) car.showPose(values.state);
// `--brake`: each step's drive writes the pedal (`applyDrive`), so the pedal is pinned down on the drive itself, not set once.
if (values.brake) for (const car of engine["live"]()) Object.defineProperty(car.drive, "brake", { get: () => 1, set() {} });
// `--sirens`: every car with a light bar flashes it, as a police car in pursuit does.
if (values.sirens) for (const car of engine["live"]()) car.setSirens(true);
/** `--break`'s lamps: `car.lamps` holds the heads (left, right) then the tails. */
const LAMP_AT = { headL: 0, headR: 1, tailL: 2, tailR: 3 };
for (const name of values.break?.split(",") ?? []) {
  if (!(name in LAMP_AT)) throw new Error(`--break ${name}: one of ${Object.keys(LAMP_AT).join(", ")}`);
  for (const car of engine["live"]()) car["breakLamp"](car["lamps"][LAMP_AT[name]]);
}
for (const name of values.smash?.split(",") ?? []) {
  for (const car of engine["live"]()) if (!car.smashGlass(name) && !car["glassPanes"].some((g) => g.name === name)) throw new Error(`--smash ${name}: no such pane on the ${car.style.id}`);
}
// `--free`: any scene's camera detaches into the free eye, so a 6-number `--camera` puts it anywhere (a course seen from overhead).
// The engine ends the free view while a seat drives (the open world's player does), so the seat steps out as one Esc does.
if (values.free) {
  if (engine.seat.mode === "drive") engine.seat.esc();
  engine.view.enterFree();
}
// `--no-fog`: the scene's fog off for the shot, so a whole course seen from hundreds of metres up is not drawn in its haze.
if (values["no-fog"]) engine.scene.fog = null;
if (camera !== undefined) {
  const [radius, pitch, angle, x = 0, y = 0, z = 0] = camera;
  // The free eye (the showcase's) has no orbit: it is put at radius, pitch and angle about x,y,z, looking at it, and flies from there.
  if (engine.view.flying) {
    engine["camera"].position.set(x + detSin(angle) * radius * detCos(pitch), y + radius * detSin(pitch), z + detCos(angle) * radius * detCos(pitch));
    engine["camera"].lookAt(x, y, z);
    engine.view.free.begun = false;
  } else Object.assign(engine.view, { userFramed: true, radius, pitch, angle });
  engine.advance(engine.showOpenWorld || engine.showShowcase ? STREET_FRAMING_S : FRAMING_S, { frameDt: FRAME });
  await settle();
}
// `--no-fog` also reaches the far plane to the course's farthest bounds corner from the eye (the haze gone, the authored far, the Mall's 1800 m, would cut the far end off) and lifts the near plane with the eye's height, or the depth buffer's precision at 300 m+ shows the road's layers fighting.
const courseBounds = values["no-fog"] ? engine.race["track"]?.bounds : undefined;
if (courseBounds !== undefined) {
  const eye = engine["camera"].position;
  const reach = Math.max(...[courseBounds.minX, courseBounds.maxX].flatMap((x) => [courseBounds.minZ, courseBounds.maxZ].map((z) => hypot3(eye.x - x, eye.y, eye.z - z))));
  engine["camera"].far = Math.max(engine["camera"].far, reach);
  engine["camera"].near = Math.max(engine["camera"].near, eye.y * NEAR_PER_EYE_HEIGHT);
  engine["camera"].updateProjectionMatrix();
}
if (values.teleport !== undefined) {
  // `--teleport x,z,yaw`: car 0 stood at that spot facing that yaw (rad, 0 = +z) on the course's ground, before the view settles on it: a shot of any part of a course.
  const [x, z, yaw] = values.teleport.split(",").map(Number);
  if (![x, z, yaw].every(Number.isFinite)) throw new Error(`--teleport ${values.teleport}: x,z,yaw`);
  engine.race.place(engine.live()[0], x, z, yaw, 0);
}
if (seatView !== undefined) {
  // The hash's car, followed in that drive view (a spectator's spec view: any scene, driven or not).
  const want = hashStyle;
  const cars = engine.live();
  const index = want === null ? engine.seat.carIndex : cars.findIndex((car) => car.style.id === want);
  if (index < 0) throw new Error(`--view ${values.view}: no ${want} car in the scene (field: ${cars.map((car) => car.style.id)})`);
  Object.assign(engine.seat, { mode: "follow", carIndex: index });
  engine.view.spec = seatView;
  engine.advance(VIEW_S, { frameDt: FRAME });
  await settle();
}
if (values.boost !== undefined) {
  const boostS = Number(values.boost);
  if (!(boostS >= 0)) throw new Error(`--boost ${values.boost}: sim seconds, 0 or more`);
  const { touch } = engine["pad"];
  Object.assign(engine.seat, { mode: "drive", carIndex: 0 });
  touch.gas = 1;
  if (values.hold) {
    const car = engine.live()[0];
    const mean = new Float64Array(4);
    for (let t = 0; t < boostS; t += FRAME) {
      engine.advance(FRAME, { frameDt: FRAME });
      car.deform.motion(mean);
      for (const m of car.deform.masses) {
        if (!m.dynamic) continue;
        m.vel.x -= mean[0];
        m.vel.z -= mean[2];
      }
      car.velocity.x = 0;
      car.velocity.z = 0;
    }
  } else engine.advance(boostS, { frameDt: FRAME });
  await settle();
  if (!values["gas-only"]) touch.held |= 1 << PAD_BUTTON.south;
}
if (values.paint !== undefined) paintCars(values.paint);
const shooting = landingView !== null || values.backdrop !== undefined ? await shootAs(landingView, values.backdrop) : null;
const notDrawn = new Set();
// three draws on with a program that failed to link, a GL error per draw: the quirk's meshes leave the camera's layer for the drawn
// frames, and the errors their draws left so far are dropped, so `glError` speaks for the drawn frames.
if (quirkPrograms.size > 0) {
  hideQuirkMeshes();
  while (gl.getError() !== gl.NO_ERROR);
}
// The counts are the last frame whole (the mark map and every post pass): the reader brackets renderer.info, as the bench does.
three.info.autoReset = false;
// `--keys`: key presses (`Digit5*8,Digit8*4`: a code, `*n` times) with the cursor swept across the lower view, each followed by a frame of sim: the showcase's throws.
const pressed = (values.keys?.split(",") ?? []).flatMap((entry) => {
  const [code, times = "1"] = entry.split("*");
  return Array.from({ length: Number(times) }, () => code);
});
// The ragdoll world loads in the background after boot: a throw before it is in is dropped.
if (pressed.length > 0) {
  await engine["ragdolls"].preload();
  engine.advance(2 * FRAME, { frameDt: FRAME });
}
for (const [i, code] of pressed.entries()) {
  Object.assign(engine.view, { hoverX: CSS_W * (0.2 + (0.6 * i) / Math.max(1, pressed.length - 1)), hoverY: CSS_H * 0.65 });
  engine["onKey"](Object.assign(new Event("keydown"), { code, repeat: false, ctrlKey: false, metaKey: false, altKey: false }));
  engine.advance(FRAME, { frameDt: FRAME });
}
await settle();
// Each drawn frame is synced by a 1 px read, so `frameMs` is the frame's wall time including the GPU's.
const frameTimes = [];
const syncPixel = new Uint8Array(4);
uploads.bytes = 0;
uploads.calls = 0;
let dummiesOut = 0;
for (let f = 0; f < frames; f++) {
  hideQuirkMeshes();
  three.info.reset();
  const began = performance.now();
  engine.advance(FRAME, { frameDt: FRAME });
  await settle();
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, syncPixel);
  frameTimes.push(performance.now() - began);
  dummiesOut = Math.max(dummiesOut, engine["ragdolls"]["live"]);
}
const partsCard = values.parts === undefined ? null : await benchParts(Number(values.parts));
const frameMs = frameTimes.length === 0 ? null : Math.round((frameTimes.reduce((sum, ms) => sum + ms, 0) / frameTimes.length) * 100) / 100;
const glError = gl.getError();
const { render, memory, programs } = three.info;
const counts = { calls: render.calls, triangles: render.triangles, programs: programs.length, textures: memory.textures, geometries: memory.geometries, far: Math.round(engine["camera"].far) };
const farCars = engine["cars"].filter((car) => engine["detail"].isFar(car)).length;

const w = canvas.width;
const h = canvas.height;
const rgba = new Uint8ClampedArray(w * h * 4);
gl.bindFramebuffer(gl.FRAMEBUFFER, null);
gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
const shot = createCanvas(w, h);
const rows = new Uint8ClampedArray(rgba.length);
for (let y = 0; y < h; y++) rows.set(rgba.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
shot.getContext("2d").putImageData(new ImageData(rows, w, h), 0, 0);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, await shot.encode("png"));
const wheelsPx = shooting?.camera ? wheelMarks(shooting, w, h) : null;
const boostZoom = values.boost === undefined ? null : { seat: engine.seat.mode, strength: engine.cine.post.radial, boostK: engine.followedCar()?.drive.boostK ?? null, kph: Math.round((engine.followedCar()?.speed ?? 0) * 3.6) };
engine.dispose();
const uploaded = values.uploads ? { uploadKBPerFrame: Math.round((uploads.bytes / frames / 1024) * 100) / 100, uploadCallsPerFrame: Math.round((uploads.calls / frames) * 10) / 10, dummiesOut } : {};
const result = { root, tier, draw: values.draw ?? null, scale: values.scale ?? null, shadow: values.shadow ?? null, sunedge: values.sunedge ?? null, hash: values.hash ?? null, hour: values.hour === undefined ? null : Number(values.hour), phone: values.phone === true, camera: camera ?? null, view: values.view ?? null, viewCamera: values["view-camera"] ?? null, backdrop: values.backdrop ?? null, detail: detail === null ? null : engine.detail.level, farCars, paint: values.paint ?? null, size: `${w}x${h}`, frame: "engine", renderer, yardstickMs, readyMs, frameMs, ...counts, ...uploaded, linkFailures, builtinQuirk, notDrawn: [...notDrawn], glError, wheelsPx, png: out };
process.stdout.write(`${JSON.stringify({ ...result, boostZoom, parts: partsCard })}\n`);
process.exitCode = linkFailures.length > 0 || glError !== gl.NO_ERROR ? 1 : 0;

async function underThisBuildsHeader(text) {
  const { encodeSaved, readClip } = await game("net/reel-codec.ts");
  const { Reader } = await game("net/codec.ts");
  const { carLayout } = await game("net/car-pose.ts");
  const body = new Uint8Array(inflateRawSync(Buffer.from(text, "base64").subarray(SAVED_HEADER)));
  return encodeSaved(readClip(new Reader().reset(body), carLayout(engine["cars"][0])));
}

/** `--clip`: plays saved clip `text`; `advanceTo` runs it to a clip second and holds it there, whatever the engine is advanced by after. */
async function playSavedClip(text, anyVersion) {
  await engine["ragdolls"].preload();
  const saved = anyVersion ? await underThisBuildsHeader(text) : text;
  await enterClipScene(engine, saved, (seconds) => engine.advance(seconds, { frameDt: FRAME }));
  const reel = engine["highlights"];
  reel.stepBudgetMs = Infinity;
  const refused = await engine.playClip(saved);
  if (refused !== null) throw new Error(`--clip: it does not replay here (${refused}; another build's needs --clip-any-version)`);
  reel["solo"].startAt = 0;
  const { length } = reel["solo"].sim;
  let until = 0;
  let now = 0;
  const short = () => reel["presentedAt"] < until - CLIP_SLACK_S;
  const frame = reel.frame.bind(reel);
  // The reel runs on the page's clock, which goes on through every load waited out here.
  reel.frame = () => {
    if (short()) now += FRAME;
    return frame(now);
  };
  return {
    advanceTo(clipS) {
      if (clipS > length) throw new RangeError(`--at ${clipS}: the clip runs ${length.toFixed(3)} s`);
      until = clipS;
      do engine.advance(CLIP_RUN_S, { frameDt: FRAME });
      while (short());
    },
  };
}

/**
 * `--parts n`: n frames of the bench's own frame loop (`frame`, a synthetic 60 Hz rAF) over the scene `--bench` entered, recorded as the card records them: the cpu mean,
 * each named part's ms a frame (mean, p95) and the counters' means (`partCard`).
 */
async function benchParts(n) {
  const { tap, wrecks } = await game("engine/bench-measure.ts");
  const { frame, newBeat, FRAME_CPU, FRAME_SIM, FRAME_DRAW } = await game("engine/bench-frame.ts");
  const { FrameRecord, partCard } = await game("engine/bench-frames.ts");
  const { frameParts } = await game("kernel/frame-parts.ts");
  const stamp = 1000;
  globalThis.requestAnimationFrame = presentingFrames(gl, stamp);
  const parts = engine.benchParts();
  const t = tap(engine.pace, parts);
  const beat = newBeat(parts, stamp, null, 0);
  const rec = new FrameRecord(n, { row: beat.frame, pace: engine.pace, phases: parts.world.phases, parts: frameParts, traffic: parts.ragdoll.traffic, crashed: () => wrecks(parts) });
  rec.begin();
  let cpu = 0;
  let sim = 0;
  let draw = 0;
  for (let i = 0; i < n; i++) {
    hideQuirkMeshes();
    await frame(engine, three, t, beat);
    rec.push();
    cpu += beat.frame[FRAME_CPU];
    sim += beat.frame[FRAME_SIM];
    draw += beat.frame[FRAME_DRAW];
  }
  await t.finish();
  return { frames: n, cars: parts.live().length, cpuMs: cpu / n, simMs: sim / n, drawMs: draw / n, ...partCard(rec) };
}

/**
 * `--uploads`: `gl`'s buffer and texture uploads add the bytes they send to `uploads` (a call's own count: a partial texture upload
 * counts its rectangle, an array uploaded from an offset its length). Texture storage and null-data allocations send nothing.
 */
function tallyUploads(gl, uploads) {
  const components = { [gl.RGBA]: 4, [gl.RGB]: 3, [gl.RG]: 2, [gl.RED]: 1, [gl.RGBA_INTEGER]: 4, [gl.RGB_INTEGER]: 3, [gl.RG_INTEGER]: 2, [gl.RED_INTEGER]: 1, [gl.LUMINANCE_ALPHA]: 2, [gl.LUMINANCE]: 1, [gl.ALPHA]: 1, [gl.DEPTH_COMPONENT]: 1, [gl.DEPTH_STENCIL]: 1 };
  const typeBytes = { [gl.UNSIGNED_BYTE]: 1, [gl.BYTE]: 1, [gl.UNSIGNED_SHORT]: 2, [gl.SHORT]: 2, [gl.HALF_FLOAT]: 2, [gl.FLOAT]: 4, [gl.UNSIGNED_INT]: 4, [gl.INT]: 4 };
  const packed = [gl.UNSIGNED_SHORT_4_4_4_4, gl.UNSIGNED_SHORT_5_5_5_1, gl.UNSIGNED_SHORT_5_6_5, gl.UNSIGNED_INT_2_10_10_10_REV, gl.UNSIGNED_INT_24_8, gl.UNSIGNED_INT_10F_11F_11F_REV, gl.UNSIGNED_INT_5_9_9_9_REV];
  const packedBytes = { [gl.UNSIGNED_SHORT_4_4_4_4]: 2, [gl.UNSIGNED_SHORT_5_5_5_1]: 2, [gl.UNSIGNED_SHORT_5_6_5]: 2 };
  const pixelBytes = (format, type) => (packed.includes(type) ? (packedBytes[type] ?? 4) : (components[format] ?? 0) * (typeBytes[type] ?? 0));
  const viewBytes = (data, offset = 0, length = 0) => {
    if (!ArrayBuffer.isView(data)) return 0;
    const size = data instanceof DataView ? 1 : data.BYTES_PER_ELEMENT;
    return (length > 0 ? length : data.byteLength / size - offset) * size;
  };
  const tally = (name, bytesOf) => {
    const call = gl[name].bind(gl);
    gl[name] = (...args) => {
      const bytes = bytesOf(...args);
      if (bytes > 0) {
        uploads.bytes += bytes;
        uploads.calls++;
      }
      return call(...args);
    };
  };
  tally("bufferSubData", (_target, _at, data, offset, length) => viewBytes(data, offset, length));
  tally("bufferData", (_target, data, _usage, offset, length) => viewBytes(data, offset, length));
  // (target, level, x, y, width, height, format, type, pixels[, offset]) or (target, level, x, y, format, type, source).
  tally("texSubImage2D", (...a) => (a.length >= 9 ? (a[8] === null ? 0 : a[4] * a[5] * pixelBytes(a[6], a[7])) : a[6].width * a[6].height * pixelBytes(a[4], a[5])));
  // (target, level, internalformat, width, height, border, format, type, pixels[, offset]) or (target, level, internalformat, format, type, source).
  tally("texImage2D", (...a) => (a.length >= 9 ? (a[8] === null ? 0 : a[3] * a[4] * pixelBytes(a[6], a[7])) : a[5].width * a[5].height * pixelBytes(a[3], a[4])));
  // (target, level, x, y, z, width, height, depth, format, type, pixels) and (target, level, internalformat, width, height, depth, border, format, type, pixels).
  tally("texSubImage3D", (...a) => (a[10] === null || a[10] === undefined ? 0 : a[5] * a[6] * a[7] * pixelBytes(a[8], a[9])));
  tally("texImage3D", (...a) => (a[9] === null || a[9] === undefined ? 0 : a[3] * a[4] * a[5] * pixelBytes(a[7], a[8])));
}

/**
 * `--paint`: one colour (hex) for the hash's car, or `<style>=<colour>` pairs; a car whose style fixes its paint (a livery) keeps
 * it. The hinged panels wear their own copies of the body paint, so every material still in the body's colour takes the new one;
 * a body-finish mirror cap or grille is a part-batch tint, set as the garage look sets it (`setPartPaint`).
 */
function paintCars(spec) {
  const pairs = spec.includes("=") ? spec.split(",").map((p) => p.split("=")) : [[hashStyle, spec]];
  const colours = new Map(pairs);
  if (colours.has(null)) throw new Error("--paint <colour> paints the hash's car: name one (--hash 'scene=garage&car=<id>'), or give <style>=<colour> pairs");
  for (const car of engine.live()) {
    const colour = colours.get(car.style.id);
    if (colour === undefined || car.style.livery) continue;
    const was = car.lookMeshes().bodyPaint.color.getHex();
    car.group.traverse((o) => {
      for (const m of [o.material ?? []].flat()) if (m.color?.getHex() === was) m.color.set(colour);
    });
    const hex = Number.parseInt(colour.replace(/^#/, ""), 16);
    car.setPartPaint(hex, hex);
  }
}

/**
 * Where the shot drew the car's wheels (px on its W x H frame), named as trace-car's picks are (`fl`, `fr`, `rl`, `rr`; +x is the
 * car's left): `centre` the hub, `hub` the hub on the wheels' outer face, `contact` that face at their bottom. The face and the
 * bottom are the drawn wheels' box in car space (each batch instance's geometry box through its instance matrix, as trace-car's
 * measure takes them), so both tools mark the same points; the loaded tyre's flat is a vertex shader's and neither sees it.
 */
function wheelMarks({ THREE, car, camera }, W, H) {
  const toCar = car.group.matrixWorld.clone().invert();
  const centres = car.wheels.map((w) => new THREE.Vector3().setFromMatrixPosition(w.matrixWorld).applyMatrix4(toCar));
  const box = new THREE.Box3();
  const piece = new THREE.Box3();
  const instance = new THREE.Matrix4();
  const mid = new THREE.Vector3();
  for (const mesh of engine.wheels.meshes) {
    if (!mesh.visible || mesh.count === 0) continue;
    mesh.geometry.computeBoundingBox();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, instance);
      piece.copy(mesh.geometry.boundingBox).applyMatrix4(instance.premultiply(mesh.matrixWorld).premultiply(toCar));
      if (centres.some((c) => c.distanceTo(piece.getCenter(mid)) < WHEEL_MATCH_M)) box.union(piece);
    }
  }
  if (box.isEmpty()) return null;
  const px = (x, y, z) => {
    const p = new THREE.Vector3(x, y, z).applyMatrix4(car.group.matrixWorld).project(camera);
    return [Number((((p.x + 1) / 2) * W).toFixed(1)), Number((((1 - p.y) / 2) * H).toFixed(1))];
  };
  const marks = {};
  for (const c of centres) {
    const face = c.x > 0 ? box.max.x : box.min.x;
    marks[`${c.z > 0 ? "f" : "r"}${c.x > 0 ? "l" : "r"}`] = { centre: px(c.x, c.y, c.z), hub: px(face, c.y, c.z), contact: px(face, box.min.y, c.z) };
  }
  return marks;
}

/**
 * Every drawn frame from here goes through `spec`'s camera (trace-camera, car space, placed on the hash's car) and/or over a flat
 * `backdrop` colour with the garage room and fog gone. The engine's own camera keeps running unchanged: the detail, skin and lamp
 * pickers read it before the draw, so the car keeps the detail the garage's orbit eye gives it.
 */
async function shootAs(spec, backdrop) {
  const THREE = await import(pathToFileURL(join(root, "node_modules/three/build/three.module.js")).href);
  const { makeCamera } = await import(pathToFileURL(join(import.meta.dirname, "trace-camera.mjs")).href);
  const want = hashStyle;
  const car = engine.live().find((c) => want === null || c.style.id === want);
  if (car === undefined) throw new Error(`--view/--backdrop: no ${want} car in the scene; boot one: --hash 'scene=garage&car=<id>'`);
  car.group.updateMatrixWorld(true);
  const shotCamera = spec === null ? null : makeCamera(THREE, spec, car.group.matrixWorld);
  const flat = backdrop === undefined ? null : new THREE.Color(backdrop);
  // The car alone: its group, the batches that draw its wheels, lamps and parts, and the lights. The rest (room, sky dome, props) hides.
  const kept = new Set([car.group, engine.wheels.group, ...engine.lampBatch.meshes, ...engine.partBatch.meshes]);
  const cine = engine.cine;
  const draw = cine.render.bind(cine);
  cine.render = (scene, viewCamera, ...rest) => {
    const saved = { background: scene.background, fog: scene.fog?.density, hidden: [] };
    if (flat !== null) {
      scene.background = flat;
      if (scene.fog) scene.fog.density = 0;
      for (const o of scene.children) {
        if (kept.has(o) || o.isLight || !o.visible) continue;
        o.visible = false;
        saved.hidden.push(o);
      }
    }
    try {
      return draw(scene, shotCamera ?? viewCamera, ...rest);
    } finally {
      scene.background = saved.background;
      if (scene.fog) scene.fog.density = saved.fog;
      for (const o of saved.hidden) o.visible = true;
    }
  };
  return { THREE, car, camera: shotCamera };
}

/** Waits out the page's file loads and the engine's program warms, so every run draws its frames over the same state. A settled load can start another, so it looks again. */
async function settle() {
  while (loads.size > 0 || engine.warmsInFlight > 0) {
    await Promise.allSettled([...loads]);
    await engine.warmsIdle();
  }
}

/** True when the failed program links once its vertex shader reads gl_VertexID and gl_InstanceID as 0: the ANGLE quirk, not the game. */
function linksWithoutBuiltins(vertex, fragment) {
  const shader = gl.createShader(gl.VERTEX_SHADER);
  gl.shaderSource(shader, gl.getShaderSource(vertex).replaceAll(BUILTIN_IDS, "0"));
  gl.compileShader(shader);
  const probe = gl.createProgram();
  gl.attachShader(probe, shader);
  gl.attachShader(probe, fragment);
  gl.linkProgram(probe);
  const links = gl.getProgramParameter(probe, gl.LINK_STATUS);
  gl.deleteProgram(probe);
  gl.deleteShader(shader);
  return links;
}

/**
 * Takes every mesh drawn with a quirk program off the camera's layer, which the shadow pass and the engine's warm-up draws also obey (the
 * engine shows and hides its meshes itself), and names it in `notDrawn`.
 */
function hideQuirkMeshes() {
  if (quirkPrograms.size === 0) return;
  engine.scene.traverse((object) => {
    if (!object.layers.isEnabled(0)) return;
    for (const material of [object.material ?? []].flat()) {
      if (!quirkPrograms.has(three.properties.get(material).currentProgram)) continue;
      object.layers.disable(0);
      notDrawn.add(`${object.constructor.name} (${material.type})`);
    }
  });
}

/** A W x H WebGL2 context from headless GL. */
function webgl2(attributes) {
  const context = createGL(W, H, { createWebGL2Context: true, ...attributes });
  if (context === null) throw new Error(`headless-frame: ${NO_CONTEXT}`);
  return context;
}

/** The GPU as ANGLE names it (a D3D12 adapter, or llvmpipe): headless GL's JS layer answers `RENDERER` with "ANGLE" alone, its native base asks ANGLE. */
function nativeRenderer(context) {
  let base = Object.getPrototypeOf(context);
  while (Object.getPrototypeOf(base) !== Object.prototype) base = Object.getPrototypeOf(base);
  return base.getParameter.call(context, context.RENDERER);
}

/** Mean ms per frame of `YARDSTICK_FS` on `context`, each frame synced by a 1 px read: tells a GPU from a CPU rasterizer. */
function yardstick(context) {
  const program = context.createProgram();
  for (const [type, source] of [[context.VERTEX_SHADER, YARDSTICK_VS], [context.FRAGMENT_SHADER, YARDSTICK_FS]]) {
    const shader = context.createShader(type);
    context.shaderSource(shader, source);
    context.compileShader(shader);
    context.attachShader(program, shader);
  }
  context.linkProgram(program);
  if (!context.getProgramParameter(program, context.LINK_STATUS)) throw new Error(`headless-frame: yardstick shader: ${context.getProgramInfoLog(program)}`);
  context.useProgram(program);
  context.bindBuffer(context.ARRAY_BUFFER, context.createBuffer());
  context.bufferData(context.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), context.STATIC_DRAW);
  context.enableVertexAttribArray(0);
  context.vertexAttribPointer(0, 2, context.FLOAT, false, 0, 0);
  const t = context.getUniformLocation(program, "t");
  const pixel = new Uint8Array(4);
  let start = 0;
  for (let f = 0; f < YARDSTICK_WARM + YARDSTICK_FRAMES; f++) {
    if (f === YARDSTICK_WARM) start = performance.now();
    context.uniform1f(t, f);
    context.drawArrays(context.TRIANGLES, 0, 3);
    context.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, pixel);
  }
  return +((performance.now() - start) / YARDSTICK_FRAMES).toFixed(2);
}
