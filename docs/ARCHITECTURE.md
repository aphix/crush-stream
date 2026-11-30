# Architecture and structural rules

How `src/` is cut into bounded contexts, which way dependencies may point, how a frame runs, and the rules that keep the
structure honest as the game grows. The game is meant to be *correctly wobbly*: these rules govern structure, layering,
ownership and test correctness. They never pin a physics number, a feel, or an experiment (section 7).

Every rule that can be counted has a check in `scripts/check-boundaries.mjs`. A check prints a count; **a non-zero count is a
defect to fix, never a baseline to allow.** Until a check reaches 0 it is held by a ratchet: `scripts/boundary-caps.json` caps
every count at its value when the cap was set, `npm run check:boundaries` fails when a count rises above its cap, and the commit
that lowers a count lowers its cap. C8 (size) is report-only.

```
node scripts/check-boundaries.mjs            # one count per check, exit 1 if any is non-zero
node scripts/check-boundaries.mjs --list     # every violation as file:line
npm run check:boundaries                     # ratchet: exit 1 only if a count rises above scripts/boundary-caps.json
node scripts/dup-scan.mjs [--renamed]        # clone report on stdout
```

## 1. Bounded contexts and the layer DAG

Each context is one folder, `src/game/<context>/`. A production file may import its own context or a context on a
**strictly lower** layer. Type-only imports count: they couple the same way. `platform` (`src/lib`) is reachable only from
`net` and `ui`.

```mermaid
flowchart BT
  kernel["L0 kernel"] --> world["L1 world"] --> deform["L2 deform"] --> vehicle["L3 vehicle"] --> contact["L4 contact"]
  contact --> scenes["L5 scenes"] --> ai["L6 ai"] --> match["L7 match"]
  match --> present["L8 present"]
  match --> net["L8 net"]
  present --> hud["L9 hud"]
  net --> hud
  hud --> engine["L10 engine"] --> ui["L11 ui"]
  platform["platform (src/lib)"] -.-> net
  platform -.-> ui
```

(Arrows point from the lower layer up to the layers allowed to use it.)

| L | context | owns | main entry points |
|---|---|---|---|
| 0 | **kernel** | number-only hot kernels and rig tables: `physics-core.js`, `shape-match-core.js` (typed by `.d.ts`), `rig-spec.ts`, `rapier.ts` (the one Rapier loader) | `CRASH`, `crushStroke`, `CAGES`, `MASS_SPECS`, `loadRapier` |
| 1 | **world** | ground, surfaces, track data and courses (`world/tracks/*.json`), the props placed on them and the scenery service that dresses them (`scenery.ts`) | `Ground`, `activeGround`, `setGround`, `SURFACES`, `Track`, `placeProps`, `placeCourse`, `placeScenery` |
| 2 | **deform** | masses, clusters, cages, skin, load crush, the WASM skin kernel | `StreamedDeformation` (layers `deform-rig` → `deform-hit` → `deform-state` → `deform-contact` → `deform-solve`) |
| 3 | **vehicle** | the car, body styles, classes, parts, glass, lamps, drive and input | `DeformableCar` (layers `car-core` → `car-parts` → `car`), `CLASSES`, `HANDLING`, `applyDrive`, `DriverSeat` |
| 4 | **contact** | car-car, car-wall, car-prop and striker contact | `physicsSlice`, `satCars`, `resolveCarPair`, `partContactPair` |
| 5 | **scenes** | rigs and props that act on cars, one file per rig | `layoutFleet`, `FleetRamps`, `Corkscrew`, `CompactorRig`, `PistonRig`, `DoorRig`, `StackRig`, `RangeRun`, `JerseyBarrier`, `LawnGuard` |
| 6 | **ai** | drivers: derby, race, traffic, police, Survival hunters | `DerbyBrain`, `RaceBrain`, `TrafficBrain`, `PoliceBrain`, `HunterBrain` |
| 7 | **match** | rules, scoring, campaigns, the crash phase machine | `DerbyMatch`, `RaceSession`, `Campaign`, `AutoWatch`, `CrashPhase` |
| 8 | **present** | FX, camera, cinematics, post, marks, world art, ragdolls, audio | `ChaseCamera`, `Cinematics`, `PostFX`, `TrackArt`, `RagdollSystem`, `Witness`, `SceneFade`, `GameAudio` (one AudioContext, the busses, the listener riding the camera) |
| 8 | **net** | replication over WebRTC | `NetPlay`, the codecs, `NetTransport`, `findMatch` |
| 9 | **hud** | the read model the UI renders | `HudStore`, `CrashHudState`, `KNOB_RANGES`, `INITIAL_HUD`, the share URL |
| 10 | **engine** | orchestration and the frame loop | `CrashEngine` (the only public entry), `RaceDirector` |
| 11 | **ui** | React shell and HUD: `src/components/**`, `src/routes/**`, `src/router.tsx` | `crash-lab.tsx` |
| - | **platform** | template server/client helpers: `src/lib/**` | `P2PRoom`, signaling, `qr`, `cn` |

Deploy (`deploy/`, `scripts/` build helpers, `kernels/`, `migrations/`) sits outside `src/` and is not part of the DAG.

## 2. Boundary rules

- **B1.** Every production file under `src/` belongs to exactly one context (its folder). *Check C0.*
- **B2.** Imports follow the DAG: own context or strictly lower layer; `platform` only from `net`/`ui`; production never imports
  a `*.test.ts`, `*.test-util.ts` or `test-support.ts`. A lateral or upward need means a type or function is in the wrong
  context: move it down, do not add an exception. *Check C1.*
- **B3.** No import cycles between production files (value imports). *Check C2.*
- **B4.** Kernels (`*-core.js`) import nothing but another pure kernel core (`./physics-core.js`, which imports nothing) and never name `THREE`. They take numbers and typed arrays. *Check C3.*
- **B5.** Rule and data contexts (`kernel`, `world`, `ai`, `match`, `hud`, `net`) never name a scene-graph class (meshes,
  materials, geometries, lights, textures, cameras, groups). THREE maths types (`Vector3`, `Quaternion`, curves) are fine.
  *Check C4.*
