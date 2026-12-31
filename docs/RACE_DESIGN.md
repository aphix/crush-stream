# Race mode

Circuit racing on top of the crash sandbox: 2–16 racers plus NPC traffic, 1–20 laps from the menu (`MAX_LAPS`; unless picked, 5 on the figure-8 and 3 elsewhere), hidden checkpoint gates,
designed shortcuts, respawn or no-reset elimination, AI racers with an aggression dial, an optional police chase, an arcade
HUD with a focus view, controller-driven menus, and a campaign over every course. Scene picker **Race** or key **Z**.

## Module map

| Module | Owns |
|---|---|
| `world/ground.ts` | `Ground` (height, normal, grip, surface at x,z on a layer), `FLAT_GROUND`, `activeGround()`, `setGround()` |
| `world/catalog.ts` | surfaces (grip, rolling resistance, colour), prefab specs |
| `world/track-schema.ts` | zod schema of the track JSON, `parseTrack`, `TrackFile` |
| `world/track.ts` | `Track`: arc-length samples, gates, grid, projection, wall clip, routes, crossing checks; `TrackGround` heightfield + bridge decks |
| `world/tracks/*.json`, `tracks/index.ts` | the courses; `TRACKS` (menu order), `CAMPAIGN`, `OFF_MENU` |
| `world/placements.ts`, `world/junctions.ts` | `placeProps`, `placeCourse`, `propColliders`; `junctionsOf` (where each shortcut leaves and rejoins the loop, and its turn there) |
| `world/scenery.ts`, `world/scenery-field.ts`, `world/scenery-biome.ts`, `world/scenery-clusters.ts` | the scenery service ([Scenery service](#scenery-service)): `placeScenery` (solid and drawn-only props from a course's geometry), `thinScenery` (effects tiers), `biomeLookup`; the road field and footprint grid; the biome tables; the far clusters' rules |
| `match/types.ts` | contracts: entrants, options, poses, records, events, snapshot, HUD read model, commands |
| `match/session.ts` | `RaceSession`: the rules |
| `match/campaign.ts` | `Campaign`: points, standings, grids, pegged rival aggression |
| `ai/ai-aggression.ts` | `fieldAggression`, `mood`; shared with the derby AI |
| `ai/race-ai.ts`, `ai/contact-guard.ts`, `ai/input-fade.ts` | `RaceBrain` (racing driver), `guardContact`, `InputFade` (the AI's hands) |
| `ai/traffic.ts` | `TrafficBrain` (loop lanes + side streets, observer bubble) |
| `ai/police.ts`, `ai/pack-guard.ts` | `PoliceBrain` (stakeouts, pursuits, packs, attacks), `guardMates` |
| `present/prefabs.ts`, `present/prefabs-mall.ts`, `present/prefab-pieces.ts`, `present/track-art.ts` | prefab meshes (the National Mall's landmarks in their own file, the shared pieces, boxes and materials in another); `TrackArt`: terrain, ribbons, decks + pillars, tunnels, markings, walls, start gantry, instanced and knocked props; props and structures are one mesh per 512 m draw cell (`DRAW_CELL`), so the view and the sun's shadow box draw only the cells they reach, and a knocked prop's cell grows to hold it (`PropTumble.place`) |
| `hud/menu-nav.ts` | spatial focus maths for controller menus |
| `engine/engine-race.ts`, `engine/engine-race-field.ts` | `RaceDirector` (rules glue, menus, campaign, netplay, HUD model) over `RaceField` (course, grid, spawns, respawns, traffic bubble, wall / prop contacts) |
| `components/race-*.tsx`, `use-pad-menu.ts` | readouts, standings, overlays, menus; pad / keyboard menu navigation |
| `world/race-world.test-util.ts` | the whole race stack headless (director + real cars + the engine's fixed-step order) |

Rules, campaign, AI, traffic and placements never touch the scene graph or the DOM. The director takes its art from the
host (`buildArt`), so tests and a server run it with no renderer.

## Race state machine

```
            Z / picker        start · campaign · retry · next
 sandbox ───────────► setup ─────────────────────────────► grid ─1.5 s─► countdown ─3 s─► racing
    ▲  quit (Back)      ▲ quit                                                              │
    └───────────────────┤                                    pause ◄─ Esc / Start ─────────┤
                        │                                                                   │ every car home,
                results ◄── 2.5 s after the race closes, or End ─────────────────────────────┘ out or past its
                  │ next (single) → next course          (campaign) next → standings → next round   deadline / End
```
`time` is the race clock: −4.5 on the grid, −3 when the lights start, 0 at green. `startLights(time)`: red on [−3, −1),
yellow on [−1, 0), green from 0 for 1.5 s, otherwise off. Cars are held on the brakes until green. Traffic drives from the
start. Before green the gas still revs the engine: each human's held pedal (this browser's seat intent, a peer's input the host
was sent) eases `DeformableCar.gridRev` up (0.12 s) and down (0.35 s) in `RaceDirector.drive`, which only the dial (`carRpm`,
up to `GRID_REV_TOP`) and the engine voice (`motorLoad`) read; it is no sim state (no digest, clip or `REPLAY_VERSION`) and
decays to 0 once racing. The host puts each car's held pedal (tenths) in its `MSG.race` rows (`CarRecord.rev`, set in `RaceDirector.snapshot`, 5 Hz while it changes); a guest eases its own car's from its local pedal and every other car's from that row (`CrashEngine.easeGridRevs`). The rows are not in clips, `NET_VERSION` or the digests. The launch itself is the sim's
(`applyDrive`): on dry asphalt the driven wheels never spin off the line, since the traction cap there is the class's launch pull
(`tractionLimit`), so there is no burnout squeal at green; a loose surface still spins and squeals as the slip ratio reads it.

## Per-car record (`CarRecord`)

`lap` (completed), `next` (next main gate), `armed` (crossed the line once), `route` / `routeNext` (shortcut being driven),
`progress` (m), `place`, `lapStart`, `lapTimes[]`, `bestLap`, `finishTime`, `split`, `outTime`, `wrongWay`, `missed`,
`respawnAt`, `deaths`, `status` (`racing | respawning | finished | out | dnf`), the last reported `x`, `z`, the wrong-way
timer, a projection hint, and `draft` / `drafts`. All plain JSON.

## Checkpoints, laps, shortcuts

- Main chain: gates `0..N-1` in driving order; gate 0 is the start / finish line at node 0. A gate is a segment across road
  and runoff, crossed forward only; the crossing time is interpolated inside the step. A move longer than 25 m in one step
  (a teleport) earns nothing.
- The grid sits behind gate 0. The first crossing arms the car; lap 1 is timed from green.
- Crossing gate `next` advances `next`; crossing gate 0 with `next == 0` completes a lap. Other gates are ignored, so
  cutting across the infield gains nothing and line farming never counts. Crossing a main gate ahead of the owed one sets
  `missed` until the owed gate is crossed; the HUD shows **Missed checkpoint**, so a skipped gate never costs a lap silently.
- Designed shortcut `{from, to, path}` (a gate per path point): a car whose next gate is `from+1` starts it through any of
  its gates but the last; after that any later gate of it counts; the exit gate sets `next = to`; a car that crossed all but
  the exit and then crosses main gate `to` also completes it. Crossing main gate `from+1` instead abandons it. A shortcut
  skips ≥ 1 checkpoint and may not skip the line. An `ordered` shortcut counts like the main chain: it is entered only through
  its first two gates (the second being the first off the main road), only the owed gate advances it, and a later gate crossed
  first sets `missed` until the owed one is crossed, so driving over the ground beside its road to a later gate earns nothing.
- Gate reach: road + runoff, then 1.5 m (`WALL_REACH`) where a wall stands, 12 m (`OPEN_REACH`) on a side with no wall
  within 12 m, so a car swung 10 m off an open road still crosses it. A shortcut's gate enters it only **off the main road**
  (`Track.onRoad`), a main gate leaves a shortcut only **on** the main road, and where several shortcuts leave one
  checkpoint the car is on the nearest.
- Ranking distance `progress = lap·L + s'`, `s'` clamped between the last passed gate and `next` the same lap.
- Chevron signs (`chevron` prefab, scenery: no collider, drawn instanced like every prop, one mesh per draw cell). A shortcut end whose turn
  from the way drivers come in to the way they must go (`junctionsOf`, `world/junctions.ts`, also read by the race AI) is more
  than `CHEVRON_TURN` (30°) gets a run of `CHEVRON_RUN` (4) boards `CHEVRON_GAP` (6 m) apart, from `placeProps` after every other
  placement: at a mouth, on the outside edge of the turn from the loop onto the shortcut, leading up to the mouth; at a rejoin,
  on the outside edge of the turn from the shortcut back onto the loop, leading on from it. Each stands `CHEVRON_STANDOFF` (1 m)
  past the run-off, square to the drivers it is for, its arrow a quarter turn toward the turn (the +X face reads `>`, the −X face
  `<`; both point along local −Z). A slot on a cross street, a bridge or in a tunnel stays empty and the run takes the next
  (`CHEVRON_SLOTS`). `chevrons.test.ts` pins each junction's run, facing, arrow side and place; `course-intrusion.test.ts` holds
  the boards beyond the run-off like every other prop.

## Positions

Finished cars by finish time; then racing / respawning / dnf by `progress`; then out cars, latest out first. Ties fall to
grid order.

## Wrong way

With speed > 1.5 m/s on the road (inside its width, runoff and wall: `inCorridor`), `c = v̂ · tangent`; while `c < −1/√2`
(135°) a timer grows, otherwise it decays at twice the rate; `wrongWay` on at 0.7 s, off at 0. Off the road it means
nothing (a shortcut's mouth, weaving, a spin in the field). `checkpoint-sweep.test.ts` drives a scripted car round every
line of every course (main loop and each shortcut, 2 laps, offsets, weaves, knocks, kicks, up to 10 m past an open edge)
and demands no `missed`, no `wrongWay` and the laps done.

## Death, respawn, elimination

- Dead for the rules: drivetrain dead, upside down for 2.5 s, or still for 8 s while the race AI drives it in a no-reset race
  (not while a human has it, who can press R; in a reset race a still AI car is the AI reset's below, a 1.5 s tap, not a 3 s death).
- Player reset: R / D-pad ↓ / the thumb pad's button. A **tap** (released inside 0.8 s, `RESET_HOLD`) takes 1.5 s and puts
  a repaired car back. A **hold** (0.8 s, a fill shows under the banners; `ResetHold`) puts the car back **at once with its
  damage kept** (the host captures its net state and writes it over the fresh placement, `placeKeeping`), at rest and
  upright; the parts and wheels already off it stay where they lie (`resetVisual(keepTorn)`), not thrown again. A hold works in a no-reset race too, and is refused in Survival, while spectating, in a menu, and for a car that
  is respawning, out or finished. A netplay client's hold rides the input packet's flags byte to the host. AI reset: a car
  the race AI drives that gains < 25 m of track in the 8 s since it last gained 25 m takes the same tap reset (a pin is met 8 s
  after it starts, not up to 16 s as a fixed grid of 8 s windows met it).
- Where a reset puts the car (`RaceSession.spot`): on the path it is on, at its own spot if that is on the
  road between the last checkpoint it hit and the first it still owes, else at the last such spot (`CarRecord.safe`), else
  at the checkpoint it last hit. Never past the owed checkpoint (3 m short, `GATE_MARGIN`), on the layer it was racing on.
  There `RespawnSpots` (`match/respawn-spot.ts`) looks at every car on the course, police and traffic too, and at the solids: in
  the middle of the road with nobody due for 6 s, else 1.5 m in from an edge nobody drives along for 3 s, else the same up to
  three steps of 6.5 m back, behind the last car near it; never within 6 m of a car. With no such spot a tap or a crash waits up
  to 2 s (`RESPAWN_WAIT`) for one, then takes the quietest; a hold, which is at once, takes the quietest. The missed banner says "Missed checkpoint:
  hold R to go back".
- Default: `respawning` for 3 s, then back on the road, fully repaired.
- **A soft start.** For 2 s after it (`SOFT_SECONDS`, `CarRecord.softSince`) the car and every other pass through each other
  (`DeformableCar.ghost`: `stepWorld` visits no pair with it, no roof of the one carries the other), so nobody is wrecked,
  crushed or thrown out by a reset, and no police bust runs. It ends after half a second for one at 12 m/s; and never while
  somebody is within 5.5 m of it or will be in half a second. The host's rules decide; guests read `softSince` in the race
  message, and a clip holds it in each step's pedal byte (bit 16).
- No-reset: a death is final (`out`); resets are refused. The player gets the dead menu.
- **Driver thrown out** (`DeformableCar.driverOut`, set by `EjectionWatch`, `vehicle/ejection.ts`, once per fixed step: a
  disabling or realistic-end-kill hit, head-on or from the side, closing ≥ 6 m/s, begun within the last 0.35 s). The car
  freewheels (`COAST`, `vehicle/car-drive.ts`: no thrust and no lift-off braking, only rolling resistance and air drag) whoever's it is.
  It is dead for the rules (`carRuns`, the derby's too): the Respawn race's reset puts the driver back, the No-reset race eliminates it. The HUD shows
  DRIVER OUT. The flag rides netplay snapshots and the dummy rides `MSG.eject`; highlight clips record each ejection
  (`ClipEjection`, `EJECT_POINTS`).

## Winning and the end

First car home wins (`winBy = laps`). Then the chequered flag: every other car finishes the next time it crosses the line,
classified by laps completed, then time (a lapped finisher shows "+1 lap"). A car that hasn't reached the line by its
deadline is `dnf` and keeps its laps: the deadline is the winner + 30 s (`FINISH_GRACE`), or its current lap's start
+ 1.5 × its own slowest lap (`LAP_SLACK`; the winner's average lap when it has none), whichever is later. The race closes
when no car is still running. No-reset: the last car running wins at once. `end()` closes the race now (running cars
`dnf`). Results: place, name, status, time, gap (or laps down, or laps done for DNF / out), best lap, laps.

**Finish-line fountains** (cosmetic: nothing here feeds the sim or a replay). They lead the car up to the line: on the lap that ends a lap race, the car the camera follows (the player's, or the spectated one) has `lastLapLeft` metres to go (the race's distance less its `progress`), and rows of spark jets (`engine-fountains.ts`; one on each side of the road, outside its wall, `RACE_ROW_GAP` 30 m apart back down the run-in) each start once that car is within `APPROACH_LEAD_S` of the row at its current speed (floored at `MIN_SPEED`), so every row is in full spray as the car passes it: strictly back to front, each at least `ROW_STAGGER_S` after the row behind it, the big pair (`LINE_POWER`) standing at the line itself last, per FX tier up to four rows. Every row stands at or before the line along the road (`roadsideAt`), none is placed past it, and a row the car has already passed never starts (nothing fires once it is across). Each runs `APPROACH_RUN_S`, so the line keeps spraying for the celebration after it. Each row starts once per race (a run start clears them), never while a highlight reel plays.

## Spectate

Dead menu (no-reset, player out): Restart, End race, Spectate. Spectating chases a live car (LB/RB, Q/E, the touch prev /
next on the spectate bar, or a click on a standings name). A racing player can't be moved off their car, and
`DriverSeat.drivable` lets a pedal take the wheel only of this browser's player slot.

**Watch** (setup "You: Drive / Watch", `RaceOptions.spectate`): a spectator-only race. `field()` makes this browser's car one
more AI racer, so there is no player entrant: `start()` follows pole in spectate mode, cycling and the standings reach
every car, the HUD has no "You" row or finish card, and nothing can take the wheel. Touch, keys and pad switch cars
through `raceCommand({ type: "cycle", dir })` and `{ type: "watch", id }`. With the police chase on, cycling runs on past
the racers to every police car on the course.

## Aggression (`ai-aggression.ts`)

The setup slider is the field's **maximum**. Each rival rolls `fieldAggression(max, seed, id)`, uniform in [0, max]; a new
race rolls again. In a campaign the rolls are made once and stored on `CampaignRow.aggression`.
`mood(a, self, other) = a ≤ 0 ? −1 : 2a − 1 + 0.8(other − self) − (1 − a)·self` (damage 0 mint … 1 dead): 0 never attacks
and gives way; 1 attacks whatever its own state; 0.5 attacks only a car more wrecked than itself. The race AI splits it
into `fight = clamp(mood, 0, 1)` and `shy = clamp(−mood, 0, 1)`. The derby AI uses the same two functions.

- **Contact guard** (`ai/contact-guard.ts` `guardContact`, the last step of `RaceBrain.think`): of the racers and traffic
  (not police) except the rivals it means to hit (`fight > 0`), the soonest contact within 1.5 s is found by following the
  guarded car round the arc its steer asks for and every other car on the line it drives, each a car-shaped zone (2.4 × 6 m
  half-axes). The contact is steered clear of (at most 0.35 of full lock) and every contact ahead that sideways room
  cannot clear is braked for, down to a touch that arms no crash (`TAP`, half the sim's `ARM_CLOSING` of 0.2 m/s, at any speed over it) on 0.72 of the class brake (`BRAKE_SHARE`, the share the race plan brakes at too); a car
  ahead is taken to shed the whole class brake, the most it can, so the closing speed is never under-counted. It keeps no state.
- **Evade a chaser** (`RaceBrain.line`, `evading`): a faster racer or a live police car behind in the racer's lane (within a lane's width of its line, closing at over 0.5 m/s, its zone reaching the racer's inside the guard's `HORIZON` of 1.5 s) is something to get away from, not to be rammed by (the guard sees only cars ahead). The lane swings a car's width and a hand (`LINE_W` + 0.9) clear of the chaser's lane, quickly (`WRECK_SWERVE`), the other way at a wall, and the gas and the boost stay on to the end of the meter (a blocker or a pass ahead still wins the lane; the guard's brake for a car ahead stands). Traffic behind is not a chaser.
- **Aggression 0.5: aggressive only when safe** (`RaceBrain.safeShove`): a driver up to 0.5 (`CAREFUL`) fights a rival
  only while the shove is safe (adds `SAFE_SHOVE` 0.25 to its mood): the rival within reach, the cars' speeds along the road
  and the sideways closing speed under the derby's `hitSpeed` 2 m/s, at least 2.5 m of road beyond the rival, and not over a
  crest. A careful shove swings the lane at no more than `SHOVE_LAT` (0.5 m/s). Above 0.5 `mood` alone decides; aggression
  0 never fights.
- **Place: the will to win** (`RaceBrain.placeRisk`): every racer reads its live place from the race's own standings
  (`CarRecord.place`, the brain's `think` state) and drives on a risk `r = (place − 1) / (racers − 1)`: 0 leading, 1 last. The
  leader drives as before places existed; a trailing car plans corners `RISK_PUSH` (10 %) faster and its stops on `RISK_BRAKE`
  (30 %) more of the brake (0.94 of the class brake against 0.72, so it brakes later), scales its `shy` (the yield nudges for a car beside or behind) by `1 − r`, spares crossing traffic `1 − r` of the plan's crossing margin, and
  **contests a crossing** (`contact-guard.ts` `contests`): a rival crossing its way at least 60° off, both doing at least
  8 m/s and the rival nose first, that it reaches the point where their headings meet no later than the rival does, plus its
  difficulty's misjudgement `AI_SKILL.contest`·`r` (`GUARD_CONTEST_IDX`; hard −0.15 s: it goes only when it gets there
  clearly first, so in practice it gives way; medium rolls 1.2-1.6 s and easy 0.8-1.2 s at the back of the field: they go
  when they would arrive well after the rival), is neither braked nor steered for by its contact guard, nor
  passed round or followed by its plan: it thinks it can make it, and two that both do meet in the crossing. The leader and a
  car that would clearly arrive second give way as before, and crossing traffic is guarded over the whole 1.5 s at any place.
  A car on its own way (the one it follows above all) or head-on is guarded as before at any place: no rear-ending.
  Difficulty scales on top as before. `r` is 0 at aggression 0 (the
  slider's clean race, pinned by the `race-contact` rows), for a car home, and for police and traffic. Place, not the gap to the
  leader in seconds (`CarRecord.split`, null until the first gate and per lap): the brain reads the same rank the HUD shows.
  Rows: `ai/race-place.test.ts`, `ai/contact-guard.test.ts` (the staged crossing), `ai/passing.test.ts`.

## Time of day (`present/sky-dome.ts`, `WorldStage.setTime`)

The setup's **Time of day** (`RaceOptions.timeOfDay`: `daytime`, `sunset`, `nighttime`; share link `tod`) picks the race's sky
and light. It is drawn only: the simulation, the replays and the wire never see it, so a netplay client keeps its own pick. The
setup menu shows a change at once on the course behind it.

- **Sky.** A 360° panorama strip (`public/sky/<time>.webp`, 4096 × 780, one column a 1/4096 turn; `<time>-half.webp` is the same at
  2048 × 390) on a sphere round the camera, drawn at infinity after everything opaque so the depth test skips every pixel a
  surface covers (it writes no depth, takes no fog and no tone mapping, as the flat sky colour it replaces).
  Under its `hazeTop` it fades into the scene's fog colour, so the fogged course meets it with no seam: by day that is each course's
  own haze (a wide 0.2 rad band, the picture's horizon differing from it), at sunset and night the strip's own horizon colour, which
  is then the fog's too. Past the strip's top it fades to its zenith colour. The picture is sampled without anisotropic filtering:
  at any setting above 1 the wrap column draws as a dashed line of coarse-mip pixels. `SKY_LOOKS` holds what was read off each
  strip: horizon row, disc (sun or moon) position, and the horizon, middle and zenith colours. The day strip is five gpt-image-1
  generations seam-matched row by row and cross-faded; sunset (the day strip regraded to golden hour) and night (procedural stars,
  Milky Way and moon) were made locally when the image API ran out of credit, and are due to be replaced by generated ones.
- **Sky setting** (`Sky` in the settings, `sky=auto|on|full|off` in the `#` and as a `?sky=0|1|auto|on|full|off` page query for the bench).
  How much sky is drawn is a function of the setting and the FX tier (`skyDetailFor`): `off` draws none (the flat sky colour,
  no dome, no texture fetched or decoded); `auto` (the default) draws the full strip on high and ultra, the half strip on low and
  nothing on minimal and off; `on` is `auto` plus a plain horizon / middle / zenith gradient (no texture) on minimal and off;
  `full` draws the full strip on every tier (a textured sky against `off` at one tier: the bench's sky A/B).
  Only the picture in use is held: a change of detail or of time of day frees the old strip and fetches the new one.
- **Light.** The sun keeps the day's bearing and its 22 m height over the shadow box at every time; its elevation follows the
  time: the day's 58.6° (unchanged), sunset's disc but no lower than 12° (the shadow texels stretch 1 / sin of it), night's moon
  between 20° and 60°. The disc in the picture is turned onto that bearing (`uAtNorth`), and the shadow camera reaches 34 m past
  the sun. Daytime is each course's own `environment.light`; sunset has its own palette (an orange sun, a rose-violet sky light, a
  cool fill, the lamps lit early, dimmer reflections); nighttime is the sandbox's night depth (`nightDepth`) in a brighter, moonlit
  palette (`MOONLIT`), lamps and pools on. A race's moon is big and all but full (`RACE_MOON_RADIUS`, `RACE_MOON_TURN`) and drawn 15° up,
  inside the chase camera's picture, at the end of the course's longest straight (`longestStraightBearing`); its light comes
  from the same side, at every night's height, so the road is as bright and the shadows are as long as on any other night.
  The settings' night toggle during a race switches between nighttime and daytime; leaving the race restores the sandbox's own
  night setting.
- **Once, never per frame.** A time of day (or the night toggle) is applied when it is chosen: `WorldStage.setTime` / `apply` write the sky and fog colours, the lights, the dome's haze and the sun's shadow-camera axes (`sunRight`, `sunUp`) then, and a race's frames write none of them (`engine-time-of-day.test.ts` counts the writes over 120 frames on the Mall and the city at each time). The frame only moves the sun's shadow box onto the followed car (`RaceDirector.followSun`). A see-through double-sided material takes three's two-pass draw, which bumps its version twice a frame and re-resolves its program: such materials set `forceSinglePass` (the same test scans the scene).
- **Leaving a race.** The sandbox's background and fog are kept whole while a race runs (the race installs its own before its art relights the scene) and given back as they were, so a fleet, corkscrew or derby after a race at any time of day, or with Night toggled in the settings, has the sky of a fresh load (`engine-scene-sky.test.ts`).
- A course's own `backdrop` (the National Mall's secret mushroom cloud, once out) stands in front of every time's sky. A secret one is not built with the course: its 1024 × 640 canvas is painted and its mesh added at the flash's peak (`TrackArt.reveal`, under the white-out) and freed again when a run restarts (`resetSecret`); a course whose backdrop is no secret builds it at load (`track-art-backdrop.test.ts`).

## Weather (`engine/engine-course-weather.ts`)

The setup's **Weather** (the one `weather` setting the open world has, [`OPEN_WORLD.md`](OPEN_WORLD.md) "The weather"; `weather=` in the link) holds clear, rain, storm, fog, sleet, ice or snow over a course
and the derby; `auto`, with no clock to go by, is clear. The same row (`WeatherRow`) stands in the Race setup menu (for a campaign it is every course's), Survival's, a room's Host form and lobby (not for the open world), and on the results
cards beside Retry and Next course; a guest's cards have none, the weather is his host's. Clear, nothing of it is built, drawn or read, and a race runs to the bit as if there were none (`course-weather.test.ts`).

- **Grip.** Only what is frozen changes the driving: `Ground.setFrost` caps every surface at 0.35 under snow, 0.25 under ice. A tunnel's floor stays dry (`TrackGround.roofOver`, `Surface.roofed`), to the wheels and
  to the eye (its ribbons and markings are meshes of their own that take no wet or snow). Rain and storm are for the eye and the ear, as in the city.
- **AI racers, traffic and police** read the same ground (`ai/road-grip.ts`): corner speeds by the grip that is left, braking points by the brake that is left, of which a racer counts on `WARY` (0.7): counting on all of it, a field on snow ran into one
  another's tails. A field of eight on the stunt course takes about a third longer in snow than in the dry.
  A derby's drivers plan nothing for it and need not: in three heats of eight they met 21 times a minute in the dry, 26 in snow and 33 on ice, and stood still for less of it (44, 33 and 29 %).
- **Drawn** by the city's code (`EngineWeather`) over a picture of the course from above (`courseCover`: its ground, decks and tunnel roofs, its lamps), so rain and flakes land on hills and stay out of tunnels.
- **Rooms and clips.** Every snapshot carries the host's pick, so a guest drives and sees the same; his own pick waits for when he plays alone. A clip carries its weather for the look and the ground's grip step by step
  (`HighlightClip.slick`, `slicks`), which `ClipSim` lays on the ground for the steps it runs and takes up again.

## AI difficulty (`ai/constants.ts`, `ai/plan-clock.ts`)

The setup's **AI difficulty** (`RaceOptions.aiDifficulty`: easy, medium, hard; share link `diff`) sets how often a rival re-plans
and how well it drives. Each rival rolls its plan rate, its skill factors, its sway and its slip chance once per race in the
tier's band (`hash01(id, salt)`: `THINK_SALT` 11, `SKILL_SALT` 40–48; `AI_SKILL`, `THINK_HZ` in `ai/constants.ts`). A brain **plans** (its lateral line, the speed
target with and without boost, what boxes it in; `RaceBrain.replan`, `TrafficBrain.replan`, `DerbyBrain.replan`) at its band's rate (hard 12 Hz), each car's first plan offset by its id (`PLAN_PHASE_STEP`, `plan-clock.ts`)
so the field's plans land on different steps; its wheel and pedals are driven every step toward the plan (`think`). A car newly in danger by the contact guard, and one that just backed out, plans again next step. The contact guard runs every step.
Only the host thinks and a replay stores inputs, so neither the wire nor replays' decoding change (the AI's outputs do: `REPLAY_VERSION`).
The menu opens on **medium** (`AI_DEFAULT`). **Hard** (`AI_EVERY_SLICE`) is the AI as it was before the dial (the bench's setting, and what every pinned race and AI row names): every factor is exactly 1 and every chance 0, so
its output is bit for bit unchanged (`race-ai.test.ts` pins checkpoints of it). A share link without `diff=` means hard, the menu's default when such links were written (`LINK_RACE_OPTIONS`). The lower tiers err, they do not just drive slower:

| Tier | Think (Hz) | Corner speed | Braking | Steer gain | Look-ahead | Apex share | Sway (m) | Slip chance per corner | Slip: speed / braking | Shaken (× top) |
|---|---|---|---|---|---|---|---|---|---|---|
| easy | 8–20 | ×0.78–0.86 | ×0.6–0.9 | ×0.85–0.95 | ×0.75–0.95 | ×0.5–0.9 | 0.4–0.9 | 0.30–0.50 | ×1.3 / ×1.75 | 0.65 |
| medium | 10–14 | ×0.97–1 | ×0.95–1 | ×0.97–1 | ×0.95–1 | ×0.9–1 | 0.05–0.2 | 0.05–0.10 | ×1.1 / ×1.5 | 0.93 |
| hard | 12 | ×1 | ×1 | ×1 | ×1 | ×1 | 0 | 0 | ×1 / ×1 | 1 |

Corner speed and braking scale what the planner assumes (`RaceBrain.plan`); steer gain and look-ahead scale the pursuit; the apex share
scales how far the line leans toward the inside of a bend, and the sway (`WOBBLE_K`) is a slow seeded sideways drift about it. A
**slip** (`slipCheck`, `mistakes` counts them) is rolled when a corner first comes into the plan, at most once per `SLIP_COOL`
(8 s): for `SLIP_WINDOW` (1.5 s) it plans corners and braking past the grip reserve (the car arrives too fast and runs wide or
late), then for `SLIP_RECOVER` (4 s) it is shaken and holds back. Every tier's corner factor is at most 1: the lower tiers are
slower because they err, never because they corner faster. In traffic (a car it follows, swerves for or is nudged by, and for medium any
car within `calm` = 40 m) a rival drives as hard does: medium errs only on an open road, so a gentle medium field never touches (at 20 m a
city pack still met at 18 m/s once the draft cone bunched it), while easy errs in packs too and may bump. On short busy courses medium
therefore drives almost as hard does (0–1 mistakes a race on oval and city). The finish bounds in `race-ai.test-util.ts` scale by tier
(`BOUND_SCALE`: easy 1.2, medium 1.1).

## Campaign

`CAMPAIGN` = oval, rally, city, stunt, figure-8, four-count, dam-spine, razor-shelf, breaker-yard, national-mall (10 rounds). Points 10, 8, 6, 5, 4,
3, 2, 1 for places 1–8. Standings: points, wins, the better place in the latest round, entry order. Round 1's grid is the
entry order (player last); later grids are the standings, leader on pole. Retry re-runs a round without scoring it. A
Watch campaign runs every round in spectate mode. Nothing is saved: a campaign lives only in the running page.

The courses are the player's pick (`RaceOptions.campaign`, share key `camp`), defaulting to all ten in `CAMPAIGN` order. The
setup menu's **Mode** row (`RaceOptions.mode`, share key `mode`: `single` or `campaign`, an unknown value is ignored; it is an option like the rest, so it survives the menu unmounting for a solo replay view or a scene change and rides in a link) switches the course cards to Campaign: a tap ticks a card at the end of the order (a number shows its
round) or unticks it, **Select all** / **Unselect all** is one toggle, and tap order is play order (after Unselect all, the order
tapped is the campaign). **Start campaign** is disabled with nothing ticked, and the `campaign` command ignores an empty list.
The `options` command drops unknown and repeated ids and keeps the rest in order. The pick survives a campaign and other option
changes; picking a single-race course (`trackId`) never touches it, and the reverse.
A ticked course has a small weather mark under its card's text (`WeatherMark`; `RaceOptions.campaignWeather`, share key `campw`: `campw=rally.snow,oval.rain`): a press steps through clear, rain, storm, fog,
sleet, ice, snow and back to "Campaign's weather", muted, where the course has the campaign's. The standings card has the mark of the next round's course beside Next round, and a room's course list has them too. A weather picked in the
settings while a round with a mark runs changes that round's mark, not the campaign's weather (`RaceHudLayer.pickRoundWeather`).
Every setup control sends only the keys it owns (a course card `{ trackId }`, or `{ campaign }` in Campaign; `src/game/hud/setup-patch.ts`),
never the HUD snapshot's whole options: the snapshot can be a publish old, and a full copy would write an older value back over a change just made.

## Controller slots and multiplayer

Slots `player | ai | remote`. `RaceDirector.drive` picks each car's `DriveInput`: player → this browser's `DriverSeat`,
ai → `RaceBrain.think`, remote → `setRemoteInput(carId, input)`; traffic → `TrafficBrain`. The rules see only `CarPose`s.
`RaceSession.snapshot()` / `restore()` round-trip the full state as JSON (`RaceDirector.snapshot()` / `applySnapshot()` for a
host and clients). The HUD reads `RaceHud` and sends `RaceCommand`s.

## Your name and car

Setup rows **Name** (≤ 16 characters, empty = "You") and **Car** (one button per `DRIVER_CARS` entry). The HUD keeps both in
`localStorage` (`crush.driver.name`, `crush.driver.car`) and `CrashLab` sends them to `CrashEngine.setDriver`: the name
becomes `RaceDirector.playerName`, the car rebuilds slot 0 and re-parks the grid. Netplay: a client's hello carries its name,
so every peer sees every chosen name ([`MULTIPLAYER.md`](MULTIPLAYER.md)); a peer's car type does not travel.

## AI (`RaceBrain`)

Deterministic, allocation-free, memory per car id; figures per car class (`setClass(id, classStats(...))`). Distances are
tuned at 18 m/s and stretch × `pace = v / 18`.

- Line: inside of the next turn plus a personal offset; lanes change at 3.2 m/s, up to twice that in a shove or block.
- Rivals, only at racing pace (≥ 5 m/s): ram a slower rival on our line; late-block a rival coming through; shove a rival
  alongside; hunt a rival up to 25 m × pace ahead and 5 m sideways (with fight > 0.3, offset 1 m for a PIT tap). Clean
  drivers give room and shy away, both × `shy`.
- Following: behind a car on our line at our own pace a driver keeps a gap of `9 m × pace × (0.4 + 0.6·shy)`.
- Pursuit: a point `Ld = clamp(5 + 0.5 v, 7, 18)` m ahead; `w = 2 v sin α / Ld`; steer = w / (class full-lock yaw ×
  `0.35 + 0.65·min(1, v/8)` × steer grip), the same yaw model as `applyDrive`.
- Speed: over braking reach + 12 m, `√(v_corner² + 2·a·d)`, `a` = 0.72 of the class brake (`BRAKE_SHARE`, the contact guard's share: the plan counted on half of it while the cars really brake at 26–28 m/s², so every stop began twice too early and undershot; × the tier's braking factor), `v_corner = cornerSpeed(class,
  0.8 / |κ|, surface grip)`. Over a crest the speed is also capped at `√(g/κ_v)` (`crestSpeed`).
- Junctions: a shortcut's mouth is planned as a corner turning its angle over an 18 m look-ahead.
- Boost: a burst starts on a half-full meter on a clear run, pointed down the line; the plan at the boosted top still wants
  2 m/s more than the car has. Evading a chaser or about to be busted (below) the burst starts on any meter above its end (`BURST_STOP`) and with no margin over the speed the car has.
- **Perception** (`ai/sight.ts`): a driver reacts only to a car it could see. A car is in view when it is within 12 m (`SEEN_NEAR`), within 40 m behind (the mirrors), on the road
  within the stretch ahead the bends leave open (`visibleStretch`: the road's heading change summed in 3 m steps, sight ends past 60°, at most 150 m: nothing is seen through a building),
  or off the road's corridor (8 m past its edge) within 45 m. A car that comes into view is acted on only after the driver's reaction time (`AI_SKILL.react`: hard 0.15-0.2 s,
  medium 0.2-0.3, easy 0.3-0.5; 150 ms for the best, 250 ms typical, from the PVT and driving studies in `.extraResearch`), kept per observer and car (`Sighting`); a pair never seen before counts as noticed (a start, a respawn).
  A car that is not in view or not yet noticed is skipped by the racer scan, the wreck pass and the contact guard (the guard still extrapolates what it sees at its current velocity). Shortcuts see `SIGHT_MAX`.
- **Look-ahead is time × closing speed** (`lookDistance`): a driver looks `AI_SKILL.seconds` of the speed it closes on a car at (hard 2.8-3.0 s, medium 2.4-2.8, easy 1.8-2.4), never under the old 18 m × pace
  (12 m for the wreck pass), never past the road it can see. A racer at 25 m/s sees an oncoming 18 m/s car 120 m out (3 s of its 43 m/s closing) where it saw it 43 m out (1 s); a stopped car at 30 m/s, 90 m out (30 m before). The contact guard's 1.5 s look is already time × closing. Traffic looks 2.5 s of closing speed, at least 18 m.
- A car in the way is gone round, never queued behind ("lanes are not predetermined by the road, make a line and go for it"; "a racer not at full throttle, behind anything that if it wasn't there would let it go full throttle, routes round and slams the gas"). A car is in the way when it holds the racer under what it would drive on a clear road: one slower than the plan's speed, one doing the same speed, a stopped one, an oncoming one. The line is one continuous gap search over that car and the cars near it (a lane-wide span of `LINE_W` + 0.9 m round each, its lateral taken where it will be when we reach it: its sideways speed carried over up to 1.5 s, at most 2.5 m): the free lines are the planned lane, the racer's own lane, the road's edges and either edge of every span, and the nearest free one to the planned lane wins, so a gap of any width between cars is found, not a lane slot of the road's marking. Traffic, cops, wrecks and rival racers all make spans; only the first three hold a lane for the guard (`laneHeld`: rival racers are never spared by it against each other: seven racers that did jammed one junction).
  A free line is taken at once and on the gas: a quick lane change (`WRECK_SWERVE`, `evading`), no braking, no following speed, the boost as on a clear road (it stays on to the end of a swerve), the speed of a pass never cut for a tight margin or a short lane change.
  A rival is not crossed in front of: a line on one side of a rival is dropped when the lane change (at `LANE_RATE`) to that side's edge of its lane cannot finish before the car closes the gap to it (6 m nose gap less, at the closing speed), so with both sides dropped the car follows; and where that lane change takes over half (`SWITCH_TIGHT`) of the time to reach the rival, a line on the far side of it from the car's own lane costs `SIDE_SWITCH_COST` (3 m) more, so a side once taken is kept; with room to spare the planned side wins.
  With no free line but a side at all (every candidate held by traffic, a cop or a wreck), the racer floors it at the biggest gap at once (owner: "gas it towards the biggest gap, preferably in the right direction"): of the candidates and the midpoints between the cars in the way, the line farthest from every car, never within a lane of the car ahead (for a stopped or head-on car, on the side with more road); the contact guard spares the traffic holding that line (a racer that waited boxed in beside a cop was busted). Only a road with no side to take at all (a wall-to-wall wreck on a 6 m road) follows the car at its speed plus what it can still stop from 6 m behind it; a pile that holds every lane of the wreck pass is also taken at its biggest gap, never a stop short. A stopped or crawling car (< 3 m/s) or one met head-on is driven round on the side with more road beside the passing line, not the side nearest the planned lane (which carries a 2 m yield nudge for a faster car behind). An oncoming car is passed with a quick lane change (`swerve` 2) and no braking. A crossing car spans the road and no line avoids it: the racer's crossing cap and the guard's brake for it stand.
  The biggest gap is not chased across the road for a few centimetres: gaps within half a metre (`GAP_TIE`) of the biggest count as equally big, and of those the one the fewest cars hold wins, then the one nearest the planned line. A rival cutting across the racer's way (not moving along it) leaves the side it comes from: only the lane change to the side it drives into is dropped for being too slow. A car that would fly a crest ahead (`crestSpeed` under its speed within its pass look) with a moving car in its way follows that car up to it instead of passing, since an airborne car can neither steer nor brake (the stunt course's kicker: a racer that braked behind a slower one on the way up met it on the landing).
- Abreast: two rolling racers within 6.5 m lengthwise (`ABREAST`) keep their lanes 3.3 m apart.
- Shortcuts: a seeded coin per car, lap and shortcut (0.3 + 0.4·aggression). A car with another racer within 12 m when the
  coin is tossed stays on the loop, and so does one with a racer close behind or abreast of it (within a second of its own speed back, 8 m across, `MOUTH_TAIL_S`, `MOUTH_SIDE`) once it is within 90 m of the mouth, where it is already braking for the turn-in: the car ahead would brake and turn across a car that cannot stop for it (the coin is spent, so it does not take it later).
- Unstick: throttle without motion → reverse with the nose swinging toward the line. Nose to nose (`ai/standoff.ts`): a racer under 2 m/s asking for throttle (the guard holds a clean one short) with a car within 6 m on its nose, a side free to go round, for 0.7 s backs off for 1 s (about a car length) and plans again. A racer in a race is never off the gas for long (they are in a race, they want to win): one under 3 m/s (`OFF_GAS_SPEED`) whose guarded throttle is at most 0.1 (`BRAKE_THROTTLE`) for `OFF_GAS_S` (0.5 s) in a row backs off the same way (reversing is gas and never counts as off it). A racer whose nose is more than 1.9 rad off its line reverses with the lock toward it (the rear is the nearer end, so the nose swings round as the car goes back toward the line) and drives forward under full lock once within 1.9 rad; one that is stuck reversing (reverse gas, no motion) drives forward for `REVERSE_LOCKOUT_S` (2 s) instead.
- **Human pedals** (`ai/pedals.ts` `Pedals`: racers, traffic, police, Survival hunters, the derby AI): the brake is a band (on 1.5 m/s over the target, off at it; traffic and cops have their own bands), the gas rises at 8 a second and falls at 10, the brake rises and falls at 10,
  the wheel moves at a pad's 12 of lock a second, and the boost button, once pressed, runs 0.6 s at least and rests 0.4 s: a plan sitting on an edge no longer flickers the brake lights or the nitrous. The contact guard's brake comes on at once and is held down at 10 a second (`holdGuardBrake`: its look-ahead grid flipped it every step at a crawl, and a wreck's guard ran with no step).
  A car with no history starts at what the driver asks. Racers' `InputFade` (below) stays under it. A racer that brakes keeps `BRAKE_THROTTLE` (0.1) of gas, the plan's brake and the guard's alike (the sim ignores gas under brake, so it costs no stopping power): never both pedals off.
- **The wreck pass** (`ai/wreck-pass.ts`): the racer's scan and the contact guard see dead-engine wrecks and every stopped car. With a stopped car on its line it scores lanes across the road (free run, room to spare, risk, path and lane-change cost, the lane a rival has committed to, its own seeded side bias) and takes the best, driven on the gas: a pass never slows for a stopped car, a tight margin or a short lane change, and with every lane held it goes for the biggest gap (at a crossing, onto the other arm's road beside it when that is free). Its commitment to a lane counts only while that lane is free (a commitment held a racer on a lane a stopped car had pulled into 6 m on).
  Stopped or dead cops and dead cars are `soft`: they steer the lane choice and are passed at speed, the pass and the contact guard never brake for them (a racer that braked to a crawl beside a stopped cop was busted in four seconds); so is a racer under `CRAWL` (3 m/s) (a stopped racer is passed at speed, never queued behind). Only the contact guard still brakes, for a car that can really block the way (traffic, a racer moving at or over `CRAWL`) and that it cannot steer clear of.
- **Cross traffic and blind bends**: a non-racer whose heading is at least 30° off the racer's cuts across its way; when it reaches the crossing first (its centre and the racer's nose 4.5 m past where the headings meet, 0.5 s kept between), the racer slows to reach the crossing only once it is through, judging its own time at halfway from its speed to its plan's target. On a course whose loop traffic drives both ways, with traffic in the field, a racer that cannot see far enough round the bend to meet that traffic in time (the open stretch shorter than its look time × its speed plus the traffic's) keeps its line to its own half, 1.5 m off the centre. A field with no traffic (traffic off, the kinematic race) takes the apex: keyed on the course alone, the city field ran about 3 s slower and missed the 2-lap bound with nothing to meet.
- **A loop crossing itself** (`RaceBrain.rivalCrossCap`; the figure-8's X): `crossingsOf` finds each place the main loop crosses itself on one level at 30° or more, as the arc lengths of its two arms. A racer within 3 s of an arm weighs every rival racer on the other arm within 3 s of its own end of the crossing, by arc along the road and not by heading, since on the loops' bends the heading and the contact guard's arc forecast show nothing of the crossing until about half a second before it (and the sight rule, which counts the other arm as round a bend, spares the rival from the guard until 12 m). Who reaches the crossing first is judged on both sides by the same measure, arc to the crossing over the car's current speed (not the plan's speed, which each side knows only for itself), so exactly one of a pair is later. The racer that reaches the crossing later (the higher id on an exact tie) takes the same cap as for cross traffic (`crossCapFor`: reach the crossing only once the rival has cleared it, 0.5 s kept, `risk` sparing less, its own time at halfway from its speed to its plan's target) when that cap is under its speed; the earlier one goes on. The contact guard stays the last resort for both. A shortcut's rider, or a racer this brain has not projected onto the loop within the last step (the player's seat, a remote peer, a car it stopped driving: its arc would be stale), is not weighed. At aggression 0 the 11-car, 7-lap figure-8 field has no racer-initiated contact and finishes about 1 % faster than before (hard 114.7 s against 116.0, medium 114.9 against 115.9).
- **The AI's hands** (`ai/input-fade.ts` `InputFade`): every input a racing AI driver hands the drive passes through it, per car slot, before `applyDrive` (police, hunter, traffic and the derby AI do not:
  measured on the city bench none of them chatters, and their stopping and chasing is timed on the plain drive; a lag on the traffic and police brains wrecked the clean-start and pursuit rows). The wheel, gas and brake fade toward
  what the driver asks over `FADE_S` (0.05, 0.06 and 0.03 s: a first-order lag, the same in seconds at any step), the handbrake and boost change only after the other state has been asked for 0.1 s; every one of those scales with
  the car's speed (full from 15 m/s, none at a standstill: a car turning round or backing out needs its hands now). A driver that thinks every step and corrects what it just did swung its wheel between two values at the
  step rate (the bench strip's racer: 32 reversals of the wheel a second, a third of lock apart, the drawn roll rocking to its class cap of 3 degrees 16 to 22 times a second; gas and brake flipping 4 to 8 times a second).
  The root was the contact guard: its push and its braking demand came and went with the contact on its 0.1 s look-ahead grid (a path grazing the zone is a contact at one step and none at the next). The guard now holds its
  push and demand and lets them go over 0.3 s, moves its push at 3.5 of lock a second at most and straightens the steer by a demand rising at 4 a second (`contact-guard.ts`), and it runs after the hands (`RaceBrain.guard`),
  and works out the car's arc on the wheel the driver asked for, not on where the hands have it yet (on the hands' wheel a car steering into a crossing car was braked for 0.05 s late, stopped against
  it and wrecked on it: the city clean-start row, car 5 on traffic car 13; `contact-guard.test.ts`, the crossing car at 10 m),
  so its avoidance is never lagged. The player's and a peer's inputs do not pass through the hands. A wreck that still drives (`crashed`) has no hands, and its guard does not hold: its inputs are the brain's, as before (the hands changed where wrecks came to rest). A car put on a spot (`DeformableCar.placements` moves: a respawn, a recovery) starts the hands at what the driver asks there, not at the pedals it had where it was. A highlight clip needs none of this state: it records the pedals the sim ran after the hands and the guard, and its replay applies them (`engine-replay-hands.test.ts`: clips that start with a wheel in motion replay to the bit). Rows: `engine/ai-hands.test.ts` (the strip's first 30 s: at most 0.25 wheel jumps over 0.2 of lock, 2 pedal and 3 wheel
  reversals, 4 wheel and 3 roll swings a second; main: 26, 8, 32, 32 and 22).
- **Every AI's wheel** (`ai/input-fade.ts` `applyAiDrive`): racers (after their hands and guard), traffic, police, Survival hunters (their pack guard included) and the derby AI all drive through it. It turns the wheel toward
  what the driver asks no faster than a pad player's (`FEEL.steerPad`, 12 of lock a second), starting from the wheel the car ran last step (`drive.steer`), or straight on a car put on a spot since (a race's start, a respawn).
  Before it, every kind flipped full lock (−1 to +1) inside one 1/80 s step: recover, turn-round and stuck flips, pursuit steering, derby tactics, the guard's nudges. The player's and a peer's inputs do not pass here
  (`engine/ai-steer-rate.test.ts`: every AI kind in the real engine no faster than the pad, and the player's wheel bit for bit what the seat shaped, the handbrake's jump included). The steer fade of the racers' hands
  stays: the limit caps big moves, the fade is what quiets the step-rate dither (without it the strip's racer swung its wheel 5.8 times a second against the row's 3). The contact guard keeps its push's side on a contact within
  half its zone's width of the path's centre (`SIDE_BAND`): at 55 m/s the look-ahead's lateral at 1.3 s swung ±0.6 m with the push's own yaw and flipped its side every 3 steps (car 0 on the strip, seeds 1-6: 4.2 wheel
  swings a second on main, 2.9 with it). It keeps that side only while it steers clear: a braking guard takes the side away from the contact (except one within 0.1 m of the centre, `DEAD_AHEAD`, which has no side to take: behind two cars on the strip the sign of a few centimetres flipped the push every step, 3.7 wheel reversals a second against the row's 3, 1.3 with it), or the held push steered toward a car crossing the
  centre line and straightened out the driver's own steer away from it (city race-start, 5 rivals, seeds 1-48: 7 wrecks with the side held while braking, 3 without, 1 before the limit). Clips record the pedals the sim ran, so replays need no REPLAY change.

## Traffic (`TrafficBrain`)

Cars fill the race loop's lanes (`traffic.count`), then each side street (`routes[].count`), lanes round-robin. Each
cruises its lane at `traffic.speed`, slows for curvature, stops 7 m short of anything in its path (within 2.5 m sideways: both half widths and half a metre; `√(8·gap)` profile), a car facing it included, and
after 2.5 s stopped edges round for 4.5 s, aiming 4 m ahead at its swung-out line and still stopping 4.8 m short of a car it would touch going straight on; with under 5 m between bumpers it first backs up straight at 1.5 m/s for that room while it has over 1 m behind (from closer, a wreck turned 30° across the lane caught its pull-out). It plans at about 12 Hz and drives through the human pedals (the brake a band: on 1 m/s over its target, off at 0.5), sees a car only
within the road's open stretch and after a 0.25 s reaction (`ai/sight.ts`), and looks 2.5 s of closing speed ahead (at least 18 m). A racer head-on in its lane (a racer 25 m out
at 30 m/s is 0.8 s away) or coming up from behind at over 3 m/s makes it hold to its own kerb, 1.5 m over; it brakes too only while the racer is still in its path (it used to stop and wait 2.5 s in the racer's way, then never braked for a car facing it, stopped or not). Side streets cross the race loop at grade, so racers meet cross traffic that does
not stop for them. Traffic does stop for traffic: a car whose path meets another road's traffic car within what it looks
ahead waits short of the crossing for it when that car is in the crossing (within 4 m of where the paths meet) or gets
there first (a stopped car counts as 1 m/s; a tie goes to the lower id). A wreck (`crashed`, as a crashed Survival cop)
stops driving and holds the brake. Each car starts at a spot in its share of its road drawn from the field's seed
(`reseed` pins it), and its wake-up scan starts at a seeded spot too. Observer bubble (every racer still on track, checked every 0.25 s): a traffic car farther than 120 m
from all of them, dead for 6 s, or off the end of an open street is put away (hidden, no AI, no contacts); it wakes on its
lane 55–100 m from the nearest observer, 14 m clear of every car, never inside the local camera's view.

## Police chase (`PoliceBrain`)

Setup "Police: Off / Chase" (`RaceOptions.police`, off by default). The director gives the police their own car slots after
the racers and traffic (up to `POLICE_CAP` = 6 and the free slots), built as the police cruiser (`"police"` body and
class); they are never entrants, so rules, standings and results never see them, and a race with police off builds none.

- **Stakeouts:** from a third of the leader's first lap, every 6–16 s a pack of 2 parks on the run-off 230–290 m ahead of a
  random racer still racing, either side, out of every racer's sight, nosed toward the road.
- **Wake:** each unit stays parked until a racer's road progress passes its own spot, then joins its pack's pursuit (the
  first unit passed sets the target). A racer outside the road's corridor (run-off plus 8 m) passes nothing.
- **Lead-in (2 s):** full throttle along the road toward where the target is heading (1 s of its speed ahead of it, at least
  20 m ahead of the unit), blended in from its own heading; a unit facing the traffic turns round. It falls in behind its
  target instead of T-boning it from the run-off.
- **Pursuit:** sirens on (`setSirens`, sent to netplay clients), the racing line at aggression 1 with unlimited boost.
  Within 35 m on the same stretch it attacks by place in the pack: PIT from the rear quarter, door slams, getting ahead to
  block and brake-check. Ahead of its target a unit pulls out into its path 1.6 s before it arrives; one facing it rams it
  head-on from 3 s off. Wedged, it backs off for another run.
- **Pack guard** (`ai/pack-guard.ts` `guardMates`, the last step of `PoliceBrain.think` and `HunterBrain`, so race police
  and Survival's cops share it): every pack-mate is read as it moves (a unit pulling out is read at 8 m/s along its nose;
  one still parked cannot pull out until a racer wakes it). The mate it would reach soonest within 3 s is steered away from
  and braked for within 1.5 s; the boost is dropped with a predicted hit. A car braking while still rolling forward is read
  like a driven one; a STOPPED mate is not read when the steer on the wheel, held `STEER_HOLD` = 0.5 s, already clears it.
- **Packs build:** 5 s sustained within 45 m calls one more car, up to 5.
- **Stand-down:** a target that finishes, dies or respawns (left alone 4 s) hands the pack to another racer within 45 m,
  else the pack gives up, as it does after 160 m off for 4 s or 40 s of pursuit. A given-up unit takes up the next racer
  still racing that comes within 45 m of it (one still parked: that passes its spot), never the one its pack gave up on,
  joining the pack already after that racer or starting its own; with none, it eases along the line and is put away once
  unseen (below). A knocked-out unit goes after 6 s and unseen; a stakeout nobody came near after 45 s and unseen.
- **Out of sight** (`RacerSight`, `ai/cop-sight.ts`; no camera is read, so the rule is the same live, in a replay and in a
  reel): a cop is put on the road only where no racer (every racer car, not only the player's) sees it: 100 m
  or more from each by straight line, and, for a racer on the road, 200 m or more ahead of it along the road or 40 m or more
  behind it (a racer off the road sees 200 m all round), each with 20 m to spare for the metres a racer drives between the
  beat that read its place and the frame the cop shows. On a course shorter than 2000 m (the Brickyard Oval and Harbour
  Streets are about 690 m: a few racers would otherwise cover the whole lap and nothing could ever be hidden) the three
  ranges are cut in proportion to its length, the 20 m margin kept. So on a long course a stakeout parks 230–290 m ahead,
  and a reinforcement 230 m ahead of its target (parked) or coming up from 140 m behind (already chasing, its sirens on from its first frame).
- **Unseen by the players:** a cop is put away only where no player can see it: outside the local camera's view or behind a
  solid (`hidden`, as Survival's drop-ins) and out of every netplay peer's racer sight. All the racers' sight would hold it on
  a short course, which they see nearly all of (a given-up cop on the oval was out of it under 1 s in 40, and stayed until the
  finish). It never vanishes on screen, and never moving within the near range of a racer (100 m on a long course, plus the
  margin). A cop put on the road stays 12 s (`MIN_LIFE`) unless it is knocked out or 300 m from every racer. The patrol runs on
  after the finish (the cops stand on the brakes then), so a cop no racer is left to chase still goes. A stakeout whose spots
  are all in sight tries again after 1 s. The stall rule (a cop
  out driving that gains under 25 m in 8 s, untouched, is put away) puts a stuck cop away once unseen: a stopped one where it
  stands, one still moving (shoving a car or wall) never within the near range of a racer; it is asked again after each
  further 8 s.
- **Busted** (`BUST`, `RaceSession`): a racing car held under 20 km/h within 20 m of a chasing unit for more than 4 s in a
  row is out the way a DNF is: `dnf`, or `out` in a no-reset race. Results show "Busted". The busted player gets a BUSTED
  banner (`race-busted.tsx`) for 2.5 s, then the camera follows the leader. The AI treats it as an emergency (`RaceBrain.huntedBy`, with the same `BUST` figures): a racer under `BUST.kph` within `BUST.near` m of a live police car, like any car under `CRAWL` (3 m/s), drives full throttle with the boost, the guard still steering it clear but never braking it or holding it off the gas (only reversing out stays), and a push that does not move it backs out after 0.3 s (`BUST_STUCK_S`) instead of its patience + 0.4 s.
- **Durability:** an AI unit's class has durability ×1.3; a player who picks the Police car keeps the sedan's.

## Drafting (`DRAFT`, `RaceSession`)

A racing car in the wake of another racing car is drafting (`CarRecord.draft`: unbroken seconds of it). The wake is a cone
behind the leader's rear bumper (the stock hull, `CAR_HALF`: 4.44 m long, 1.76 m wide), measured in the leader's velocity
frame: `x` m behind the bumper, the follower is in when 0 ≤ `x` ≤ 3 car lengths (13.3 m) and its offset from the leader's
line is at most the leader's half width + `x`·tan 18° (0.88 m at the bumper, 4.1 m at 10 m, 5.2 m at the far end: a 36°
spread). Both cars must do over 15 m/s, and the follower's velocity must lie within 45° of the leader's, so a car crossing
behind does not draft. Every 2 s of it unbroken adds 5 % to that
car's boost meter (`CarRecord.drafts` counts the bonuses; the seat's for our car, `RaceBrain`'s for an AI, a netplay peer's
own client from the snapshot). While drafting, the car's top speed is ×1.02 (`applyDrive`'s `topScale`). It lives in the
race rules, so fleet and derby never see it. The HUD shows a small "Draft" tag beside the boost meter.

Numbers: the range and spread are the owner's sketch (about 3 car lengths, 35-45° total) and the research's (2.5-3 lengths,
12-18° half angle, a 45° heading check: `.extraResearch/perplexity/2026-10-13-arcade-draft-zone-values.md`, `2026-10-13-slipstream-zone-around-corners.md`).
The old straight box (2-15 m, ±1.5 m) lost the follower on any real bend (10 m back needed a 33 m radius); the cone keeps it
on a 25 m radius bend at a 10 m gap. Clips store the draft bit per step, so the geometry is not in a replay and a change needs no `REPLAY` bump.
5 % per 2 s is a full meter after 40 s glued to a bumper; ×1.02 is 4 km/h at 200 km/h: a slow close on the car ahead.

A clean drift also tops up the player's meter (`BOOST.drift`, `DriverSeat.input`): 12 % per second of slide, counted up to 2.5 s,
paid when the slide ends, and only if no contact fell within `driftClean` = 0.5 s of it. The AI's meters get no such reward.
The payout is shown, not silent: `DriverSeat.drift` (`DriftView`: seconds slid, clean now, payouts so far) rides the HUD read model (`CrashHudState.drift`, `RaceView.drift`; `NO_DRIFT` for a car the seat does not drive). While a slide charges, the boost bar and the nitrous bottle draw the share it would pay (`driftPay`) on top of the meter, green while it would be paid and amber while a contact is fresh, with "Drift +N%" beside it; the payout lands as a green flash over the meter (`components/drift-charge.tsx`).

## Ground, surfaces, decks

```ts
interface Ground {
  heightAt(x, z, y?): number;            // y: the body's height picks the layer (highest ≤ y + 1.2); omitted = top
  normalAt(x, z, out, y?): out;
  frictionAt(x, z, y?): number;          // grip multiplier (1 = asphalt)
  surfaceAt(x, z, y?): SurfaceId;
}
```
`FLAT_GROUND`: y 0, +Y, 1, asphalt. A race calls `setGround(track.ground())`. `TrackGround` bakes a 1 m heightfield over the
bounds: banked road plane (raised `dish` × (lateral / half width)² on a dished road), flat shoulders over the runoff, smoothstep back to the base terrain over 24 m; every path is
stamped, nearest centreline winning, except that a side path's blend never replaces the main loop's road or runoff and
eases over `MEET` (8 m) beyond it. Each segment measures only the cells of each row within its reach (`capsuleRow`), and an open side street's straight run of like samples is stamped as one segment (`sameRun`), so a cell is measured once per street rather than once per metre's sample near it; a painted polygon tests only the cells over its bounds. The National Mall's 4 M cells bake in about 0.37 s (6.2 s before). Deck spans are skipped and answered analytically from the path at its own height, so a
bridge and the road under it coexist. Off the road, the ground is the surface drawn: the terrain mesh's 2 m cells (`TERRAIN_SPAN` nodes, corners on even world metres) are each two triangles, split from the cell's (+x, near z) corner to its (near x, +z) one, or four 1 m cells of two triangles each (a fine cell, `world/terrain-cells.ts`) where those two miss one of the cell's own 1 m nodes by more than the course's `environment.fineMiss` (0.1 m; Havana's crest, 1 cm over a cell, needs 0.01), or by more than 1.5 cm on the road's crease; the ground reads the plane of the triangle a point lies in (`Surface.addGrid`'s `lattice`: a fine cell's edge middle against a coarse cell lies on that cell's edge, and the mesh splits the coarse cell's edge there, so no crack opens), not a blend of the 1 m nodes, so a car sits on the ground you see (the mesh eases a corner beside a coarser block along that block's edge and merges flat runs into one quad, each within `FLAT_TOL`, 6 cm). On the main loop's road + runoff `world/road-crease.ts` keeps the crease where a bank
meets the flat runoff sharp. Driven cars ride it pitched and rolled onto its normal; where it falls away faster than gravity
follows they fly and land on whatever layer is below. Car pairs more than 2.5 m apart in height never touch. Where two dished
roads cross (a figure-8's X) the nearer centreline's dish wins, which is the lower of the two: one continuous valley whose
floor is the crossing's centre (`mud-dish.test.ts`). A dished road's ribbon is drawn in 12 columns across (`DISH_COLS`) at every
1 m sample, so it lies within `dish` / 144 of the parabola and, where two dished roads cross, within 0.12 m under the ridge
their ground creases along; both strands' ribbons there stay inside the 0.15 m that orders two parts of one mesh (`ground-overlap.test.ts`). An `environment.pits` entry sinks the ground under everything, roads and runoff
included (`pitSink`, subtracted from the stamped road's centre and from the base terrain): `depth` at its centre, easing on a
cosine to level at `radius`, so height and slope are both continuous (the figure-8's X sits 0.4 m deep over 22 m, a 1.6° slope
at most, `figure-8.test.ts`; a sedan, hatch, SUV or police car driven straight through it at 25 m/s stays off its spring stops). A
pit must lie inside the baked ground (past it the ground is the hills alone).

| Surface | grip | rolling resistance (Crr) |
|---|---|---|
| asphalt, concrete | 1 | 0.015 |
| cobble | 0.85 | 0.03 |
| dirt | 0.72 | 0.05 |
| gravel | 0.62 | 0.06 |
| grass | 0.5 | 0.35 |
| sand | 0.45 | 0.4 |
| mud | 0.45 | 0.10 |

There is no speed cap per surface: grip is applied per axle in `applyDrive` (steering, the driven axles' traction, the sideways
hold), and the surface's rolling resistance over asphalt's drags a driven car to where its power meets it
(`terminalSpeed`; [`HANDLING.md`](HANDLING.md) § Acceleration). On loose ground (dirt, gravel, grass, sand, mud; `Surface.paved` false) each
class's tyre scales the grip and floors the rolling resistance (`TYRES`; [`HANDLING.md`](HANDLING.md) § Classes), so a road car falls
back off the pavement and the truck and the monster come forward. The AI caps its planned speeds at the same terminal and asks for a
target as its share of the class top: a target the drag will not let it reach is simply not reached.

**Ground layers** (`scenes/ground-stack.ts` `GROUND_STACK`) order every flat layer: terrain, bridge top (`deck`), run-off,
concrete, asphalt, cobble, marking, kerb, dirt, gravel, grass, sand, mud, then the scenes' decals and glow; `groundMesh` sets a
mesh's draw order from its level. Only the terrain and a bridge's top write depth. Every layer above is painted in stack
order with no depth write and depth-tested 1 px of its own depth slope nearer (plus 3 cm toward the camera when opaque)
against the terrain and `depthProxy`, the road and run-off ribbons at their true height. `ground-overlap.test.ts` holds
every course to under 2 m² of ambiguous overlap at 250 m; the bench card's depth line shows what a device needs.

## Contacts

Walls: a course wall is a row of solid boxes (`world/track-sections.ts` `wallColliders`), one per drawn wall piece: the chord
between two sections' road-face points, 0.6 m deep behind it, from the profile's foot to the wall's top. The art draws the
same pieces (`wallRuns`, `wallLateral`, `WALL_PROFILE`: vertical faces, flat top, the box itself) and a dummy's Rapier walls are the same boxes (`courseSolids`). A car meets them,
with the props, through `courseContact` (one 8 m cell of `solidGrid` per query) from either side: a piece meets the car's whole
footprint rectangle, the push is along the least overlap toward the side the car's centre is on, normal speed is reflected
(e = 0.15), the hit crumples above 5.5 m/s closing and sparks above 1.5 m/s. A run's two ends are faces; every other end is
the joint to the next piece, so a piece is met there only across it, by the part of the footprint over its own length
(`jointOverlap`). A car under a deck (`PropCollider.base`) misses that deck's walls and props. A hard hit on a fixed solid
(race walls, solid props, ramp faces) goes through the range barrier's striker contact. Props: a solid or knock collider meets
the car's whole footprint rectangle (`contact/prop-contact.ts` `footprintOverlap`) and pushes it out along the least overlap
axis, toward the side the car's centre is on; knock props fly off (`TrackArt.knock`). A prefab's collider is the union of its drawn
pieces (`PREFABS[..].collider`: a tree's trunk and its two crown cones, a billboard's posts and panel, a grandstand's terraces), each a
box or circle with its own height range, all sharing the placement's index; `PrefabSpec.foot` is the separate clearance a
placement keeps from roads. `world/collider-drawn.test.ts` holds the walls and every prefab piece to the drawn geometry, each kind to
its own stated tolerance (`KIND_TOL`). A door a crash left hanging open stands out past the tyres, where the footprint test never
looks: every solid in reach (wall piece or solid prop) is also asked about the door's plan line over the door's own heights
(`partContact` on the fixed `ContactBox` `solidBox` builds from the collider). A door it meets is shut just far enough to clear it, at the
closing rate that took (`shutDoor`); a door the crash jammed open past that cannot shut and is torn off, and so is one slammed shut
past `SLAM_TEAR_J`. An open trunk lid or tailgate is shut the same way (`shutLid`), but a jammed one stays on. Knock props do not meet doors or lids.
Car-to-car contact is the sandbox's own.

## Courses

| Id | Name | Length | Character | Shortcuts |
|---|---|---|---|---|
| `oval` | Brickyard Oval | 685 m | flat, 18 m wide, four lefts, grandstands | infield dirt service road (4 → line) |
| `rally` | Ridge Rally | ≈ 860 m | climbs to 6.5 m, banked hairpin (6–8°), gravel / dirt, rocks, woods | ridge grass track (1 → 3); creek ford, sand (4 → 7) |
| `city` | Harbour Streets | ≈ 690 m | street grid: four open junctions crossed by two two-way side streets plus loop-lane cars, 90° corners, cobbled old town, concrete harbour front | back alley through a block (4 → 6) |
| `stunt` | Crossover Canyon | ≈ 1140 m | figure of eight over its own 9 m deck, banked wall-ride bowl (8–18°), kicker jump down the canyon side, tunnel through a ridge, sand terrain | quarry cut across the bowl, gravel (2 → 4) |
| `four-count` | Four-Count | ≈ 4080 m | bowl, city, canyon and woods in one lap: 14–20 m wide, banked 2–12°, asphalt / concrete / dirt, climbs to 5.4 m | skip the blocks, asphalt (0 → 2); cliff shelf beside the valley, gravel (2 → 4) |
| `dam-spine` | Dam Spine | ≈ 4530 m | the dam crest at 4–22 m with a bridge deck, banked to 8°, asphalt / concrete; dressed in `dam-spine.json` alone: eight hills (r 120–170, h 24–40: one inside the loop at (60, 200), the rest 2.5 radii or more off every road, three of them past the baked grid) and three gravel-topped mesas (h 15–20, run 14–18, round 6, 74 m or more off every road: a wall at x −300…200, z −250…−100 and one flanking the valley road), mud and gravel paint on the hills and in the loop's basin, a construction yard on the level ground inside the east-end curve (`props`: containers, a generator, crates, drums, cones, jersey blocks, a crane), delineator cones every 40 m on the embankments (nodes 0–7, 24–52) and lamps down the east end. No water: the schema has no water surface, so a reservoir behind the dam needs a new key | spillway off the south face, gravel (0 → 3) |
| `razor-shelf` | Razor Shelf | ≈ 2930 m | the cliff road: a shelf at 2–14 m, banked to 8°, gravel / asphalt / dirt | inside cut down the shelf's face, gravel (1 → 4), `ordered`: a narrow 8 m trail that runs 160 m east along the shelf and doubles back through four hairpins (13.7 m radius, 34 m between the legs) down 3 m of ledge, no wall. The ground beside the trail is a steep slope, not a sheer face: the road's own skirt eases down over 24 m (the schema has no cliff), and four rows of six narrow negative hills (10 m radius, 15 m deep, down the trenches between the legs) sink the base ground, so 12 m off the trail it lies 6.1-6.7 m under every hairpin and falls up to 61° (about 40 % of it past 45°) into trenches whose floor is some 19 m below the trail. The hills are narrow so that the ground at the trail's own edge stays within 19 m of the road: past that the first metre of a skirt steps more than the ground-step row of `course-intrusion.test.ts` allows. Its gates count in order, so a car that drops off the trail and crosses the open ground to a later gate (across the trenches to the tail, or straight over the plain to the exit) is flagged missed and earns no lap until it gets back or resets. It is 1175 m of trail against the 2250 m of loop it skips and saves a sedan ≈ 3 s a lap (a monster ≈ 5 s, a muscle car under 1 s) against the road's ≈ 70 s; the AI's seeded coin takes it on about one lap in five (owner 11-07: the old 18 m dirt chord took the sedan from 70 s to 44 s). Its first 48 m, into the mouth, are cobble (grip 0.85 against gravel's 0.62), a row of tall cones lines each side of the cobble, a row runs along the shelf's inside edge for the 110 m before the mouth, and a CRUSH billboard stands just past the rejoin. Sixteen hand-placed solid hazards sit beside the trail, none within 1.2 m of its edge so a clean line never touches one: on the outside of each hairpin a 1.8x rock 7 m past the apex (2.4 m off the edge) and a jersey barrier 19 m past it (1.3 m off), where a late brake runs wide: at the default aggression the AI's field was seen 0.2-0.7 m past the edge there, so the rocks stand clear of that, and after each straight a pair of rocks (1.5x and 2.2x, 1.3 and 1.8 m off the edge, alternating sides) for a driver who relaxed on it; `razor-cut.test.ts` pins its hairpins, its drop and its saving, `razor-hazards.test.ts` its hazards, `ordered-shortcut.test.ts` its gate rule |
| `breaker-yard` | Breaker Yard | ≈ 2270 m | the plant loop on concrete with a storm-drain culvert (tunnel) as the long way: two cooling towers, a smokestack and four warehouse halls in the plant, crate and barrier yards in the east bend and along the east edge, 96 placed props | upper deck and yard cut, both concrete (1 → 3), both die on the drain gate |
| `national-mall` | Washington DC | ≈ 2760 m | the 2026 Freedom 250 IndyCar street circuit round the National Mall, rebuilt from the street grid (the published sources give the streets, not a turn map): 3rd St start, the Pennsylvania Ave frontstretch (16 m wide, 0.4 mi), 9th St, Constitution Ave and 7th St round the National Archives, Independence Ave with 0.3 m bumps every 40 m into turn six, a roofed 3rd St underpass; concrete walls with 1 m runoff; Madison Drive cross traffic over 7th St (2 cars; it stops short of 3rd St, whose crossing 65 m past the line had the bunched field hitting it); grass only on the Mall's lawn between Madison and Jefferson Drives (two elm rows each side, a gravel walk), the museums on paved ground either side of it; 7th and 3rd Streets run open across the lawn (no walls from Madison Drive's crossing to Jefferson Drive, a line of 4 kg cones each side every 4 m) and the lawn is no shortcut: a car cutting across it skips the Independence Ave checkpoint and earns no lap; the Capitol on a 12 m plateau (its central block, wings and east portico under three pediments, colonnades on every front, two floors of windows, roof balustrades, the west front's stair toward the Mall, and the dome on its colonnaded drum with 36 ribs, the lantern in its ring of columns and the Statue of Freedom: `world/landmarks.ts`), and below it Union Square: the Capitol Reflecting Pool's wedge (its long west end convex, its short east end concave, about the published 6 acres) on its plaza, the Grant Memorial at its east end facing down the Mall (Grant mounted on his pedestal, the Cavalry group north and the Artillery group south on a 77 m platform), and 1st Street with the Peace Monument in Peace Circle and the Garfield Monument in Garfield Circle at the plaza's corners. Madison and Jefferson Drives run down the Mall to 3rd Street's edge, where the course's barrier closes them. West of 9th St the course is the map (the owner's Google Maps view: a map pixel a metre, about 3/4 of real, its Constitution Ave on the course's and its 15th St just west of 9th St's buildings, the blocks between them left out): 15th and 17th Sts, Constitution Ave out to the Lincoln Memorial, E and H Sts, the Pennsylvania Ave plaza, 18th to 23rd Sts and C to G Sts, with office blocks of 18-36 m and the State Department, the Federal Reserve, the OAS, Constitution Hall and the Interior's; the White House as it stands (North Portico to Lafayette Square and its trees, the Treasury east, the Eisenhower Executive Office Building west, fenced lawns with their fountains), the Ellipse and its road, the Washington Monument (169 m) on its grounds between 15th and 17th as the owner's map of them has them (a 3.5 m knoll under a paved circle ringed by 50 flags, the two gravel path circles crossing at its foot inside the oval walk, the walks curving out to Constitution Ave and 15th St and running straight west to 17th St, the Jefferson Pier stone, the Sylvan Theater, groves north-west, south and down 15th St round open lawn), the WWII Memorial (a 55 m basin, two fountains, 56 pillars and two arches on a granite plaza), Constitution Gardens' lake, the Lincoln Memorial Reflecting Pool (500 × 50 m between rows of elms) and the Lincoln Memorial facing east down it inside its circle road (on its granite terrace, the 20-step grand stair down to the pool between cheek blocks with braziers, the great steps and the flight through them, 36 tapered Doric columns with capitals, the frieze's 36 state panels, the attic's 48 festoons, and the open east front on the chamber, its Ionic rows and the seated Lincoln). The city is filled round the circuit (no ground within 150 m of the course, off its streets and lawns, is more than 40 m from a building, tree or monument): downtown north of Pennsylvania Ave (D to H Sts, 9th to 3rd Sts north; the Portrait Gallery, Capital One Arena, the Building Museum, the FBI building, Judiciary Square), the Federal Trade Commission and the Canadian Embassy between Constitution Ave and the grandstands, the National Gallery's lawn, plaza and Sculpture Garden, the Smithsonian gardens, the Arts and Industries Building, Jefferson Drive, the federal blocks south of Independence Ave to C St SW, the House office buildings west to east (Rayburn, Longworth, Cannon) about South Capitol St on the Capitol's axis, the Botanic Garden, Bartholdi Park, the Grant Memorial, the Capitol grounds' trees, the Senate Park with the Taft Carillon and the Russell building, the Sylvan Theater and groves on the Monument grounds, the Vietnam Veterans Memorial's wall and the Korean War Veterans Memorial, and the Tidal Basin's north shore under its cherry trees. The far plane is 2300 m and the fog 0.0007. A mushroom cloud waits on the sky (`backdrop`, `secret`): typing the Konami code (up up down down left right left right B A B A, `engine/konami.ts`) in a race on it brings a slow white-gold flash (`present/people.ts`, `nukeFlash`) and, at its height, the cloud, over the frontstretch's vanishing point toward the White House. The White House's fenced North and South Lawns are guarded (`guards`, `scenes/lawn-guard.ts`): a car on them raises the alarm, 2.5 s later the eight guards (half in the uniformed division's navy, half in black suits, `present/people.ts`, `GuardSquad`) are out of the North and South Porticos firing on it, a shot every 0.12 s, half of them hitting, and its 13th to 19th hit kills its engine (`DeformableCar.disable`: keyed for the highlight replay, `REPLAY_VERSION` 84), so the race counts it a wreck and resets it. Once the Konami code is in, the guards stand down and a blond VIP in a dark suit (`present/people.ts`, `VipEscort`) walks out of the nearest door to the player's car instead; when it waits for him at the passenger door he gets in and rides in the passenger seat until the driver is thrown out, and is thrown with him (`RagdollSystem.throwPassenger`). The code lasts one run: a restart (Retry, R, the next round) puts it all back (`RaceDirector.stowSecret`: the guards on duty, the VIP inside, the flash stopped and the cloud off the sky), and a netplay client does the same when the host's run starts afresh. The guards fire on a netplay host's sim only, and the VIP is each browser's own: a client sees neither the guards nor a peer's VIP. Survival is played on it too (its `survival` anchors: the player on the race's pole slot facing the Washington Monument, the cops behind; a rim of 154 `building` blocks, 12 m thick and 20 m tall, closes the city 80 to 100 m outside its last street, [`SURVIVAL.md`](SURVIVAL.md)) | none |
| `figure-8` | Figure Eight | ≈ 400 m | figure-8 in a clearing of dense broadleaf woods, mud through the crossing, each loop dirt for its first two thirds out of the X and asphalt for the last third back in, its road dished 1 m (the edges stand over the middle, so a car sliding wide runs back toward the middle instead of slapping the walls): two tight loops of 30 m centreline radius (centres 42.4 m either side of the crossing) running straight into an X where the two arms cross at grade at 90° (a T-bone, not a glancing hit), 30 m from the crossing to each loop, 24 m wide (six car lanes), 1 m runoff, 1.5 m walls both sides except within 14 m of the crossing along either arm (where a wall would stand across the other arm; the wall ends meet 1.4 m apart, so the X is closed off to the clearing); loop islands 17 m in radius to the wall line, a Carhenge (car shells stood on their noses round a campfire, whose glow lights the ground at night) in the north island and a junkyard crane over a heap of wrecks in the south, each ringed by pines; pine clumps either side of the X, two grandstands and junked shells in a bare clearing 24 m wide, lamp posts (7 m) every 18 m round each loop's outer edge and four 9.7 m floodlights in the wedges round the X, 22 m from the crossing; then a forest wall 24–60 m off the road (520 seeded pines) thinning out to 130 m (200 more). The line is 30° into the north loop, 46 m past the crossing, so the 4-abreast 16-car grid (30 m deep) stands on the start arm and its back row stays 15 m short of the X (a slot in the X is nearer the other arm's centreline than its own). One chain of checkpoints round both loops in order, none within 20 m of the crossing, so the X is crossed twice a lap and never counts: a car that turns off at it onto the start arm earns no lap and owes the second loop. Off the campaign (`TRACK_ID`, `CAMPAIGN`): the menu and `track=figure-8` pick it | none |

The White House guards are run down (`scenes/figure-strike.ts`, `scenes/lawn-guard.ts`): any car (the player's, a rival's, a cop's) that knocks him down
(`knocksDown`: his speed change in a sticking hit at 1 m/s or more; a sedan from 1.12 m/s along the face that meets him) whose
cage's plan box (as crushed) grown by 0.3 m meets a guard, standing, running out or running back in, throws him as a dummy from where he stood, standing,
hands at his sides, in the dress he wore, at the car's velocity with a lift, a kick off its centre line (the car goes on at speed whatever it hit, so he is thrown
clear of its path) and a tumble: the thrown drivers' own launch (`RagdollSystem.throwFigure`: the worker's world on a course, ragdoll-worker.ts, or this thread's). A torn part or popped wheel that reaches him by the same law (`looseRunsDown`) throws him standing still, and its own sweep strikes his dummy where it lands. The
squad's guards are SIM state (`LawnGuard.step`: where each is, the strike, once per guard per race), so a netplay host decides it on its fixed step and a highlight clip
that carries the striking car throws him again at that step (`ClipStrike`, `REPLAY_VERSION` 89), and carries the whole squad (`ClipSquad`, `REPLAY_VERSION` 91: its state at the clip's start and its decisions, docs/HIGHLIGHTS.md) so the replay draws the guards standing, running out and firing as the race had them. A guard run down is out of the squad until the next race (a restart or
the Konami reset: `LawnGuard.reset`, standing again at his post once the alarm calls him), never the shooter, and the squad's rate falls with the guns left
(a shot every 0.12 s at full strength, 0.12 s × guards ÷ guards standing). The car feels nothing from him (an 80 kg man against a car of a tonne or more would take under 8 % of
its speed, under what a player can tell from the throttle); like every dummy he reaches the sim only through a torso striking another car's pane. A netplay client never steps the squad, so in the race it
sees neither the standing guards nor the thrown ones, as before (its results reel draws them from the clips); the VIP is each browser's own, so a car that runs him down on his walk (the player's, or
any on that browser's field) throws him on that browser alone (`VipEscort`). A shot that hits throws the grind's spark shower (`CrashEngine.sparkShower`, one poof a hit, no throttle: `RaceHost.shotFx`) off the car's body, where the shot's tracer ends: the ray from the muzzle to the aim point enters the car's box (its cage's plan box between keel and crown)
and walks down the cage's height field to the first point inside the body (`present/people.ts` `onBody`), so the tracer and the sparks start on the car's surface facing the guard, not inside it. A miss draws its tracer wide of the car and no sparks.

Havana (`havana`, Survival only) is off the menu: [`SURVIVAL.md`](SURVIVAL.md). A course with `survival` anchors is a Survival course (Havana, the National Mall): `RaceField.survivalCourses`. Race's menu lists race courses and nothing of Survival; Survival's own setup menu (the bottom bar's Survival) lists the Survival courses.

## Track JSON

One file per course in `src/game/world/tracks/`, registered in `tracks/index.ts`. `parseTrack` (zod) fills defaults and
reports every problem as `path: message`; `new Track(json)` also rejects a turn tighter than its own inner corridor, a
self-crossing with neither level a deck, less than 4.5 m between levels, and a checkpoint over the other level.

| Field | Type / default | Meaning |
|---|---|---|
| `id`, `name`, `blurb` | string | `id` is `[a-z0-9-]+` |
| `laps` | int 1–9 = 3 | default lap count, pinned to `courseLaps` (`match/types.ts`), which is what a race reads |
| `road` | `{ width = 14, surface = "asphalt", runoff = [4, 4], runoffSurface = "grass", wall = [true, true], wallHeight = 1.1, raceMarks = true, dish? }` | node 0's defaults (`dish` omitted: 0). `raceMarks: false` leaves off the loop's race paint (the chequered start / finish band at node 0 and the red / white kerbs on its tight turns) on a course that is a street; the edge lines and centre dashes stay |
| `nodes[]` | `{ x, z, y?, width?, bank = 0, dish?, surface?, runoff?, runoffSurface?, wall?, deck?, tunnel? }`, ≥ 4 | closed centripetal Catmull-Rom in driving order. Omitted fields inherit the previous node (bring `y` back down explicitly); `bank` (degrees, > 0 raises the right edge) does not. `dish` (m, 0–3, inherited) raises both edges that far over the centre on a parabola across the road, held over the runoff: a concave track; a bridge deck may not be dished. Flags hold from a node to the next: `wall` [left, right], `deck` (bridge span), `tunnel` (roofed, art only) |
| `checkpoints[]` | `{ node, t = 0 }`, ≥ 3 | main gates in order; checkpoint 0 = node 0, t 0 |
| `shortcuts[]` | `{ id, from, to, width = 7, surface = "dirt", ordered = false, path: [{x, z, y?, surface?}] }` | designed route: open the main walls at its mouths. Its end points take the main road's surface height there; an authored end `y` is ignored. A point's `surface` paves the run from it to the next point (omitted: the shortcut's own). `ordered`: its gates count in order (see Checkpoints, laps, shortcuts), for a road whose ground beside it is open |
| `grid` | `{ perRow = 2, spacing = 8, back = 6 }` | staggered slots behind the line |
| `props[]` | `{ prefab, x, z, yaw = 0, scale = 1, size?, style?, asset? }` | placed prefabs. `asset` names a scenery asset by id (`world/scenery-assets`): `prefab` is then its generic one (`assetPrefab`: `asset-decal` for a decal, `asset-card` for a drawn-only upright, …; the schema rejects another), `scale` multiplies the asset's own size (m), or `size` when given (the generic prefab's x, y, z extents, as `assetScale` gives them: a decal's width, 1 and length); the placement is the generated one's twin (`Placed.asset`), at the exact point given |
| `along[]` | `{ prefab, every, side = "both", offset = 1.5, fromNode?, toNode?, route?, scale = 1 }` | repeated beside the wall line (or along side street `route`); copies on any road are skipped, and so is any non-knock copy whose drawn footprint a bend turns onto its own road or runoff. `course-intrusion.test.ts` holds every course to ≤ 0.1 m |
| `scatter[]` | `{ prefab, count, near = 6, far = 60, seed = 1, scaleMin = 0.8, scaleMax = 1.25, drawn?, apart = 0 }` | seeded scenery off every corridor. `drawn: true` is a wood no car reaches: no collider, no index (so no other placement moves), out of reach of every open road edge, clear of every other prop and `apart` m from the next of its kind, drawn in few triangles without a shadow and thinned on a phone |
| `scenery` | `{ biome?, zones = [], off = [], density = {}, roadDecals?, paving?, clear?, noGen = [], trees? }?` | overrides of the scenery service ([Scenery service](#scenery-service)); `trees` lists the looks the course's `tree` props are drawn in (`TREE_LOOKS`: linden, plane, birch, cherry, pine, fan-palm; one listed twice comes twice as often), picked by a hash of each spot, and omitted they follow the ground (fan palms on sand, pines on dirt, broadleaves elsewhere): drawing only, the collider is the prop's whatever it looks like; `paving` is the sidewalk slabs' look, `concrete` (omitted) or `brick` (running bond laid on the ground by the slab's shader, `ground-relief.ts`); a course without it is dressed by its terrain, surfaces and walls alone |
| `traffic` | `{ count = 0, speed = 9, lanes = [], routes = [] }?` | `lanes: [{ offset, dir: 1 \| -1 }]` on the race loop; `routes: [{ id, path, loop = false, width = 9, surface = "asphalt", count, lanes }]` side streets (open the race walls where they cross) |
| `environment` | `{ sky = "#12141a", fog = 0.0035, terrain = "grass", hills: [{x, z, radius, height}], pits: [{x, z, radius, depth}], fineMiss = 0.1, plateaus?, paint?, light?, far = 900, backdrop? }` | look and base terrain (`plateaus` / `paint`: [`SURVIVAL.md`](SURVIVAL.md)); `hills` raise the terrain only (a road is stamped over them at its own height); `pits` sink the ground, roads included, `depth` m at (x, z) easing on a cosine to level at `radius` (see `TrackGround` above); `fineMiss`: how far (m) a 2 m terrain cell's triangles may pass one of its own 1 m nodes before the cell is drawn, and driven on, as four 1 m cells (Havana's crest, which 2 m triangles flatten into a launch, sets 0.01); `far` is the race camera's far plane (m); `backdrop: {kind: "mushroom-cloud", bearing, secret = false}` paints a picture on the sky round `bearing` (degrees from −z toward +x), drawn at infinity behind the whole course with no fog (`present/sky-backdrop.ts`); a `secret` one is not there until the Konami code is typed in a race on the course (`TrackArt.reveal`) |
| `survival` | `{ start: {x, z, yaw}, formation: [...] }?` | Survival anchors ([`SURVIVAL.md`](SURVIVAL.md)) |
| `guards` | `{ lawn: [[x, z], ...], doors: [{x, z, yaw}], count }?` | guarded grounds (`scenes/lawn-guard.ts`): a car on the `lawn` polygon raises the alarm and `count` guards come out of the `doors` (facing out of the house) to fire on it; once the course's secret is out they stand down and its VIP comes out instead (`present/people.ts`, `VipEscort`) |

Prefabs: knock `cone, tyre-stack, hay-bale, crate`; solid `barrier-block, rock, tree, building, grandstand, billboard, lamp` (a post, [below](#posts-that-give-way)), and `invisible-wall` (solid, draws nothing: the open world's edge); `acorn-lamp` (solid: the open world's lamp, Philadelphia's acorn globe on a slim post, `ACORN_LAMP`); the open world's street kit (`STREET_KIT`): knock `hoop-fence` (a section with a `knockSpeed`: stands to a car closing at or under it, breaks loose over it), `park-bench, bike-rack, litter-bin, news-box` (knock, a `knockSpeed` each), drawn only `cafe-set, bus-shelter`, and solid posts that lean and break under a hard enough hit (`POSTS`: circles as wide as drawn, blades and plates thin boxes) `bollard, hydrant, parking-meter, bus-stop-sign, street-sign, pavilion` (a `street-sign` prints the two street names its `style` gives, `streetSignStyle`);
scenery `gantry` and `chevron` (placed by `placeProps` at shortcut junctions, not by the JSON), plus the courses' own (Havana's stucco, palm, monument, wall, dumpster; the National Mall's obelisk, capitol,
marble (a block a placement's `size` stretches to a whole museum: a plain one, or, from 25 m wide and 12 m tall, drawn as a slab in the DC limestone style `federal` on the marble body's footprint (`SLAB_STYLE`, `facades.ts`; the collider is the marble's either way): its bays, storeys and roof tiles keep their own metres at any size, one federal mesh per draw cell), white-house, fountain, fence, reflecting-pool and basin (the pools, their water on its own glossy material; a stone kerb round a floor 10 cm under the water, never stone filled up to the rim, whose top would lie a centimetre under the water's and flicker overhead: `poolStone`), lincoln, capitol-pool (the Capitol Reflecting Pool's wedge: a rim of turned bricks round a flat water sheet), and grant-memorial, peace-monument and garfield-monument (marble and bronze bricks, drawn and bounded alike: `world/landmarks.ts`), and flagpole (a pole flying the Stars and Stripes); the figure-8's junkyard, drawn only: wreck (a junked shell, tinted per copy), carhenge and junk-crane). A prefab's front is its local +X;
`along` copies face the road. The start gantry is built by `TrackArt` at s = 0.

Breaker Yard's plant: `cooling-tower` (50 m, a 4 m intake plinth 18.5 m in radius under a hyperboloid shell narrowing to 12 m at 70 % of its height and open at the top over a dark inner wall; eight circle colliders each as wide as the shell is at its widest end, `coolingTowerRadius`) and `smokestack` (66 m, a tapered shaft with red and white bands over its top 18 m; five circle colliders). Both are drawn in the concrete material with their uv in metres. The halls are `building` placements stretched by `size`; a hall's x and z pick its facade by hash, so moving one re-rolls its style (all four draw `warehouse`).

### Posts that give way

A post (`world/posts.ts`, `POST_STRENGTH`: lamps, the acorn lamp, hydrants, parking meters, street and bus stop signs, bollards, and the open world's signal poles) is a solid prop like any other until a car hits it hard enough. One table holds what each takes, in closing speeds of the sedan on the road:

|Post|Leans from|Breaks from|The car crumples as at|Costs the car|
|---|---|---|---|---|
|Street sign, bus stop sign|1.5 m/s|3 m/s|scratches only|0.3 m/s|
|Parking meter|1.8 m/s|3.5 m/s|scratches only|0.6 m/s|
|Lamp post, acorn lamp|4 m/s|10 m/s|8 m/s|2.4 m/s|
|Signal pole|4 m/s|11 m/s|9 m/s|2.8 m/s|
|Hydrant|5 m/s|13 m/s|13 m/s|6 m/s|
|Bollard|6 m/s|16 m/s|15 m/s|8 m/s|

- **The rule** (`solidContact`). The closing speed is scaled by where along the post the car meets it, against the same car on the road beside it (0.7 to 2.5 times: a car off a ramp snaps a lamp it would only lean from the road), and by the root of its class's kerb mass over the sedan's (`ClassStats.mass`; every car weighs the same in a crash): a hydrant breaks from 13 m/s under a sedan, about 11 under a pickup, 9 under a monster truck (`PostField.blowGain`). A tyre of a car whose body clears the post hits it by the same rule (`tyrePost`). Under the lean speed it is the solid it always was. Between the two it stops the car, dents it as a solid does, and leans away by as much as the hit had over its lean speed, up to 0.42 rad; bendings add up whichever way each went (`PostField.bent`: bent back is bent again) and at 0.45 rad (`ROOT_GIVES`) the root gives way. At the break speed it breaks in the slice it is touched: the car crumples as at a face met at the post's own speed, loses the post's cost (never over half its speed) and drives on, and the camera, the pad, the sound and the highlight score take it at that strength, not at the closing speed; the post's prisms take the knocked role, so nothing of it is met again.
- **Its collider stays upright** while it leans: at most 0.42 rad, so its foot, where cars meet it, is where it is drawn.
- **Drawn** (`PropTumble`). A lean eases in over about 0.1 s past its end and back, then its matrix is written no more. A broken post flies from the lean it stood at as one body of its real length in the loose props' pool, turned about where it was hit: struck low its foot goes first, struck high its head. A lamp's lit head and its pool of light go out as it breaks; a leaning lamp stays lit, its pool where it was. A street sign's names and a signal's head go with their post.
- **Everyone else.** A broken post is gone for the drivers' way (`Obstacles`), the cameras' sight (`sightPosts`), thrown dummies and walkers (its colliders go), and a cable hooked to it is let go (`TetherDirector.postBroke`); lying in the road it can be hooked as any loose prop. `RaceField.resetProps` stands every post up again. When a player gets out on foot in a race, the dummies' world moves from the worker to the main thread (`RagdollThrower.takeOver`) and the props lie and the posts lean there as they were drawn.
- **What stays solid**: trees, buildings, walls and barrier blocks, rocks, grandstands, billboards, the pavilion, monuments and their flagpoles, and a course's own scenery sprites (chevron boards and gantries have no collider at all). They bound a course or are too heavy to go.

### Describing a course's dressing (`scripts/course-dressing.mjs`)

A course's hand-placed dressing is a short program, `tracks/<id>.dressing.mjs`, and the JSON's arrays are its output:

```js
// base props: 17
/** @param {import("../../../../scripts/course-dressing.mjs").Dressing} d */
export default (d) => {
  d.sprinkle(["tree", "rock"], { near: 12, far: 90, density: 2 });
  d.fill([480, -110, 540, -60], ["crate", "barrier-block"], { near: 8, minProp: 1.5, density: 8 });
};
```

`// base <key>: <n>` counts the authored entries of each array the program appends to (`props`, `along`, `scatter`, `zones`, `hills`, `plateaus`, `paint`).
`node --disable-warning=ExperimentalWarning scripts/course-dressing.mjs <id>` cuts each array back to its base and appends the program's output, so
authored entries never move (their colliders keep their indices), formatting is the file's own and a second run changes nothing; `--dry` writes
nothing and `--check` exits 1 when the JSON is not the program's output (a hand edit of generated entries).

- `sprinkle(items, { near, far, density | count })`: props on the band `near`..`far` m beyond every road's wall line (runoff and shortcuts included), `density`
  per 1000 m2 (default 1). `items`: a prefab id, a list, or `{ prefab, weight, scale: n | [lo, hi], size: [x, y, z] }`. Candidates are rejected within `near` of a road,
  inside a no-go, or within `minProp` m (default 1.2 x the new prop's footprint radius) of another prop, authored ones included. Also `seed` (default: the course id's hash),
  `sizeJitter`, `yaw: "random" | "road" | radians`, `noGo: [shape]`.
- `fill(region, items, opts)`: the same inside a rect `[x0, z0, x1, z1]`, polygon `[[x, z], ...]` or circle `{ x, z, r }`.
- `noGo(name, shape)`: a zone every later call keeps out of. `keepOutRoads(margin)`: the default `near` (6 m).
- `prop(prefab, x, z, opts)` and `row(prefab, from, to, { every | count | gap, yaw: "along" | "perp" | radians, jitter })` heal instead of rejecting: pushed out
  of a road margin or no-go along its normal, slid along the road to clear a neighbour, and counted as removed only when nothing within 4 m fits.
- `onRoad(prefab, { every, lane, jitter })`: the one thing allowed on the road (`lamp`, `cone`).
- `zone`, `hill`, `plateau`, `paint`, `scatterRule`, `alongRule` append their entry to the matching array.

Appending to `props` moves the index of every later authored placement (`along`, scenery), which is a sim change: a `REPLAY_VERSION` entry.

## Scenery service

`world/scenery.ts` (`placeScenery`, with `scenery-field.ts`, the road field and footprint grid, and `scenery-biome.ts`, the tables) dresses every
course from its geometry, deterministically, with no per-course editing; `placeCourse(track)` (`placements.ts`) returns `{ placed, drawn }` and
`placeProps` is its `placed`. Pure and in the `world` layer: no `Math.sin/cos/atan2` (`detSin` etc.), a point's random numbers are `unit(mix(course id, rule,
cell))` so a cell's output depends only on that cell, and a hand-built track gives the same lists in every browser.

- **Two lists.** `placed` is the authored props (`props`, `along`, `scatter`, chevrons: no index moves) and then the scenery's **solid** props, appended
  last: a prop with a body (tree, rock, palm, lamp, tyre stack, cone) with a road edge whose wall is down within `SOLID_REACH` (70 m, the widest verge band) of it: a car that
  leaves the road through an opening drives on across the terrain, as far as the authored `scatter` trees stand. An edge is open when its wall is down
  within `OPEN_SPAN` samples (a side street, a rally stage's open edge, a shortcut's mouth). It has a collider like any
  prop and moves the sim: **REPLAY**. `drawn` is everything else, art only (`TrackArt.scenery`, a second `PropTumble`; no collider, no index, never
  knocked): props behind a wall or beyond that reach, and the sidewalk slabs, bushes, flower beds and parked cars (`body: "none"`), which a car drives through.
  `scenery.test.ts` holds both ways: no solid one out of reach, no drawn one with a body in reach, no footprint on a road or run-off
  (and `course-intrusion.test.ts` over the same lists), no seam of 0.1 m between neighbouring slabs on the oval's and the city's bends, and no standing prop
  overlapping an authored prop or another generated one (the flat slabs and parked cars are exempt from that row: `slab` checks the road, not the footprints, and neighbouring
  slabs overlap on the shorter edge of a bend by design).
- **Biome**, per road stretch, from its terrain and surfaces (`defaultBiome`): sand terrain `desert`; paved terrain (concrete, asphalt, cobble) `city`; dirt
  terrain or a dirt, gravel or mud road `dirt`; grass with a paved run-off `circuit`; other grass `park`. Courses: oval circuit; rally park
  with dirt stretches; four-count by `zones` (bowl `circuit`, city blocks `city`, canyon `desert`, woods `park`; its dressing program `tracks/four-count.dressing.mjs` also lays the lot grid of buildings, the forest, the stands, the mesas and the ground paint); city city; stunt desert; dam-spine, razor-shelf, breaker-yard, figure-8 dirt. The Mall and Havana are `biome: none` (hand-authored); the
  Mall's `zones` turn `city` on for its town-house corner only (x −2150…−1190, z −1300…−550: the building grid west of the White House). A point's biome is a
  `zones` box's, else the course's `biome`, else its nearest road stretch's (`biomeLookup`, which `TrackArt.biome` hands the facade styles).
- **Rules** (`SCENERY_RULES`): `paving` slabs (the `sidewalk` prefab, 2.4 × 3.2 m, 6 cm high, drawn only) along a city's road edges from the wall line out, a circuit's 2.5 times
  wider as an apron, none where a crossing road would be paved over, and the paved car park behind every circuit grandstand (each slab spans two stations a slab's length apart on the longer of its wall-line and far edge, so neighbours share corners and the pavement has no gap on a bend); `frontage` lamps (spacing by biome: city two building bays of the street, 24 to 30 m, circuit 36, park 48,
  dirt 64, desert 72; beyond town the two sides take alternate lamps; none within 0.7 spacings of a hand lamp, so a hand `along` row keeps its stretch) and a
  city's street trees (16 m, young: scale 0.55 to 0.75); `verge` one jittered prop per 14 m lattice cell in the biome's band beyond the wall line (park trees,
  rocks and bushes out to 50 m; desert rock, palm and scrub to 70 m; thickening away from the road, 0.2 to 1.8 times its chance); `islands` flower beds and bushes
  inside any closed road (a loop, a roundabout) and, on a circuit's loop, a big bed with a ring of bushes at the middle of the infield and a hedge along the
  inner road edge; `trackside` (circuit only) a lining of eight tyre stacks outside each bend tighter than 60 m with three cones leading in and a small bed inboard,
  and two rows of parked cars (the `wreck` shells, tinted) on each grandstand's car park.
- **Far clusters** (`world/scenery-clusters.ts`; part of `verge`: its `off` and `density` apply). The last rule laid, after the assets, so no placement before it moves and the solid and drawn lists are what they were without it. It is laid only where the art that draws it is built (`placeCourse(track, arm, far)`: the race load of a desktop at the full scenery share, `RaceFieldHost.drawsFar`; a phone, the ragdoll worker's `placeProps` and the bench's `draw0` and `0` arms lay none) and only on a course with a biome that has a clump table (`CLUSTERS`: not a city, the Mall's zones or the open world). Where nothing is solid (24 to 300 m of wall-line gap, and `CLUSTER_CLEAR` 16 m past `SOLID_REACH` of any open road edge, so a car never meets one), a 32 m lattice cell holds by the biome's chance a clump of 3 to 9 plants and rocks of mixed sizes about a centre: the biggest in the middle, most of the rest its lead kind, the others the biome's mix. The chance is scaled by a 150 m value noise (0.25 gaps to 1.75 thickets) and thins to a quarter by 300 m. Each member has its own scale on every axis, any yaw, a lean (`Placed.lean`, drawn by `PropTumble`; up to 0.07 rad for a tree, 0.18 a rock) and a rock sinks 8 to 22 % of its height (`CLUSTER_LOOK`). Past what the road field sees (96 m) the gap is read off a coarse 24 m grid (`buildFarField`). A course's far members hold at most `FAR_TRIANGLES_MAX` (30,000) drawn triangles (`CLUSTER_LOOK.triangles`, counted from the prefabs): whole clumps are kept in hash order until the next would not fit. Members are `Placed.far`: drawn only, joined to `drawn` last, kept by `thinScenery` for the full share on a desktop alone, left out of the foliage poof (no car reaches them), and drawn in one mesh a far kind for the whole course (`drawGroupOf`: `<prefab>:far`) that casts no shadow. That mesh's bounding sphere spans the course, so it is drawn on every race frame: the cost on a desktop at the full share is one draw a far kind (five at most) and up to the budget's triangles a frame, with nothing in the shadow pass (measured at the dam-spine start: 206 to 209 draw calls, 250,423 to 280,399 triangles).
- **Assets** (`world/scenery-assets/`: `SCENERY_ASSETS`, the sprite rows `scripts/sprite-pack.mjs` writes; `pick.ts` gives each its prefab, scale and weighted table per mode and biome). `assets` runs after every built-in rule and before only the far clusters in
  `placeScenery`, so no earlier placement moves, and each placement carries its row's `asset` index. A row's `rule` and `kind` pick its pass: `verge`, `yard`, `ground` and `paving` uprights and ground paint
  on a lattice of their own beyond the wall line (`ASSET_LATTICE`: cell and a share of the biome's verge chance, thinning toward the road), tiles on a coarser one (`PATCH_LATTICE`), `islands` inside closed
  roads, `frontage` at stations along every wall line (`FRONTAGE_SPACING`), `trackside` rows (boards, banners, tyre walls) on the race loop's outside, and `carpark` decals on each car park slab. Nothing generated lies ON a road except the road paint a course opts into (`roadDecals`, below): the scatter decals and tiles (puddles, leaf litter, mud, gravel, paving and cobble patches) stand beside roads only. Cards and boxes face the road; a solid card or cross is a standee scaled to its `core` share of
  the drawn width. An asset with no body (`none`, `knock`) stands only beyond `SOLID_REACH` of any open edge (so only deep in a loop's infield); a `solid` one by the same rule as any prop (`SOLID_REACH`); a plant (`poof`) anywhere. Decals and tiles block nothing
  (`scenery.test.ts` exempts the opted-in road paint from the footprint rows); `scenery-assets.test.ts` holds the rest.
- **Overrides** (`scenery`, all optional): `biome` every stretch's biome (`none`: nothing outside `zones`, and the verge and island sweeps cover only the zones); `zones` `[{ x0, z0, x1, z1, biome }]` biome boxes; `off`
  rule ids switched off (`paving`, `frontage`, `verge`, `islands`, `trackside`); `density` `{ rule: multiplier }` for `frontage`, `verge` and `islands` (the rules that scale by one; a key for another is rejected); `roadDecals` the road paint laid on its roads, from `manhole`, `crosswalk`, `arrow` and `kerb` (omitted: a manhole cover on a city's roads only, a course with a city zone included, as the Mall's corner; `[]`: none). A cover lies one every 90 to 120 m (`ROAD_DECAL_SPACING`, seeded jitter), at a lane boundary (0.9 m from the centre line, never on the dash) or in the gutter side (1.5 m inside the edge line, on alternating sides), turned at random, and never within 12 m of another road's wall line (`crossGap`: a junction) or 6 m of the loop's start line; a kerb stripe keeps the same junction and start clearance; a crosswalk is laid only 10 to 14 m from another road's wall line (a junction, one on each approach) and an arrow only 12 to 25 m before one, in the right lane, turned with the road; the paint is drawn only (no collider, no index); `clear` metres from any road's **centreline** within
  which nothing is generated, in every direction (default: only what each footprint's own clearance keeps, `ROAD_STANDOFF` 0.4 m off the wall line); `noGen`
  zones where nothing is generated, `{ x0, z0, x1, z1 }` boxes, `{ x, z, r }` circles, and `{ fromNode, toNode, within = 40 }` stretches of the race loop (within 60 m). `off`,
  `clear` and `noGen` only remove from the finished list, so raising `clear` or adding a zone always yields a subset of the default (`scenery.test.ts`). Hand `props` are
  untouched by all of them (so are the `along` and `scatter` rows: the service clears every footprint against them, and lays no lamp within 0.7 spacings of a hand lamp).
- **Cost.** Generated cover casts no shadow (`PrefabPart.shadow = false`: slabs, bushes, beds). The drawn list is thinned to the effects tier (`thinScenery`: off and minimal a third,
  Low three fifths, High and Ultra all, by a hash of each prop's spot, so every lower tier is a subset; the far clusters are for the full share on a desktop alone, never a phone's); the solid list never depends on the tier. One `InstancedMesh` per prefab part
  per 512 m cell (an asset's group is its kind and family in an 8192 m cell, `assetDrawGroupOf`: one draw a kind and family on a course): `scenery.test.ts` caps each course's groups (`DRAWS_MAX`) and 2000 instances in one. Boot (`placeCourse` beyond the authored props, node,
  measured): 2 to 63 ms per course, the Mall 408 ms (its 2900 authored footprints and 50 side streets); the asset pass adds no measurable time.

## Engine integration

Race hunks in `CrashEngine`: `toggleRace` / `setRace` (exclusive with the other scenes; hides the studio floor, grid, rings
and lamp poles; restores the sandbox car count on exit), `raceCommand`, `RaceDirector.drive` at the start of `fixedStep`,
`collide` per car per slice, `step` after the slices, `frame` before the camera, the chase camera while a race runs, `race`
in the HUD state, the 2.5 m height gate on car pairs. While a race menu is open the engine still polls the pad but ignores
pad buttons and keys (the HUD owns them). Racing keys: [`CONTROLS.md`](CONTROLS.md).

## HUD and controller menus

Focus view (default): race readouts for the HUD car (`RaceHud.view`: the driven car, or the watched car while spectating):
place, lap, the race time beside the **race completion %** (`racer.done`: the rules' own `progress` over laps × lap length;
none in Survival), lap / last / best, the split, and the gauge. On a wide screen without a touch pad the gauge is the
**drive cluster** (`race-gauge.tsx`) in the bottom-right corner: an arc rev dial with a redline, the speed in the centre and
the gear under it (the **revs are faked**, `carRpm`: 0.3 at the foot of the gear's bucket, 1 at its top), a **damage arc**
(the weaker of the engine block's health and wheels on / 4: amber under 0.6, red under 0.25), a **wrench** lit while the
game would accept a reset (`canReset`), and the **nitrous bottle** (the boost meter, "Draft" above it while drafting).
Cues are graded, not switched (masterclass 23:34, "fade them in or out over some parameter"): the speed digits tint toward amber
by `RaceView.brakeCue` (0..1: `brakeCueAt` is 0 at the AI plan's speed for the next corner and rises linearly to 1 at 30 % over it,
the worst corner in braking reach; `brakeTint`, a `color-mix` with a 150 ms transition between the HUD's ticks); the boost bottle
and bar glow by a continuous level (`nitroGlowLevel`: the fill up to 0.6, a burn 1; `transition-shadow` / `transition-[filter]`);
a standings row slides to its new place on a pass (a FLIP offset the CSS transform transition takes home) and fades in or out
when it arrives or leaves (`standings-motion.ts` `STANDING_LI`, `withLeavers`, 300 ms).
Phones and narrow windows keep the compact speed / gear / segmented boost line. **Status strips** (`race-status.tsx`): the
**pursuit strip** (bottom centre) shows "CHASED BY N COPS" with the bust hold running down under it; the **near-goal
banner** (top centre) counts the last 500 yd / 500 m of the last lap down in 10s. Over it stand the **turns ahead** (`turn-chart.tsx`; on a touch
screen under the read-outs, beside them on its side): the next three of the course within 400 m (two on a phone), nearest first and largest, each an arrow, its number, 1 the tightest to 6 nearly flat out, and how far off
it begins ("now" from there to its tightest place, past which the next moves up). `bendsOf` (`world/track-bends.ts`) works them out once a course from its middle line: the curvature over 20 m, cut where the road is
straight, turns the other way or bends half as much as at the tightest (so a long bend that closes is two calls); the number is by the widest line through the bend (its radius, how far it turns, the road's width), so a kink a car straightens out has none. A bend of 120° or more numbered 1 or 2 is
a hairpin with an arrow of its own. In Survival, which has no way round, they are called the way he drives. None off the loop (a shortcut, a side street), while watching, off the road's order (wrong way, a missed checkpoint) or on the grid; off by Driving → Turns ahead (`turns=0`).
There is no minimap. The HUD republishes
at ~8 Hz (`engine.ts` `hudAcc`), never per frame.

Standings (names are spectate buttons), start lights with 3·2·1·GO, WRONG WAY, respawn countdown, finish card, spectate
bar, and one "Full menu" button (H). Full view adds the sandbox title, settings panel, drive card and dock. Modal menus:
setup (Mode: Single race / Campaign, with Select all / Unselect all under Campaign, course cards, Name, Car, You: Drive / Watch,
laps 1–20, AI cars 1–15, max aggression, respawn / no reset, Police Off / Chase, Start race or Start campaign, Back), pause (Resume, Restart, End race, Full menu / Race view, Quit to menu), dead, results
(Next course / Standings, Retry, Menu), campaign standings (Next round / champion, Menu). D-pad / left stick move focus
spatially (350 ms then 120 ms repeat), ←/→ adjust, A confirms, B backs out, Start resumes. When the focused item unmounts (a
deleted saved replay, a stepper that disables at its bound) focus moves to the item now nearest where it was (`nearestNav`),
without scrolling, so a long menu keeps its scroll offset; it never falls back to the first item (the Name field at the top).

## Tests

- `track.test.ts`: every course compiles; gates, grid, walls, ground, bridge layers, crossing rules.
- `session.test.ts`: countdown, laps, cuts and the `missed` flag, line farming, shortcuts, wrong way, positions, respawn
  placement, no-reset survival, snapshots, DNF, the chequered flag and finish deadlines, campaign, drafting.
- `race-menu-options.test.ts`: a course pick through the `options` command changes only `trackId` (from watch / police / no reset /
  laps / AI count / aggression / difficulty, before a race and after one); the campaign pick (default order, tap order, unknown and
  repeated ids dropped, empty never starts, a two-round Watch campaign plays only those courses in that order).
- `vehicle-classes.test.ts` (a draft's `topScale`), `race-ai.test.ts` (8 clean AI cars finish 3 laps of the oval on
  the road ≥ 95 % at every tier; easy is slower than hard by ≥ 8 %, makes mistakes where hard makes none,
  two easy runs agree to the bit, hard's `think` output is pinned bit for bit; a stale medium driver's guard brakes for a car ahead; ram / block / follow, boost, the aggression model),
  `race-ai.ai-long-run.ts` (the full-sanity sweep: the same 3-lap field on every course at every tier, easy slower than hard on every course, medium's mistakes), `race-contact.test.ts` (the contact classifier on eight real contacts; aggression-0 full grids on the oval and the city at medium and hard drive into nobody in the kinematic race, the ramming field does), `race-contact.ai-long-run.ts` (the same on every other course), `traffic.test.ts`, `placements.test.ts`,
  `menu-nav.test.ts`, `checkpoint-sweep.test.ts`, `razor-cut.test.ts` (Razor Shelf's inside cut: at least four hairpins, 5 m of drop beside half of each, a sedan's and a monster's cut laps 1-8 s quicker than their loop laps), `razor-hazards.test.ts` (every hand hazard at least 1.2 m clear of every road, and a solid one within 3 m of the edge on the outside of each hairpin past its apex), `match/ordered-shortcut.test.ts` (the cut's own line earns the lap; the straight line over the plain and the line across its dip and tail earn none and flag a missed checkpoint).
- `match/session.test.ts`, every course: one car driven along the main road's centreline counts two laps, finishes the race on laps and never
  owes a checkpoint (the gates and finish rules per course, stacked decks and shortcut gates included). `race-finish.test.ts`: a 1-lap oval race,
  Watch races and campaign, the police chase on a 1-lap oval (parked units show no sirens, chasing ones do; cycling reaches
  no police car; no police car in the results); `ai/traffic.test.ts` (a traffic car facing a racer edges to its own kerb) and
  `ai/police-lead-in.test.ts` (a nose-to-nose stakeout pair's lead-ins do not touch, on the oval and, a racer driven past it, on Dam Spine's
  valley road under the dam and Four-Count's back straight: both cops wake, only once it is past; a lone stakeout cop's lead-in, on the oval's
  straight and mid-bend, ends with its heading off the road under where it started or under 0.2 rad, and never T-bones a slow racer).
  A car wedged on a wall or prop is pinned on staged walls by `race-wall.test.ts`, `race-stall.test.ts` and `race-contact.test.ts`; no
  test races whole fields on every course for it.
  The police put-on / put-away rules are pinned in `ai/cop-sight.test.ts`, `ai/police.test.ts` (the put-away near range on the oval, City and
  Four-Count) and `race-police-sight.test.ts` (8 racers strung out on Four-Count, one on the skip-city shortcut, and on City: no racer sees either
  spot a stakeout parks on). `race-start.ai-long-run.ts` and `spectate-cam.ai-long-run.ts` are the whole-race sweeps of the first seconds of
  every grid and the Auto camera on every course; their rules are pinned in `race-start.test.ts` and `present/spectate-cam.test.ts`.
- `race-player.test.ts`: the PLAYER slot driven through the real seat on the oval, 2 laps, 3 AI, with a respawn press and
  detours; the HUD's lap and place equal a rules snapshot at every sample.
