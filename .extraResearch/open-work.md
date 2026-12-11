# Open work from the landing pass of 2026-11-24/25

What that pass measured and did not land, what it left open, and which commits of the old branches are real fixes that never
reached `main` (with the planned way to bring each in). The landing itself is history; this is what is still owed.

## 1. Measured, held or taken out

- **Measured and NOT landed: LooseBatch** (torn parts in one batch). Real Chromium, RTX 4080 over D3D12, `WEBGL_multi_draw`
  present, a 24-car derby, arms alternated: draw calls a frame median 116 to 125 without it and 117 to 121 with it, mean and
  peak higher with it (peak 185 to 208 against 206 to 278); frame rate no gain inside a wide spread. Its branch stays unmerged.
- **Held for the owner: TyreHold's ports 2 and 3** (`play/TyreHold` 632937fdf, reviewed: merge): a fender a crush carries
  onto a tyre no longer shows through it (76 mm), and the hold reads poses on a grid so the drawn lift no longer depends on
  which earlier frame a hold read. Cost after the lane's fix: +2.4 % of a crash-phase frame (3.003 to 3.075 ms, five-car
  Fleet, 8 alternated readings; +10 % before the fix), and the pose grid is 1 mm, so the lift over a slowly moving wheel
  steps by about 3 mm where it stepped 1.6 mm. A settled wreck's skin does not move (0 of 1200 car-frames). The owner's rule
  is never worse for performance: his call, or the lane removes the rest of the cost first.
- **The skin stack is ported and NOT mergeable yet** (`play/SkinStack`, eight commits, order 3560a129f, 1fc490df0, fdcd9af75,
  1681f8cb5, 6e78dd888, 73dd1661a, 8939ab1f7, fd5d0ae8c; kernel rebuilt, parity green). They are simulation changes (the
  cage reads the skin tables: `whole-digest` moves from the first port, `SIM_DIGEST_BY_STYLE` from the second): each needs a
  REPLAY entry and the digests re-derived once. Two rows red: `car-smooth.test.ts` "body normals" (sedan, police: the tyre
  hold flattens the sedan's front fender ring onto one plane once the engine fade lowers those points; stays red with
  TyreHold's branch laid over), and `skin-stretch.test.ts` pickup 120 km/h 40 % overlap, 2.66 against 2.5 (the A-pillar
  top, where the cell's and the bonnet's reach meet). Review of the first three: the new skin-zone logic must move out of
  `deform-rig.ts` (calls only there). Plan: one lane for the two red rows and the move, then review, digests, REPLAY, full
  gate.
- **Landed with a cost not measured** (the owner's rule is never worse for performance): PerfPath's two cuts are bit-equal by
  review and its micro-bench read about 23 % on `projectPath`, but the whole simulation's speed with them was not measured
  (one attempt timed out); the crash cam's second sight line on a sunk hit (ReelView) was timed by ReelView2 at 1.4 to 1.9
  times for a car-to-car pick; the tyre hold's re-round of the shells' normals on a near car (TiltDraw) was not timed. Plan:
  measure all three together with CageWasm and LooseBatch.
- **Tried and taken out again: ed1e8b655** (a solid's top scrapes the body it stops: friction on `standOnTop`). Merged, then
  `scenes/derby-containment-wedge.test.ts` went red: the truck driven at the north ramp's -x side wedge, 30° off square,
  ended at 38.03 m, outside the arena wall's inner face at 38 m (it comes down on the wall's top and no longer slides back
  in). Containment depends on a top that does not hold a body; reverted (ab0d96e90, 3dd085838). Not to be ported without a
  containment answer.
- **Waiting on a speed measurement:**

|Lane|Goal|State|
|---|---|---|
|LooseBatch|torn car parts in one draw batch, only where the browser has `WEBGL_multi_draw`|reviewed twice, ready (c930818e5); NOT merged: waits for the browser measurement, dropped if no gain|
|CageWasm|the cage raster and plan field in the Rust kernel, bit-equal to the JS|reviewed, bit-equal by construction (69a0f7d3d); NOT merged: waits for the speed measurement (`bench.mjs strip-crash`, base against head), dropped if not faster. The skin stack waits on it|

- **Stated costs of what is merged, for the owner:** the far clumps (SmallCuts), on a desktop at the full scenery share only:
  at most 30,000 triangles a course, no shadow, one draw a far kind on every race frame (dam-spine start: 206 to 209 draw
  calls, 250k to 280k triangles), about 58 ms more placement at a course's load.
- **A red seed to pin:** `engine-onfoot-fleet.test.ts` boots with a random scene seed, as every `OnFootRig.boot()` file does:
  the likely cause of its one red run. Plan: pin the seed in the test util and reset the pacer in `beforeEach`.

## 2. Open world and host/guest: what is open

What was open when this list was written, and what became of each:

1. A foot cop on a stoop drawn at street height: fixed (CopStoops, merged).
2. A guest's shot out of a doorway refused: did not reproduce over the real room path, straight or at 30 and 45 degrees
   (the host's place for a sprinter is extrapolated and leads him); pinned by rows (GuestEdge).
3. Kelly's Tap: measured on the real map: nobody behind the bar but staff, no pair under 0.45 m for a second, no seat within
   0.6 m of a spot. Fixed what was left: clerks walking through the counter, a late customer popping in at her lane (BarRoom,
   merged).
4. A player shot down ended 37.6 m away: no traffic car braked for a player on foot and each one launched the lying host again
   (CarsSeePlayers).
5. A guest's hook at a person the host has no body for tied the wall behind her: now a miss; a guest's hook onto a foot cop
   has its end-to-end row (GuestEdge, merged).
6. A hook fire whose eye is behind the actor: nothing is gained by a modified client (no cable end at the actor; range and
   walls run from the eye); argued in `docs/MULTIPLAYER.md`, no change.
7. Someone staying inside a shut or wrecked place: ShutPlaces.

Still open, each a lane of its own:

- **KerbClaims:** a resident's get-in clip is never drawn while her car stands at a fallback space (`openworld-traffic.ts`
  `claimFor`, `carForClip`); a patrol car's start space is picked with no check that it is free (`traffic-patrol-ports.ts`
  `startSpot`: the likely cause of police car 14 throwing its driver; measure first).
