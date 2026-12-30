# Crash highlights

When a race ends, its biggest crashes replay behind the results sheet: a far-overhead flight into each clip, then
seeded shots and the crash cam over the hit. Every netplay peer shows the same frames at the same moment. **Watch**
plays one clip alone with no HUD; **Save** keeps it in this browser.

## Modules

| File | Role |
|---|---|
| `match/highlights.ts` | `HighlightLedger`: impacts grouped into clusters, scored, the best `TOP` (5) kept. Numbers only. |
| `engine/engine-record.ts` | `CrashRecorder`, host or offline: the input ring, the keyframe ring, impacts into the ledger, clips cut out of the rings. |
| `engine/engine-replay.ts` | `ClipSim`: one clip re-run through the real sim. |
| `engine/engine-highlights.ts` | `ReelDirector`: the reel's loop, its timeline, its shots, the solo view. |
| `engine/engine-reel.ts` | `EngineReel`, the engine layer: starts and sends the reel, its HUD commands, saved-clip play. |
| `present/highlight-cam.ts` | `overheadPose`: the flight between clips. |
| `present/shot-cam.ts` | `pickShot`, `ShotCam`: which shot comes next and how it is posed (the reel and the Auto cam share it). |
| `present/auto-cam.ts` | `AutoCam`: the spectator "Auto" camera, the reel's shot director run live on the watched car. |
| `present/auto-fx.ts` | `hardwareDesktop`, `AutoFx`: the automatic FX tier the reel runs on ([`CINEMATIC.md`](CINEMATIC.md)). |
| `present/frame-work.ts` | `FrameWork`: the window both quality governors read (median main-thread ms and GPU ms against the 60 fps budget). |
| `present/gpu-timer.ts` | `GpuTimer`: the draw's GPU time from `EXT_disjoint_timer_query_webgl2` (none where the browser lacks it). |
| `net/reel-codec.ts` | One byte layout for a clip on the wire (`MSG.reel`) and in storage. |
| `engine/highlight-store.ts` | Saved clips in `localStorage`. |
| `match/campaign-reel.ts` | `CampaignReel`: a campaign's highlights kept round to round, the best three picked for its finale ([`PODIUM.md`](PODIUM.md)). |

## Recording

