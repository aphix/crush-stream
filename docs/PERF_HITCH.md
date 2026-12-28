# Race hitching

What makes a frame long in a race, the guards that keep each cause out, and how to measure a hitch. Design pillar:
no hitching ([`DESIGN_PILLARS.md`](DESIGN_PILLARS.md)).

## Measuring

- **Attribute a long frame** by its parts: in the page, `fixedStep` (physics), the race director (`drive` / `collide` /
  `step` / `frame`), `emitHud`, FX updates, `Cinematics.update`, lamp pool, skinning, camera and `renderer.render`; from a
  CDP trace, GC, other main-thread tasks, layout, and the GPU process main thread (`CrGpuMain`). A frame whose own tick is
  short while the GPU process is busy the whole interval is "GPU process".
- **A run** for a hitch table: a fresh browser, 8 cars (7 AI + the player's car on the AI line), 60 s from the start command
  (so the countdown is in it), a CDP trace for every frame over 50 ms. Report p50 / p95 / p99 / max, frames over 33 and
  50 ms, programs linked mid-race, draw calls, and the cause of each frame over 50 ms.
- **A control:** a blank WebGL page in the same browser setup in the same session. On this box (RTX through WSL d3d12) it
  holds 16.7 ms only while the GPU is clocked up; check `nvidia-smi` and compare builds within one session.
- `npm run check:programs -- --url <server>` is the program-link guard (below). For headless physics spikes, time
  `stepWorld` in node.

## Causes and guards

**GPU process.** Frames where the tick is short and the GPU process main thread stays busy (`GLContextEGL::MakeCurrent`,
`SwapBuffers` on the WSL d3d12 path). It follows the host's GPU power state and box load, not the draw-call count. The
`minimal` FX tier is the cheapest path.

**Program links mid-race.** A GPU program linked on first sight, or compiled but never drawn to the real output, costs
75–330 ms through synchronous round trips to the GPU process. Guards:

- **Program warm-up.** `CrashEngine.ready` resolves after boot links every program play can reach: `PostFX.warm` compiles
  the scene for both outputs (canvas and HDR target) plus every post pass and the composite, with a hidden cracked-glass
  stand-in and the debug views (the cars' helpers and the thrown dummies' rig lines and particle spheres) added; the scene is drawn with every mesh shown and unculled through a zero-area scissor, so
  shadow-depth variants link, every uniform location is fetched and every texture uploads. The loop reads input from
  `start()` but only simulates and draws after `ready`.
  The open world makes its people, signs, rooms and litter in its first frame, so the boot runs that frame before the warm-up, drawing nothing and with no time passing (`CrashEngine.layOut`); what
  stands before it is sent to link first (`EngineWarm.linkScene`), so the GPU process works while the page builds. Made after `ready`, they froze the city as the loading screen went: 0.7 s on a
  first visit, 0.12 s with the browser's shader cache filled (desktop, RTX 4080). Now no frame of its first 4 s is over 100 ms there, and the city moves 1.9 s sooner on a first visit and as soon as before on a later one.
  An instanced pool with nothing out (`count` 0: the thrown dummies', the purses') is drawn with one instance in those draws, and
  an idle particle system (sparks, smoke, glass dots: draw range 0) with a triangle's vertices (`EngineWarm.staged`, `fillEmpty`): three issues no draw for none, so its first real draw, the first throw of a page, stalled that
  frame 200-400 ms in Chromium on the host GPU (ANGLE D3D12; native time outside any script in the CPU profile), a frame long
  enough (over 34 ms) to set the walkers' foot locks wrong. A fresh showcase page's first throws now draw no frame over 50 ms
  (a cone, a man, a woman: 125-133 frames in 2.5 s, against 18-22 frames and a 350-400 ms first one).
- New scene content warms where it appears: a race course's art (`buildArt`), new cars (`buildCar`) and the thrown dummies'
  purse pool (it joins the scene once Rapier is in, after boot) queue the same warm-up, so it runs in the setup menu, the
  countdown or the sandbox's first seconds. After boot a warm-up draws only the meshes whose material gained a program.
- Both car finish states warm whatever the tier (`EngineWarm.eachFinish`): plain paint for both outputs, the finish (it
  draws only at `high` and `ultra`) for the HDR target alone, so it has no canvas twin. A tier switch that changes the
  finish queues that warm-up for the meshes in paint made or changed since the last one alone (`EngineWarm.warmFinish`, by
  each paint's program keys), mostly none. Looking up the whole scene's programs instead took
  15-20 ms after every step of Auto (node, the open world with 24 cars). When a switch only compiled them, its first frame drew 6 new programs and took 162–194 ms (`check:programs`, headless ANGLE/GL).
- A scratched car's bumpers draw in trims of their own (`ownTrim`), which key and compile the finish by their own state
  (`asFinishOf`): the shared trim they were cloned from is switched by no draw once every bumper of its colour is a copy, so a
  copy keyed by it kept the finish of the tier it was made at (a finish program for the canvas after a step down, a bare
  bumper at High) and linked that variant on the first frame that drew it.
- Hidden direct children of the scene (a rig, the arena, a pooled car) are parked out of its graph while no warm-up runs
  (`ParkingScene.sync`, once a frame before the draw): the matrix pass and traversals skip them. Every warm-up starts by
  putting them all back (`unparkAll`), so a hidden mode's programs link with the rest.
- A lost WebGL context that the browser gives back (`webglcontextrestored`) has lost every program and GPU object. three
  rebuilds its own state. The engine (`onContextRestored`) re-runs the warm-up, which links and draws the whole scene again.
  It also makes a new `GpuTimer` (the old queries died) and re-bakes the studio environment and Ultra's sky, whose PMREM
  targets lost their contents. Auto's and the detail governor's windows start over: the frames while lost drew nothing.
- Post render targets and the mark map are allocated once and resized in place, so a tier switch allocates nothing, with two
  exceptions: on a desktop a switch between a 1024 mark-map tier (minimal, low) and a 2048 one (high, ultra) reallocates the mark map and
  wipes it, and a canvas resize while a plain tier (off, minimal) is up frees the post targets, so the next switch to a post
  tier reallocates them on its first post frame.
- One material per draw kind: track art gives each draw kind its own copy of a material (`TrackArt.forDraw`) and
  instanced casters their own depth material, so three never re-selects a program between plain and instanced draws.
- `npm run check:programs` plays the sandbox (fleet crash with cracked glass, drive, night / wet, every FX tier but Ultra, every
  scene, debug views), a race on every course, and Auto's one-tier steps mid-race in a sprayed city field. Booted at High,
  that field steps down to Minimal and back up; booted at Low, it climbs to High and drops back. A program is its id with its
  key, so one freed and linked again counts. The check fails if any program links after the boot warm-up (with the purse
  pool's background warm once Rapier is in) or between a race's green light and its end, if a tier switch links a program
  or draws one for the first time inside a frame (it names the programs by key), or if a finish program exists for the canvas.
  It prints each switch's first three frames' draw ms, the programs held per tier and the finish programs by key. Ultra is not
  stepped: its pick links and draws its programs before it switches, a few a step with frames between
  ([`CINEMATIC.md`](CINEMATIC.md)).

**The `minimal` tier** (the default, `INITIAL_HUD.fxTier`; `?fx=` sets it) renders straight to the canvas: no HDR target,
bloom, grade, vignette, grain or blur. It keeps every effect that needs no post (tyre marks, tyre smoke, slip sparks, shake,
FOV kick, hit-stop, crash-cam cuts) and draws sparks and glass plain. Order `off < minimal < low < high < ultra`; `off` also drops
marks, smoke, hit-stop and crash cam.

**Distance detail** (`present/car-detail.ts`, `DetailGovernor`): past a car's rung its small non-shadow parts leave the
camera's layer and only the body draws ([`CINEMATIC.md`](CINEMATIC.md)).

**Crash path warm-up.** `warmCrashPath` (`engine/crash-warm.ts`) crashes a pile of five fleet cars (sedan, hatchback, wagon, pickup, monster; built as a race builds
them: class, generalised fields, glass callback) on a scratch scene during the boot warm-up, through `stepWorld`, `settleStep` and
`updateSkin`, then draws each car's dents once at the boot's tier onto a mask no paint samples (`warmDents`), so V8 has compiled and typed the crash path before the first real crash. Cold, a race's first pile-up was one 37-49 ms step
(176 deopts on branches no warm-up had run, ~200 functions compiled mid-step); the skin write is what carries most of the benefit.
The Vitest app project turns it off (`CRASH_WARM=off`, `crashWarmWanted`: one engine boot per file); `engine/crash-warm.test.ts` runs it directly and checks that the pile crashes every car and leaves the next crash (poses, masses, skinned body) bit-identical. Coupe and police cars are not in the pile: each added 0.2-0.5 s at boot.

### GC during races

Race GC pauses (30–64 ms) are driven by physics allocation. `contact/physics-alloc.test.ts` bounds the bytes a warmed 24-car pile-up allocates per frame (read as V8's sampling heap profiler sees them, dead objects included, through `kernel/alloc-sample.test-util.ts`: a heap-size delta moves with where a scavenge falls and with whether V8 has optimized the code yet),
and the hot-path rules ([`ARCHITECTURE.md`](ARCHITECTURE.md) H1–H4) keep per-step code allocation-free.
Measure allocation with the sampling heap profiler, including objects already collected.

**Not causes** (measured per frame): HUD React, FX emitters, tyre marks, lamp lights, skinning, texture uploads.
