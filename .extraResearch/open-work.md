# Open work from the landing pass of 2026-11-24/25

What that pass measured and did not land, what it left open, and which commits of the old branches are real fixes that never
reached `main` (with the planned way to bring each in). The landing itself is history; this is what is still owed.

## 1. Measured, held or taken out

- **Measured and NOT landed: LooseBatch** (torn parts in one batch). Real Chromium, RTX 4080 over D3D12, `WEBGL_multi_draw`
  present, a 24-car derby, arms alternated: draw calls a frame median 116 to 125 without it and 117 to 121 with it, mean and
  peak higher with it (peak 185 to 208 against 206 to 278); frame rate no gain inside a wide spread. Its branch stays unmerged.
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
  measure all three together with LooseBatch.
- **Tried and taken out again: ed1e8b655** (a solid's top scrapes the body it stops: friction on `standOnTop`). Merged, then
  `scenes/derby-containment-wedge.test.ts` went red: the truck driven at the north ramp's -x side wedge, 30° off square,
  ended at 38.03 m, outside the arena wall's inner face at 38 m (it comes down on the wall's top and no longer slides back
  in). Containment depends on a top that does not hold a body; reverted (ab0d96e90, 3dd085838). Not to be ported without a
  containment answer.
- **Stated costs of what is merged, for the owner:** the far clumps (SmallCuts), on a desktop at the full scenery share only:
  at most 30,000 triangles a course, no shadow, one draw a far kind on every race frame (dam-spine start: 206 to 209 draw
  calls, 250k to 280k triangles), about 58 ms more placement at a course's load.

## 2. Open world and host/guest: what is open

What was open when this list was written, and what became of each:

1. A foot cop on a stoop drawn at street height: fixed (CopStoops, merged).
2. A guest's shot out of a doorway refused: did not reproduce over the real room path, straight or at 30 and 45 degrees
   (the host's place for a sprinter is extrapolated and leads him); pinned by rows (GuestEdge).
3. Kelly's Tap: measured on the real map: nobody behind the bar but staff, no pair under 0.45 m for a second, no seat within
   0.6 m of a spot. Fixed what was left: clerks walking through the counter, a late customer popping in at her lane (BarRoom,
   merged).
4. A player shot down ended 37.6 m away: no traffic car braked for a player on foot and each one launched the lying host again
   (CarsSeePlayers, merged).
5. A guest's hook at a person the host has no body for tied the wall behind her: now a miss; a guest's hook onto a foot cop
   has its end-to-end row (GuestEdge, merged).
6. A hook fire whose eye is behind the actor: nothing is gained by a modified client (no cable end at the actor; range and
   walls run from the eye); argued in `docs/MULTIPLAYER.md`, no change.
7. Someone staying inside a shut or wrecked place: ShutPlaces, merged.

Still open, each a lane of its own:

- **A stacked car's belly lines 3 to 5 cm into the roof under it** (settled from a 2 cm drop: sedan 28 mm, pickup 36, muscle and
  hatchback 45, always the keel's line between the pan and the row past it, over the roof's front or rear edge), and 10 cm in the
  step behind a roof packed by repeated 1.6 m drops. The surface the sim reads is the cage's top to the millimetre; what looked 20 to
  30 cm deep was the seats through a flattened roof (they fold now). Left: `vehicle/belly-ridge.test.ts`'s two todo rows, whose known
  cure (the mid rows on the ridge) spread the Police column's crush.
- **Small leftovers from the reviews**, for one lane (the first four change the simulation, so they come with a REPLAY entry
  and a digest re-derivation): one "stands at rest" test for the frame's tilt, the planted hubs' ride and the hub hold,
  computed once a pass (today: spin for two, hub height for the third, `standsOnHubs` once a held hub); `REST_SPIN` is a third
  copy of `REST_SPEED`'s value (one constant in `kernel/constants.ts`); the monster at 38 and 40 km/h ends with its front
  hubs inside the slab, on `main` too (todo rows); the derby lift-off judged by how far the escape moved the car, not by its
  top speed; medics are not seen by traffic; `LooseBatch`'s rows were never seen red (before it merges).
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
  `main`), after HubRules (the same code). 6e78dd888 (`clusterRule` cuts to 4 hard, `deform-rig.ts`) belongs to the skin
  stack's lane. ed1e8b655 was tried and taken out (section 1).
