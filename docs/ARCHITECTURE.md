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
generator for the new tuning, and fades in; it never cuts. Upstream's C++ never frees a waveguide, so each voice builds one
generator per tuning (class x damage tone, 15 at most) once and keeps it (`kernels/motor/motor-processor.js`; `motor-heap.test.ts`
holds the shared 16 MB wasm heap flat over 20 000 re-tunes); never call `updateParameters` on a live generator. The air: each voice's lowpass and highpass follow its car's distance (`distanceCutoff`, `distanceHighpass`, `distanceHighpassQ`: open inside 8 m, closing to 1.1 kHz and 450 Hz by 70 m, the farthest a car is heard, where a distant recording keeps its energy at 250-1000 Hz; the highpass is flat up close and gains its 6 dB resonance only near 70 m), and a `DelayNode` (0.25 s) on every engine voice and tyre voice follows the distance over 343 m/s (`DopplerDelay`, used by `driveAir` and `TyreVoice.delayTo`), so a car passing at 30 m/s is heard about 9% sharp approaching and 9% flat receding. The delay moves at most 0.3 s per s, jumps straight to the new distance when a voice takes a new car (the slot has held its line silent for 0.25 s after the fade, so the car arrives late as sound does, with no pitch slide), stays put while a tyre voice fades to hand over, and ramps from where it last was; the followed car is delayed by its real distance from the camera but keeps its lows. The music bus is the slider (at most 0.6) ducked under the player's engine and a
crash. The soundtrack (`present/music.ts`) is one streaming `<audio>` element fed by the music folder's `manifest.json`
(`present/music-manifest.ts`, zod-validated; [`DEPLOY.md`](DEPLOY.md), "Music"); no manifest means silence. Audio reads cars and never writes them.
Gain staging (`audio-mix.ts`, `motor-tone.ts`): a voice is the generator's three channels summed and scaled by
`MOTOR_OUTPUT_GAIN`, never clipped (the sum swings to +-9, so the scale keeps every class, stage and rev under -6 dBFS and a redline near
-12 dBFS; `motor-level.test.ts` renders the real worklet to prove it). The panner is `inverse`, refDistance 6 (the chase camera's
distance, so the player's car is at unity), rolloff 2. The engine bus is the slider x1 (default 0.35) into the master chain: a 2:1 glue
compressor, a peak limiter and a -1 dBFS ceiling (`MASTER_GLUE`, `MASTER_LIMITER`, `ceilingCurve`); the music bus (slider at most 0.6, default 0.15, x0.5 trim) shares the master.
Seven buses reach the master: engines (voices, the Engines slider, the slow-mo lowpass), tyres (`TyreSound`, the Tyres slider, into the same lowpass), music (its slider), and five more sliders, each its own bus: hits (`HitSound`, the Crashes slider), glass (the same voices when either side of the pair is glass, the Glass slider), ambient (`AmbientBed`, the World slider) and ui (`UiSound`, the Interface slider); hits, glass, ambient and ui each also
sending (0.3, 0.3, 0.06, 0.12) into the one shared reverb (`REVERB`: a seeded 0.9 s stereo impulse, one convolver, wet 0.5). A crash ducks the music (-6 dB) and the ambience (-4.5 dB) by its impulse (`CrashDuck`: nothing under 4 m/s closing, full from 40,
held 0.45 s, released with 0.35 s time constant), and the hit bus admits at most 10 voices (6 on a phone) and the UI bus 2 (`VoiceBudget`: a harder voice displaces the weakest only at 1.5x its priority). `engine/engine-audio-feed.ts` turns what
the sim reports into hits and scrapes: car pairs (each car's side by the part struck: `bodyMat` asks the sim what the car is made of at the contact point, `restPointOf` and `surfaceAt`: a chrome bumper, a wheel or anything under the floor pan is steel, every other part fibreglass; glass when a pane broke that frame), course walls and props by their catalog material (`RaceHost.heard`), the jersey slab, the ground (a landing or slam by the jump in upward speed, rubber
on the surface under it, or, when not on its wheels, steel for the underside of an upright car and fibreglass for a body on its side or roof), a roof-down slide as a scrape, panes cracking and shattering; at most 6 hits play a frame and 3 scrapes sound at once. The ambient bed is set each frame from the scene (`engine-audio-cues.ts`: place, hour, tunnel
or room; the wind follows the camera's own speed through the air, `GameAudio.stepCameraSpeed`), and `UiCues` raise the countdown, go, finish, wrecked and weapon-equip sounds. `scripts/render-audio-mix.mjs` renders the mix offline (no browser) for listening and levels.
Tyres (`TyreSound`, `present/tyre-sound.ts`; `TYRE`, `SCRUB`, `ROAD` and the pure `markInk`, `squealLevel`, `scrubWheel`, `roadLevel`, `squealHz`, `thudGain` in `audio-mix.ts`) are driven by the effects the game already makes: `SkidMarks.wheels` (`present/engine-marks.ts`: per wheel slot, car x 4 + wheel, its slip, speed, surface and bare-hub scrape), the state that lays the skid marks and drives the tyre smoke and the paint spatter, so a mark you see is a squeal you hear. That pass is pure state and runs at every effects tier (at "off" `EngineCine.update` still calls `marks.update`; only the stamps and smoke are gated). A wheel squeals from the slip at which it stamps a mark (`MARK_SLIP`, exported from `engine-marks.ts`; `markInk` rises from it to full at slip 1) and only on a sealed surface; the squeal is the sum of the sealed wheels' ink over `TYRE.wheelsForFull` (two) wheels. A slip counts only once it has lasted two voice ticks: the marks derive a wheel's slip from its position between frames, and a frame that ran no or several sim slices spikes it for a frame (a straight cruise read as a squeal without this). The cue is the marks' slip, not `drive.slide`, because that is the one the game already trusts: a handbrake turn (slide 1.0, rears slip 1), a hard brake, a car shoved sideways (a stopped car t-boned: the same marks) squeal; a straight cruise and a gentle corner do not; a full-lock corner at 22 m/s on asphalt never loses traction in this sim (slide 0.07: the yaw is clamped to the grip), so it is silent; and the sedan classes do not spin their wheels on asphalt at a launch (the engine pull never exceeds the grip cap), so a launch squeals only where the marks do (a boost, a loose or low-grip surface).
The voices are a pool of `VOICES` (3) `TyreVoice`s: voice 0 is the focus car's always; the others go to the loudest marking cars, scored by tyre loudness times `distanceGain` (none beyond the engines' 70 m), keeping their car until another car no voice holds or is fading to scores twice as much (`STEAL_RATIO`) and fading out and holding its line silent `HANDOVER_S` (0.35 s: the 0.1 s fade, then the longest delay) before taking the new one. Each voice is a squeal, a scrub and a road roar on one `THREE.PositionalAudio` on the engine voices' `THREE.AudioListener`, with their panner and distance model (the constants `motor-sound.ts` exports), so a tyre is attenuated once; its output goes into the Tyres bus (its full gain equals the engine bus's, so the voices' own gains set the level; it runs into the engine's slow-mo lowpass, so the pause fade and the slow-mo lowpass carry it), and in slow time every voice's loops, bands and wobble are scaled by `slowRate`. It sits at its car's rear axle at the road (1.3 m behind the origin, 0.3 m below), or on the listener for the focus car seen from its cabin. While a reel plays, the wheel pass reads the reel's own cars (`Cinematics.update`'s `wheelCars`, `highlights.cars()`, in the clip's order) instead of the field's, so a reel's tyres squeal, scrub and roar as live ones do, and lay the same marks and smoke (one pass, replaced not added); `SkidMarks.describes(cars)` tells the audio the wheel state is of the cars it hears (`wheelsRead`), a change of cars forgets the wheels' history so a reel's start or end reads no teleport as slip, and a reel standing still (hold, flight) forgets it too, so its tyres fall silent but for the focus car's landings. Everything is audio reading state; nothing is written to a car.
Squeal: one 2 s noise buffer (each voice reads it from its own place) through a narrow bandpass (Q 6, wobbled +-70 cents at 6 Hz) at `squealHz`: 820 Hz for a slide or locked brakes, 1.33 kHz for wheelspin (real squeals, freesound 271337, 101347 and 131385, CC0: a burnout rings at 1.3-1.38 kHz, slides at about 0.8 kHz, all nearly tones; the pitch follows the kind of slip, not the ground speed, as in the NADS simulator), at up to `TYRE.squealGain` (0.93: bandpassed noise carries about 27 dB less RMS than the noise, so the gain is what sets the level), time constant 25 ms. Scrub (`SCRUB`, `scrubWheel`): on loose ground (dirt, gravel, sand, mud, grass: rubber does not squeal there) the same noise through a wide band (Q 0.8) centred per surface (mud 450 Hz, dirt 700, grass 900, sand and gravel 1000), its level fluttering at about 30 Hz (grains, not a hiss): a wheel's mark ink at its ground's level, and a wheel merely rolling there crunches at the ground's rolling share by 15 m/s (gravel 0.6, dirt 0.6, grass 0.6, sand 0.5, mud 0.7). There is no scrub on sealed ground: a steady broadband bed at half level while a car was ground along a wall was a candidate for the owner's "long low static" and the squeal now says the grip is gone. Road roar (`ROAD`, `roadLevel`, `roadHz`): on sealed ground the same noise through a wide band (Q 0.5) at 800 Hz rising to 1.1 kHz from 8 to 36 m/s, gain `ROAD.gain` x `(speed / 22) ^ 1.75` (about 35 dB per decade: Sandberg CPX tyre-road noise on asphalt, 83.4 dB(A) at 30 km/h, 99.0 at 80, 106.1 at 130, its spectrum rising to about 1 kHz), at most three times the 22 m/s gain, silent under 1 m/s, from the car's speed (the marks' wheel speeds are position differences), scaled by the share of its grounded wheels on sealed ground.
Measured muted in a headless browser (sedan, fleet seed 7, Engines at 0.35, real held keys, an analyser on each voice's output and on the player's engine voice before the panner; RMS dBFS; the engine at full throttle at 22 m/s -17.9 mean): squeal in a handbrake turn -25.1 peak (about 7 dB under the engine), a locked brake -23.5 (6 under), road roar at 22 m/s -36.4 (18.5 under), gravel rolling -29.8 (12 under), dirt -33.4, grass -33.2, sand -33.5, mud -36.8 (15 to 19 under; scrub forced to their computed gains, since the car was not on those grounds). Before: the squeal peaked at -45.7, 30 dB under the engine (inaudible), with no road roar and no rolling crunch worth hearing. Thud: a 60 to 35 Hz sine over 0.25 s plus a short 400 Hz lowpassed burst of the same noise, at 0.015 per m/s of
fall (at most 0.2), on each landing. A landing is `LandingWatch` (`present/landing.ts`), which the chase camera's wobble reads too, so the two cannot disagree: four wheels down within 0.3 s of a flight of at least 0.3 s whose fastest fall passed `LANDING.fall` (5 m/s, the camera's "Fall" knob);
the reported fall is that fastest speed, because the touchdown has eaten most of the last frame's (a nose-first landing takes the wheels down over a few frames). Audio imports `landing.ts`, never the camera.
The race menus (setup, pause) carry the Sound, Music, Engines, Tyres, Crashes, Glass, World and Interface rows (the sliders, one a kind of sound: seven buses, seven HUD fields `musicVolume`, `engineVolume`, `tyreVolume`, `crashVolume`, `glassVolume`, `worldVolume`, `uiVolume`, seven setters, seven share keys `mvol`, `evol`, `tvol`, `cvol`, `gvol`, `wvol`, `uvol`; like the first two, they persist only through the share hash, and a link without a key reads its default), since their modal covers the settings panel; they and the settings panel's Audio section build their controls from the same `audioLevels` (`hud/audio-levels.ts`), so there is one audio on/off setting. A bus's gain is its slider x its full gain (`busGain`; `BUS_FULL` is hits 0.42/0.35, glass 0.42/0.35, tyres 4, ambient 0.09/0.35, ui 0.18/0.35, so a slider at 0.35 gives the trims the hits, ambient and ui buses had before they had sliders; engines' full gain is 1). Defaults: Music 0.15, Engines 0.35, Tyres 0.35 (a full slide's squeal 6 to 7.5 dB under the engine at full throttle, measured in a served build), Crashes 0.35, Glass 0.28 (a window break's worst peak 0.3 to 2.4 dB under a steel-on-steel crash of the same impulse at 8, 16 and 30 m/s), World 0.35, Interface 0.25 (about 3 dB under the old fixed trim: the UI had been too loud against engine and crash sounds). A slider at 0 silences its bus and, since the reverb sends tap the bus, its send. The crash duck still ducks the music and the ambient bed with Crashes at 0: it follows the hit's closing speed, not the Crashes slider, so a player who muted the crashes still gets the music out of the way of a pile-up.
Engine loudness (`engine-law.ts`): a voice's level follows how a real car's audible level moves with load and revs (BMW M5 Active Sound
Design: load is the dominant control). `engineLawDb(rpmFrac, load)` is the target in dB under a redline at full load (which keeps the
voice's -12 dBFS peak at `MOTOR_OUTPUT_GAIN`): 3.3 dB per doubling of rpm, plus the M5's load curve (flat under 0.15, 8 of 22 dB at half
load, the rest at 1) scaled to an 8 dB coast-to-wide-open span, so idle coast sits 18 dB under redline wide open (real cars span ~30 dB; at the default slider that left idle inaudible). The worklet's own
level wanders +-4 dB with rpm, and the voice layers answer to its throttle parameter (the engine load), so `NATURAL_DB` holds each class's measured RMS at no load and at full load on a 9-point rev grid (`naturalDb` interpolates by load)
(`motor-level.test-util.ts` renders it) and `engineLawGain` is law minus natural: the combined output follows the law, and a redline at
full load gets gain 1. `MotorSound.driveVoice` aims each voice's fade gain at `MOTOR_OUTPUT_GAIN x engineLawGain` every tick, with the load
eased by `easeLoad` (0.1 s attack, 0.3 s release time constants); a misfire dip is a share of that level and holds the per-tick level off while it lasts.
Voice layers (`kernels/motor/motor-layers.js`, built into the worklet after the wasm generator; per-class tuning `DspTone` in `present/motor-layers.ts`, posted with the generator's tone message): a body thump (a low resonance, 27 Hz on the monster to 66 Hz on the hatch, struck at every cylinder firing and added after the block's shaper, so it stays a clean low tone; cylinders strike it unevenly, which is the idle lope and, at high revs, the engine's half orders ringing under the firing frequency), the block channel and the exhaust and intake channels each through a soft saturator kept near linear (driven hard, the saturators and the noise layers filled 500 Hz-2 kHz with a buzz 10 dB over the bare generator), a little intake breath noise and exhaust crack, a faint turbo or supercharger whine that follows boost (load x revs, with lag; the hatch also blows off), overrun pops and burbles in the exhaust (sporty classes, more in the second after a lift-off), and a gear-shift thump. Measured against the bare generator per band (a throwaway render of each class at idle, mid and redline): 40-60 Hz is 4-20 dB stronger across the revs on the lumpy classes, everything above 500 Hz within 2 dB of it. The worklet's `throttle` parameter is the engine load and `shift` a k-rate trigger. `MotorSound` drives them: a gear change (`carGear`) cuts the torque for `SHIFT_CUT_S`, lets the revs fall at a slower time constant, and fires the thump as the clutch comes back. Perspective (`PERSPECTIVES`): the followed car's chase camera hears the exhaust weighted up, its first-person view (`GameAudio.frame`'s `firstPerson`, from the seat's view mode) hears a cabin mix (block and intake up, exhaust far down, lowpass at 2.4 kHz, a peaking boom at 105 Hz), any other car is lowpassed by its distance (`distanceCutoff`). Nothing here reaches the simulation.
Mix levels (`BUS_FULL` in `present/audio-mix.ts`) are set against the player's engine at full throttle, measured per bus in a served build (fleet, at the wheel): the ambient bed 22 dB under the engine bus's RMS at World 0.35 (19 dB at 0.5) and UI peaks near the engine's peaks. The research behind the hierarchy (engine as the reference, crashes briefly over it, ambience 12-24 dB under) is in `.extraResearch/perplexity/2026-11-28-audio-*.md`; Sony's ASWG-R001 (-24 LKFS home, -18 portable, -1 dBTP) is the loudness target a whole-mix measurement would be held to.
Slow time and place. Everything presented in slow time slows and pitches with the presented-time rate (`GameAudio.frame`'s `rate`, floored at `SLOW_RATE_FLOOR` 0.25 by `slowRate`): hit voices (`playbackRate` x rate, each hit's own detune kept; voices still sounding follow a change), scrape loops, the tyre voices (their loops, band centres, wobble and landing thud), footsteps (at the step's start) and the ambient bed's loops and one-shots; the music and the interface stay at normal speed. Every hit voice and scrape slot of `HitSound` has one `PannerNode` made with the pool (equal power, `rolloffFactor` 0: it only places the sound at its contact, and the hit's own distance gain and lowpass stay, so distance is not applied twice) and moved per hit or scrape; a glass pair's voice is routed to the glass bus. The ambient bed's one-shots keep a seeded stereo pan (they have no position). A race track or oval has no crowd layer (the arena keeps it: the crowd murmur's noise band reads as a waterfall elsewhere). The wind follows the listener's own speed through the air, taken from the camera's movement each frame (`GameAudio.stepCameraSpeed`, smoothed 0.15 s; a step over 250 m/s, or over `CAMERA_JUMP_M` 3 m in one frame at any frame rate, is a cut and no speed): its level rises 0.72 dB per m/s (4 dB per 20 km/h, as a car's wind noise does) to a full rush at 49 m/s, its low-pass opens from 1.2 kHz to 7 kHz outside the car and 3.5 kHz inside it (first-person cameras, level x0.55); a still camera hears only the place's own wind, whatever the cars do.
Footsteps (`StepSound`, `present/step-sound.ts`; the synthesis and its reference table in `present/step-synth.ts`; fed by `FootstepFeed`, `engine/engine-audio-steps.ts`) sound when a walker's gait sets a foot down, never on a timer: `Gait.land` counts each foot's touchdowns (`Gait.touchdowns`) and `FootstepFeed.frame` (once a frame with audio on, right after `AudioFeed.frame`) plays one step for each count that moved, for the player's walker and every civilian a physical body stands for (a count is only read, so a civilian costs two comparisons a frame; a step past `STEP_HEARD_M` 30 m of the eye is not looked up), at the heel's own place (`Gait.plant`) and the walker's root speed. The surface is the room's carpet where a streamed floor box carries the foot (`WalkFloor.indoors`), else the ground's (`Ground.surfaceIndex`, then `SURFACE_STEP_BANK`: asphalt, concrete, cobble as stone, gravel, sand, and dirt, grass and mud on the dirt bank). Seven banks (`STEP_BANKS`) of `STEP_VARIATIONS` (4; 2 on a phone) steps are rendered once into buffers when the context is built (`renderStep`, 22.05 kHz, about 30 ms in all): a heel thump and click over a residual of band-limited noise, each of the eight bands (60 Hz to 11 kHz) its own noise with a gain solved so the residual's shares match the reference's after the filters' skirts overlap, decaying and grainy as the reference did. The references are the owner's CC0 recordings (steps-gravel-sand, steps-concrete, steps-sand, steps-carpet, step-stone, run-asphalt), each measured per step after its first 30 ms (the heel strike), the file normalised to its 99.5th percentile and high-passed at 60 Hz: `STEP_REFERENCE` holds the band shares, the time the residual's envelope takes to fall 20 dB, the grain rate and the heel's RMS over the residual's, and the rows hold each render to them (bands within 7 points, decay within 1.35 times, heel within 4 dB); dirt and grass have no recording, so their numbers sit between gravel's and sand's. A step takes a seeded variation, detune and level (`stepGain`: 0.2 standing, rising with the square root of the speed to 1 at a sprint's 7 m/s; `stepDistanceGain`: full to 3 m, then falling, none past 30 m) on one of 8 pooled voices, each a gain, a lowpass and a `PannerNode` with no rolloff (the step's own distance gain and `distanceCutoff` are the only attenuation) into the World bus (`ambientBus`, the ambient bed's: the World slider, the crash duck, the pause dimming and the reverb send all apply, and no other bus fits a sound that is neither a car's nor a crash); a voice taken from a quieter step fades out in 12 ms, and a step plays at the slow-time rate (`slowRate`) it starts at (a step is too short to follow a change). The listener's place and the rate are read only when a step plays: nothing runs per frame but the feed's count compare. A step allocates the one source a Web Audio one-shot needs, and no node is made after load (the rows hold 64 B a step).

Hits and scrapes (`present/hit-synth.ts`, `hit-sound.ts`): every rendered hit buffer is a low thud first (the body's note, 50-120 Hz, longer and lower with size, opening at t = 0) and then the pair's own sound a few ms later: a car body crunches: steel (a chrome bumper, a wheel, the frame) in short broadband bursts and crumple at 250 Hz-2 kHz and a few damped low modes, no pings; fibreglass (the panels, most of a car) as a dull crack and a clatter of loose bits at 300 Hz-1.5 kHz, lighter and with no ring (measured against a real fibreglass scooter's two hits on asphalt, CC0), and a crash of either is deep (at least 25% of its energy at 20-120 Hz and at least 25% at 120-500 Hz, as a real crash heard "deep" is: reference only, crash2, CC BY-NC 3.0, never shipped), glass is its own two sounds, a pane's crack (a hum near 190 Hz and a crackle of ticks, at 2-4 kHz) and its shatter (the same hum and a sparser crackle for 50-130 ms, then shards and the falling pieces' tinkle at lower energy: after patent US 5,117,220 and measured against five CC0 real panes, which are brighter, 8 kHz and over; the game's is 30% or more darker than before and 5 dB quieter than steel on steel, its three variations differing in timing, count and pitch), concrete, stone and asphalt knock dully with grit, gravel crunches, dirt and sand thud and hiss. There is no separate thump voice: the buffer carries the low end (steel on steel, concrete and asphalt: at least 45% of a hit's energy under 500 Hz and at most 25% over 2 kHz, `hit-sound.test.ts`). A slide is a scratch (steel on steel or a panel: a rough band with flutter), a grind (steel on concrete, asphalt or stone: broadband with a low rumble) or a crunch (steel on gravel, dirt or sand: grains over a rumble); tyre, glass, wood and plant slides keep their own loops.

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
