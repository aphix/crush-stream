# Open work from the landing pass of 2026-11-24/25

What that pass measured and did not land, what it left open, and which commits of the old branches are real fixes that never
reached `main` (with the planned way to bring each in). The landing itself is history; this is what is still owed.

## 1. Measured, held or taken out

- **Measured and NOT landed: LooseBatch** (torn parts in one batch). Real Chromium, RTX 4080 over D3D12, `WEBGL_multi_draw`
  present, a 24-car derby, arms alternated: draw calls a frame median 116 to 125 without it and 117 to 121 with it, mean and
  peak higher with it (peak 185 to 208 against 206 to 278); frame rate no gain inside a wide spread. Its branch stays unmerged.
- **Dropped 2026-12-24, branches kept: the skin stack** (`play/SkinStack`, `play/SkinStackFix`). 1,259 commits behind main, each of its simulation
  changes needs its own REPLAY entry, two rows red (`car-smooth.test.ts` "body normals", `skin-stretch.test.ts` pickup 120 km/h), and the skins,
  covers and lamps it changes have been rebuilt since. Dropped with it: `play/CrushSlices` (a draft) and `play/LooseSlice` (rows red).
- **Landed with a cost not measured** (the owner's rule is never worse for performance): PerfPath's two cuts are bit-equal by
  review and its micro-bench read about 23 % on `projectPath`, but the whole simulation's speed with them was not measured
  (one attempt timed out); the crash cam's second sight line on a sunk hit (ReelView) was timed by ReelView2 at 1.4 to 1.9
  times for a car-to-car pick; the tyre hold's re-round of the shells' normals on a near car (TiltDraw) was not timed. Plan:
  measure all three together with LooseBatch.
- **Programs a frame, counted 2026-12-27** (node, High, 25 s into a crashed race): 42 switches in the main draw of figure-8, 41 of the city and 47 of the open
  world by day, each opaque program drawn in one run. What is left are really different shaders (ground, roads, props, facades, paint, trims): order gives no more.
- **Measured and NOT built: nodes that never draw, out of three's walks.** A frame visits 3,075 nodes in figure-8, 4,404 in the city and 2,509 in the open world (matrices,
  draw walk and shadow walk together). 736, 1,104 and 571 of those visits are wheel and part seats the batches draw, 120, 149 and 104 are hull boxes and hook lines nobody sees: 27 to
  28 % fewer visits, an estimated 0.01 to 0.02 ms on a desktop (not timed), so worth a try only if a phone's profile shows the walks.
- **Stated costs of what is merged, for the owner:** the far clumps (SmallCuts), on a desktop at the full scenery share only:
  at most 30,000 triangles a course, no shadow, one draw a far kind on every race frame (dam-spine start: 206 to 209 draw
  calls, 250k to 280k triangles), about 58 ms more placement at a course's load.

## 2. Open world and host/guest: what is open

Each a lane of its own:

- **A stacked car's belly lines 3 to 5 cm into the roof under it** (settled from a 2 cm drop: sedan 28 mm, pickup 36, muscle and
  hatchback 45, always the keel's line between the pan and the row past it, over the roof's front or rear edge), and 10 cm in the
  step behind a roof packed by repeated 1.6 m drops. The surface the sim reads is the cage's top to the millimetre; what looked 20 to
  30 cm deep was the seats through a flattened roof (they fold now). Left: `vehicle/belly-ridge.test.ts`'s two todo rows, whose known
  cure (the mid rows on the ridge) spread the Police column's crush.
- **Small leftovers from the reviews**, for one lane (the first three change the simulation, so they come with a REPLAY entry
  and a digest re-derivation): one "stands at rest" test for the frame's tilt, the planted hubs' ride and the hub hold,
  computed once a pass (today: spin for two, hub height for the third, `standsOnHubs` once a held hub); the monster that hits the jersey slab head on at 33, 35, 36
  or 37 km/h comes to rest standing on its nose (pitch 83 to 86°, asleep), its front hubs 1 to 12 cm inside the slab; at 32 and
  under it falls back, at 34 and over 37 it goes over or back too, and what `barrier.test.ts` reads 1.5 s after a hit is a truck still
  tipping (measured 2026-12-25, `runWall` with `after` 10 s; the sedan, wagon, coupe, pickup and police car had no hub inside
  1.5 s after the hit at 16 to 90 km/h, the hatchback was not read); the derby lift-off judged by how far the escape moved the
  car, not by its top speed; `LooseBatch`'s rows were never seen red (before it merges).