- **A stacked car's belly 10 to 15 cm into the roof under it** (found by ContactRows at -0.6 m along a sedan's roof): the roof
  surface the sim reads (`CarSurfaces.sync`, `cage.fields.top` as last published) stands under the cage's top there. Plan: a
  lane prints, along that line, each sample's place in the patch box, the height the surface reads and `cage.fields.top`.
- **Small leftovers from the reviews**, for one lane (the first four change the simulation, so they come with a REPLAY entry
  and a digest re-derivation): one "stands at rest" test for the frame's tilt, the planted hubs' ride and the hub hold,
  computed once a pass (today: spin for two, hub height for the third, `standsOnHubs` once a held hub); `REST_SPIN` is a third
  copy of `REST_SPEED`'s value (one constant in `kernel/constants.ts`); the monster at 38 and 40 km/h ends with its front
  hubs inside the slab, on `main` too (todo rows); the derby lift-off judged by how far the escape moved the car, not by its
  top speed; then drawing and tests only: the hold's re-round of the normals limited to what the hold rewrote; a guest's
  car's interior fitted after `adoptHubPlaces` (one frame late today); the stand-spot walk row choosing seats by the venue
  table; the doorway rows labelled as guards; a civilian or cop drawn as a figure is named by a guest at speed 0
  (`engine-openworld-named.ts` `personAt`); `net/codec.ts`'s `MSG` comment omits `bodies` and `foot`; the office
  meeting-room chairs no aisle reaches (nothing walks to them); a medic is never named by a guest's hook; medics are not seen
  by traffic; `LooseBatch`'s rows were never seen red (before it merges).
- **A split owed:** `docs/CODING_STANDARDS.md` says a file over 600 lines must be modularized; `ai/civilians/civilian-crowd.ts`
  is past it (865 lines then). `engine/engine-onfoot.ts` stood at 669. A lane of its own.
- **Not looked at:** a shot at a dummy's first-use cost (`pickDoll` builds 0.6 MB of tables on a mesh's first shot; no row
  bounds a warm shot); 21 of 22 open-world engine test files boot phone-class (60 residents, 1 cruiser, 3 bodies), so arrest
  rides with the cops' own cars are exercised by one file only; Needle's worker path in a production build, never run in a
  browser.

For the owner (decisions, not defects): a passenger is not thrown in a crash and takes the wheel only by his throttle; lit room
walls near saturation; `JERK` 175 against the old plan's 250; the speed-dependent side-blow bar; the far clumps' cost on a
desktop (section 1); a customer holding a far seat with a few ticks left before closing still hurries in at more than a run.

## 3. Old branches: what is real and not on `main`