- **For the owner's ruling, not ported (they change how the game plays):** c851270b7 (`DRIVE.gripBleed`: full lock at speed
  sheds speed: a handling change, and the owner calls the cars nailed); 8b916af11 (Survival's hunters PIT a player up to
  30 m/s in place of 20: its own commit records `survival.test`'s schedule row going red on seed 1).
- **Not on `main`, though listed here before as a missing row:** 7687209a9 with 912f2ab09 (each class crashes at its own kerb
  mass, and the lid rams scale with it). `ClassStats.crashMass` is 1 for every class today, and `car-rows-crush.test.ts` pins a
  sedan and a monster sharing a head-on evenly: the rows come only with the law, a simulation change.
- **The skin stack** (ten commits of 10-30/31: fd5d0ae8c, 8939ab1f7, 73dd1661a, 1681f8cb5, fdcd9af75, c945e7924, 1fc490df0,
  6497a092d, 3560a129f, eb0fca73d): CageWasm, which it waited on, is on `main`; `npm run build:kernel`, `test:parity` green, digests re-derived. A dry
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

## 4. The drawn skin of a dented car: what is left (2026-12-22, `docs/CAR_MODELS.md`, "The skin of a dented car under its panels")

- **After four hits in a row** (the fit tool's "beaten": nose hard, corner hard, nose light, flank light). The wagon's front cover has 139 cm² of skin before
  it by the struck arch and one point 10.6 cm in; the police car's left head lamp has a point 9.1 cm in and 60 cm² of skin over its cell. The causes are not found.
  The crash bar shows before the nose there: 34 cm² of the sedan's, 26 of the hatchback's (72 and 174 before it was held behind the skin; to be read again).
- **Sedan's and police car's grille.** Half of each stands in the bumper's cover, so it hangs with the bumper: after those four hits 141 and 314 cm² of
  its opening are bare, and of the police car's 954 cm² 213 already after one nose hit at 10 km/h and 236 after one at 20 km/h, as before the grilles were
  held. Held on the nose instead the two left 1,269 and 727 bare after the four hits.
- **Grilles that stay on the nose and leave part of their opening bare** after those four hits: the pickup's 208 of 1,444 cm² (91 after one hard corner hit),
  the coupe's 112 of 1,043, the monster's 60 of 1,287 (all to be read again: a grille on a dented nose has since been set 3 mm out).
- **Monster, front crash bar with its bumper torn off.** 113 cm² more than as built shows, 67 before the bar was turned with its bumper's masses (to be read
  again). The turn is right: the hit left the two masses 10 and 1 cm back, the bar turns 5 degrees with them, and nothing hides it from below once the bumper
  is gone, so more of it is seen from low before one corner and less from its side. The rear bar with its bumper torn off went from 15 to 25 cm² (to be read again).
- **Monster, far door over its sill.** A 40 km/h flank hit drops the far door, shut, over the sill, which then stands before
  541 cm² of it (542 before any skin was sunk). Letting the door's rim ride the skin as a lid's does left 492.
  About half of that skin has no corner under the door, and it stands up to 9 cm before it: deeper sinking alone does not cure it. A deeper
  limit (`DEEPEST_M`, `skin-sink.ts`) wants splitting in two, how far a vertex moves and when skin is no longer under a panel, the second
  read inside the panel's outline and faded out, and the tyre, cover and guest rows read again.
- **Wagon, front cover after a hard corner hit.** 186 cm² of skin before it, partly more than 4 cm out, partly with no corner hidden.
- **Sedan, struck head lamp after a hard nose hit.** 17 cm² of skin, 4 mm at most, before the lens (95 before the skin beside a
  lamp was sunk, 216 with nothing sunk). The wing crumples and the rigid lens slides 7 cm back over skin that stood 3 to 8 cm behind its tip
  as built, so no held point knows of it. Points held on whatever skin is under the lens now, found at each new skin, would cure it.
- **Monster, tail lamp after a hard nose hit.** 24 cm² of skin before the right one, whatever is sunk beside it; the cause is not found.
- **Lenses with a gap behind them.** A lens is rigid, so where a dent folds the skin under it one end stands off: over 8 mm off across 224 cm²
  of the coupe's after a hard corner hit (205 before the skin beside a lamp was sunk), 101 of the pickup's (74), 65 of the monster's (17).
- **Coupe, plate.** 17 cm² of what it hangs on before it after a front hit, sunk or not; the cause is not found.
- **Coupe, far door after a flank hit.** At 22 km/h the skin stands before 30 cm² of the shut far door, against the 10 held for the
  hits `panels.test.ts` reads. No row holds it.
- **Wagon, struck front arch corner.** 23 cm² of skin before the bumper cover after a light hit (753 with nothing sunk). Sinking it
  further turns the skin in view beside it past 59°, seen as a slit. `car-bumper-drawn.test.ts` holds it to 25. It is
  not the cover's ties: tied by any of five rules it reads the same, as does the monster's rear cover (7 cm², held to 8).
- **Three torn doors tip up on their inner face.** Sliding at 31 m/s with the window side down, the wagon's, the pickup's and the monster's
  doors catch the wind and tumble after 0.5 to 1 s (the pickup's and the monster's did before too; the wagon's sank 24 mm in the road
  and slid on). On the outer face all fourteen slide flat (`torn-rest.test.ts`).