`CrashRecorder` runs on the host (or offline), never on a client. Per fixed step it writes every car's drive output
(`INPUT_BYTES`, 4 per car), the step's dt and the schedule the world ran it on (`World.shape`: slice count and SAT passes)
into a typed-array ring of `RING` (5120) steps, at least 17 s at a race's
240–300 steps/s. Every `KEY_EVERY` (1 s) it encodes a keyframe: the netplay snapshot of every car (`writeSnapshot`,
with each wreck's deform and parts), the course's knocked props (a bit each) and the posts that lean (`net/course-key.ts`: at most 64, 14 bytes each, nothing when none does), then per car its flight block
(`DeformableCar.flight`: `FLIGHT` (136) doubles, the whole spin, the takeoff spin, pitch, yaw, roll, velocity and position,
the squeeze clocks, the drift state, a wreck's rest timer and sleep spot (`restS`: at `WRECK_REST_S` the restored wreck sleeps again, stirred about the spot it fell asleep at, `sleepX`, `sleepZ`), the handbrake and boost ramps (`drive.ebrakeK`, `drive.boostK`), the brake and handbrake held in the last step (`drive.brake`, `drive.ebrake`: letting them go wakes a sleeping wreck), the weight borne on the car by riders stepped after it (`CarSurfaces.borneState`) and what its
wheels touch (`DeformableCar.contact`); a wreck on its masses touches what its hubs' last slice left, read again, `readContact`), the course's memory of it (`MEMORY` doubles: where
the wall contact last stood, how far past the line, the road segment the projection hint is on) and, for a wreck, its
solver state (`simState`: every scalar such as the crash clocks, each sensor's compression, each mass's position, velocity
and crush offsets, each beam's set, each shape cluster's plastic rest and fit state) with its parts' state (`partState`:
`PART_STATE` doubles, the door swings' angle, rate and load, the hinge values, wind wear and the door-motion sample). A
step in which a car is put on a spot (a respawn, a police wake or put-away, a start: `DeformableCar.placements` moved) or has its engine
killed from outside the crash sim (a guard's gunfire: `DeformableCar.disable` makes it a wreck with a dead drivetrain and counts `DeformableCar.kills`) takes one more at once, because the replay cannot drive a car there or re-run the kill. A clip keeps **the keyframe it starts at, with every
car of the clip, and one more per later step that put some of its cars on a spot, with those cars alone** (`cutKey`).
Nothing else is kept: the replay is the sim that recorded it (docs below), so a keyframe in between would correct nothing
and cost a wreck's 23 KB solver state each. A wreck is 2837 doubles (23 KB) in the first keyframe (the clusters' fit state and skin fit, the masses,
the arrays and scalars, the cage's refit history 408 doubles), and a car put on a spot is some 400 bytes.

An impact is any contact (car–car, wall or prop) closing at `IMPACT_MIN` (12.5 m/s, 45 km/h) or more, whose pair had been
apart for `REHIT_S` (0.35 s), so grinding never re-counts. 12.5 m/s is the speed at which a lone sedan head-on reaches `MIN_SCORE`: a slower bump could only join a cluster and lift its car count and score (owner 10-05: "multi car pileups are just slow bumps"). Measured on 192 races (city, oval with police, breaker-yard, dam-spine, seeds 1-48): the old 5 m/s floor kept 81 of 150 oval-police clips as 3+-car pile-ups, 34 of them (and 8 of 9 on the city) only through bumps under 12 m/s; 49 of 56 city "pile-up" titles had two cars hit (the title counted the bystanders in the shot). The title now counts the cars hit (`HighlightClip.hit`, ≥ 3 for "N-car pile-up").
A cluster closes after `QUIET_GAP` (1.5 s) with no impact, or when it spans `MAX_SPAN` (6 s).

A slower contact is never an impact, however deep it crushes (owner 10-07: a car slowly crushing a roof is not a highlight); its
crush still scores through the clip's `deform` term when an impact opens the clip.

**Scope** (owner 10-07). A clip is about its main car (the faster car of its strongest impact), the cars it hit directly, and
what happens within `SCOPE_R` (10 m) of an impact of those cars: one rule (`CrashCluster.takes`) that the ledger joins events
by, that scores and titles the clip (`hit`, `ejects`, `kills`, `impacts`), that marks the throws the reel rides with and
holds for (`ClipEjection.own`) and that lists the impacts the camera keeps in view (`HighlightClip.hits`). A car B hit by A
counts with its own hits (B on C 18 m on is in), a bystander impact admitted only by distance starts no circle of its own,
and another crash 12-25 m away that throws a driver opens a cluster, and a clip, of its own (the old rule, one cluster by
sharing a car or lying within 30 m, called it "Driver thrown out" for two cars that never saw it). A cluster whose later
events fall out of its scope (`rest`) files them as a clip of their own.

The score is energy, plus points per extra car, per engine destroyed, for each driver thrown out and for impact density,
each impact weighed by its force: `impactWeight(closing)` = closing speed over 50 km/h (×1 at 50, ×2 at 100, ×0.4 at
20), so hard hits count for more and taps for less (a 100 km/h head-on scores 15.4, a 50 km/h one 3.65, a 20 km/h bump
1.0), plus `DEFORM_POINTS` (4) a metre of the clip's `deform`, "the sum of all the deformations within a clip" (owner 10-07):
per car of the scope the sum over its cages (`CAGES`, 21 panel frames, a fixed set whatever the mesh or the mass count) of how far
each cage's `cageStrain` (the largest change of a corner-to-corner distance of the frame; rigid motion reads 0) rose from the car
joining the crash to the most it reached, so a respawn before the clip is filed does not clear it and a dent it already had is
no gain. The deepest cage alone (the first measure) saturates: 0.22 m a roof, 0.33 m for a 45 km/h head-on and 0.70 for a 100
km/h one, against 2.2 and 5.3 m summed; pushing a roof straight down moves frames more than it distorts one. Head-on, two sedans
crush (summed) 1.5 m at 30 km/h, 2.2 at 45, 2.8 at 60, 4.4 at 80, 5.3 at 100 and 7.6 at 130. 4 is what the owner's example needs: a lone
sedan hit scores 1.67 at 30 km/h and 5.09 at 60, so a 2 m crush at 30 km/h outscores a 1 m crush at 60 only above 3.42
points a metre (`highlights.test.ts`). A driver thrown out is worth 26: the softest ejection clip (55 km/h wall, 32.5 + 2.6 m
of crush: 45.0) outscores the hardest hit that spares both engines (109 km/h head-on, 19.0 + 6.0 m: 43.0). A cluster below `MIN_SCORE` (3) is dropped. A clip is `PRE_ROLL` (3 s) before the
first impact to `POST_ROLL` (3 s) after the last. The title's speed is the main car's own speed into its strongest impact
(`hitKph`, from the step's start: the pair has traded momentum by the time the hit is reported), not the closing speed
(`peakKph`, which the replayed hit's flash uses): "36 km/h smash" for a 72 km/h closing head-on; a wall hit's is its speed
into the wall.

A moment needs a racer. Traffic and police score only against one (`CrashRecorder.begin`'s `racers`): cop–cop,
traffic–traffic, cop–traffic and a lone cop or traffic wall hit make no impact, and a traffic or police car's death
counts only inside a cluster a racer's hit opened. A racer hitting (or hit by) a cop or a traffic car scores as before,
with that car in the shot, and the clip's focus is the racer. On the city seeds 5 and 6 (8 AI, traffic, police) 2 of 5
and 1 of 5 kept clips had no racer in their first impact (a cop's wall hit, traffic on a cop); after it, 0 of 5 and 0 of
5, with the racer-on-traffic and racer-on-cop hits kept (`engine-record.test.ts`).

When a cluster's post-roll ends and it ranks, its slice is copied out of the rings. That copy is the recorder's only
allocation, a few times a race. Steady state allocates nothing (`engine-record.quiet.test.ts`).

**The last ten seconds** (`CrashRecorder.cut`, the capture tool, `CrashEngine.captureLastTen`). The same rings are cut at any moment, crash or none, with
every car in play, so nothing outside the clip can bend its replay. While the tool is on the recorder also runs in free roam (`RaceDirector.recordRoam`)
and the derby, with nobody a racer: no moment there becomes a highlight. What the game does to a car between steps (a door swung, a bullet's push, a pane
shot) is in the clip's `pokes` (`POKE`). A clip has no hook cable, no resident at a wheel (only his pedals) and no mended prop.

A clip also takes **bystanders**: every car within `BYSTANDER_R` (2 km: all of any course) of its hit (the first impact, the cluster's mean
point or one of its cars, each car from the step it was put on a spot before the impact: where it stood before is not
the crash) at any keyframe of the clip or at its end, nearest first, each with the cars that touched it
since the clip's start (a touch is a SAT contact, a door, mirror or panel meeting, or masses overlapping), and each car whose top moved one of
their torn parts or popped wheels (`partMet`, one way: the part's car keeps the top's, as the top feels nothing of the part). Left out: a car
that did not exist at the clip's first keyframe. A car put on a spot after the first impact is taken like any other (its
keyframe puts it there again). A car left out is hidden for the whole replay, and on the
figure eight the cameras look across to the far loop. A clip grows by bystanders only to
`CLIP_SHARE` (6/7 of 4 MiB / `TOP` ≈ 700 KiB estimated: a car's inputs and flight state, plus its 23 KB solver state if it is a
wreck in the clip's first keyframe), so a reel of `TOP` full clips still unpacks (`INFLATE_MAX`, 6 MiB, leaves room for pile-ups whose own cars take more; past it the lowest scored clips are left out, `fitClips`). A bystander too big for what is left is skipped (a cheaper one further out may still
fit), and a pile-up that already fills the share takes none. The recorder's steady-state allocation is 14-15 B a step (the bytes V8's sampling heap profiler
sees allocated, dead objects included; the typed-array views a keyframe makes) against a 16 B bound (`engine-record.quiet.test.ts`, read through `kernel/alloc-sample.test-util.ts`): `simState` reads a wreck's scalar fields as plain properties (`simScalarsOut`,
`simScalarsIn`; read by name, V8 boxed every double: 1050 B a wreck a keyframe, 46.0 B a step at 11 wrecks, now 48 B a wreck a keyframe).

## Ejections

A driver thrown out of his car (`EjectionWatch`, `vehicle/ejection.ts`: a sim decision, once per fixed step; [RACE_DESIGN.md](RACE_DESIGN.md))
is the biggest moment a crash can hold: `EJECT_POINTS` (26) per driver on top of the impacts' energy and the crush (a 100 km/h sedan head-on
scores 15.4 + 5.3 m of crush; the softest ejection, a 55 km/h wall hit, 32.5 + 2.6 m), so a cluster with one ranks and tops the hardest hit that spares both engines; the first ejected car is
the cluster's subject (`focus`), and the title reads "Driver thrown out". `CrashRecorder.eject` also keeps the event
(`Ejection`: car, pane, torso position in the world and the car's frame, direction, orientation, velocity relative to the
car and the car's own, spin; f32-exact) with the step it happened in (up to 64 a race). A clip carries those of its steps
and cars as `ejections` (`ClipEjection`, `REPLAY_VERSION` 6, with the clip's driver-look seed `look` from 5: `ejects` u8 in the header, then count, and per ejection the step
u32 and `writeEjection`'s bytes). Traffic and police ejections count only inside a cluster a racer's hit opened, like a kill.
A thrown-out driver's car freewheels (`DriveInput.neutral`, flag 8 of the step's input byte), so the replay's recorded drive
output needs nothing else; keyframes carry `driverOut` in the snapshot flags.

`ClipSim` fires each ejection after its step ran (`take()` hands them out with `car` the engine slot), sets `driverOut`, and
the reel launches the dummy from the recorded numbers (`ReelHost.eject`); every driver thrown in the clip's scope (`ClipEjection.own`, above) gets the ride-along
camera (`ReelDirector.aim`), once the crash cam's window is over (below; every later hit of the clip lies inside it) and over the clip's shots from then, until every dummy lies still. The ride frames only those drivers (`launch`'s `rides`): another crash's driver thrown faster elsewhere in the clip (a cop wrecking 120 m off) never pulls it away. Two replays of one clip fly the dummy along exactly
the same path (`race-eject-reel.test.ts`); the live dummy and the replay's start from the same point (0 m) but part once
they bounce off replayed cars (a free flight stayed within 0.9 m of the live one over 4 s, one that hit the oncoming car
did not): the launch falls on another frame boundary (up to 1/60 s) and the replayed cars are cm to dm off the live ones.

The replay marks the first hit by the recorder's own rule (`countsAsImpact`: at least `IMPACT_MIN` hard after a
`REHIT_S` quiet spell; the marker sees no crush, so a hit counted by its crush alone is not marked), so a brush 0.35 s before the recorded impact no longer times it early.

## Replay

`ClipSim` respawns the clip's cars from keyframe 0, wrecks included (dents, lost parts, lamps, glass, then the solver state
and the parts' state). It then feeds each recorded step's dt and drive outputs through `applyDrive`, `stepWorld` and
`settleStep`. A step in which some of the clip's cars were put on a spot (a respawn, a police wake or put-away) puts them
there again from its keyframe; nothing else corrects the replay. It is the sim that recorded it, for every car of the clip
and every step of it. The clip also carries its crumple settings (`squash`, `buckle`, `deformMode`), so every peer dents
the same way.

Paint scratches replay as dents do: a keyframe carries each car's stroke list (a scratch-only car's wreck section without solver
state) and its episode tracker, so the re-run cuts the live strokes. The drawn wear masks follow the list's version
(`PaintScratches.frame`, every frame over the drawn cars), so a clip's first step redraws each car's mask from the keyframe's
strokes and it grows as the clip re-cuts them; guests play the host's bytes and draw the same texels
(`engine-record-scrape.test.ts`).

**Fidelity** (held since `REPLAY_VERSION` 26 (the constant lives in `net/reel-codec.ts`); `engine/replay-fidelity.test.ts`, `engine/engine-replay.ai-long-run.ts` (the seeded-race sweep: `npm run test:ai-long-run`, not per commit), `engine/engine-replay-police.test.ts`).**
A replay is held to the sim that recorded it, step by step over the whole clip and every car in it: position, velocity and
crush errors are all exactly 0, and no car is a wreck in one run and not in the other. The rows are the race and derby
crashes (head-on, offset, T-bone, pile-up and four spawn shifts of the pile-ups, 1e-9 to 1e-3 m; a clip that opens on wrecks in
the middle of their hit; a far pair wrecking on 1/80 s steps; the road-segment hint), the seeded city races of 12 in the long-run suite
(`engine-replay.ai-long-run.ts`; `SEEDS=...` runs any others) and the oval race with police, where a cop is woken (parked at a stakeout: it was a
stored car 5.7 km away) and two racers are put head-on beside it (seeds 1-3). The owner's rule: a replay matches the live
crash it recorded. What it takes, each found by the replay straying from the live sim where it was missing:

- **The pedals are what the clip stores** (26). `applyDrive` puts throttle and steer on 1/127 steps and the brake on
  1/255 (`THROTTLE_STEPS`, `BRAKE_STEPS`) before the sim reads them, and the clip's input bytes hold exactly those. Before,
  the sim ran the pedals as doubles and a clip kept them as 8 bits for most cars (and as doubles for the involved cars
  alone, for 2 s after the hit, `fine`): a start-of-race pack drifted 7-17 m in the 3 s before the first keyframe
  corrected it, and a car one pile-up away 20-100 m after the hit. The `fine` block, the drift keyframes, the impact
  keyframe and the smoothing that drew their corrections (`POP_TAU`) are gone with it. A car with no wheel down idles its
  drive, but its gas still winds its drawn wheels (`airThrottle`), so the throttle byte of a car in the air holds that gas, not
  the idle 0: a replay that ran 0 wound them otherwise, and a wheel popped later left at another turn
  (`engine-replay-air-throttle.test.ts`).
- **A car put on a spot has a keyframe of its own** (26). A cop woken in the clip sat at its stored spot 5.7 km away
  until a later keyframe put it on the road: the clip's budget dropped the intermediate keyframes, the placement's among them
  (the oval race with police and 11 AI, 5 clips: the top clip's cop 15, `CLIP_BUDGET`). A respawn after the first impact had
  no keyframe at all (the replay corrected drift only up to the hit), so the racer stayed a wreck: 18-100 m off. Every later
  keyframe is a placement now, kept whole, with the cars it placed alone, and `ClipSim` respawns each of them from it, as the
  live placement (`spawnFacing`) resets even an intact car. It once only posed a car intact in the record: city seed 54's
  traffic car, put away and woken in its clip, kept the mirror a brush had folded, the next brush folded it no further, and
  the mirror the live car lost stayed on (7.5 m off by the clip's end; `engine-replay-placed.test.ts`).
  A put-back car holds the numbers of a new one placed there, to the bit: the last wreck step's yaw inertia, the door motion sample and drive, and the cage with its fit history are wiped by the reset as the rest are (`respawn-identity.test.ts`).
- **The parts' state as doubles** (26). The netplay part state is float32 on the wire with no rates: a door that a sideswipe
  had left swinging came back at rest, a panel's hinge value rounded, the door-motion sample re-read. A door slows the next
  striker by what it holds (`partContactPair`), so two wrecks one second after a pile-up hit differently (1e-11 m at the
  first contact of a four-car pile-up, 11 m two seconds later). `CarParts.partState` carries them.
- **The car's pose, whole** (8). The flight block (`FLIGHT` 136 doubles) holds pitch, yaw, roll, velocity and position exactly
  (the wire rounds them to 1e-4 rad, 1 cm/s and a float32), the squeeze rule's clocks (`endAgo`, `endReach`, `endSqueeze`), the
  drift state, a wreck's rest timer (`restS`; asleep ⇔ `restS >= WRECK_REST_S`, written after every wake in a restore, so a wreck that lay asleep or resting live is asleep or resting on the same second in the replay, not woken to run rigid steps the live car skipped) and where it fell asleep (`sleepX`, `sleepZ`: a steer turns a sleeping wreck about its masses' centre, so its body is not that spot, and `stirNear` asks about the spot: seed 1's sleeper restored at its body woke a step early), the
  weight borne on it (`CarSurfaces.borneState`: a rider that stepped after it in the last slice left its weight to this step's first
  contacts) and each wheel's contact as the last rigid slice left it (`wheelHit`, `wheelsDown`, `airborne`, `hardTouch`, `yielding`:
  that slice's lift moved them, so a fresh read of the pose (`readContact`) is not them, and the drive grips with them: a car on another's
  roof read one wheel less and drove 0.016 m/s off in its first step, seed 9's fifth clip 62 m by its end). A wreck on its masses reads its hubs' contact again.
  It holds each drawn wheel's turn and rate (`wheelSpin`, `wheelRate`): a popped wheel leaves at its drawn turn (`dropWheel`), and a restore that zeroed them
  popped seed 18's car 0's wheel turned otherwise (`flight-block.test.ts` "pops its front-left wheel").
  The wreck's `squash` and `buckle` are stored as doubles in the clip header.
- **The solver state as doubles** (9). `simState` writes each scalar, and every mass, beam, sensor and cluster number, as a
  double: a restored wreck is bit for bit the live one. It includes the hit vectors (`impactLocal`, `impactInward`), the body
  frame, the body's up as its last structure step took it (`frameUp`: a wreck that rides its body takes no such step, and whether its hubs stand
  planted reads it: a rolled wreck restored upright clamped as a planted one when a touch woke it; `frame-up-state.test.ts`), the ground samples, the shape clusters' fit state (`Rprev`, `rotQ`, warm start) and the clocks (`elapsed`,
  `lastContact`, `lastPower`, `contactAt`, compared by holds of whole steps). A car with a part torn off carries it whether or
  not it crashed: its netplay wreck section alone leaves the hit frame zeroed (`impactInward` (0, 0, 0) for the intact car's (0, 0, -1)) and, when no skin
  bake ever ran for it, the skin inputs zeroed too: `StreamedDeformation.writeNetState` leaves such a car its rest mesh, where skinning from zeros collapsed
  its body, hood, boot and glass on the origin (owner flag ZD1Z-TQXR: a player's car with a torn mirror replayed as a bare frame until the first contact baked a skin;
  `engine-record-bystander.test.ts`). A netplay client's gun-killed car and a held reset's undented car read the same way.
- **A frozen wreck's body vectors**. A wreck's masses ride its rigid body's own velocity and spin vectors (`DeformRig.bodyV`, `bodyW`: `followGroup` hands them
  over, and `rideBody` clears a driven wreck's spin on them). A wreck the epicenter activation froze runs no `followGroup`, so one a keyframe restored frozen rode
  the reset's detached zeros: its masses at rest and its body's spin never cleared. A frozen sedan driven up an embankment replayed rolled onto its side, 16 m from
  the monument it had turned into live (owner flag HWZM-ADDP). `DeformableCar.solverState` hands a restored wreck its own vectors (`replay-fidelity-epicenter.test.ts`).
- **The cage is the sim's alone** (52). A car's contact shape, its cage (`CarCage`), is fitted from the skin the *sim* bakes (`DeformState.stepCrush`:
  every step of a crush window, a load crush's step, and outside a window any step that finds a body mass 2 mm off its last bake) and from its parts' state
  (`hingePose`), never from what was drawn: drawing writes the mesh from the last bake and solves nothing (`engine/cage-draw-independence.test.ts`:
  a race with and without an extra `updateSkin()` on every car at every step is bit-identical). The fit is skipped while no mass or hub moved
  `REFIT_EPSILON` (1 cm), no cluster map or cage corner changed enough to move a vertex that far (`mapReach`, `coReach`), and no panel flag changed or panel tip moved `REFIT_EPSILON` (the pose of a torn-off or shattered pane is not read), so what a car stands on depends on that fit's history: a keyframe carries the cage's last-fit inputs as float32
  (`CarCage.writeState`: 408 doubles, the fit reads exactly those floats), each cluster's skin fit (`skinRprev`, `skinRotQ`) and the
  cage and baked flags, through `DeformableCar.solverState`. A wreck's solver state is 2837 doubles (23 KB) per keyframe, 619 of them these.
- **The course's memory** (9, 23). Each keyframe carries per car its wall contact history and road projection hint, and the
  race's knocked props and leaning posts (`RaceField.remember`, `knockTo`, `leanTo`): a replay starts from the course the live race had. From there its own cars lean and
  break the posts they meet; a post a car the clip leaves out leans during the clip stands as it did at the start (one it breaks is listed below).
- **Props knocked by cars the clip leaves out**. A knocked prop is gone for every car, so a clip car that reaches its place
  finds nothing there in the record. `CrashRecorder.knock` keeps each knock with its step and car; a clip lists those of its
  steps by cars it does not carry (`HighlightClip.knocks`: step u32, prop u16, after the ejections) and the replay knocks the
  prop before that step runs (the clip's own cars knock theirs themselves). Seeds 18, 31 and 64 of the city sweep replayed a wreck 0.1 mm to 0.7 m off without it.
- **Wrecks stirred by cars the clip leaves out** (80). A wreck at rest sleeps (its rigid step is skipped) and wakes when a car that moves comes
  within `REACH` (2.5 m) of where it lies (`stirNear`, which reads every car's roof in the world). A racer driving past a sleeping wreck, too far
  from the crash to be carried, woke it in the record; the replay world has no roof for that car and the wreck slept on, so its settling differed (4e-8 m the step it woke,
  then a pile's push-out: seed 1 of the city sweep, 0.22 m). `stepWorld` notes the slice a sleeper was woken in that way (`DeformableCar.stirSlice`), `CrashRecorder.endStep` keeps it with its step
  and car, a clip lists those of its steps and cars (`HighlightClip.stirs`: step u32, car u8, slice u8, after the knocks) and the replay
  wakes the wreck at that slice (`World.stirs`). `engine-record-stir.test.ts` replays a clip whose wreck a car the clip leaves out drove past: exact with the stirs, 2.5e-5 m off without.
- **Torn parts and popped wheels stirred by cars the clip leaves out** (84). The same wake for loose bodies: a torn part or a popped wheel at rest sleeps (`stepLoose`) and steps again
  while the roof of a car that moves (any but its own car's) is within its reach (`stirNear`, as a sleeping wreck wakes), settling a little each slice and sleeping again. The replay has no roof for a car the clip leaves out, so the body
  lay still where the live one settled (3.9e-8 m the first slice in `engine-record-part-stir.test.ts`). `stepLoose` says it woke by a stir, `CarParts.stirredBodies` keeps the slices of the step each loose body
  was woken in (`stepWorld` sets the slice's bit), `CrashRecorder.endStep` joins consecutive slices into runs (a car parked by a part is one run, not a slice each) and a clip lists those of its cars
  (`HighlightClip.partStirs`: step u32, car u8, body u8 (the car's parts by slot, then its wheels), slice u8, slices u16 = 9 bytes a run, after the stirs); the replay wakes the body at each slice of the run
  (`World.partStirs`). A stir by one of the clip's own cars is listed too (the replay makes it anyway): in that test the pair's own wrecks, once at rest, make none and the passer 1 (9 bytes, 50 slices).
  Exact with the runs, off from the passer's approach without them.
- **Figures run down by the clip's cars** (87). A guard a car runs down on the National Mall's lawn is a thrown ragdoll (`FigureStrike`, `scenes/figure-strike.ts`: the guard's index, -1 for the VIP, the striking car, where he stood and faced, and his launch velocity and spin, all float32-exact).
  `CrashRecorder.strike` keeps each with its step (a copy, the last `MAX_STRUCK` (64)); it is no moment, so a strike never makes a clip or scores one. A clip lists those of its steps by cars it carries, in step order, the car as the clip's own index
  (`HighlightClip.strikes`: step u32, car u8, guard u8 (255: the VIP), then 11 float32 = 50 bytes each, at most `MAX_STRIKES` (16), after the part hits). `ClipSim` hands them out as their steps ran (`takeStrikes()`, `car` the engine slot) and the reel
  throws the figure from the recorded numbers (`ReelHost.strike`), so the replay throws the guard the live race threw. `engine-record-strike.test.ts` holds the recorder's side and the replay's hand-over; `reel-codec.test.ts` the wire.
- **Hits from the dummies' world** (177). A thrown torso on a pane, and a knocked prop or carton on a part that stands out of a car's body (a mirror, an unlatched door, boot lid or hood, a hanging quarter
  panel: `LooseProxies`' stand-ins), reach the sim one way, `LAG` frames after the world's frame, on the authority only: `applyHit` → `DeformableCar.hitPart` (a pane cracks or shatters, a mirror or
  panel past its gate leaves, a door, lid or hood swings). The replay used to re-run that world to get the panes, which is not the live run's world. `CrashRecorder.partHit` keeps each hit the sim applied with
  the step about to run; a clip lists those of its cars after its first step (`HighlightClip.partHits`: step u32, car u8, part u8 (`HIT_PARTS`), energy f32, push 3×f32 in the car's frame = 22 bytes,
  at most `MAX_PART_HITS` (256), after the part stirs); `ClipSim` applies each before its step runs, and a reel's own dummies' world strikes nothing (`engine.ts`: no authority while a clip plays).
  `engine-record-part-hit.test.ts` holds it.
- **The guard squad** (91). A figure run down is thrown again from the clip's strikes (above); the guards still standing are a different matter: a clip recorded only the strikes, so a replay drew no guard until a car threw one. A clip of the National Mall carries the White House squad
  (`HighlightClip.squad`, `LawnGuard`: `scenes/lawn-guard.ts`): its **state at the clip's start** (`LawnGuard.snapshot`: the alarm clock, the target and, per guard, his mode, place and facing, float32; `CrashRecorder` takes one with every keyframe, so the clip starts from the one at its own keyframe) and the
  **decisions it made in the clip's steps** (`SquadEvent`: the alarm raised or lowered, the target changing, each shot with its guard, car and hit, each guard run down; 8 bytes each, step u32 and four u8, in step order, at most `MAX_SQUAD_EVENTS` (2048), after the strikes). `ClipSim` steps a squad of its own
  (`ClipSim.squad`) alongside the cars: after each step it applies the step's decisions (`LawnGuard.apply`) and moves the guards the way the live squad moved them (`LawnGuard.follow`), so a guard running out of a door, standing at his post aiming, running back in or lying run down is drawn where, and as, the live run had him; the grounds draw that squad
  while a reel plays (`ReelDirector.squad`, `RaceDirector.frame`), on a netplay client too. The shots are drawn from the recorded decisions too: the flash and the tracer, and sparks off a car they hit.
  Why not step a `LawnGuard` from the cars and the seed, or keep the guards' poses per keyframe. A `LawnGuard` decides from every car on the grounds (the lowest slot there is its target; the cars that run a guard down; the hits it counts against each car), and a clip carries only the cars of its crash and its bystanders, so a squad stepped from the clip's cars alone
  fires on nobody when the car it fired on is not in the clip, and a guard a car the clip leaves out ran down would stand up again; keeping the stream seed and its counters would also have the replay re-run the kill (`DeformableCar.disable`) the recorder already keys. Poses per keyframe would be one per second in the clip (the clip keeps no keyframe between its first and a put-on-a-spot one),
  interpolated between: a guard running at 4.5 m/s turns at his post inside that second and a guard run down vanishes at the wrong step, and the shots would have to be recorded anyway. The decisions are what the live squad cannot have differently, they are a few hundred bytes (a clip of 5 s of fire at eight shots a second: about 330 bytes, the state 168), and a replay of them is exact: the replayed
  squad's modes equal the live run's at every step and its places agree to float32 (`engine-record-squad.test.ts`). A shot at a car the clip leaves out is not listed (nobody sees it fired), the target such a car is names it only as one the clip leaves out (the guards aim, and keep the facing they had); a guard run down by a car the clip leaves out is listed
  and lies down at that step with no ragdoll (the clip's strikes throw the cars' own). The replay's squad throws nothing and kills nothing: figures come from `strikes` only, so each is thrown once, and the engine kills are the recorder's keyed ones. What is left: a race finishing while the guards are still running leaves them frozen in the live sim (it stops stepping the squad) and moving in the replay of its last throw-hold steps.
- **Torn parts and popped wheels where they lay** (93). A car that had a part off before the clip's keyframe is restored from its netplay state, which says only that the part is off, so the replay threw every one of them off the car afresh at the clip's first step (owner flag KGXD-SC0N: a car whose hood, doors and bumper lay on the road began the replay with them flying round it). Each keyframe now carries, in front of a car's solver state, a loose block (`CarParts.looseState`, `part-state.ts`): a mask of the loose bodies (the part slots, then the wheels) and per body its pose, velocity, spin, whether it sleeps, flies free and is drawn, where it sleeps, its dents' record and a part's box (39 doubles, in `PART_STATE`'s keyframe count). `ClipSim.spawn` puts them back after the net state; they then step, sleep and wake (`partStirs`) as the live ones did, to the bit (`engine-record-loose.test.ts`: a door, a quarter panel and a wheel off from the first step, a hood in the air at the keyframe). A torn shell's body skin is the keyframe's, not the one it was cut from: the order in which a car's torn shells were hidden past `LIVE_SHELLS` is not kept (`CarParts.liveShells` is rebuilt in slot order). It flies as the box it was measured as when it tore (`halfBox`), not as its shell drawn on the keyframe's skin: an arch torn while its car still crushed is a box of another size there (`part-state.test.ts`). The clip's size estimate (`CLIP_SHARE`) does not count the blocks (at most 6 KB a car, 312 bytes a loose body). Every reel replays on the field's own cars, the ones that recorded it: a body the respawn puts back on its car (`resetVisual`) is put back as a new car's, its box, sleep and dents' record cleared (`clearShape`, `clearDents`), so one torn after the keyframe leaves its car with the recording's numbers, not the last run's (`engine-replay-reuse.test.ts`).
- **The course's VIP** (93). The National Mall's Konami secret brings a VIP out of the White House to the player's car: he rides in its passenger seat and is thrown with the driver. The sim never knows him (`VipEscort`, cosmetic), so a replay drew no VIP whatever its race had: not in the seat, not thrown, and (in a saved clip, watched on a fresh course) the replay's grounds ran the *viewer's* escort. `RaceDirector.frame` tells the recorder, once per drawn frame, which car he rides in (`CrashRecorder.vipRides`: only a change is kept, with the step); a keyframe keeps it as of its step and the clip carries it as `HighlightClip.vip` (the clip car he rides in at the start, then each change with its step, after the squad). `ClipSim.vipRide` follows it (the engine slot, -1 for none) and ends it with the throw of that car's driver, which `take()` marks `vip`; `ReelDirector.launch` hands every driver of a look to the host (`ReelHost.eject`) and then each VIP with his (`ReelHost.passenger`, `RagdollSystem.throwPassenger`), the order the live race does it, and while a reel plays the grounds draw the clip's VIP seated (`ReelDirector.people`, `GroundsArt.frame`, `VipEscort.replay`), never the race's own walk. What is left: his walk out to the car is not recorded (a clip that begins while he walks shows him from the step he is in the seat). The live throw needed a fix with it: `RagdollSystem.throwPassenger` threw him only when his driver's was the latest throw, so a head-on that threw both drivers in one frame never threw him (`engine-ragdoll-passenger.test.ts`); the system keeps each driver's throw until his passenger goes. `engine-record-vip.test.ts` holds the chain: recorder, clip, replay seat, the throw, and the flights within 5 cm of the live ones over the first frames.
- **The world's step schedule** (23). A step runs 1 to 3 slices of 1 to 3 SAT passes, decided by every car in the world
  (`World.shape`), and a replay of a few cars cannot work them out: the clip carries it (`World.plan`).
- **The lone cars of a step** (lone-car steps). In a step cut to fine slices, a car that nothing can reach runs the step as one slice of its whole length (`World.loners`, `stepWorld`; `CONTACT_PARITY.md` "Lone cars"). Which cars that is depends on every car in the world, the clip's or not, so the clip carries it as it carries the schedule: `HighlightClip.lone`, per step a mask over the clip's cars (bit j: `cars[j]`), which the recorder maps from the race's slots (`CrashRecorder.endStep`) and `ClipSim` hands the world (`World.planLoners`). On the wire only the steps with a lone car are written: their step (u16) and mask (u32).
- **Masses touching** (23). A car that only pressed its masses or a door on a clip car is in the clip (`touch`, `partContactPair`).
- **The engine's step is a float32** (`Math.fround`), which the recorder stores whole, in the engine and the recording harnesses
  alike. Part tearing runs in the fixed step (`Car.stepBreakage`), never per rendered frame, so a replay drawn at another
  rate than the live sim ran does not diverge (`vehicle/render-cadence.test.ts`).

A car whose parts, panes or lamps were disturbed but which is not a wreck (a door a sideswipe left ajar) carries its section too
(`carriesWreck`), without solver state. What is left: the engine-to-engine caveat of netplay, below.

**Cost.** `ClipSim` on the race head-on clip (4 cars, 1728 steps): 82.3 us a step. A clip is smaller than before, as it
holds one full keyframe and not three to fifteen: a start-of-race pile-up of 16 cars was 851 KB (1 wreck-filled keyframe per
second) and is 304 KB; the city sweep's clips are 160-230 KB (9-23 cars) where 250-600 KB were cut to fit. A saved clip
of an older version is refused as `version`.

**Drawing.** The sim only has whole recorded steps (1/240 to 1/114 s of clip time), and the reel plays the hit at about
1/30 of that, so most frames land inside a step. Measured on city seeds 5 and 6 (3 clips each, the camera and the focus
car per rendered frame at 60 and 240 Hz): 87–88% of the slow-mo's frames at 60 Hz and 97% at 240 Hz drew the focus car
where the last frame had it, and a car-mounted camera saw 420–470 m/s² (60 Hz) and 6600–7500 m/s² (240 Hz) of second
difference (p99). `advanceTo` therefore runs the step `until` falls in, and `ClipSim.present(until)` draws every car
between the pose before that step and the one it left (a car the step put on a spot, more than `TELEPORT` away, stays
where it landed). The sim's own state is never the drawn one: `advanceTo` puts the
exact state back first, the quaternion as well as the Euler angles (a rigid-flight or falling car's quaternion is the sim's
own, and quaternion to Euler to quaternion is not exact: stunt clips ended 1.1e-12 off at 60 Hz and 2.6e-13 at 240
before; `engine-highlights.test.ts`: a replay with a drawn frame inside every step ends on the same state as one
without, on the city's ramming clip and on every stunt clip). The chase shot read the wreck's own velocity, which swings 4°
and more a frame, so `ClipSim.heading` low-passes it (`foldHeading` in `shot-cam.ts`, over `HEADING_TAU`, 0.3 s, per step;
the Auto cam folds the same heading per frame). Second difference p99:
0 stalled frames; slow-mo 0.1–10 m/s² at 60 Hz and 0.3–5 at 240 Hz; run-in at 60 Hz 310–390 (was 2850–5200) and 21–117
rad/s² of rotation (was 480–490); chase aftermath at 240 Hz 2200–4200 (was 29000–35000).

**One blend for live play and the reel (Stage 1).** `ClipSim` draws through the engine's `PoseBlend`, not a blend of its own: each run step
is bracketed by `blend.begin` / `blend.end`, and `present(until)` is `blend.present(cars, u)`, so every car's group, class body, hubs, torn
parts, popped wheels and crush skin are drawn between the pose before the step and the one it left. Before, only the groups were: in
slow-mo a torn part moved only when a step ran (DYZ7-QCXS `6.bumperF` on 27.8 % of the frames it moves on, `3.archFR` 45.3 %, torn parts
91.5 % / 94.2 % at 60 / 120 fps). After, on the same clips and window (2.8-5.8 s, `shot.sh --frames`): car groups, class bodies, wheels and
torn parts 1.000 on both clips at both rates. The engine hands the sim's own poses back after the draw (`PoseBlend.restore`) and does not
present the world pace's alpha while a reel plays. The attached hinged parts (hood, boot, doors, mirrors, bumpers, panels) are written once a frame by `updateSkin`, not by the step, so the step bracket left them at step poses (owner: "in slow-mo hoods are like ratcheting"): `PoseBlend` also keeps each one's last two local poses (`PartTrack`, as the skin) and draws the frame's time between them; the reel, which skins after `present`, calls `blend.refresh()` to draw those writes. `engine/replay-blend.test.ts` holds every class, the hinged parts' local pose and the crush skin included, at 95 % of its moving frames at 0.1x and 0.2x, with `presentSkip` off and on (a car whose `partWrites` has not moved and whose last segment is over is not looked at: 0.1-0.3 us per still car; a hinge's 3 frames before its first move and after its last are not moving frames: the part cannot change there).

The tyre hold (`TyreSkin`, a crushed hood or fender held off a standing tyre) rewrites the body and bonnet skin on every frame the drawn wheels moved, and in a reel the wheels are drawn blended, so it rewrote them on every slow-mo frame: `SkinTrack` took each rewrite for a new step's skin, opened an empty segment and drew the step's skin as written (owner 2026-10-21: "looks kinda like a slideshow in slomo in race highlights"). On a city head-on clip at 60 Hz (41 slow-mo steps of 14.6 frames) the body skin's points moved in x and z on 15 % of the frames inside a step, and the blend drew on 70 of 1138 such frames of the crushed cars. A write within the step of the last one is that step's skin again: `SkinTrack.take` keeps the segment's start and takes the write as its end, so the hold's lift is drawn and the crush between the steps too.

## The reel

`ReelDirector.play(reel, startAt)` loops [`FLIGHT_S` (3 s) overhead flight → clip] over the reel's clips from
`startAt` (this browser's `performance.now()` seconds). Wall time decides everything: which clip, the clip time, and
the shot. A peer at 45 Hz and one at 60 Hz therefore frame the same camera at the same moment
(`engine-highlights.test.ts`: under 1e-6 m or rad over 200+ moments).

- **Timeline.** `clipTimeline` steps the phase.ts crash clock at a fixed 1/120 s: 1× up to `PRE_IMPACT_LEAD` (0.2 s of game
  time, a driver's reaction time, owner 2026-10-09) before the recorded first impact, then the slow-mo eases in at the rate
  that reaches the slow scale as the cars meet (`easeTimeScale`: about 0.8 wall s; the live sandbox's `preImpact` uses the
  same constant and ease), the crash clock's `impact` phase starts at the meeting, and the slow-mo is held `CONTACT_HOLD`
  (6.3 wall s) past the cars meeting and
  `THROW_HOLD` (6.13 wall s) past each of the crash's own throws that comes while it runs (owner 2026-10-07: +40 % and 2×
  of the 4.50 s and 3.65 s timed on main; owner 2026-10-25: the throw hold 16 % shorter, "lingers on people too much"), then back to 1× to the clip's end. Each later hit of the clip's scope
  (`ClipHit`) is a crash of its own (owner 2026-10-19, "each crash its own slow-mo"; `laterImpact`): one that lands while a
  slow-mo holds, or whose lead (`PRE_IMPACT_LEAD`) has opened while it holds (a hit 0.28 s on, 8.8 wall s into the slow-mo, has nothing to hand back to 1× and drop again from: the clock stays in impact/slowmo, not back in approach), holds it `CONTACT_HOLD` past itself; one after the hand-back drops the clock back to approach
  `PRE_IMPACT_LEAD` before it, eases back down with the first's ease (from wherever the ease back up had got to, so it
  reaches the slow scale early and the lead plays slower than the first's) and holds `CONTACT_HOLD` past it. A throw holds
  any running slow-mo, the first's or a later hit's. The owner's flagged pile-up C04P-2WMS (hits 3.313, 3.946, 4.133 clip s)
  played its later hits at 0.69× and 0.77× in a 14.8 s clip; they play at 0.032× now, in 30.1 s. A one-hit clip's timeline is
  unchanged to the bit (`clip-timeline.test.ts`), so the bench's scripted head-on (one hit on each bench course, 14.9-15.4 s)
  replays as it did. The reel mirrors it into the engine's
  clock, the clip's hold too (`PhaseClock.hold`: to the last slow-mo's hand-back, which the crash cam's window follows), so the letterbox,
  the HUD and the crash cam behave as in a live crash.
  A race that ends as a driver is thrown (Survival's run-ending throw) would leave his clip no hold, so at "over" the
  recorder runs on (`CrashRecorder.over`) until `THROW_HOLD_SIM` (6.13 × 0.032 = 0.20 s of race) past the last throw,
  then files: every hold plays whole on recorded motion.
- **Fudge.** The crash starts `PRE_IMPACT_LEAD` before the cars meet, where the replay's contact is still being worked
  out (owner 2026-10-10: cover the impact point with sparks "where it's probably still cooking"). From the slow-mo's start
  until the meeting the reel calls `ReelHost.fudge`, at most every `FUDGE_GAP` (0.08 wall s), with the clip's recorded
  first-impact point and a strength: `SparkSystem.poof` and `DebrisSystem.burst` scaled by it, nothing else. The strength
  (`fudgeStrength`) goes by the farther drawn body of the first impact's cars (both cars of a pair; the lone car of a wall
  hit), its plan distance to the point (`bodyGap`: the car's `planBox` where it is drawn): 1 within `FUDGE_FULL` (0.3 m),
  nothing thrown from `FUDGE_NONE` (1 m) on, linear between. So no burst hangs in empty air ahead of cars still metres away,
  and none sprays off a parked car's bumper while the car that will hit it is still coming (owner 2026-10-21: up to 12 m and
  50 steps early before this gate). The live sandbox gates its fudge the same way, on the point and the cars `pairEta` (or
  the slab's `contactEta`) predicts. Race and derby have no live slow-mo, so no fudge.
- **Hit sparks.** `ReelHost.hit` throws the sparks of the replay's strongest contact (`World.strongest`, the last step's
  hardest), at most every `SPARK_GAP`, and only when a step has run since the last look: the slow-mo between steps and a
  solo view's hold on the last frame never throw one step's contact again (owner 2026-10-18: sparks "continuing post reset
  for the loop"). `ClipSim.restart` drops the last step's contact too, so a play never starts on the last one's.
- **Stepping.** The replay runs up to 10 ms per frame, and 6 for a second after a frame over 20 ms (`BUDGET`, `stepBudgetMs`): a PC that just
  misses 60 pictures a second would else miss every other one. A frame that falls behind catches up over the
  next ones.
- **Late join.** A peer that reaches a clip more than `JOIN_LATE` (0.25 s) in (a late join, back from the solo view, a
  stalled tab) hovers over it until the next flight instead of replaying seconds in one frame. The hover is set up once
  at the clip's opening (`setup`: sparks, debris, dummies and wrecks of whatever played before are cleared, cars at the
  clip's start): the FX advance by the frame's sim time, which a hover has none of, so the sparks and debris of the
  watched clip left behind (18 sparks and 12 debris pieces after a Watch put back, measured) hung frozen over the point.
- **Cars.** While the reel plays, the engine's own sim is paused. Every car but the clip's is hidden, and all of them
  are restored when the reel stops. A hidden car stands where the clip before left it, so the dummies' world takes it for gone while a reel plays
  (`RagdollStepper.drawnOnly`): solid, it stopped a driver thrown in the next clip on the same corner and held him with his legs through his own roof. A clip car the record had put away (a Survival cop waiting off the course until it drops in: `RaceField.putAway`
  parks it at a spot `RaceDirector.stored` knows) is hidden where it waits, until the keyframe of its placement puts it on the road (`ClipSim.pose`,
  `ReplayScene.stored`); drawn, it floated 4 km out in the opener's sky for the first seconds. The shots, the sun's shadow box and the heading follow
  `ClipSim.subject`: the clip's focus once it is on the road, until then the first impact's other car.

### Cameras

Each clip's shots come from `mulberry32(seed ^ clip)`, so the same seed gives the same shots:

1. an opener at clip time 0;
2. a run-in about a second before the hit;
3. the aftermath, once the crash cam hands back (`crashCamEnd` of the clip's hold).

**A spectator in free fly when the reel opens** leaves it (`EngineReel.reelFrame`, on the frame the reel starts): the free eye parked over the
race held the whole reel, over an empty road at the figure-8's crossing (68 m from the hit, the crash cam never on screen), with the
HUD still naming Free. View flies free over the reel again (the free eye holds the camera there, `engine-free-cam.test.ts`;
`engine-reel-free.test.ts` stages the crossing hit).

**No lens in metal.** A wheel mount is taken only clear of every other car (`DutchCam.clear`); a held shot with a car at its lens, or (asked twice a
clip second) with its own car out of range or hidden, becomes the chase (`ShotCam.dropInMetal`, `shows`); a crash cut ends once a car is at its eye
or a flying body fills its picture (`fillsPicture`).

**Every crash on the crash cam** (owner 2026-10-19: "continue through the subsequent crashes with their camera angles, then
once crash moments are done with, the camera follows the ejected person"). The clip lists the impacts of its scope
(`HighlightClip.hits`: when, where, between which cars). Each holds a slow-mo `CONTACT_HOLD` past itself and the timeline's
hold runs to the last slow-mo's hand-back (`clipTimeline`), so every later hit lands at least 5.9 wall s before the crash
cam's window ends (`crashCamEnd(hold)`) and plays on the crash cam; the ride-along waits for the window. C04P-2WMS (hits 1-3
at wall 3.75, 13.95, 20.07 s): the crash cam handed back at 9.92 s and hits 2 and 3 played on a context shot; now the crash
cam holds 3.12-26.12 s, on hit 1's crane, hit 2's own crane from 13.23 s and hit 3's own long lens from 19.40 s. The context
shot (a fixed eye over a hit after the hand-back and the one before it) had no hit left and is gone. The judge
(`reel-view.test.ts`) checks every impact point of every clip at its own time on three screens (desktop beside its panels, a
phone on its side and upright), and the earlier one still in frame when the camera changed between two hits, unless the
change is the crash cam onto that crash's own axis (owner 2026-10-19, "new angle per crash": the cut may lose the wreck before).

The crash cam begins before its car reaches the hit (the first cut's pick runs over the lead-in), so it is aimed at the recorded
point's height (`ClipHit.y` of the first hit), not at the first car's height as the sim has it then: a wall hit on a kicker 9 m
up was aimed at the ground under it (the hit at ndc 5.2, out of the frame).

A hit inside the crash cam's window (the car keeps being hit while the held cam stands on it) is looked at by the held cam
itself (`ReelDirector.lookahead` → `CrashHold.later`): its aim turns to the impact `HIT_LEAD` (0.75 s) before it lands and
stays `HIT_KEEP` (0.3 s) after, and `heldCut` picks the cut whose eye has room and sees the car and every impact still to
come, falling back to the cuts that see the car alone when none sees them all. A later crash also gets its own axis
(`CrashCam.retarget`): as its look begins a `CrashPick` runs on its point at `PICK_RATE` and the cam moves onto it once the
pick has an eye there, even where the wreck before leaves the frame (staged reel-view clips: 2 later hits, both on their own
axis, the earlier point at ndc -2.95,-1.76 and -1.75,0.41). A driver thrown in the clip's scope is one more such beat (`LaterHits.thrown`: it
keeps the axis), aimed at his torso as he leaves the pane (owner 10-06: the throw is visible from the camera at the moment
it happens; the ride-along no longer takes it).
The held cam's lens opens past its cut's own to keep every beat of the moment in the frame of the narrowest screen (`fovFor`, never past `WIDEN_MAX` 70°), eased at `WIDEN_RATE` (8/s, twice the aim's `HOLD_AIM`: the lead's 0.75 s then finds it fully open, where the aim's rate left it 5 % short), except on the first frame of a held cut: a cut change (`heldCut` moved the shot, say crane to long lens as two drivers are thrown) is a new eye with a new own lens, so the opening is taken whole there (`CrashCam.widenCut`), not eased up from the last cut's. Eased, the long lens (21°) stood at 26° on the frame the throw came and one of two drivers thrown 3.2 m apart sat at NDC 0.81 on the phone-portrait layout (margin 0.8); now 36° there, in frame.
Once a later impact or a driver thrown is in the window, the aim is the middle of those beats alone (`holdAim`): the first hit stays one of the lens's points (the frame keeps it) but no longer one of the aim's. Two drivers thrown from a hit stand to either side of it in the frame, and a mean over the hit pulled the pair 0.03 NDC off the middle of the free strip on the phone-portrait layout, so one sat a pixel under the standings list's margin (city staged +0.13, seed 8). The middle is the one the eye sees (the mean of the directions to them): the mean of their places left the nearer driver farther out in the frame than the other (0.202 against 0.170), and in the same clip, its cars reset beside the traffic, he sat a third of a pixel under that margin with the lens at its cap.

A shot is one of: chase (behind the car along its travel), trackside cinematic (`CineCam.pick`, searched in full when
the shot starts, so the pick depends only on the poses and the seed), wheel-well dutch (`DutchCam.place`: of the eight
mounts, four wells looking forward or back, the one seeing the most of the clip's other cars, the first from the seeded one
among ties) or a high static eye 22 m off the crash (the seeded angle, else the first eighth-turn from it whose eye is clear
and sees the car). A wheel mount hangs `DUTCH.out` outboard of the drawn tyre or body, whichever stands further out (the
monster's 1.73× tyres put it 0.7 m further out than a sedan's), level with the drawn tyre's top, and is skipped while its own
car's open or torn door, hanging panel or lid covers the lens (`DutchCam.clear`: its lines to the frame's centre and to the
car's flank at the end it looks toward, raycast against those parts' drawn triangles); no clear mount, the chase. The Auto
cam and the Wheel cam view leave a mount once it is covered. The shot picking and posing is `present/shot-cam.ts` (`pickShot`, `ShotCam`), shared with the Auto
spectator cam (`present/auto-cam.ts`: the same kinds and pool order run live on the watched car; when the Auto driver goes on to another car the old shot stays on the old one until the new one's opener is found, and with eight or more cars standing within 15 m only high and trackside shots are cut, the high one round the jam's middle). Every searched spot
(trackside, high, each crash-cam eye) must pass `camUsable` (`present/spectate-cam.ts`): 2 m of room round it
(`clearSpot`: 12 flat samples, one up, one down) and a clear sight line to the car now and over the next seconds. Each
shot is framed from the car as it stands at the shot's own clip time. The crash cam
(`beginCinematic(..., crashCam = true)`) takes the hit itself, as it does in a sandbox crash. On a course, and in the
sandbox (lamp posts, barrier, balls: `sceneSight`), it stands on the ground at the hit and turns its axis (`crashAxis`: as
hit, reversed, the quarter turns) to the one whose three cut eyes see the hit from furthest out, pulling an eye in toward
the hit (no closer than 3 m) when a wall is in the way. A cut with no usable eye is left to the chase / reel camera.

**Cars and the crash cam's eye** (owner 10-10: the camera shouldn't spawn inside a car or with a car between it and the impact point; cars above or below are fine). Each car is its tight box, `CAR_HALF`'s footprint turned with its flat heading, from the ground under it to its roof (`withCars` puts them in `Sight.cars`). `carsBlock` (called where `Sight` is consulted, in `SightLines.begin` for every `camUsable`, not per cut) rejects an eye inside a box (grown by `CLEAR.pad` all round) or with a box on its straight line to the point it films (up to `CINE.stop` short of it: the hit's own cars touch the point). The line is clipped to the box's footprint and height, so a car over or under the line is no wall. Inputs are the cars' poses when the pick is made and the course: the reel's crash cam (`ReelHost.crash`) and the sandbox's (`beginCinematic`; both through `crashSight` in `engine-core.ts`) are picked against the cars as they stand at the hit, a later crash's axis (`CrashCam.retarget`) against them as its look begins. The held cut's re-asks (`heldCut`) already have every car but the focus as cylinders. Pinned in `present/engine-cine.test.ts`.

An eye counts as usable only if it passes `camUsable` at 9 times from its cut's start to its end (`CUT_SAMPLES`): the eye
pans (long lens), creeps (bumper) and turns (crane) through its cut, and a pick made at the middle alone let eyes drift
into a wall or behind a corner at either end (tested at 17 times: 36 of 549 eyes on rally, 75 of 432 city, 61 of 761 stunt,
0 on oval; now 0, 0, 0 and 1 of 730). `solid` no longer projects each point onto the road from the last query's segment: where
stunt's course crosses itself that left the walls of the wrong road in charge (1 of 544 eyes read differently by what was asked
before). `Sight.grid` (`roadGrid`,
8 m cells over the course) names, per cell, a path sample on each stretch of road near it (up to 3), and `solid` projects from those
windows: a trackside pick costs what it did (0.40 / 0.59 / 0.48 / 0.41 ms mean on oval / rally / city / stunt; 0.44 / 0.62 / 0.50
/ 0.41 before), and the grid builds in about the time `raceSight` already took.
The aim is where the camera looks, not always where the hit is, and the reel judges a hit at its car's origin height + `AIM_UP`. `hitAim` aims `AIM_UP` over the road, or over the recorded height when that is higher. What the record holds depends on the hit (`HitSource`): a wall hit records the car's own origin, so its judged point is `y + AIM_UP` (the aim itself, except for a car sunk into the road: the city wall hit 0.11 m under it, where the crane's eye behind the wall cleared the lip by 5 cm at the aim and by none at the car); a car-to-car hit records the contact, the overlapping nodes' mean height, up to `CONTACT_ABOVE_ORIGIN` (0.7 m) over an origin (0.5 m typically, so the aim sits half a metre over the judged point). The reel reads which it is off the clip (`ClipHit.b` below 0 is a wall hit). The live sandbox's wall hits (`offerWall`, on the ramps and the rigs) carry the car's own height in their contact and `StrongestContact.wall`, and `beginCinematic` hands the crash cam `WALL_HIT`; every other live hit is taken for a car-to-car hit (`CAR_HIT`). `hitFoot` is the lowest point the reel may judge there: `y + AIM_UP` for a wall hit; for a car-to-car hit `AIM_UP` over the higher of the road (or the contact, if lower) less the hit car's own depth under the road (`HitSource.under`) and the contact less 0.7 m. The depth is read off the car as it stands when the first hit's pick begins, and for a later impact when the held cam begins to look at it (`CrashHold.refresh`, from `LaterHits.a`, `.b` and `.y`: a first crash can leave a wreck lower than it drove). A car-to-car hit in the air is tested at the contact's height, so it is over-strict by at most 0.7 m: the car's true origin is not recorded. An eye counts as usable for a hit only if its line is clear to the aim and to the foot (`seesHit`; `aimSink` is their gap, 0 under a centimetre): in the pick (`CrashPick.begin`'s `sink`), for every later impact a held cut looks at (`LaterHits.sink`), and in the shot the cars meet in (`frameShot` asks its spot about both points, aimed from the recorded point). The second `sightLine` costs a pick on a car-to-car hit 1.4-1.9 times a pick on a wall hit (measured whole, median ms per pick over the wall spots of each course, aim only / with the foot: oval 1.26 / 1.83, rally 0.63 / 1.05, city 1.10 / 2.06, stunt 0.94 / 1.47 on the shared box) and the pick counts it as two calls of its `PICK_RATE` budget; a wall hit on the road has no foot under its aim and costs what it did.
The crash cam's pick is `CrashPick`, a search that runs over the lead-in before the first cut (`CUTS[0]`, 1.3 s): `Cinematics.direct`
spends `PICK_RATE` (1000) `camUsable` calls a wall second on it, so at 240 Hz about 5 a frame, and finishes what is left 0.05 s
before the cut. Whole, the pick costs 0.6-1.1 ms median and 1.3-4.3 ms at worst (stunt); a frame of it costs 0.05-0.06 ms median, 0.13-0.19 ms
at p95 and 0.38-0.85 ms at worst, and it needs at most 34 five-call runs. Its answer does not depend on the slicing
(`engine-cine.test.ts`). Measured in Chromium on stunt (a seeded 12-lap, 15-car race, its reel at 240 Hz pacing, the tick
without the draw): over 150 frames after each crash-cam impact, 13 impacts / 1661 frames here against 11 / 1359 on main:
median 0.10 ms (main 0.20), p95 0.30 (0.30), max 1.40 (2.10), none over 4.2 ms on either.
Before that check, a wall hit filmed the back of the wall: 86–178 of each course's wall spots
(`engine-cine.test.ts`) put an eye behind it; after it, every cut has an eye on oval and city, and 14 of 186 (rally) and
55 of 272 (stunt, tight walls) wall spots have a cut left to the chase.

In a reel the crash cam keeps ONE cut per crash over its window (`CUTS[0]` to `crashCamEnd(hold)`: 1.3 s after the hit to as
long before the clip's slow-mo hands back as the sandbox's 6.1 s is before its 6.5 s hold, its cut times stretched evenly
over it), not the
sandbox's bumper, crane and long-lens cuts: `heldCut` picks the crane (else the long lens, else the bumper cam) whose eye
has `CLEAR.radius` m of room and sight of the car (`camUsable`), keeps its eye where its cut begins, aims at the hit until
0.3 s past it, then turns toward the car at 4/s, and re-asks every 0.25 s: it moves to another cut only when the held eye has lost room or sight (a wall,
building or a car in the way), and keeps its cut when none is usable that sees the car (the shot stays on the crash: handing those frames to the chase
camera cut away from a pile-up's later impacts, owner 2026-10-10); only when no cut has an eye at all does the reel camera keep the shot. Camera changes from the hit
to 7 s after, in the browser at 60 and 240 Hz: 4 before (bumper, crane, long lens, hand-back), 2 after (take-over,
hand-back). The sandbox crash cam still cuts three times; a later crash of a Fleet run while it cuts, once its crash's first
cut has played, starts the three cuts over on its own axis (`CrashCam.recut`, [`CINEMATIC.md`](CINEMATIC.md)).

**The ride-along waits for the crash shots** (owner 2026-10-10: "stick on the crashes a bit longer before going to a flying
ragdoll"). `ReelDirector.aim` runs the crash cam first; a thrown driver's ride-along takes the camera only when the crash
cam's window has closed (`CrashCam.holding`, or with the crash cam off its timeline end `crashCamEnd(hold)`, which every later
hit lies inside). It took over at the throw, 0.75 s after the cars met, before the first cut had played, since 10-03
(`c935d49f`). The live sandbox's `aimRigs` does the same: the crash cam's cuts first, then the ride (the range's own
dummy cam rides at once). `reel-crash-beats.test.ts` pins both: no ride frame inside the window, every later impact of the
window on the crash cam, no frame of the window on another camera.

The flight between clips (`overheadPose`) eases from the last clip to the next at 80 m, climbing over long flights. Its
eye trails the point it is over, so the view is never straight down.

The results sheet (a right-hand panel on a desktop or a phone in landscape, a bottom sheet in portrait) and the standings
list (top left) stay open over the reel. Each sends its box on the page as `reelCover` (`useReelCover`); while the reel
plays, `coverLens` takes the strip of the canvas clear of every open panel with the most room for a subject kept 10 % of
the view from every edge, and frames that room as a bare canvas's inner 80 % (the rest of the canvas shows what lies past
it), so every rig's centred subject plays in the free part, clear of the panels as of the canvas's edges.

**Hiding the sheet** (owner request 2026-10-13: the menu covered the reel, worst on a phone). `MenuShell` in sheet mode carries a
small tab on the panel's edge (the top edge of the bottom sheet, the left edge of the right-hand panel) that slides the
whole panel off the screen and back (200 ms), leaving the tab at the bottom or right edge of the screen. Hidden, the panel
is `inert` (nothing in it takes focus), `useReelCover` is sent no cover (so `coverLens` fits the reel to the whole view),
and `usePadMenu` stops navigating it: an arrow, Enter, Space, Tab, Esc or Backspace, or a pad direction, A, B, Start or Y,
only brings the panel back (the key does nothing else), and Backspace or Y hides it again. When it slides back in, the
cover is reported only after the slide (240 ms), since the panel's box moves while it slides. The hidden state is the
results screen's own (the sheet's component state): the standings sheet, a new mount, starts shown.

### FX tier

The reel has no FX switch of its own. A race keeps the tier the automatic tier settled on before it and is judged again from green + 3 s ([`CINEMATIC.md`](CINEMATIC.md) "Auto"); its end,
where the reel starts, keeps that tier, so a capable desktop plays the reel
on "high" and steps down if its frame work (main thread or GPU) exceeds the 60 fps budget for three windows. A manual pick keeps the user's tier through the reel. Switching tiers
only switches post passes: on the RTX 4080 laptop run, `renderer.info.programs` stayed at 84 before, through and after
a switch to "high".

## Netplay

The host runs the reel; clients never record.

1. At "over" the race calls `reelReady`. The engine packs the reel (`packReel`), sends it once on the reliable channel as
   `MSG.reelPart` frames (`NetPlay.sendReliable`, `messageParts`) and plays the *decoded* bytes itself at
   `now + RESULTS_DELAY`, the moment the results sheet opens.
2. The reel message is the type (`MSG.reel`), the seed (u32), the start in host-clock seconds (f64), then every clip deflated
   (`deflate-raw`). It is cut into frames of 32 KiB (`net/message-parts.ts`: `MSG.reelPart`, a flags byte `FIRST` / `LAST`, up to
   `PART_BYTES` bytes), so a reel of any size passes the relay's 240 KiB message cap and WebRTC's 256 KiB one: before
   (`NET_VERSION` 5-9) a reel over 240 KiB dropped whole clips (the seed-5 race sent 3 of 5). The reliable
   channel is ordered, so a client's `MessageParts` gathers a reel from its `FIRST` frame to its `LAST` (a new `FIRST` drops a
   half-gathered one, and more than 6 MiB, `GATHERED_MOST`, drops it, as does a frame that is empty or, but for the last, not full). Measured in two Chromium pages over WebRTC (city, 10
   cars, pedal bytes noise-filled to be incompressible): 280,795 bytes in 9 frames and 385,042 bytes in 12 frames, both with
   every clip on the guest, which played the same shot as the host. `NET_VERSION` is 10.
3. A client decodes it (`unpackReel`) and plays it at `startAt + offset`, its estimate of the host clock. While the
   reel plays it draws no host snapshots, because the reel owns the cars. The reel stops when race mode ends or the
   next race sets up (no session, grid or countdown). It does not stop on "racing": the host's race state reaches a
   client 5 times a second, unreliably, so the reliable reel can arrive first (measured: stopped 106 ms after it
   landed, when the rule was "stop unless finished").

Every peer, the host included, replays the same decoded numbers. Same-engine peers match. Different browser engines
may round `Math` functions differently, and the replays can then drift apart.

## Watch and Save

- **Watch** (`reelView`) plays one reel clip alone, full screen, looping with a 1.5 s hold. The HUD is only a
  full-screen transparent exit (tap, Esc or B). Leaving rejoins the reel at its next flight.
- **His eyes** (`reelEyes`, `ReelDirector.nextEyes`): in a clip watched alone that throws a driver, V, pad Y or the button beside the flag goes to
  the eyes of the first one thrown, the next one, then back outside; the eye button on a clip's row starts there. From 0.75 s before his launch, in his seat, until he has lain still
  0.4 s the camera is his head's (`RagdollPool.keptEyes`), kept 9 cm or more over the ground, his look turning from the road to where his head points in 1.5 s, and the clip runs at `eyesRate`: 0.045 at the launch, 0.12 in the
  air, 0.25 once he tumbles. Before that and after it the clip's own shots show, without the crash cam. The timeline is this browser's alone. His body keeps its slot whoever else is thrown (`Throw.kept`); if it is gone, the clip goes outside again.
- A clip watched alone waits for a replay slower than its clock, and in the reel too the flash and burst come only with the hit shown.
- **Save** (`reelSave`, `saveClip`) stores the clip as base64 text: a magic number, `REPLAY_VERSION`, `NET_VERSION`
  and the sim fingerprint, then the deflated clip. One clip may take up to `CLIP_MAX_CHARS` (650 K), and all clips
  together up to `TOTAL_MAX_CHARS` (4 M). Nothing is evicted, because a saved clip is the player's. A save past either
  cap, or past the browser's quota, is refused, and the clip's row says why ("too big", "full", or the browser refused).
  The five clips of a figure-eight race with 30 cars encode to 496-541 K characters (28-30 cars each; 121-328 K when a clip held only the cars
  within 80 m), their reel packs to 1.9 MB (0.9), and a replayed step costs 1.7-2.0 ms (0.4-1.4).
- **Saved clips** are listed in the race setup menu with Play and Delete. Play restyles the clip's slot cars with the
  recorded paint and class, plays the clip solo, and restores the field when it ends. A clip saved by another clip or
  keyframe layout, or by another sim build (fingerprint), is refused as "version" rather than replayed wrong.
- **Outdated clips.** `listSaved` checks each clip's 11-byte header (`savedPlayable`: magic, `REPLAY_VERSION`,
  `NET_VERSION`, fingerprint; the body is not inflated, so listing stays cheap). A clip that fails, or whose text is
  gone from storage, is not listed. One line says "N replays are outdated" (singular for 1) with **Purge now**
  (`savedPurge`, `purgeOutdated`), which deletes exactly those clips and nothing playable. Beside it the
  **Automatically purge** checkbox (`savedAutoPurge`, kept in `localStorage` as `crush.highlights.autoPurge`) makes
  `listSaved` delete them as soon as it finds them, so the line never shows. A clip whose header passes but whose body
  is damaged is still listed and fails on Play ("corrupt"). Tests: `highlight-store.test.ts`, `reel-codec.test.ts`.

## Limits

- The crash cam needs an FX tier other than "off". A peer at "off" sees the run-in shot over the hit.
- An oval ramming race files only about 2 clips in 70 s; the city files more.
- The recorder's frame cost is 0.02 ms at 10 cars and 0.09–0.16 ms at 32. Its ON−OFF frame-time A/B is within
  run-to-run noise on city and oval at 10 and 32 cars.