- **B6.** An export exists because another production file imports it. Symbols used only in their own file are not exported;
  API only tests use lives in a `*.test-util.ts` beside the suite. *Check C5.*
- **B7.** No `implements` in `src/game` (tests included): it only re-declares a shape and lets each class re-implement the
  same logic. A family of classes extends one base class that holds what they share (`CopBrain`, `NetTransport`,
  `RigLayer`). *Check C11*, cap 0: no `implements` remains.

## 3. Construction and ownership

- **O1.** `CrashEngine` is the single composition root: it constructs the cars, rigs, directors, `NetPlay`, FX systems and
  camera, and hands each one what it needs. No other production module constructs another context's top-level object
  (tests may build any object directly).
- **O2.** No module-level mutable state. World state hangs off an object the engine owns, so a second engine, a replay or a
  test never inherits it. Module-scope `const` scratch vectors are fine (rule H3), and so is a lazily built constant behind
  `scalar.ts` `once`. *Check C10* (module-level `let`/`var`). The one accepted row is `ground.ts`'s active ground, a
  scene-scoped singleton read from every per-mass loop; one world steps per process, and its writers are the scene reset and
  the race director (O3).
- **O3.** One writer per piece of state: the context that owns a value is the only one that assigns it. Other contexts read it
  through the owner's API.
- **O4.** Whoever creates a GPU resource (geometry, material, texture, render target) disposes it, in the same file. Shared
  resources are marked shared at creation and disposed by their creator; `renderer.info.memory` stays flat across resets and
  scene switches.
- **O5.** Copies of production behaviour are not allowed anywhere, tests included: a test that needs the step, a contact rule
  or a formula imports it (see T1). One job, one implementation.

## 4. Hot path

- **H1.** The per-frame entry points and the per-pair/per-slice queries they call (`HOT` in the script: `tickInner`,
  `fixedStep`, `stepWorld`, `syncPose`, `updateSkin`, `stepStructure`, `physicsSlice`, `resolveCarPair`,
  `applyDrive`, the AI `think`s, `DerbyMatch.step`, …) allocate nothing: no `new`, no `.clone()`, no array or object literal,
  no closure, no `.push`. Results go into caller-owned `out` objects. *Check C6.*
- **H2.** Per-particle, per-vertex and per-hull data live in typed arrays or preallocated objects sized at construction;
  growth happens only on a cold path (spawn, rig change).
- **H3.** Scratch objects are module- or instance-scope `const`s named `_x`, used within one call and never returned.
- **H4.** Inside per-step and per-frame functions: indexed `for` loops, no `try`/`catch`, `arguments`, recursion or
  `for…of`, monomorphic shapes. A hot loop moves into a plain-JS `*-core.js` kernel (typed by a sibling `.d.ts`) only when
  `npm run bench` shows the TypeScript build costing time.

## 5. Tests

- **T1.** Tests drive the production entry points: the engine's own step (`stepWorld`, `engine/world-step.ts`), the phase
  machine (`match/phase.ts`), the real rig, the real contact rule. A harness may assemble a scene but never re-implements
  the loop or a rule.
- **T2.** Fail before you pass: a new behaviour test is seen red once, by breaking the production line it covers.
- **T3.** Assert behaviour the player sees (crush metres, kill speeds, who wins, laps, what a client renders), not wiring,
  forwarding, copies of a constant or source text. Test text reads given / when / then in behaviour terms; cases of the
  same shape are one flat table.
- **T4.** Never deep-compare two computed values (`deepEqual`, `deepStrictEqual`, `notDeep*`): on large float arrays the
  failure diff alone can exhaust memory. Buffers and replays are compared by first mismatch index plus max |diff|
  (`assertSameNumbers`) or by a hash (`assertSameDigest`). *Check C9.*
- **T5.** Deterministic: fixed `dt`, seeded randomness in anything a test measures, no wall-clock reads in the sim. An
  intermittent red is an undiagnosed bug.
- **T6.** Bounded: traces and per-frame captures use ring buffers or fixed caps; every test, probe and sweep runs under a
  memory cap so a runaway dies alone.