- **Arms fold into the chest at three of the four holds of a car door** (measured 2026-12-27, the deepest the skin crosses itself at the shoulder, any body, mm: man, woman, suit, stout man): pulling it open 22, 14, 32, 35;
  pulling it shut 24, 18, 24, 22; shoving it shut 25, 17, 31, 37. Deeper than before the hands were put on the door for the suit (pulling it open 27, shoving it shut 22) and the woman (pulling it open 5), shallower for others. The push from the seat (8, 7, 13, 23) has a row; these have none.
- **A guest sees an arrested pair jump once** (measured 2026-12-27 on the city's own map, 232 arrests with the cop's car within 30 m): its own law walks the two toward the station until the host's word that they get into the car,
  and they are then at the car's door at once: 19 m at the median, under 6 in one of ten, over 50 in one of ten, 81 at most. The cure is the host's word of the car at the cuffs, so that every peer walks them to it.
- **A cop and his suspect late at the patrol car** (same measure): 38 of 270 are not at the car in `CAR_BOARD_SECONDS` and walk to the station instead (80 before 2026-12-27). None of them stands still; probably the car is over the street and the way
  by the crossings long (not looked at one by one). And 10 of 260 walks to a car and 8 from one still go through another parked car near it (103 and at least 67 before): `FootCops` knows the sidewalks' nodes and the buildings, not the parked cars.
- **A guest who hears of a knock over 3.5 s late computes another city from then on**, and nothing puts it right but joining again: the
  society's events are due 6 s after they happen on every machine (`EVENT_LEAD_TICKS`), its plans are made 2 s ahead, and one heard later is applied when it is heard.
  A drop of the link that long is what it takes. The cure would be a digest of the city sent now and then, and the rows that differ.
- **Who is late for work** (measured 2026-12-27, 150 people, 32 game days, nobody disturbed): of 88 shifts a day 21 begin over 15 game minutes late (72 on average) and to 19 nobody goes. A neighbour held by a talk (`pullOut`) is
  2 of them in all 32 days (16 and 62 minutes), so that hold was left as it is; what holds the others was not looked at.
- **Residents and police do not vault** (2026-12-27; Mike's wish, put off). Their way is the walk graph, which crosses no railing, and a near body only follows that way. It takes three things:
  an edge kind "over a railing" in the graph, for the young and fit who flee or chase, priced so a short way round still wins; a clip of the vault for figures drawn far off;
  and `walker.sprints(false)` for a near body on such an edge, which is all its walker needs (`LeapPlan.planSprint` does the rest).
- **Not looked at:** Needle's worker path in a production build, never run in a browser.

For the owner (decisions, not defects): a passenger is not thrown in a crash and takes the wheel only by his throttle; lit room
walls near saturation; `JERK` 175 against the old plan's 250; the speed-dependent side-blow bar; a customer holding a far seat
with a few ticks left before closing still hurries in at more than a run.

## 3. Old branches: what is real and not on `main`

Triage of 843 refs that are not ancestors of `main` (2,500 non-merge commits, about 2,080 on `main` by subject or content).
Before a port, check the commit's premise still holds (`git merge-base --is-ancestor <sha>^ main`; `git log -S'<line>' main`
for code `main` had and removed).