Triage of 843 refs that are not ancestors of `main` (2,500 non-merge commits, about 2,080 on `main` by subject or content).
Before a port, check the commit's premise still holds (`git merge-base --is-ancestor <sha>^ main`; `git log -S'<line>' main`
for code `main` had and removed).

- **Fixes to port, with their rows:** e3df9c357 (a lying wreck's turn rule and level weighting; the squeeze-seat part is on
  `main`), after HubRules (the same code). 6e78dd888 (`clusterRule` cuts to 4 hard, `deform-rig.ts`) and d498838af belong to
  the skin stack's lane. ed1e8b655 was tried and taken out (section 1).
- **For the owner's ruling, not ported (they change how the game plays):** c851270b7 (`DRIVE.gripBleed`: full lock at speed
  sheds speed: a handling change, and the owner calls the cars nailed); 8b916af11 (Survival's hunters PIT a player up to
  30 m/s in place of 20: its own commit records `survival.test`'s schedule row going red on seed 1).
- **Cost cuts to port (bit-equal or dropped):** fb1624283 (`sampleGround` called twice, `deform-solve.ts`); d498838af
  (`setNearView` re-skins any crashed car, `car.ts`).
- **Rows to add for behaviour `main` already has:** f3f14ec91 (a second Rapier load shares the first); 2a25ed4bc (the high jump
  fails loudly); f23f6436c (the top car drives off the owner's stack); 6011d0b79 (kept crumple settings); 36c351e68 (near and
  far tyre uv samples); 7352a9a46 (a sleeping part stays asleep); 4a2cac08b (rest overlap, epicenter thaw); 7687209a9 (sedan
  against truck head-on speed-change ratio); 912f2ab09 and 8046ada20 (class-mass-scaled lid pop and tail pair); 4e3f80389 (the
  piston's far half).
- **The skin stack** (ten commits of 10-30/31: fd5d0ae8c, 8939ab1f7, 73dd1661a, 1681f8cb5, fdcd9af75, c945e7924, 1fc490df0,
  6497a092d, 3560a129f, eb0fca73d): after CageWasm; `npm run build:kernel`, `test:parity` green, digests re-derived. A dry
  run on `main` (2026-11-25): not one of the ten picks cleanly; the conflicts are in source, not only in pins
  (`deform/deform-rig.ts` in five, `vehicle/car-tyre-skin.ts` in three, `vehicle/car-cage-rig.ts`, `deform/skin-kernel.ts`
  and the built `skin-kernel.wasm` in two). So it is a re-port by a lane that reads each commit and today's code, not a
  series of picks. The tenth, eb0fca73d (a skin the tyre hold re-lifts on a frame the writer skipped is drawn round again),
  is on `main` in substance since the TiltDraw fix: check it against that before porting it. Nine remain (see section 1 for
  the eight-commit port on `play/SkinStack`). The simulation-law proposals are written up in `sim-law-proposals.md` (not
  decided).
- **Unfinished on its branch:** 37ed37403 (a thrown driver eased from his seated pose into the ragdoll; its skin row is red:
  the drawn dummy crosses the car's skin in 12 of 20 frames); 087a6eb89 (a class-balance bench, a measuring tool).
- **Waiting for the owner's ruling (simulation laws):** fb1e68a99 and cee15a306 (one crush impulse law); 415b7fd49 and
  9e0711faf (shape-match balanced goals); 4d3cbff17 (strided wreck points); 1bc2980b5 and 8abb29c17 (cage decimation, parked).
  And a finding of that pass (lane Sweep, `move-as-one-body.test.ts`, a `todoRow` with the numbers): **a rigid exchange can
  add kinetic energy to a tumbling wreck.** A sedan pitched 45 or 75 degrees nose up and rolling at 3 rad/s, struck rigidly
  by a fixed face at 0.3 to 0.5 m/s, gains 1.7 to 36 J (2223 to 2247 J; 3562 to 3598 J): the exchange changes the yaw rate
  about the vertical axis while roll and pitch are kept, and for a tilted body those are coupled through its inertia. Upright
  and side-lying wrecks never gain. About 1 % in a rare pose; the cure is the exchange solving the body's full spin, a law
  change.
- **Not ported, by record (do not re-port):** 22bc56801 (position lift) and 336a48d44 (contact guard speed cap), rejected;
  `ow/detmath` (kernel trig in people's posing: 17,870 B a frame against 0); `play/Shadow` and `play/ShadowAB` (worse on the
  phone and in the derby); 6aa88e0c6 (needs balanced goals `main` lacks).