Runner: Vitest 5 (`vitest.config.ts`), with Node's own module loader (`experimental.viteModuleRunner: false`: Node runs the TypeScript as is, no Vite transform) and one forked process per test file. Every process imports
`scripts/test-setup.mjs` first: the WASM skin kernel is loaded, so headless engines and cars skin as the browser does, and a failing assert on big values
gets a bounded message (`scripts/assert-guard.mjs`; `docs/TOOLCHAIN.md`, test memory guards). The JS skin it replaces is checked
against it by `npm run test:parity` (`deform/skin-kernel.parity.ts`, the `parity` project: no kernel loaded, a process per file), which `test:app` queues first in its pool, and the run is cancelled if that fails.
A test process that writes to stderr fails the run (`scripts/test-reporter.mjs`, which also prints the slowest files). A row that states an open problem is a
`todoRow(name, reason, fn)` (`kernel/todo-row.test-util.ts`): listed with its reason and not run; `npm run test:todos` runs those bodies and reports green or skipped-with-the-failed-assertion, never failing the run. `npm run test:app` runs the game and
multiplayer suites. Each test stages the moment it claims (cars placed at the poses, speeds and states it needs; no full race,
derby or Survival run, no seed sweep hoping the event happens). Long AI-driven runs that watch a whole field for anything going wrong (stuck cars, false ejections)
are `*.ai-long-run.ts` files, run by `npm run test:ai-long-run` and never by the gate; each one that names a failure has a fast targeted test pinning its mechanism. Harnesses: `contact/crash-scenarios.test-util.ts` (headless crash
scenarios at the engine's slices), `scenes/contact-parity.test-util.ts` (striker vs car), `world/race-world.test-util.ts`
(the whole race stack headless), `vehicle/test-support.ts` (`forModes`, `DT`).
A run that two rows stage the same way is made once: `runWall` and `runPair` keep their runs by arguments (on the flat ground with nothing armed, no caller's car; frozen, so a row that writes one throws; `fresh: true` for a row that proves a rerun reproduces it), and `kernel/shared-run.test-util.ts` gives a file's own helpers `memoRun` (a plain-number result kept by arguments) and `Handoff` (a run the first row `keep`s and the second `take`s, so the cars it holds go with the second row).

## 6. Tuning knobs

- **K1.** A knob is a named value: a row in a data table (`rig-spec.ts`, `vehicle-classes.ts` `CLASSES`, `physics-core.js`
  `CRASH`/`TRANSFER`, `world/catalog.ts` `SURFACES`, `hud-store.ts` `KNOB_RANGES`) or a module `const`. Inline magic numbers in
  sim code are promoted when touched.
- **K2.** Every knob carries a comment saying where the number comes from: a source (paper, standard, real-world figure, doc
  section) or a measurement (test, sweep cell, probe, A/B). "Guessed, feels right" is a valid source while the knob is being
  tuned; it says so. *Check C7.*
- **K3.** Knobs the player can move go through `KNOB_RANGES` with defaults in `INITIAL_HUD`; `knob-defaults.test.ts` pins the
  calibrated defaults.
- **K4.** A sim step or frame rate is written once, in a `constants.ts`, and every other site imports it and writes `1 / QUIET_HZ`:
  `FINE_HZ`, `SLICES_PER_STEP` and `FRAME_HZ` in `kernel/constants.ts` (the quiet step, `QUIET_HZ`, is `FINE_HZ / SLICES_PER_STEP`), or a
  named rate beside the knob it tunes. What follows from a rate (a slice count, a threshold, a label, a phase grid) is computed from
  it in code, never retyped as a second number. Tests and test-utils obey it too. *Check C13.*

## 7. Wobbly allowances (explicitly allowed)

- **W1. Tuning values change freely.** Moving a knob needs its K2 comment updated and the covering suite re-run.
- **W2. Experiment flags.** A named boolean or enum with a documented default may keep two behaviours side by side while an
  A/B runs. Both paths compile and are exercised; the loser is deleted when the A/B decides.
- **W3. Pooled outcome bars.** Game outcomes and pacing over seeded runs may be pooled ("≥ N of M heats have a winner within
  T"). Physics rules (spin ceilings, zips, sinking, penetration, ramp contact) hold on every run.
- **W4. Visual cheats.** Effects, camera and lighting may ignore physics ([`DESIGN_PILLARS.md`](DESIGN_PILLARS.md) 1). The cheat lives in
  `present`, never in a sim context.
- **W5. Table rows look alike.** Repeated rows in data tables are not duplication.
  `src/game/vehicle/car-styles/` is one such table, a car per file: C13 skips a value only those files repeat.

## 8. Size

- **S1.** Production files ≤ 800 lines, functions ≤ 150 lines. *Check C8*, report-only. Tests are not counted. It reports 20 rows. The hot-path solvers
  among them stay whole on purpose: splitting them would cut a hot loop or a kernel paired with its WASM build, and a
  split is judged on measured inlining, not line count (`car-air.ts` `solveRows` and `stepFree`, `cage-mesh.ts` `decimate`,
  `streamed-deform.ts` `skin`, `kernel/shape-match-core.js`, mirrored by the skin kernel). The rest are docketed for a split pass.
  Files over 800 lines: `engine-core`, `engine-input`, `engine-race-field`, `engine-record`, `engine`, `session`, `engine-ragdoll`,
  `car-core`, `car-parts`, `car`, `surfaces`, `shape-match-core.js`. Functions over 150 lines: `streamed-deform` `skin`,
  `world-step` `stepWorld`, `reel-codec` `readClip`, `track-ground` `buildTerrain`, `cage-mesh` `decimate`, `car-air` `solveRows` and `stepFree`,
  `car-drive` `applyDrive`.

## 9. Code map

**Engine.** `CrashEngine` is one class in layers, each extending the one before: `engine-core` (state, car roster, shared
queries) → `engine-warm` (shader warm-up, skin kernel) → `engine-hud` (`emitHud`) → `engine-derby` (derby on / off, its netplay
mirror) → `engine-scenes` (scene picker, fade, reset, derby step) → `engine-rigs` (press, pistons, doors) → `engine-input` (keys, pad, HUD commands, `advance`) → `engine-reel`
(crash highlights) → `engine-share` (the `#` URL) → `engine.ts`. `window.__crush` is the live engine (benches and probes).
A race runs through `RaceDirector` (`engine-race.ts`) over `RaceHudLayer` (`engine-race-hud.ts`: HUD read model, next-course flow, setup menu), `RaceWatch` (`engine-race-watch.ts`) and `RaceField` (`engine-race-field.ts`).

**Open world.** `OpenWorldDirector` (`engine-openworld.ts`, held by `CrashEngine`) makes the neighbourhood's crowd (`ai/civilians`: a brain in a Web Worker with the main thread's own mirror, `CivilianCrowd`) while the open world's course is up, steps it in `fixedStep` (host and solo) or by the host's clock (a client), hands it to the drawing each frame, and is the crowd's end of the crowd message. See [`OPEN_WORLD`](OPEN_WORLD.md).

**Frame** (`CrashEngine.tickInner`, wall `dt` ≤ 0.1 s):

```
pollInput → stepSceneFade → fxFrame
if playing:  simDt = wallDt × timeScale × cine.timeWarp
             SimPacer.run: whole fixedSteps of physicsSlice(cars) against an 8 ms budget (sim-pace.ts): 1/80 s, 80 per second,
                          1/240 s while a crush window is open
               fixedStep: race.drive / applyDrive (seat, derby AI, net peers) → stepWorld (1–8 slices, one when quiet; a step in contact
                          is cut at the 1/240 s floor, 3 slices of exactly 1/240 s at 1/80 s; each: integrate, pair + part contact, SAT passes,
                          stepStructure, clips) → ejections → race.step → cinematic trigger → open world's crowd step
             stepEdge → scheduleSkins (Witness: off-camera cars defer, small ones stride) → updateSkin
             updatePhase → rigs → FX, ragdolls, smoke, trace → stepDerby → seat.step → cine.update
always:      net.frame → PoseBlend.present (bodies, loose parts, attached parts and the crush skin drawn at the frame's time between
             the last two sim states) → race.frame → updateCamera → open world's frame (a client's crowd step, the drawn crowd, the look-at text) → flushVisibleSkins → paintScratches.frame (wear masks of the
             drawn cars: R when the stroke list moved, G dents when a crushed skin moved, each car at most every 0.25 s, one car a frame; then `flush` sends the changed rows to the GPU) → detail / lamps → audio frame
             (audio on) → cine.render → PoseBlend.restore (the sim's own poses and skin back) → emitHud every 0.05–0.12 s
             The thrown drivers' world (`RagdollRemote` ↔ `ragdoll-worker.ts`, a module Web Worker, race courses only) is posted its
             frame in the `ragdolls` step above and answers a frame or two later; the sim holds a frame (`RagdollSystem.waiting`) until the
             answer it is to hear (panes struck, cars wanted) is in, so that feedback lands at a fixed step. See docs/CINEMATIC.md.
            The sim's torn parts and popped wheels ride each frame to that world too, with their velocity and mass (`recordLoose`,
            `ragdoll-loose.ts`, `LooseProxies`). Near a live dummy, one slower than 1 m/s is a solid box or disk put at its pose with no
            speed of its own, so a dummy can't pass through it. A faster one is swept along its path, and its first touch of a dummy is the
            showcase press (`strikeAt`) at the point it lands, its push the part's momentum over the struck part's mass. A walker it knocks
            down (`knocksDown`, the one law for every striker) goes limp as the press makes him. One way: he never pushes it back.
```

**Epicenter activation** (`deform/epicenter.ts`, `deform/deform-freeze.ts`; Debug panel group Epicenter and the Activation Whole | Epicenter row under Solver, both on `epi.on`; share-URL keys `epi.*`, default on = `epicenter`; `epi.on=0` is `whole`). With `epi.on` a crashed car whose quiet time has reached `epi.relockHold` (0.35 s, the contact window) is *frozen* at the end of the slice: `stepWorld` skips its `stepStructure` and `syncPose` (`DeformFreeze.stepFrozen`: the clock and the rigid velocity field, one pass), `Car.integrateFrozen` runs its rigid step on the centre of mass and inertia cached at the freeze and places its masses from its frame, and `applyDrive` turns the body only. Anything that writes a mass or restarts the contact clock calls `DeformRig.thaw` first (`epi.frozenCheck` asserts none was missed). It is a cost cut, not a model change: the cage is already rigid once the window is over (`rideBody`), so a frozen wreck differs from `whole` by the seat step and clamp relaxation it skips (a few millimetres; `contact/epicenter-equivalence.test.ts` bounds them). A clip records the knobs (`HighlightClip.epicenter`) and a replay runs under them. Phase A (8 scenes, the owner's fleet traces, the piston matrix of five classes x eight pistons) found no radius that leaves a part of the struck car alone, so there is no spatial ring: the epicenter is the whole car, in time.

`Witness` (`present/witness.ts`) is the one "could the camera see this?" test behind every cosmetic skip (skins, sparks,
debris, smoke). It never gates the sim, audio or marks. A wreck's tyre hold (`TyreSkin.hold`) waits while only a wheel's move asks it and no camera sees the car: it is off every camera (stride 0), or wholly behind
a solid (`CarCover`: every sight line, `spectate-cam.ts`' `sightLine` over the thick solids, to its sphere's centre, top and sides is blocked; a hidden verdict holds only while the eye and car stay put, and a camera cut or a test-budget gap
leaves every car visible). `flushVisibleSkins` lays the lift (`settleHold`) after the camera update, before a car in view is drawn. A car in view always holds every frame: its lift is not a bounded function of the wheel's move (a 2 mm move has lifted a skin 100 mm).
Which car is hidden differs per client and per replay viewer, so a hold a hidden car still owes must never reach the sim: anything sim that reads the drawn body or bonnet skin lays it first (`layOwedHold`: a part tearing off, `detachPart`, and a panel's first hinge, `openPanel`, whose shells and loose shapes are copied off the skin), a reset or a net/replay restore drops it (`TyreSkin.rewritten`: the lift was noted on the old skin), and the podium's copy lays it (`CarDamage.readDrawn`). A new reader of the drawn skins calls `layOwedHold` before it reads.

**Ground cover** (`present/foliage-poof.ts`, `present/prefabs-foliage.ts`). Bushes and flower beds (`PREFAB.bush`, `PREFAB.flowers`, `body: "none"`, no shadow) are drawn props that vanish in a puff of leaves when a car drives through them: `RaceDirector.foliageFrame` (every fx frame of a race, after the cars are posed, so a clip's replay runs it too) hands the live cars to `FoliagePoof.frame`, which looks each car up (above 2 m/s, on its deck level) in a hashed 4 m grid of the plants and hides every plant its footprint is on (`PropTumble.hide`: scaled to nothing where it stands) and throws that plant's leaves in its tint (`foliageTint`, a pure function of the placement index, as `TrackArt.tint` draws it). Present only: nothing reads it back, so no `REPLAY_VERSION`; which plants go is a function of the cars' poses alone, so a replay's cars puff the same ones. `clearTransients` (`Transients.foliage`) puts every plant back and empties the leaves at a scene clear, a race start and each clip's start. A frame allocates nothing and tests only the plants in the grid cells under the cars' footprints.

**Scenery assets** (`present/scenery-assets-art.ts`, `present/scenery-atlas/`). The generated sprites (`public/scenery/<family>-*.webp`, packed by `scripts/sprite-pack.mjs`) are drawn by eight generic prefabs, one per way of drawing (`asset-card`, `asset-cross`, `asset-standee` and `asset-cross-solid` the solid ones, `asset-decal`, `asset-tile`, `asset-box`, `asset-box-solid`), so the scenery budget counts a draw per kind (a solid card, cross or box draws with its plain kind's mesh), family and asset draw cell (`ASSET_DRAW_CELL`, 8192 m: one draw a kind and family on a course, `world/scenery-assets/draw-group.ts`) and not one per asset. A placement's `asset` picks its row (`world/scenery-assets`) and its cell of the family's atlas: `PropTumble` gives a group of asset placements its own copy of the unit geometry with two per-instance attributes, `assetRect` (the cell's rect, v turned to run up the picture) and `assetFit` (a solid sprite is drawn `1 / core` wider than its collider), and the family material's shader (`vMapUv = assetRect.xy + uv * assetRect.zw`) samples that cell, so a draw needs no uniform per asset. One material per family is made, and its atlas fetched, the first time it is read; the full atlas and the relief normal map belong to the finish tiers on a desktop (`reliefForTier`, handed to `TrackArt`), the half-size atlas to the rest. A decal wears a blended copy of the material at the ground stack's decal level. Plant assets (`body: "poof"`) go through `FoliagePoof` as the bushes do, their leaves the cell's mean colour (`assetLeafTint`); cards, crosses, decals and tiles cast no shadow, boxes and the solid kinds do.

**Audio** (`present/game-audio.ts`, one `AudioContext`). `GameAudio.frame` is the only per-frame seam; it runs after the lamps, when
the camera (which carries the three `AudioListener`) has its matrix for the frame, and only with audio on. Engine voices are a
fixed pool built at unlock (6 on a desktop, 3 on a phone, `?voices=N` overrides): `VoicePool` seats the priority car (the reel's
focus car, else the followed one) and then the nearest cars within 70 m (a car that holds a voice keeps it out to 77 m), and a held car is displaced only by one at least 30%
closer once its slot has held it 0.75 s, so slots never swap as ranks cross. A slot that changes car fades out, swaps in its
generator for the new tuning, and fades in; it never cuts. The engine model is a Rust kernel (`kernels/engine`, a port of
the upstream generator): a voice owns all the memory it will use from the moment the worklet makes it, so a class change or a crash only rewrites
numbers in it (`kernels/motor/motor-processor.js`; `motor-heap.test.ts` holds the kernel's memory flat over 20 000 re-tunes and part changes). The music bus is the slider (at most 0.6) ducked under the player's engine and a
crash. The soundtrack (`present/music.ts`) is one streaming `<audio>` element fed by the music folder's `manifest.json`
(`present/music-manifest.ts`, zod-validated; [`DEPLOY.md`](DEPLOY.md), "Music"); no manifest means silence. Audio reads cars and never writes them.
Gain staging (`audio-mix.ts`, `motor-tone.ts`): a voice is the generator's three channels summed and scaled by
`MOTOR_OUTPUT_GAIN`, never clipped (the sum swings to +-9, so the scale keeps every class, stage and rev under -6 dBFS and a redline near
-12 dBFS; `motor-level.test.ts` renders the real worklet to prove it). The panner is `inverse`, refDistance 6 (the chase camera's
distance, so the player's car is at unity), rolloff 2. The engine bus is the slider x1 (default 0.25) into the master chain: a 2:1 glue
compressor, a peak limiter and a -1 dBFS ceiling (`MASTER_GLUE`, `MASTER_LIMITER`, `ceilingCurve`); the music bus (slider at most 0.6, default 0.15, x0.5 trim) shares the master.
Five buses reach the master: engines (voices and tyres, the Engines slider, the slow-mo lowpass), music (its slider), and three fixed-trim buses, hits (`HitSound`, 0.42), ambient (`AmbientBed`, 0.5) and ui (`UiSound`, 0.7), each also
sending (0.3, 0.06, 0.12) into the one shared reverb (`REVERB`: a seeded 0.9 s stereo impulse, one convolver, wet 0.5). A crash ducks the music (-6 dB) and the ambience (-4.5 dB) by its impulse (`CrashDuck`: nothing under 4 m/s closing, full from 40,
held 0.45 s, released with 0.35 s time constant), and the hit bus admits at most 10 voices (6 on a phone) and the UI bus 2 (`VoiceBudget`: a harder voice displaces the weakest only at 1.5x its priority). `engine/engine-audio-feed.ts` turns what
the sim reports into hits and scrapes: car pairs (steel on steel, glass when a pane broke that frame), course walls and props by their catalog material (`RaceHost.heard`), the jersey slab, the ground (a landing or slam by the jump in upward speed, rubber
on the surface under it, or steel when not on its wheels), a roof-down slide as a scrape, panes cracking and shattering; at most 6 hits play a frame and 3 scrapes sound at once. The ambient bed is set each frame from the scene (`engine-audio-cues.ts`: place, hour, speed, tunnel
or room), and `UiCues` raise the countdown, go, finish, wrecked and weapon-equip sounds. `scripts/render-audio-mix.mjs` renders the mix offline (no browser) for listening and levels.
The focus car's tyres (`TyreSound`, `present/tyre-sound.ts`; `TYRE` and the pure `squealLevel`, `squealHz`, `thudGain` in `audio-mix.ts`) run through the engine bus, so the Engines slider, the pause fade and the slow-mo lowpass carry them,
and `GameAudio.frame` hands them the priority car (nothing for any other car). Squeal: one 2 s noise buffer, looped, through a bandpass (Q 3, 1 kHz at a standstill to 2.5 kHz at 40 m/s, wobbled +-70 cents at 6 Hz) and a gain
(at most 0.06, time constant 25 ms, so 95% in 75 ms) set every 1/30 s from `drive.slide` (drift or sideways slip: from 0.3, full at 0.9, gated by ground speed 2-8 m/s), `drive.lock` and `drive.spin` (x0.8 each); none with every wheel off the ground.
Measured muted in a browser (handbrake slide, then a hard stop, sedan, Engines at 0.25): the squeal's RMS sits 5 dB under the engine's in a slide and 10 dB under it braking hard. Thud: a 60 to 35 Hz sine over 0.25 s plus a short 400 Hz lowpassed burst of the same noise, at 0.015 per m/s of
fall (at most 0.2), on each landing. A landing is `LandingWatch` (`present/landing.ts`), which the chase camera's wobble reads too, so the two cannot disagree: four wheels down within 0.3 s of a flight of at least 0.3 s whose fastest fall passed `LANDING.fall` (5 m/s, the camera's "Fall" knob);
the reported fall is that fastest speed, because the touchdown has eaten most of the last frame's (a nose-first landing takes the wheels down over a few frames). Audio imports `landing.ts`, never the camera.
The race menus (setup, pause) carry the Sound, Music and Engines rows, since their modal covers the settings panel; they and the settings panel's Audio section build their controls from the same `audioLevels` (`hud/audio-levels.ts`), so there is one audio on/off setting.
Engine loudness (`engine-law.ts`): a voice's level follows how a real car's audible level moves with load and revs (BMW M5 Active Sound
Design: load is the dominant control). `engineLawDb(rpmFrac, load)` is the target in dB under a redline at full load (which keeps the
voice's -12 dBFS peak at `MOTOR_OUTPUT_GAIN`): 3.3 dB per doubling of rpm, plus the M5's load curve (flat under 0.15, 8 of 22 dB at half
load, the rest at 1) scaled to an 8 dB coast-to-wide-open span, so idle coast sits 18 dB under redline wide open (real cars span ~30 dB; at the default slider that left idle inaudible). The kernel's own
level wanders +-4 dB with rpm and follows the engine load (it scales each ignition and the intake noise), so `NATURAL_DB` holds each class's measured RMS at the loads 0, 0.25, 0.5, 0.75 and 1 on a 33-point rev grid (`naturalDb` interpolates by load)
(`motor-level.test-util.ts` renders it) and `engineLawGain` is law minus natural: the combined output follows the law, and a redline at
full load gets gain 1. `MotorSound.driveVoice` aims each voice's fade gain at `MOTOR_OUTPUT_GAIN x engineLawGain` every tick, with the load
eased by `easeLoad` (0.1 s attack, 0.3 s release time constants); a re-tune dip (a class change under a live voice) is a share of that level and holds the per-tick level off while it lasts.
The engine as its parts (`kernels/engine/src/lib.rs`, Rust to WASM by `npm run build:engine`, embedded in the worklet by `npm run build:motor`): the upstream generator's
physical model (a cylinder waveguide excited by piston motion and an ignition pulse, intake and exhaust valves that modulate the reflections, intake,
exhaust and extractor waveguides, a pipe, a muffler of parallel waveguides, an outlet) with what the upstream build could not do. Load scales each
ignition and the intake noise (a step in dB from a floor at no load to 1 at full); every cylinder has its firing time in the 720-degree cycle and its
bank, each bank its own collector, muffler and outlet, the second outlet heard 1.1 ms after the first on the cross-plane V8 (a shared muffler summed the banks' pulses before the outlet, where a cross-plane V8's uneven bank pulses add up to an even train and their half orders cancel) (inline four even; V6 even on two banks; the cross-plane V8 fires L R R L R L L R, so a bank's
pulses are uneven: the burble); at idle the cylinders fire unevenly (a fixed imbalance and a variation each cycle, fading with load: the glug); the
block is a resonance every firing strikes (its pitch and ring per class; its strikes weaken over a roll-off rpm where a class has one; a strike is weaker by a pattern over the cylinders at every load (the first order on an eight, which leaves the cycle's own lines to a dead cylinder) and by a second pattern scaled by the load (crank orders 0.5 and 1, rpm/120 and rpm/60 Hz: the low end of a revving engine, where the body rings at 20-100 Hz at every speed); no healthy cylinder strikes under 0.6 of the strongest at idle, or the engine would lope at the cycle rate like a dead one), so a dead cylinder strikes nothing. Each channel has a low-pass (the intake noise's and the block's per class; the outlet's is 2 kHz for every class, so a pegged engine has no harsh top end and the exhaust keeps its mids) and all three a 20 Hz fourth-order high-pass. The layers' limiter treats the kernel's channels as swinging about +-2: a body ring that fills it is clipped into odd harmonics, so the heavy classes' block is kept to a swing that mostly stays under it (under 7 % of samples past 1.2). Parts break while it runs, as numbers
posted to a voice (`PART` in `present/motor-parts.ts`): each cylinder's strength (0 is a real miss in the firing), a misfire chance, the muffler's
silencing (0 is no muffler: the pre-muffler pipe goes straight to the outlet), an exhaust leak, an intake leak (more intake noise and a hiss) and the
block's rattle. `partsOf` maps what the crash left of the car to them, reading it and writing nothing: the drivetrain's health weakens and then drops
cylinders one by one (the first two as far apart in the firing order as they can be) and raises the misfire chance, a crushed or torn front leaks the
intake and rattles the block, a crushed or torn rear opens the muffler and leaks the exhaust; a voice is posted its parts only when one moved by 1/32.
Voice layers (`kernels/motor/motor-layers.js`, built into the worklet after the kernel; per-class tuning `DspTone` in `present/motor-layers.ts`, posted
with the tone message) are only what the model does not do: induction whine and blow-off, off-load pops and burbles, the gear-shift thump and a peak
limiter. Each class's tilt (its `level` times its `gains`: intake, block, outlet) sets the voice's mix and anchors its redline at full load on the old voice's RMS; the layers' gains ride on those tilts (`CLASS_DSP` is written against them), so a pop's or a thump's level as played does not move with the mix. The class table (`motor-tone.ts`) gives each class its layout (sedan and hatch inline fours, police, muscle, truck and monster cross-plane
V8s, SUV a V6), its pipes, its idle lope and its block's thump; `motor-model.test.ts` holds the model to the band targets (load raises the mids by
itself, a dead cylinder shows as missing firings, a muffler worn through is louder and brighter, the firing frequency of each class, the glug's depth at
idle, the redline's top end under the shipped voice's, the outlet's half orders over the same voice on one bank). The heavy classes' 28-65 Hz share is held within 3 dB of the shipped voice's at idle, at mid revs and at the redline (all four), their 150 Hz-1.5 kHz share within 0.5 dB under the shipped voice's at all three and at mid revs no more than 8 dB over it, and every class's played RMS within 2 dB of the shipped voice's at all three (`NATURAL_DB` is re-measured whenever a voice changes, so one redline level holds every rev and load). 1-8-4-3-6-5-7-2 fires a bank 270, 180, 90 and 180 degrees apart (columbuscorvette.com/wp/?page_id=6794). Mix levels (`BUS`, `THUMP` in `present/audio-mix.ts`) are set against the player's engine at full throttle, measured per bus in a served build (fleet, at the wheel): the ambient bed about 17 dB under the engine bus's RMS, UI peaks near the engine's peaks, and every admitted hit adds a low thump (a sine falling 65 to 28 Hz) under HitSound's material layers, which carry almost nothing under 120 Hz. The research behind the hierarchy (engine as the reference, crashes briefly over it, ambience 12-24 dB under) is in `.extraResearch/perplexity/2026-11-28-audio-*.md`; Sony's ASWG-R001 (-24 LKFS home, -18 portable, -1 dBTP) is the loudness target a whole-mix measurement would be held to.

**Car geometry** (`vehicle/car-templates.ts`). What a car draws that depends on its style alone (body, lids, doors, bumpers, panes, the light bar) is built once per style, and each car takes a copy (`ownGeometry`) with its own arrays, index, groups, bounds and `userData`: the skin writes positions and normals, `restoreRest` and the panels read the rest. A template is never drawn or uploaded, so it owns no GPU buffer (O4: a car frees its copy); replacing a field of a style after its build (a test swaps `door` or `drawn`) retires its templates, and nested fields are never edited in place. `car-templates.test.ts` pins every copy equal to a fresh build and untouched by the next car's writes.

**Tether** (a grappling cable, a spike; keys in [`CONTROLS.md`](CONTROLS.md)). `contact/tether.ts` is the sim: `World.tethers` holds at most six cables (`MAX_TETHERS`, `TetherSet`, rows of numbers), each between two anchors, a point of a car's frame or of the world, and `solveTethers` runs after each slice's pair contact pass (`stepWorld`, only while a cable is out; a cable also turns the race's lone-car slices off, though the hook is offered only on foot in the open world, so a race never has one). A cable is a one-sided max-length constraint solved as impulses at the anchors with the bodies' mass and inertia: speculative while slack (no pull, no overshoot), a stretch correction capped at 1 m/s once taut, a retract that reels at 15 m/s under a 30 kN cap, and a snap when the averaged tension passes the strength. Cars and static surfaces only; a wreck takes the pull on its masses without spin. `engine/engine-tether.ts` (`TetherDirector`) aims with one ray from the camera's centre at the first drawn surface it touches (a car's body at that point of its frame, any static mesh at the world point, as the garage's spray and the showcase's shove pick), fires and cuts; `present/tether-art.ts` draws the cables and the reticle. Nothing is recorded: `CrashRecorder.tethered` keeps a clip that holds a cable-out step from being filed, and a replay would need the cable's events recorded (and `REPLAY_VERSION`), a netplay client the cables on the wire (`NET_VERSION`).

**Scenes** (`scenes/scene-id.ts` `SCENE_IDS`, one at a time via `setScene`): fleet (default, with the barrier, ramp balls
and jump ramps as props), press, pistons, doors, corkscrew, stack, derby, race, range, survival. A pick fades through the
cel look and black (`SceneFade`); `__crush.fadeScenes = false` skips it for probes. Keys: [`CONTROLS.md`](CONTROLS.md).

**HUD.** `CrashEngine.emitHud` → `HudStore.publish(snapshot)` → `useSyncExternalStore` in `crash-lab.tsx` → `components/hud*.tsx`.
The HUD calls engine setters and `raceCommand(cmd)`; it never touches sim state.

**Kernels.** `kernel/physics-core.js` and `kernel/shape-match-core.js` are plain JS with `.d.ts` types (TypeScript's emit
was several times slower on these loops). `deform/skin-kernel.wasm` is the skin and normals loop, the tyre hold's sag pass and the cage fit's plan raster and plan field (`vehicle/cage-kernel.ts`), built from
`kernels/skin/` by `npm run build:kernel` and committed; the JS skin and the JS hold stay the reference and the fallback. The skin tables' `skinN` byte packs a point's cluster count (low 3 bits) with its lever share (the other 5 bits, in 31sts: `deform-rig.ts` `SKIN_LEVER_REACH`), and the JS skin, the kernel, `skinPoints`, the cage's `skinCage` and the reference skinner in `skin.test.ts` all read both the same way.

**Material registry** (`kernel/material-ids.ts`, no imports). The one integer registry of every distinct material the game draws (and later hears): `MATERIALS` is a table of rows `[name, family, role]`, and `MAT.NAME` is a row's index. Ids are append-only: never reorder a row and never reuse an id, because they are written into geometry (and later into saved data). Ids 0-13 are the legacy 14 shading families (`GENERIC` ... `INTERIOR`), the rows `vehicle/material-class.ts` keeps a tune row for. A fine id's family names the tune row it is shaded with, the one its mesh drew with before it had a fine id (mistags kept on purpose), so tagging a mesh never changes a pixel: the shader maps a vertex's id to its family through `MATERIAL_FAMILY`, and the per-material uniform carries the family. The role (sheet-metal, concrete, dirt, wood, ...) is what a collision or roll sound will read; nothing reads it yet. A vertex id of 0 means "inherit the material's". Ids are stamped at:

- `tagMaterial(material, MAT.X)` in `vehicle/material-class.ts`: one id per material (`userData.materialClass`).
- The per-vertex `materialClass` attribute: the prefab pieces' third element (`prefab-pieces.ts` `painted`), the terrain, marking, wall, deck and tunnel meshers (`track-mesh.ts` `Mesher`, `cellMaterial`), the derby floor and the minigame station surfaces.
- Car parts: `carTone(MAT.X)` in `vehicle/car-tones.ts` (`CAR_TONE`, id to tone), the one place a car part's look is edited. No car vertex attribute.
- `userData.materialIds` on materials whose existing per-vertex codes need ids: the car primer, fitting and glass-tone codes (`PRIMER_MATERIAL`, `car-materials.ts`) and the dummy's fabrics and roles (`FABRIC_MATERIAL`, `ROLE_MATERIAL`).
- `world/catalog.ts`: `SURFACES[*].ribbon`, `.terrain` and `.patch` and `PrefabSpec.material`. Pure data: nothing in physics reads them; the paint strokes read the ribbon's and the prefab's cut (`SCRATCH_CUT`), so `REPLAY_VERSION` moves when a cut does.
- `SCRATCH_CUT` and `TAKES_SCRATCH` (`kernel/material-ids.ts`): every contact that slides cuts cosmetic paint strokes by its striker's cut (car on car `scrapePair`, a wall or prop's prism `prismCut` from its prefab's material, the ground `SURFACE_CUT` from its ribbon), and the paint shader draws them only on the materials that take them (`bare-metal.ts`; the bumpers' trims through `present/paint-scratch.ts`). Physics reads neither; the strokes ride the wreck section and the keyframe, never a sim reading.
- `present/facades.ts`, `facade-mesh.ts`, `texture-array.ts`: the building styles (`prague`, `dc`, `stucco`, `glass`, `adobe`, `shops`, `baroque`, `havana`, `federal`, `warehouse`, `farm`, `rowhouse`, and the open world's `rowbrick`, `rowpainted`, `coffee`, `bar`, `office`, `cornerstore`, `supermarket`, which no biome picks: a placement names them, and the ones with an interior behind them have their doorways and shop windows cut open through the ground layer's albedo alpha), one shared concrete-class material each. A style's colour, normal and window-glow maps are layered textures (WebGL2 `sampler2DArray`, `texture-array.ts`: a webp strip of equal 256-texel layers, each with its own mips and native repeat) from `public/facades/<style>-{albedo,normal,glow}.webp`, packed by `scripts/pack-facades.mjs` from one generated flat-on elevation per style: a layer per region of a building (cornice, one storey, ground floor, corner stones where the style has them), one bay wide and cross-faded to tile. `facade-mesh.ts` cuts a block into region quads with their uv in real metres (a storey layer repeats up a wall by its own height; the street face, +x, has the shopfront band, the other walls run storeys to the ground at half relief) and writes each vertex's layer and relief share (`painted()`'s `surfaceRegion` attribute, a vec2); `src/game/present/facade-layers.json` (packer output) holds each style's bays, bands in metres and a bare-wall patch. The roof slab's top is read from a 5-layer roof strip (`public/facades/roofs-*.webp`, `scripts/pack-roofs.mjs`: tar, clay tile, slate, green copper, corrugated metal), one covering per building by its instance seed and the style's weights (`FACADE[style].roofs`), and raised by a per-building lift (0 to 2.8 m of parapet: drawn only, the collider stays the 14 m block; the sun's shadow pass has the same lift, `facadeDepth`). The glow layer's R is the window, its G the window's turn-on threshold; `WorldStage.apply` sets the one `FACADE_GLOW` uniform (0 day, 0.5 sunset, 1 night). A style whose packer spec has `relief` also has `<style>-{height,roughness}.webp` (windows and doors recessed, sills, lintels and cornice proud; glass and wet sills shiny), flagged `height`/`roughness` in `facade-layers.json` and read only on the relief tier (`reliefForTier`; fetched through `followRelief` like the normals): the style's own program (cache key `|facade|height|roughness`) then shifts every read by a few-step parallax through the height strip (`facadeParallax`, a uv shift from the surface's own screen derivatives, depth `PARALLAX_METRES`) and takes the surface's roughness from the roughness strip; a phone or a style without the flags gets the base program, with no extra sampler or uniform. A style with `neon` has a sign mask in its glow strip's blue, lit in the sign's own albedo colour from dusk on every tier. A `building` is drawn in the style `facadeStyle` picks from its position and the course's biome (`FACADE[style].mix`), or in the style its placement names when that is a facade style (`placedFacadeStyle`, from `Placed.style`); a `stucco` is its home style. A style's strips are fetched the first time it is read. Drawn only: no sim reads the facade, so no REPLAY.
- `present/surface-relief.ts` and `present/ground-relief.ts`: the tileable normal maps of the drawn world, shared by FX tier: the course ground surfaces' (`public/surfaces/<surface>-normal.webp`, `scripts/pack-ground.mjs`; the colours stay each surface's own), the sidewalk slab's, the building styles' and the roof atlas's. Every user binds one flat 1x1 normal at strength 0 until the relief tier is on (`reliefForTier`: the finish tiers `high` and `ultra` on a desktop; `Low`, `Minimal`, `Off` and a phone keep today's flat look) and its map has loaded, so the shader keeps its normal-map define either way and a tier switch changes uniforms and bindings, never a program (`scripts/check-programs.mjs`). A map is fetched the first time the tier is on with a user of it, so a course fetches only the surfaces and styles it draws and the lower tiers never download one. A device that can never draw relief (a phone or software rasterizer: `setReliefDevice(false)` from `engine.ts`) binds no normal map at all, keeps the plain shader path, and loads its facade and roof colour layers at half edge. Ultra's photographs take a material's slot; `setReliefTier` runs after Ultra's wear and unwear in `EngineCine.setTier` and leaves a slot another owner holds.

Adding a material: append a row (never insert), give it the family it shades with today, and stamp it at one of the sites above. `kernel/material-ids.test.ts` pins unique names, the legacy rows' own-index families and the role set.

## 10. Changing these rules

A rule changes by editing this file and `scripts/check-boundaries.mjs` in the same commit, with the reason in the commit
body. Adding a file to a context, a name to `HOT`, or a context to the DAG is a normal change; adding an exception list is not.