- **Fixes to port, with their rows:** e3df9c357 (a lying wreck's turn rule and level weighting; the squeeze-seat part is on
  `main`), after HubRules (the same code). 6e78dd888 (`clusterRule` cuts to 4 hard, `deform-rig.ts`) belongs to the skin
  stack's lane.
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
  series of picks. The tenth, eb0fca73d, is on `main` in substance since the TiltDraw fix. The other nine are dropped (see section 1). The simulation-law proposals are written up in `sim-law-proposals.md` (not decided).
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
  ed1e8b655 (friction on a solid's top), taken out again: a truck then ends outside the arena wall
  (`scenes/derby-containment-wedge.test.ts`), so not without a containment answer;
  `ow/detmath` (kernel trig in people's posing: 17,870 B a frame against 0); `play/Shadow` and `play/ShadowAB` (worse on the
  phone and in the derby); 6aa88e0c6 (needs balanced goals `main` lacks).

## 4. The drawn skin of a dented car: what is left (2026-12-22, `docs/CAR_MODELS.md`, "The skin of a dented car under its panels")

- **After four hits in a row** (the fit tool's "beaten": nose hard, corner hard, nose light, flank light). The police car's left head lamp has 37 cm² of skin over its cell, most of it a tongue through the
  amber marker; the sedan's 4 and 5, the coupe's 7 after one hard corner hit. Cause, measured 2026-12-24: the skin slid sideways under the rigid lamp. Its held points all keep their gap, but to the planes of faces
  no longer over them, and none is left within 6 cm of the sedan's spot; none of `skin-sink.ts`'s four limits (`DEEPEST_M`, `DEEPEST_BESIDE_M`, `TURN_COS2`, `FOLDED_COS`) changes it. A cure ties lamp and skin anew at a dent.
  The crash bar shows before the nose there: 34 cm² of the sedan's, 26 of the hatchback's (72 and 174 before it was held behind the skin).
- **Sedan's and police car's grille.** Half of each stands in the bumper's cover, so it hangs with the bumper: after those four hits 141 and 314 cm² of
  its opening are bare, and of the police car's 954 cm² 213 already after one nose hit at 10 km/h and 236 after one at 20 km/h, as before the grilles were
  held. Held on the nose instead the two left 1,269 and 727 bare after the four hits.
- **Grilles that stay on the nose and leave part of their opening bare** after those four hits: the pickup's 208 of 1,444 cm² (91 after one hard corner hit),
  the coupe's 112 of 1,043, the monster's 60 of 1,287.
- **Monster, front crash bar with its bumper torn off.** 113 cm² more than as built shows, 67 before the bar was turned with its bumper's masses.
  The turn is right: the hit left the two masses 10 and 1 cm back, the bar turns 5 degrees with them, and nothing hides it from below once the bumper
  is gone, so more of it is seen from low before one corner and less from its side. The rear bar with its bumper torn off went from 15 to 25 cm².
- **Splitting `DEEPEST_M` (`skin-sink.ts`) is not worth it.** Measured 2026-12-24, how far a vertex moves apart from when skin is no longer under a panel: the
  monster's far door stayed at 541 to 547 cm² and the coupe's at 29, for neither fault was about depth (the monster's shut door was drawn 7 cm off its opening on a wreck
  on its roof, the coupe's skin was let back out by slivers; both cured, `liftDoor` and `IN_STEP_M`). Moving skin up to 6 or 8 cm takes a third off the wagon's
  front cover (184 to 130 cm² after the hard corner hit) and turns a third to three quarters more of the skin in view past 30°.
- **A cover that hangs rolled** (3 to 11 degrees about its whole corner, `BUMPER_ROLL`) lies over skin that was never under it, so no held point knows of it: 9 to 12 cm² at the hatchback's front, the police car's rear 10,
  the monster's rear 6. The wagon's two hang `level` since round 27 (184 cm² before). Points found under the rolled cover at each new skin would cure it, or less roll.
- **Lenses with a gap behind them.** A lens is rigid, so where a dent folds the skin under it one end stands off: over 8 mm off across up to 132 cm² of the sedan's struck head lamp,
  148 of the coupe's (222 before), 73 of the pickup's (101), 27 of the monster's (55). `skin-parts.test.ts` holds each style's worst (`GAP_CM2`). In all states together 28 % of it is gone, but
  some lenses gained, most of all the sedan's left head lamp after four hits (80 to 107), a light flank hit (64 to 91) and a hard nose hit (63 to 75), and the police car's after four hits (14 to 39, with 23 cm² less skin before it).
- **Tail lamps after a hard rear hit.** 104 and 124 cm² of the monster's, 124 of the sedan's and 43 of the police car's stand off; with nothing sunk, none. The bumper is pushed in and sinks the skin
  under it up to 4 cm, and the lower corners of the triangles that run on up under the lens go with it. A cover that may move the corners a lamp hides won 8 cm² of skin and opened 212 of gap; skin cut
  along the lens's lower edge, so that no triangle runs from under the bumper to under the lamp, would cure it.
- **Monster, read lying on the road.** The fit tool and its rows put no car in its class, so the monster has no wheels to lift it: after a nose hit its rear bumper stays 9 cm higher than its masses, propped on the road,
  and shows 25 cm² of itself before each tail lamp. In its class, as it is played, none shows; `skin-parts.test.ts` reads its lamps so. Putting it in its class everywhere moves eleven of its limits.
- **Hatchback and wagon, far door after a faster flank hit.** At 30 and 32 km/h 6.5 and 9 cm² of skin stand before the hatchback's shut far door, at 26 to 36 up to 7 before
  the wagon's, 4 mm at most: skin with no corner under the door, which sinking cannot reach. The other five styles show none from 10 to 40 km/h. No row holds these speeds.
- **Three torn doors tip up on their inner face.** Sliding at 31 m/s with the window side down, the wagon's, the pickup's and the monster's
  doors catch the wind and tumble after 0.5 to 1 s (the pickup's and the monster's did before too; the wagon's sank 24 mm in the road
  and slid on). On the outer face all fourteen slide flat (`torn-rest.test.ts`).
